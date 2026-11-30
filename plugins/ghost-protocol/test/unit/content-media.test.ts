import { describe, expect, it } from "vitest";
import { curlConfig, MEDIA_PROCESS, objectKey, parseListing, pickVideo, readListing, safeName, sizeText, uploadFile } from "../../src/content/media";
import { STAGES } from "../../src/content/stage";
import { AGENT, contentHost, json } from "./support/content-host";
import manifest from "../../manifest.json" with { type: "json" };

// A content machine's videos: the object keys, the names a local file gets, the curl config on stdin, the processes, and the listing.

const MEDIA = STAGES.production.media;
const PUT = "https://d1b59827fd00f22e15134cd7528f2468.r2.cloudflarestorage.com/media-bucket/machines/b/raw/a.mp4?X-Amz-Credential=k%2F20261130%2Fauto%2Fs3%2Faws4_request&X-Amz-Signature=ab";

describe("keys and names", () => {
  it("makes the whole object key, and the folder's for a listing", () => {
    expect(objectKey(AGENT, "raw", "clip.mp4")).toBe(`machines/${AGENT}/raw/clip.mp4`);
    expect(objectKey(AGENT, "edited")).toBe(`machines/${AGENT}/edited/`);
  });

  it("names a file by its last segment, with only letters, digits, dots, underscores and dashes, starting with a letter or digit", () => {
    expect(safeName("/Users/me/Movies/Clip 01 (final).MOV")).toBe("Clip-01--final-.MOV");
    expect(safeName("C:\\Users\\me\\Videos\\day one.mp4")).toBe("day-one.mp4");
    expect(safeName("/tmp/..hidden..mp4")).toBe("hidden.mp4");
    expect(safeName("/tmp/émoji 🎬.mp4")).toBe("moji---.mp4");
    expect(safeName(`/tmp/${"a".repeat(300)}.mp4`)).toBe(`${"a".repeat(196)}.mp4`);
    for (const bad of ["", "/", "/tmp/", "/tmp/...", "/tmp/---"]) expect(safeName(bad), bad).toBeUndefined();
    // Every name it makes is one the service takes: one plain segment, at most 200, never `..`.
    for (const path of ["/a/b c.mp4", "/a/((x)).mov", "/a/a..b.mp4", "/a/x.y.z"]) {
      const name = safeName(path) ?? "";
      expect(name, path).toMatch(/^[A-Za-z0-9][A-Za-z0-9._() +-]{0,199}$/);
      expect(name.includes(".."), path).toBe(false);
    }
  });
});

describe("the upload", () => {
  it("is curl with every flag fixed in the manifest, and the link and the file only on stdin", async () => {
    const declared = manifest.host.processes.find((p) => p.id === MEDIA_PROCESS.upload);
    expect(declared).toEqual({ id: "upload", program: "curl", args: ["--fail", "--silent", "--show-error", "--globoff", "--proto", "=https", "--config", "-"] });
    const { host, spawned } = contentHost({}, { spawn: { upload: { code: 0 } } });
    await uploadFile(host, PUT, "/Users/me/Movies/a.mp4", MEDIA);
    expect(spawned).toEqual([{ id: "upload", args: [], program: "curl", declared: declared?.args, stdin: `url = "${PUT}"\nupload-file = "/Users/me/Movies/a.mp4"\n` }]);
  });

  it("sends a link on the stage's own bucket, and only that", async () => {
    const link = `${STAGES.staging.media}/media-bucket/machines/b/raw/a.mp4?X-Amz-Signature=ab`;
    const { host, spawned } = contentHost({}, { spawn: { upload: { code: 0 } } });
    await uploadFile(host, link, "/tmp/a.mp4", STAGES.staging.media);
    expect(spawned.map((s) => s.stdin)).toEqual([`url = "${link}"\nupload-file = "/tmp/a.mp4"\n`]);
  });

  it("refuses a link on any other origin before curl starts", async () => {
    const bucket = new URL(MEDIA).host;
    const others = [
      "https://evil.example/media-bucket/machines/b/raw/a.mp4?X-Amz-Signature=ab",
      `${STAGES.staging.media}/media-bucket/machines/b/raw/a.mp4`,
      `https://${bucket}@evil.example/a.mp4`,
      `https://${bucket}.evil.example/a.mp4`,
      `https://${bucket}:8443/a.mp4`,
      `http://${bucket}/a.mp4`,
      "not a link",
      "",
    ];
    for (const link of others) {
      const { host, spawned } = contentHost({}, { spawn: { upload: { code: 0 } } });
      await expect(uploadFile(host, link, "/tmp/a.mp4", MEDIA), link).rejects.toThrow("not on Megatech's media bucket");
      expect(spawned, link).toEqual([]);
    }
  });

  it("escapes a backslash and a quote in a config value, and refuses a line break or a link that is not https", () => {
    expect(curlConfig("https://x.example/a", 'C:\\Users\\me\\"odd".mp4')).toBe('url = "https://x.example/a"\nupload-file = "C:\\\\Users\\\\me\\\\\\"odd\\".mp4"\n');
    expect(() => curlConfig("https://x.example/a", "/tmp/a\nurl = http://evil")).toThrow("line break");
    expect(() => curlConfig("http://x.example/a", "/tmp/a.mp4")).toThrow("not an https address");
  });

  it("says what went wrong in words a person can act on", async () => {
    const run = (script: { code: number | null; stderr?: string } | "missing") => uploadFile(contentHost({}, { spawn: { upload: script } }).host, PUT, "/tmp/a.mp4", MEDIA);
    await expect(run({ code: 26, stderr: "curl: (26) Failed to open/read local data\n" })).rejects.toThrow("Could not read that file. Check the path. curl: (26) Failed to open/read local data");
    await expect(run({ code: 22, stderr: "curl: (22) The requested URL returned error: 403\n" })).rejects.toThrow("The bucket refused the upload. Try again: the link may have run out.");
    await expect(run({ code: 6 })).rejects.toThrow("The upload failed (curl 6).");
    await expect(run("missing")).rejects.toThrow("Could not start curl");
  });
});

describe("the file chooser", () => {
  it("is osascript with one fixed script that only chooses a movie file and prints its path", async () => {
    const declared = manifest.host.processes.find((p) => p.id === MEDIA_PROCESS.pickVideo);
    expect(declared).toEqual({ id: "pick-video", program: "osascript", args: ["-e", 'POSIX path of (choose file with prompt "Choose a video for your content machine" of type {"public.movie"})'] });
    const { host, spawned } = contentHost({}, { spawn: { "pick-video": { code: 0, stdout: "/Users/me/Movies/a b.mov\n" } } });
    expect(await pickVideo(host)).toBe("/Users/me/Movies/a b.mov");
    expect(spawned.map((s) => [s.id, s.args, s.stdin])).toEqual([["pick-video", [], ""]]);
  });

  it("answers nothing when the person cancels, or this is not a Mac", async () => {
    expect(await pickVideo(contentHost({}, { spawn: { "pick-video": { code: 1, stderr: "execution error: User canceled. (-128)" } } }).host)).toBeUndefined();
    expect(await pickVideo(contentHost({}, { spawn: { "pick-video": "missing" } }).host)).toBeUndefined();
  });
});

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>bucket</Name><Prefix>machines/${AGENT}/raw/</Prefix><KeyCount>3</KeyCount><MaxKeys>1000</MaxKeys><IsTruncated>false</IsTruncated>
<Contents><Key>machines/${AGENT}/raw/old.mp4</Key><LastModified>2026-11-29T10:00:00.000Z</LastModified><ETag>&quot;x&quot;</ETag><Size>1500000</Size><StorageClass>STANDARD</StorageClass></Contents>
<Contents><Key>machines/${AGENT}/raw/new &amp; shiny.mp4</Key><LastModified>2026-11-30T10:00:00.000Z</LastModified><Size>42</Size></Contents>
<Contents><Key>machines/${AGENT}/raw/sub/deeper.mp4</Key><LastModified>2026-11-30T11:00:00.000Z</LastModified><Size>1</Size></Contents>
</ListBucketResult>`;

describe("the listing", () => {
  it("reads the files directly in the folder, newest first, with entities decoded", () => {
    expect(parseListing(XML, `machines/${AGENT}/raw/`)).toEqual([
      { key: `machines/${AGENT}/raw/new & shiny.mp4`, name: "new & shiny.mp4", size: 42, lastModified: "2026-11-30T10:00:00.000Z" },
      { key: `machines/${AGENT}/raw/old.mp4`, name: "old.mp4", size: 1500000, lastModified: "2026-11-29T10:00:00.000Z" },
    ]);
    expect(parseListing("<ListBucketResult></ListBucketResult>", "machines/x/raw/")).toEqual([]);
  });

  it("is read with one GET of the link, through Buzz's request", async () => {
    const { host, sent } = contentHost({ [`GET /media-bucket`]: json(200, XML) });
    const files = await readListing(host, "https://d1b59827fd00f22e15134cd7528f2468.r2.cloudflarestorage.com/media-bucket?list-type=2", `machines/${AGENT}/raw/`);
    expect(files.map((f) => f.name)).toEqual(["new & shiny.mp4", "old.mp4"]);
    expect(sent.map((s) => [s.method, s.headers])).toEqual([["GET", {}]]);
    const refused = contentHost({ "GET /b": json(403, "<Error/>") });
    await expect(readListing(refused.host, "https://d1b59827fd00f22e15134cd7528f2468.r2.cloudflarestorage.com/b", "p/")).rejects.toThrow("HTTP 403");
  });

  it("gives sizes in units a person reads", () => {
    expect([0, 999, 1000, 1500000, 25_000_000, 3_200_000_000].map(sizeText)).toEqual(["0 B", "999 B", "1.0 KB", "1.5 MB", "25 MB", "3.2 GB"]);
  });
});

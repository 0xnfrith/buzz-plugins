// A content machine's videos. The person's footage goes straight from this computer into the machine's `raw/` folder in Megatech's bucket,
// through a link the order service signs for that one object (a presigned PUT, 15 minutes): the order service never holds the bytes. The
// plugin cannot send a file through Buzz's own requests (text, 1 MiB at most) or through the page (its content policy does not reach the
// bucket), so the upload is `curl`, a process the manifest declares with every flag fixed (`upload`): the link and the file's path go to it
// on stdin as a curl config, so neither is in its arguments. A listing of a folder is a presigned GET too, read through Buzz's request
// (the bucket's origin is declared), and its XML is read here.
import type { Host, HostProcess } from "../buzz";

/** The ids of the two processes manifest.json declares for this. */
export const MEDIA_PROCESS = {
  /** `curl --fail --silent --show-error --globoff --proto =https --config -`: the URL and the file come on stdin. */
  upload: "upload",
  /** `osascript -e <a fixed script>`: macOS's own file chooser, for a video. It prints the chosen path. */
  pickVideo: "pick-video",
} as const;

export type Folder = "raw" | "edited";

/** The whole object key of a file of a machine's folder, or of the folder itself (for a listing) when `name` is empty. */
export const objectKey = (pubkey: string, folder: Folder, name = ""): string => `machines/${pubkey}/${folder}/${name}`;

/**
 * The name a local file gets in the bucket: its last path segment, with every character other than letters, digits, `.`, `_` and `-`
 * made a `-`, starting with a letter or digit, at most 200 characters, never with `..`. The service allows a few more characters (space
 * and brackets); they are left out so that no name depends on how a signed URL encodes them.
 */
export function safeName(path: string): string | undefined {
  // A path that ends in a separator is a folder.
  if (/[\\/]\s*$/.test(path)) return undefined;
  const last = path.split(/[\\/]/).filter((part) => part !== "").pop() ?? "";
  let name = last.replace(/[^A-Za-z0-9._-]/g, "-").replace(/\.{2,}/g, ".").replace(/^[^A-Za-z0-9]+/, "");
  if (name.length > 200) {
    const dot = name.lastIndexOf(".");
    const ext = dot > 0 && name.length - dot <= 10 ? name.slice(dot) : "";
    name = name.slice(0, 200 - ext.length) + ext;
  }
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(name) && !name.includes("..") ? name : undefined;
}

/** A value in a curl config file: double-quoted, with `\` and `"` escaped. A value with a line break or a NUL is refused. */
function quoted(value: string): string {
  if (/[\r\n\0]/.test(value)) throw new Error("A path or a link with a line break cannot be uploaded.");
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** What `curl --config -` reads on stdin for one upload: the link and the file. */
export function curlConfig(url: string, path: string): string {
  if (!url.startsWith("https://")) throw new Error("The upload link is not an https address.");
  return `url = ${quoted(url)}\nupload-file = ${quoted(path)}\n`;
}

/** One file of a listing. */
export type MediaFile = Readonly<{ key: string; name: string; size: number; lastModified: string }>;

const decode = (text: string) =>
  text.replace(/&(#x[0-9a-f]+|#[0-9]+|amp|lt|gt|quot|apos);/gi, (whole, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower === "amp") return "&";
    if (lower === "lt") return "<";
    if (lower === "gt") return ">";
    if (lower === "quot") return '"';
    if (lower === "apos") return "'";
    const code = lower.startsWith("#x") ? parseInt(lower.slice(2), 16) : parseInt(lower.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
const field = (block: string, tag: string) => {
  const match = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(block);
  return match === null ? undefined : decode(match[1] ?? "");
};

/** The files of an S3 ListObjectsV2 answer whose keys are directly under `prefix`, newest first. */
export function parseListing(xml: string, prefix: string): MediaFile[] {
  const files: MediaFile[] = [];
  for (const match of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
    const block = match[1] ?? "";
    const key = field(block, "Key");
    if (key === undefined || !key.startsWith(prefix)) continue;
    const name = key.slice(prefix.length);
    if (name === "" || name.includes("/")) continue;
    const size = Number(field(block, "Size") ?? "0");
    files.push({ key, name, size: Number.isFinite(size) ? size : 0, lastModified: field(block, "LastModified") ?? "" });
  }
  return files.sort((a, b) => (a.lastModified < b.lastModified ? 1 : a.lastModified > b.lastModified ? -1 : a.name.localeCompare(b.name)));
}

/** A size for people: bytes, KB, MB or GB. */
export function sizeText(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = "B";
  for (const next of units) {
    if (value < 1000) break;
    value /= 1000;
    unit = next;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${unit}`;
}

/** Reads a listing through Buzz's request: the link's origin is declared. */
export async function readListing(host: Host, url: string, prefix: string): Promise<MediaFile[]> {
  if (typeof host.request !== "function") throw new Error("This Buzz cannot read the machine's files. Use the Buzz desktop app.");
  let response;
  try {
    response = await host.request({ url, method: "GET", timeoutMs: 30_000 });
  } catch {
    throw new Error("Could not reach the machine's files. Check your connection and try again.");
  }
  if (response.status !== 200) throw new Error(`The machine's files did not answer (HTTP ${response.status}). Try again.`);
  return parseListing(response.body, prefix);
}

/** How a process ended: its exit code and the last of its stderr, or that it could not start. */
type Ended = Readonly<{ started: false } | { started: true; code: number | null; stdout: string; stderr: string }>;

async function runProcess(host: Host, id: string, stdin: string | undefined, signal?: AbortSignal): Promise<Ended> {
  if (typeof host.spawn !== "function") return { started: false };
  let stdout = "";
  let stderr = "";
  let proc: HostProcess;
  try {
    proc = await host.spawn(id, {
      onStdout: (data) => void (stdout.length < 64 * 1024 && (stdout += data)),
      onStderr: (data) => void (stderr.length < 64 * 1024 && (stderr += data)),
    });
  } catch {
    return { started: false };
  }
  const onAbort = () => void proc.kill().catch(() => undefined);
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    await (stdin === undefined ? proc.end() : proc.end(stdin)).catch(() => undefined);
    const code = await proc.exited;
    return { started: true, code, stdout, stderr };
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
}

const lastLine = (text: string) =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .pop() ?? "";

/**
 * Puts the file at `path` to the presigned `url` with curl. Resolves when it is there; rejects with one line otherwise. Curl is not held
 * to the manifest's origins, so the link must be on `mediaOrigin` (the stage's bucket): any other link is refused before curl starts.
 */
export async function uploadFile(host: Host, url: string, path: string, mediaOrigin: string, signal?: AbortSignal): Promise<void> {
  let origin = "";
  try {
    origin = new URL(url).origin;
  } catch {
    // An address that does not parse is refused below.
  }
  if (origin !== mediaOrigin) throw new Error("The upload link is not on Megatech's media bucket, so the file was not sent. Try again.");
  const ended = await runProcess(host, MEDIA_PROCESS.upload, curlConfig(url, path), signal);
  if (!ended.started) throw new Error("Could not start curl, which uploads the file. It comes with macOS and Windows; check that it is on the PATH.");
  if (signal?.aborted) throw new Error("The upload was stopped.");
  if (ended.code === 0) return;
  const said = lastLine(ended.stderr);
  // curl's own codes for the cases a person can act on.
  if (ended.code === 26) throw new Error(`Could not read that file. Check the path. ${said}`.trim());
  if (ended.code === 22) throw new Error(`The bucket refused the upload. Try again: the link may have run out. ${said}`.trim());
  throw new Error(`The upload failed (curl ${ended.code ?? "stopped"}). ${said}`.trim());
}

/** macOS's file chooser, for one video. Resolves with its path, or undefined when the person cancels or this is not a Mac. */
export async function pickVideo(host: Host): Promise<string | undefined> {
  const ended = await runProcess(host, MEDIA_PROCESS.pickVideo, undefined);
  if (!ended.started || ended.code !== 0) return undefined;
  const path = ended.stdout.replace(/\r?\n$/, "");
  return path.startsWith("/") && !/[\r\n\0]/.test(path) ? path : undefined;
}

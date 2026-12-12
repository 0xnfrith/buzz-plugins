import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { manifestProblems } from "../../../../.github/plugin-assets/check.mjs";
import { MEDIA_PROCESS } from "../../src/content/media";
import { FOLDER_PROCESS } from "../../src/gp/folders";
import { COMMAND, PROCESS } from "../../src/docker";
import { IMAGE } from "../../src/gp/constants";
import { inject } from "../../src/index";
import manifest from "../../manifest.json" with { type: "json" };

// The two fixed PowerShell scripts, word for word: a change to either is a change to what the install review shows.
const PICK_WINDOWS =
  "Add-Type -AssemblyName System.Windows.Forms; $o = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true }; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = 'Choose a folder for your GHOST Protocol agent'; $d.ShowNewFolderButton = $false; if ($d.ShowDialog($o) -eq 'OK') { [Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($d.SelectedPath))) } else { exit 1 }";
const KNOWN_WINDOWS =
  "$k = '{374DE290-123F-4565-9164-39C4925E467B}'; $r = Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders' -ErrorAction SilentlyContinue; $dl = if ($r -and $r.$k) { [Environment]::ExpandEnvironmentVariables($r.$k) } else { Join-Path $env:USERPROFILE 'Downloads' }; $j = @{ Desktop = [Environment]::GetFolderPath('Desktop'); Documents = [Environment]::GetFolderPath('MyDocuments'); Downloads = $dl } | ConvertTo-Json -Compress; [Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($j)))";

const bytes = (text: string) => new TextEncoder().encode(text).length;
// Buzz's rules for a declared process (crates/plugin-manager/src/lib.rs valid_program in block/buzz-app): a bare program name of at most
// 80 bytes, at most 16 processes and, for each, at most 16 arguments of at most 1024 bytes without a NUL.
const processProblems = (value: { host?: { commands?: { id: string; program: string; args?: string[] }[]; processes?: { id: string; program: string; args?: string[] }[] } }) => {
  const problems: string[] = [];
  const processes = [...(value.host?.commands ?? []), ...(value.host?.processes ?? [])];
  if ((value.host?.processes ?? []).length > 16) problems.push("more than 16 processes");
  if ((value.host?.commands ?? []).length > 16) problems.push("more than 16 commands");
  for (const { id, program, args = [] } of processes) {
    if (!program || bytes(program) > 80 || !/^[A-Za-z0-9._-]+$/.test(program)) problems.push(`process ${id}: program must be a bare name`);
    if (args.length > 16) problems.push(`process ${id}: more than 16 arguments`);
    for (const argument of args) if (bytes(argument) > 1024 || argument.includes("\0")) problems.push(`process ${id}: a bad argument`);
  }
  return problems;
};

describe("manifest.json", () => {
  it("declares the version check as a command, closed: `docker version --format {{.Server.Version}}`, no input, nothing for the caller to add", () => {
    expect(manifest.host.commands).toEqual([{ id: "version", program: "docker", args: ["version", "--format", "{{.Server.Version}}"] }]);
    // A command takes no argument of the caller's and takes input only when it declares `maxInputBytes`: this one declares neither a
    // limit on input nor a different one on output, so Buzz's review shows "Input: none" and the default output limit.
    expect(Object.keys(manifest.host.commands[0] ?? {}).sort()).toEqual(["args", "id", "program"]);
    expect(manifest.host.commands.map(({ id }) => id)).toEqual([COMMAND.version]);
  });

  it("declares one process for each other docker verb the plugin uses, each the bare program `docker` with its leading words fixed, and none for any other verb", () => {
    expect(manifest.host.processes).toEqual([
      { id: "pull", program: "docker", args: ["pull", IMAGE] },
      { id: "run-init", program: "docker", args: ["run", "--rm", "-v"] },
      { id: "run-agent", program: "docker", args: ["run", "-d", "--restart", "unless-stopped", "--name"] },
      { id: "run-updater", program: "docker", args: ["run", "-d", "--restart", "unless-stopped", "-v", "/var/run/docker.sock:/var/run/docker.sock", "--name"] },
      { id: "exec", program: "docker", args: ["exec"] },
      { id: "inspect-state", program: "docker", args: ["inspect", "--format", "{{.State.Status}}"] },
      { id: "inspect-image", program: "docker", args: ["inspect", "--format", "{{.Config.Image}}"] },
      { id: "restart", program: "docker", args: ["restart"] },
      { id: "stop", program: "docker", args: ["stop"] },
      { id: "rm", program: "docker", args: ["rm", "-f"] },
      { id: "volume-rm", program: "docker", args: ["volume", "rm"] },
      { id: "upload", program: "curl", args: ["--fail", "--silent", "--show-error", "--globoff", "--proto", "=https", "--config", "-"] },
      { id: "pick-video", program: "osascript", args: ["-e", 'POSIX path of (choose file with prompt "Choose a video for your content machine" of type {"public.movie"})'] },
      { id: "pick-folder", program: "osascript", args: ["-e", 'POSIX path of (choose folder with prompt "Choose a folder for your GHOST Protocol agent")'] },
      { id: "pick-folder-windows", program: "powershell", args: ["-NoProfile", "-NonInteractive", "-STA", "-Command", PICK_WINDOWS] },
      { id: "known-folders-windows", program: "powershell", args: ["-NoProfile", "-NonInteractive", "-Command", KNOWN_WINDOWS] },
    ]);
    // The ids the code spawns are the ones declared, and the other way round.
    expect(manifest.host.processes.map(({ id }) => id).sort()).toEqual([...Object.values(PROCESS), ...Object.values(MEDIA_PROCESS), ...Object.values(FOLDER_PROCESS)].sort());
    expect(manifest.host.processes.map(({ id }) => id)).not.toContain(COMMAND.version);
    // The verbs that would give the plugin more than it needs are not among them: copying files, building, killing, creating or starting a
    // container by another way, or touching Docker's login, system, networks, images or compose.
    const verbs = [...manifest.host.commands, ...manifest.host.processes.filter(({ program }) => program === "docker")].map(({ args }) => args[0]);
    for (const verb of ["cp", "build", "kill", "create", "start", "push", "login", "system", "network", "compose", "image", "container"]) {
      expect(verbs, verb).not.toContain(verb);
    }
    expect([...new Set(verbs)].sort()).toEqual(["exec", "inspect", "pull", "restart", "rm", "run", "stop", "version", "volume"]);
  });

  it("fixes, in every `run` entry, the flags that keep it to what the interface needs, and mounts the Docker socket in one entry only", () => {
    const runs = manifest.host.processes.filter(({ args }) => args[0] === "run");
    expect(runs.map(({ id }) => id).sort()).toEqual(["run-agent", "run-init", "run-updater"]);
    for (const { id, args } of runs) {
      // None of the flags that would widen a container: privileges, host networking or processes, published ports, devices, capabilities,
      // environment (a secret goes on stdin, never in a flag), or a bind mount of a path other than the socket.
      for (const word of args) expect(word, id).not.toMatch(/^(--privileged|--network|--net|--pid|--ipc|--uts|-p|--publish|--device|--cap-add|--security-opt|-e|--env|--env-file|--mount|--user|-u)$/);
    }
    const mounts = manifest.host.processes.filter(({ args }) => args.some((word) => word.includes("docker.sock")));
    expect(mounts.map(({ id }) => id)).toEqual(["run-updater"]);
    // The one entry that is not a run of a container in the background restarts nothing and the only one that removes things is `rm -f`.
    expect(manifest.host.processes.filter(({ args }) => args[0] === "rm" || args[0] === "volume").map(({ id }) => id).sort()).toEqual(["rm", "volume-rm"]);
  });

  it("names the one image the plugin may pull, the one the code runs, pinned by tag and digest (test/unit/image.test.ts holds what is refused)", () => {
    const pulled = manifest.host.processes.find(({ id }) => id === "pull")?.args;
    expect(pulled).toHaveLength(2);
    // Written out here and not read from the code: a tag alone, or a digest alone, is not an image the plugin may pull.
    expect(pulled?.[1]).toMatch(/^[a-z0-9.-]+(?::[0-9]+)?(?:\/[a-z0-9._-]+)*\/ghost-protocol:[A-Za-z0-9_][A-Za-z0-9_.-]*@sha256:[0-9a-f]{64}$/);
    expect(pulled?.[1]).not.toMatch(/:latest@/);
    expect(pulled).toEqual(["pull", IMAGE]);
  });

  it("is not a shell: nothing runs through `sh`, `bash`, `cmd` or an interpreter, and no argument is a script, but for the fixed choosers and Windows' known folders", () => {
    const scripted = new Set(["pick-folder-windows", "known-folders-windows"]);
    for (const process of [...manifest.host.commands, ...manifest.host.processes]) {
      if (scripted.has(process.id)) continue;
      expect(["docker", "curl", "osascript"]).toContain(process.program);
      expect(process.program).not.toMatch(/^(sh|bash|zsh|cmd|powershell|pwsh|python3?|node|env)$/);
      for (const argument of process.args ?? []) expect(argument).not.toMatch(/[;&|`$\n]|-c$/);
    }
    // osascript runs one of two scripts, fixed here, that only show macOS's chooser (a movie, a folder) and print the path chosen. Nothing in
    // them runs a shell, reads or writes a file, or talks to another app.
    const chooser = manifest.host.processes.filter(({ program }) => program === "osascript");
    expect(chooser.map(({ id }) => id)).toEqual(["pick-video", "pick-folder"]);
    for (const c of chooser) expect(c.args?.[1]).not.toMatch(/do shell script|tell |read |write |open |run script|load script/i);
    // Windows has no chooser a plugin can call but PowerShell's: two scripts, fixed here word for word (the caller adds nothing: the code
    // spawns them with no arguments), one that shows the folder chooser and prints the folder chosen, one that prints where Windows keeps
    // Desktop, Documents and Downloads (reading the user's shell-folder settings, never writing). Neither runs another program, fetches,
    // writes, deletes, or evaluates text as code.
    const ps = manifest.host.processes.filter(({ program }) => program === "powershell");
    expect(ps.map(({ id }) => id)).toEqual([...scripted]);
    for (const p of ps) {
      expect(p.args.slice(0, 2)).toEqual(["-NoProfile", "-NonInteractive"]);
      expect(p.args.at(-2)).toBe("-Command");
      expect(p.args.at(-1)).not.toMatch(/Invoke-Expression|\biex\b|Start-Process|EncodedCommand|Invoke-WebRequest|Invoke-RestMethod|\biwr\b|\birm\b|WebClient|DownloadString|Remove-Item|\bdel\b|Set-Item|New-Item|Set-ItemProperty|New-ItemProperty|Out-File|Set-Content|Add-Content|Copy-Item|Move-Item|\bcmd\b|& |\.\\|Invoke-Command|Add-Type -TypeDefinition|DllImport|\[Reflection/i);
    }
    // curl takes the URL and the file only from its config on stdin; https alone; no globbing; failures as an exit code.
    const curl = manifest.host.processes.filter(({ program }) => program === "curl");
    expect(curl.map(({ id }) => id)).toEqual(["upload"]);
    expect(curl[0]?.args).toEqual(expect.arrayContaining(["--proto", "=https", "--globoff", "--fail", "--config", "-"]));
  });

  it("asks Buzz for the one command, the processes, folders (`files`, for resolveDirectory alone) and the content machine's four origins, and nothing else: no bundled program or other grants", () => {
    expect(Object.keys(manifest.host)).toEqual(["commands", "processes", "files", "networkOrigins"]);
    expect(manifest.host.files).toBe(true);
    expect(manifest.host.networkOrigins).toEqual([
      "https://content-api.megatech.systems",
      "https://content-api.megatech-staging.systems",
      "https://d1b59827fd00f22e15134cd7528f2468.r2.cloudflarestorage.com",
      "https://6b04048c38c73e01c0a910397df2f45e.r2.cloudflarestorage.com",
    ]);
    for (const process of manifest.host.processes) expect(Object.keys(process).sort()).toEqual(["args", "id", "program"]);
    expect(Object.keys(manifest).sort()).toEqual(["apiVersion", "description", "discovery", "host", "id", "name"]);
  });

  it("would be accepted by Buzz's rules for a process, and by this repository's checks of a manifest", () => {
    expect(processProblems(manifest)).toEqual([]);
    expect(manifestProblems(manifest)).toEqual([]);
  });

  it("does not call itself a prototype: it is offered for install", () => {
    expect(manifest.name).toBe("GHOST Protocol");
    expect(`${manifest.description} ${manifest.discovery.tags.join(" ")}`).not.toMatch(/prototype|coming soon/i);
  });

  it("asks Buzz for the services it uses, and no more", () => {
    expect([...inject].sort()).toEqual(["agents", "host", "pages", "react", "relay"]);
  });
});

// What a placeholder pin is made of, each part by itself: a registry under `.invalid` (reserved so that a name there never resolves), the
// version 0.0.0, and a digest of zeros. Each problem is its own entry, so a test can show that every one of them is caught.
const placeholderProblems = (reference: string | undefined) => {
  const match = /^(?<registry>[^/]+)\/.+:(?<tag>[^:@/]+)@sha256:(?<digest>[0-9a-f]{64})$/.exec(reference ?? "");
  if (match?.groups === undefined) return ["not a pinned reference"];
  const { registry = "", tag = "", digest = "" } = match.groups;
  const problems: string[] = [];
  if (/(^|\.)invalid(:[0-9]+)?$/.test(registry)) problems.push("a registry under .invalid");
  if (/^0(\.0)*$/.test(tag)) problems.push("version 0.0.0");
  if (/^0{64}$/.test(digest)) problems.push("a digest of zeros");
  return problems;
};

describe("the pinned image is not a placeholder", () => {
  const REAL = "ghcr.io/0xnfrith/ghost-protocol:0.23.10@sha256:79d51b7387875515e26c59bf330b09ac70baa6de4b1c865ecc556dc32820c438";
  const REAL_DIGEST = REAL.slice(REAL.indexOf("@sha256:") + "@sha256:".length);

  it("is what the `pull` process in the manifest names: a real registry, a real version and a real digest", () => {
    const pulled = manifest.host.processes.find(({ id }) => id === "pull")?.args;
    expect(placeholderProblems(pulled?.[1])).toEqual([]);
  });

  it("passes the real pin and refuses each part of a placeholder on its own, so a pin cannot go back to one quietly", () => {
    expect(placeholderProblems(REAL)).toEqual([]);
    expect(placeholderProblems(REAL.replace("ghcr.io", "registry.invalid"))).toEqual(["a registry under .invalid"]);
    expect(placeholderProblems(REAL.replace("ghcr.io", "registry.invalid:5000"))).toEqual(["a registry under .invalid"]);
    expect(placeholderProblems(REAL.replace(":0.23.10@", ":0.0.0@"))).toEqual(["version 0.0.0"]);
    expect(placeholderProblems(REAL.replace(REAL_DIGEST, "0".repeat(64)))).toEqual(["a digest of zeros"]);
  });

  it("refuses the placeholder this plugin held before the first release, whole, and a reference that is not pinned at all", () => {
    expect(placeholderProblems(`registry.invalid/ghost-protocol:0.0.0@sha256:${"0".repeat(64)}`)).toEqual(["a registry under .invalid", "version 0.0.0", "a digest of zeros"]);
    expect(placeholderProblems(REAL.slice(0, REAL.indexOf("@")))).toEqual(["not a pinned reference"]);
    expect(placeholderProblems(undefined)).toEqual(["not a pinned reference"]);
  });
});

describe("the process-rule check (so a bad manifest cannot pass quietly)", () => {
  const withProgram = (program: string, args: string[] = []) => ({ host: { processes: [{ id: "x", program, args }] } });
  it("refuses a program that is a path, an argument over 1024 bytes, more than 16 arguments and a NUL", () => {
    expect(processProblems(withProgram("/usr/bin/docker"))).toHaveLength(1);
    expect(processProblems(withProgram("docker", ["x".repeat(1025)]))).toHaveLength(1);
    expect(processProblems(withProgram("docker", Array(17).fill("x")))).toHaveLength(1);
    expect(processProblems(withProgram("docker", ["a\0b"]))).toHaveLength(1);
    expect(processProblems(withProgram("docker", ["x".repeat(1024)]))).toEqual([]);
  });
});

describe("the files Buzz imports", () => {
  it("has a licence: the repository's Apache-2.0 text sits in this folder", () => {
    const licence = readFileSync(new URL("../../LICENSE", import.meta.url), "utf8");
    expect(licence).toMatch(/Apache License\s+Version 2\.0, January 2004/);
    expect(licence).toBe(readFileSync(new URL("../../../../LICENSE", import.meta.url), "utf8"));
  });
});

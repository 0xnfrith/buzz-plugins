// The folders on this computer that an agent may use. None unless the person chooses them: Desktop, Documents and Downloads to tick, and
// Add folder… (the system's folder picker). Each chosen folder is mounted read and write at its mirror inside the agent's container, and
// nowhere else: /Users/ann/Documents at /host/Users/ann/Documents, C:\Users\Ann\Documents at /host/c/Users/Ann/Documents. The agent is
// told the pairs (GP_FOLDERS), so a path pasted from this computer works.
//
// Every path is resolved first, by Buzz (`resolveDirectory`: links, junctions, .. and short names followed, as the system opens the
// folder), and the rule below is checked on what it resolved to; the mount names that path, never the one typed or picked. The rule is
// GHOST Protocol's own, the same in its image and its installers, and is checked against the same vectors (test/fixtures/folder-vectors.json):
//   - refused: a path Docker cannot mount safely (`:` other than a drive's, a comma, a quote, a control character), on Windows a name with a
//     trailing dot or space or a short (8.3) name, a path that is not absolute or not resolved, and a network drive or share;
//   - allowed after a yes, with the reason in one line: the user folder itself or a folder that holds it, a drive's root, a hidden folder
//     directly in the user folder, Library or AppData there, and a folder that is, or is inside, one named for keys or passwords; and,
//     when Buzz cannot say where the user folder is, every folder (it cannot tell what a folder holds);
//   - allowed otherwise.
// Only `checkFolder` makes a `CheckedFolder`, and only `mountArgs` turns them into docker's words, checking each mount once more.
import type { Host } from "../buzz";

export type Os = "mac" | "win" | "linux";

export const CREDENTIALS: readonly string[] = Object.freeze([
  ".ssh", ".gnupg", ".aws", ".azure", ".kube", ".docker", ".config", ".oci", ".terraform.d", ".pki", ".npmrc", ".git-credentials",
  ".mozilla", ".thunderbird", ".password-store", ".claude", ".gp", "keychains", "library", "appdata",
]);
export const SYSTEM: readonly string[] = Object.freeze(["library", "appdata"]);

export const REASONS = Object.freeze({
  "not-absolute": "not a full path to a folder",
  "not-canonical": "the path was not resolved (it holds . or ..)",
  characters: "its path holds a character Docker cannot mount safely (: , quotes or a control character such as a line break)",
  name: "a name ends with a dot or a space, which Windows reads as another name",
  "short-name": "a short (8.3) name; pick the folder itself",
  network: "network drives and shares are not supported in this release: copy the files to this computer first",
});
export type Reason = keyof typeof REASONS;

export const WARNINGS = Object.freeze({
  home: "this is your whole user folder, with your apps' settings, keys and passwords",
  "contains-home": "this holds your whole user folder, with your apps' settings, keys and passwords",
  "drive-root": "this is a whole drive",
  hidden: "a hidden folder in your user folder, where apps keep settings and keys",
  system: "Library and AppData hold your apps' settings, keys and passwords",
  credentials: "this is, or is inside, a folder that holds keys or passwords",
  "no-home": "we couldn't find your user folder, so we can't tell what this folder holds",
});
export type Warning = keyof typeof WARNINGS;

export type Rule = Readonly<{ ok: false; reason: Reason }> | Readonly<{ ok: true; host: string; mirror: string; warn?: Warning }>;

const BAD_CHARS = /[\x00-\x1f\x7f"',]/;

/** The rule, on a resolved path. */
export function folderRule(os: Os, home: string, path: string): Rule {
  const win = os === "win";
  const norm = (value: string): string => {
    let s = String(value ?? "");
    if (!win) return s;
    s = s.replaceAll("/", "\\");
    if (s.startsWith("\\\\?\\UNC\\")) s = `\\\\${s.slice(8)}`;
    else if (s.startsWith("\\\\?\\")) s = s.slice(4);
    return s;
  };
  const p = norm(path);
  if (!p) return { ok: false, reason: "not-absolute" };
  if (BAD_CHARS.test(p)) return { ok: false, reason: "characters" };
  if ([...p].some((c, i) => c === ":" && !(win && i === 1 && /^[A-Za-z]$/.test(p[0] ?? "")))) return { ok: false, reason: "characters" };
  if (win && p.startsWith("\\\\")) return { ok: false, reason: "network" };
  if (!(win ? /^[A-Za-z]:\\/.test(p) : p.startsWith("/"))) return { ok: false, reason: "not-absolute" };
  const split = (s: string) => s.split(win ? "\\" : "/").filter((x) => x !== "");
  const segs = split(p);
  if (segs.some((s) => s === "." || s === "..")) return { ok: false, reason: "not-canonical" };
  if (win && segs.some((s, i) => i > 0 && /[. ]$/.test(s))) return { ok: false, reason: "name" };
  if (win && segs.some((s) => /~\d/.test(s))) return { ok: false, reason: "short-name" };
  const first = segs[0] ?? "";
  const host = win ? (segs.length === 1 ? `${first}\\` : segs.join("\\")) : `/${segs.join("/")}`;
  const mirror = win ? `/host/${first.charAt(0).toLowerCase()}${segs.length > 1 ? `/${segs.slice(1).join("/")}` : ""}` : `/host${segs.length ? `/${segs.join("/")}` : ""}`;
  const warn = warning(win, segs, split(norm(home)));
  return warn ? { ok: true, host, mirror, warn } : { ok: true, host, mirror };
}

function warning(win: boolean, segs: readonly string[], homeSegs: readonly string[]): Warning | undefined {
  const fold = (s: string) => s.normalize("NFC").toLowerCase();
  const P = segs.map(fold);
  const H = homeSegs.map(fold);
  const prefix = (a: readonly string[], b: readonly string[]) => a.length <= b.length && a.every((x, i) => x === b[i]);
  // No user folder to measure from (Buzz could not resolve ~, or it is the root): every folder warns, so none is shared without a yes.
  if (!H.length) return "no-home";
  if (H.length && prefix(P, H)) return P.length === H.length ? "home" : "contains-home";
  if (P.length <= (win ? 1 : 0)) return "drive-root";
  if (H.length && prefix(H, P)) {
    const rel = P.slice(H.length);
    if ((rel[0] ?? "").startsWith(".")) return "hidden";
    if (SYSTEM.includes(rel[0] ?? "")) return "system";
  }
  if (P.some((s) => CREDENTIALS.includes(s))) return "credentials";
  return undefined;
}

// ---------------------------------------------------------------------------------------------------------------------------------

declare const checked: unique symbol;
/** A folder the rule let through, with the person's yes when it needed one. Only `checkFolder` makes one. */
export type CheckedFolder = Readonly<{ host: string; mirror: string; [checked]: true }>;

export type Check =
  | Readonly<{ state: "refused"; path: string; why: string }>
  | Readonly<{ state: "needs-yes"; path: string; why: string; warn: Warning }>
  | Readonly<{ state: "ok"; folder: CheckedFolder; warn?: Warning }>;

/** The rule for one resolved path, and the yes it needs. With no user folder known (`home` empty), every path needs the yes (no-home). */
export function checkFolder(os: Os, home: string, resolved: string, yes: boolean): Check {
  const r = folderRule(os, home, resolved);
  if (!r.ok) return { state: "refused", path: resolved, why: REASONS[r.reason] };
  if (r.warn && !yes) return { state: "needs-yes", path: r.host, why: WARNINGS[r.warn], warn: r.warn };
  const folder = { host: r.host, mirror: r.mirror } as unknown as CheckedFolder;
  return r.warn ? { state: "ok", folder, warn: r.warn } : { state: "ok", folder };
}

/**
 * docker's words for the folders: `-v <host>:<mirror>` for each, and `-e GP_FOLDERS=<json>` with the home and the pairs. A mount that is
 * not one the rule makes now (an edited value) is refused here too, and the same mirror is mounted once. Nothing for no folders.
 */
export function mountArgs(os: Os, home: string, folders: readonly CheckedFolder[]): string[] {
  const args: string[] = [];
  const pairs: { host: string; path: string }[] = [];
  const seen = new Set<string>();
  for (const f of folders) {
    const r = folderRule(os, home, f.host);
    if (!r.ok || r.mirror !== f.mirror || r.host !== f.host) throw new Error(`${f.host} is not a folder that can be mounted`);
    if (seen.has(r.mirror)) continue;
    seen.add(r.mirror);
    args.push("-v", `${r.host}:${r.mirror}`);
    pairs.push({ host: r.host, path: r.mirror });
  }
  if (pairs.length) args.push("-e", `GP_FOLDERS=${JSON.stringify({ home, folders: pairs })}`);
  return args;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// This computer: its system, its user folder, where Windows keeps Desktop, Documents and Downloads, and the folder picker.

/** The ids of the pickers and the known-folder reader in manifest.json's `host.processes`. */
export const FOLDER_PROCESS = { pickMac: "pick-folder", pickWindows: "pick-folder-windows", knownWindows: "known-folders-windows" } as const;

export type Known = Readonly<{ Desktop?: string; Documents?: string; Downloads?: string }>;

export type FolderHost = Readonly<{
  os(): Promise<Os>;
  home(): Promise<string>;
  /** The resolved path of a folder that is there, or undefined. */
  resolve(path: string): Promise<string | undefined>;
  /** Where this computer keeps Desktop, Documents and Downloads (OneDrive's, on Windows, when it moved them). */
  known(): Promise<Known>;
  /** One folder from the system's picker, or undefined when the person cancels or there is no picker. */
  pick(): Promise<string | undefined>;
}>;

type Ended = { started: false } | { started: true; code: number | null; stdout: string };

async function runProcess(host: Host, id: string): Promise<Ended> {
  if (typeof host.spawn !== "function") return { started: false };
  let stdout = "";
  try {
    const proc = await host.spawn(id, { onStdout: (data) => void (stdout.length < 64 * 1024 && (stdout += data)) });
    await proc.end().catch(() => undefined);
    return { started: true, code: await proc.exited, stdout };
  } catch {
    return { started: false };
  }
}

/** Text that a Windows process printed as base64 of UTF-8 (the console's own encoding is not UTF-8). */
export function fromBase64(text: string): string | undefined {
  const t = text.trim();
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(t) || t === "") return undefined;
  try {
    const bytes = Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

export function createFolderHost(host: Host, platform: () => string = () => (typeof navigator === "undefined" ? "" : navigator.platform)): FolderHost {
  const resolve = async (path: string): Promise<string | undefined> => {
    if (typeof host.resolveDirectory !== "function") return undefined;
    try {
      return await host.resolveDirectory(path, { create: false });
    } catch {
      return undefined;
    }
  };
  const home = async () => (await resolve("~")) ?? "";
  const os = async (): Promise<Os> => {
    if (/^[A-Za-z]:\\/.test(await home())) return "win";
    return /mac/i.test(platform()) ? "mac" : /win/i.test(platform()) ? "win" : "linux";
  };
  return {
    os,
    home,
    resolve,
    async known() {
      if ((await os()) === "win") {
        const ended = await runProcess(host, FOLDER_PROCESS.knownWindows);
        if (!ended.started || ended.code !== 0) return {};
        try {
          const parsed: unknown = JSON.parse(fromBase64(ended.stdout) ?? "{}");
          const pick = (k: string) => (typeof parsed === "object" && parsed !== null && typeof (parsed as Record<string, unknown>)[k] === "string" ? ((parsed as Record<string, string>)[k] as string) : undefined);
          const out: Record<string, string> = {};
          for (const k of ["Desktop", "Documents", "Downloads"]) {
            const v = pick(k);
            if (v) out[k] = v;
          }
          return out;
        } catch {
          return {};
        }
      }
      const h = await home();
      return h ? { Desktop: `${h}/Desktop`, Documents: `${h}/Documents`, Downloads: `${h}/Downloads` } : {};
    },
    async pick() {
      const win = (await os()) === "win";
      const ended = await runProcess(host, win ? FOLDER_PROCESS.pickWindows : FOLDER_PROCESS.pickMac);
      if (!ended.started || ended.code !== 0) return undefined;
      const path = win ? fromBase64(ended.stdout) : ended.stdout.replace(/\r?\n$/, "");
      return path && !/[\r\n\0]/.test(path) ? path : undefined;
    },
  };
}

/** A chosen folder as the config keeps it: the path, and the person's yes when the rule asked for one. */
export type Chosen = Readonly<{ path: string; yes?: true }>;

/** The chosen folders, checked now: resolved again, then the rule, then the yes. Each that cannot be shared is said, not mounted. */
export async function checkChosen(fh: FolderHost, chosen: readonly Chosen[]): Promise<{ os: Os; home: string; folders: CheckedFolder[]; left: string[] }> {
  const [os, home] = await Promise.all([fh.os(), fh.home()]);
  const folders: CheckedFolder[] = [];
  const left: string[] = [];
  for (const c of chosen) {
    const resolved = await fh.resolve(c.path);
    if (resolved === undefined) {
      left.push(`${c.path}: not a folder on this computer`);
      continue;
    }
    const r = checkFolder(os, home, resolved, c.yes === true);
    if (r.state === "ok") folders.push(r.folder);
    else left.push(`${r.path}: ${r.why}${r.state === "needs-yes" ? " (it was not confirmed)" : ""}`);
  }
  return { os, home, folders, left };
}

/** The config's folders, or none: only well-formed entries are read. */
export function chosenOf(config: unknown): Chosen[] {
  const list = typeof config === "object" && config !== null ? (config as Record<string, unknown>).folders : undefined;
  if (!Array.isArray(list)) return [];
  return list
    .filter((c): c is { path: string; yes?: unknown } => typeof c === "object" && c !== null && typeof (c as Record<string, unknown>).path === "string")
    .map((c) => (c.yes === true ? { path: c.path, yes: true as const } : { path: c.path }));
}

// Edit folders: an agent's container made again with another list of folders, its data volume kept. Docker cannot change a container's
// mounts, so the container goes (`rm -f`, the container alone: never `volume rm`, never the update helper) and a new one starts from the
// image it ran, with the same volume and the new folders. Before anything goes, the container must answer with this agent's key. The new
// list is built from the person's choices, each checked again (folders.ts), never from the old container's mounts. If the new container
// does not start (on a Mac, Docker Desktop may not share the folder yet), the old folders, as the old container's own check listed them and
// checked again, go back on a new container, and the person is told why.
import { imageCall } from "../commands";
import { commands } from "./commands";
import { LIMITS } from "./constants";
import { checkChosen, checkFolder, mountArgs, type Chosen, type CheckedFolder, type FolderHost } from "./folders";
import { containerOf, volumeOf } from "./names";
import { parseGp, parseStatus } from "./protocol";
import { lastLine, run, type StartDocker } from "./run";

export type EditResult =
  | Readonly<{ kind: "done"; shared: number; left: readonly string[] }>
  | Readonly<{ kind: "rolled-back"; why: string }>
  | Readonly<{ kind: "refused"; why: string }>
  | Readonly<{ kind: "failed"; why: string }>;

/**
 * Whether the agent's tab offers Edit folders: only where Buzz resolves folders, and never for a key-in-Buzz agent (src/bridge/). Edit
 * folders starts the container again with Create's words, and Buzz's keeper starts a key-in-Buzz agent's container with its own, so an edit
 * there would leave the agent with a container its bridge does not expect.
 */
export function offerEditFolders(input: Readonly<{ bridged: boolean; folders: boolean }>): boolean {
  return input.folders && !input.bridged;
}

/** The pairs `gp folders --json` prints, as its `GP_FOLDERS=` line: the folders the agent has now. Undefined for anything else. */
export function parseFolders(stdout: string): { host: string; path: string }[] | undefined {
  const line = parseGp(stdout).values.get("FOLDERS");
  if (line === undefined) return undefined;
  try {
    const list: unknown = JSON.parse(line);
    if (!Array.isArray(list)) return undefined;
    return list.filter((f): f is { host: string; path: string } => typeof f?.host === "string" && typeof f?.path === "string");
  } catch {
    return undefined;
  }
}

/** What the agent has now: the folders' host paths, for the form, or undefined when the container did not say. */
export async function currentFolders(start: StartDocker, slug: string, signal: AbortSignal): Promise<string[] | undefined> {
  const ran = await run(start, commands.folders(slug), { timeoutMs: LIMITS.quick, signal });
  return ran.kind === "exit" && ran.code === 0 ? parseFolders(ran.stdout)?.map((f) => f.host) : undefined;
}

export async function editFolders(start: StartDocker, fh: FolderHost, input: Readonly<{ slug: string; pubkey: string; chosen: readonly Chosen[]; signal: AbortSignal }>): Promise<EditResult> {
  const { slug, pubkey, chosen, signal } = input;
  const quick = { timeoutMs: LIMITS.quick, signal };

  // 1. The container is this agent's: its own status names the agent's key. A container that cannot say is not touched.
  const status = await run(start, commands.status(slug), quick);
  const read = status.kind === "exit" && status.code === 0 ? parseStatus(status.stdout) : undefined;
  if (read?.status?.agentPubkey !== pubkey) {
    return { kind: "refused", why: read?.status ? `${containerOf(slug)} belongs to another agent: nothing was changed.` : `${containerOf(slug)} did not answer with this agent's key (is it running?): nothing was changed.` };
  }

  // 2. The new folders, checked now, and the old ones, as the container listed them, checked again.
  const next = await checkChosen(fh, chosen);
  const newMounts = mountArgs(next.os, next.home, next.folders);
  const listed = await run(start, commands.folders(slug), quick);
  const old = listed.kind === "exit" && listed.code === 0 ? parseFolders(listed.stdout) : undefined;
  if (old === undefined) return { kind: "refused", why: "The agent did not say which folders it has now, so nothing was changed. Update GHOST Protocol first." };
  const oldFolders: CheckedFolder[] = [];
  for (const f of old) {
    const r = checkFolder(next.os, next.home, f.host, true);
    if (r.state === "ok" && r.folder.mirror === f.path) oldFolders.push(r.folder);
  }
  const oldMounts = mountArgs(next.os, next.home, oldFolders);

  // 3. The image it runs, so that an edit is never an update.
  const image = await run(start, imageCall(slug), quick);
  const ref = image.kind === "exit" && image.code === 0 ? image.stdout.trim() : "";
  if (ref === "" || ref.startsWith("-") || /\s/.test(ref)) return { kind: "refused", why: "Docker did not say which image the agent runs, so nothing was changed." };

  // 4. The container goes, the volume stays, and a new one starts.
  const gone = await run(start, commands.removeAgent(slug), { timeoutMs: LIMITS.start, signal });
  if (gone.kind !== "exit" || gone.code !== 0) return { kind: "failed", why: `Docker could not stop the agent's container${gone.kind === "exit" && lastLine(gone.stderr) ? `: ${lastLine(gone.stderr)}` : "."} Nothing else was changed.` };
  const made = await run(start, commands.start(slug, newMounts, ref), { timeoutMs: LIMITS.start, signal });
  if (made.kind === "exit" && made.code === 0) return { kind: "done", shared: next.folders.length, left: next.left };

  // 5. Back to the folders it had.
  const why = made.kind === "exit" ? lastLine(made.stderr) : made.kind;
  await run(start, commands.removeAgent(slug), { timeoutMs: LIMITS.start, signal });
  const back = await run(start, commands.start(slug, oldMounts, ref), { timeoutMs: LIMITS.start, signal });
  if (back.kind === "exit" && back.code === 0) {
    return { kind: "rolled-back", why: `Docker could not start the agent with those folders${why ? ` (${why})` : ""}. On a Mac, Docker Desktop may need the folder under Settings → Resources → File sharing. The agent runs again with the folders it had.` };
  }
  return { kind: "failed", why: `Docker could not start the agent again${why ? ` (${why})` : ""}. Its data is safe in the volume ${volumeOf(slug)}: restart Docker Desktop and press Save again.` };
}

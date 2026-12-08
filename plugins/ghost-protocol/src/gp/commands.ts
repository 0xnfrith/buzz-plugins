// Every `docker` call this plugin makes to make or remove an agent, built here and nowhere else. Each is written as the whole command line
// the interface note gives, and `make` checks that it begins with its process's declared words (processes.ts) before it hands over only
// what follows them. A page, a form field or a status never supplies a word of its own, and a secret (a Claude token, a login code) is
// never one: it goes on stdin.
import { IMAGE, UPDATER_COMMAND } from "./constants";
import { containerOf, updaterOf, volumeOf } from "./names";
import { PROCESS, type Call } from "../docker";
import { DECLARED } from "./processes";

/** The Docker socket, as Docker Desktop on macOS and Windows and Docker on Linux all take it. */
const SOCKET = "/var/run/docker.sock";

/**
 * The folder words, checked once more: only pairs of `-v <path>:/host/...` and one `-e GP_FOLDERS=...`, so that no other docker option (a
 * port, a privilege, another mount) can come in through them.
 */
function mountWords(mounts: readonly string[]): readonly string[] {
  for (let at = 0; at < mounts.length; at += 2) {
    const flag = mounts[at];
    const value = mounts[at + 1] ?? "";
    const ok = (flag === "-v" && /^[^\0]+:\/host(\/[^:]*)?$/.test(value) && value.split(":/host").length === 2) || (flag === "-e" && at === mounts.length - 2 && value.startsWith("GP_FOLDERS={"));
    if (!ok) throw new Error(`"${flag} ${value}" is not a folder's mount`);
  }
  return mounts;
}

/** An image's name as docker takes it: no option, no space. */
function imageWord(image: string): true {
  if (image === "" || image.startsWith("-") || /[\s\0]/.test(image)) throw new Error(`"${image}" is not an image`);
  return true;
}

function make(process: Call["process"], ...line: string[]): Call {
  const fixed: readonly string[] = DECLARED[process] ?? [];
  if (fixed.some((word, at) => line[at] !== word)) throw new Error(`"${line.join(" ")}" does not begin with the words of ${process}`);
  return { process, args: line.slice(fixed.length) };
}

/**
 * The agent's image, pinned by tag and digest. An image that is not (constants.ts) is an empty name, and no command is built with an empty
 * name: not the pull, which would not begin with the manifest's words, and not a `docker run` either, which would get an empty image.
 */
function pinned(): string {
  if (IMAGE === "") throw new Error("the agent's image is not pinned by tag and digest");
  return IMAGE;
}

export const commands = {
  /** The agent's image. */
  pull: (): Call => make(PROCESS.pull, "pull", pinned()),

  /** Makes the agent's key in its data volume and prints its public key. The same volume gives the same key. */
  init: (slug: string, name: string, relay: string, owner: string): Call =>
    make(PROCESS.runInit, "run", "--rm", "-v", `${volumeOf(slug)}:/data`, pinned(), "init", "--name", name, "--relay", relay, "--owner", owner),

  /**
   * Sets up the volume of an agent whose key Buzz Desktop holds (the Desktop-key type, src/bridge/): no key is made in it, and its
   * public key is the one given. A volume that holds a key already is refused by GHOST Protocol.
   */
  initBridged: (slug: string, name: string, relay: string, owner: string, agent: string): Call =>
    make(PROCESS.runInit, "run", "--rm", "-v", `${volumeOf(slug)}:/data`, pinned(), "init", "--name", name, "--relay", relay, "--owner", owner, "--agent", agent),

  /** The container's end of the Desktop bridge: its stdin and stdout are the bridge's lines (src/bridge/link.ts). */
  bridge: (slug: string): Call => make(PROCESS.exec, "exec", "-i", containerOf(slug), "gp", "bridge"),

  /** The container's state, or docker's "no such object" when it is not there. The helper's too: it is a container. */
  state: (container: string): Call => make(PROCESS.inspectState, "inspect", "--format", "{{.State.Status}}", container),

  /**
   * The agent, with its data volume and the folders chosen for it: `mounts` is folders.ts `mountArgs`, the only maker of those words
   * (each `-v <folder>:<its mirror>`, and `-e GP_FOLDERS=...`). Empty for none. The image is given when the container is made again
   * with other folders (Edit folders): the one it ran, so an edit is never an update.
   */
  start: (slug: string, mounts: readonly string[] = [], image: string = pinned()): Call =>
    imageWord(image) &&
    make(PROCESS.runAgent, "run", "-d", "--restart", "unless-stopped", "--name", containerOf(slug), "-v", `${volumeOf(slug)}:/data`, ...mountWords(mounts), image),

  /** The agent's container alone, its helper and data volume left as they are: Edit folders makes it again at once. */
  removeAgent: (slug: string): Call => make(PROCESS.rm, "rm", "-f", containerOf(slug)),

  /** The folders the agent has now, as its own check of them found them (`gp folders --json`). */
  folders: (slug: string): Call => make(PROCESS.exec, "exec", containerOf(slug), "gp", "folders", "--json"),

  /** The update helper: the agent's own image and tag with another command, and the Docker socket. Only after a yes. */
  startUpdater: (slug: string): Call =>
    make(PROCESS.runUpdater, "run", "-d", "--restart", "unless-stopped", "-v", `${SOCKET}:${SOCKET}`, "--name", updaterOf(slug), pinned(), ...UPDATER_COMMAND, "--target", containerOf(slug)),

  /** A container that exists and is not running. */
  restart: (container: string): Call => make(PROCESS.restart, "restart", container),

  /** The owner's attestation on stdin. */
  authTagSet: (slug: string): Call => make(PROCESS.exec, "exec", "-i", containerOf(slug), "gp", "auth-tag", "set"),

  claudeStatus: (slug: string): Call => make(PROCESS.exec, "exec", containerOf(slug), "gp", "claude", "status"),
  /** Way A: prints an address, then waits for the code on stdin. */
  claudeLogin: (slug: string): Call => make(PROCESS.exec, "exec", "-i", containerOf(slug), "gp", "claude", "login"),
  /** Way B: a setup token on stdin. */
  claudeToken: (slug: string): Call => make(PROCESS.exec, "exec", "-i", containerOf(slug), "gp", "claude", "token"),

  status: (slug: string): Call => make(PROCESS.exec, "exec", containerOf(slug), "gp", "status", "--json"),

  /** The agent and its helper. `-f` makes a missing container no failure. */
  remove: (slug: string): Call => make(PROCESS.rm, "rm", "-f", containerOf(slug), updaterOf(slug)),
  /** The agent's key and memory, for good. Only after the person was warned. */
  removeData: (slug: string): Call => make(PROCESS.volumeRm, "volume", "rm", volumeOf(slug)),
} as const;

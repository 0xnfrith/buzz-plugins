import manifest from "../../manifest.json";
import { WORDS as DOCKER_WORDS } from "../docker";
import { OTHER_INTERFACE, REFUSED_NOT_MEMBER } from "../words";

// Everything the create flow takes from outside this plugin, in one place. Each is a single value to change when GHOST Protocol (GP)
// fixes it: the plugin's code reads these and holds no copy.

/**
 * The image's form: a registry (with a port, if it has one) and a path ending in `ghost-protocol`, a tag that is not `latest`, and a sha256
 * digest of 64 lower-case hex digits. A bare tag, a bare digest, a short or upper-case digest and anything after the digest are not it.
 */
export const PINNED_IMAGE =
  /^(?!.*\/ghost-protocol:latest@)[a-z0-9]+(?:[.-][a-z0-9]+)*(?::[0-9]+)?(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*\/ghost-protocol:[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}@sha256:[0-9a-f]{64}$/;

/**
 * The agent's one image, pinned: `<registry>/ghost-protocol:<exact tag>@sha256:<64 lower-case hex>`, as the `pull` process in manifest.json
 * names it (that is the only place it is written, so the review shows the image the plugin may pull and the code runs the same one). The
 * tag tells a person which version it is; the digest is what Docker checks, and a tag can be moved after it was tested where a digest
 * cannot. A bare tag and a bare digest are refused: the image is then an empty name, so the pull does not begin with the words the manifest
 * declares and Create stops before it runs anything. The manifest names the public image `ghcr.io/0xnfrith/ghost-protocol` at version
 * 0.23.36 by the digest that release pins. The pin is made after the release is promoted from a pre-release, so the plain `0.23.36` tag
 * exists too, and Docker finds the image by its digest. A new release is a new tag and digest in that one entry.
 */
export const IMAGE = pinnedOrNothing((manifest.host.processes.find((process) => process.id === "pull")?.args ?? [])[1]);

function pinnedOrNothing(image: string | undefined): string {
  return image !== undefined && PINNED_IMAGE.test(image) ? image : "";
}

/** The interface number this plugin was written to (`GP_INTERFACE=` and the status's `interface`). Any other number stops Create. */
export const INTERFACE = 1;

/**
 * What the update helper runs, after the image and before `--target gp-<slug>`: the agent's own image with a different command, which
 * GHOST Protocol has fixed as `updater --target gp-<slug>`.
 */
export const UPDATER_COMMAND: readonly string[] = ["updater"];

/**
 * Which Claude sign-in the form leads with. Both are built; GP says which is the first choice.
 * - "login": the form shows an address from `gp claude login`, the person signs in there and pastes the code back. This is Claude Code's
 *   own full sign-in, and the one way the person's claude.ai connectors load in the agent.
 * - "token": the person pastes a setup token they made with `claude setup-token`. Claude Code's documentation says such a token cannot
 *   load claude.ai connectors, so it is the fallback, for someone who cannot sign in at an address.
 */
export type ClaudeWay = "login" | "token";
export const CLAUDE_LEADS: ClaudeWay = "login";

/** The words the interface and the brief fix; the three that the status screen shows too are its own constants. */
export const WORDS = {
  selfUpdateQuestion: "Let GHOST Protocol update itself? It needs control of Docker to swap in new versions. You can say no and update by hand.",
  docker: DOCKER_WORDS.unavailable,
  unknownInterface: OTHER_INTERFACE,
  refused: REFUSED_NOT_MEMBER,
  /** What Create says of a config saved with the old "hosted" place, from before the hosted personal agent was built. */
  oldHosted: "This agent was saved with an older Hosted setting, from before hosted agents were made here. Make it again from New agent: choose Personal agent, hosted for one on Megatech's machine, or Personal agent, this computer.",
} as const;

/** How long each command may take before Create gives up on it. */
export const LIMITS = {
  /** The image is large. */
  pull: 15 * 60_000,
  init: 2 * 60_000,
  start: 60_000,
  quick: 30_000,
  /** The person has to sign in with Claude and copy a code back. */
  login: 15 * 60_000,
  /** From the agent starting to `running`. */
  running: 2 * 60_000,
  /** Between two looks at `gp status --json` while Create waits. */
  pollMs: 1_500,
} as const;

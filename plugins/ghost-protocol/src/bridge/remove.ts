// The agent tab's Remove for an agent whose key Buzz holds (the "Megatech, key in Buzz" type): what GHOST Protocol keeps on this computer
// for it, its container and its data volume, which holds its memory and its Claude sign-in. The plugin removes them itself once Buzz's
// Delete takes the agent off Buzz's list (keeper.ts). When Buzz cannot finish a Delete, the card stays and offers nothing more, and this is
// how the owner removes them. It never touches Buzz's card, which is Buzz's to delete.
//
// The rules, kept here so they are tested without a page:
// - it is offered only on a bridged agent's tab, only once the tab has found the container to be this agent's, and only while Buzz does
//   not run the agent (one that runs would be given a new, empty container at once);
// - it asks first, and nothing is removed without that yes;
// - the removal itself asks the container whose it is again (flow.ts, removeBridged) and leaves one that answers for another agent.

export type RemoveOutcome = "removed" | "another-agent" | "running" | "unknown";

export type RemoveStep =
  | Readonly<{ kind: "idle" }>
  | Readonly<{ kind: "confirming" }>
  | Readonly<{ kind: "removing" }>
  | Readonly<{ kind: "removed" }>
  | Readonly<{ kind: "kept"; why: string }>
  | Readonly<{ kind: "failed"; why: string }>;

export const IDLE: RemoveStep = { kind: "idle" };

/** Whether the tab offers Remove: a bridged agent's, whose container the tab found to be its own, that Buzz does not run now. */
export function offerRemove(input: Readonly<{ bridged: boolean; guard: string; running: boolean }>): boolean {
  return input.bridged && input.guard === "ok" && !input.running;
}

/** The next step of the dialog: Remove asks, Cancel goes back, and only a yes while it asks starts the removal. */
export function nextStep(step: RemoveStep, action: "ask" | "cancel" | "confirm"): RemoveStep {
  if (action === "ask" && (step.kind === "idle" || step.kind === "failed" || step.kind === "kept")) return { kind: "confirming" };
  if (action === "cancel" && step.kind === "confirming") return IDLE;
  if (action === "confirm" && step.kind === "confirming") return { kind: "removing" };
  return step;
}

/** Runs the removal for a step that is `removing`, and only then; any other step comes back as it was, and nothing is asked of Docker. */
export async function runRemove(step: RemoveStep, remove: () => Promise<RemoveOutcome>, words: RemoveWords): Promise<RemoveStep> {
  if (step.kind !== "removing") return step;
  try {
    const outcome = await remove();
    if (outcome === "removed") return { kind: "removed" };
    return { kind: "kept", why: outcome === "another-agent" ? words.anotherAgent : outcome === "running" ? words.running : words.unknown };
  } catch (error) {
    return { kind: "failed", why: error instanceof Error && error.message ? error.message : words.failed };
  }
}

export type RemoveWords = Readonly<{ anotherAgent: string; running: string; unknown: string; failed: string }>;

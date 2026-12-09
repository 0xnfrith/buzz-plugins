// The tab GHOST Protocol adds to its own agents' panel in Buzz: what is known of the agent on this computer. It shows the status screen
// (src/ui/StatusScreen.tsx: state, version, relay, Update, Roll back, Restart, Stop) and the agent's Claude sign-in. The agent's container
// is found by the name it was made with: the plugin wrote the pair down when it made the agent (src/gp/book.ts), and a name that no
// longer matches still finds the container the agent was made with. Nothing here acts on a container that is not the agent's
// (src/gp/guard.ts): the buttons and the token field only appear once the container's own status names this agent's key.
import type { TabAgent } from "../agents.d";
import type { Host } from "../buzz";
import type { Book } from "../gp/book";
import { verifyContainer, type Guard } from "../gp/guard";
import { slugFromName } from "../gp/names";
import { React } from "../react";
import { createClaudePanel } from "./ClaudePanel";
import { createStatusScreen } from "./StatusScreen";
import type { FolderHost } from "../gp/folders";
import { createFoldersPanel } from "./FoldersPanel";
import { offerEditFolders } from "../gp/editfolders";
import { BRIDGE_WORDS } from "../words";
import { IDLE, nextStep, offerRemove, runRemove, type RemoveOutcome, type RemoveStep } from "../bridge/remove";

/** What the tab knows of an agent of the "Megatech, key in Buzz" type (src/bridge/): its container's name, and how its bridge is. */
export type BridgedView = Readonly<{
  is(agent: TabAgent): boolean;
  slug(agent: TabAgent): string | undefined;
  problem(pubkey: string): string | undefined;
  /** Whether Buzz runs the agent now. */
  running(pubkey: string): boolean;
  /** Removes the agent's container and data volume (src/bridge/remove.ts). */
  remove(pubkey: string): Promise<RemoveOutcome>;
}>;

const W = BRIDGE_WORDS.remove;

/** The bridged agent's Remove: it asks first, and the removal asks the container whose it is again. Buzz's card is left alone. */
function RemovePanel({ slug, remove }: { slug: string; remove: () => Promise<RemoveOutcome> }) {
  const [step, setStep] = React.useState<RemoveStep>(IDLE);
  const go = (action: "ask" | "cancel" | "confirm") => {
    const next = nextStep(step, action);
    setStep(next);
    if (next.kind === "removing") void runRemove(next, remove, W).then(setStep);
  };
  return (
    <div className="gp-create gp-hint" data-gp="bridged-remove">
      <p>{W.lead}</p>
      {step.kind === "confirming" ? (
        <>
          <p role="alert" data-gp="bridged-remove-ask">
            {W.ask(`gp-${slug}`)}
          </p>
          <div className="gp-buttons">
            <button type="button" className="gp-button" data-gp="bridged-remove-confirm" onClick={() => go("confirm")}>
              {W.confirm}
            </button>
            <button type="button" className="gp-button" onClick={() => go("cancel")}>
              {W.cancel}
            </button>
          </div>
        </>
      ) : step.kind === "removing" ? (
        <p role="status">{W.removing}</p>
      ) : step.kind === "removed" ? (
        <p role="status" data-gp="bridged-removed">
          {W.removed}
        </p>
      ) : (
        <>
          {(step.kind === "kept" || step.kind === "failed") && <p role="alert">{step.why}</p>}
          <button type="button" className="gp-button" data-gp="bridged-remove-ask-button" onClick={() => go("ask")}>
            {W.button}
          </button>
        </>
      )}
    </div>
  );
}

/** The agent's tab. `folders`: this computer's folders, for Edit folders (src/gp/folders.ts), which a key-in-Buzz agent is not offered (offerEditFolders). */
export function createAgentTab(host: Host, book: Book, bridged?: BridgedView, folders?: FolderHost) {
  const ClaudePanel = createClaudePanel(host);
  const FoldersPanel = folders ? createFoldersPanel(host, folders) : undefined;
  const StatusScreen = createStatusScreen(host);
  return function GhostProtocolTab({ agent }: { agent: TabAgent }) {
    const isBridged = bridged?.is(agent) === true;
    const written = book.get(agent.pubkey);
    const slug = written ?? (isBridged ? bridged?.slug(agent) : slugFromName(agent.name));
    const problem = isBridged ? bridged?.problem(agent.pubkey) : undefined;
    // The bridged agent's limits, said above everything else, and Buzz's own words when it refused to act for it.
    const limits = isBridged ? (
      <div className="gp-create gp-hint" data-gp="bridged-limits">
        <p>{BRIDGE_WORDS.limits}</p>
        <p>{BRIDGE_WORDS.tools}</p>
        <p>{BRIDGE_WORDS.signIn}</p>
        {problem !== undefined && (
          <p role="alert" data-gp="bridged-problem">
            {BRIDGE_WORDS.said}: {problem}
          </p>
        )}
      </div>
    ) : null;
    const [guard, setGuard] = React.useState<Guard | "checking">("checking");
    // Counts the sign-ins the agent has accepted: the status screen looks again at once for each, instead of at its next turn.
    const [signedIn, setSignedIn] = React.useState(0);
    React.useEffect(() => {
      if (slug === undefined) return;
      const abort = new AbortController();
      setGuard("checking");
      void verifyContainer(host, slug, agent.pubkey, written !== undefined, abort.signal).then((answer) => {
        if (answer !== undefined && !abort.signal.aborted) setGuard(answer);
      });
      return () => abort.abort();
    }, [slug, agent.pubkey, written !== undefined]);

    if (slug === undefined) {
      return (
        <p className="gp-create gp-hint" data-gp="no-container">
          This computer has no GHOST Protocol container for this agent.
        </p>
      );
    }
    if (guard !== "ok") {
      return (
        <>
        {limits}
        <p className="gp-create gp-hint" role={guard === "checking" ? "status" : "alert"} data-gp={guard === "checking" ? "checking" : `container-${guard}`}>
          {guard === "checking"
            ? "Looking at this agent's container…"
            : guard === "other"
              ? `This container belongs to another agent: gp-${slug} on this computer is not this agent's, so nothing here acts on it.`
              : `Nothing here acts on gp-${slug}: this computer has no record of which container is this agent's, and Docker did not say whose it is.`}
        </p>
        </>
      );
    }
    return (
      // `.gp-root` gives the status screen the page's tokens; `.gp-in-tab` takes its page-sized frame off it.
      <div className="gp-root gp-in-tab" data-gp="agent-tab">
        {limits}
        <StatusScreen key={slug} slug={slug} again={signedIn} />
        <ClaudePanel key={`claude-${slug}`} slug={slug} onSignedIn={() => setSignedIn((n) => n + 1)} />
        {FoldersPanel && offerEditFolders({ bridged: isBridged, folders: true }) ? <FoldersPanel key={`folders-${slug}`} slug={slug} pubkey={agent.pubkey} onSaved={() => setSignedIn((n) => n + 1)} /> : null}
        {bridged !== undefined && offerRemove({ bridged: isBridged, guard, running: bridged.running(agent.pubkey) }) && (
          <RemovePanel key={`remove-${slug}`} slug={slug} remove={() => bridged.remove(agent.pubkey)} />
        )}
      </div>
    );
  };
}

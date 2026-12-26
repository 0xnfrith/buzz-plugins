// The tab a content machine has in its agent panel: the machine's state from Megatech's order service, the Claude sign-in (the agent asks
// for it in a direct message), its social accounts (each connected on Zernio's page, which the order service gives an address for) and its
// videos (footage uploaded into the machine's `raw/` folder, reels read from `edited/`). A hosted personal agent's tab has the machine and
// Claude only (`hasMedia`). Every call uses the owner's session with the order service, made again without asking when it has ended
// (src/content/session.ts).
import type { Relay, TabAgent } from "../agents.d";
import type { Host } from "../buzz";
import { cancelOrder, getMachine, mediaLink, PLATFORMS, socialsLink, uploadLink, type Machine, type Others, type Platform } from "../content/api";
import { canCancel, CANCEL, cancelFailure, cancelScreen } from "../content/cancel";
import { mediaOrigin, NOT_STARTED, sessionDeps, type MachineDeps } from "../content/machine";
import { objectKey, pickVideo, readListing, safeName, sizeText, uploadFile, type Folder, type MediaFile } from "../content/media";
import { asShown, changeOthers, changeSenders, connectorName, personOf, SENDERS, short, turned, withConnector, withoutPerson, withoutSender, withPerson, type Next } from "../content/senders";
import { withSession } from "../content/session";
import { communityOf } from "../content/stage";
import type { ContentStore } from "../content/store";
import { React } from "../react";
import { isContent, productOf, type Product } from "../gp/config";
import { CLAUDE_NOTE } from "./ContentForm";
import { WAKING_MS, type Waking } from "../content/wake";
import { WakingCard, wakingPhase } from "./Waking";

export type ContentTabDeps = Readonly<{ host: Host; relay: Relay; store: ContentStore; now?: () => number; waking?: Waking }>;

const PLATFORM_NAMES: Readonly<Record<Platform, string>> = {
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
  facebook: "Facebook",
  linkedin: "LinkedIn",
  threads: "Threads",
  x: "X",
  pinterest: "Pinterest",
  bluesky: "Bluesky",
};

/** What a machine's state means to its owner. */
export function stateText(machine: Machine): string {
  switch (machine.state) {
    case "created":
      return "Made, not started yet. Finish its setup in Buzz to start it.";
    case "starting":
      return "Starting. The machine boots and connects; this takes a few minutes.";
    case "running":
      return "Running.";
    case "removed":
      return "Removed.";
    case "failed":
      return NOT_STARTED;
  }
}

/**
 * Which hosted machine an agent is, as best this computer knows it: what the order service says, then the config Buzz handed the tab, then
 * this computer's own record of the machines it made. Undefined when none of them says (a machine made elsewhere, before any of them did).
 */
export function machineProduct(agent: Pick<TabAgent, "pubkey" | "config">, store: Pick<ContentStore, "machine">, machine?: Machine): Product | undefined {
  return machine?.product ?? (isContent(agent.config) ? productOf(agent.config) : undefined) ?? store.machine(agent.pubkey)?.product;
}

/**
 * Whether the tab shows Social accounts and Videos: they are Ripper's (and the retired content machine's), and a personal agent has neither,
 * so it keeps Machine and Claude only. A machine whose product nobody says (not the service, not its config, not this computer's record)
 * shows neither: Ripper's sections are shown only to a machine known to be Ripper's or a content machine's.
 */
export const hasMedia = (product: Product | undefined): boolean => product === "ripper" || product === "content";

/**
 * Whether the machine's last word says that its agent is signed in to Claude. `online` and `idle` are said only by an agent that runs, and it
 * runs once it is signed in. One that waits for its sign-in says `busy`, and so does one at work: `busy` answers nothing, and neither does any other word.
 */
export const saysSignedIn = (machine: Pick<Machine, "state" | "lastStatus">): boolean =>
  machine.state === "running" && (machine.lastStatus === "online" || machine.lastStatus === "idle");

/** What the Claude section says to an owner whose agent is signed in, in place of how to sign in. */
export const CLAUDE_SIGNED_IN = "The agent is signed in to Claude.";

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const when = (ms: number | null) => (ms === null || ms <= 0 ? "" : new Date(ms).toLocaleString());

/** How often the tab looks at the machine again while it is open, and while it is coming online. */
const LOOK_MS = 20_000;
const WAKING_LOOK_MS = 5_000;

export function createContentTab(deps: ContentTabDeps) {
  const { host, relay, store } = deps;
  const now = deps.now ?? (() => Date.now());

  return function ContentMachineTab({ agent }: { agent: TabAgent }) {
    const snapshot = relay.snapshot();
    const viewer = snapshot.status === "ready" ? snapshot.session?.viewer : undefined;
    const community = agent.relay ?? store.machine(agent.pubkey)?.community ?? (snapshot.origin === undefined ? undefined : communityOf(snapshot.origin));
    const pubkey = agent.pubkey;
    const ownerOk = viewer !== undefined && (agent.owner === undefined || agent.owner === viewer);

    const [machine, setMachine] = React.useState<Machine | undefined>(undefined);
    const [problem, setProblem] = React.useState("");
    const [look, setLook] = React.useState(0);
    // The agent whose machine said that it is signed in, kept while the tab is open: the same agent at work says `busy`, which does not tell.
    const [signedInAgent, setSignedInAgent] = React.useState("");
    // The cancel: nothing is sent until the owner says yes to the ask.
    const [cancelStep, setCancelStep] = React.useState<"idle" | "asking" | "working" | "done" | "pending">("idle");
    const [cancelProblem, setCancelProblem] = React.useState("");
    // When this computer started the machine (src/content/wake.ts), for the waking animation.
    const [since, setSince] = React.useState<number | undefined>(() => deps.waking?.since(agent.pubkey));
    React.useEffect(() => {
      const waking = deps.waking;
      if (waking === undefined) return;
      setSince(waking.since(agent.pubkey));
      return waking.subscribe(() => setSince(waking.since(agent.pubkey)));
    }, [agent.pubkey]);
    // The waking card, and the quicker look while it shows, are a personal agent's alone.
    const phase = wakingPhase(machineProduct(agent, store, machine), machine, since, now(), WAKING_MS);

    const machineDeps: MachineDeps = { host, store, owner: () => viewer ?? "", now };
    const session = () => sessionDeps(machineDeps, community ?? "", undefined, viewer ?? "", store.machine(pubkey)?.stage);
    const call = <T,>(run: (token: string, api: ReturnType<typeof session>["api"]) => Promise<T>) => {
      const deps = session();
      return withSession(deps, (token) => run(token, deps.api));
    };
    const orderId = machine?.orderId ?? store.machine(pubkey)?.orderId;
    const cancel = () => {
      if (orderId === undefined) return;
      setCancelStep("working");
      setCancelProblem("");
      call((token, api) => cancelOrder(api, token, orderId))
        .then((cancelled) => {
          // The machine and the order are ended either way; the subscription is said to have ended only when the service says it has.
          setCancelStep(cancelScreen(cancelled));
          setLook((n) => n + 1);
        })
        .catch((error: unknown) => {
          setCancelProblem(cancelFailure(error));
          setCancelStep("asking");
        });
    };

    React.useEffect(() => {
      if (!ownerOk || community === undefined) return;
      let gone = false;
      const read = () =>
        call((token, api) => getMachine(api, token, pubkey))
          .then((next) => {
            if (gone) return;
            setMachine(next);
            if (saysSignedIn(next)) setSignedInAgent(pubkey);
            setProblem("");
          })
          .catch((error: unknown) => !gone && setProblem(messageOf(error)));
      void read();
      const timer = setInterval(() => void read(), phase === "coming" ? WAKING_LOOK_MS : LOOK_MS);
      return () => {
        gone = true;
        clearInterval(timer);
      };
    }, [ownerOk, community, pubkey, look, phase === "coming", since]);

    const media = hasMedia(machineProduct(agent, store, machine));

    if (!ownerOk || community === undefined) {
      return (
        <p className="gp-create gp-hint" role="status" data-gp="content-tab-signed-out">
          Sign in to this agent&rsquo;s community as its owner to see its machine.
        </p>
      );
    }

    return (
      <div className="gp-root gp-in-tab" data-gp="content-tab">
        <section className="gp-create" aria-label="Machine">
          <h3 className="gp-section-title">Machine</h3>
          {phase !== undefined && <WakingCard phase={phase} />}
          <p className="gp-hint" role="status" data-gp="machine-state">
            {machine === undefined ? (problem === "" ? "Asking Megatech…" : "") : stateText(machine)}
          </p>
          {machine?.lastSeenAt ? <p className="gp-hint">Last heard from {when(machine.lastSeenAt)}{machine.lastStatus ? ` (${machine.lastStatus})` : ""}.</p> : null}
          {problem !== "" && (
            <p className="gp-hint gp-problem" role="alert">
              {problem}
            </p>
          )}
          <div className="gp-row">
            <button type="button" className="gp-button" onClick={() => setLook((n) => n + 1)}>
              Look again
            </button>
          </div>
          {canCancel(machine) && cancelStep === "idle" && (
            <div className="gp-row">
              <button type="button" className="gp-button" data-gp="cancel" onClick={() => setCancelStep("asking")}>
                {CANCEL.button}
              </button>
            </div>
          )}
          {(cancelStep === "asking" || cancelStep === "working") && (
            <div role="group" aria-label="Cancel this agent" data-gp="cancel-ask">
              <p className="gp-hint">{CANCEL.ask}</p>
              {cancelProblem !== "" && (
                <p className="gp-hint gp-problem" role="alert">
                  {cancelProblem}
                </p>
              )}
              <div className="gp-row">
                <button type="button" className="gp-button" data-gp="cancel-yes" disabled={cancelStep === "working"} onClick={cancel}>
                  {cancelStep === "working" ? CANCEL.working : CANCEL.yes}
                </button>
                <button type="button" className="gp-button" data-gp="cancel-keep" disabled={cancelStep === "working"} onClick={() => { setCancelStep("idle"); setCancelProblem(""); }}>
                  {CANCEL.keep}
                </button>
              </div>
            </div>
          )}
          {cancelStep === "done" && (
            <p className="gp-hint" role="status" data-gp="cancel-done">
              {CANCEL.done}
            </p>
          )}
          {cancelStep === "pending" && (
            <p className="gp-hint gp-problem" role="alert" data-gp="cancel-pending">
              {CANCEL.notEnded}
            </p>
          )}
          <p className="gp-hint">{CANCEL.deleting}</p>
        </section>

        {(machine?.state === "starting" || machine?.state === "running") && machine.agentPubkey === pubkey && machine.senders.length > 0 && viewer !== undefined && (
          <section className="gp-create" aria-label={SENDERS.title} data-gp="senders">
            <h3 className="gp-section-title">{SENDERS.title}</h3>
            <p className="gp-hint">{SENDERS.hint}</p>
            {machine.others === null ? (
              <Senders key={pubkey} call={call} pubkey={pubkey} owner={viewer} senders={machine.senders} product={machineProduct(agent, store, machine)} onMachine={setMachine} />
            ) : (
              <OtherPeople key={pubkey} call={call} pubkey={pubkey} owner={viewer} others={machine.others} product={machineProduct(agent, store, machine)} onMachine={setMachine} />
            )}
          </section>
        )}

        <section className="gp-create" aria-label="Claude">
          <h3 className="gp-section-title">Claude</h3>
          <p className="gp-hint" data-gp="claude-note">{signedInAgent === pubkey ? CLAUDE_SIGNED_IN : CLAUDE_NOTE}</p>
        </section>

        {media && <Socials call={call} pubkey={pubkey} started={machine?.state === "starting" || machine?.state === "running"} />}
        {media && <Videos call={call} pubkey={pubkey} mediaOrigin={() => mediaOrigin(machineDeps, community ?? "", store.machine(pubkey)?.stage)} />}
      </div>
    );
  };

  type Call = <T>(run: (token: string, api: Parameters<typeof getMachine>[0]) => Promise<T>) => Promise<T>;

  type ListProps = Readonly<{ call: Call; pubkey: string; owner: string; product: Product | undefined; onMachine: (machine: Machine) => void }>;

  /** The list of an order service that knows no switch: whoever the owner added before, each with a Remove. Each change is the whole list, made from what Megatech holds at that moment. */
  function Senders({ call, pubkey, owner, product, senders, onMachine }: ListProps & Readonly<{ senders: readonly string[] }>) {
    const [busy, setBusy] = React.useState(false);
    const [problem, setProblem] = React.useState("");
    // One removal: the list is read again first, so that a change made elsewhere is never written over from an older copy.
    const remove = (key: string) => {
      setBusy(true);
      setProblem("");
      call((token, api) => changeSenders(api, token, pubkey, (current) => withoutSender(current, owner, key)))
        .then(onMachine)
        .catch((error: unknown) => setProblem(messageOf(error)))
        .finally(() => setBusy(false));
    };
    const others = senders.filter((key) => key !== owner);
    return (
      <>
        <p className="gp-hint">{SENDERS.byWord}</p>
        {others.length > 0 && <p className="gp-hint">{SENDERS.before(product)}</p>}
        <People keys={others} busy={busy} remove={remove} />
        <Problem text={problem} />
      </>
    );
  }

  /** The owner's switch "Other people may talk to my agent", the people, and the connectors opened for them. What gives more is asked first, and Buzz signs for it; what takes away is done at once. */
  function OtherPeople({ call, pubkey, owner, product, others, onMachine }: ListProps & Readonly<{ others: Others }>) {
    const [draft, setDraft] = React.useState("");
    // The question that is up: nothing that gives more is sent before the owner says yes to it.
    const [asking, setAsking] = React.useState<{ what: "on" } | { what: "add"; key: string } | { what: "open"; name: string } | undefined>(undefined);
    const [busy, setBusy] = React.useState(false);
    const [problem, setProblem] = React.useState("");
    const change = (make: (current: Others) => Next) => {
      setBusy(true);
      setProblem("");
      call((token, api) => changeOthers(host, api, token, owner, pubkey, make))
        .then((machine) => {
          onMachine(machine);
          setAsking(undefined);
          setDraft("");
        })
        .catch((error: unknown) => setProblem(messageOf(error)))
        .finally(() => setBusy(false));
    };
    const ask = () => {
      const person = personOf(others, owner, pubkey, draft);
      setProblem(person.ok ? "" : person.problem);
      if (person.ok) setAsking({ what: "add", key: person.key });
    };
    const turnedOn = others.on || others.paused;
    // Where it can't be turned on, and never was, there is nothing to show.
    if (!others.available && !turnedOn && others.people.length === 0) return null;
    const question = (text: string, yes: string, make: () => (current: Others) => Next) => (
      <div role="group" aria-label={SENDERS.switch} data-gp="sender-ask">
        <p className="gp-hint">{text}</p>
        <div className="gp-row">
          <button type="button" className="gp-button" data-gp="sender-yes" disabled={busy} onClick={() => change(asShown(others, make()))}>
            {busy ? SENDERS.working : yes}
          </button>
          <button type="button" className="gp-button" data-gp="sender-no" disabled={busy} onClick={() => setAsking(undefined)}>
            {SENDERS.no}
          </button>
        </div>
      </div>
    );
    // While it is off, only the ones that would be open again are shown.
    const connectors = turnedOn ? [...new Set([...others.seen, ...others.open])] : others.open;
    // The machine is not known to have the guard that shuts the connectors.
    const unguarded = others.on && !others.available && others.reason === "update";
    const shut = others.reason === null ? "" : SENDERS.why[others.reason];
    return (
      <>
        <h4 className="gp-subtitle">{SENDERS.switch}</h4>
        <p className="gp-hint" role="status" data-gp="others-state">
          {others.paused ? `${SENDERS.paused} ${shut}` : others.on ? SENDERS.on : others.available ? SENDERS.off : `${SENDERS.off} ${shut}`}
        </p>
        <p className="gp-hint" data-gp="others-meaning">
          {SENDERS.meaning(product)} {unguarded ? SENDERS.unguarded : SENDERS.limits}
        </p>
        {turnedOn ? (
          <div className="gp-row">
            <button type="button" className="gp-button" data-gp="others-off" disabled={busy} onClick={() => change(turned(false))}>
              {SENDERS.turnOff}
            </button>
          </div>
        ) : asking?.what === "on" ? (
          question(SENDERS.confirmOn(product, others), SENDERS.turnOnYes, () => turned(true))
        ) : (
          others.available && (
            <div className="gp-row">
              <button type="button" className="gp-button" data-gp="others-on" disabled={busy} onClick={() => setAsking({ what: "on" })}>
                {SENDERS.turnOn}
              </button>
            </div>
          )
        )}
        {!turnedOn && others.people.length > 0 && <p className="gp-hint">{SENDERS.kept}</p>}
        {turnedOn && others.people.length === 0 && <p className="gp-hint">{SENDERS.none}</p>}
        <People keys={others.people} busy={busy} remove={(key) => change(withoutPerson(key))} />
        {others.on && (asking?.what === "add"
          ? question(SENDERS.confirmAdd(asking.key, product, others.open), SENDERS.yes, () => withPerson(owner, pubkey, asking.key))
          : (
            <div className="gp-row">
              <label>
                {SENDERS.label}{" "}
                <input type="text" className="gp-input" data-gp="sender-key" autoComplete="off" spellCheck={false} value={draft} placeholder={SENDERS.placeholder} disabled={busy} onChange={(event) => setDraft(event.target.value)} />
              </label>
              <button type="button" className="gp-button" data-gp="sender-add" disabled={busy || draft.trim() === ""} onClick={ask}>
                {SENDERS.add}
              </button>
            </div>
          ))}
        {(turnedOn || others.open.length > 0) && (
          <>
            <h4 className="gp-subtitle">{SENDERS.connectors}</h4>
            {connectors.length === 0 ? (
              <p className="gp-hint">{SENDERS.noConnectors}</p>
            ) : (
              <ul className="gp-hint" data-gp="others-connectors">
                {connectors.map((name) => (
                  <li key={name}>
                    {connectorName(name)}{" "}
                    {others.open.includes(name) ? (
                      <>
                        ({SENDERS.opened}){" "}
                        <button type="button" className="gp-button" data-gp="connector-shut" disabled={busy} aria-label={`${SENDERS.shut} ${connectorName(name)}`} onClick={() => change(withConnector(name, false))}>
                          {SENDERS.shut}
                        </button>
                      </>
                    ) : (
                      others.on && (
                        <button type="button" className="gp-button" data-gp="connector-open" disabled={busy} aria-label={`${SENDERS.open}: ${connectorName(name)}`} onClick={() => setAsking({ what: "open", name })}>
                          {SENDERS.open}
                        </button>
                      )
                    )}
                  </li>
                ))}
              </ul>
            )}
            {asking?.what === "open" && question(SENDERS.confirmOpen(connectorName(asking.name)), SENDERS.openYes, () => withConnector(asking.name, true))}
          </>
        )}
        <Problem text={problem} />
      </>
    );
  }

  function People({ keys, busy, remove }: Readonly<{ keys: readonly string[]; busy: boolean; remove: (key: string) => void }>) {
    if (keys.length === 0) return null;
    return (
      <ul className="gp-hint" data-gp="senders-list">
        {keys.map((key) => (
          <li key={key}>
            <code title={key}>{short(key)}</code>{" "}
            <button type="button" className="gp-button" data-gp="sender-remove" disabled={busy} aria-label={`${SENDERS.remove} ${short(key)}`} onClick={() => remove(key)}>
              {SENDERS.remove}
            </button>
          </li>
        ))}
      </ul>
    );
  }

  function Problem({ text }: Readonly<{ text: string }>) {
    return text === "" ? null : (
      <p className="gp-hint gp-problem" role="alert">
        {text}
      </p>
    );
  }

  function Socials({ call, pubkey, started }: { call: Call; pubkey: string; started: boolean }) {
    const [platform, setPlatform] = React.useState<Platform>("instagram");
    const [link, setLink] = React.useState<{ platform: Platform; url: string } | undefined>(undefined);
    const [busy, setBusy] = React.useState(false);
    const [problem, setProblem] = React.useState("");
    const get = async () => {
      setBusy(true);
      setProblem("");
      setLink(undefined);
      try {
        setLink({ platform, url: await call((token, api) => socialsLink(api, token, pubkey, platform)) });
      } catch (error) {
        setProblem(messageOf(error));
      } finally {
        setBusy(false);
      }
    };
    return (
      <section className="gp-create" aria-label="Social accounts" data-gp="socials">
        <h3 className="gp-section-title">Social accounts</h3>
        <p className="gp-hint">Connect the accounts the machine posts to. Each opens the platform&rsquo;s own sign-in in your browser.{started ? "" : " The machine must be started first."}</p>
        <div className="gp-row">
          <select className="gp-input gp-select" aria-label="Platform" value={platform} disabled={busy} onChange={(event) => setPlatform(event.target.value as Platform)}>
            {PLATFORMS.map((p) => (
              <option key={p} value={p}>
                {PLATFORM_NAMES[p]}
              </option>
            ))}
          </select>
          <button type="button" className="gp-button" disabled={busy} onClick={() => void get()}>
            {busy ? "Asking…" : "Get the connect link"}
          </button>
        </div>
        {link !== undefined && (
          <p className="gp-hint">
            <a className="gp-button" href={link.url} target="_blank" rel="noopener noreferrer">
              Connect {PLATFORM_NAMES[link.platform]}
            </a>
          </p>
        )}
        {problem !== "" && (
          <p className="gp-hint gp-problem" role="alert">
            {problem}
          </p>
        )}
      </section>
    );
  }

  function Videos({ call, pubkey, mediaOrigin }: { call: Call; pubkey: string; mediaOrigin: () => string }) {
    const [path, setPath] = React.useState("");
    const [busy, setBusy] = React.useState<"" | "pick" | "upload">("");
    const [note, setNote] = React.useState("");
    const [problem, setProblem] = React.useState("");
    const [lists, setLists] = React.useState<Readonly<Record<Folder, MediaFile[] | undefined>>>({ raw: undefined, edited: undefined });
    const [links, setLinks] = React.useState<Readonly<Record<string, string>>>({});

    const list = async () => {
      setProblem("");
      try {
        const next: Record<Folder, MediaFile[]> = { raw: [], edited: [] };
        for (const folder of ["raw", "edited"] as const) {
          const prefix = objectKey(pubkey, folder);
          const link = await call((token, api) => mediaLink(api, token, pubkey, "list", prefix));
          next[folder] = await readListing(host, link.url, prefix);
        }
        setLists(next);
      } catch (error) {
        setProblem(messageOf(error));
      }
    };
    const pick = async () => {
      setBusy("pick");
      setProblem("");
      try {
        const chosen = await pickVideo(host);
        if (chosen !== undefined) setPath(chosen);
        else setNote("No file chosen. On a Mac the chooser opens here; elsewhere, paste the file's full path.");
      } finally {
        setBusy("");
      }
    };
    const upload = async () => {
      const file = path.trim();
      const name = safeName(file);
      if (file === "" || name === undefined) {
        setProblem("Give the full path of a video file.");
        return;
      }
      setBusy("upload");
      setProblem("");
      setNote(`Uploading ${name}… Large videos take a while; keep Buzz open.`);
      try {
        const link = await call((token, api) => uploadLink(api, token, pubkey, objectKey(pubkey, "raw", name)));
        await uploadFile(host, link.url, file, mediaOrigin());
        setNote(`Uploaded ${name}.`);
        setPath("");
        await list();
      } catch (error) {
        setNote("");
        setProblem(messageOf(error));
      } finally {
        setBusy("");
      }
    };
    const open = async (file: MediaFile) => {
      setProblem("");
      try {
        const link = await call((token, api) => mediaLink(api, token, pubkey, "get", file.key));
        setLinks((all) => ({ ...all, [file.key]: link.url }));
      } catch (error) {
        setProblem(messageOf(error));
      }
    };

    const rows = (folder: Folder, title: string, empty: string) => {
      const files = lists[folder];
      return (
        <div className="gp-create-fields" data-gp={`files-${folder}`}>
          <h4 className="gp-subtitle">{title}</h4>
          {files === undefined ? null : files.length === 0 ? (
            <p className="gp-hint">{empty}</p>
          ) : (
            <ul className="gp-files">
              {files.map((file) => (
                <li key={file.key} className="gp-file">
                  <span className="gp-file-name">{file.name}</span>
                  <span className="gp-hint">{sizeText(file.size)}</span>
                  {links[file.key] !== undefined ? (
                    <a className="gp-button" href={links[file.key]} target="_blank" rel="noopener noreferrer">
                      Open
                    </a>
                  ) : (
                    <button type="button" className="gp-button" onClick={() => void open(file)}>
                      Get link
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      );
    };

    return (
      <section className="gp-create" aria-label="Videos" data-gp="videos">
        <h3 className="gp-section-title">Videos</h3>
        <p className="gp-hint">Upload your footage; the machine cuts reels from it and puts them under Reels.</p>
        <div className="gp-row">
          <button type="button" className="gp-button" disabled={busy !== ""} onClick={() => void pick()}>
            {busy === "pick" ? "Choosing…" : "Choose a video…"}
          </button>
        </div>
        <div className="gp-row">
          <input
            className="gp-input gp-grow"
            type="text"
            autoComplete="off"
            spellCheck={false}
            aria-label="Video file path"
            placeholder="/Users/you/Movies/clip.mp4"
            value={path}
            disabled={busy !== ""}
            onChange={(event) => setPath(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void upload();
              }
            }}
          />
          <button type="button" className="gp-button" disabled={busy !== "" || path.trim() === ""} onClick={() => void upload()}>
            {busy === "upload" ? "Uploading…" : "Upload"}
          </button>
        </div>
        {note !== "" && (
          <p className="gp-hint" role="status">
            {note}
          </p>
        )}
        {problem !== "" && (
          <p className="gp-hint gp-problem" role="alert">
            {problem}
          </p>
        )}
        <div className="gp-row">
          <button type="button" className="gp-button" disabled={busy === "upload"} onClick={() => void list()}>
            {lists.raw === undefined ? "Show videos" : "Refresh videos"}
          </button>
        </div>
        {rows("raw", "Your footage", "No footage yet.")}
        {rows("edited", "Reels", "No reels yet.")}
      </section>
    );
  }
}

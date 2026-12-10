// Agent vouch: a page that lists the vouch requests one trusted key posts in one channel, and vouches for an agent with one tap and a confirm; and a Settings card for the key and the channel.
import type { Agent, Request } from "./vouch";
import type { Context } from "./buzz";
import { React, provideReact } from "./react";
import { readRequests, refusal, vouch, vouchedIn } from "./vouch";
import { readSettings, writeSettings, type Settings } from "./settings";

export const inject = ["react", "pages", "settingsCards", "host", "relay"];

const STYLE = `
.av-root{padding:16px;color:var(--text-standard,inherit);font:inherit;max-width:760px}
.av-card{border:1px solid var(--border-subtle,#8884);border-radius:8px;padding:12px;margin:0 0 12px;background:var(--surface-popover,transparent)}
.av-row{display:flex;gap:8px;align-items:center;justify-content:space-between;margin:6px 0}
.av-key{font-family:ui-monospace,monospace;font-size:12px;word-break:break-all;opacity:.8}
.av-btn{padding:4px 12px;border-radius:6px;border:1px solid var(--border-focus,#888);background:var(--accent-9,#3b82f6);color:#fff;cursor:pointer}
.av-btn[disabled]{opacity:.5;cursor:default}
.av-quiet{background:transparent;color:var(--text-standard,inherit)}
.av-note{opacity:.8;margin:8px 0}
.av-error{color:var(--red-11,#c00)}
.av-input{width:100%;font-family:ui-monospace,monospace;margin:4px 0 8px}
`;

type Load = { state: "idle" | "loading" | "ok" | "error"; requests: Request[]; vouched: Record<string, Set<string>>; error?: string };

function useRelay(ctx: Context) {
  const [snap, setSnap] = React.useState(() => ctx.relay.snapshot());
  React.useEffect(() => ctx.relay.subscribe(() => setSnap(ctx.relay.snapshot())), []);
  return snap;
}

function AgentRow(props: { ctx: Context; agent: Agent; request: string; channel: string; done: boolean; onDone(): void }) {
  const { ctx, agent, request, channel } = props;
  const [step, setStep] = React.useState<"ready" | "confirm" | "signing" | "sent" | "error">(props.done ? "sent" : "ready");
  const [error, setError] = React.useState<string | null>(null);
  const snap = ctx.relay.snapshot();
  const no = refusal(ctx.host, snap.viewer, agent.key);
  const go = async () => {
    setStep("signing");
    setError(null);
    try {
      await vouch(ctx.host, snap.session?.outbox, snap.viewer!, channel, request, agent);
      setStep("sent");
      props.onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The vouch failed. Nothing was sent.");
      setStep("error");
    }
  };
  return (
    <div className="av-row" data-agent={agent.key}>
      <div>
        <div>{agent.name}</div>
        <div className="av-key">{agent.key}</div>
        {step === "confirm" ? <div className="av-note">Sign your owner attestation for this key, on this device, and reply with it?</div> : null}
        {error !== null ? <div className="av-error" role="alert">{error}</div> : null}
        {no !== null && step !== "sent" ? <div className="av-note">{no}</div> : null}
      </div>
      <div>
        {step === "sent" ? <span>Vouched</span>
          : step === "confirm" ? (
            <span>
              <button className="av-btn" onClick={() => void go()}>Confirm</button>{" "}
              <button className="av-btn av-quiet" onClick={() => setStep("ready")}>Cancel</button>
            </span>
          )
          : <button className="av-btn" disabled={no !== null || step === "signing"} onClick={() => setStep("confirm")}>{step === "signing" ? "Signing…" : "Vouch"}</button>}
      </div>
    </div>
  );
}

function VouchPage(props: { ctx: Context }) {
  const { ctx } = props;
  const snap = useRelay(ctx);
  const settings = readSettings();
  const [load, setLoad] = React.useState<Load>({ state: "idle", requests: [], vouched: {} });
  const refresh = React.useCallback(async () => {
    const session = ctx.relay.snapshot().session;
    const viewer = ctx.relay.snapshot().viewer;
    if (settings === null || session === undefined) return;
    setLoad((l) => ({ ...l, state: "loading" }));
    try {
      const requests = await readRequests(session, settings.channel, settings.trusted);
      const vouched: Record<string, Set<string>> = {};
      for (const r of requests) vouched[r.id] = viewer === undefined ? new Set() : await vouchedIn(session, settings.channel, r.id, viewer);
      setLoad({ state: "ok", requests, vouched });
    } catch {
      setLoad({ state: "error", requests: [], vouched: {}, error: "The requests could not be read." });
    }
  }, [settings?.channel, settings?.trusted, snap.session]);
  React.useEffect(() => void refresh(), [refresh]);
  if (settings === null) return <div className="av-root"><h2>Agent vouch</h2><p className="av-note">Set the requester's key and the channel in this plugin's Settings card first.</p></div>;
  return (
    <div className="av-root">
      <h2>Agent vouch</h2>
      <p className="av-note">Requests from <span className="av-key">{settings.trusted}</span> in channel <span className="av-key">{settings.channel}</span>.</p>
      <button className="av-btn av-quiet" onClick={() => void refresh()}>Refresh</button>
      {load.state === "error" ? <p className="av-error" role="alert">{load.error}</p> : null}
      {load.state === "ok" && load.requests.length === 0 ? <p className="av-note">No vouch requests.</p> : null}
      {load.requests.map((r) => (
        <div className="av-card" key={r.id} data-request={r.id}>
          {r.agents.map((a) => <AgentRow key={a.key} ctx={ctx} agent={a} request={r.id} channel={settings.channel} done={load.vouched[r.id]?.has(a.key) ?? false} onDone={() => undefined} />)}
        </div>
      ))}
    </div>
  );
}

function SettingsPanel() {
  const had = readSettings();
  const [trusted, setTrusted] = React.useState(had?.trusted ?? "");
  const [channel, setChannel] = React.useState(had?.channel ?? "");
  const [said, setSaid] = React.useState<string | null>(null);
  const save = (s: Settings) => setSaid(writeSettings(s) ?? "Saved.");
  return (
    <section className="av-root" aria-label="Agent vouch">
      <label>The key whose requests to show (64 hex)<input className="av-input" value={trusted} onChange={(e) => setTrusted(e.target.value.trim())} /></label>
      <label>The channel's id<input className="av-input" value={channel} onChange={(e) => setChannel(e.target.value.trim())} /></label>
      <button className="av-btn" onClick={() => save({ trusted, channel })}>Save</button>
      {said !== null ? <p className="av-note" role="status">{said}</p> : null}
    </section>
  );
}

export function wire(ctx: Context): void {
  provideReact(ctx.react);
  ctx.effect(() => {
    const style = document.createElement("style");
    style.textContent = STYLE;
    document.head.append(style);
    return () => style.remove();
  });
  ctx.pages.register({ id: "agent-vouch", title: "Agent vouch", primary: true, layout: "document", component: () => <VouchPage ctx={ctx} /> });
  ctx.settingsCards.register({ id: "agent-vouch-settings", title: "Agent vouch", group: "Plugins", component: () => <SettingsPanel /> });
}

export function apply(ctx: Context): void {
  wire(ctx);
}

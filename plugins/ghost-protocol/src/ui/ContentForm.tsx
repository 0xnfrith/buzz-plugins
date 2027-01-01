// The content machine's part of the New agent form: buy it, then Create. "Get a buy link" proves the person's Buzz key to Megatech's order
// service (a code, Buzz's signature over its digest, a session) and gives the website's buy page for that code, where the person signs in
// to Megatech and pays. The order's id comes back only to that page, so the person pastes it (or the page's whole address) here; the form
// then asks after the order until it is paid, puts the order in the config and lets Create go. Nothing is called until a button is pressed,
// unless this computer already holds a purchase in progress for this community and owner. A tester can switch the form to Megatech's
// staging (test cards, staging machines) before buying: the switch sets the stage override (src/content/stage.ts) on this computer.
import type { Relay } from "../agents.d";
import type { Host } from "../buzz";
import type { Order } from "../content/api";
import { apiHost, sessionDeps, type MachineDeps } from "../content/machine";
import { activeOrderId, CLOSED_TEXT, isPaid, orderFor, parseOrderId, readyFor, stageOf, waitForPaid } from "../content/order";
import { signIn, withSession } from "../content/session";
import { buyUrl, communityOf, readOverride, STAGES, stageFor, writeOverride } from "../content/stage";
import { claimCodeOf, scopeOf, type ContentStore } from "../content/store";
import { sleep } from "../gp/host";
import { productOf, withClaim, type Config } from "../gp/config";
import { React } from "../react";

export type ContentFormProps = Readonly<{
  config: Config;
  onChange(config: Config): void;
  disabled: boolean;
  onReadyChange?: (ready: boolean) => void;
}>;

export type ContentFormDeps = Readonly<{ host: Host; relay: Relay; store: ContentStore; now?: () => number }>;

/** What the person reads about Claude, here and in the agent's tab. */
export const CLAUDE_NOTE =
  "Once it runs, the agent sends you a direct message with a “Sign in to Claude” link for your Claude plan. Open it, sign in with your Claude account, and paste the code it shows back into that message thread. " +
  "If you would rather pay by use, with your own Claude Console account, say “console” there and it sends that link instead: it costs by use, billed to you by Claude, and Claude's own connectors (mail, calendar, files) don't load with it.";

/** The legend of the buy step: what is being bought. */
export const BUY_LEGEND = { content: "Buy a content machine", ripper: "Buy Ripper", personal: "Buy a hosted personal agent" } as const;

/** What the person reads about a hosted personal agent someone else bought for them: whose it is, and who pays. */
export const CLAIM_NOTE =
  "Someone bought this agent for you and gave you a claim code. The agent is yours: only your Buzz account can start it and give it work. The person who paid keeps the subscription, and if they end it, your agent is stopped (it is kept, not deleted).";

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const timeOf = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export function createContentForm(deps: ContentFormDeps) {
  const { host, relay, store } = deps;
  const now = deps.now ?? (() => Date.now());

  return function ContentForm({ config, onChange, disabled, onReadyChange }: ContentFormProps) {
    React.useSyncExternalStore(store.subscribe, store.version);
    const snapshot = relay.snapshot();
    const owner = snapshot.status === "ready" ? snapshot.session?.viewer : undefined;
    const community = snapshot.origin === undefined ? undefined : communityOf(snapshot.origin);
    const who = owner !== undefined && /^[0-9a-f]{64}$/.test(owner) && community !== undefined ? { owner, community } : undefined;
    const signedIn = who !== undefined;
    const scope = who === undefined ? "" : scopeOf(who.community, who.owner);
    const purchase = who === undefined ? undefined : store.purchase(scope);
    const [override, setOverride] = React.useState(() => readOverride());
    const stage = community === undefined ? "production" : stageFor(community, override);
    const product = productOf(config);

    const [busy, setBusy] = React.useState(false);
    const [problem, setProblem] = React.useState("");
    const [pasted, setPasted] = React.useState("");
    const [typed, setTyped] = React.useState("");
    const [order, setOrder] = React.useState<Order | undefined>(undefined);
    const [again, setAgain] = React.useState(0);
    // The clock, so an expired link says so without a press.
    const [, setTick] = React.useState(0);
    React.useEffect(() => {
      const timer = setInterval(() => setTick((n) => n + 1), 15_000);
      return () => clearInterval(timer);
    }, []);

    const machineDeps: MachineDeps = { host, store, owner: () => owner ?? "", now };
    // The order pasted here for this product, or, once Create has started (and the purchase may be spent), the one the settings name.
    const orderId = activeOrderId(orderFor(purchase, product), config.orderId);
    const paid = isPaid(order, orderId);
    // A hosted personal agent may come from a claim code instead of an order: then the code this computer holds is what Create needs.
    const claiming = product === "personal" && config.claim === true;
    const claimCode = purchase?.claimCode;
    const ready = claiming ? claimCode !== undefined : readyFor(config.orderId, order);
    React.useEffect(() => {
      onReadyChange?.(ready);
    }, [ready, onReadyChange]);
    // A paid order the settings do not name yet (or no longer: choosing the personal agent and back drops it) goes into them.
    React.useEffect(() => {
      if (isPaid(order, orderId) && config.orderId !== order.id) onChange({ ...config, machine: "content", orderId: order.id });
    }, [order, orderId, config.orderId]);

    // Asks after the pasted order until it is paid or over. Paid puts it in the config, which is what Create reads.
    React.useEffect(() => {
      if (who === undefined || orderId === undefined || claiming) return;
      const abort = new AbortController();
      const session = sessionDeps(machineDeps, who.community, abort.signal, who.owner);
      setProblem("");
      void waitForPaid({ session: (call) => withSession(session, call), api: session.api, sleep, signal: abort.signal, onOrder: (next) => !abort.signal.aborted && setOrder(next) }, orderId)
        .catch((error: unknown) => {
          if (!abort.signal.aborted) setProblem(messageOf(error));
        });
      return () => abort.abort();
    }, [signedIn, scope, orderId, again]);

    // The connection drops and comes back while the form is open: every hook stands above this return, so what was typed is still there after it.
    if (who === undefined) {
      return (
        <fieldset className="gp-create-group" data-gp="content-machine">
          <legend>{BUY_LEGEND[product]}</legend>
          <p className="gp-hint" role="status">
            Connect to your community and sign in to Buzz first.
          </p>
        </fieldset>
      );
    }

    const getLink = async () => {
      setBusy(true);
      setProblem("");
      try {
        const { challenge } = await signIn(sessionDeps(machineDeps, who.community, undefined, who.owner));
        store.setPurchase(scope, { code: challenge.code, codeExpiresAt: challenge.expiresAt || now() + 5 * 60_000 });
        setOrder(undefined);
      } catch (error) {
        setProblem(messageOf(error));
      } finally {
        setBusy(false);
      }
    };
    const takePasted = () => {
      const id = parseOrderId(pasted);
      if (id === undefined) {
        setProblem("That is not an order number. Paste the address of the Megatech page you came back to after paying, or the order number on it.");
        return;
      }
      setPasted("");
      setOrder(undefined);
      const { product: _other, ...kept } = purchase ?? {};
      store.setPurchase(scope, { ...kept, orderId: id, ...(product !== "content" ? { product } : {}) });
      setAgain((n) => n + 1);
    };
    // The tester's switch: a purchase begun on one stage is no use on the other, so it starts over. A claim code typed in is kept: it is
    // the person's to send to whichever stage the switch says.
    const switchStaging = (on: boolean) => {
      // Off is "no override", unless the community is itself a staging one: then it has to say production.
      writeOverride(on ? "staging" : community !== undefined && stageFor(community, null) === "staging" ? "production" : null);
      setOverride(readOverride());
      if (who !== undefined && !claiming) store.clearPurchase(scope);
      setOrder(undefined);
      setProblem("");
    };
    // The same switch wherever the stage is used: under "Buy it for yourself", and on the claim screen whenever the stage is not
    // production, since the override is kept on this computer and a claim code bought on one stage is unknown to the other.
    const stagingSwitch = (off: boolean) => (
      <label className="gp-row" data-gp="staging-switch">
        <input type="checkbox" checked={stage === "staging"} disabled={off} onChange={(event) => switchStaging(event.target.checked)} />
        <span>Use Megatech staging (for testers)</span>
      </label>
    );
    const startOver = () => {
      store.clearPurchase(scope);
      setOrder(undefined);
      setProblem("");
      const { orderId: _gone, ...rest } = config;
      onChange({ ...rest, machine: "content" });
    };

    const takeClaim = () => {
      const read = claimCodeOf(typed);
      if (read === undefined) {
        setProblem("That is not a claim code. It is 26 letters and digits, often written in groups with dashes.");
        return;
      }
      setTyped("");
      setProblem("");
      store.setPurchase(scope, { claimCode: read });
    };
    // The way a hosted personal agent comes: bought here by its owner, or from a claim code. A change of way starts over.
    const chooseWay = (claim: boolean) => {
      store.clearPurchase(scope);
      setOrder(undefined);
      setProblem("");
      onChange(withClaim(config, claim));
    };
    const ways =
      product === "personal" ? (
        <fieldset className="gp-create-group" data-gp="personal-way" disabled={busy || disabled}>
          <legend>How you get it</legend>
          <label className="gp-choice">
            <input type="radio" name="gp-personal-way" value="buy" checked={!claiming} onChange={() => chooseWay(false)} />
            <span>Buy it for yourself</span>
          </label>
          <label className="gp-choice">
            <input type="radio" name="gp-personal-way" value="claim" checked={claiming} onChange={() => chooseWay(true)} />
            <span>I have a claim code</span>
          </label>
        </fieldset>
      ) : null;

    if (claiming) {
      return (
        <>
          {ways}
          <fieldset className="gp-create-group" data-gp="claim">
            <legend>Your claim code</legend>
            <p className="gp-hint">{CLAIM_NOTE}</p>
            {stage !== "production" && (
              <>
                <p className="gp-hint" role="status" data-gp="claim-stage">
                  Megatech staging is on: this code goes to {apiHost(STAGES[stage].api)}, Megatech&rsquo;s test site, and a code bought on {apiHost(STAGES.production.site)} is unknown there. Turn it off to use a code you were given.
                </p>
                {stagingSwitch(busy || disabled)}
              </>
            )}
            {claimCode !== undefined ? (
              <div className="gp-create-fields" data-gp="claim-ready">
                <p className="gp-hint" role="status">
                  Claim code entered. Press Create agent: Megatech makes your agent and starts it.
                </p>
                <div className="gp-row">
                  <button type="button" className="gp-button" disabled={busy || disabled} onClick={() => store.clearPurchase(scope)}>
                    Use another code
                  </button>
                </div>
              </div>
            ) : (
              <div className="gp-row">
                <input
                  className="gp-input gp-grow"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  aria-label="Claim code"
                  placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-X"
                  value={typed}
                  disabled={busy || disabled}
                  onChange={(event) => setTyped(event.target.value)}
                  onKeyDown={(event) => {
                    // The form is inside Buzz's own form: Enter here must not submit it.
                    if (event.key === "Enter") {
                      event.preventDefault();
                      takeClaim();
                    }
                  }}
                />
                <button type="button" className="gp-button" disabled={busy || disabled || typed.trim() === ""} onClick={takeClaim}>
                  Use this code
                </button>
              </div>
            )}
            {problem !== "" && (
              <p className="gp-hint gp-problem" role="alert" data-gp="content-problem">
                {problem}
              </p>
            )}
          </fieldset>
          <fieldset className="gp-create-group">
            <legend>Your Claude account</legend>
            <p className="gp-hint">{CLAUDE_NOTE}</p>
          </fieldset>
        </>
      );
    }

    const code = purchase?.code;
    const live = code !== undefined && (purchase?.codeExpiresAt ?? 0) > now();
    const closed = order !== undefined && order.id === orderId && stageOf(order.state) === "closed";
    const off = busy || disabled;

    return (
      <>
        {ways}
        <fieldset className="gp-create-group" data-gp="content-machine">
          <legend>{BUY_LEGEND[product]}</legend>
          {orderId === undefined || closed ? (
            <>
              <p className="gp-hint">
                It runs on a Megatech machine, not on your computer. You sign in to Megatech and pay on Megatech&rsquo;s website; this form waits for the payment.
              </p>
              {stagingSwitch(off)}
              {stage === "staging" && (
                <p className="gp-hint" data-gp="staging-note">
                  Staging is Megatech&rsquo;s test site: pay with the test card 4242 4242 4242 4242, any future date and any CVC, and nothing is charged. Keep this on while you use a machine bought here.
                </p>
              )}
              {live ? (
                <div className="gp-create-fields" data-gp="buy-link">
                  <div className="gp-row">
                    <a className="gp-button" href={buyUrl(stage, code ?? "", product)} target="_blank" rel="noopener noreferrer">
                      Open Megatech to buy
                    </a>
                    <button type="button" className="gp-button" disabled={off} onClick={() => void getLink()}>
                      Get a new link
                    </button>
                  </div>
                  <p className="gp-hint">This link works until {timeOf(purchase?.codeExpiresAt ?? 0)} (five minutes). If it runs out before you pay, get a new one.</p>
                </div>
              ) : (
                <div className="gp-row">
                  <button type="button" className="gp-button" disabled={off} onClick={() => void getLink()} data-gp="get-link">
                    {busy ? "Getting a link…" : code === undefined ? "Get a buy link" : "Get a new buy link"}
                  </button>
                </div>
              )}
              <p className="gp-hint">
                After paying, Megatech&rsquo;s page shows an address ending in <code>?order=…</code>. Copy that address, or the order number, and paste it here.
              </p>
              <div className="gp-row">
                <input
                  className="gp-input gp-grow"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  aria-label="Megatech order"
                  placeholder="Order number or the page's address"
                  value={pasted}
                  disabled={off}
                  onChange={(event) => setPasted(event.target.value)}
                  onKeyDown={(event) => {
                    // The form is inside Buzz's own form: Enter here must not submit it.
                    if (event.key === "Enter") {
                      event.preventDefault();
                      takePasted();
                    }
                  }}
                />
                <button type="button" className="gp-button" disabled={off || pasted.trim() === ""} onClick={takePasted}>
                  Use this order
                </button>
              </div>
              {closed && <p className="gp-hint" role="alert">{CLOSED_TEXT[order?.state ?? ""] ?? "That order is over. Buy again."}</p>}
            </>
          ) : (
            <div className="gp-create-fields" data-gp="order">
              <p className="gp-hint" role="status" data-gp="order-state">
                {paid
                  ? "Paid. Press Create agent: Megatech makes the machine and starts it."
                  : order === undefined
                    ? "Looking up the order…"
                    : "Waiting for the payment to come through…"}
              </p>
              <p className="gp-hint">
                Order <code>{orderId}</code>
              </p>
              <div className="gp-row">
                {problem !== "" && (
                  <button type="button" className="gp-button" disabled={off} onClick={() => setAgain((n) => n + 1)}>
                    Check again
                  </button>
                )}
                <button type="button" className="gp-button" disabled={off} onClick={startOver}>
                  Use another order
                </button>
              </div>
            </div>
          )}
          {problem !== "" && (
            <p className="gp-hint gp-problem" role="alert" data-gp="content-problem">
              {problem}
            </p>
          )}
        </fieldset>
        <fieldset className="gp-create-group">
          <legend>Your Claude account</legend>
          <p className="gp-hint">{CLAUDE_NOTE}</p>
        </fieldset>
      </>
    );
  };
}

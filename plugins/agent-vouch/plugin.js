// src/react.ts
var React;
function provideReact(react) {
	React = react;
}
// src/vouch.ts
var KEY = /^[0-9a-f]{64}$/;
var SIG = /^[0-9a-f]{128}$/;
var NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
var AGENT_LINE = /^agent ([^\s]+) ([0-9a-f]{64})$/;
/** How long Buzz has to sign before the vouch gives up, with nothing sent. */
var SIGN_TIMEOUT_MS = 2e4;
/** The agents a request names: each `agent <name> <key>` line, a key once, a name of plain characters. A message of another author is no request. */
function requestOf(e, trusted) {
	if (e.kind !== 9 || e.pubkey !== trusted) return null;
	const agents = [];
	for (const line of e.content.split("\n")) {
		const m = AGENT_LINE.exec(line.trim());
		if (m && NAME.test(m[1]) && !agents.some((a) => a.key === m[2])) agents.push({
			name: m[1],
			key: m[2]
		});
	}
	return agents.length === 0 ? null : {
		id: e.id,
		at: e.created_at,
		agents
	};
}
/** The requests of a channel, newest first. */
async function readRequests(session, channel, trusted) {
	return (await session.read([{
		kinds: [9],
		"#h": [channel],
		authors: [trusted],
		limit: 50
	}])).map((e) => requestOf(e, trusted)).filter((r) => r !== null).sort((a, b) => b.at - a.at);
}
/** The agents of a request the user has already vouched for: a reply of the user's own in its thread that carries a vouch tag for the agent. */
async function vouchedIn(session, channel, request, viewer) {
	const replies = await session.read([{
		kinds: [9],
		"#h": [channel],
		"#e": [request],
		authors: [viewer],
		limit: 100
	}]);
	const done = /* @__PURE__ */ new Set();
	for (const r of replies) {
		if (r.pubkey !== viewer || !r.tags.some((t) => t[0] === "e" && t[1] === request)) continue;
		for (const t of r.tags) if (t[0] === "vouch" && typeof t[1] === "string" && KEY.test(t[1]) && t[2] === viewer) done.add(t[1]);
	}
	return done;
}
/** Why the user's attestation cannot be asked for this agent, or null: a host with no such call, no signed-in user, a key that is not one, or the user's own key. */
function refusal(host, viewer, agent) {
	if (typeof host.prepareRemoteAgentAuthorization !== "function") return "This Buzz cannot sign an owner attestation for a plugin.";
	if (viewer === void 0 || !KEY.test(viewer)) return "Sign in to Buzz first.";
	if (!KEY.test(agent)) return "That agent key is not a key.";
	if (agent === viewer) return "That is your own key, not an agent's.";
	return null;
}
/** The attestation exactly as the vouch takes it: four items, the user's key, empty conditions, a signature. Anything else is null. */
function checkTag(v, viewer) {
	if (!Array.isArray(v) || v.length !== 4) return null;
	const [kind, owner, conditions, sig] = v;
	return kind === "auth" && owner === viewer && conditions === "" && typeof sig === "string" && SIG.test(sig) ? [
		"auth",
		viewer,
		"",
		sig
	] : null;
}
/** Buzz's signature, within SIGN_TIMEOUT_MS, or an Error in fixed words: the host's own text never reaches the page. */
async function sign(host, viewer, agent, timeoutMs = SIGN_TIMEOUT_MS) {
	const no = refusal(host, viewer, agent);
	if (no !== null) throw new Error(no);
	const ctl = new AbortController();
	let timer;
	const timeout = new Promise((_, reject) => {
		timer = setTimeout(() => {
			ctl.abort();
			reject(/* @__PURE__ */ new Error("Buzz did not sign in time. Nothing was sent."));
		}, timeoutMs);
	});
	try {
		const tag = checkTag(await Promise.race([host.prepareRemoteAgentAuthorization(agent, ctl.signal).catch(() => {
			throw new Error("Buzz did not sign. Nothing was sent.");
		}), timeout]), viewer);
		if (tag === null) throw new Error("Buzz's signature was not an owner attestation. Nothing was sent.");
		return tag;
	} finally {
		clearTimeout(timer);
	}
}
/** The reply that carries the vouch: in the request's thread, naming the agent, with the attestation under the `vouch` tag. */
function vouchMessage(channel, request, agent, tag) {
	return {
		kind: 9,
		content: `Vouched for ${agent.name}.`,
		tags: [
			["h", channel],
			[
				"e",
				request,
				"",
				"reply"
			],
			[
				"vouch",
				agent.key,
				tag[1],
				tag[3]
			]
		]
	};
}
/** One vouch: the signature, then the reply. Nothing is sent when Buzz does not sign, or cannot post a message. */
async function vouch(host, outbox, viewer, channel, request, agent) {
	if (outbox === void 0 || !outbox.supports(9)) throw new Error("This Buzz cannot post a message for a plugin. Nothing was sent.");
	const tag = await sign(host, viewer, agent.key);
	return outbox.send(vouchMessage(channel, request, agent, tag));
}
// src/settings.ts
var STORE_KEY = "agent-vouch.v1";
var CHANNEL = /^[A-Za-z0-9_-]{1,128}$/;
var store = () => {
	try {
		return window.localStorage;
	} catch {
		return null;
	}
};
/** Why a pair of settings is refused, or null. */
function settingsProblem(s) {
	if (typeof s.trusted !== "string" || !KEY.test(s.trusted)) return "The requester's key is 64 lowercase hex characters.";
	if (typeof s.channel !== "string" || !CHANNEL.test(s.channel)) return "The channel is its id: letters, digits, - and _.";
	return null;
}
function readSettings(from = store()) {
	try {
		const v = JSON.parse(from?.getItem("agent-vouch.v1") ?? "null");
		return v !== null && settingsProblem(v) === null ? {
			trusted: v.trusted,
			channel: v.channel
		} : null;
	} catch {
		return null;
	}
}
function writeSettings(s, to = store()) {
	const problem = settingsProblem(s);
	if (problem !== null) return problem;
	try {
		to?.setItem(STORE_KEY, JSON.stringify({
			trusted: s.trusted,
			channel: s.channel
		}));
		return to === null ? "This browser keeps no settings." : null;
	} catch {
		return "This browser keeps no settings.";
	}
}
// src/index.tsx
var inject = [
	"react",
	"pages",
	"settingsCards",
	"host",
	"relay"
];
var STYLE = `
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
function useRelay(ctx) {
	const [snap, setSnap] = React.useState(() => ctx.relay.snapshot());
	React.useEffect(() => ctx.relay.subscribe(() => setSnap(ctx.relay.snapshot())), []);
	return snap;
}
function AgentRow(props) {
	const { ctx, agent, request, channel } = props;
	const [step, setStep] = React.useState(props.done ? "sent" : "ready");
	const [error, setError] = React.useState(null);
	const snap = ctx.relay.snapshot();
	const no = refusal(ctx.host, snap.viewer, agent.key);
	const go = async () => {
		setStep("signing");
		setError(null);
		try {
			await vouch(ctx.host, snap.session?.outbox, snap.viewer, channel, request, agent);
			setStep("sent");
			props.onDone();
		} catch (e) {
			setError(e instanceof Error ? e.message : "The vouch failed. Nothing was sent.");
			setStep("error");
		}
	};
	return /* @__PURE__ */ React.createElement("div", {
		className: "av-row",
		"data-agent": agent.key
	}, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", null, agent.name), /* @__PURE__ */ React.createElement("div", { className: "av-key" }, agent.key), step === "confirm" ? /* @__PURE__ */ React.createElement("div", { className: "av-note" }, "Sign your owner attestation for this key, on this device, and reply with it?") : null, error !== null ? /* @__PURE__ */ React.createElement("div", {
		className: "av-error",
		role: "alert"
	}, error) : null, no !== null && step !== "sent" ? /* @__PURE__ */ React.createElement("div", { className: "av-note" }, no) : null), /* @__PURE__ */ React.createElement("div", null, step === "sent" ? /* @__PURE__ */ React.createElement("span", null, "Vouched") : step === "confirm" ? /* @__PURE__ */ React.createElement("span", null, /* @__PURE__ */ React.createElement("button", {
		className: "av-btn",
		onClick: () => void go()
	}, "Confirm"), " ", /* @__PURE__ */ React.createElement("button", {
		className: "av-btn av-quiet",
		onClick: () => setStep("ready")
	}, "Cancel")) : /* @__PURE__ */ React.createElement("button", {
		className: "av-btn",
		disabled: no !== null || step === "signing",
		onClick: () => setStep("confirm")
	}, step === "signing" ? "Signing…" : "Vouch")));
}
function VouchPage(props) {
	const { ctx } = props;
	const snap = useRelay(ctx);
	const settings = readSettings();
	const [load, setLoad] = React.useState({
		state: "idle",
		requests: [],
		vouched: {}
	});
	const refresh = React.useCallback(async () => {
		const session = ctx.relay.snapshot().session;
		const viewer = ctx.relay.snapshot().viewer;
		if (settings === null || session === void 0) return;
		setLoad((l) => ({
			...l,
			state: "loading"
		}));
		try {
			const requests = await readRequests(session, settings.channel, settings.trusted);
			const vouched = {};
			for (const r of requests) vouched[r.id] = viewer === void 0 ? /* @__PURE__ */ new Set() : await vouchedIn(session, settings.channel, r.id, viewer);
			setLoad({
				state: "ok",
				requests,
				vouched
			});
		} catch {
			setLoad({
				state: "error",
				requests: [],
				vouched: {},
				error: "The requests could not be read."
			});
		}
	}, [
		settings?.channel,
		settings?.trusted,
		snap.session
	]);
	React.useEffect(() => void refresh(), [refresh]);
	if (settings === null) return /* @__PURE__ */ React.createElement("div", { className: "av-root" }, /* @__PURE__ */ React.createElement("h2", null, "Agent vouch"), /* @__PURE__ */ React.createElement("p", { className: "av-note" }, "Set the requester's key and the channel in this plugin's Settings card first."));
	return /* @__PURE__ */ React.createElement("div", { className: "av-root" }, /* @__PURE__ */ React.createElement("h2", null, "Agent vouch"), /* @__PURE__ */ React.createElement("p", { className: "av-note" }, "Requests from ", /* @__PURE__ */ React.createElement("span", { className: "av-key" }, settings.trusted), " in channel ", /* @__PURE__ */ React.createElement("span", { className: "av-key" }, settings.channel), "."), /* @__PURE__ */ React.createElement("button", {
		className: "av-btn av-quiet",
		onClick: () => void refresh()
	}, "Refresh"), load.state === "error" ? /* @__PURE__ */ React.createElement("p", {
		className: "av-error",
		role: "alert"
	}, load.error) : null, load.state === "ok" && load.requests.length === 0 ? /* @__PURE__ */ React.createElement("p", { className: "av-note" }, "No vouch requests.") : null, load.requests.map((r) => /* @__PURE__ */ React.createElement("div", {
		className: "av-card",
		key: r.id,
		"data-request": r.id
	}, r.agents.map((a) => /* @__PURE__ */ React.createElement(AgentRow, {
		key: a.key,
		ctx,
		agent: a,
		request: r.id,
		channel: settings.channel,
		done: load.vouched[r.id]?.has(a.key) ?? false,
		onDone: () => void 0
	})))));
}
function SettingsPanel() {
	const had = readSettings();
	const [trusted, setTrusted] = React.useState(had?.trusted ?? "");
	const [channel, setChannel] = React.useState(had?.channel ?? "");
	const [said, setSaid] = React.useState(null);
	const save = (s) => setSaid(writeSettings(s) ?? "Saved.");
	return /* @__PURE__ */ React.createElement("section", {
		className: "av-root",
		"aria-label": "Agent vouch"
	}, /* @__PURE__ */ React.createElement("label", null, "The key whose requests to show (64 hex)", /* @__PURE__ */ React.createElement("input", {
		className: "av-input",
		value: trusted,
		onChange: (e) => setTrusted(e.target.value.trim())
	})), /* @__PURE__ */ React.createElement("label", null, "The channel's id", /* @__PURE__ */ React.createElement("input", {
		className: "av-input",
		value: channel,
		onChange: (e) => setChannel(e.target.value.trim())
	})), /* @__PURE__ */ React.createElement("button", {
		className: "av-btn",
		onClick: () => save({
			trusted,
			channel
		})
	}, "Save"), said !== null ? /* @__PURE__ */ React.createElement("p", {
		className: "av-note",
		role: "status"
	}, said) : null);
}
function wire(ctx) {
	provideReact(ctx.react);
	ctx.effect(() => {
		const style = document.createElement("style");
		style.textContent = STYLE;
		document.head.append(style);
		return () => style.remove();
	});
	ctx.pages.register({
		id: "agent-vouch",
		title: "Agent vouch",
		primary: true,
		layout: "document",
		component: () => /* @__PURE__ */ React.createElement(VouchPage, { ctx })
	});
	ctx.settingsCards.register({
		id: "agent-vouch-settings",
		title: "Agent vouch",
		group: "Plugins",
		component: () => /* @__PURE__ */ React.createElement(SettingsPanel, null)
	});
}
function apply(ctx) {
	wire(ctx);
}
export { apply, inject, wire };

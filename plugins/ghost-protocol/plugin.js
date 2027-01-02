// src/content/api.ts
/** The service's error codes, and what the person reads for each. */
var MESSAGES = {
	bad_request: "Megatech refused the request as malformed. Update this plugin, or try again.",
	invalid_code: "That buy link has expired or was used. Get a new one.",
	bad_attestation: "Megatech did not accept Buzz's signature for your key. Sign in to Buzz again and retry.",
	conflict: "The machine is busy, failed or was removed. Wait a minute and try again; if it keeps saying so, contact Megatech.",
	forbidden: "That file is not this machine's to reach.",
	method_not_allowed: "Megatech does not take that request. Update this plugin.",
	misconfigured: "Megatech's order service is misconfigured. Try again later.",
	not_allowed: "Your Megatech account is not on the list for content machines yet.",
	not_found: "Megatech has no such order or machine for your Buzz key.",
	not_paid: "The order is not paid yet.",
	order_closed: "That order is closed (ended, expired or failed). Buy again.",
	payment_unavailable: "Megatech could not start the payment. Buy again.",
	provisioner_unavailable: "Megatech could not start or stop the machine. Contact Megatech: the machine may need a hand.",
	rate_limited: "Too many tries. Wait a minute and try again.",
	relay_refused: "This community's relay does not let your agent in, so nothing was started. Either the relay's admin has not turned on owner attestations (BUZZ_ALLOW_NIP_OA_AUTH=true), or you are not a member of that relay. Once that is put right, press Finish setup on the agent: your order waits.",
	too_large: "That request is too large.",
	unauthorized: "Your Megatech session ended. Try again: the plugin signs in afresh.",
	unavailable: "Megatech's order service is unavailable. Try again shortly.",
	zernio_unavailable: "The social-account service did not answer. Try again."
};
var ContentError = class extends Error {
	/** The service's code (`not_paid`…), or `network` (no answer) or `unexpected` (an answer the plugin cannot read). */
	code;
	/** The HTTP status, or 0 with no answer. */
	status;
	constructor(code, status, message) {
		super(message);
		this.name = "ContentError";
		this.code = code;
		this.status = status;
	}
};
/** The ContentError for an answer that is not 2xx. */
function errorOf(response) {
	let code = "";
	try {
		const parsed = JSON.parse(response.body);
		if (typeof parsed === "object" && parsed !== null && typeof parsed.error === "string") code = parsed.error;
	} catch {}
	if (code === "rate_limited") {
		const after = Number(response.headers["retry-after"] ?? response.headers["Retry-After"]);
		if (Number.isFinite(after) && after > 0) return new ContentError(code, response.status, `Too many tries. Wait ${Math.ceil(after)} seconds and try again.`);
	}
	const message = MESSAGES[code];
	if (code !== "" && message !== void 0) return new ContentError(code, response.status, message);
	return new ContentError("unexpected", response.status, `Megatech answered something this plugin does not read (HTTP ${response.status}). Try again, or update this plugin.`);
}
/** How long a call waits: the routes that start or retire a machine wait for the provisioner, which can take more than the default. */
var SLOW_MS = 18e4;
var QUICK_MS = 3e4;
function createApi(host, base) {
	return {
		base,
		async call({ method, path, token, body, timeoutMs = QUICK_MS }) {
			if (typeof host.request !== "function") throw new ContentError("unsupported", 0, "This Buzz cannot reach Megatech. Use the Buzz desktop app.");
			const headers = { accept: "application/json" };
			if (token !== void 0) headers.authorization = `Bearer ${token}`;
			if (body !== void 0) headers["content-type"] = "application/json";
			const input = {
				url: `${base}${path}`,
				method,
				headers,
				timeoutMs,
				...body === void 0 ? {} : { body: JSON.stringify(body) }
			};
			let response;
			try {
				response = await host.request(input);
			} catch {
				throw new ContentError("network", 0, `Could not reach Megatech (${new URL(base).host}). Check your connection and try again.`);
			}
			if (response.status < 200 || response.status > 299) throw errorOf(response);
			try {
				const parsed = JSON.parse(response.body);
				if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) return parsed;
			} catch {}
			throw new ContentError("unexpected", response.status, `Megatech answered something this plugin does not read (HTTP ${response.status}). Try again, or update this plugin.`);
		}
	};
}
var HEX32$1 = /^[0-9a-f]{32}$/;
var HEX64$5 = /^[0-9a-f]{64}$/;
var UUID$3 = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
var unread = (what) => new ContentError("unexpected", 200, `Megatech's answer had no ${what}. Update this plugin, or try again.`);
/** The platforms the service can connect, in its order. */
var PLATFORMS = [
	"instagram",
	"tiktok",
	"youtube",
	"facebook",
	"linkedin",
	"threads",
	"x",
	"pinterest",
	"bluesky"
];
var ORDER_STATES = [
	"created",
	"checkout",
	"paid",
	"claimed",
	"ended",
	"expired",
	"failed"
];
var SUBSCRIPTION_STATES = [
	"none",
	"active",
	"ended",
	"to_end"
];
var MACHINE_STATES = [
	"created",
	"starting",
	"running",
	"removed",
	"failed"
];
/** `POST /v1/identity/challenge`: a code to prove the Buzz key over, good for five minutes. */
async function challenge(api) {
	const answer = await api.call({
		method: "POST",
		path: "/v1/identity/challenge",
		body: {}
	});
	if (typeof answer.code !== "string" || !HEX32$1.test(answer.code)) throw unread("code");
	return {
		code: answer.code,
		expiresAt: typeof answer.expiresAt === "number" ? answer.expiresAt : 0
	};
}
/** `POST /v1/identity/verify`: the code and the owner's tag over its digest; a session of two hours. */
async function verify(api, code, attestation) {
	const answer = await api.call({
		method: "POST",
		path: "/v1/identity/verify",
		body: {
			code,
			attestation: [...attestation]
		}
	});
	if (typeof answer.sessionToken !== "string" || !HEX32$1.test(answer.sessionToken)) throw unread("session");
	if (typeof answer.pubkey !== "string" || !HEX64$5.test(answer.pubkey)) throw unread("key");
	return {
		token: answer.sessionToken,
		pubkey: answer.pubkey,
		expiresAt: typeof answer.expiresAt === "number" ? answer.expiresAt : 0
	};
}
/** `GET /v1/orders/{id}`: the order's state, for the key the session proved. */
async function getOrder(api, token, id) {
	const order = (await api.call({
		method: "GET",
		path: `/v1/orders/${encodeURIComponent(id)}`,
		token
	})).order;
	if (typeof order !== "object" || order === null || typeof order.state !== "string" || !ORDER_STATES.includes(order.state)) throw unread("order");
	return {
		id: typeof order.id === "string" ? order.id : id,
		state: order.state,
		paidAt: typeof order.paidAt === "number" ? order.paidAt : null
	};
}
/**
* `POST /v1/orders/{id}/cancel`: the owner ends what they bought. The machine is retired and removed, the order ends, and the order's subscription ends at once, with no
* refund of the period paid for, unless the payment service would not end it: then the answer says `to_end` and the owner is told so (src/content/cancel.ts). It is the owner's
* alone (another key's order is `not_found`) and safe to repeat: an order that has ended answers the same. Resolves with the order's state, `ended`, and what became of its
* subscription (`null` for a service that does not say). An id that is not a UUID is `not_found`, and nothing is sent.
*/
async function cancelOrder(api, token, id) {
	if (!UUID$3.test(id)) throw new ContentError("not_found", 404, MESSAGES.not_found ?? "Megatech has no such order.");
	const order = (await api.call({
		method: "POST",
		path: `/v1/orders/${id}/cancel`,
		token,
		timeoutMs: SLOW_MS
	})).order;
	if (typeof order !== "object" || order === null || typeof order.state !== "string" || !ORDER_STATES.includes(order.state)) throw unread("order");
	const subscription = typeof order.subscription === "string" && SUBSCRIPTION_STATES.includes(order.subscription) ? order.subscription : null;
	return {
		state: order.state,
		subscription
	};
}
var REASONS$1 = [
	"update",
	"sign_in",
	"plan"
];
function othersOf(value) {
	if (typeof value !== "object" || value === null) return null;
	const o = value;
	if (typeof o.on !== "boolean" || typeof o.rev !== "number" || !Array.isArray(o.people)) return null;
	const names = (list) => Array.isArray(list) ? list.filter((name) => typeof name === "string") : [];
	return {
		on: o.on,
		paused: o.paused === true,
		people: names(o.people).filter((key) => HEX64$5.test(key)),
		open: names(o.open),
		seen: names(o.seen),
		rev: o.rev,
		available: o.available === true,
		reason: REASONS$1.includes(o.reason) ? o.reason : null
	};
}
function machineOf(answer) {
	const machine = answer.machine;
	if (typeof machine !== "object" || machine === null || typeof machine.agentPubkey !== "string" || !HEX64$5.test(machine.agentPubkey)) throw unread("machine");
	if (typeof machine.state !== "string" || !MACHINE_STATES.includes(machine.state)) throw unread("machine state");
	const num = (value) => typeof value === "number" ? value : null;
	return {
		agentPubkey: machine.agentPubkey,
		orderId: typeof machine.orderId === "string" ? machine.orderId : "",
		state: machine.state,
		relayUrl: typeof machine.relayUrl === "string" ? machine.relayUrl : "",
		createdAt: num(machine.createdAt) ?? 0,
		updatedAt: num(machine.updatedAt) ?? 0,
		lastStatus: typeof machine.lastStatus === "string" ? machine.lastStatus : null,
		lastSeenAt: num(machine.lastSeenAt),
		senders: Array.isArray(machine.senders) ? machine.senders.filter((key) => typeof key === "string" && HEX64$5.test(key)) : [],
		others: othersOf(machine.others),
		product: machine.product === "content-machine" ? "content" : machine.product === "ripper" || machine.product === "personal" ? machine.product : null
	};
}
/** `POST /v1/machines`: the machine a paid order of this key bought, under the name typed in New agent. The same order again answers the same machine, and keeps its first name. */
async function createMachine(api, token, orderId, relayUrl, name) {
	return machineOf(await api.call({
		method: "POST",
		path: "/v1/machines",
		token,
		body: {
			orderId,
			relayUrl,
			name
		},
		timeoutMs: SLOW_MS
	}));
}
/** `POST /v1/claims/redeem`: a claim code someone bought for this key, redeemed for a machine whose owner is this key, under the name typed in New agent. The same key redeeming again answers the same machine (or a new one, when the first
* failed to start); a code that is not good, or is another key's, is `invalid_code`. */
async function redeemClaim(api, token, code, relayUrl, name) {
	return machineOf(await api.call({
		method: "POST",
		path: "/v1/claims/redeem",
		token,
		body: {
			code,
			relayUrl,
			name
		},
		timeoutMs: SLOW_MS
	}));
}
/** `POST /v1/machines/{pubkey}/activate`: the owner's NIP-OA tag over the agent's key; starts the machine. A second call starts nothing. */
async function activateMachine(api, token, pubkey, attestation) {
	return machineOf(await api.call({
		method: "POST",
		path: `/v1/machines/${pubkey}/activate`,
		token,
		body: { attestation: [...attestation] },
		timeoutMs: SLOW_MS
	}));
}
/**
* `PUT /v1/machines/{pubkey}/senders`: the whole list of who may give the machine work, the owner first. It takes keys off and adds none. The owner's session only. Answers the machine as it
* now stands, so what Megatech kept is what is read back.
*/
async function putSenders(api, token, pubkey, senders) {
	return machineOf(await api.call({
		method: "PUT",
		path: `/v1/machines/${pubkey}/senders`,
		token,
		body: { senders: [...senders] }
	}));
}
/**
* `PUT /v1/machines/{pubkey}/others`: the switch, the people and the opened connectors, whole, as they are to stand, made from the state `rev` names (another one since is a `conflict`). What gives
* more needs the owner's tag over it (src/content/senders.ts). The owner's session only.
*/
async function putOthers(api, token, pubkey, wanted) {
	return machineOf(await api.call({
		method: "PUT",
		path: `/v1/machines/${pubkey}/others`,
		token,
		body: { ...wanted }
	}));
}
/** `GET /v1/machines/{pubkey}`: the machine's state. */
async function getMachine(api, token, pubkey) {
	return machineOf(await api.call({
		method: "GET",
		path: `/v1/machines/${pubkey}`,
		token
	}));
}
/** `DELETE /v1/machines/{pubkey}`: retires it, ends the order and ends its subscription (the same as the order's cancel). A machine already gone is a success. */
async function removeMachine(api, token, pubkey) {
	await api.call({
		method: "DELETE",
		path: `/v1/machines/${pubkey}`,
		token,
		timeoutMs: SLOW_MS
	});
}
/**
* `POST /v1/machines/{pubkey}/interrupt`: the owner's Stop on a turn of the machine. True when Megatech kept the request for the machine to take, false when
* the machine is not up and nothing could be running. The channel and the thread root are the conversation Buzz named.
*/
async function interruptMachine(api, token, pubkey, channelId, threadRootId) {
	const answer = await api.call({
		method: "POST",
		path: `/v1/machines/${pubkey}/interrupt`,
		token,
		body: {
			channelId,
			threadRootId
		}
	});
	if (typeof answer.queued !== "boolean") throw unread("answer");
	return answer.queued;
}
/**
* `POST /v1/machines/{pubkey}/wake`: the owner opened `channelId`, so a sleeping machine whose agent is in it starts now rather than when the owner's
* message lands. True when the order service started it, false when it was awake already. The order service refuses a conversation that is not the agent's, and more
* than one ask a minute or twenty an hour.
*/
async function wakeMachine(api, token, pubkey, channelId) {
	const answer = await api.call({
		method: "POST",
		path: `/v1/machines/${pubkey}/wake`,
		token,
		body: { channelId }
	});
	if (typeof answer.woke !== "boolean") throw unread("answer");
	return answer.woke;
}
/** `POST /v1/machines/{pubkey}/socials`: Zernio's address to connect one platform's account to the machine. */
async function socialsLink(api, token, pubkey, platform) {
	const answer = await api.call({
		method: "POST",
		path: `/v1/machines/${pubkey}/socials`,
		token,
		body: { platform }
	});
	if (typeof answer.url !== "string" || !/^https:\/\/[^ ]+$/.test(answer.url)) throw unread("address");
	return answer.url;
}
function linkOf(answer, method) {
	const link = answer.link;
	if (typeof link !== "object" || link === null || link.method !== method || typeof link.url !== "string" || !link.url.startsWith("https://")) throw unread("link");
	return {
		method,
		url: link.url,
		expiresAt: typeof link.expiresAt === "number" ? link.expiresAt : 0
	};
}
/** `POST /v1/machines/{pubkey}/uploads`: a PUT link for one object of the machine's `raw/` folder. */
async function uploadLink(api, token, pubkey, key) {
	return linkOf(await api.call({
		method: "POST",
		path: `/v1/machines/${pubkey}/uploads`,
		token,
		body: { key }
	}), "PUT");
}
/** `POST /v1/machines/{pubkey}/media`: a GET link for one object (`get`) or for a folder's listing (`list`, the key ending at the folder). */
async function mediaLink(api, token, pubkey, op, key) {
	return linkOf(await api.call({
		method: "POST",
		path: `/v1/machines/${pubkey}/media`,
		token,
		body: {
			op,
			key
		}
	}), "GET");
}
// src/content/stage.ts
var STAGES = {
	production: {
		api: "https://content-api.megatech.systems",
		site: "https://megatech.systems",
		media: "https://d1b59827fd00f22e15134cd7528f2468.r2.cloudflarestorage.com"
	},
	staging: {
		api: "https://content-api.megatech-staging.systems",
		site: "https://megatech-staging.systems",
		media: "https://6b04048c38c73e01c0a910397df2f45e.r2.cloudflarestorage.com"
	}
};
/** The browser-storage key a tester sets to `staging` (or `production`) to choose the stage whatever the community. */
var STAGE_OVERRIDE_KEY = "megatech.ghost-protocol.content-stage";
var STAGING_ZONE = "megatech-staging.systems";
/** A community's `wss://` address, as Buzz hands it to a type: an `https:` origin becomes `wss:`, the host is lower case, no trailing slash. */
function communityOf(origin) {
	const swapped = origin.trim().replace(/\/+$/, "").replace(/^https:/i, "wss:").replace(/^http:/i, "ws:");
	try {
		const url = new URL(swapped);
		return `${url.protocol}//${url.host.toLowerCase()}${url.pathname === "/" ? "" : url.pathname.replace(/\/+$/, "")}`;
	} catch {
		return swapped;
	}
}
function stageFor(community, override) {
	if (override === "staging" || override === "production") return override;
	let host = "";
	try {
		host = new URL(community).hostname.toLowerCase();
	} catch {
		return "production";
	}
	return host === STAGING_ZONE || host.endsWith(`.${STAGING_ZONE}`) ? "staging" : "production";
}
/** The override, read from this computer's browser storage, or null. */
function readOverride() {
	try {
		return typeof localStorage === "undefined" ? null : localStorage.getItem(STAGE_OVERRIDE_KEY);
	} catch {
		return null;
	}
}
/** Sets the override on this computer (`staging`), or takes it away (`null`): the switch on the buy form. False when the storage would not take it. */
function writeOverride(stage) {
	try {
		if (typeof localStorage === "undefined") return false;
		if (stage === null) localStorage.removeItem(STAGE_OVERRIDE_KEY);
		else localStorage.setItem(STAGE_OVERRIDE_KEY, stage);
		return true;
	} catch {
		return false;
	}
}
/** Each hosted machine's buy page on the website. */
var BUY_PAGE = {
	content: "/buy/content-machine/",
	ripper: "/buy/ripper/",
	personal: "/buy/personal/"
};
/** The website's buy page for a code the plugin has proven: Megatech's sign-in and the payment are there. The content machine's, unless `product` is Ripper. */
var buyUrl = (stage, code, product = "content") => `${STAGES[stage].site}${BUY_PAGE[product]}?code=${encodeURIComponent(code)}`;
// src/content/store.ts
var KEY$1 = "megatech.ghost-protocol.content";
/** A claim code as the person typed it, read the way Megatech reads it: groups and spaces out, any case, I and L as 1, O as 0, and 26 characters of Crockford's base32. Undefined for anything else. */
function claimCodeOf(text) {
	if (text.length > 64) return void 0;
	const code = text.replace(/[\s-]/g, "").toUpperCase().replace(/[IL]/g, "1").replace(/O/g, "0");
	return /^[0-9A-HJKMNP-TV-Z]{26}$/.test(code) ? code : void 0;
}
/** The key a session and a purchase are kept under: one per community and owner. */
var scopeOf = (community, owner) => `${community}|${owner}`;
var HEX32 = /^[0-9a-f]{32}$/;
var HEX64$4 = /^[0-9a-f]{64}$/;
var UUID$2 = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
var record = (value) => typeof value === "object" && value !== null && !Array.isArray(value) ? value : {};
/** Reads what is stored, dropping anything not of the right shape. */
function parse(text) {
	let raw = {};
	try {
		raw = record(JSON.parse(text ?? "{}"));
	} catch {
		raw = {};
	}
	const sessions = {};
	for (const [scope, value] of Object.entries(record(raw.sessions))) {
		const v = record(value);
		if (typeof v.token === "string" && HEX32.test(v.token) && typeof v.pubkey === "string" && HEX64$4.test(v.pubkey) && typeof v.expiresAt === "number") sessions[scope] = {
			token: v.token,
			pubkey: v.pubkey,
			expiresAt: v.expiresAt
		};
	}
	const purchases = {};
	for (const [scope, value] of Object.entries(record(raw.purchases))) {
		const v = record(value);
		const code = typeof v.code === "string" && HEX32.test(v.code) && typeof v.codeExpiresAt === "number" ? {
			code: v.code,
			codeExpiresAt: v.codeExpiresAt
		} : {};
		const order = typeof v.orderId === "string" && UUID$2.test(v.orderId) ? {
			orderId: v.orderId,
			...v.product === "ripper" || v.product === "personal" ? { product: v.product } : {}
		} : {};
		const claim = typeof v.claimCode === "string" && claimCodeOf(v.claimCode) === v.claimCode ? { claimCode: v.claimCode } : {};
		if ("code" in code || "orderId" in order || "claimCode" in claim) purchases[scope] = {
			...code,
			...order,
			...claim
		};
	}
	const machines = {};
	for (const [pubkey, value] of Object.entries(record(raw.machines))) {
		const v = record(value);
		if (HEX64$4.test(pubkey) && typeof v.community === "string" && typeof v.orderId === "string") machines[pubkey] = {
			community: v.community,
			orderId: v.orderId,
			...v.product === "ripper" || v.product === "personal" || v.product === "content" ? { product: v.product } : {},
			...v.stage === "production" || v.stage === "staging" ? { stage: v.stage } : {}
		};
	}
	return {
		sessions,
		purchases,
		machines
	};
}
function createContentStore(storage = defaultStorage$1) {
	const listeners = /* @__PURE__ */ new Set();
	let version = 0;
	const read = () => {
		try {
			return parse(storage()?.getItem(KEY$1) ?? null);
		} catch {
			return parse(null);
		}
	};
	const write = (change) => {
		const data = read();
		change(data);
		try {
			storage()?.setItem(KEY$1, JSON.stringify(data));
		} catch {}
		version += 1;
		for (const listener of [...listeners]) listener();
	};
	return {
		session: (scope) => read().sessions[scope],
		setSession: (scope, session) => write((data) => void (data.sessions[scope] = session)),
		clearSession: (scope) => write((data) => void delete data.sessions[scope]),
		purchase: (scope) => read().purchases[scope],
		setPurchase: (scope, purchase) => write((data) => void (data.purchases[scope] = purchase)),
		clearPurchase: (scope) => write((data) => void delete data.purchases[scope]),
		machine: (pubkey) => read().machines[pubkey],
		machines: () => read().machines,
		setMachine: (pubkey, entry) => write((data) => void (data.machines[pubkey] = entry)),
		deleteMachine: (pubkey) => write((data) => void delete data.machines[pubkey]),
		subscribe(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		version: () => version
	};
}
function defaultStorage$1() {
	try {
		return typeof localStorage === "undefined" ? void 0 : localStorage;
	} catch {
		return;
	}
}
// src/content/session.ts
var DOMAIN = "megatech-content:v1:";
/** The lowercase hex sha256 of a text. */
async function digestOf(text) {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
	return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
/** N for a code: the digest of the domain and the code. */
var challengeDigest = (code) => digestOf(DOMAIN + code);
/** The owner's tag over a 64-hex value, from Buzz. Refuses a tag of anyone else, or with conditions. */
async function ownerTag(host, owner, value, signal) {
	if (typeof host.prepareRemoteAgentAuthorization !== "function") throw new ContentError("unsupported", 0, "This Buzz cannot sign for your key. Update Buzz.");
	let tag;
	try {
		tag = await host.prepareRemoteAgentAuthorization(value, signal);
	} catch (error) {
		throw new ContentError("sign", 0, `Buzz did not sign for your key: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (!Array.isArray(tag) || tag.length !== 4 || tag[0] !== "auth" || tag[2] !== "" || !/^[0-9a-f]{128}$/.test(tag[3] ?? "")) throw new ContentError("sign", 0, "Buzz's signature was not a usable owner attestation.");
	if (tag[1] !== owner) throw new ContentError("sign", 0, "Buzz signed with another key than the one signed in here. Sign in again.");
	return tag;
}
/** What a session is kept under: its community and owner, and its order service when that is not the community's own (a session of one stage is nothing to the other). */
var sessionScope = (community, owner, base) => base === STAGES[stageFor(community)].api ? scopeOf(community, owner) : `${scopeOf(community, owner)}|${base}`;
/** A minute of margin: a session that ends within it is made again rather than used. */
var MARGIN_MS$1 = 6e4;
/** A new code, proven for the owner's key; the session it gives is kept. Answers the code, for a buy link. */
async function signIn$1(deps) {
	const { host, api, store, community, owner, signal } = deps;
	const code = await challenge(api);
	const tag = await ownerTag(host, owner, await challengeDigest(code.code), signal);
	const session = await verify(api, code.code, tag);
	if (session.pubkey !== owner) throw new ContentError("sign", 0, "Megatech proved another key than the one signed in here.");
	store.setSession(sessionScope(community, owner, api.base), session);
	return {
		challenge: code,
		session
	};
}
/** The kept session while it lasts, or a new one. */
async function currentSession(deps) {
	const kept = deps.store.session(sessionScope(deps.community, deps.owner, deps.api.base));
	if (kept !== void 0 && kept.pubkey === deps.owner && kept.expiresAt - MARGIN_MS$1 > deps.now()) return kept;
	return (await signIn$1(deps)).session;
}
/** Runs `call` with a session; when the service says the session is not one (401), signs in again once and runs it again. */
async function withSession(deps, call) {
	const session = await currentSession(deps);
	try {
		return await call(session.token);
	} catch (error) {
		if (!(error instanceof ContentError) || error.status !== 401) throw error;
		deps.store.clearSession(sessionScope(deps.community, deps.owner, deps.api.base));
		const fresh = (await signIn$1(deps)).session;
		return call(fresh.token);
	}
}
// src/content/machine.ts
/** The stage in use for a community: where a machine made now is made. One already made is asked for at the stage its record names. */
var stageOf$1 = (deps, community) => stageFor(community, (deps.override ?? readOverride)());
/** The session deps for a community: the stage's order service (the stage in use, unless one is given), this owner. */
function sessionDeps(deps, community, signal, owner = deps.owner(), stage = stageOf$1(deps, community)) {
	return {
		host: deps.host,
		api: createApi(deps.host, STAGES[stage].api),
		store: deps.store,
		community,
		owner,
		now: deps.now,
		...signal ? { signal } : {}
	};
}
/** The origin of a stage's media bucket (the stage in use, unless one is given): the only origin an upload link may name. */
var mediaOrigin = (deps, community, stage = stageOf$1(deps, community)) => STAGES[stage].media;
/** `POST /v1/machines` for the paid order the form found, under the name typed in New agent (already checked: src/content/name.ts): resolves with the agent's public key. */
async function provisionContent(deps, input) {
	const stage = stageOf$1(deps, input.community);
	const session = sessionDeps(deps, input.community, input.signal, void 0, stage);
	const machine = await withSession(session, (token) => createMachine(session.api, token, input.orderId, input.community, input.name));
	deps.store.setMachine(machine.agentPubkey, {
		community: input.community,
		orderId: machine.orderId || input.orderId,
		stage,
		...input.product === "ripper" || input.product === "personal" ? { product: input.product } : {}
	});
	return machine;
}
/** What Create says when this computer holds no claim code for the signed-in owner. */
var NO_CLAIM_CODE = "Enter the claim code you were given first, in this dialog, on this computer.";
/** What Create says of a claim code Megatech does not take: one unknown, expired, replaced by a newer one, or redeemed by another Buzz key. Megatech gives one answer for all of them. */
var CLAIM_REFUSED = "Megatech did not take that claim code: it may be mistyped, expired, replaced by a newer one, or used by another Buzz account. Check it, or ask the person who bought it for a new code.";
/** The host of a stage's order service, as a refusal names it. */
var apiHost = (api) => {
	try {
		return new URL(api).host;
	} catch {
		return api;
	}
};
/** The refusal with the order service it asked: a code bought on one stage is unknown to the other, and the stage override is on this computer only (src/content/stage.ts). */
var claimRefused = (api) => `${CLAIM_REFUSED} This computer asked ${apiHost(api)}.`;
/** `POST /v1/claims/redeem` for the claim code this computer holds for the owner: resolves with the agent's public key. The code's order goes into the purchase, so `activate` clears it once the machine starts, and a failed start may
* redeem the same code again (the order service lets the same key resume). */
async function provisionClaim(deps, input) {
	const stage = stageOf$1(deps, input.community);
	const session = sessionDeps(deps, input.community, input.signal, void 0, stage);
	const scope = scopeOf(input.community, session.owner);
	const code = deps.store.purchase(scope)?.claimCode;
	if (code === void 0) throw new ContentError("invalid_code", 400, NO_CLAIM_CODE);
	let machine;
	try {
		machine = await withSession(session, (token) => redeemClaim(session.api, token, code, input.community, input.name));
	} catch (error) {
		if (error instanceof ContentError && error.code === "invalid_code") throw new ContentError(error.code, error.status, claimRefused(STAGES[stage].api));
		throw error;
	}
	deps.store.setMachine(machine.agentPubkey, {
		community: input.community,
		orderId: machine.orderId,
		product: "personal",
		stage
	});
	deps.store.setPurchase(scope, {
		claimCode: code,
		orderId: machine.orderId,
		product: "personal"
	});
	return machine;
}
/** The words for a machine that failed to start: Buzz keeps the agent as unfinished, and its Finish setup calls `activate` again, which starts it on a new machine. Deleting the agent ends its order. */
var NOT_STARTED = "Megatech could not start this agent's machine. Press Finish setup on the agent to try again on a new machine: your order is kept. Do not delete the agent first, since that ends its order. If it still does not start, contact Megatech with the agent's public key.";
/** The words for a start the service refuses (409): the machine cannot be started again now, or it was removed. */
var NOT_AGAIN = "Megatech cannot start this agent's machine now. Wait five minutes and press Finish setup again. If it still does not start, contact Megatech with the agent's public key, and do not delete the agent first, since that ends its order.";
/** `POST /v1/machines/{pubkey}/activate` with the owner's attestation Buzz signed. */
async function activateContent(deps, input) {
	const stage = deps.store.machine(input.pubkey)?.stage ?? stageOf$1(deps, input.community);
	const session = sessionDeps(deps, input.community, input.signal, void 0, stage);
	try {
		const machine = await withSession(session, (token) => activateMachine(session.api, token, input.pubkey, input.auth));
		deps.store.setMachine(input.pubkey, {
			...deps.store.machine(input.pubkey),
			community: input.community,
			orderId: machine.orderId,
			stage
		});
		const scope = scopeOf(input.community, session.owner);
		if (deps.store.purchase(scope)?.orderId === machine.orderId) deps.store.clearPurchase(scope);
		return machine;
	} catch (error) {
		if (error instanceof ContentError && error.code === "conflict") throw new ContentError("conflict", error.status, NOT_AGAIN);
		if (error instanceof ContentError && error.code === "provisioner_unavailable") throw new ContentError(error.code, error.status, NOT_STARTED);
		throw error;
	}
}
/** The words for a Stop on an agent in Docker on this computer. */
var STOP_NOT_HERE = "Buzz's Stop button works for the agents Megatech hosts. To stop this agent, stop its container in Docker.";
/** The words for a Stop on an agent that Megatech does not host for this owner and that this computer has no record of. */
var STOP_NOT_KNOWN = "Megatech does not host this agent for your Buzz key, and this computer has no record of it in Docker. Stop it on the computer it runs on.";
/** The words for a Delete on such an agent. Nothing was removed, and Buzz's own words follow these. */
var DELETE_NOT_KNOWN = "Megatech does not host this agent for your Buzz key, and this computer has no record of it in Docker, so nothing was removed. If it runs in Docker on another computer, delete it there.";
/** The words for a removal while a start still runs. */
var START_RUNNING = "The machine is still starting. Wait two minutes, then delete the agent again.";
/**
* `POST /v1/machines/{pubkey}/interrupt`: Buzz's Stop button on a turn of a hosted machine. Megatech keeps the request and the machine takes it within a
* few seconds, so true here means "asked", and Buzz then watches the agent stop working. False: the machine is not up, so nothing was running.
*/
async function interruptContent(deps, input) {
	const session = sessionDeps(deps, input.community, input.signal, void 0, input.stage);
	return withSession(session, (token) => interruptMachine(session.api, token, input.pubkey, input.channelId, input.threadRootId));
}
/** `DELETE /v1/machines/{pubkey}`. It ends the subscription too, as the order's cancel does. The service answers 200 for a machine that is not there or not the owner's as well, so
* a caller asks for the machine first (src/content/hosted.ts), and forgets it after. */
async function removeContent(deps, input) {
	const session = sessionDeps(deps, input.community, input.signal, void 0, input.stage);
	try {
		await withSession(session, (token) => removeMachine(session.api, token, input.pubkey));
	} catch (error) {
		if (error instanceof ContentError && error.code === "conflict") throw new ContentError("conflict", error.status, START_RUNNING);
		throw error;
	}
}
/** Shown when the dialog's name is not one, before anything is sent: the order stays, and Create agent can be pressed again. */
var NAME_PROBLEM = `The agent's name is 1 to 64 characters on one line, with no control characters. Change it and press Create agent again; your order is kept.`;
var FORBIDDEN = new RegExp(`[\\u0000-\\u001f\\u007f-\\u009f${String.fromCharCode(8232, 8233)}]`);
var LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
/** The name this text is, trimmed, or null when it is not one. */
function agentNameOf(value) {
	if (typeof value !== "string" || LONE_SURROGATE.test(value)) return null;
	const name = value.trim();
	const length = [...name].length;
	return length >= 1 && length <= 64 && !FORBIDDEN.test(name) ? name : null;
}
var manifest_default = {
	id: "megatech.ghost-protocol",
	name: "GHOST Protocol",
	apiVersion: 1,
	description: "Makes a GHOST Protocol agent from New agent: in Docker on your computer (needs Docker Desktop), or hosted by Megatech, bought or with a claim code. Shows its state, version and relay, with Update, Roll back, Restart and Stop. Also buys and sets up Ripper, hosted by Megatech.",
	discovery: {
		"category": "agents",
		"tags": [
			"GHOST Protocol",
			"Docker",
			"Agents"
		]
	},
	host: {
		"commands": [{
			"id": "version",
			"program": "docker",
			"args": [
				"version",
				"--format",
				"{{.Server.Version}}"
			]
		}],
		"processes": [
			{
				"id": "pull",
				"program": "docker",
				"args": ["pull", "ghcr.io/0xnfrith/ghost-protocol:0.23.40@sha256:54b461fa768e1db3aa63c36e8d1326d113bcdc66517b9fceaaede210a712645e"]
			},
			{
				"id": "run-init",
				"program": "docker",
				"args": [
					"run",
					"--rm",
					"-v"
				]
			},
			{
				"id": "run-agent",
				"program": "docker",
				"args": [
					"run",
					"-d",
					"--restart",
					"unless-stopped",
					"--name"
				]
			},
			{
				"id": "run-updater",
				"program": "docker",
				"args": [
					"run",
					"-d",
					"--restart",
					"unless-stopped",
					"-v",
					"/var/run/docker.sock:/var/run/docker.sock",
					"--name"
				]
			},
			{
				"id": "exec",
				"program": "docker",
				"args": ["exec"]
			},
			{
				"id": "inspect-state",
				"program": "docker",
				"args": [
					"inspect",
					"--format",
					"{{.State.Status}}"
				]
			},
			{
				"id": "inspect-image",
				"program": "docker",
				"args": [
					"inspect",
					"--format",
					"{{.Config.Image}}"
				]
			},
			{
				"id": "restart",
				"program": "docker",
				"args": ["restart"]
			},
			{
				"id": "stop",
				"program": "docker",
				"args": ["stop"]
			},
			{
				"id": "rm",
				"program": "docker",
				"args": ["rm", "-f"]
			},
			{
				"id": "volume-rm",
				"program": "docker",
				"args": ["volume", "rm"]
			},
			{
				"id": "upload",
				"program": "curl",
				"args": [
					"--fail",
					"--silent",
					"--show-error",
					"--globoff",
					"--proto",
					"=https",
					"--config",
					"-"
				]
			},
			{
				"id": "pick-video",
				"program": "osascript",
				"args": ["-e", "POSIX path of (choose file with prompt \"Choose a video for your content machine\" of type {\"public.movie\"})"]
			},
			{
				"id": "pick-folder",
				"program": "osascript",
				"args": ["-e", "POSIX path of (choose folder with prompt \"Choose a folder for your GHOST Protocol agent\")"]
			},
			{
				"id": "pick-folder-windows",
				"program": "powershell",
				"args": [
					"-NoProfile",
					"-NonInteractive",
					"-STA",
					"-Command",
					"Add-Type -AssemblyName System.Windows.Forms; $o = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true }; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = 'Choose a folder for your GHOST Protocol agent'; $d.ShowNewFolderButton = $false; if ($d.ShowDialog($o) -eq 'OK') { [Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($d.SelectedPath))) } else { exit 1 }"
				]
			},
			{
				"id": "known-folders-windows",
				"program": "powershell",
				"args": [
					"-NoProfile",
					"-NonInteractive",
					"-Command",
					"$k = '{374DE290-123F-4565-9164-39C4925E467B}'; $r = Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders' -ErrorAction SilentlyContinue; $dl = if ($r -and $r.$k) { [Environment]::ExpandEnvironmentVariables($r.$k) } else { Join-Path $env:USERPROFILE 'Downloads' }; $j = @{ Desktop = [Environment]::GetFolderPath('Desktop'); Documents = [Environment]::GetFolderPath('MyDocuments'); Downloads = $dl } | ConvertTo-Json -Compress; [Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($j)))"
				]
			}
		],
		"files": true,
		"networkOrigins": [
			"https://content-api.megatech.systems",
			"https://content-api.megatech-staging.systems",
			"https://d1b59827fd00f22e15134cd7528f2468.r2.cloudflarestorage.com",
			"https://6b04048c38c73e01c0a910397df2f45e.r2.cloudflarestorage.com"
		]
	}
};
// src/docker.ts
/** The id of the command in manifest.json's `host.commands`: `docker version --format {{.Server.Version}}`, all of it fixed there. */
var COMMAND = { version: "version" };
/** The ids of the processes in manifest.json's `host.processes`, and the leading arguments each fixes there. */
var PROCESS = {
	/** `exec`: the container's name and the command in it follow. */
	exec: "exec",
	/** `inspect --format {{.State.Status}}`: the container's name follows. */
	inspectState: "inspect-state",
	/** `inspect --format {{.Config.Image}}`: the container's name follows. */
	inspectImage: "inspect-image",
	/** `restart`: the container's name follows. */
	restart: "restart",
	/** `stop`: the container's name follows. */
	stop: "stop",
	/** `pull <image>`: the one image, named in the manifest, so the call has no words of its own. */
	pull: "pull",
	/** `run --rm -v`: makes the agent's key in its data volume. The volume, the image and `init ...` follow. */
	runInit: "run-init",
	/** `run -d --restart unless-stopped --name`: starts the agent. Its name, volume and image follow. */
	runAgent: "run-agent",
	/** `run -d --restart unless-stopped -v /var/run/docker.sock:/var/run/docker.sock --name`: starts the update helper, the one entry that mounts the Docker socket. */
	runUpdater: "run-updater",
	/** `rm -f`: the agent's container and its helper follow. */
	rm: "rm",
	/** `volume rm`: the agent's data volume follows. */
	volumeRm: "volume-rm"
};
/** How long Docker has to answer before a call gives up. A daemon that is starting can leave a command waiting. */
var TIMEOUT_MS = 15e3;
/** Characters of output kept from each stream: a version or a one-line error is a few, so anything longer is not one. */
var KEPT$1 = 4096;
/** Characters kept of what a GHOST Protocol call prints: a status is a few hundred, written over several lines. */
var KEPT_OF_GP = 65536;
/** A runner for one host, which stops its calls with `signal`. */
var runnerFor = (host, signal) => (call, timeoutMs = TIMEOUT_MS) => runDocker(host, call, {
	signal,
	timeoutMs,
	keep: KEPT_OF_GP
});
/**
* Runs `call` and waits for it to end. Resolves with `undefined` when `options.signal` aborts first: the process is then stopped and the
* caller has gone. It never rejects.
*/
async function runDocker(host, call, options = {}) {
	const { signal, timeoutMs = TIMEOUT_MS, keep = KEPT$1 } = options;
	if (typeof host.spawn !== "function") return { kind: "unsupported" };
	let stdout = "";
	let stderr = "";
	let process;
	try {
		process = await host.spawn(call.process, {
			args: call.args,
			onStdout(text) {
				if (stdout.length < keep) stdout += text;
			},
			onStderr(text) {
				if (stderr.length < KEPT$1) stderr += text;
			}
		});
	} catch {
		return signal?.aborted ? void 0 : { kind: "unavailable" };
	}
	let timer;
	try {
		const stopped = new Promise((resolve) => {
			timer = setTimeout(() => resolve("timeout"), timeoutMs);
			if (signal?.aborted) resolve("abort");
			else signal?.addEventListener("abort", () => resolve("abort"), { once: true });
		});
		const result = await Promise.race([process.exited, stopped]);
		if (result === "abort" || result === "timeout") {
			await process.kill().catch(() => void 0);
			return result === "abort" ? void 0 : { kind: "unavailable" };
		}
		return {
			kind: "exit",
			code: result,
			stdout,
			stderr
		};
	} catch {
		await process.kill().catch(() => void 0);
		return signal?.aborted ? void 0 : { kind: "unavailable" };
	} finally {
		clearTimeout(timer);
	}
}
var WORDS$2 = {
	checking: "Checking Docker…",
	ready: "Docker is running",
	unavailable: "Docker didn't answer. Install or start Docker Desktop, then retry.",
	unsupported: "This Buzz cannot start programs. Use the Buzz desktop app."
};
var textOf = (state) => WORDS$2[state];
var VERSION = /^[0-9][0-9A-Za-z._+~-]{0,63}$/;
function versionOf(output) {
	const lines = output.trim().split(/\r?\n/);
	const [line] = lines;
	return lines.length === 1 && line !== void 0 && VERSION.test(line) ? line : void 0;
}
/**
* Asks Docker for its server's version, through the declared `version` command. The host gives it 5 seconds and says nothing of why it
* failed. Resolves with `undefined` when `signal` aborts first, and the answer is then ignored: a command cannot be stopped. It never
* rejects.
*/
async function checkDocker(host, signal) {
	if (typeof host.runCommand !== "function") return { state: "unsupported" };
	let output;
	try {
		output = await host.runCommand(COMMAND.version);
	} catch {
		output = null;
	}
	if (signal?.aborted) return void 0;
	const version = typeof output === "string" ? versionOf(output) : void 0;
	return version === void 0 ? { state: "unavailable" } : {
		state: "ready",
		version
	};
}
/**
* `spawn` for the create flow, which needs a process it can write to and read from as it runs. Undefined in a Buzz with no `spawn` (the
* web build). This is, with `runDocker`, the only place the plugin starts a process.
*/
function startOn(host) {
	if (typeof host.spawn !== "function") return void 0;
	return (call, handlers) => host.spawn(call.process, {
		args: call.args,
		onStdout: handlers.onStdout,
		onStderr: handlers.onStderr
	});
}
// src/words.ts
var STATE_WORDS = {
	"needs-claude": "Waiting for a Claude sign-in",
	"needs-auth-tag": "Waiting for the owner's attestation",
	connecting: "Connecting to the relay",
	running: "Running",
	updating: "Updating",
	error: "Error"
};
/** `refused-not-member` is GHOST Protocol's text for it, to the letter. */
var REFUSED_NOT_MEMBER = "Your relay does not accept owner attestations. Ask its admin to turn them on, or to add this agent as a relay member.";
var RELAY_WORDS = {
	connected: "Connected",
	"refused-not-member": "Refused: not a member",
	"refused-at-handshake": "The relay refused the connection",
	unreachable: "Cannot be reached"
};
/**
* What the relay row says. A relay that refused the WebSocket upgrade itself is never "Cannot be reached": GHOST Protocol's error
* names the status and what the relay asks for, such as "The relay refused the connection (401, needs Nostr HTTP auth)", and that is
* shown when there is one.
*/
function relayWords(status) {
	if (status.relay !== "connected" && status.error?.code === "desktop-not-connected") return BRIDGE_WORDS.notRunning;
	if (status.relay === "refused-at-handshake" && status.error?.code === "relay-refused-at-handshake" && status.error.message.startsWith(RELAY_WORDS["refused-at-handshake"])) return status.error.message;
	return RELAY_WORDS[status.relay];
}
var CLAUDE_WORDS = {
	active: "Active",
	"not-active": "Not active"
};
/** The only thing shown when GHOST Protocol speaks an interface this plugin does not know (GHOST Protocol's interface). */
var OTHER_INTERFACE = "Update this plugin, or update GHOST Protocol";
var WORDS$1 = {
	slugLabel: "Agent name in Docker",
	slugHelp: "The agent's name as Docker has it: its container is gp- followed by this name.",
	slugBad: "Use lower-case letters, digits and - only, starting with a letter or a digit.",
	show: "Show status",
	looking: (container) => `Looking for ${container}…`,
	unreadable: "GHOST Protocol answered, but this plugin could not read the answer.",
	swapping: "Updating. The agent is being swapped for the new version, which can take a minute or two.",
	stopped: (container, dockerState) => `${container} is stopped (${dockerState}).`,
	gone: (container) => `There is no container ${container}.`,
	notAnswering: (container) => `${container} is running, but GHOST Protocol did not answer.`,
	dockerUnavailable: WORDS$2.unavailable,
	unsupported: WORDS$2.unsupported,
	state: "State",
	version: "Version",
	relay: "Relay",
	relayUrl: "Relay address",
	claude: "Claude",
	update: "Update",
	previousVersion: "Previous version",
	publicKey: "Agent's public key",
	noUpdate: "No update is available",
	noPrevious: "None",
	updateAvailable: (version) => version === null ? "An update is available" : `Version ${version} is available`,
	copy: "Copy",
	copied: "Copied",
	copyFailed: "Could not copy. Select the key and copy it.",
	buttons: {
		update: "Update",
		rollback: "Roll back",
		restart: "Restart",
		stop: "Stop"
	},
	working: "Working…",
	updateRequested: "Update requested. The agent finishes its task first, then updates.",
	rollbackRequested: "Roll back requested. Watch the state: it goes to Updating, then back to Running.",
	noUpdateAvailable: "No update is available.",
	updateInProgress: "An update is already in progress.",
	noPreviousVersion: "There is no earlier version to roll back to.",
	noUpdaterRollback: "This agent has no update helper, so it cannot roll back from here.",
	noUpdaterTitle: "This agent has no update helper, so update it by hand. Run these three commands, one after the other:",
	noUpdaterDigest: "Before you run anything, replace <digest of that version> in steps 1 and 3 with the sha256 digest of the new version's image: the image is pinned by digest, so a tag that is moved later cannot change what runs. Step 1 does not run until you have. Run step 2 only once step 1 has pulled the image without an error, because step 2 removes the container.",
	noUpdaterPinned: "The image is pinned by digest, so a tag that is moved later cannot change what runs. Run step 2 only once step 1 has pulled the image without an error, because step 2 removes the container.",
	noUpdaterRefusedTitle: "This agent has no update helper, so update it by hand.",
	noUpdaterRefused: "GHOST Protocol named an image for this update that is not pinned by digest, so this plugin shows no commands for it. Nothing was run.",
	noUpdaterChanged: "The update on offer has changed since these steps were shown. They are still for the earlier one: leave this screen and open it again to see the new one.",
	noUpdaterNote: (volume) => `Your data and sign-ins live in the volume ${volume}, so nothing is lost between steps 2 and 3.`,
	restarted: (container) => `Restarted ${container}.`,
	stoppedNow: (container) => `Stopped ${container}.`,
	restartFailed: (container) => `Docker could not restart ${container}.`,
	stopFailed: (container) => `Docker could not stop ${container}.`,
	gpRefused: (code) => `GHOST Protocol refused: ${code}.`,
	gpNotUnderstood: "GHOST Protocol answered in a way this plugin does not understand.",
	dockerFailed: "Docker could not run it.",
	errorCode: "Error code",
	errorMessage: "Message"
};
/** What the panel says of an agent whose key Buzz holds (the "Megatech, key in Buzz" type, src/bridge/). */
var BRIDGE_WORDS = {
	notRunning: "Buzz is not running this agent now",
	limits: "Buzz holds this agent's key, for a community that requires your organization's sign-in. So the agent works only while Buzz is open on this computer, and it answers only mentions and direct messages: it does not see a channel's other messages.",
	signIn: "If your organization's sign-in in Buzz lapses, or the key you use in Buzz is not the one your organization account is bound to (binding-mismatch), Buzz refuses to act for the agent. Sign in again in Buzz with that account and key.",
	tools: "It has GHOST Protocol's own Buzz tools, and none of the others Buzz offers.",
	said: "Buzz said",
	starting: "Making this agent's container…",
	/** The tab's Remove (src/bridge/remove.ts). */
	remove: {
		lead: "Buzz is not running this agent. If Buzz could not finish deleting it, its container is still on this computer, with the agent's memory and its Claude sign-in. Buzz's card is Buzz's to delete; this removes only what GHOST Protocol keeps here.",
		button: "Remove container and data…",
		ask: (container) => `Remove ${container} and its data volume? The agent's memory and its Claude sign-in on this computer go with them, for good. Buzz's card stays: delete it in Buzz.`,
		confirm: "Remove for good",
		cancel: "Cancel",
		removing: "Removing…",
		removed: "Removed: this computer no longer keeps this agent's container, its data or its Claude sign-in. Buzz's card is Buzz's to delete.",
		anotherAgent: "Nothing was removed: the container answers for another agent.",
		running: "Nothing was removed: Buzz runs this agent now. Stop or delete it in Buzz first.",
		unknown: "Nothing was removed: this computer has no record of which container is this agent's.",
		failed: "Docker could not remove the container. Nothing more was removed; try again."
	}
};
// src/gp/constants.ts
/**
* The image's form: a registry (with a port, if it has one) and a path ending in `ghost-protocol`, a tag that is not `latest`, and a sha256
* digest of 64 lower-case hex digits. A bare tag, a bare digest, a short or upper-case digest and anything after the digest are not it.
*/
var PINNED_IMAGE = /^(?!.*\/ghost-protocol:latest@)[a-z0-9]+(?:[.-][a-z0-9]+)*(?::[0-9]+)?(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*\/ghost-protocol:[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}@sha256:[0-9a-f]{64}$/;
/**
* The agent's one image, pinned: `<registry>/ghost-protocol:<exact tag>@sha256:<64 lower-case hex>`, as the `pull` process in manifest.json
* names it (that is the only place it is written, so the review shows the image the plugin may pull and the code runs the same one). The
* tag tells a person which version it is; the digest is what Docker checks, and a tag can be moved after it was tested where a digest
* cannot. A bare tag and a bare digest are refused: the image is then an empty name, so the pull does not begin with the words the manifest
* declares and Create stops before it runs anything. The manifest names the public image `ghcr.io/0xnfrith/ghost-protocol` at version
* 0.23.40 by the digest that release pins. The pin is made after the release is promoted from a pre-release, so the plain `0.23.40` tag
* exists too, and Docker finds the image by its digest. A new release is a new tag and digest in that one entry.
*/
var IMAGE = pinnedOrNothing((manifest_default.host.processes.find((process) => process.id === "pull")?.args ?? [])[1]);
function pinnedOrNothing(image) {
	return image !== void 0 && PINNED_IMAGE.test(image) ? image : "";
}
/**
* What the update helper runs, after the image and before `--target gp-<slug>`: the agent's own image with a different command, which
* GHOST Protocol has fixed as `updater --target gp-<slug>`.
*/
var UPDATER_COMMAND = ["updater"];
var CLAUDE_LEADS = "login";
/** The words the interface and the brief fix; the three that the status screen shows too are its own constants. */
var WORDS = {
	selfUpdateQuestion: "Let GHOST Protocol update itself? It needs control of Docker to swap in new versions. You can say no and update by hand.",
	docker: WORDS$2.unavailable,
	unknownInterface: OTHER_INTERFACE,
	refused: REFUSED_NOT_MEMBER,
	/** What Create says of a config saved with the old "hosted" place, from before the hosted personal agent was built. */
	oldHosted: "This agent was saved with an older Hosted setting, from before hosted agents were made here. Make it again from New agent: choose Personal agent, hosted for one on Megatech's machine, or Personal agent, this computer."
};
/** How long each command may take before Create gives up on it. */
var LIMITS = {
	/** The image is large. */
	pull: 9e5,
	init: 12e4,
	start: 6e4,
	quick: 3e4,
	/** The person has to sign in with Claude and copy a code back. */
	login: 9e5,
	/** From the agent starting to `running`. */
	running: 12e4,
	/** Between two looks at `gp status --json` while Create waits. */
	pollMs: 1500
};
// src/gp/config.ts
/** A new agent's settings: the way Claude leads with is `leads`, which is `CLAUDE_LEADS` unless a test asks for the other. */
var startingConfig = (leads = CLAUDE_LEADS) => ({
	place: "local",
	selfUpdate: null,
	claudeWay: leads
});
/** What Create says of a content machine whose order is not paid yet. */
var CONTENT_NOT_PAID = "Buy the content machine first: Create agent waits until the order is paid.";
/** Which hosted machine a config chose: Ripper when it says so, the content machine otherwise. */
function productOf(config) {
	const product = typeof config === "object" && config !== null ? config.product : void 0;
	return product === "ripper" || product === "personal" ? product : "content";
}
/**
* The config for a hosted machine of `product`. Choosing the other one drops the paid order: an order is bought on one product's page, and
* the machine Create makes is the order's, whatever the form says.
*/
function withProduct(config, product) {
	const { product: _was, orderId, claim, ...rest } = config;
	const same = productOf(config) === product && config.machine === "content";
	return {
		...rest,
		machine: "content",
		...product !== "content" ? { product } : {},
		...same && orderId !== void 0 ? { orderId } : {},
		...same && claim === true ? { claim } : {}
	};
}
/** The config of a hosted personal agent made from a claim code (`on`), or bought by its owner (`!on`): a change of way drops the order. */
function withClaim(config, on) {
	const { orderId: _order, claim: _claim, ...rest } = withProduct(config, "personal");
	return on ? {
		...rest,
		claim: true
	} : rest;
}
/** Whether a saved config is a content machine's. */
var isContent = (config) => typeof config === "object" && config !== null && config.machine === "content";
/** A content machine's paid order, a hosted personal agent's claim, or why there is neither. */
function contentFrom(config) {
	const value = typeof config === "object" && config !== null ? config : {};
	if (value.machine !== "content") return { problem: "Choose which agent to make." };
	if (value.claim === true && value.product === "personal") return { claim: true };
	if (typeof value.orderId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value.orderId)) return { problem: CONTENT_NOT_PAID };
	return { orderId: value.orderId };
}
/** A personal agent's choices. A content machine is read by `contentFrom`, never here: this runs docker. */
function chosenFrom(config) {
	const value = typeof config === "object" && config !== null ? config : {};
	if (value.machine !== void 0) return { problem: value.machine === "content" ? "A content machine is not made on this computer." : "Choose which agent to make." };
	if (value.place === "hosted") return { problem: WORDS.oldHosted };
	if (value.place !== "local") return { problem: "Choose where the agent runs." };
	if (typeof value.selfUpdate !== "boolean") return { problem: "Answer the question about updating itself." };
	if (value.claudeWay !== "login" && value.claudeWay !== "token") return { problem: "Choose how to sign in to Claude." };
	return {
		selfUpdate: value.selfUpdate,
		claudeWay: value.claudeWay
	};
}
var SLUG = /^[a-z0-9][a-z0-9-]*$/;
var isSlug = (text) => text.length <= 40 && SLUG.test(text);
/** What a person typed, as a slug: trimmed, and in lower case, since the names are. Undefined when it is not one. */
function slugOf(typed) {
	const slug = typed.trim().toLowerCase();
	return isSlug(slug) ? slug : void 0;
}
// src/commands.ts
/** `gp-<slug>`: the agent's container. */
var containerOf = (slug) => {
	if (!isSlug(slug)) throw new Error("not a slug");
	return `gp-${slug}`;
};
/** `docker exec gp-<slug> gp status --json`: the status, one JSON object (several lines when it is printed for people). */
var statusCall = (slug) => ({
	process: PROCESS.exec,
	args: [
		containerOf(slug),
		"gp",
		"status",
		"--json"
	]
});
/** `docker exec gp-<slug> gp update request`: asks GHOST Protocol to update itself once the agent has finished its task. */
var updateCall = (slug) => ({
	process: PROCESS.exec,
	args: [
		containerOf(slug),
		"gp",
		"update",
		"request"
	]
});
/** `docker exec gp-<slug> gp update rollback`: asks GHOST Protocol to go back to the version before the last update. */
var rollbackCall = (slug) => ({
	process: PROCESS.exec,
	args: [
		containerOf(slug),
		"gp",
		"update",
		"rollback"
	]
});
/** `docker restart gp-<slug>` */
var restartCall = (slug) => ({
	process: PROCESS.restart,
	args: [containerOf(slug)]
});
/** `docker stop gp-<slug>` */
var stopCall = (slug) => ({
	process: PROCESS.stop,
	args: [containerOf(slug)]
});
/** `docker inspect --format {{.State.Status}} gp-<slug>`: what the container is doing (`running`, `exited`…). It fails when there is no such container. */
var stateCall = (slug) => ({
	process: PROCESS.inspectState,
	args: [containerOf(slug)]
});
/** `docker inspect --format {{.Config.Image}} gp-<slug>`: the image the container was made from, with its tag. */
var imageCall = (slug) => ({
	process: PROCESS.inspectImage,
	args: [containerOf(slug)]
});
// src/gp/names.ts
/**
* Lower-case letters, digits and `-`, made from the agent's name: accents drop to their letter, every other run of characters becomes one
* `-`, and none stands at either end. `undefined` when nothing is left (a name with no letter or digit docker accepts). What it makes is
* always a slug in src/slug.ts's sense, which `containerOf` checks.
*/
function slugFromName(name) {
	const slug = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 40).replace(/-+$/, "");
	return slug === "" ? void 0 : slug;
}
/** The update helper beside the agent. Its dot is a character no slug has, so it can never be an agent's name. */
var updaterOf = (slug) => `${containerOf(slug)}.updater`;
/** The data volume: the agent's key, memory, attestation and Claude sign-in. */
var volumeOf = (slug) => `${containerOf(slug)}-data`;
/** The agent's name as `init --name` takes it: one line, with no flag-like start. */
function nameForInit(name, slug) {
	const line = name.replace(/\s+/g, " ").trim().replace(/^[-\s]+/, "");
	return line === "" ? slug : line;
}
// src/gp/processes.ts
/** The words after `docker` that a process fixes, by its id. */
var DECLARED = Object.fromEntries(manifest_default.host.processes.map((process) => [process.id, process.args]));
// src/gp/commands.ts
/** The Docker socket, as Docker Desktop on macOS and Windows and Docker on Linux all take it. */
var SOCKET = "/var/run/docker.sock";
/**
* The folder words, checked once more: only pairs of `-v <path>:/host/...` and one `-e GP_FOLDERS=...`, so that no other docker option (a
* port, a privilege, another mount) can come in through them.
*/
function mountWords(mounts) {
	for (let at = 0; at < mounts.length; at += 2) {
		const flag = mounts[at];
		const value = mounts[at + 1] ?? "";
		if (!(flag === "-v" && /^[^\0]+:\/host(\/[^:]*)?$/.test(value) && value.split(":/host").length === 2 || flag === "-e" && at === mounts.length - 2 && value.startsWith("GP_FOLDERS={"))) throw new Error(`"${flag} ${value}" is not a folder's mount`);
	}
	return mounts;
}
/** An image's name as docker takes it: no option, no space. */
function imageWord(image) {
	if (image === "" || image.startsWith("-") || /[\s\0]/.test(image)) throw new Error(`"${image}" is not an image`);
	return true;
}
function make(process, ...line) {
	const fixed = DECLARED[process] ?? [];
	if (fixed.some((word, at) => line[at] !== word)) throw new Error(`"${line.join(" ")}" does not begin with the words of ${process}`);
	return {
		process,
		args: line.slice(fixed.length)
	};
}
/**
* The agent's image, pinned by tag and digest. An image that is not (constants.ts) is an empty name, and no command is built with an empty
* name: not the pull, which would not begin with the manifest's words, and not a `docker run` either, which would get an empty image.
*/
function pinned() {
	if (IMAGE === "") throw new Error("the agent's image is not pinned by tag and digest");
	return IMAGE;
}
var commands$1 = {
	/** The agent's image. */
	pull: () => make(PROCESS.pull, "pull", pinned()),
	/** Makes the agent's key in its data volume and prints its public key. The same volume gives the same key. */
	init: (slug, name, relay, owner) => make(PROCESS.runInit, "run", "--rm", "-v", `${volumeOf(slug)}:/data`, pinned(), "init", "--name", name, "--relay", relay, "--owner", owner),
	/**
	* Sets up the volume of an agent whose key Buzz Desktop holds (the Desktop-key type, src/bridge/): no key is made in it, and its
	* public key is the one given. A volume that holds a key already is refused by GHOST Protocol.
	*/
	initBridged: (slug, name, relay, owner, agent) => make(PROCESS.runInit, "run", "--rm", "-v", `${volumeOf(slug)}:/data`, pinned(), "init", "--name", name, "--relay", relay, "--owner", owner, "--agent", agent),
	/** The container's end of the Desktop bridge: its stdin and stdout are the bridge's lines (src/bridge/link.ts). */
	bridge: (slug) => make(PROCESS.exec, "exec", "-i", containerOf(slug), "gp", "bridge"),
	/** The container's state, or docker's "no such object" when it is not there. The helper's too: it is a container. */
	state: (container) => make(PROCESS.inspectState, "inspect", "--format", "{{.State.Status}}", container),
	/**
	* The agent, with its data volume and the folders chosen for it: `mounts` is folders.ts `mountArgs`, the only maker of those words
	* (each `-v <folder>:<its mirror>`, and `-e GP_FOLDERS=...`). Empty for none. The image is given when the container is made again
	* with other folders (Edit folders): the one it ran, so an edit is never an update.
	*/
	start: (slug, mounts = [], image = pinned()) => imageWord(image) && make(PROCESS.runAgent, "run", "-d", "--restart", "unless-stopped", "--name", containerOf(slug), "-v", `${volumeOf(slug)}:/data`, ...mountWords(mounts), image),
	/** The agent's container alone, its helper and data volume left as they are: Edit folders makes it again at once. */
	removeAgent: (slug) => make(PROCESS.rm, "rm", "-f", containerOf(slug)),
	/** The folders the agent has now, as its own check of them found them (`gp folders --json`). */
	folders: (slug) => make(PROCESS.exec, "exec", containerOf(slug), "gp", "folders", "--json"),
	/** The update helper: the agent's own image and tag with another command, and the Docker socket. Only after a yes. */
	startUpdater: (slug) => make(PROCESS.runUpdater, "run", "-d", "--restart", "unless-stopped", "-v", `${SOCKET}:${SOCKET}`, "--name", updaterOf(slug), pinned(), ...UPDATER_COMMAND, "--target", containerOf(slug)),
	/** A container that exists and is not running. */
	restart: (container) => make(PROCESS.restart, "restart", container),
	/** The owner's attestation on stdin. */
	authTagSet: (slug) => make(PROCESS.exec, "exec", "-i", containerOf(slug), "gp", "auth-tag", "set"),
	claudeStatus: (slug) => make(PROCESS.exec, "exec", containerOf(slug), "gp", "claude", "status"),
	/** Way A: prints an address, then waits for the code on stdin. */
	claudeLogin: (slug) => make(PROCESS.exec, "exec", "-i", containerOf(slug), "gp", "claude", "login"),
	/** Way B: a setup token on stdin. */
	claudeToken: (slug) => make(PROCESS.exec, "exec", "-i", containerOf(slug), "gp", "claude", "token"),
	status: (slug) => make(PROCESS.exec, "exec", containerOf(slug), "gp", "status", "--json"),
	/** The agent and its helper. `-f` makes a missing container no failure. */
	remove: (slug) => make(PROCESS.rm, "rm", "-f", containerOf(slug), updaterOf(slug)),
	/** The agent's key and memory, for good. Only after the person was warned. */
	removeData: (slug) => make(PROCESS.volumeRm, "volume", "rm", volumeOf(slug))
};
// src/gp/protocol.ts
var LINE = /^GP_([A-Z0-9_]+)=(.*)$/;
function parseGp(stdout) {
	const values = /* @__PURE__ */ new Map();
	for (const raw of stdout.split(/\r?\n/)) {
		const match = LINE.exec(raw);
		if (match) values.set(match[1], match[2].trim());
	}
	const code = values.get("ERROR");
	const number = values.get("INTERFACE");
	return {
		interface: number !== void 0 && /^\d+$/.test(number) ? Number(number) : void 0,
		values,
		error: code === void 0 ? void 0 : {
			code,
			message: values.get("ERROR_MESSAGE") ?? ""
		}
	};
}
/** True when a command printed an interface number and it is not the one this plugin knows. */
var unknownInterface = (gp) => gp.interface !== void 0 && gp.interface !== 1;
var STATES$1 = [
	"needs-claude",
	"needs-auth-tag",
	"connecting",
	"running",
	"updating",
	"error"
];
var RELAYS$1 = [
	"connected",
	"refused-not-member",
	"refused-at-handshake",
	"unreachable"
];
var isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var isOneOf$1 = (list, value) => typeof value === "string" && list.includes(value);
/**
* Reads `gp status --json`: one JSON object, on several lines or one, which the note's section 14 says has no `GP_` line before it. A
* `GP_` line before it is dropped all the same. `undefined` for anything else. The interface number is the one field that must be there
* and a number: when it is not the one this plugin knows, the caller stops before it reads anything else.
*/
function parseStatus(stdout) {
	const text = stdout.split(/\r?\n/).filter((line) => !LINE.test(line)).join("\n").trim();
	let value;
	try {
		value = JSON.parse(text);
	} catch {
		return;
	}
	if (!isRecord(value) || typeof value.interface !== "number" || !Number.isInteger(value.interface)) return void 0;
	const found = value.interface;
	if (found !== 1) return {
		interface: found,
		status: void 0
	};
	const { version, state, agent_pubkey: agentPubkey, relay_url: relayUrl, relay, claude, update, previous_version: previous, error } = value;
	if (typeof version !== "string" || !isOneOf$1(STATES$1, state) || typeof agentPubkey !== "string" || typeof relayUrl !== "string" || !isOneOf$1(RELAYS$1, relay) || claude !== "active" && claude !== "not-active" || !isRecord(update) || typeof update.available !== "boolean" || update.version !== null && typeof update.version !== "string" || previous !== null && typeof previous !== "string") return void 0;
	let failure = null;
	if (error !== null && error !== void 0) {
		if (!isRecord(error) || typeof error.code !== "string") return void 0;
		failure = {
			code: error.code,
			message: typeof error.message === "string" ? error.message : ""
		};
	}
	return {
		interface: found,
		status: {
			interface: found,
			version,
			state,
			agentPubkey,
			relayUrl,
			relay,
			claude,
			update: {
				available: update.available,
				version: update.version
			},
			previousVersion: previous,
			error: failure
		}
	};
}
// src/gp/run.ts
/** Characters of each stream kept: a status or a GP answer is a few hundred; a pull's progress is the rest. */
var KEPT = 262144;
var lines = (emit) => {
	let pending = "";
	return {
		push(data) {
			pending += data;
			const parts = pending.split(/\r\n|\n|\r/);
			pending = parts.pop() ?? "";
			for (const line of parts) if (line !== "") emit(line);
		},
		flush() {
			if (pending !== "") emit(pending);
			pending = "";
		}
	};
};
async function startRun(start, command, options) {
	const { signal, timeoutMs, onLine } = options;
	let stdout = "";
	let stderr = "";
	const reader = lines((line) => onLine?.(line));
	let proc;
	try {
		proc = await start(command, {
			onStdout(data) {
				if (stdout.length < KEPT) stdout += data;
				reader.push(data);
			},
			onStderr(data) {
				if (stderr.length < KEPT) stderr += data;
			}
		});
	} catch {
		const outcome = signal?.aborted ? { kind: "aborted" } : { kind: "cannot-start" };
		const gone = () => Promise.resolve();
		return {
			write: gone,
			end: gone,
			kill: gone,
			done: Promise.resolve(outcome)
		};
	}
	const stop = () => proc.kill().catch(() => void 0);
	return {
		write: (data) => proc.write(data),
		end: (data) => proc.end(data),
		kill: stop,
		done: (async () => {
			let timer;
			let onAbort;
			try {
				const interrupted = new Promise((resolve) => {
					timer = setTimeout(() => resolve("timeout"), timeoutMs);
					if (signal?.aborted) resolve("abort");
					else {
						onAbort = () => resolve("abort");
						signal?.addEventListener("abort", onAbort, { once: true });
					}
				});
				const result = await Promise.race([proc.exited, interrupted]);
				if (result === "timeout" || result === "abort") {
					await stop();
					return { kind: result === "abort" ? "aborted" : "timeout" };
				}
				reader.flush();
				return {
					kind: "exit",
					code: result,
					stdout,
					stderr,
					gp: parseGp(stdout)
				};
			} catch {
				await stop();
				return signal?.aborted ? { kind: "aborted" } : { kind: "cannot-start" };
			} finally {
				clearTimeout(timer);
				if (onAbort) signal?.removeEventListener("abort", onAbort);
			}
		})()
	};
}
/** Runs the command to its end. */
async function run(start, command, options) {
	const running = await startRun(start, command, options);
	await (options.stdin === void 0 ? running.end() : running.end(options.stdin)).catch(() => void 0);
	return running.done;
}
/** The last non-empty line docker or GP printed on stderr, trimmed to one short line for a message. */
function lastLine$1(text, max = 160) {
	const line = text.split(/\r?\n/).map((part) => part.trim()).filter((part) => part !== "").pop();
	return line === void 0 ? "" : line.length > max ? `${line.slice(0, max - 1)}…` : line;
}
// src/gp/claude.ts
var stopped = {
	ok: false,
	message: "Stopped.",
	stopped: true
};
var fail = (message, said) => said === void 0 ? {
	ok: false,
	message
} : {
	ok: false,
	message,
	said
};
/** The most of GHOST Protocol's own line that is shown: a long one is cut, so it cannot fill the panel. */
var SAID_MAX = 200;
/**
* GHOST Protocol's refusal as the person sees it. It never prints a secret, but this is the one place its words reach the screen
* from a command that was given one, so any piece of `secrets` that turns up in them is taken out before anything is shown.
*/
function saidBy(gp, secrets) {
	if (gp.error === void 0) return void 0;
	const clean = (text) => secrets.filter((secret) => secret !== "").reduce((rest, secret) => rest.split(secret).join("…"), text);
	const line = clean(gp.error.message).trim();
	return {
		code: clean(gp.error.code).trim(),
		message: line.length > SAID_MAX ? `${line.slice(0, SAID_MAX)}…` : line
	};
}
/** Whether the agent has a Claude sign-in: `gp claude status`. */
async function isSignedIn(claude, slug, signal) {
	const outcome = await run(claude.start, commands$1.claudeStatus(slug), {
		timeoutMs: LIMITS.quick,
		signal
	});
	if (outcome.kind === "aborted") return stopped;
	if (outcome.kind === "cannot-start") return {
		ok: false,
		message: WORDS.docker
	};
	if (outcome.kind === "timeout") return {
		ok: false,
		message: "GHOST Protocol did not answer in time."
	};
	if (unknownInterface(outcome.gp)) return {
		ok: false,
		message: WORDS.unknownInterface
	};
	return {
		ok: true,
		active: outcome.gp.values.get("CLAUDE") === "active"
	};
}
/** Way B: the setup token goes to `gp claude token` on stdin. The caller forgets the token afterwards, whatever this says. */
async function signInWithToken(claude, slug, token, signal) {
	const text = token.trim();
	if (text === "" || /\s/.test(text)) return fail("Paste a Claude setup token first (run claude setup-token in a terminal).");
	const outcome = await run(claude.start, commands$1.claudeToken(slug), {
		stdin: `${text}\n`,
		timeoutMs: LIMITS.quick,
		signal
	});
	if (outcome.kind === "aborted") return stopped;
	if (outcome.kind === "cannot-start") return fail(WORDS.docker);
	if (outcome.kind === "timeout") return fail("GHOST Protocol did not answer in time.");
	if (unknownInterface(outcome.gp)) return fail(WORDS.unknownInterface);
	if (outcome.code !== 0 || outcome.gp.error || outcome.gp.values.get("CLAUDE") !== "active") return fail("Claude did not accept that token. Make a new one and paste it.", saidBy(outcome.gp, [text]));
	return { ok: true };
}
var LOGIN_LINE = /^GP_CLAUDE_LOGIN_URL=(.*)$/;
/** The only kind of address shown to the person: a web address, never another scheme. */
var WEB_ADDRESS = /^https:\/\/[^\s<>"']+$/;
/**
* Way A: `gp claude login` prints an address and waits for a code on stdin. `askCode` shows the address and resolves with the code the
* person copies back, or rejects when they give up.
*/
async function signInByAddress(claude, slug, askCode, signal) {
	let cancelled = false;
	let badAddress = false;
	let asked = false;
	let given = "";
	let resolveRunning;
	const running = new Promise((resolve) => resolveRunning = resolve);
	const answer = async (url) => {
		const process = await running;
		try {
			const code = await askCode(url, signal);
			given = code;
			await process.end(`${code}\n`);
		} catch {
			cancelled = true;
			await process.kill();
		}
	};
	const refuse = async () => {
		badAddress = true;
		await (await running).kill();
	};
	const started = await startRun(claude.start, commands$1.claudeLogin(slug), {
		signal,
		timeoutMs: LIMITS.login,
		onLine(line) {
			const address = LOGIN_LINE.exec(line)?.[1]?.trim();
			if (address === void 0 || asked) return;
			asked = true;
			if (WEB_ADDRESS.test(address)) answer(address);
			else refuse();
		}
	});
	resolveRunning(started);
	const waitForAddress = setTimeout(() => {
		if (!asked) refuse();
	}, LIMITS.quick);
	const outcome = await started.done.finally(() => clearTimeout(waitForAddress));
	if (outcome.kind === "cannot-start") return fail(WORDS.docker);
	if (outcome.kind === "aborted") return stopped;
	if (badAddress) return fail("GHOST Protocol did not give an address to sign in at. Try again.");
	if (outcome.kind === "timeout") return fail("Signing in to Claude took too long. Try again.");
	if (cancelled) return fail("Signing in to Claude was cancelled.");
	if (unknownInterface(outcome.gp)) return fail(WORDS.unknownInterface);
	if (outcome.code !== 0 || outcome.gp.error || outcome.gp.values.get("CLAUDE") !== "active") return fail("Claude did not accept the sign-in. Try again.", saidBy(outcome.gp, [given]));
	return { ok: true };
}
// src/gp/folders.ts
var CREDENTIALS = Object.freeze([
	".ssh",
	".gnupg",
	".aws",
	".azure",
	".kube",
	".docker",
	".config",
	".oci",
	".terraform.d",
	".pki",
	".npmrc",
	".git-credentials",
	".mozilla",
	".thunderbird",
	".password-store",
	".claude",
	".gp",
	"keychains",
	"library",
	"appdata"
]);
var SYSTEM = Object.freeze(["library", "appdata"]);
var REASONS = Object.freeze({
	"not-absolute": "not a full path to a folder",
	"not-canonical": "the path was not resolved (it holds . or ..)",
	characters: "its path holds a character Docker cannot mount safely (: , quotes or a control character such as a line break)",
	name: "a name ends with a dot or a space, which Windows reads as another name",
	"short-name": "a short (8.3) name; pick the folder itself",
	network: "network drives and shares are not supported in this release: copy the files to this computer first"
});
var WARNINGS = Object.freeze({
	home: "this is your whole user folder, with your apps' settings, keys and passwords",
	"contains-home": "this holds your whole user folder, with your apps' settings, keys and passwords",
	"drive-root": "this is a whole drive",
	hidden: "a hidden folder in your user folder, where apps keep settings and keys",
	system: "Library and AppData hold your apps' settings, keys and passwords",
	credentials: "this is, or is inside, a folder that holds keys or passwords",
	"no-home": "we couldn't find your user folder, so we can't tell what this folder holds"
});
var BAD_CHARS = /[\x00-\x1f\x7f"',]/;
/** The rule, on a resolved path. */
function folderRule(os, home, path) {
	const win = os === "win";
	const norm = (value) => {
		let s = String(value ?? "");
		if (!win) return s;
		s = s.replaceAll("/", "\\");
		if (s.startsWith("\\\\?\\UNC\\")) s = `\\\\${s.slice(8)}`;
		else if (s.startsWith("\\\\?\\")) s = s.slice(4);
		return s;
	};
	const p = norm(path);
	if (!p) return {
		ok: false,
		reason: "not-absolute"
	};
	if (BAD_CHARS.test(p)) return {
		ok: false,
		reason: "characters"
	};
	if ([...p].some((c, i) => c === ":" && !(win && i === 1 && /^[A-Za-z]$/.test(p[0] ?? "")))) return {
		ok: false,
		reason: "characters"
	};
	if (win && p.startsWith("\\\\")) return {
		ok: false,
		reason: "network"
	};
	if (!(win ? /^[A-Za-z]:\\/.test(p) : p.startsWith("/"))) return {
		ok: false,
		reason: "not-absolute"
	};
	const split = (s) => s.split(win ? "\\" : "/").filter((x) => x !== "");
	const segs = split(p);
	if (segs.some((s) => s === "." || s === "..")) return {
		ok: false,
		reason: "not-canonical"
	};
	if (win && segs.some((s, i) => i > 0 && /[. ]$/.test(s))) return {
		ok: false,
		reason: "name"
	};
	if (win && segs.some((s) => /~\d/.test(s))) return {
		ok: false,
		reason: "short-name"
	};
	const first = segs[0] ?? "";
	const host = win ? segs.length === 1 ? `${first}\\` : segs.join("\\") : `/${segs.join("/")}`;
	const mirror = win ? `/host/${first.charAt(0).toLowerCase()}${segs.length > 1 ? `/${segs.slice(1).join("/")}` : ""}` : `/host${segs.length ? `/${segs.join("/")}` : ""}`;
	const warn = warning(win, segs, split(norm(home)));
	return warn ? {
		ok: true,
		host,
		mirror,
		warn
	} : {
		ok: true,
		host,
		mirror
	};
}
function warning(win, segs, homeSegs) {
	const fold = (s) => s.normalize("NFC").toLowerCase();
	const P = segs.map(fold);
	const H = homeSegs.map(fold);
	const prefix = (a, b) => a.length <= b.length && a.every((x, i) => x === b[i]);
	if (!H.length) return "no-home";
	if (H.length && prefix(P, H)) return P.length === H.length ? "home" : "contains-home";
	if (P.length <= (win ? 1 : 0)) return "drive-root";
	if (H.length && prefix(H, P)) {
		const rel = P.slice(H.length);
		if ((rel[0] ?? "").startsWith(".")) return "hidden";
		if (SYSTEM.includes(rel[0] ?? "")) return "system";
	}
	if (P.some((s) => CREDENTIALS.includes(s))) return "credentials";
}
/** The rule for one resolved path, and the yes it needs. With no user folder known (`home` empty), every path needs the yes (no-home). */
function checkFolder(os, home, resolved, yes) {
	const r = folderRule(os, home, resolved);
	if (!r.ok) return {
		state: "refused",
		path: resolved,
		why: REASONS[r.reason]
	};
	if (r.warn && !yes) return {
		state: "needs-yes",
		path: r.host,
		why: WARNINGS[r.warn],
		warn: r.warn
	};
	const folder = {
		host: r.host,
		mirror: r.mirror
	};
	return r.warn ? {
		state: "ok",
		folder,
		warn: r.warn
	} : {
		state: "ok",
		folder
	};
}
/**
* docker's words for the folders: `-v <host>:<mirror>` for each, and `-e GP_FOLDERS=<json>` with the home and the pairs. A mount that is
* not one the rule makes now (an edited value) is refused here too, and the same mirror is mounted once. Nothing for no folders.
*/
function mountArgs(os, home, folders) {
	const args = [];
	const pairs = [];
	const seen = /* @__PURE__ */ new Set();
	for (const f of folders) {
		const r = folderRule(os, home, f.host);
		if (!r.ok || r.mirror !== f.mirror || r.host !== f.host) throw new Error(`${f.host} is not a folder that can be mounted`);
		if (seen.has(r.mirror)) continue;
		seen.add(r.mirror);
		args.push("-v", `${r.host}:${r.mirror}`);
		pairs.push({
			host: r.host,
			path: r.mirror
		});
	}
	if (pairs.length) args.push("-e", `GP_FOLDERS=${JSON.stringify({
		home,
		folders: pairs
	})}`);
	return args;
}
/** The ids of the pickers and the known-folder reader in manifest.json's `host.processes`. */
var FOLDER_PROCESS = {
	pickMac: "pick-folder",
	pickWindows: "pick-folder-windows",
	knownWindows: "known-folders-windows"
};
async function runProcess$1(host, id) {
	if (typeof host.spawn !== "function") return { started: false };
	let stdout = "";
	try {
		const proc = await host.spawn(id, { onStdout: (data) => void (stdout.length < 65536 && (stdout += data)) });
		await proc.end().catch(() => void 0);
		return {
			started: true,
			code: await proc.exited,
			stdout
		};
	} catch {
		return { started: false };
	}
}
/** Text that a Windows process printed as base64 of UTF-8 (the console's own encoding is not UTF-8). */
function fromBase64(text) {
	const t = text.trim();
	if (!/^[A-Za-z0-9+/]*={0,2}$/.test(t) || t === "") return void 0;
	try {
		const bytes = Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
		return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {
		return;
	}
}
function createFolderHost(host, platform = () => typeof navigator === "undefined" ? "" : navigator.platform) {
	const resolve = async (path) => {
		if (typeof host.resolveDirectory !== "function") return void 0;
		try {
			return await host.resolveDirectory(path, { create: false });
		} catch {
			return;
		}
	};
	const home = async () => await resolve("~") ?? "";
	const os = async () => {
		if (/^[A-Za-z]:\\/.test(await home())) return "win";
		return /mac/i.test(platform()) ? "mac" : /win/i.test(platform()) ? "win" : "linux";
	};
	return {
		os,
		home,
		resolve,
		async known() {
			if (await os() === "win") {
				const ended = await runProcess$1(host, FOLDER_PROCESS.knownWindows);
				if (!ended.started || ended.code !== 0) return {};
				try {
					const parsed = JSON.parse(fromBase64(ended.stdout) ?? "{}");
					const pick = (k) => typeof parsed === "object" && parsed !== null && typeof parsed[k] === "string" ? parsed[k] : void 0;
					const out = {};
					for (const k of [
						"Desktop",
						"Documents",
						"Downloads"
					]) {
						const v = pick(k);
						if (v) out[k] = v;
					}
					return out;
				} catch {
					return {};
				}
			}
			const h = await home();
			return h ? {
				Desktop: `${h}/Desktop`,
				Documents: `${h}/Documents`,
				Downloads: `${h}/Downloads`
			} : {};
		},
		async pick() {
			const win = await os() === "win";
			const ended = await runProcess$1(host, win ? FOLDER_PROCESS.pickWindows : FOLDER_PROCESS.pickMac);
			if (!ended.started || ended.code !== 0) return void 0;
			const path = win ? fromBase64(ended.stdout) : ended.stdout.replace(/\r?\n$/, "");
			return path && !/[\r\n\0]/.test(path) ? path : void 0;
		}
	};
}
/** The chosen folders, checked now: resolved again, then the rule, then the yes. Each that cannot be shared is said, not mounted. */
async function checkChosen(fh, chosen) {
	const [os, home] = await Promise.all([fh.os(), fh.home()]);
	const folders = [];
	const left = [];
	for (const c of chosen) {
		const resolved = await fh.resolve(c.path);
		if (resolved === void 0) {
			left.push(`${c.path}: not a folder on this computer`);
			continue;
		}
		const r = checkFolder(os, home, resolved, c.yes === true);
		if (r.state === "ok") folders.push(r.folder);
		else left.push(`${r.path}: ${r.why}${r.state === "needs-yes" ? " (it was not confirmed)" : ""}`);
	}
	return {
		os,
		home,
		folders,
		left
	};
}
/** The config's folders, or none: only well-formed entries are read. */
function chosenOf(config) {
	const list = typeof config === "object" && config !== null ? config.folders : void 0;
	if (!Array.isArray(list)) return [];
	return list.filter((c) => typeof c === "object" && c !== null && typeof c.path === "string").map((c) => c.yes === true ? {
		path: c.path,
		yes: true
	} : { path: c.path });
}
// src/gp/flow.ts
var CreateError = class extends Error {
	name = "CreateError";
};
var HEX64$3 = /^[0-9a-f]{64}$/;
function stop(d, step, message) {
	d.progress.set(step, "failed", message);
	d.progress.fail(message);
	throw new CreateError(message);
}
/** Runs one command for a step. Anything but an exit (no docker, too slow, stopped) ends the step. */
async function docker(d, step, command, signal, options) {
	const outcome = await run(d.start, command, {
		...options,
		signal
	});
	switch (outcome.kind) {
		case "exit": return outcome;
		case "cannot-start": return stop(d, step, WORDS.docker);
		case "timeout": return stop(d, step, "Docker did not answer in time.");
		case "aborted": throw new CreateError("Stopped.");
	}
}
/** GP printed an interface number this plugin does not know: nothing else of its answer is read. */
function checkInterface(d, step, exit) {
	if (unknownInterface(exit.gp)) stop(d, step, WORDS.unknownInterface);
}
/** Whether a container is there, and running. docker's "no such object" is its answer for a missing one, in whatever case it writes it. */
async function whereIs(d, step, container, signal) {
	const exit = await docker(d, step, commands$1.state(container), signal, { timeoutMs: LIMITS.quick });
	if (exit.code === 0) {
		const status = exit.stdout.trim().toLowerCase();
		return status === "running" || status === "restarting" ? "running" : "stopped";
	}
	if (/no such (object|container)/i.test(`${exit.stderr}\n${exit.stdout}`)) return "missing";
	return stop(d, step, WORDS.docker);
}
/** Makes sure a container runs: starts it when it is not there, starts it again when it stopped, leaves it when it runs. */
async function ensureRunning(d, step, container, create, what, signal) {
	const where = await whereIs(d, step, container, signal);
	if (where === "running") {
		d.progress.set(step, "done", "Already running");
		return;
	}
	const exit = await docker(d, step, where === "missing" ? create : commands$1.restart(container), signal, { timeoutMs: LIMITS.start });
	if (exit.code !== 0) {
		const why = lastLine$1(exit.stderr);
		stop(d, step, `Docker could not start ${what}${why === "" ? "." : `: ${why}`}`);
	}
	d.progress.set(step, "done");
}
/** Steps 1 to 3. Resolves with the slug and the agent's public key. */
async function provision(d, input) {
	const { name, community, owner, selfUpdate, signal } = input;
	const slug = slugFromName(name);
	if (slug === void 0) throw new CreateError("Give the agent a name with at least one letter or number, as docker names are made of them.");
	if (!HEX64$3.test(owner)) throw new CreateError("Sign in to Buzz before you make the agent.");
	d.progress.begin({ skipUpdater: !selfUpdate });
	d.progress.set("docker", "running");
	const checked = await d.checkDocker(signal);
	if (checked === void 0) throw new CreateError("Stopped.");
	if (checked.state !== "ready") stop(d, "docker", checked.state === "unsupported" ? WORDS$2.unsupported : WORDS.docker);
	d.progress.set("docker", "done", `Docker ${checked.version}`);
	d.progress.set("pull", "running");
	const pulled = await docker(d, "pull", commands$1.pull(), signal, {
		timeoutMs: LIMITS.pull,
		onLine: (line) => d.progress.set("pull", "running", line.length > 120 ? `${line.slice(0, 119)}…` : line)
	});
	if (pulled.code !== 0) {
		const why = lastLine$1(pulled.stderr);
		stop(d, "pull", `Docker could not download GHOST Protocol${why === "" ? "." : `: ${why}`}`);
	}
	d.progress.set("pull", "done");
	d.progress.set("init", "running");
	if (await whereIs(d, "init", containerOf(slug), signal) !== "missing") stop(d, "init", `A GHOST Protocol agent with the name "${containerOf(slug)}" is already on this computer. Choose another name, or remove it with: docker rm -f ${containerOf(slug)}`);
	const made = await docker(d, "init", commands$1.init(slug, nameForInit(name, slug), community, owner), signal, { timeoutMs: LIMITS.init });
	checkInterface(d, "init", made);
	const pubkey = made.gp.values.get("AGENT_PUBKEY");
	if (made.code !== 0 || made.gp.error) {
		const why = made.gp.error?.message || lastLine$1(made.stderr);
		stop(d, "init", `GHOST Protocol could not set up the agent${why === "" ? "." : `: ${why}`}`);
	}
	if (pubkey === void 0 || !HEX64$3.test(pubkey)) stop(d, "init", "GHOST Protocol did not return the agent's public key.");
	d.progress.set("init", "done");
	return {
		slug,
		pubkey
	};
}
/** The mount words for the chosen folders, checked now. A folder that cannot be shared is said in the step's note and left out. */
async function mountsFor(d, chosen) {
	if (chosen.length === 0) return {
		mounts: [],
		note: ""
	};
	if (!d.folders) return {
		mounts: [],
		note: "This Buzz cannot share folders: none is shared."
	};
	const r = await checkChosen(d.folders, chosen);
	const mounts = mountArgs(r.os, r.home, r.folders);
	const shared = r.folders.length === 1 ? "1 folder shared" : `${r.folders.length} folders shared`;
	return {
		mounts,
		note: r.left.length ? `${shared}; not shared: ${r.left.join("; ")}` : shared
	};
}
/** Steps 4 to 8. Resolves with the agent's status once it runs. */
async function activate(d, input) {
	const { name, pubkey, auth, selfUpdate, signal } = input;
	const slug = slugFromName(name);
	if (slug === void 0) throw new CreateError("Give the agent a name with at least one letter or number, as docker names are made of them.");
	d.progress.resume({ skipUpdater: !selfUpdate });
	d.progress.set("start", "running");
	const { mounts, note } = await mountsFor(d, input.folders ?? []);
	await ensureRunning(d, "start", containerOf(slug), commands$1.start(slug, mounts), "the agent", signal);
	if (note !== "") d.progress.set("start", "done", note);
	if (selfUpdate) {
		d.progress.set("updater", "running");
		await ensureRunning(d, "updater", updaterOf(slug), commands$1.startUpdater(slug), "the update helper", signal);
	}
	d.progress.set("tag", "running");
	if (auth.length !== 4 || auth.some((part) => typeof part !== "string")) stop(d, "tag", "Buzz did not give a well-formed attestation. Try again.");
	const tagged = await docker(d, "tag", commands$1.authTagSet(slug), signal, {
		stdin: `${JSON.stringify(auth)}\n`,
		timeoutMs: LIMITS.quick
	});
	checkInterface(d, "tag", tagged);
	if (tagged.code !== 0 || tagged.gp.error || tagged.gp.values.get("AUTH_TAG") !== "accepted") stop(d, "tag", `GHOST Protocol did not accept your attestation${tagged.gp.error ? ` (${tagged.gp.error.code})` : ""}. Press Create to try again.`);
	d.progress.set("tag", "done");
	d.progress.set("claude", "running");
	const later = await signIn(d, slug, input);
	d.progress.set("wait", "running");
	return await waitUntilRunning(d, slug, pubkey, signal, later);
}
/** Step 7. Resolves true when the sign-in is left for later, from the agent's panel. */
async function signIn(d, slug, input) {
	const { signal } = input;
	const claude = { start: d.start };
	const current = await isSignedIn(claude, slug, signal);
	if (!current.ok) return stop(d, "claude", current.message);
	if (current.active) {
		d.clearToken();
		d.progress.set("claude", "done", "Already signed in");
		return false;
	}
	const held = d.token();
	if (input.claudeWay === "token" && held.trim() !== "" && /\s/.test(held.trim())) {
		d.clearToken();
		return stop(d, "claude", "That is not a Claude setup token: it has a space in it. Make one with claude setup-token, paste it, and press Create again.");
	}
	if (input.claudeWay === "login" || held.trim() === "") {
		d.clearToken();
		d.progress.set("claude", "skipped", "Sign in from the agent's panel");
		return true;
	}
	let result;
	try {
		result = await signInWithToken(claude, slug, d.token(), signal);
	} finally {
		d.clearToken();
	}
	if (!result.ok) {
		if (result.stopped) throw new CreateError("Stopped.");
		return stop(d, "claude", result.message === WORDS.docker || result.message === WORDS.unknownInterface ? result.message : `${result.message} Then press Create again.`);
	}
	d.progress.set("claude", "done");
	return false;
}
/** Looks at the status until the agent runs, the relay refuses it, it reports an error, or the time is up. */
async function waitUntilRunning(d, slug, pubkey, signal, atNeedsClaude) {
	const deadline = d.now() + LIMITS.running;
	let last = "GHOST Protocol did not answer.";
	for (;;) {
		const exit = await docker(d, "wait", commands$1.status(slug), signal, { timeoutMs: LIMITS.quick });
		const read = exit.code === 0 ? parseStatus(exit.stdout) : void 0;
		if (read && read.interface !== 1) stop(d, "wait", WORDS.unknownInterface);
		const status = read?.status;
		if (status) {
			if (status.agentPubkey !== pubkey) stop(d, "wait", `The container ${containerOf(slug)} belongs to another agent.`);
			if (status.state === "running" || atNeedsClaude && status.state === "needs-claude") {
				d.progress.set("wait", "done", status.state === "running" ? `Version ${status.version}` : "Waiting for you to sign in to Claude");
				return status;
			}
			if (status.relay === "refused-not-member") {
				d.progress.refused(pubkey);
				stop(d, "wait", `${WORDS.refused} The agent's public key is ${pubkey}.`);
			}
			if (status.relay === "refused-at-handshake") stop(d, "wait", `${status.error?.code === "relay-refused-at-handshake" ? status.error.message : "The relay refused the connection"}. The agent's public key is ${pubkey}.`);
			if (status.state === "error") stop(d, "wait", `GHOST Protocol reports an error${status.error?.message ? `: ${status.error.message}` : "."}`);
			last = status.relay === "unreachable" ? `GHOST Protocol could not reach your relay (${status.relayUrl}).` : `GHOST Protocol is still ${status.state.replace(/-/g, " ")}.`;
			d.progress.set("wait", "running", status.state.replace(/-/g, " "));
		} else last = lastLine$1(exit.stderr) || "GHOST Protocol did not answer.";
		if (d.now() >= deadline) stop(d, "wait", `${last} Press Create to try again.`);
		await d.sleep(LIMITS.pollMs, signal);
		if (signal.aborted) throw new CreateError("Stopped.");
	}
}
/**
* Removes an agent: its container and helper, then its data volume (the key, memory and sign-ins). One that is already gone counts as
* removed. `-f` makes a missing container exit 0; a volume that is not there is docker's "no such volume".
*/
async function remove(start, slug, signal) {
	const gone = await run(start, commands$1.remove(slug), {
		timeoutMs: LIMITS.start,
		signal
	});
	if (gone.kind === "aborted") throw new CreateError("Stopped.");
	if (gone.kind !== "exit" || gone.code !== 0) throw new CreateError(gone.kind === "cannot-start" ? WORDS.docker : `Docker could not remove the agent's container${gone.kind === "exit" && lastLine$1(gone.stderr) ? `: ${lastLine$1(gone.stderr)}` : "."}`);
	const data = await run(start, commands$1.removeData(slug), {
		timeoutMs: LIMITS.start,
		signal
	});
	if (data.kind === "aborted") throw new CreateError("Stopped.");
	if (data.kind === "exit" && data.code === 0) return;
	if (data.kind === "exit" && /no such volume/i.test(`${data.stderr}\n${data.stdout}`)) return;
	throw new CreateError(data.kind === "cannot-start" ? WORDS.docker : `Docker could not remove the agent's data${data.kind === "exit" && lastLine$1(data.stderr) ? `: ${lastLine$1(data.stderr)}` : "."}`);
}
/**
* Removes the container and data volume of an agent whose key Buzz Desktop held, once Buzz has deleted it (src/bridge/keeper.ts). The
* volume holds its memory and its Claude sign-in. Only a container that is this agent's goes: one whose GHOST Protocol names another
* agent's key is left alone (and the answer says so). One that does not answer (stopped, or already gone) is the one the plugin made
* for this agent under this name (the book), and goes. Then `remove`: the container first, the volume last, and a failed container
* removal keeps the volume.
*/
async function removeBridged(start, slug, pubkey, signal) {
	const asked = await run(start, commands$1.status(slug), {
		timeoutMs: LIMITS.quick,
		signal
	});
	if (asked.kind === "aborted") throw new CreateError("Stopped.");
	if (asked.kind === "cannot-start") throw new CreateError(WORDS.docker);
	const status = asked.kind === "exit" && asked.code === 0 ? parseStatus(asked.stdout)?.status : void 0;
	if (status && status.agentPubkey !== pubkey) return "another-agent";
	await remove(start, slug, signal);
	return "removed";
}
/**
* Makes and starts the container of an agent whose key Buzz Desktop holds (src/bridge/keeper.ts): Docker, the image, the volume set up
* with the agent's public key and no key of its own, and the agent. Safe to repeat: a container that runs is left alone. There is no
* attestation step, since Desktop attaches the owner's to everything it signs for the agent, and the Claude sign-in is the agent tab's.
*/
async function provisionBridged(d, input) {
	const { slug, name, community, owner, pubkey, signal } = input;
	if (!HEX64$3.test(owner) || !HEX64$3.test(pubkey)) throw new CreateError("Buzz did not give the agent's keys.");
	d.progress.begin({ skipUpdater: true });
	d.progress.set("docker", "running");
	const checked = await d.checkDocker(signal);
	if (checked === void 0) throw new CreateError("Stopped.");
	if (checked.state !== "ready") stop(d, "docker", checked.state === "unsupported" ? WORDS$2.unsupported : WORDS.docker);
	d.progress.set("docker", "done", `Docker ${checked.version}`);
	if (await whereIs(d, "start", containerOf(slug), signal) === "running") {
		d.progress.set("start", "done", "Already running");
		return;
	}
	d.progress.set("pull", "running");
	const pulled = await docker(d, "pull", commands$1.pull(), signal, { timeoutMs: LIMITS.pull });
	if (pulled.code !== 0) {
		const why = lastLine$1(pulled.stderr);
		stop(d, "pull", `Docker could not download GHOST Protocol${why === "" ? "." : `: ${why}`}`);
	}
	d.progress.set("pull", "done");
	d.progress.set("init", "running");
	const made = await docker(d, "init", commands$1.initBridged(slug, nameForInit(name, slug), community, owner, pubkey), signal, { timeoutMs: LIMITS.init });
	checkInterface(d, "init", made);
	if (made.code !== 0 || made.gp.error || made.gp.values.get("AGENT_PUBKEY") !== pubkey) {
		const why = made.gp.error?.message || lastLine$1(made.stderr);
		stop(d, "init", `GHOST Protocol could not set up the agent${why === "" ? "." : `: ${why}`}`);
	}
	d.progress.set("init", "done");
	d.progress.set("start", "running");
	await ensureRunning(d, "start", containerOf(slug), commands$1.start(slug), "the agent", signal);
}
// src/gp/host.ts
/** Waits `ms`, or less when `signal` aborts. */
var sleep = (ms, signal) => new Promise((resolve) => {
	if (signal.aborted) return resolve();
	const done = () => {
		clearTimeout(timer);
		signal.removeEventListener("abort", done);
		resolve();
	};
	const timer = setTimeout(done, ms);
	signal.addEventListener("abort", done, { once: true });
});
// src/agent-type.ts
var TYPE_ID = "ghost-protocol";
/** What Buzz's agent list says of where an agent runs. Empty is Buzz's own fallback, the type's title: nothing is claimed before there is an answer. */
var SUMMARY = {
	hosted: "Hosted by Megatech",
	docker: "On this computer",
	neither: "Not known on this computer",
	unknown: ""
};
/** The signed-in person, who becomes the agent's owner and only allowed sender. */
function ownerFrom(relay) {
	const snapshot = relay.snapshot();
	const viewer = snapshot.status === "ready" ? snapshot.session?.viewer : void 0;
	if (viewer === void 0 || !/^[0-9a-f]{64}$/.test(viewer)) throw new CreateError("Connect to your community and sign in before you make the agent.");
	return viewer;
}
function agentType(deps) {
	const { host, relay, progress, secrets, book, content, hosted } = deps;
	const startOrThrow = () => {
		const start = startOn(host);
		if (!start) throw new CreateError("This Buzz cannot start programs. Use the Buzz desktop app.");
		return start;
	};
	const flowDeps = () => ({
		start: startOrThrow(),
		checkDocker: (signal) => checkDocker(host, signal),
		progress,
		token: secrets.token,
		clearToken: secrets.clear,
		sleep,
		now: () => Date.now(),
		...typeof host.resolveDirectory === "function" ? { folders: createFolderHost(host) } : {}
	});
	const ownerOf = () => ownerFrom(relay);
	const machineDeps = {
		host,
		store: content,
		owner: ownerOf,
		now: () => Date.now()
	};
	const hostedOf = (config) => {
		const result = contentFrom(config);
		if ("problem" in result) throw new CreateError(result.problem);
		return result;
	};
	const chosen = (config) => {
		const result = chosenFrom(config);
		if ("problem" in result) throw new CreateError(result.problem);
		return result;
	};
	return {
		id: TYPE_ID,
		title: "Megatech",
		description: "Megatech agents: your personal GHOST Protocol agent, running in Docker on this computer or hosted by Megatech, or Ripper, hosted by Megatech.",
		defaults: () => ({ config: startingConfig() }),
		summary(agent) {
			if (isContent(agent.config)) return SUMMARY.hosted;
			hosted.look(agent);
			return SUMMARY[agent.pubkey === void 0 ? "unknown" : hosted.place(agent.pubkey)];
		},
		...deps.CreateConfiguration ? { CreateConfiguration: deps.CreateConfiguration } : {},
		...deps.Create ? { Create: deps.Create } : {},
		remote: {
			async provision({ name, community, config, signal }) {
				if (isContent(config)) {
					const paid = hostedOf(config);
					const named = agentNameOf(name);
					if (named === null) throw new CreateError(NAME_PROBLEM);
					return { pubkey: ("claim" in paid ? await provisionClaim(machineDeps, {
						community,
						name: named,
						signal
					}) : await provisionContent(machineDeps, {
						community,
						orderId: paid.orderId,
						name: named,
						signal,
						product: productOf(config)
					})).agentPubkey };
				}
				const { selfUpdate } = chosen(config);
				const made = await provision(flowDeps(), {
					name: name.trim(),
					community,
					owner: ownerOf(),
					selfUpdate,
					signal
				});
				book.set(made.pubkey, made.slug);
				return { pubkey: made.pubkey };
			},
			async activate({ pubkey, name, community, auth, config, signal }) {
				if (isContent(config)) {
					hostedOf(config);
					await activateContent(machineDeps, {
						pubkey,
						community,
						auth,
						signal
					});
					return;
				}
				const { selfUpdate, claudeWay } = chosen(config);
				const slug = slugFromName(name.trim());
				await activate(flowDeps(), {
					name: name.trim(),
					pubkey,
					auth,
					selfUpdate,
					claudeWay,
					folders: chosenOf(config),
					signal
				});
				if (slug !== void 0) book.set(pubkey, slug);
			},
			async interrupt({ pubkey, community, channelId, threadRootId, signal }) {
				const entry = content.machine(pubkey);
				if (entry === void 0 && book.get(pubkey) !== void 0) throw new CreateError(STOP_NOT_HERE);
				const at = entry?.stage !== void 0 ? {
					community: entry.community,
					stage: entry.stage
				} : await hosted.find(pubkey, community, signal);
				if (at === void 0) throw new CreateError(STOP_NOT_KNOWN);
				return interruptContent(machineDeps, {
					pubkey,
					community: at.community,
					stage: at.stage,
					channelId,
					threadRootId,
					signal
				});
			},
			async profile() {},
			async remove({ pubkey, community, signal }) {
				const slug = content.machine(pubkey) === void 0 ? book.get(pubkey) : void 0;
				if (slug === void 0) {
					const at = await hosted.find(pubkey, community, signal);
					if (at === void 0) throw new CreateError(DELETE_NOT_KNOWN);
					await removeContent(machineDeps, {
						pubkey,
						community: at.community,
						stage: at.stage,
						signal
					});
					hosted.forget(pubkey);
					return;
				}
				await remove(startOrThrow(), slug, signal);
				book.delete(pubkey);
			}
		}
	};
}
// src/content/hosted.ts
/** How long after no answer the background asks again. */
var RETRY_MS = 3e5;
var HEX64$2 = /^[0-9a-f]{64}$/;
var other = (stage) => stage === "production" ? "staging" : "production";
function createHosted(deps) {
	const { store, book } = deps;
	const listeners = /* @__PURE__ */ new Set();
	const tell = () => {
		for (const listener of [...listeners]) listener();
	};
	const no = /* @__PURE__ */ new Set();
	const gone = /* @__PURE__ */ new Set();
	const asked = /* @__PURE__ */ new Set();
	const timers = /* @__PURE__ */ new Set();
	let stopped = false;
	let line = Promise.resolve();
	/** Whether a machine whose stage is not written down may be asked for at `stage`: production always, staging only in a staging community or with the tester's switch on. */
	const mayAsk = (stage, community) => stage === "production" || stageFor(community) === "staging" || (deps.override ?? readOverride)() === "staging";
	const find = async (pubkey, given, signal) => {
		const entry = store.machine(pubkey);
		const community = entry?.community ?? given;
		const first = entry?.stage ?? stageOf$1(deps, community);
		let failure;
		for (const stage of entry?.stage === void 0 ? [first, other(first)].filter((each) => mayAsk(each, community)) : [first]) {
			const session = sessionDeps(deps, community, signal, void 0, stage);
			try {
				const machine = await withSession(session, (token) => getMachine(session.api, token, pubkey));
				const product = machine.product ?? entry?.product;
				const next = {
					community,
					orderId: machine.orderId || (entry?.orderId ?? ""),
					stage,
					...product ? { product } : {}
				};
				no.delete(pubkey);
				if (!gone.has(pubkey) && JSON.stringify(store.machine(pubkey)) !== JSON.stringify(next)) {
					store.setMachine(pubkey, next);
					tell();
				}
				return {
					stage,
					community,
					machine
				};
			} catch (error) {
				if (!(error instanceof ContentError && error.code === "not_found")) failure ??= error;
			}
		}
		if (failure !== void 0) throw failure;
	};
	return {
		place(pubkey) {
			if (store.machine(pubkey) !== void 0 || gone.has(pubkey)) return "hosted";
			if (book.get(pubkey) !== void 0) return "docker";
			return no.has(pubkey) ? "neither" : "unknown";
		},
		find,
		look({ pubkey, relay, owner }) {
			if (stopped || pubkey === void 0 || relay === void 0 || !HEX64$2.test(pubkey) || asked.has(pubkey) || gone.has(pubkey)) return;
			const entry = store.machine(pubkey);
			if (entry === void 0 ? book.get(pubkey) !== void 0 : entry.stage !== void 0) return;
			try {
				if (deps.owner() !== owner) return;
			} catch {
				return;
			}
			asked.add(pubkey);
			line = line.then(async () => {
				if (stopped) return;
				try {
					if (await find(pubkey, relay) === void 0 && store.machine(pubkey) === void 0) {
						no.add(pubkey);
						tell();
					}
				} catch (error) {
					if (stopped || error instanceof ContentError && error.code === "unsupported") return;
					const timer = setTimeout(() => {
						timers.delete(timer);
						asked.delete(pubkey);
						tell();
					}, RETRY_MS);
					timers.add(timer);
				}
			});
		},
		forget(pubkey) {
			gone.add(pubkey);
			store.deleteMachine(pubkey);
			tell();
		},
		subscribe(listener) {
			listeners.add(listener);
			return () => void listeners.delete(listener);
		},
		stop() {
			stopped = true;
			for (const timer of timers) clearTimeout(timer);
			timers.clear();
			listeners.clear();
		}
	};
}
// src/gp/book.ts
var KEY = "megatech.ghost-protocol.agents";
function createBook(storage = defaultStorage) {
	const read = () => {
		try {
			const parsed = JSON.parse(storage()?.getItem(KEY) ?? "{}");
			if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
			return Object.fromEntries(Object.entries(parsed).filter(([key, value]) => /^[0-9a-f]{64}$/.test(key) && typeof value === "string" && isSlug(value)));
		} catch {
			return {};
		}
	};
	const write = (next) => {
		try {
			storage()?.setItem(KEY, JSON.stringify(next));
		} catch {}
	};
	return {
		get: (pubkey) => read()[pubkey],
		set(pubkey, slug) {
			write({
				...read(),
				[pubkey]: slug
			});
		},
		delete(pubkey) {
			const { [pubkey]: _gone, ...rest } = read();
			write(rest);
		}
	};
}
function defaultStorage() {
	try {
		return typeof localStorage === "undefined" ? void 0 : localStorage;
	} catch {
		return;
	}
}
// src/gp/progress.ts
var STEP_LABELS = {
	docker: "Check Docker",
	pull: "Download GHOST Protocol",
	init: "Make the agent's key",
	start: "Start the agent",
	updater: "Start the update helper",
	tag: "Give it your attestation",
	claude: "Sign in to Claude",
	wait: "Wait for it to connect"
};
var STEP_ORDER = [
	"docker",
	"pull",
	"init",
	"start",
	"updater",
	"tag",
	"claude",
	"wait"
];
var blank = () => ({
	active: false,
	steps: STEP_ORDER.map((id) => ({
		id,
		label: STEP_LABELS[id],
		state: "waiting",
		note: ""
	})),
	login: void 0,
	refused: void 0,
	failure: void 0
});
function createProgress() {
	let view = blank();
	const listeners = /* @__PURE__ */ new Set();
	let waiting;
	const publish = (next) => {
		view = next;
		for (const listener of [...listeners]) listener();
	};
	const patch = (id, change) => ({
		...view,
		steps: view.steps.map((step) => step.id === id ? {
			...step,
			...change
		} : step)
	});
	return {
		view: () => view,
		subscribe(listener) {
			listeners.add(listener);
			return () => void listeners.delete(listener);
		},
		reset() {
			publish(blank());
		},
		begin({ skipUpdater }) {
			const fresh = blank();
			publish({
				...fresh,
				active: true,
				steps: fresh.steps.map((step) => step.id === "updater" && skipUpdater ? {
					...step,
					state: "skipped"
				} : step)
			});
		},
		resume({ skipUpdater }) {
			const fresh = blank();
			const earlier = /* @__PURE__ */ new Set([
				"docker",
				"pull",
				"init"
			]);
			publish({
				...fresh,
				active: true,
				steps: fresh.steps.map((step) => earlier.has(step.id) ? {
					...step,
					state: "done"
				} : step.id === "updater" && skipUpdater ? {
					...step,
					state: "skipped"
				} : step)
			});
		},
		set(id, state, note = "") {
			publish(patch(id, {
				state,
				note
			}));
		},
		refused(pubkey) {
			publish({
				...view,
				refused: { pubkey }
			});
		},
		fail(message) {
			publish({
				...view,
				failure: message,
				login: void 0
			});
		},
		askCode(url, signal) {
			waiting?.reject(/* @__PURE__ */ new Error("Another sign-in started."));
			return new Promise((resolve, reject) => {
				const settle = () => {
					waiting = void 0;
					signal.removeEventListener("abort", onAbort);
					publish({
						...view,
						login: void 0
					});
				};
				const onAbort = () => {
					settle();
					reject(/* @__PURE__ */ new Error("Stopped."));
				};
				if (signal.aborted) return reject(/* @__PURE__ */ new Error("Stopped."));
				signal.addEventListener("abort", onAbort, { once: true });
				waiting = {
					resolve: (code) => {
						settle();
						resolve(code);
					},
					reject: (error) => {
						settle();
						reject(error);
					}
				};
				publish({
					...view,
					login: { url }
				});
			});
		},
		submitCode(code) {
			const trimmed = code.trim();
			if (!waiting || trimmed === "") return false;
			waiting.resolve(trimmed);
			return true;
		},
		cancelCode() {
			waiting?.reject(/* @__PURE__ */ new Error("Signing in to Claude was cancelled."));
		}
	};
}
function createSecrets() {
	let token = "";
	const listeners = /* @__PURE__ */ new Set();
	const change = (next) => {
		if (next === token) return;
		token = next;
		for (const listener of [...listeners]) listener();
	};
	return {
		token: () => token,
		setToken: (value) => change(value),
		clear: () => change(""),
		subscribe(listener) {
			listeners.add(listener);
			return () => void listeners.delete(listener);
		}
	};
}
// src/react.ts
var React;
function provideReact(react) {
	React = react;
}
// src/gp/guard.ts
/**
* Asks `gp status --json` of `gp-<slug>` and compares the key it names with the agent's. Resolves with `undefined` when `signal` aborts
* first. `written` is true when the slug is the pair the plugin wrote down.
*/
async function verifyContainer(host, slug, pubkey, written, signal) {
	const ran = await runnerFor(host, signal)(statusCall(slug));
	if (ran === void 0) return void 0;
	const read = ran.kind === "exit" && ran.code === 0 ? parseStatus(ran.stdout) : void 0;
	if (read?.status) return read.status.agentPubkey === pubkey ? "ok" : "other";
	return written ? "ok" : "unknown";
}
// src/claude-words.ts
var CLAUDE_STATUS = {
	checking: "Checking Claude…",
	active: "Claude: active",
	notActive: "Claude: not active",
	/** After a sign-in the agent accepted, until the person does something else. */
	accepted: "Claude accepted the sign-in."
};
/** The commands of the guide, each shown in a copy block. */
var COMMANDS = {
	check: "claude --version",
	installUnix: "curl -fsSL https://claude.ai/install.sh | bash",
	installWindows: "irm https://claude.ai/install.ps1 | iex",
	token: "claude setup-token"
};
var LINKS = {
	plans: "https://claude.com/pricing",
	install: "https://code.claude.com/docs/en/setup"
};
/** The codes GHOST Protocol answers with when Claude refuses, as the interface note names them. */
var CODES = {
	token: "claude-token-invalid",
	login: "claude-login-failed"
};
var GUIDE = {
	title: "Connect Claude",
	intro: "GHOST Protocol uses your own Claude subscription to think, so the agent cannot work until it has a sign-in.",
	subscription: "A Claude subscription is a paid Claude plan: Pro, Max, Ultra, Team or Enterprise. The free plan does not include Claude Code, so it is not enough.",
	plans: "See the plans",
	token: {
		title: "Option 2: paste a setup token (no claude.ai connectors)",
		why: "Use this only if you cannot sign in at an address. Claude does not load your claude.ai connectors for an agent signed in with a setup token.",
		terminal: "Open a terminal on your own computer: Terminal on a Mac or Linux, PowerShell on Windows, or your WSL window. Not a terminal inside Docker.",
		check: "Check whether Claude Code is installed:",
		checkOk: "If it prints a version number, go on to step 2.",
		install: "If the terminal says the command is not found, install Claude Code:",
		unix: "macOS, Linux or WSL",
		windows: "Windows PowerShell",
		installDone: "Then open a new terminal window and run the check again.",
		installHelp: "Installation help",
		make: "Make a token:",
		makeHow: "Your browser opens. Sign in to Claude and approve. The terminal then prints a long token. It does not save the token, so copy all of it now.",
		paste: "Paste the token here and press Send token. It goes to the agent and nowhere else: this plugin does not store it or log it.",
		send: "Send token",
		field: "Claude setup token",
		works: "When it works, the field empties and this section says Claude: active.",
		fails: `If Claude refuses the token, you see "Claude did not accept that token" and GHOST Protocol's code ${CODES.token}. The field empties either way. Make a new token and paste it.`
	},
	login: {
		title: "Option 1 (recommended): sign in at an address",
		why: "This is Claude's own full sign-in, and the way your claude.ai connectors load in the agent. It needs no terminal.",
		press: "Press Sign in with an address. The agent gives an address.",
		open: "Open the address and sign in to Claude in your browser. Claude then shows a code.",
		code: "Copy the code, paste it into the box under the address, and press Continue.",
		start: "Sign in with an address",
		works: "When it works, the address and box go away and this section says Claude: active.",
		fails: `If the code is wrong or has run out, you see "Claude did not accept the sign-in" and GHOST Protocol's code ${CODES.login}. Press Sign in with an address again for a new address.`
	},
	said: (code, message) => message === "" ? `GHOST Protocol answered ${code}.` : `GHOST Protocol said: ${message} (${code})`
};
var STATES = [
	"needs-claude",
	"needs-auth-tag",
	"connecting",
	"running",
	"updating",
	"error"
];
var RELAYS = [
	"connected",
	"refused-not-member",
	"refused-at-handshake",
	"unreachable"
];
var CLAUDES = ["active", "not-active"];
var NO_UPDATE_IMAGE = { kind: "none" };
var PUBKEY = /^[0-9a-fA-F]{64}$/;
var GP_LINE = /^GP_[A-Z][A-Z0-9_]*=/;
var isObject$1 = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var isOneOf = (list, value) => typeof value === "string" && list.includes(value);
var isText = (value) => typeof value === "string" && value !== "";
var isTextOrNull = (value) => value === null || typeof value === "string";
/**
* `image` and `digest` of the status's `update`, as they were printed (`undefined` when the key is not there). The rule is the one the
* agent's own image has (`PINNED_IMAGE`): a registry, a path ending in `ghost-protocol`, a tag that is not `latest`, and a sha256 digest of 64
* lower-case hex digits, alone. On top of it, the same two checks GHOST Protocol makes before it names an image: the tag is the version on
* offer, and the digest is the one in `digest`. Without them the steps would pull another version than the screen says is on offer.
*/
function updateImageOf(version, image, digest) {
	if (image === void 0 || image === null) return NO_UPDATE_IMAGE;
	if (typeof image !== "string" || !PINNED_IMAGE.test(image) || version === null) return { kind: "refused" };
	const at = image.lastIndexOf("@");
	const reference = image.slice(0, at);
	if (reference.slice(reference.lastIndexOf(":") + 1) !== version) return { kind: "refused" };
	if (digest !== void 0 && digest !== null && digest !== image.slice(at + 1)) return { kind: "refused" };
	return {
		kind: "pinned",
		image
	};
}
/** Reads the whole of stdout as a status. */
function readStatus(stdout) {
	let json;
	try {
		json = JSON.parse(stdout.split(/\r?\n/).filter((line) => !GP_LINE.test(line)).join("\n"));
	} catch {
		return { kind: "unreadable" };
	}
	if (!isObject$1(json)) return { kind: "unreadable" };
	if (json.interface !== 1) return { kind: "other-interface" };
	const { state, version, agent_pubkey: agentPubkey, relay_url: relayUrl, relay, claude, update, previous_version: previousVersion, error } = json;
	if (!isOneOf(STATES, state) || !isOneOf(RELAYS, relay) || !isOneOf(CLAUDES, claude)) return { kind: "unreadable" };
	if (!isText(version) || typeof agentPubkey !== "string" || !PUBKEY.test(agentPubkey) || typeof relayUrl !== "string") return { kind: "unreadable" };
	if (!isTextOrNull(previousVersion)) return { kind: "unreadable" };
	if (!isObject$1(update) || typeof update.available !== "boolean" || !isTextOrNull(update.version)) return { kind: "unreadable" };
	if (error !== null && !(isObject$1(error) && typeof error.code === "string" && typeof error.message === "string")) return { kind: "unreadable" };
	return {
		kind: "status",
		status: {
			state,
			version,
			agentPubkey,
			relayUrl,
			relay,
			claude,
			update: {
				available: update.available,
				version: update.version,
				image: updateImageOf(update.version, update.image, update.digest)
			},
			previousVersion,
			error: error === null ? null : {
				code: error.code,
				message: error.message
			}
		}
	};
}
/** The `GP_<KEY>=<value>` lines of stdout (GHOST Protocol's interface), by key. A key printed twice keeps its last value. */
function gpLines(stdout) {
	const lines = /* @__PURE__ */ new Map();
	for (const line of stdout.split(/\r?\n/)) {
		const found = /^GP_([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
		if (found?.[1] !== void 0 && found[2] !== void 0) lines.set(found[1], found[2]);
	}
	return lines;
}
// src/observe.ts
/** About how often the screen looks, in milliseconds. */
var POLL_MS$1 = 1e4;
var NOTHING_YET = {
	lastState: void 0,
	gapSince: void 0,
	asked: void 0
};
/** The memory after the screen asked for an update or a roll back, while the agent was on `version`. */
var askedFor = (before, version) => ({
	...before,
	asked: {
		from: version,
		sawUpdating: false
	}
});
/**
* What a button that Docker or GHOST Protocol accepted does to what the screen knows. An Update or a Roll back is under way from then on
* (`version` is the one the agent was on). A Stop or a Restart is the user's own doing and ends any update that was under way: the next
* look says what it finds, so a container that is stopped is shown as stopped, with its Restart, and not as being swapped.
*/
function afterButton(before, job, accepted, version) {
	if (!accepted) return before;
	if (job === "restart" || job === "stop") return NOTHING_YET;
	return version === void 0 ? before : askedFor(before, version);
}
/** What a status does to an ask that is under way: the new version ends it, and so does an update that ended on the old one. */
function afterStatus(asked, status) {
	if (asked === void 0 || status.version !== asked.from) return void 0;
	if (status.state === "updating") return {
		from: asked.from,
		sawUpdating: true
	};
	return asked.sawUpdating ? void 0 : asked;
}
/** What Docker says of a container that is not there: `Error: No such object: gp-x`, or `No such container: gp-x`. */
var NOT_THERE = /No such (object|container)/i;
/** Looks once. Resolves with `undefined` when the caller left first (the runner returns nothing). */
async function observe(run, slug, before, now) {
	const asked = await run(statusCall(slug));
	if (asked === void 0) return void 0;
	if (asked.kind === "unsupported") return {
		view: { kind: "unsupported" },
		memory: before
	};
	if (asked.kind === "unavailable") return {
		view: { kind: "docker-unavailable" },
		memory: before
	};
	if (asked.code === 0) {
		const read = readStatus(asked.stdout);
		if (read.kind === "status") {
			const memory = {
				lastState: read.status.state,
				gapSince: void 0,
				asked: afterStatus(before.asked, read.status)
			};
			return {
				view: {
					kind: "status",
					status: read.status
				},
				memory
			};
		}
		return {
			view: { kind: read.kind },
			memory: before
		};
	}
	const inspected = await run(stateCall(slug));
	if (inspected === void 0) return void 0;
	if (inspected.kind === "unsupported") return {
		view: { kind: "unsupported" },
		memory: before
	};
	if (inspected.kind === "unavailable") return {
		view: { kind: "docker-unavailable" },
		memory: before
	};
	let view;
	if (inspected.code === 0) {
		const dockerState = inspected.stdout.trim();
		if (dockerState === "running") {
			const lines = gpLines(asked.stdout);
			view = {
				kind: "not-answering",
				code: lines.get("ERROR"),
				message: lines.get("ERROR_MESSAGE")
			};
		} else view = {
			kind: "stopped",
			dockerState
		};
	} else if (NOT_THERE.test(inspected.stderr)) view = { kind: "gone" };
	else return {
		view: { kind: "docker-unavailable" },
		memory: before
	};
	if (before.lastState !== "updating" && before.asked === void 0) return {
		view,
		memory: before
	};
	const gapSince = before.gapSince ?? now;
	return {
		view: now - gapSince < 12e4 ? { kind: "swapping" } : view,
		memory: {
			...before,
			gapSince
		}
	};
}
/**
* The image the container was made from, as Docker prints it (`registry/ghost-protocol:1.2.3@sha256:<64 hex>`, or without the digest for a container someone started by hand), or undefined when it cannot be read.
* Resolves with `undefined` as well when the caller left first.
*/
async function imageOf(run, slug) {
	const ran = await run(imageCall(slug));
	if (ran === void 0 || ran.kind !== "exit" || ran.code !== 0) return void 0;
	const image = ran.stdout.trim();
	return image === "" ? void 0 : image;
}
// src/ui/copy.ts
/**
* Puts `text` on the clipboard and says whether it got there. The webview may refuse the async clipboard (a click that came too long
* after the press, or no permission), so the older copy command is the second try.
*/
async function copyText(text) {
	try {
		await navigator.clipboard.writeText(text);
		return true;
	} catch {}
	try {
		const area = document.createElement("textarea");
		area.value = text;
		area.setAttribute("readonly", "");
		area.style.position = "fixed";
		area.style.opacity = "0";
		document.body.append(area);
		area.select();
		const copied = document.execCommand("copy");
		area.remove();
		return copied;
	} catch {
		return false;
	}
}
// src/ui/Login.tsx
/** Way A: the address `gp claude login` printed, and the code the person copies back from it. */
function Login({ progress, url }) {
	const [code, setCode] = React.useState("");
	const [copied, setCopied] = React.useState(false);
	const send = () => {
		if (progress.submitCode(code)) setCode("");
	};
	return /* @__PURE__ */ React.createElement("div", {
		className: "gp-login",
		role: "group",
		"aria-label": "Sign in to Claude",
		"data-gp": "login"
	}, /* @__PURE__ */ React.createElement("p", { className: "gp-question" }, "Sign in to Claude at this address, then paste the code it gives you."), /* @__PURE__ */ React.createElement("p", { className: "gp-address" }, /* @__PURE__ */ React.createElement("a", {
		href: url,
		target: "_blank",
		rel: "noopener noreferrer"
	}, url)), /* @__PURE__ */ React.createElement("div", { className: "gp-row" }, /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "gp-button",
		onClick: () => {
			copyText(url).then((done) => setCopied(done));
		}
	}, copied ? "Copied" : "Copy address")), /* @__PURE__ */ React.createElement("div", { className: "gp-row" }, /* @__PURE__ */ React.createElement("input", {
		className: "gp-input",
		type: "text",
		autoComplete: "off",
		spellCheck: false,
		"aria-label": "Code from Claude",
		value: code,
		onChange: (event) => setCode(event.target.value),
		onKeyDown: (event) => {
			if (event.key === "Enter") {
				event.preventDefault();
				send();
			}
		}
	}), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "gp-button",
		disabled: code.trim() === "",
		onClick: send
	}, "Continue"), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "gp-button",
		onClick: () => progress.cancelCode()
	}, "Cancel")));
}
/** The relay does not accept the agent: its public key, for the person to give to the relay's admin. */
function Refused({ pubkey }) {
	const [copied, setCopied] = React.useState(false);
	return /* @__PURE__ */ React.createElement("div", {
		className: "gp-refused",
		role: "group",
		"aria-label": "The relay does not accept the agent",
		"data-gp": "refused"
	}, /* @__PURE__ */ React.createElement("p", { className: "gp-question" }, "Give this public key to your relay's admin:"), /* @__PURE__ */ React.createElement("p", { className: "gp-address" }, /* @__PURE__ */ React.createElement("code", { "data-gp": "agent-key" }, pubkey)), /* @__PURE__ */ React.createElement("div", { className: "gp-row" }, /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "gp-button",
		onClick: () => {
			copyText(pubkey).then((done) => setCopied(done));
		}
	}, copied ? "Copied" : "Copy public key")));
}
// src/ui/FoldersField.tsx
var FOLDERS_HELP = "Nothing is shared unless you choose it. The agent can read and change everything inside a folder you share, folders inside it too.";
function FoldersField({ fh, value, onChange, disabled = false }) {
	const [where, setWhere] = React.useState(void 0);
	const [pending, setPending] = React.useState(void 0);
	const [problem, setProblem] = React.useState("");
	const [busy, setBusy] = React.useState(false);
	React.useEffect(() => {
		let live = true;
		Promise.all([
			fh.os(),
			fh.home(),
			fh.known()
		]).then(async ([os, home, known]) => {
			const resolved = {};
			for (const [k, v] of Object.entries(known)) {
				const r = v ? await fh.resolve(v) : void 0;
				if (r) resolved[k] = r;
			}
			if (live) setWhere({
				os,
				home,
				known: resolved
			});
		});
		return () => {
			live = false;
		};
	}, [fh]);
	const has = (path) => value.some((c) => c.path === path);
	const without = (path) => value.filter((c) => c.path !== path);
	/** Checks one path the person chose, and adds it, asks for the yes, or says why not. */
	const offer = async (raw) => {
		setProblem("");
		setPending(void 0);
		if (!where) return;
		const resolved = await fh.resolve(raw);
		if (resolved === void 0) {
			setProblem(`${raw} is not a folder on this computer.`);
			return;
		}
		const r = checkFolder(where.os, where.home, resolved, false);
		if (r.state === "refused") setProblem(`${r.path} can't be shared: ${r.why}.`);
		else if (r.state === "needs-yes") setPending({
			path: r.path,
			why: r.why
		});
		else if (!has(r.folder.host)) onChange([...value, { path: r.folder.host }]);
	};
	const pick = async () => {
		setBusy(true);
		try {
			const chosen = await fh.pick();
			if (chosen !== void 0) await offer(chosen);
		} finally {
			setBusy(false);
		}
	};
	const mirrorOf = (path) => {
		if (!where) return "";
		const r = checkFolder(where.os, where.home, path, true);
		return r.state === "ok" ? r.folder.mirror : "";
	};
	return /* @__PURE__ */ React.createElement("fieldset", {
		className: "gp-create-group",
		disabled: disabled || busy,
		"data-gp": "folders"
	}, /* @__PURE__ */ React.createElement("legend", null, "Folders the agent can use"), /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, FOLDERS_HELP), where === void 0 ? /* @__PURE__ */ React.createElement("p", {
		className: "gp-hint",
		role: "status"
	}, "Looking at this computer's folders…") : /* @__PURE__ */ React.createElement(React.Fragment, null, [
		"Desktop",
		"Documents",
		"Downloads"
	].map((k) => {
		const path = where.known[k];
		if (path === void 0) return null;
		return /* @__PURE__ */ React.createElement("label", {
			className: "gp-choice",
			key: k
		}, /* @__PURE__ */ React.createElement("input", {
			type: "checkbox",
			"data-gp": `folder-${k}`,
			checked: has(path),
			onChange: (event) => event.target.checked ? void offer(path) : onChange(without(path))
		}), /* @__PURE__ */ React.createElement("span", null, k));
	}), /* @__PURE__ */ React.createElement("ul", {
		className: "gp-folders",
		"aria-label": "Shared folders"
	}, value.filter((c) => !Object.values(where.known).includes(c.path)).map((c) => /* @__PURE__ */ React.createElement("li", {
		key: c.path,
		"data-gp": "folder"
	}, /* @__PURE__ */ React.createElement("span", null, c.path), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "gp-button",
		"data-gp": "folder-remove",
		onClick: () => onChange(without(c.path))
	}, "Remove")))), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "gp-button",
		"data-gp": "folder-add",
		onClick: () => void pick()
	}, "Add folder…"), value.length > 0 && /* @__PURE__ */ React.createElement("p", {
		className: "gp-hint gp-detail",
		"data-gp": "folder-mirrors"
	}, value.map((c) => `${c.path} → ${mirrorOf(c.path)}`).join("; ")), pending && /* @__PURE__ */ React.createElement("div", {
		role: "alert",
		"data-gp": "folder-warning"
	}, /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, "Share ", pending.path, "? Careful: ", pending.why, "."), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "gp-button",
		"data-gp": "folder-yes",
		onClick: () => {
			if (!has(pending.path)) onChange([...value, {
				path: pending.path,
				yes: true
			}]);
			setPending(void 0);
		}
	}, "Share anyway"), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "gp-button",
		"data-gp": "folder-no",
		onClick: () => setPending(void 0)
	}, "Don't share")), problem !== "" && /* @__PURE__ */ React.createElement("p", {
		className: "gp-hint",
		role: "alert",
		"data-gp": "folder-problem"
	}, problem)));
}
// src/ui/wordmark.ts
var WORDMARK_SVG = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"-15.00 -85.00 627.20 100.00\" width=\"627\" height=\"100\" role=\"img\" aria-label=\"MEGATECH\"><title>MEGATECH</title><g><path d=\"M6.5 -70H19.1L39.9 -24.8H40.1L61 -70H73.6V0H60.5V-42.6H60.3L44.2 -9.8H35.8L19.8 -42.6H19.6V0H6.5Z\" fill=\"#ffffff\"/><path d=\"M96.6 -70H147.2V-58.5H110.2V-40.8H144.3V-29.5H110.2V-11.5H147.2V0H96.6Z\" fill=\"#ffffff\"/><path d=\"M166.2 -11.5V-58.5L177.7 -70H212.5L223.8 -58.7V-48H210.2V-53.7L205.5 -58.4H184.9L179.8 -53.3V-16.7L184.9 -11.6H205.7L210.6 -16.5V-27.4H195.6V-39H223.8V-11.5L212.3 0H177.7Z\" fill=\"#ffffff\"/><path d=\"M264.4 -70H276.8L302.4 0H288.6L282.9 -15.5H258.3L252.6 0H238.8ZM279.9 -26.7 270.6 -53.3H270.4L261.4 -26.7Z\" fill=\"#ffffff\"/><path d=\"M335.3 -58.5H314.4V-70H369.8V-58.5H348.9V0H335.3Z\" fill=\"#ffffff\"/><path d=\"M387.8 -70H438.4V-58.5H401.4V-40.8H435.5V-29.5H401.4V-11.5H438.4V0H387.8Z\" fill=\"#ffffff\"/><path d=\"M457.4 -11.5V-58.5L468.9 -70H503.1L514.4 -58.7V-48H500.8V-53.7L496.1 -58.4H476.1L471 -53.3V-16.7L476.1 -11.6H496.1L500.8 -16.3V-22H514.4V-11.3L503.1 0H468.9Z\" fill=\"#ffffff\"/><path d=\"M533.9 -70H547.5V-40.7H577.1V-70H590.7V0H577.1V-29.1H547.5V0H533.9Z\" fill=\"#00d4ff\"/></g></svg>";
// src/ui/CreateForm.tsx
/** The card's head: the product's wordmark, as the design's file draws it, and the product's name. */
function Brand() {
	return /* @__PURE__ */ React.createElement("div", {
		className: "gp-brand",
		"data-gp": "brand"
	}, /* @__PURE__ */ React.createElement("span", {
		className: "gp-wordmark",
		dangerouslySetInnerHTML: { __html: WORDMARK_SVG }
	}), /* @__PURE__ */ React.createElement("span", { className: "gp-brand-line" }, "GHOST PROTOCOL"));
}
/** A token is one word: it is whatever `claude setup-token` printed, with no space in it. */
var tokenFit = (token) => token.trim() !== "" && !/\s/.test(token.trim());
var WAYS = {
	token: { label: "Paste a setup token (no claude.ai connectors)" },
	login: { label: "Sign in with an address (recommended)" }
};
/** The two ways to sign in to Claude, the leading one first. */
var waysFor = (leads) => leads === "token" ? ["token", "login"] : ["login", "token"];
var ORDER = waysFor(CLAUDE_LEADS);
function createParts(progress, secrets, ContentForm, folders) {
	function Configuration({ config, onChange, disabled, harnessControl, onReadyChange }) {
		const token = React.useSyncExternalStore(secrets.subscribe, secrets.token);
		const claude = React.useSyncExternalStore(progress.subscribe, progress.view).steps.find((step) => step.id === "claude");
		const signedIn = claude?.state === "done";
		const content = config.machine === "content";
		const product = productOf(config);
		const ready = !content && config.selfUpdate !== null && (config.claudeWay === "login" || signedIn || tokenFit(token));
		React.useEffect(() => {
			if (!content) onReadyChange?.(ready);
		}, [
			ready,
			content,
			onReadyChange
		]);
		React.useEffect(() => {
			progress.reset();
			return () => secrets.clear();
		}, []);
		return /* @__PURE__ */ React.createElement("div", {
			className: "gp-create",
			"data-gp": "configuration"
		}, harnessControl, /* @__PURE__ */ React.createElement("div", {
			className: "gp-brand-card",
			"data-gp": "brand-card"
		}, /* @__PURE__ */ React.createElement(Brand, null), /* @__PURE__ */ React.createElement("fieldset", {
			className: "gp-create-group",
			disabled
		}, /* @__PURE__ */ React.createElement("legend", null, "Agent type"), /* @__PURE__ */ React.createElement("label", { className: "gp-choice" }, /* @__PURE__ */ React.createElement("input", {
			type: "radio",
			name: "gp-machine",
			value: "personal",
			checked: !content,
			onChange: () => onChange({
				place: config.place,
				selfUpdate: config.selfUpdate,
				claudeWay: config.claudeWay,
				...config.folders ? { folders: config.folders } : {}
			})
		}), /* @__PURE__ */ React.createElement("span", null, "Personal agent, this computer")), /* @__PURE__ */ React.createElement("p", { className: "gp-hint gp-detail" }, "Runs in Docker, on your own computer."), /* @__PURE__ */ React.createElement("label", { className: "gp-choice" }, /* @__PURE__ */ React.createElement("input", {
			type: "radio",
			name: "gp-machine",
			value: "personal-hosted",
			checked: content && product === "personal",
			onChange: () => onChange(withProduct(config, "personal"))
		}), /* @__PURE__ */ React.createElement("span", null, "Personal agent, hosted")), /* @__PURE__ */ React.createElement("p", { className: "gp-hint gp-detail" }, "Runs on a megatech machine, not on your computer. Buy it, or use a claim code someone bought for you."), /* @__PURE__ */ React.createElement("label", { className: "gp-choice" }, /* @__PURE__ */ React.createElement("input", {
			type: "radio",
			name: "gp-machine",
			value: "ripper",
			checked: content && product === "ripper",
			onChange: () => onChange(withProduct(config, "ripper"))
		}), /* @__PURE__ */ React.createElement("span", null, "Ripper, hosted")), /* @__PURE__ */ React.createElement("p", { className: "gp-hint gp-detail" }, "Runs on a megatech machine, not on your computer.")), content ? ContentForm ? /* @__PURE__ */ React.createElement(ContentForm, {
			config,
			onChange,
			disabled,
			...onReadyChange ? { onReadyChange } : {}
		}) : /* @__PURE__ */ React.createElement("p", {
			className: "gp-hint",
			role: "status",
			"data-gp": "content-machine"
		}, "This Buzz cannot make ", product === "ripper" ? "Ripper" : product === "personal" ? "a hosted personal agent" : "a content machine", ".") : /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("fieldset", { className: "gp-create-group" }, /* @__PURE__ */ React.createElement("legend", null, "Your Claude account"), /* @__PURE__ */ React.createElement("p", {
			className: "gp-hint",
			role: "status",
			"data-gp": "claude-status"
		}, signedIn ? "Signed in to Claude." : claude?.state === "running" ? "Signing in to Claude…" : "Not signed in yet. You connect Claude as the agent is made."), ORDER.map((way) => /* @__PURE__ */ React.createElement("label", {
			className: "gp-choice",
			key: way
		}, /* @__PURE__ */ React.createElement("input", {
			type: "radio",
			name: "gp-claude",
			value: way,
			checked: config.claudeWay === way,
			disabled,
			onChange: () => onChange({
				...config,
				claudeWay: way
			})
		}), /* @__PURE__ */ React.createElement("span", null, WAYS[way].label))), config.claudeWay === "token" ? /* @__PURE__ */ React.createElement("div", { className: "gp-create-fields" }, /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, "Run ", /* @__PURE__ */ React.createElement("code", null, "claude setup-token"), " in a terminal and paste the token here. It goes to the agent and nowhere else: this plugin does not store it. With a setup token, your claude.ai connectors do not load in the agent: sign in at an address for them."), /* @__PURE__ */ React.createElement("input", {
			className: "gp-input",
			type: "password",
			autoComplete: "off",
			spellCheck: false,
			"aria-label": "Claude setup token",
			value: token,
			disabled,
			onChange: (event) => secrets.setToken(event.target.value)
		})) : /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, "Once the agent is made, open it and sign in at an address from its GHOST Protocol tab. This way your claude.ai connectors load in the agent.")), folders ? /* @__PURE__ */ React.createElement(FoldersField, {
			fh: folders,
			value: config.folders ?? [],
			onChange: (next) => onChange({
				...config,
				folders: next
			}),
			disabled
		}) : null, /* @__PURE__ */ React.createElement("fieldset", {
			className: "gp-create-group",
			disabled,
			"aria-labelledby": "gp-self-update-question"
		}, /* @__PURE__ */ React.createElement("p", {
			id: "gp-self-update-question",
			className: "gp-question"
		}, WORDS.selfUpdateQuestion), /* @__PURE__ */ React.createElement("label", { className: "gp-choice" }, /* @__PURE__ */ React.createElement("input", {
			type: "radio",
			name: "gp-self-update",
			value: "yes",
			checked: config.selfUpdate === true,
			onChange: () => onChange({
				...config,
				selfUpdate: true
			})
		}), /* @__PURE__ */ React.createElement("span", null, "Yes")), /* @__PURE__ */ React.createElement("label", { className: "gp-choice" }, /* @__PURE__ */ React.createElement("input", {
			type: "radio",
			name: "gp-self-update",
			value: "no",
			checked: config.selfUpdate === false,
			onChange: () => onChange({
				...config,
				selfUpdate: false
			})
		}), /* @__PURE__ */ React.createElement("span", null, "No"))))));
	}
	function Steps({ steps }) {
		return /* @__PURE__ */ React.createElement("ol", {
			className: "gp-steps",
			"aria-label": "What Create does"
		}, steps.map((step) => /* @__PURE__ */ React.createElement("li", {
			key: step.id,
			className: "gp-step",
			"data-state": step.state,
			"data-step": step.id
		}, /* @__PURE__ */ React.createElement("span", {
			className: "gp-mark",
			"aria-hidden": "true"
		}, MARKS[step.state]), /* @__PURE__ */ React.createElement("span", { className: "gp-step-label" }, step.label), /* @__PURE__ */ React.createElement("span", { className: "gp-step-state" }, step.state === "skipped" ? "skipped" : step.state === "failed" ? "stopped" : ""), step.note !== "" && step.state !== "failed" && /* @__PURE__ */ React.createElement("span", { className: "gp-step-note" }, step.note))));
	}
	function Progression({ config }) {
		const view = React.useSyncExternalStore(progress.subscribe, progress.view);
		if (config.machine === "content") return null;
		if (!view.active) return /* @__PURE__ */ React.createElement("p", { className: "gp-hint gp-create" }, "Press Create and the steps show here.");
		return /* @__PURE__ */ React.createElement("div", {
			className: "gp-create",
			"data-gp": "progress"
		}, /* @__PURE__ */ React.createElement(Steps, { steps: view.steps }), view.refused && /* @__PURE__ */ React.createElement(Refused, { pubkey: view.refused.pubkey }));
	}
	return {
		CreateConfiguration: Configuration,
		Create: Progression
	};
}
var MARKS = {
	waiting: "·",
	running: "…",
	done: "✓",
	skipped: "–",
	failed: "✕"
};
// src/ui/CopyBlock.tsx
/** One command, key or address to put on the clipboard, shown as text with a button that copies it. */
function CopyBlock({ text, label }) {
	const [result, setResult] = React.useState();
	return /* @__PURE__ */ React.createElement("div", { className: "gp-copy" }, /* @__PURE__ */ React.createElement("code", { className: "gp-code" }, text), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "gp-button",
		"aria-label": label === void 0 ? void 0 : `${WORDS$1.copy} ${label}`,
		onClick: () => void copyText(text).then((copied) => setResult(copied ? "copied" : "failed"))
	}, result === "copied" ? WORDS$1.copied : WORDS$1.copy), result === "failed" && /* @__PURE__ */ React.createElement("span", { role: "alert" }, WORDS$1.copyFailed));
}
// src/ui/ClaudeGuide.tsx
var Link = ({ href, children }) => /* @__PURE__ */ React.createElement("a", {
	href,
	target: "_blank",
	rel: "noopener noreferrer"
}, children);
function Refusal({ failure, way }) {
	if (failure?.way !== way) return null;
	return /* @__PURE__ */ React.createElement("div", {
		className: "gp-refusal",
		role: "alert",
		"data-gp": "claude-problem",
		"data-code": failure.said?.code
	}, /* @__PURE__ */ React.createElement("p", { className: "gp-problem" }, failure.message), failure.said && /* @__PURE__ */ React.createElement("p", {
		className: "gp-note",
		"data-gp": "claude-said"
	}, GUIDE.said(failure.said.code, failure.said.message)));
}
function ClaudeGuide({ busy, token, onToken, canSend, onSend, onStartLogin, login, failure }) {
	return /* @__PURE__ */ React.createElement("div", {
		className: "gp-guide",
		"data-gp": "guide"
	}, /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, GUIDE.intro), /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, GUIDE.subscription, " ", /* @__PURE__ */ React.createElement(Link, { href: LINKS.plans }, GUIDE.plans)), /* @__PURE__ */ React.createElement("section", {
		className: "gp-way",
		"aria-labelledby": "gp-way-login",
		"data-gp": "guide-login"
	}, /* @__PURE__ */ React.createElement("h4", { id: "gp-way-login" }, GUIDE.login.title), /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, GUIDE.login.why), /* @__PURE__ */ React.createElement("ol", null, /* @__PURE__ */ React.createElement("li", null, /* @__PURE__ */ React.createElement("p", null, GUIDE.login.press), /* @__PURE__ */ React.createElement("div", { className: "gp-row" }, /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "gp-button",
		disabled: busy,
		onClick: onStartLogin
	}, GUIDE.login.start))), /* @__PURE__ */ React.createElement("li", null, /* @__PURE__ */ React.createElement("p", null, GUIDE.login.open)), /* @__PURE__ */ React.createElement("li", null, /* @__PURE__ */ React.createElement("p", null, GUIDE.login.code))), login, /* @__PURE__ */ React.createElement(Refusal, {
		failure,
		way: "login"
	}), /* @__PURE__ */ React.createElement("p", {
		className: "gp-hint",
		"data-gp": "guide-login-expect"
	}, GUIDE.login.works, " ", GUIDE.login.fails)), /* @__PURE__ */ React.createElement("section", {
		className: "gp-way",
		"aria-labelledby": "gp-way-token",
		"data-gp": "guide-token"
	}, /* @__PURE__ */ React.createElement("h4", { id: "gp-way-token" }, GUIDE.token.title), /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, GUIDE.token.why), /* @__PURE__ */ React.createElement("ol", null, /* @__PURE__ */ React.createElement("li", null, /* @__PURE__ */ React.createElement("p", null, GUIDE.token.terminal), /* @__PURE__ */ React.createElement("p", null, GUIDE.token.check), /* @__PURE__ */ React.createElement(CopyBlock, { text: COMMANDS.check }), /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, GUIDE.token.checkOk), /* @__PURE__ */ React.createElement("p", null, GUIDE.token.install), /* @__PURE__ */ React.createElement("p", { className: "gp-os" }, GUIDE.token.unix), /* @__PURE__ */ React.createElement(CopyBlock, {
		text: COMMANDS.installUnix,
		label: GUIDE.token.unix
	}), /* @__PURE__ */ React.createElement("p", { className: "gp-os" }, GUIDE.token.windows), /* @__PURE__ */ React.createElement(CopyBlock, {
		text: COMMANDS.installWindows,
		label: GUIDE.token.windows
	}), /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, GUIDE.token.installDone, " ", /* @__PURE__ */ React.createElement(Link, { href: LINKS.install }, GUIDE.token.installHelp))), /* @__PURE__ */ React.createElement("li", null, /* @__PURE__ */ React.createElement("p", null, GUIDE.token.make), /* @__PURE__ */ React.createElement(CopyBlock, { text: COMMANDS.token }), /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, GUIDE.token.makeHow)), /* @__PURE__ */ React.createElement("li", null, /* @__PURE__ */ React.createElement("p", null, GUIDE.token.paste), /* @__PURE__ */ React.createElement("input", {
		className: "gp-input",
		type: "password",
		autoComplete: "off",
		spellCheck: false,
		"aria-label": GUIDE.token.field,
		value: token,
		disabled: busy,
		onChange: (event) => onToken(event.target.value)
	}), /* @__PURE__ */ React.createElement("div", { className: "gp-row" }, /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "gp-button",
		disabled: busy || !canSend,
		onClick: onSend
	}, GUIDE.token.send)))), /* @__PURE__ */ React.createElement(Refusal, {
		failure,
		way: "token"
	}), /* @__PURE__ */ React.createElement("p", {
		className: "gp-hint",
		"data-gp": "guide-token-expect"
	}, GUIDE.token.works, " ", GUIDE.token.fails)));
}
// src/ui/ClaudePanel.tsx
function createClaudePanel(host) {
	return function ClaudePanel({ slug, onSignedIn }) {
		const start = React.useMemo(() => startOn(host), []);
		const secrets = React.useMemo(createSecrets, []);
		const progress = React.useMemo(createProgress, []);
		const token = React.useSyncExternalStore(secrets.subscribe, secrets.token);
		const view = React.useSyncExternalStore(progress.subscribe, progress.view);
		const [state, setState] = React.useState({ kind: "checking" });
		const [round, setRound] = React.useState(0);
		const [busy, setBusy] = React.useState(false);
		const [failure, setFailure] = React.useState();
		const [accepted, setAccepted] = React.useState(false);
		const work = React.useRef(void 0);
		const signingIn = React.useRef(false);
		React.useEffect(() => {
			if (!start) return;
			const abort = new AbortController();
			let timer;
			setState({ kind: "checking" });
			const look = async () => {
				if (!signingIn.current) {
					const answer = await isSignedIn({ start }, slug, abort.signal);
					if (abort.signal.aborted) return;
					setState(answer.ok ? {
						kind: "answer",
						active: answer.active
					} : {
						kind: "problem",
						message: answer.message
					});
					if (answer.ok && answer.active) setFailure(void 0);
					if (answer.ok && !answer.active) setAccepted(false);
				}
				timer = setTimeout(() => void look(), POLL_MS$1);
			};
			look();
			return () => {
				abort.abort();
				clearTimeout(timer);
			};
		}, [
			slug,
			round,
			start
		]);
		React.useEffect(() => () => {
			work.current?.abort();
			secrets.clear();
		}, [secrets]);
		if (!start) return /* @__PURE__ */ React.createElement("section", {
			className: "gp-create",
			"aria-labelledby": "gp-claude-title",
			"data-gp": "claude"
		}, /* @__PURE__ */ React.createElement("h3", { id: "gp-claude-title" }, "Claude"), /* @__PURE__ */ React.createElement("p", {
			className: "gp-hint",
			role: "alert"
		}, "This Buzz cannot start programs. Use the Buzz desktop app."));
		const run = (way, job) => {
			const abort = new AbortController();
			work.current = abort;
			signingIn.current = true;
			setBusy(true);
			setFailure(void 0);
			setAccepted(false);
			job(abort.signal).then((result) => {
				work.current = void 0;
				signingIn.current = false;
				setBusy(false);
				secrets.clear();
				if (result.ok) {
					setAccepted(true);
					setRound((n) => n + 1);
					onSignedIn?.();
				} else if (!result.stopped) setFailure({
					way,
					message: result.message,
					...result.said === void 0 ? {} : { said: result.said }
				});
			});
		};
		const active = state.kind === "answer" && state.active;
		const notActive = state.kind === "answer" && !state.active;
		const headline = state.kind === "checking" ? CLAUDE_STATUS.checking : state.kind === "problem" ? state.message : active ? CLAUDE_STATUS.active : CLAUDE_STATUS.notActive;
		return /* @__PURE__ */ React.createElement("section", {
			className: "gp-create",
			"aria-labelledby": "gp-claude-title",
			"data-gp": "claude"
		}, /* @__PURE__ */ React.createElement("h3", { id: "gp-claude-title" }, "Claude"), /* @__PURE__ */ React.createElement("p", {
			className: "gp-question",
			role: state.kind === "problem" ? "alert" : "status",
			"data-gp": "claude-state"
		}, headline), accepted && active && /* @__PURE__ */ React.createElement("p", {
			className: "gp-hint",
			role: "status",
			"data-gp": "claude-accepted"
		}, CLAUDE_STATUS.accepted), (state.kind === "problem" || notActive) && !busy && /* @__PURE__ */ React.createElement("div", { className: "gp-row" }, /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "gp-button",
			onClick: () => setRound((n) => n + 1)
		}, "Check again")), notActive && /* @__PURE__ */ React.createElement(ClaudeGuide, {
			busy,
			token,
			onToken: secrets.setToken,
			canSend: tokenFit(token),
			onSend: () => {
				const sent = token;
				secrets.clear();
				run("token", (signal) => signInWithToken({ start }, slug, sent, signal));
			},
			onStartLogin: () => run("login", (signal) => signInByAddress({ start }, slug, progress.askCode, signal)),
			login: view.login && /* @__PURE__ */ React.createElement(Login, {
				key: view.login.url,
				progress,
				url: view.login.url
			}),
			failure
		}));
	};
}
// src/actions.ts
/** An update or a roll back waits for the agent to finish its task, and `docker exec` returns at once; this is for a slow Docker. */
var GP_MS = 3e4;
/** `docker stop` gives the container ten seconds before it kills it, and `restart` does that and starts it again. */
var DOCKER_MS = 6e4;
var LINE_MAX = 200;
/** The first non-empty line of what Docker said, cut to a length that fits a line. */
function firstLine(text) {
	const line = text.split(/\r?\n/).find((one) => one.trim() !== "")?.trim() ?? "";
	return line.length > LINE_MAX ? `${line.slice(0, LINE_MAX)}…` : line;
}
var withDetail = (text, detail) => detail === "" ? text : `${text} ${detail}`;
/** The outcome of a call that did not end at all: no Docker, or a Buzz that cannot start a process. */
function notRun(ran) {
	if (ran.kind === "unsupported") return {
		tone: "problem",
		text: WORDS$1.unsupported
	};
	if (ran.kind === "unavailable") return {
		tone: "problem",
		text: WORDS$1.dockerUnavailable
	};
}
/**
* `gp update request`, or `gp update rollback`. Resolves with `undefined` when the caller left first.
* The answers are GHOST Protocol's: `GP_UPDATE=requested` or `rollback-requested` on exit 0, and on a
* failure a `GP_ERROR` that is `no-updater`, `no-update-available`, `update-in-progress` or `no-previous-version`, or another code.
*/
async function askToUpdate(run, slug, which) {
	const ran = await run(which === "update" ? updateCall(slug) : rollbackCall(slug), GP_MS);
	if (ran === void 0) return void 0;
	const failed = notRun(ran);
	if (failed) return failed;
	if (ran.kind !== "exit") return void 0;
	const lines = gpLines(ran.stdout);
	if (ran.code === 0) {
		const answer = lines.get("UPDATE");
		if (which === "update" && answer === "requested") return {
			tone: "ok",
			text: WORDS$1.updateRequested
		};
		if (which === "rollback" && answer === "rollback-requested") return {
			tone: "ok",
			text: WORDS$1.rollbackRequested
		};
		return {
			tone: "problem",
			text: WORDS$1.gpNotUnderstood
		};
	}
	const code = lines.get("ERROR");
	if (code === void 0) return {
		tone: "problem",
		text: withDetail(WORDS$1.dockerFailed, firstLine(ran.stderr))
	};
	if (code === "no-updater") return {
		tone: "info",
		text: which === "update" ? WORDS$1.noUpdaterTitle : WORDS$1.noUpdaterRollback,
		noUpdater: true
	};
	if (code === "no-update-available") return {
		tone: "info",
		text: WORDS$1.noUpdateAvailable
	};
	if (code === "update-in-progress") return {
		tone: "info",
		text: WORDS$1.updateInProgress
	};
	if (code === "no-previous-version") return {
		tone: "info",
		text: WORDS$1.noPreviousVersion
	};
	const message = lines.get("ERROR_MESSAGE");
	return {
		tone: "problem",
		text: message === void 0 || message === "" ? WORDS$1.gpRefused(code) : `${message} (${code})`
	};
}
/** `docker restart gp-<slug>` or `docker stop gp-<slug>`. Resolves with `undefined` when the caller left first. */
async function askDocker(run, slug, which) {
	const container = containerOf(slug);
	const ran = await run(which === "restart" ? restartCall(slug) : stopCall(slug), DOCKER_MS);
	if (ran === void 0) return void 0;
	const failed = notRun(ran);
	if (failed) return failed;
	if (ran.kind !== "exit") return void 0;
	if (ran.code === 0) return {
		tone: "ok",
		text: which === "restart" ? WORDS$1.restarted(container) : WORDS$1.stoppedNow(container)
	};
	return {
		tone: "problem",
		text: withDetail(which === "restart" ? WORDS$1.restartFailed(container) : WORDS$1.stopFailed(container), firstLine(ran.stderr))
	};
}
var DIGEST_PLACEHOLDER = "<digest of that version>";
var NAME = /^[a-z0-9][a-z0-9._/:-]*$/;
var TAG = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;
var DIGEST = /@sha256:[0-9a-f]{64}$/;
/**
* The image's name without its tag or its digest (`registry.example.com:5000/team/ghost-protocol` from
* `…/ghost-protocol:1.2.3@sha256:<64 hex>`), when it is safe.
*/
function imageNameOf(image) {
	if (image === void 0) return void 0;
	const pinned = image.replace(DIGEST, "");
	const colon = pinned.lastIndexOf(":");
	const name = colon > pinned.lastIndexOf("/") ? pinned.slice(0, colon) : pinned;
	return NAME.test(name) ? name : void 0;
}
var versionIfSafe = (version) => version !== null && version !== void 0 && TAG.test(version) ? version : void 0;
/** The three commands, in order: pull the new version, remove the container, start it again on the same data volume. */
var commands = (slug, reference) => {
	const container = containerOf(slug);
	return [
		`docker pull ${reference}`,
		`docker rm -f ${container}`,
		`docker run -d --name ${container} --restart unless-stopped -v ${container}-data:/data ${reference}`
	];
};
/**
* The steps for the update on offer (`version` and `image` of the status's `update`). `containerImage` is the image the container was made
* from, read only for the placeholder steps. Where it or the version is not known the placeholder steps show a placeholder for it.
*/
function updateByHand(slug, containerImage, offer) {
	if (offer.image.kind === "pinned") return {
		kind: "pinned",
		steps: commands(slug, offer.image.image)
	};
	if (offer.image.kind === "refused") return { kind: "refused" };
	return {
		kind: "placeholder",
		steps: commands(slug, `${imageNameOf(containerImage) ?? "<agent image>"}:${versionIfSafe(offer.version) ?? "<new version>"}@sha256:${DIGEST_PLACEHOLDER}`)
	};
}
/** Whether two offers are the same update: the same version, and the same image (or none, or a refused one). */
function sameOffer(a, b) {
	if (a.version !== b.version || a.image.kind !== b.image.kind) return false;
	return a.image.kind !== "pinned" || b.image.kind === "pinned" && a.image.image === b.image.image;
}
// src/ui/StatusScreen.tsx
/** The most of a text from GHOST Protocol that the screen shows: a long one is cut, so it cannot fill the page. */
var SHOWN_MAX = 300;
var clip = (text) => text.length > SHOWN_MAX ? `${text.slice(0, SHOWN_MAX)}…` : text;
/** A line of what the screen has to say, and whether it is a problem (it is then an alert). */
var lineOf = (view, container) => {
	if (view === void 0) return {
		text: WORDS$1.looking(container),
		problem: false
	};
	switch (view.kind) {
		case "status": return {
			text: STATE_WORDS[view.status.state],
			problem: view.status.state === "error"
		};
		case "other-interface": return {
			text: OTHER_INTERFACE,
			problem: true
		};
		case "unreadable": return {
			text: WORDS$1.unreadable,
			problem: true
		};
		case "swapping": return {
			text: WORDS$1.swapping,
			problem: false
		};
		case "stopped": return {
			text: WORDS$1.stopped(container, view.dockerState),
			problem: true
		};
		case "gone": return {
			text: WORDS$1.gone(container),
			problem: true
		};
		case "not-answering": return {
			text: WORDS$1.notAnswering(container),
			problem: true
		};
		case "docker-unavailable": return {
			text: WORDS$1.dockerUnavailable,
			problem: true
		};
		case "unsupported": return {
			text: WORDS$1.unsupported,
			problem: true
		};
	}
};
function Facts({ status }) {
	return /* @__PURE__ */ React.createElement("dl", { className: "gp-facts" }, /* @__PURE__ */ React.createElement("dt", null, WORDS$1.state), /* @__PURE__ */ React.createElement("dd", null, STATE_WORDS[status.state]), /* @__PURE__ */ React.createElement("dt", null, WORDS$1.version), /* @__PURE__ */ React.createElement("dd", { className: "gp-mono" }, clip(status.version)), /* @__PURE__ */ React.createElement("dt", null, WORDS$1.relay), /* @__PURE__ */ React.createElement("dd", null, relayWords(status)), /* @__PURE__ */ React.createElement("dt", null, WORDS$1.relayUrl), /* @__PURE__ */ React.createElement("dd", { className: "gp-mono" }, clip(status.relayUrl)), /* @__PURE__ */ React.createElement("dt", null, WORDS$1.claude), /* @__PURE__ */ React.createElement("dd", null, CLAUDE_WORDS[status.claude]), /* @__PURE__ */ React.createElement("dt", null, WORDS$1.update), /* @__PURE__ */ React.createElement("dd", null, status.update.available ? WORDS$1.updateAvailable(status.update.version === null ? null : clip(status.update.version)) : WORDS$1.noUpdate), /* @__PURE__ */ React.createElement("dt", null, WORDS$1.previousVersion), /* @__PURE__ */ React.createElement("dd", { className: status.previousVersion === null ? void 0 : "gp-mono" }, status.previousVersion === null ? WORDS$1.noPrevious : clip(status.previousVersion)));
}
/**
* The status of one agent, found by the `<slug>` of its container `gp-<slug>`: what `gp status --json` says, and the four buttons. It
* looks about every ten seconds for as long as it is on the page, and its calls end with it.
*/
function createStatusScreen(host) {
	return function StatusScreen({ slug, again = 0 }) {
		const container = containerOf(slug);
		const [view, setView] = React.useState();
		const [looks, setLooks] = React.useState(0);
		const memory = React.useRef(NOTHING_YET);
		React.useEffect(() => {
			const abort = new AbortController();
			const run = runnerFor(host, abort.signal);
			let timer;
			const look = async () => {
				const seen = await observe(run, slug, memory.current, Date.now());
				if (seen === void 0 || abort.signal.aborted) return;
				memory.current = seen.memory;
				setView(seen.view);
				timer = setTimeout(() => void look(), POLL_MS$1);
			};
			look();
			return () => {
				abort.abort();
				clearTimeout(timer);
			};
		}, [
			slug,
			looks,
			again
		]);
		const life = React.useRef(void 0);
		React.useEffect(() => {
			const abort = new AbortController();
			life.current = abort;
			return () => abort.abort();
		}, []);
		const [working, setWorking] = React.useState();
		const [outcome, setOutcome] = React.useState();
		const [byHand, setByHand] = React.useState();
		const press = async (job) => {
			const signal = life.current?.signal;
			if (signal === void 0 || signal.aborted || working !== void 0) return;
			const run = runnerFor(host, signal);
			setWorking(job);
			setOutcome(void 0);
			const done = job === "update" || job === "rollback" ? await askToUpdate(run, slug, job) : await askDocker(run, slug, job);
			if (done === void 0 || signal.aborted) return;
			const offer = done.noUpdater === true && job === "update" && status !== void 0 ? {
				version: status.update.version,
				image: status.update.image
			} : void 0;
			const image = offer?.image.kind === "none" ? await imageOf(run, slug) : void 0;
			if (signal.aborted) return;
			if (offer !== void 0) setByHand({
				steps: updateByHand(slug, image, offer),
				offer
			});
			memory.current = afterButton(memory.current, job, done.tone === "ok", status?.version);
			setWorking(void 0);
			setOutcome(offer !== void 0 ? void 0 : done);
			setLooks((n) => n + 1);
		};
		const { text, problem } = lineOf(view, container);
		const status = view?.kind === "status" ? view.status : void 0;
		const kind = view?.kind;
		const buttons = {
			update: kind === "status" && byHand === void 0,
			rollback: kind === "status",
			restart: kind === "status" || kind === "not-answering" || kind === "stopped",
			stop: kind === "status" || kind === "not-answering"
		};
		const busy = working !== void 0;
		const button = (job, label, disabled = false) => /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "gp-button",
			disabled: busy || disabled,
			onClick: () => void press(job)
		}, label);
		return /* @__PURE__ */ React.createElement("section", {
			className: "gp-panel gp-agent",
			"aria-labelledby": "gp-agent-title"
		}, /* @__PURE__ */ React.createElement("h2", { id: "gp-agent-title" }, container), /* @__PURE__ */ React.createElement("p", {
			className: "gp-status",
			role: problem ? "alert" : "status"
		}, text), view?.kind === "not-answering" && (view.code !== void 0 || view.message !== void 0) && /* @__PURE__ */ React.createElement("p", { className: "gp-note" }, clip([view.message, view.code === void 0 ? void 0 : `(${view.code})`].filter(Boolean).join(" "))), status && /* @__PURE__ */ React.createElement(Facts, { status }), status?.error && /* @__PURE__ */ React.createElement("dl", { className: "gp-facts gp-problem" }, /* @__PURE__ */ React.createElement("dt", null, WORDS$1.errorCode), /* @__PURE__ */ React.createElement("dd", { className: "gp-mono" }, clip(status.error.code)), /* @__PURE__ */ React.createElement("dt", null, WORDS$1.errorMessage), /* @__PURE__ */ React.createElement("dd", null, clip(status.error.message))), status?.relay === "refused-not-member" && /* @__PURE__ */ React.createElement("div", {
			className: "gp-refused",
			role: "alert"
		}, /* @__PURE__ */ React.createElement("p", null, "Your relay does not accept owner attestations. Ask its admin to turn them on, or to add this agent as a relay member."), /* @__PURE__ */ React.createElement("p", { className: "gp-label" }, WORDS$1.publicKey), /* @__PURE__ */ React.createElement(CopyBlock, { text: status.agentPubkey })), (buttons.update || buttons.rollback || buttons.restart || buttons.stop) && /* @__PURE__ */ React.createElement("div", { className: "gp-buttons" }, buttons.update && button("update", WORDS$1.buttons.update), buttons.rollback && button("rollback", WORDS$1.buttons.rollback, status?.previousVersion === null), buttons.restart && button("restart", WORDS$1.buttons.restart), buttons.stop && button("stop", WORDS$1.buttons.stop)), busy && /* @__PURE__ */ React.createElement("p", { role: "status" }, WORDS$1.working), outcome && /* @__PURE__ */ React.createElement("p", {
			className: outcome.tone === "problem" ? "gp-problem" : void 0,
			role: outcome.tone === "problem" ? "alert" : "status"
		}, outcome.text), byHand && /* @__PURE__ */ React.createElement("div", { className: "gp-steps" }, /* @__PURE__ */ React.createElement("p", null, byHand.steps.kind === "refused" ? WORDS$1.noUpdaterRefusedTitle : WORDS$1.noUpdaterTitle), byHand.steps.kind === "refused" ? /* @__PURE__ */ React.createElement("p", {
			className: "gp-problem",
			role: "alert"
		}, WORDS$1.noUpdaterRefused) : /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("p", { className: "gp-note" }, byHand.steps.kind === "pinned" ? WORDS$1.noUpdaterPinned : WORDS$1.noUpdaterDigest), /* @__PURE__ */ React.createElement("ol", null, byHand.steps.steps.map((step) => /* @__PURE__ */ React.createElement("li", { key: step }, /* @__PURE__ */ React.createElement(CopyBlock, { text: step })))), /* @__PURE__ */ React.createElement("p", { className: "gp-note" }, WORDS$1.noUpdaterNote(`${container}-data`))), status?.update.available === true && !sameOffer(byHand.offer, status.update) && /* @__PURE__ */ React.createElement("p", {
			className: "gp-note",
			role: "status"
		}, WORDS$1.noUpdaterChanged)));
	};
}
// src/gp/editfolders.ts
/**
* Whether the agent's tab offers Edit folders: only where Buzz resolves folders, and never for a key-in-Buzz agent (src/bridge/). Edit
* folders starts the container again with Create's words, and Buzz's keeper starts a key-in-Buzz agent's container with its own, so an edit
* there would leave the agent with a container its bridge does not expect.
*/
function offerEditFolders(input) {
	return input.folders && !input.bridged;
}
/** The pairs `gp folders --json` prints, as its `GP_FOLDERS=` line: the folders the agent has now. Undefined for anything else. */
function parseFolders(stdout) {
	const line = parseGp(stdout).values.get("FOLDERS");
	if (line === void 0) return void 0;
	try {
		const list = JSON.parse(line);
		if (!Array.isArray(list)) return void 0;
		return list.filter((f) => typeof f?.host === "string" && typeof f?.path === "string");
	} catch {
		return;
	}
}
/** What the agent has now: the folders' host paths, for the form, or undefined when the container did not say. */
async function currentFolders(start, slug, signal) {
	const ran = await run(start, commands$1.folders(slug), {
		timeoutMs: LIMITS.quick,
		signal
	});
	return ran.kind === "exit" && ran.code === 0 ? parseFolders(ran.stdout)?.map((f) => f.host) : void 0;
}
async function editFolders(start, fh, input) {
	const { slug, pubkey, chosen, signal } = input;
	const quick = {
		timeoutMs: LIMITS.quick,
		signal
	};
	const status = await run(start, commands$1.status(slug), quick);
	const read = status.kind === "exit" && status.code === 0 ? parseStatus(status.stdout) : void 0;
	if (read?.status?.agentPubkey !== pubkey) return {
		kind: "refused",
		why: read?.status ? `${containerOf(slug)} belongs to another agent: nothing was changed.` : `${containerOf(slug)} did not answer with this agent's key (is it running?): nothing was changed.`
	};
	const next = await checkChosen(fh, chosen);
	const newMounts = mountArgs(next.os, next.home, next.folders);
	const listed = await run(start, commands$1.folders(slug), quick);
	const old = listed.kind === "exit" && listed.code === 0 ? parseFolders(listed.stdout) : void 0;
	if (old === void 0) return {
		kind: "refused",
		why: "The agent did not say which folders it has now, so nothing was changed. Update GHOST Protocol first."
	};
	const oldFolders = [];
	for (const f of old) {
		const r = checkFolder(next.os, next.home, f.host, true);
		if (r.state === "ok" && r.folder.mirror === f.path) oldFolders.push(r.folder);
	}
	const oldMounts = mountArgs(next.os, next.home, oldFolders);
	const image = await run(start, imageCall(slug), quick);
	const ref = image.kind === "exit" && image.code === 0 ? image.stdout.trim() : "";
	if (ref === "" || ref.startsWith("-") || /\s/.test(ref)) return {
		kind: "refused",
		why: "Docker did not say which image the agent runs, so nothing was changed."
	};
	const gone = await run(start, commands$1.removeAgent(slug), {
		timeoutMs: LIMITS.start,
		signal
	});
	if (gone.kind !== "exit" || gone.code !== 0) return {
		kind: "failed",
		why: `Docker could not stop the agent's container${gone.kind === "exit" && lastLine$1(gone.stderr) ? `: ${lastLine$1(gone.stderr)}` : "."} Nothing else was changed.`
	};
	const made = await run(start, commands$1.start(slug, newMounts, ref), {
		timeoutMs: LIMITS.start,
		signal
	});
	if (made.kind === "exit" && made.code === 0) return {
		kind: "done",
		shared: next.folders.length,
		left: next.left
	};
	const why = made.kind === "exit" ? lastLine$1(made.stderr) : made.kind;
	await run(start, commands$1.removeAgent(slug), {
		timeoutMs: LIMITS.start,
		signal
	});
	const back = await run(start, commands$1.start(slug, oldMounts, ref), {
		timeoutMs: LIMITS.start,
		signal
	});
	if (back.kind === "exit" && back.code === 0) return {
		kind: "rolled-back",
		why: `Docker could not start the agent with those folders${why ? ` (${why})` : ""}. On a Mac, Docker Desktop may need the folder under Settings → Resources → File sharing. The agent runs again with the folders it had.`
	};
	return {
		kind: "failed",
		why: `Docker could not start the agent again${why ? ` (${why})` : ""}. Its data is safe in the volume ${volumeOf(slug)}: restart Docker Desktop and press Save again.`
	};
}
// src/ui/FoldersPanel.tsx
function createFoldersPanel(host, fh) {
	return function FoldersPanel({ slug, pubkey, onSaved }) {
		const [now, setNow] = React.useState(void 0);
		const [draft, setDraft] = React.useState([]);
		const [open, setOpen] = React.useState(false);
		const [saving, setSaving] = React.useState(false);
		const [result, setResult] = React.useState(void 0);
		const [round, setRound] = React.useState(0);
		React.useEffect(() => {
			const start = startOn(host);
			if (!start) return;
			const abort = new AbortController();
			currentFolders(start, slug, abort.signal).then((list) => {
				if (abort.signal.aborted) return;
				const chosen = list?.map((path) => ({
					path,
					yes: true
				}));
				setNow(chosen ?? "unknown");
				setDraft(chosen ?? []);
			});
			return () => abort.abort();
		}, [slug, round]);
		const save = async () => {
			const start = startOn(host);
			if (!start) return;
			setSaving(true);
			setResult(void 0);
			try {
				const r = await editFolders(start, fh, {
					slug,
					pubkey,
					chosen: draft,
					signal: new AbortController().signal
				});
				setResult(r);
				if (r.kind === "done") {
					setOpen(false);
					onSaved();
				}
			} finally {
				setSaving(false);
				setRound((n) => n + 1);
			}
		};
		const list = now === void 0 ? "…" : now === "unknown" ? "this version of the agent does not say" : now.length === 0 ? "none" : now.map((c) => c.path).join(", ");
		return /* @__PURE__ */ React.createElement("section", {
			className: "gp-create",
			"data-gp": "folders-panel"
		}, /* @__PURE__ */ React.createElement("p", {
			className: "gp-hint",
			"data-gp": "folders-now"
		}, "Folders the agent can use: ", list), !open ? /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "gp-button",
			"data-gp": "folders-edit",
			disabled: now === void 0 || now === "unknown",
			onClick: () => setOpen(true)
		}, "Edit folders") : /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement(FoldersField, {
			fh,
			value: draft,
			onChange: setDraft,
			disabled: saving
		}), /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, "Save makes the agent's container again with these folders. Its memory, sign-ins and settings stay: they are in its data volume. It restarts, so a turn under way ends."), /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "gp-button",
			"data-gp": "folders-save",
			disabled: saving,
			onClick: () => void save()
		}, saving ? "Saving…" : "Save"), /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "gp-button",
			"data-gp": "folders-cancel",
			disabled: saving,
			onClick: () => {
				setOpen(false);
				setDraft(now === void 0 || now === "unknown" ? [] : now);
			}
		}, "Cancel")), result && result.kind !== "done" && /* @__PURE__ */ React.createElement("p", {
			className: "gp-hint",
			role: "alert",
			"data-gp": `folders-${result.kind}`
		}, result.why), result?.kind === "done" && result.left.length > 0 && /* @__PURE__ */ React.createElement("p", {
			className: "gp-hint",
			role: "status",
			"data-gp": "folders-left"
		}, "Not shared: ", result.left.join("; ")));
	};
}
// src/bridge/remove.ts
var IDLE = { kind: "idle" };
/** Whether the tab offers Remove: a bridged agent's, whose container the tab found to be its own, that Buzz does not run now. */
function offerRemove(input) {
	return input.bridged && input.guard === "ok" && !input.running;
}
/** The next step of the dialog: Remove asks, Cancel goes back, and only a yes while it asks starts the removal. */
function nextStep(step, action) {
	if (action === "ask" && (step.kind === "idle" || step.kind === "failed" || step.kind === "kept")) return { kind: "confirming" };
	if (action === "cancel" && step.kind === "confirming") return IDLE;
	if (action === "confirm" && step.kind === "confirming") return { kind: "removing" };
	return step;
}
/** Runs the removal for a step that is `removing`, and only then; any other step comes back as it was, and nothing is asked of Docker. */
async function runRemove(step, remove, words) {
	if (step.kind !== "removing") return step;
	try {
		const outcome = await remove();
		if (outcome === "removed") return { kind: "removed" };
		return {
			kind: "kept",
			why: outcome === "another-agent" ? words.anotherAgent : outcome === "running" ? words.running : words.unknown
		};
	} catch (error) {
		return {
			kind: "failed",
			why: error instanceof Error && error.message ? error.message : words.failed
		};
	}
}
// src/ui/AgentTab.tsx
var W = BRIDGE_WORDS.remove;
/** The bridged agent's Remove: it asks first, and the removal asks the container whose it is again. Buzz's card is left alone. */
function RemovePanel({ slug, remove }) {
	const [step, setStep] = React.useState(IDLE);
	const go = (action) => {
		const next = nextStep(step, action);
		setStep(next);
		if (next.kind === "removing") runRemove(next, remove, W).then(setStep);
	};
	return /* @__PURE__ */ React.createElement("div", {
		className: "gp-create gp-hint",
		"data-gp": "bridged-remove"
	}, /* @__PURE__ */ React.createElement("p", null, W.lead), step.kind === "confirming" ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("p", {
		role: "alert",
		"data-gp": "bridged-remove-ask"
	}, W.ask(`gp-${slug}`)), /* @__PURE__ */ React.createElement("div", { className: "gp-buttons" }, /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "gp-button",
		"data-gp": "bridged-remove-confirm",
		onClick: () => go("confirm")
	}, W.confirm), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "gp-button",
		onClick: () => go("cancel")
	}, W.cancel))) : step.kind === "removing" ? /* @__PURE__ */ React.createElement("p", { role: "status" }, W.removing) : step.kind === "removed" ? /* @__PURE__ */ React.createElement("p", {
		role: "status",
		"data-gp": "bridged-removed"
	}, W.removed) : /* @__PURE__ */ React.createElement(React.Fragment, null, (step.kind === "kept" || step.kind === "failed") && /* @__PURE__ */ React.createElement("p", { role: "alert" }, step.why), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "gp-button",
		"data-gp": "bridged-remove-ask-button",
		onClick: () => go("ask")
	}, W.button)));
}
/** The agent's tab. `folders`: this computer's folders, for Edit folders (src/gp/folders.ts), which a key-in-Buzz agent is not offered (offerEditFolders). */
function createAgentTab(host, book, bridged, folders) {
	const ClaudePanel = createClaudePanel(host);
	const FoldersPanel = folders ? createFoldersPanel(host, folders) : void 0;
	const StatusScreen = createStatusScreen(host);
	return function GhostProtocolTab({ agent }) {
		const isBridged = bridged?.is(agent) === true;
		const written = book.get(agent.pubkey);
		const slug = written ?? (isBridged ? bridged?.slug(agent) : slugFromName(agent.name));
		const problem = isBridged ? bridged?.problem(agent.pubkey) : void 0;
		const limits = isBridged ? /* @__PURE__ */ React.createElement("div", {
			className: "gp-create gp-hint",
			"data-gp": "bridged-limits"
		}, /* @__PURE__ */ React.createElement("p", null, BRIDGE_WORDS.limits), /* @__PURE__ */ React.createElement("p", null, BRIDGE_WORDS.tools), /* @__PURE__ */ React.createElement("p", null, BRIDGE_WORDS.signIn), problem !== void 0 && /* @__PURE__ */ React.createElement("p", {
			role: "alert",
			"data-gp": "bridged-problem"
		}, BRIDGE_WORDS.said, ": ", problem)) : null;
		const [guard, setGuard] = React.useState("checking");
		const [signedIn, setSignedIn] = React.useState(0);
		React.useEffect(() => {
			if (slug === void 0) return;
			const abort = new AbortController();
			setGuard("checking");
			verifyContainer(host, slug, agent.pubkey, written !== void 0, abort.signal).then((answer) => {
				if (answer !== void 0 && !abort.signal.aborted) setGuard(answer);
			});
			return () => abort.abort();
		}, [
			slug,
			agent.pubkey,
			written !== void 0
		]);
		if (slug === void 0) return /* @__PURE__ */ React.createElement("p", {
			className: "gp-create gp-hint",
			"data-gp": "no-container"
		}, "This computer has no GHOST Protocol container for this agent.");
		if (guard !== "ok") return /* @__PURE__ */ React.createElement(React.Fragment, null, limits, /* @__PURE__ */ React.createElement("p", {
			className: "gp-create gp-hint",
			role: guard === "checking" ? "status" : "alert",
			"data-gp": guard === "checking" ? "checking" : `container-${guard}`
		}, guard === "checking" ? "Looking at this agent's container…" : guard === "other" ? `This container belongs to another agent: gp-${slug} on this computer is not this agent's, so nothing here acts on it.` : `Nothing here acts on gp-${slug}: this computer has no record of which container is this agent's, and Docker did not say whose it is.`));
		return /* @__PURE__ */ React.createElement("div", {
			className: "gp-root gp-in-tab",
			"data-gp": "agent-tab"
		}, limits, /* @__PURE__ */ React.createElement(StatusScreen, {
			key: slug,
			slug,
			again: signedIn
		}), /* @__PURE__ */ React.createElement(ClaudePanel, {
			key: `claude-${slug}`,
			slug,
			onSignedIn: () => setSignedIn((n) => n + 1)
		}), FoldersPanel && offerEditFolders({
			bridged: isBridged,
			folders: true
		}) ? /* @__PURE__ */ React.createElement(FoldersPanel, {
			key: `folders-${slug}`,
			slug,
			pubkey: agent.pubkey,
			onSaved: () => setSignedIn((n) => n + 1)
		}) : null, bridged !== void 0 && offerRemove({
			bridged: isBridged,
			guard,
			running: bridged.running(agent.pubkey)
		}) && /* @__PURE__ */ React.createElement(RemovePanel, {
			key: `remove-${slug}`,
			slug,
			remove: () => bridged.remove(agent.pubkey)
		}));
	};
}
// src/content/order.ts
var UUID$1 = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
/** The order id in what the person pasted: a bare id, or an address with `order=<id>`, or any text holding one id. */
function parseOrderId(text) {
	const trimmed = text.trim();
	if (trimmed === "") return void 0;
	try {
		const param = new URL(trimmed).searchParams.get("order");
		if (param !== null && new RegExp(`^${UUID$1.source}$`, "i").test(param)) return param.toLowerCase();
	} catch {}
	return UUID$1.exec(trimmed)?.[0].toLowerCase();
}
function stageOf(state) {
	if (state === "paid" || state === "claimed") return "paid";
	if (state === "created" || state === "checkout") return "waiting";
	return "closed";
}
var CLOSED_TEXT = {
	ended: "That order has ended. Buy again.",
	expired: "That checkout expired before it was paid. Buy again.",
	failed: "That payment could not be started. Buy again."
};
/** The order a purchase holds for `product`: the one pasted while the form was on that product, and none for the other. */
var orderFor = (purchase, product) => purchase !== void 0 && (purchase.product ?? "content") === product ? purchase.orderId : void 0;
/** The order the form works on: the one pasted on this computer, or, when that is gone, the one the agent's settings already name. */
var activeOrderId = (pastedOrderId, configOrderId) => pastedOrderId ?? configOrderId;
/** Whether the last answer says this order is paid (or claimed). */
var isPaid = (order, orderId) => order !== void 0 && orderId !== void 0 && order.id === orderId && stageOf(order.state) === "paid";
/** Whether Create can go: the settings name an order and the last answer for that same order says it is paid. */
var readyFor = (configOrderId, order) => isPaid(order, configOrderId);
/** How often the form asks after an order that is not paid yet. */
var POLL_MS = 4e3;
/**
* Asks after the order until it is paid or closed, or `signal` aborts. Resolves with the last order read. A failure that may pass (no
* answer, the service unavailable, a rate limit) is waited out; any other rejects.
*/
async function waitForPaid(deps, orderId) {
	const { session, api, sleep, signal, onOrder } = deps;
	while (!signal.aborted) {
		try {
			const order = await session((token) => getOrder(api, token, orderId));
			onOrder?.(order);
			if (stageOf(order.state) !== "waiting") return order;
		} catch (error) {
			if (!(error instanceof ContentError && (error.code === "network" || error.code === "unavailable" || error.code === "rate_limited"))) throw error;
		}
		await sleep(POLL_MS, signal);
	}
}
// src/ui/ContentForm.tsx
/** What the person reads about Claude, here and in the agent's tab. */
var CLAUDE_NOTE = "Once it runs, the agent sends you a direct message with a “Sign in to Claude” link for your Claude plan. Open it, sign in with your Claude account, and paste the code it shows back into that message thread. If you would rather pay by use, with your own Claude Console account, say “console” there and it sends that link instead: it costs by use, billed to you by Claude, and Claude's own connectors (mail, calendar, files) don't load with it.";
/** The legend of the buy step: what is being bought. */
var BUY_LEGEND = {
	content: "Buy a content machine",
	ripper: "Buy Ripper",
	personal: "Buy a hosted personal agent"
};
/** What the person reads about a hosted personal agent someone else bought for them: whose it is, and who pays. */
var CLAIM_NOTE = "Someone bought this agent for you and gave you a claim code. The agent is yours: only your Buzz account can start it and give it work. The person who paid keeps the subscription, and if they end it, your agent is stopped (it is kept, not deleted).";
var messageOf$1 = (error) => error instanceof Error ? error.message : String(error);
var timeOf = (ms) => new Date(ms).toLocaleTimeString([], {
	hour: "2-digit",
	minute: "2-digit"
});
function createContentForm(deps) {
	const { host, relay, store } = deps;
	const now = deps.now ?? (() => Date.now());
	return function ContentForm({ config, onChange, disabled, onReadyChange }) {
		React.useSyncExternalStore(store.subscribe, store.version);
		const snapshot = relay.snapshot();
		const owner = snapshot.status === "ready" ? snapshot.session?.viewer : void 0;
		const community = snapshot.origin === void 0 ? void 0 : communityOf(snapshot.origin);
		const who = owner !== void 0 && /^[0-9a-f]{64}$/.test(owner) && community !== void 0 ? {
			owner,
			community
		} : void 0;
		const signedIn = who !== void 0;
		const scope = who === void 0 ? "" : scopeOf(who.community, who.owner);
		const purchase = who === void 0 ? void 0 : store.purchase(scope);
		const [override, setOverride] = React.useState(() => readOverride());
		const stage = community === void 0 ? "production" : stageFor(community, override);
		const product = productOf(config);
		const [busy, setBusy] = React.useState(false);
		const [problem, setProblem] = React.useState("");
		const [pasted, setPasted] = React.useState("");
		const [typed, setTyped] = React.useState("");
		const [order, setOrder] = React.useState(void 0);
		const [again, setAgain] = React.useState(0);
		const [, setTick] = React.useState(0);
		React.useEffect(() => {
			const timer = setInterval(() => setTick((n) => n + 1), 15e3);
			return () => clearInterval(timer);
		}, []);
		const machineDeps = {
			host,
			store,
			owner: () => owner ?? "",
			now
		};
		const orderId = activeOrderId(orderFor(purchase, product), config.orderId);
		const paid = isPaid(order, orderId);
		const claiming = product === "personal" && config.claim === true;
		const claimCode = purchase?.claimCode;
		const ready = claiming ? claimCode !== void 0 : readyFor(config.orderId, order);
		React.useEffect(() => {
			onReadyChange?.(ready);
		}, [ready, onReadyChange]);
		React.useEffect(() => {
			if (isPaid(order, orderId) && config.orderId !== order.id) onChange({
				...config,
				machine: "content",
				orderId: order.id
			});
		}, [
			order,
			orderId,
			config.orderId
		]);
		React.useEffect(() => {
			if (who === void 0 || orderId === void 0 || claiming) return;
			const abort = new AbortController();
			const session = sessionDeps(machineDeps, who.community, abort.signal, who.owner);
			setProblem("");
			waitForPaid({
				session: (call) => withSession(session, call),
				api: session.api,
				sleep,
				signal: abort.signal,
				onOrder: (next) => !abort.signal.aborted && setOrder(next)
			}, orderId).catch((error) => {
				if (!abort.signal.aborted) setProblem(messageOf$1(error));
			});
			return () => abort.abort();
		}, [
			signedIn,
			scope,
			orderId,
			again
		]);
		if (who === void 0) return /* @__PURE__ */ React.createElement("fieldset", {
			className: "gp-create-group",
			"data-gp": "content-machine"
		}, /* @__PURE__ */ React.createElement("legend", null, BUY_LEGEND[product]), /* @__PURE__ */ React.createElement("p", {
			className: "gp-hint",
			role: "status"
		}, "Connect to your community and sign in to Buzz first."));
		const getLink = async () => {
			setBusy(true);
			setProblem("");
			try {
				const { challenge } = await signIn$1(sessionDeps(machineDeps, who.community, void 0, who.owner));
				store.setPurchase(scope, {
					code: challenge.code,
					codeExpiresAt: challenge.expiresAt || now() + 3e5
				});
				setOrder(void 0);
			} catch (error) {
				setProblem(messageOf$1(error));
			} finally {
				setBusy(false);
			}
		};
		const takePasted = () => {
			const id = parseOrderId(pasted);
			if (id === void 0) {
				setProblem("That is not an order number. Paste the address of the Megatech page you came back to after paying, or the order number on it.");
				return;
			}
			setPasted("");
			setOrder(void 0);
			const { product: _other, ...kept } = purchase ?? {};
			store.setPurchase(scope, {
				...kept,
				orderId: id,
				...product !== "content" ? { product } : {}
			});
			setAgain((n) => n + 1);
		};
		const switchStaging = (on) => {
			writeOverride(on ? "staging" : community !== void 0 && stageFor(community, null) === "staging" ? "production" : null);
			setOverride(readOverride());
			if (who !== void 0 && !claiming) store.clearPurchase(scope);
			setOrder(void 0);
			setProblem("");
		};
		const stagingSwitch = (off) => /* @__PURE__ */ React.createElement("label", {
			className: "gp-row",
			"data-gp": "staging-switch"
		}, /* @__PURE__ */ React.createElement("input", {
			type: "checkbox",
			checked: stage === "staging",
			disabled: off,
			onChange: (event) => switchStaging(event.target.checked)
		}), /* @__PURE__ */ React.createElement("span", null, "Use Megatech staging (for testers)"));
		const startOver = () => {
			store.clearPurchase(scope);
			setOrder(void 0);
			setProblem("");
			const { orderId: _gone, ...rest } = config;
			onChange({
				...rest,
				machine: "content"
			});
		};
		const takeClaim = () => {
			const read = claimCodeOf(typed);
			if (read === void 0) {
				setProblem("That is not a claim code. It is 26 letters and digits, often written in groups with dashes.");
				return;
			}
			setTyped("");
			setProblem("");
			store.setPurchase(scope, { claimCode: read });
		};
		const chooseWay = (claim) => {
			store.clearPurchase(scope);
			setOrder(void 0);
			setProblem("");
			onChange(withClaim(config, claim));
		};
		const ways = product === "personal" ? /* @__PURE__ */ React.createElement("fieldset", {
			className: "gp-create-group",
			"data-gp": "personal-way",
			disabled: busy || disabled
		}, /* @__PURE__ */ React.createElement("legend", null, "How you get it"), /* @__PURE__ */ React.createElement("label", { className: "gp-choice" }, /* @__PURE__ */ React.createElement("input", {
			type: "radio",
			name: "gp-personal-way",
			value: "buy",
			checked: !claiming,
			onChange: () => chooseWay(false)
		}), /* @__PURE__ */ React.createElement("span", null, "Buy it for yourself")), /* @__PURE__ */ React.createElement("label", { className: "gp-choice" }, /* @__PURE__ */ React.createElement("input", {
			type: "radio",
			name: "gp-personal-way",
			value: "claim",
			checked: claiming,
			onChange: () => chooseWay(true)
		}), /* @__PURE__ */ React.createElement("span", null, "I have a claim code"))) : null;
		if (claiming) return /* @__PURE__ */ React.createElement(React.Fragment, null, ways, /* @__PURE__ */ React.createElement("fieldset", {
			className: "gp-create-group",
			"data-gp": "claim"
		}, /* @__PURE__ */ React.createElement("legend", null, "Your claim code"), /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, CLAIM_NOTE), stage !== "production" && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("p", {
			className: "gp-hint",
			role: "status",
			"data-gp": "claim-stage"
		}, "Megatech staging is on: this code goes to ", apiHost(STAGES[stage].api), ", Megatech’s test site, and a code bought on ", apiHost(STAGES.production.site), " is unknown there. Turn it off to use a code you were given."), stagingSwitch(busy || disabled)), claimCode !== void 0 ? /* @__PURE__ */ React.createElement("div", {
			className: "gp-create-fields",
			"data-gp": "claim-ready"
		}, /* @__PURE__ */ React.createElement("p", {
			className: "gp-hint",
			role: "status"
		}, "Claim code entered. Press Create agent: Megatech makes your agent and starts it."), /* @__PURE__ */ React.createElement("div", { className: "gp-row" }, /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "gp-button",
			disabled: busy || disabled,
			onClick: () => store.clearPurchase(scope)
		}, "Use another code"))) : /* @__PURE__ */ React.createElement("div", { className: "gp-row" }, /* @__PURE__ */ React.createElement("input", {
			className: "gp-input gp-grow",
			type: "text",
			autoComplete: "off",
			spellCheck: false,
			"aria-label": "Claim code",
			placeholder: "XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-X",
			value: typed,
			disabled: busy || disabled,
			onChange: (event) => setTyped(event.target.value),
			onKeyDown: (event) => {
				if (event.key === "Enter") {
					event.preventDefault();
					takeClaim();
				}
			}
		}), /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "gp-button",
			disabled: busy || disabled || typed.trim() === "",
			onClick: takeClaim
		}, "Use this code")), problem !== "" && /* @__PURE__ */ React.createElement("p", {
			className: "gp-hint gp-problem",
			role: "alert",
			"data-gp": "content-problem"
		}, problem)), /* @__PURE__ */ React.createElement("fieldset", { className: "gp-create-group" }, /* @__PURE__ */ React.createElement("legend", null, "Your Claude account"), /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, CLAUDE_NOTE)));
		const code = purchase?.code;
		const live = code !== void 0 && (purchase?.codeExpiresAt ?? 0) > now();
		const closed = order !== void 0 && order.id === orderId && stageOf(order.state) === "closed";
		const off = busy || disabled;
		return /* @__PURE__ */ React.createElement(React.Fragment, null, ways, /* @__PURE__ */ React.createElement("fieldset", {
			className: "gp-create-group",
			"data-gp": "content-machine"
		}, /* @__PURE__ */ React.createElement("legend", null, BUY_LEGEND[product]), orderId === void 0 || closed ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, "It runs on a Megatech machine, not on your computer. You sign in to Megatech and pay on Megatech’s website; this form waits for the payment."), stagingSwitch(off), stage === "staging" && /* @__PURE__ */ React.createElement("p", {
			className: "gp-hint",
			"data-gp": "staging-note"
		}, "Staging is Megatech’s test site: pay with the test card 4242 4242 4242 4242, any future date and any CVC, and nothing is charged. Keep this on while you use a machine bought here."), live ? /* @__PURE__ */ React.createElement("div", {
			className: "gp-create-fields",
			"data-gp": "buy-link"
		}, /* @__PURE__ */ React.createElement("div", { className: "gp-row" }, /* @__PURE__ */ React.createElement("a", {
			className: "gp-button",
			href: buyUrl(stage, code ?? "", product),
			target: "_blank",
			rel: "noopener noreferrer"
		}, "Open Megatech to buy"), /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "gp-button",
			disabled: off,
			onClick: () => void getLink()
		}, "Get a new link")), /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, "This link works until ", timeOf(purchase?.codeExpiresAt ?? 0), " (five minutes). If it runs out before you pay, get a new one.")) : /* @__PURE__ */ React.createElement("div", { className: "gp-row" }, /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "gp-button",
			disabled: off,
			onClick: () => void getLink(),
			"data-gp": "get-link"
		}, busy ? "Getting a link…" : code === void 0 ? "Get a buy link" : "Get a new buy link")), /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, "After paying, Megatech’s page shows an address ending in ", /* @__PURE__ */ React.createElement("code", null, "?order=…"), ". Copy that address, or the order number, and paste it here."), /* @__PURE__ */ React.createElement("div", { className: "gp-row" }, /* @__PURE__ */ React.createElement("input", {
			className: "gp-input gp-grow",
			type: "text",
			autoComplete: "off",
			spellCheck: false,
			"aria-label": "Megatech order",
			placeholder: "Order number or the page's address",
			value: pasted,
			disabled: off,
			onChange: (event) => setPasted(event.target.value),
			onKeyDown: (event) => {
				if (event.key === "Enter") {
					event.preventDefault();
					takePasted();
				}
			}
		}), /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "gp-button",
			disabled: off || pasted.trim() === "",
			onClick: takePasted
		}, "Use this order")), closed && /* @__PURE__ */ React.createElement("p", {
			className: "gp-hint",
			role: "alert"
		}, CLOSED_TEXT[order?.state ?? ""] ?? "That order is over. Buy again.")) : /* @__PURE__ */ React.createElement("div", {
			className: "gp-create-fields",
			"data-gp": "order"
		}, /* @__PURE__ */ React.createElement("p", {
			className: "gp-hint",
			role: "status",
			"data-gp": "order-state"
		}, paid ? "Paid. Press Create agent: Megatech makes the machine and starts it." : order === void 0 ? "Looking up the order…" : "Waiting for the payment to come through…"), /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, "Order ", /* @__PURE__ */ React.createElement("code", null, orderId)), /* @__PURE__ */ React.createElement("div", { className: "gp-row" }, problem !== "" && /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "gp-button",
			disabled: off,
			onClick: () => setAgain((n) => n + 1)
		}, "Check again"), /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "gp-button",
			disabled: off,
			onClick: startOver
		}, "Use another order"))), problem !== "" && /* @__PURE__ */ React.createElement("p", {
			className: "gp-hint gp-problem",
			role: "alert",
			"data-gp": "content-problem"
		}, problem)), /* @__PURE__ */ React.createElement("fieldset", { className: "gp-create-group" }, /* @__PURE__ */ React.createElement("legend", null, "Your Claude account"), /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, CLAUDE_NOTE)));
	};
}
// src/content/cancel.ts
var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
var CANCEL = {
	button: "Cancel and stop paying",
	ask: "Cancel this agent? This removes the machine and everything it keeps, and ends your subscription now. Once it has ended you will not be charged again, and the period you have paid for is not refunded.",
	yes: "Yes, cancel it",
	keep: "No, keep it",
	working: "Cancelling…",
	done: "Cancelled. The machine is removed and your subscription has ended.",
	notEnded: "The machine is removed, but Megatech couldn't end your subscription yet. Megatech has been told, will end it and will confirm by email. If you don't hear from Megatech, contact Megatech.",
	startRunning: "The machine is still starting. Wait two minutes, then cancel again.",
	failed: "Something went wrong, and nothing was changed. Try again.",
	deleting: "Deleting this agent in Buzz also stops and removes the machine and asks Megatech to end the subscription, but Buzz does not tell you whether it ended. Cancel here does."
};
/** What the tab says after a cancel that answered: `done` (the subscription has ended, or the service does not say otherwise) or `pending` (the order is ended and its subscription is not: `to_end`). */
function cancelScreen(cancelled) {
	return cancelled.subscription === "to_end" ? "pending" : "done";
}
/** Whether the tab offers the button: a machine that is not removed yet, with the order it was made for. */
function canCancel(machine) {
	return machine !== void 0 && machine.state !== "removed" && UUID.test(machine.orderId);
}
/** What the owner reads when a cancel did not end: a start that is still running is told in its own words, a refusal of the service in its own, and anything else is fixed. */
function cancelFailure(error) {
	if (error instanceof ContentError) return error.code === "conflict" ? CANCEL.startRunning : error.message;
	return CANCEL.failed;
}
// src/content/media.ts
/** The ids of the two processes manifest.json declares for this. */
var MEDIA_PROCESS = {
	/** `curl --fail --silent --show-error --globoff --proto =https --config -`: the URL and the file come on stdin. */
	upload: "upload",
	/** `osascript -e <a fixed script>`: macOS's own file chooser, for a video. It prints the chosen path. */
	pickVideo: "pick-video"
};
/** The whole object key of a file of a machine's folder, or of the folder itself (for a listing) when `name` is empty. */
var objectKey = (pubkey, folder, name = "") => `machines/${pubkey}/${folder}/${name}`;
/**
* The name a local file gets in the bucket: its last path segment, with every character other than letters, digits, `.`, `_` and `-`
* made a `-`, starting with a letter or digit, at most 200 characters, never with `..`. The service allows a few more characters (space
* and brackets); they are left out so that no name depends on how a signed URL encodes them.
*/
function safeName(path) {
	if (/[\\/]\s*$/.test(path)) return void 0;
	let name = (path.split(/[\\/]/).filter((part) => part !== "").pop() ?? "").replace(/[^A-Za-z0-9._-]/g, "-").replace(/\.{2,}/g, ".").replace(/^[^A-Za-z0-9]+/, "");
	if (name.length > 200) {
		const dot = name.lastIndexOf(".");
		const ext = dot > 0 && name.length - dot <= 10 ? name.slice(dot) : "";
		name = name.slice(0, 200 - ext.length) + ext;
	}
	return /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(name) && !name.includes("..") ? name : void 0;
}
/** A value in a curl config file: double-quoted, with `\` and `"` escaped. A value with a line break or a NUL is refused. */
function quoted(value) {
	if (/[\r\n\0]/.test(value)) throw new Error("A path or a link with a line break cannot be uploaded.");
	return `"${value.replace(/\\/g, "\\\\").replace(/"/g, "\\\"")}"`;
}
/** What `curl --config -` reads on stdin for one upload: the link and the file. */
function curlConfig(url, path) {
	if (!url.startsWith("https://")) throw new Error("The upload link is not an https address.");
	return `url = ${quoted(url)}\nupload-file = ${quoted(path)}\n`;
}
var decode = (text) => text.replace(/&(#x[0-9a-f]+|#[0-9]+|amp|lt|gt|quot|apos);/gi, (whole, entity) => {
	const lower = entity.toLowerCase();
	if (lower === "amp") return "&";
	if (lower === "lt") return "<";
	if (lower === "gt") return ">";
	if (lower === "quot") return "\"";
	if (lower === "apos") return "'";
	const code = lower.startsWith("#x") ? parseInt(lower.slice(2), 16) : parseInt(lower.slice(1), 10);
	return Number.isFinite(code) && code > 0 && code <= 1114111 ? String.fromCodePoint(code) : whole;
});
var field = (block, tag) => {
	const match = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(block);
	return match === null ? void 0 : decode(match[1] ?? "");
};
/** The files of an S3 ListObjectsV2 answer whose keys are directly under `prefix`, newest first. */
function parseListing(xml, prefix) {
	const files = [];
	for (const match of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
		const block = match[1] ?? "";
		const key = field(block, "Key");
		if (key === void 0 || !key.startsWith(prefix)) continue;
		const name = key.slice(prefix.length);
		if (name === "" || name.includes("/")) continue;
		const size = Number(field(block, "Size") ?? "0");
		files.push({
			key,
			name,
			size: Number.isFinite(size) ? size : 0,
			lastModified: field(block, "LastModified") ?? ""
		});
	}
	return files.sort((a, b) => a.lastModified < b.lastModified ? 1 : a.lastModified > b.lastModified ? -1 : a.name.localeCompare(b.name));
}
/** A size for people: bytes, KB, MB or GB. */
function sizeText(bytes) {
	if (bytes < 1e3) return `${bytes} B`;
	const units = [
		"KB",
		"MB",
		"GB",
		"TB"
	];
	let value = bytes;
	let unit = "B";
	for (const next of units) {
		if (value < 1e3) break;
		value /= 1e3;
		unit = next;
	}
	return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${unit}`;
}
/** Reads a listing through Buzz's request: the link's origin is declared. */
async function readListing(host, url, prefix) {
	if (typeof host.request !== "function") throw new Error("This Buzz cannot read the machine's files. Use the Buzz desktop app.");
	let response;
	try {
		response = await host.request({
			url,
			method: "GET",
			timeoutMs: 3e4
		});
	} catch {
		throw new Error("Could not reach the machine's files. Check your connection and try again.");
	}
	if (response.status !== 200) throw new Error(`The machine's files did not answer (HTTP ${response.status}). Try again.`);
	return parseListing(response.body, prefix);
}
async function runProcess(host, id, stdin, signal) {
	if (typeof host.spawn !== "function") return { started: false };
	let stdout = "";
	let stderr = "";
	let proc;
	try {
		proc = await host.spawn(id, {
			onStdout: (data) => void (stdout.length < 65536 && (stdout += data)),
			onStderr: (data) => void (stderr.length < 65536 && (stderr += data))
		});
	} catch {
		return { started: false };
	}
	const onAbort = () => void proc.kill().catch(() => void 0);
	signal?.addEventListener("abort", onAbort, { once: true });
	try {
		await (stdin === void 0 ? proc.end() : proc.end(stdin)).catch(() => void 0);
		return {
			started: true,
			code: await proc.exited,
			stdout,
			stderr
		};
	} finally {
		signal?.removeEventListener("abort", onAbort);
	}
}
var lastLine = (text) => text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "").pop() ?? "";
/**
* Puts the file at `path` to the presigned `url` with curl. Resolves when it is there; rejects with one line otherwise. Curl is not held
* to the manifest's origins, so the link must be on `mediaOrigin` (the stage's bucket): any other link is refused before curl starts.
*/
async function uploadFile(host, url, path, mediaOrigin, signal) {
	let origin = "";
	try {
		origin = new URL(url).origin;
	} catch {}
	if (origin !== mediaOrigin) throw new Error("The upload link is not on Megatech's media bucket, so the file was not sent. Try again.");
	const ended = await runProcess(host, MEDIA_PROCESS.upload, curlConfig(url, path), signal);
	if (!ended.started) throw new Error("Could not start curl, which uploads the file. It comes with macOS and Windows; check that it is on the PATH.");
	if (signal?.aborted) throw new Error("The upload was stopped.");
	if (ended.code === 0) return;
	const said = lastLine(ended.stderr);
	if (ended.code === 26) throw new Error(`Could not read that file. Check the path. ${said}`.trim());
	if (ended.code === 22) throw new Error(`The bucket refused the upload. Try again: the link may have run out. ${said}`.trim());
	throw new Error(`The upload failed (curl ${ended.code ?? "stopped"}). ${said}`.trim());
}
/** macOS's file chooser, for one video. Resolves with its path, or undefined when the person cancels or this is not a Mac. */
async function pickVideo(host) {
	const ended = await runProcess(host, MEDIA_PROCESS.pickVideo, void 0);
	if (!ended.started || ended.code !== 0) return void 0;
	const path = ended.stdout.replace(/\r?\n$/, "");
	return path.startsWith("/") && !/[\r\n\0]/.test(path) ? path : void 0;
}
var HEX64$1 = /^[0-9a-f]{64}$/i;
var CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
var GENERATOR = [
	996825010,
	642813549,
	513874426,
	1027748829,
	705979059
];
var polymod = (values) => {
	let check = 1;
	for (const value of values) {
		const top = check >>> 25;
		check = (check & 33554431) << 5 ^ value;
		for (let i = 0; i < 5; i++) if (top >>> i & 1) check ^= GENERATOR[i] ?? 0;
	}
	return check;
};
/** A bech32 string (BIP 173) read back: its human-readable part and its 5-bit words, or null when it is not one or its checksum is wrong. */
function bech32Decode(text) {
	if (text !== text.toLowerCase() && text !== text.toUpperCase()) return null;
	const s = text.toLowerCase();
	const at = s.lastIndexOf("1");
	if (at < 1 || at + 7 > s.length || s.length > 90) return null;
	const hrp = s.slice(0, at);
	if ([...hrp].some((c) => c.charCodeAt(0) < 33 || c.charCodeAt(0) > 126)) return null;
	const data = [...s.slice(at + 1)].map((c) => CHARSET.indexOf(c));
	if (data.includes(-1)) return null;
	if (polymod([...[
		...[...hrp].map((c) => c.charCodeAt(0) >>> 5),
		0,
		...[...hrp].map((c) => c.charCodeAt(0) & 31)
	], ...data]) !== 1) return null;
	return {
		hrp,
		words: data.slice(0, -6)
	};
}
/** 5-bit words as bytes, with no padding but zero bits fewer than five; null otherwise. */
function bytesOf(words) {
	let acc = 0;
	let bits = 0;
	const out = [];
	for (const word of words) {
		acc = acc << 5 | word;
		bits += 5;
		while (bits >= 8) {
			bits -= 8;
			out.push(acc >>> bits & 255);
		}
		acc &= (1 << bits) - 1;
	}
	return bits >= 5 || (acc << 8 - bits & 255) !== 0 ? null : out;
}
/** A key as the owner pasted it: 64 hex characters in either case, or an `npub1…` (NIP-19), as 64 lower-case hex; null for anything else. */
function keyOf(text) {
	const t = text.trim();
	if (HEX64$1.test(t)) return t.toLowerCase();
	const decoded = bech32Decode(t);
	if (decoded === null || decoded.hrp !== "npub") return null;
	const bytes = bytesOf(decoded.words);
	return bytes !== null && bytes.length === 32 ? bytes.map((b) => b.toString(16).padStart(2, "0")).join("") : null;
}
var PAID = "the machine's month of paid tools (video, voice and research tools)";
/** A personal agent has no paid tools. One whose product nobody says keeps the warning: it may have them. */
var paid = (product) => product !== "personal";
/** What the people reach through the connectors that are open for them, for each question that lets somebody in. */
var mayUse = (open) => open.length === 0 ? "" : ` They can have the agent read and change what is in ${open.map(connectorName).join(", ")}, which you opened for them.`;
var SENDERS = {
	title: "Who can give it work",
	hint: "The machine does work for you and for your own other agents.",
	byWord: "Someone you let in by telling the agent is heard too, and is not shown here: ask the agent who it listens to.",
	before: (product) => `You also added these before. They can give it work${paid(product) ? `, and spend ${PAID},` : ""} until you remove them; one that is your own agent can still give it work after that. A change reaches the machine within a few minutes.`,
	switch: "Other people may talk to my agent",
	off: "Off. Nobody but you and your own agents gets an answer.",
	on: "On, for the people below.",
	meaning: (product) => `The people you pick use the agent on your Claude account${paid(product) ? `, and can spend ${PAID}` : ""}. It may tell them what it knows from you.`,
	limits: "They can't change its settings, say yes in your place or wake it: while it sleeps, only your own message wakes it, and theirs gets no answer. They have to mention it, in a direct message too. Your connectors (mail, calendar, files) stay shut for them, unless you open one.",
	unguarded: "The agent's machine is not on the version that keeps your connectors shut for other people, or has not reported yet. Until it is, the people below may be able to use your connectors (mail, calendar, files) and your social accounts through the agent, whatever the list of connectors here says. If you don't want that, turn this off, or remove them: that can take a few minutes to reach the machine. It says here when the machine is up to date.",
	turnOn: "Turn on…",
	turnOnYes: "Yes, turn it on",
	turnOff: "Turn off",
	kept: "Your list is kept for the next time:",
	none: "You have picked no one yet.",
	paused: "You turned this on, and it is on hold: these people get no answer now.",
	why: {
		update: "The agent's machine is not on the version this needs, or has not reported yet.",
		sign_in: "The agent's Claude is not signed in yet.",
		plan: "It is not available for an agent that is signed in with a Claude plan."
	},
	label: "A person's or agent's public key",
	placeholder: "npub1… or 64 hex characters",
	add: "Add",
	confirmOn: (product, others) => `${SENDERS.meaning(product)}${others.people.length === 0 ? "" : ` Your list from before holds again: ${others.people.map(short).join(", ")}.`}${mayUse(others.open)}`,
	confirmAdd: (key, product, open) => `Let ${short(key)} talk to your agent? They will use it on your Claude account${paid(product) ? ", and can spend its month of paid tools" : ""}. It may tell them what it knows from you.${mayUse(open)}`,
	yes: "Yes, add them",
	no: "No",
	working: "Saving…",
	connectors: "Connectors they may use",
	noConnectors: "A connector shows here once your agent has used it.",
	open: "Open for them",
	shut: "Shut",
	opened: "open for them",
	confirmOpen: (name) => `Open ${name} for these people? They can then have the agent read and change what is in it.`,
	openYes: "Yes, open it",
	notAKey: "That is not a public key. Paste an npub1… or 64 hex characters.",
	isOwner: "That is your own key: the agent always listens to you.",
	isAgent: "That is the agent's own key.",
	already: "They are in the list already.",
	full: `The list holds 7 people at most. Remove one first.`,
	remove: "Remove",
	notThere: "That key is not in the list.",
	ownerStays: "The owner stays first and can not be removed.",
	changed: "Megatech's list changed in the meantime and no longer has you first. Look again.",
	conflict: "The list changed in the meantime, and nothing was changed now. Look again, then try once more.",
	notNow: "Megatech does not let this be turned on for this agent now. Nothing was changed."
};
/** A key as the tab shows it: its first eight and last four characters. */
var short = (key) => `${key.slice(0, 8)}…${key.slice(-4)}`;
/** The list without `key`, or why not. The owner is never removed. */
function withoutSender(current, owner, key) {
	if (current[0] !== owner) return {
		ok: false,
		problem: SENDERS.changed
	};
	if (key === owner) return {
		ok: false,
		problem: SENDERS.ownerStays
	};
	if (!current.includes(key)) return {
		ok: false,
		problem: SENDERS.notThere
	};
	return {
		ok: true,
		senders: current.filter((k) => k !== key)
	};
}
/**
* One change to the list, made from what Megatech holds at this moment: the machine is read again, `make` gives the new list or the reason it can not, and only then is the whole
* list written. A change that was made elsewhere since the tab last looked is never written over from an older copy, and a refused change sends nothing. Resolves with the
* machine as Megatech answers the write.
*/
async function changeSenders(api, token, pubkey, make) {
	const next = make((await getMachine(api, token, pubkey)).senders);
	if (!next.ok) throw new Error(next.problem);
	return putSenders(api, token, pubkey, next.senders);
}
/** A connector's name as a person reads it: `claude_ai_Google_Calendar` is "Google Calendar", and `zernio`, which posts for the owner, is their social accounts. */
var connectorName = (server) => server === "zernio" ? "your social accounts (Zernio)" : server.replace(/^claude_ai_/, "").replace(/_+/g, " ").trim() || server;
var asItStands = (others) => ({
	on: others.on || others.paused,
	people: [...others.people],
	open: [...others.open]
});
/** The changes the owner can make, each from the state Megatech holds at that moment. */
var turned = (on) => (others) => ({
	ok: true,
	next: {
		...asItStands(others),
		on
	}
});
/** The person a pasted key names, or why they can't be added to this list. */
function personOf(others, owner, agent, text) {
	const key = keyOf(text);
	if (key === null) return {
		ok: false,
		problem: SENDERS.notAKey
	};
	if (key === owner) return {
		ok: false,
		problem: SENDERS.isOwner
	};
	if (key === agent) return {
		ok: false,
		problem: SENDERS.isAgent
	};
	if (others.people.includes(key)) return {
		ok: false,
		problem: SENDERS.already
	};
	if (others.people.length >= 7) return {
		ok: false,
		problem: SENDERS.full
	};
	return {
		ok: true,
		key
	};
}
var withPerson = (owner, agent, text) => (others) => {
	const person = personOf(others, owner, agent, text);
	return person.ok ? {
		ok: true,
		next: {
			...asItStands(others),
			people: [...others.people, person.key]
		}
	} : person;
};
var withoutPerson = (key) => (others) => ({
	ok: true,
	next: {
		...asItStands(others),
		people: others.people.filter((k) => k !== key)
	}
});
var withConnector = (name, open) => (others) => ({
	ok: true,
	next: {
		...asItStands(others),
		open: open ? [.../* @__PURE__ */ new Set([...others.open, name])] : others.open.filter((c) => c !== name)
	}
});
/** Whether `next` gives anybody more than Megatech holds now: that is what the owner signs for. */
var gives = (others, next) => next.on && !(others.on || others.paused) || next.people.some((p) => !others.people.includes(p)) || next.open.some((c) => !others.open.includes(c));
/** A change that gives more, made only over what the owner was shown when they said yes: somebody, or a connector, that came since stops it. */
var asShown = (shown, make) => (others) => others.people.some((p) => !shown.people.includes(p)) || others.open.some((c) => !shown.open.includes(c)) ? {
	ok: false,
	problem: SENDERS.conflict
} : make(others);
var OTHERS_DOMAIN = "megatech-others:v1:";
/** What the owner signs: the whole state asked for, of this agent, made from the state `rev` names, so that no other request can use the signature and none twice. */
var statement = (agent, next, rev) => JSON.stringify([
	agent,
	next.on,
	next.people,
	next.open,
	rev
]);
/**
* One change of the switch, the people or the connectors: the machine is read again, `make` gives the state asked for from what Megatech holds now, and the whole of it is written over that state and
* no other. Buzz signs for the owner only when the change gives more. Resolves with the machine as Megatech answers the write.
*/
async function changeOthers(host, api, token, owner, pubkey, make) {
	const { others } = await getMachine(api, token, pubkey);
	if (others === null) throw new Error(SENDERS.conflict);
	const made = make(others);
	if (!made.ok) throw new Error(made.problem);
	const attestation = gives(others, made.next) ? await ownerTag(host, owner, await digestOf(OTHERS_DOMAIN + statement(pubkey, made.next, others.rev))) : void 0;
	try {
		return await putOthers(api, token, pubkey, {
			...made.next,
			rev: others.rev,
			...attestation === void 0 ? {} : { attestation }
		});
	} catch (error) {
		if (error instanceof ContentError && error.code === "conflict") throw new Error(SENDERS.conflict);
		if (error instanceof ContentError && error.code === "not_allowed") throw new Error(SENDERS.notNow);
		throw error;
	}
}
// src/content/wake.ts
/** How long after an ask that started a machine the tab shows it coming online, unless the machine reports first. */
var WAKING_MS = 3e5;
/** A session that ends within this margin is not used. */
var MARGIN_MS = 6e4;
function createWaking() {
	const at = /* @__PURE__ */ new Map();
	const listeners = /* @__PURE__ */ new Set();
	return {
		mark(pubkey, when) {
			at.set(pubkey, when);
			for (const listener of [...listeners]) listener();
		},
		since: (pubkey) => at.get(pubkey),
		subscribe(listener) {
			listeners.add(listener);
			return () => void listeners.delete(listener);
		}
	};
}
/** Starts listening; answers the function that stops it. */
function wakeOnOpen(deps) {
	const ask = deps.ask ?? ((base, token, pubkey, channelId) => wakeMachine(createApi(deps.host, base), token, pubkey, channelId));
	let last;
	const look = () => {
		const focused = deps.focus.snapshot();
		const key = focused === void 0 ? void 0 : `${focused.scope.viewer}|${focused.scope.communityOrigin}|${focused.channelId}`;
		if (key === last) return;
		last = key;
		if (focused === void 0 || focused.channelId === "") return;
		const community = communityOf(focused.scope.communityOrigin);
		const owner = focused.scope.viewer;
		for (const [pubkey, entry] of Object.entries(deps.store.machines())) {
			if (entry.community !== community || entry.product !== "personal") continue;
			const base = STAGES[entry.stage ?? stageFor(community, (deps.override ?? readOverride)())].api;
			const session = deps.store.session(sessionScope(community, owner, base));
			if (session === void 0 || session.pubkey !== owner || session.expiresAt - MARGIN_MS <= deps.now()) continue;
			ask(base, session.token, pubkey, focused.channelId).then((woke) => {
				if (woke) deps.waking.mark(pubkey, deps.now());
			}).catch(() => void 0);
		}
	};
	const stop = deps.focus.subscribe(look);
	look();
	return stop;
}
// src/ui/Waking.tsx
var WAKING_WORDS = {
	title: "GHOST PROTOCOL",
	coming: "COMING ONLINE",
	online: "ONLINE",
	/** What a screen reader hears. */
	label: (phase) => phase === "coming" ? "GHOST Protocol is coming online" : "GHOST Protocol is online"
};
/**
* Which card the tab shows, if any, for a machine known to be a personal agent's (`product` "personal"; Ripper's, the content machine's and one
* whose product nobody says get none): coming online while the machine is starting, or for WAKING_MS after this computer started it and before
* it reports; online once it has reported since that start, within the same span; none otherwise.
*/
function wakingPhase(product, machine, since, now, spanMs) {
	if (product !== "personal" || machine === void 0) return void 0;
	if (machine.state === "starting") return "coming";
	if (machine.state !== "running" || since === void 0 || now - since > spanMs) return void 0;
	return machine.lastSeenAt !== null && machine.lastSeenAt >= since ? "online" : "coming";
}
function WakingCard({ phase }) {
	return /* @__PURE__ */ React.createElement("div", {
		className: "gp-waking",
		"data-gp": "waking",
		"data-phase": phase,
		role: "status",
		"aria-label": WAKING_WORDS.label(phase)
	}, /* @__PURE__ */ React.createElement("span", {
		className: "gp-waking-title",
		"aria-hidden": "true"
	}, WAKING_WORDS.title), /* @__PURE__ */ React.createElement("span", {
		className: "gp-waking-line",
		"aria-hidden": "true"
	}, phase === "coming" ? WAKING_WORDS.coming : WAKING_WORDS.online, phase === "coming" && /* @__PURE__ */ React.createElement("span", { className: "gp-waking-dots" })), /* @__PURE__ */ React.createElement("span", {
		className: "gp-waking-bar",
		"aria-hidden": "true"
	}, /* @__PURE__ */ React.createElement("span", null)));
}
// src/ui/ContentTab.tsx
var PLATFORM_NAMES = {
	instagram: "Instagram",
	tiktok: "TikTok",
	youtube: "YouTube",
	facebook: "Facebook",
	linkedin: "LinkedIn",
	threads: "Threads",
	x: "X",
	pinterest: "Pinterest",
	bluesky: "Bluesky"
};
/** What a machine's state means to its owner. */
function stateText(machine) {
	switch (machine.state) {
		case "created": return "Made, not started yet. Finish its setup in Buzz to start it.";
		case "starting": return "Starting. The machine boots and connects; this takes a few minutes.";
		case "running": return "Running.";
		case "removed": return "Removed.";
		case "failed": return NOT_STARTED;
	}
}
/**
* Which hosted machine an agent is, as best this computer knows it: what the order service says, then the config Buzz handed the tab, then
* this computer's own record of the machines it made. Undefined when none of them says (a machine made elsewhere, before any of them did).
*/
function machineProduct(agent, store, machine) {
	return machine?.product ?? (isContent(agent.config) ? productOf(agent.config) : void 0) ?? store.machine(agent.pubkey)?.product;
}
/**
* Whether the tab shows Social accounts and Videos: they are Ripper's (and the retired content machine's), and a personal agent has neither,
* so it keeps Machine and Claude only. A machine whose product nobody says (not the service, not its config, not this computer's record)
* shows neither: Ripper's sections are shown only to a machine known to be Ripper's or a content machine's.
*/
var hasMedia = (product) => product === "ripper" || product === "content";
/**
* Whether the machine's last word says that its agent is signed in to Claude. `online` and `idle` are said only by an agent that runs, and it
* runs once it is signed in. One that waits for its sign-in says `busy`, and so does one at work: `busy` answers nothing, and neither does any other word.
*/
var saysSignedIn = (machine) => machine.state === "running" && (machine.lastStatus === "online" || machine.lastStatus === "idle");
/** What the Claude section says to an owner whose agent is signed in, in place of how to sign in. */
var CLAUDE_SIGNED_IN = "The agent is signed in to Claude.";
var messageOf = (error) => error instanceof Error ? error.message : String(error);
var when = (ms) => ms === null || ms <= 0 ? "" : new Date(ms).toLocaleString();
/** How often the tab looks at the machine again while it is open, and while it is coming online. */
var LOOK_MS = 2e4;
var WAKING_LOOK_MS = 5e3;
function createContentTab(deps) {
	const { host, relay, store } = deps;
	const now = deps.now ?? (() => Date.now());
	return function ContentMachineTab({ agent }) {
		const snapshot = relay.snapshot();
		const viewer = snapshot.status === "ready" ? snapshot.session?.viewer : void 0;
		const community = agent.relay ?? store.machine(agent.pubkey)?.community ?? (snapshot.origin === void 0 ? void 0 : communityOf(snapshot.origin));
		const pubkey = agent.pubkey;
		const ownerOk = viewer !== void 0 && (agent.owner === void 0 || agent.owner === viewer);
		const [machine, setMachine] = React.useState(void 0);
		const [problem, setProblem] = React.useState("");
		const [look, setLook] = React.useState(0);
		const [signedInAgent, setSignedInAgent] = React.useState("");
		const [cancelStep, setCancelStep] = React.useState("idle");
		const [cancelProblem, setCancelProblem] = React.useState("");
		const [since, setSince] = React.useState(() => deps.waking?.since(agent.pubkey));
		React.useEffect(() => {
			const waking = deps.waking;
			if (waking === void 0) return;
			setSince(waking.since(agent.pubkey));
			return waking.subscribe(() => setSince(waking.since(agent.pubkey)));
		}, [agent.pubkey]);
		const phase = wakingPhase(machineProduct(agent, store, machine), machine, since, now(), WAKING_MS);
		const machineDeps = {
			host,
			store,
			owner: () => viewer ?? "",
			now
		};
		const session = () => sessionDeps(machineDeps, community ?? "", void 0, viewer ?? "", store.machine(pubkey)?.stage);
		const call = (run) => {
			const deps = session();
			return withSession(deps, (token) => run(token, deps.api));
		};
		const orderId = machine?.orderId ?? store.machine(pubkey)?.orderId;
		const cancel = () => {
			if (orderId === void 0) return;
			setCancelStep("working");
			setCancelProblem("");
			call((token, api) => cancelOrder(api, token, orderId)).then((cancelled) => {
				setCancelStep(cancelScreen(cancelled));
				setLook((n) => n + 1);
			}).catch((error) => {
				setCancelProblem(cancelFailure(error));
				setCancelStep("asking");
			});
		};
		React.useEffect(() => {
			if (!ownerOk || community === void 0) return;
			let gone = false;
			const read = () => call((token, api) => getMachine(api, token, pubkey)).then((next) => {
				if (gone) return;
				setMachine(next);
				if (saysSignedIn(next)) setSignedInAgent(pubkey);
				setProblem("");
			}).catch((error) => !gone && setProblem(messageOf(error)));
			read();
			const timer = setInterval(() => void read(), phase === "coming" ? WAKING_LOOK_MS : LOOK_MS);
			return () => {
				gone = true;
				clearInterval(timer);
			};
		}, [
			ownerOk,
			community,
			pubkey,
			look,
			phase === "coming",
			since
		]);
		const media = hasMedia(machineProduct(agent, store, machine));
		if (!ownerOk || community === void 0) return /* @__PURE__ */ React.createElement("p", {
			className: "gp-create gp-hint",
			role: "status",
			"data-gp": "content-tab-signed-out"
		}, "Sign in to this agent’s community as its owner to see its machine.");
		return /* @__PURE__ */ React.createElement("div", {
			className: "gp-root gp-in-tab",
			"data-gp": "content-tab"
		}, /* @__PURE__ */ React.createElement("section", {
			className: "gp-create",
			"aria-label": "Machine"
		}, /* @__PURE__ */ React.createElement("h3", { className: "gp-section-title" }, "Machine"), phase !== void 0 && /* @__PURE__ */ React.createElement(WakingCard, { phase }), /* @__PURE__ */ React.createElement("p", {
			className: "gp-hint",
			role: "status",
			"data-gp": "machine-state"
		}, machine === void 0 ? problem === "" ? "Asking Megatech…" : "" : stateText(machine)), machine?.lastSeenAt ? /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, "Last heard from ", when(machine.lastSeenAt), machine.lastStatus ? ` (${machine.lastStatus})` : "", ".") : null, problem !== "" && /* @__PURE__ */ React.createElement("p", {
			className: "gp-hint gp-problem",
			role: "alert"
		}, problem), /* @__PURE__ */ React.createElement("div", { className: "gp-row" }, /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "gp-button",
			onClick: () => setLook((n) => n + 1)
		}, "Look again")), canCancel(machine) && cancelStep === "idle" && /* @__PURE__ */ React.createElement("div", { className: "gp-row" }, /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "gp-button",
			"data-gp": "cancel",
			onClick: () => setCancelStep("asking")
		}, CANCEL.button)), (cancelStep === "asking" || cancelStep === "working") && /* @__PURE__ */ React.createElement("div", {
			role: "group",
			"aria-label": "Cancel this agent",
			"data-gp": "cancel-ask"
		}, /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, CANCEL.ask), cancelProblem !== "" && /* @__PURE__ */ React.createElement("p", {
			className: "gp-hint gp-problem",
			role: "alert"
		}, cancelProblem), /* @__PURE__ */ React.createElement("div", { className: "gp-row" }, /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "gp-button",
			"data-gp": "cancel-yes",
			disabled: cancelStep === "working",
			onClick: cancel
		}, cancelStep === "working" ? CANCEL.working : CANCEL.yes), /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "gp-button",
			"data-gp": "cancel-keep",
			disabled: cancelStep === "working",
			onClick: () => {
				setCancelStep("idle");
				setCancelProblem("");
			}
		}, CANCEL.keep))), cancelStep === "done" && /* @__PURE__ */ React.createElement("p", {
			className: "gp-hint",
			role: "status",
			"data-gp": "cancel-done"
		}, CANCEL.done), cancelStep === "pending" && /* @__PURE__ */ React.createElement("p", {
			className: "gp-hint gp-problem",
			role: "alert",
			"data-gp": "cancel-pending"
		}, CANCEL.notEnded), /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, CANCEL.deleting)), (machine?.state === "starting" || machine?.state === "running") && machine.agentPubkey === pubkey && machine.senders.length > 0 && viewer !== void 0 && /* @__PURE__ */ React.createElement("section", {
			className: "gp-create",
			"aria-label": SENDERS.title,
			"data-gp": "senders"
		}, /* @__PURE__ */ React.createElement("h3", { className: "gp-section-title" }, SENDERS.title), /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, SENDERS.hint), machine.others === null ? /* @__PURE__ */ React.createElement(Senders, {
			key: pubkey,
			call,
			pubkey,
			owner: viewer,
			senders: machine.senders,
			product: machineProduct(agent, store, machine),
			onMachine: setMachine
		}) : /* @__PURE__ */ React.createElement(OtherPeople, {
			key: pubkey,
			call,
			pubkey,
			owner: viewer,
			others: machine.others,
			product: machineProduct(agent, store, machine),
			onMachine: setMachine
		})), /* @__PURE__ */ React.createElement("section", {
			className: "gp-create",
			"aria-label": "Claude"
		}, /* @__PURE__ */ React.createElement("h3", { className: "gp-section-title" }, "Claude"), /* @__PURE__ */ React.createElement("p", {
			className: "gp-hint",
			"data-gp": "claude-note"
		}, signedInAgent === pubkey ? CLAUDE_SIGNED_IN : CLAUDE_NOTE)), media && /* @__PURE__ */ React.createElement(Socials, {
			call,
			pubkey,
			started: machine?.state === "starting" || machine?.state === "running"
		}), media && /* @__PURE__ */ React.createElement(Videos, {
			call,
			pubkey,
			mediaOrigin: () => mediaOrigin(machineDeps, community ?? "", store.machine(pubkey)?.stage)
		}));
	};
	/** The list of an order service that knows no switch: whoever the owner added before, each with a Remove. Each change is the whole list, made from what Megatech holds at that moment. */
	function Senders({ call, pubkey, owner, product, senders, onMachine }) {
		const [busy, setBusy] = React.useState(false);
		const [problem, setProblem] = React.useState("");
		const remove = (key) => {
			setBusy(true);
			setProblem("");
			call((token, api) => changeSenders(api, token, pubkey, (current) => withoutSender(current, owner, key))).then(onMachine).catch((error) => setProblem(messageOf(error))).finally(() => setBusy(false));
		};
		const others = senders.filter((key) => key !== owner);
		return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, SENDERS.byWord), others.length > 0 && /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, SENDERS.before(product)), /* @__PURE__ */ React.createElement(People, {
			keys: others,
			busy,
			remove
		}), /* @__PURE__ */ React.createElement(Problem, { text: problem }));
	}
	/** The owner's switch "Other people may talk to my agent", the people, and the connectors opened for them. What gives more is asked first, and Buzz signs for it; what takes away is done at once. */
	function OtherPeople({ call, pubkey, owner, product, others, onMachine }) {
		const [draft, setDraft] = React.useState("");
		const [asking, setAsking] = React.useState(void 0);
		const [busy, setBusy] = React.useState(false);
		const [problem, setProblem] = React.useState("");
		const change = (make) => {
			setBusy(true);
			setProblem("");
			call((token, api) => changeOthers(host, api, token, owner, pubkey, make)).then((machine) => {
				onMachine(machine);
				setAsking(void 0);
				setDraft("");
			}).catch((error) => setProblem(messageOf(error))).finally(() => setBusy(false));
		};
		const ask = () => {
			const person = personOf(others, owner, pubkey, draft);
			setProblem(person.ok ? "" : person.problem);
			if (person.ok) setAsking({
				what: "add",
				key: person.key
			});
		};
		const turnedOn = others.on || others.paused;
		if (!others.available && !turnedOn && others.people.length === 0) return null;
		const question = (text, yes, make) => /* @__PURE__ */ React.createElement("div", {
			role: "group",
			"aria-label": SENDERS.switch,
			"data-gp": "sender-ask"
		}, /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, text), /* @__PURE__ */ React.createElement("div", { className: "gp-row" }, /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "gp-button",
			"data-gp": "sender-yes",
			disabled: busy,
			onClick: () => change(asShown(others, make()))
		}, busy ? SENDERS.working : yes), /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "gp-button",
			"data-gp": "sender-no",
			disabled: busy,
			onClick: () => setAsking(void 0)
		}, SENDERS.no)));
		const connectors = turnedOn ? [.../* @__PURE__ */ new Set([...others.seen, ...others.open])] : others.open;
		const unguarded = others.on && !others.available && others.reason === "update";
		const shut = others.reason === null ? "" : SENDERS.why[others.reason];
		return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("h4", { className: "gp-subtitle" }, SENDERS.switch), /* @__PURE__ */ React.createElement("p", {
			className: "gp-hint",
			role: "status",
			"data-gp": "others-state"
		}, others.paused ? `${SENDERS.paused} ${shut}` : others.on ? SENDERS.on : others.available ? SENDERS.off : `${SENDERS.off} ${shut}`), /* @__PURE__ */ React.createElement("p", {
			className: "gp-hint",
			"data-gp": "others-meaning"
		}, SENDERS.meaning(product), " ", unguarded ? SENDERS.unguarded : SENDERS.limits), turnedOn ? /* @__PURE__ */ React.createElement("div", { className: "gp-row" }, /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "gp-button",
			"data-gp": "others-off",
			disabled: busy,
			onClick: () => change(turned(false))
		}, SENDERS.turnOff)) : asking?.what === "on" ? question(SENDERS.confirmOn(product, others), SENDERS.turnOnYes, () => turned(true)) : others.available && /* @__PURE__ */ React.createElement("div", { className: "gp-row" }, /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "gp-button",
			"data-gp": "others-on",
			disabled: busy,
			onClick: () => setAsking({ what: "on" })
		}, SENDERS.turnOn)), !turnedOn && others.people.length > 0 && /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, SENDERS.kept), turnedOn && others.people.length === 0 && /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, SENDERS.none), /* @__PURE__ */ React.createElement(People, {
			keys: others.people,
			busy,
			remove: (key) => change(withoutPerson(key))
		}), others.on && (asking?.what === "add" ? question(SENDERS.confirmAdd(asking.key, product, others.open), SENDERS.yes, () => withPerson(owner, pubkey, asking.key)) : /* @__PURE__ */ React.createElement("div", { className: "gp-row" }, /* @__PURE__ */ React.createElement("label", null, SENDERS.label, " ", /* @__PURE__ */ React.createElement("input", {
			type: "text",
			className: "gp-input",
			"data-gp": "sender-key",
			autoComplete: "off",
			spellCheck: false,
			value: draft,
			placeholder: SENDERS.placeholder,
			disabled: busy,
			onChange: (event) => setDraft(event.target.value)
		})), /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "gp-button",
			"data-gp": "sender-add",
			disabled: busy || draft.trim() === "",
			onClick: ask
		}, SENDERS.add))), (turnedOn || others.open.length > 0) && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("h4", { className: "gp-subtitle" }, SENDERS.connectors), connectors.length === 0 ? /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, SENDERS.noConnectors) : /* @__PURE__ */ React.createElement("ul", {
			className: "gp-hint",
			"data-gp": "others-connectors"
		}, connectors.map((name) => /* @__PURE__ */ React.createElement("li", { key: name }, connectorName(name), " ", others.open.includes(name) ? /* @__PURE__ */ React.createElement(React.Fragment, null, "(", SENDERS.opened, ")", " ", /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "gp-button",
			"data-gp": "connector-shut",
			disabled: busy,
			"aria-label": `${SENDERS.shut} ${connectorName(name)}`,
			onClick: () => change(withConnector(name, false))
		}, SENDERS.shut)) : others.on && /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "gp-button",
			"data-gp": "connector-open",
			disabled: busy,
			"aria-label": `${SENDERS.open}: ${connectorName(name)}`,
			onClick: () => setAsking({
				what: "open",
				name
			})
		}, SENDERS.open)))), asking?.what === "open" && question(SENDERS.confirmOpen(connectorName(asking.name)), SENDERS.openYes, () => withConnector(asking.name, true))), /* @__PURE__ */ React.createElement(Problem, { text: problem }));
	}
	function People({ keys, busy, remove }) {
		if (keys.length === 0) return null;
		return /* @__PURE__ */ React.createElement("ul", {
			className: "gp-hint",
			"data-gp": "senders-list"
		}, keys.map((key) => /* @__PURE__ */ React.createElement("li", { key }, /* @__PURE__ */ React.createElement("code", { title: key }, short(key)), " ", /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "gp-button",
			"data-gp": "sender-remove",
			disabled: busy,
			"aria-label": `${SENDERS.remove} ${short(key)}`,
			onClick: () => remove(key)
		}, SENDERS.remove))));
	}
	function Problem({ text }) {
		return text === "" ? null : /* @__PURE__ */ React.createElement("p", {
			className: "gp-hint gp-problem",
			role: "alert"
		}, text);
	}
	function Socials({ call, pubkey, started }) {
		const [platform, setPlatform] = React.useState("instagram");
		const [link, setLink] = React.useState(void 0);
		const [busy, setBusy] = React.useState(false);
		const [problem, setProblem] = React.useState("");
		const get = async () => {
			setBusy(true);
			setProblem("");
			setLink(void 0);
			try {
				setLink({
					platform,
					url: await call((token, api) => socialsLink(api, token, pubkey, platform))
				});
			} catch (error) {
				setProblem(messageOf(error));
			} finally {
				setBusy(false);
			}
		};
		return /* @__PURE__ */ React.createElement("section", {
			className: "gp-create",
			"aria-label": "Social accounts",
			"data-gp": "socials"
		}, /* @__PURE__ */ React.createElement("h3", { className: "gp-section-title" }, "Social accounts"), /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, "Connect the accounts the machine posts to. Each opens the platform’s own sign-in in your browser.", started ? "" : " The machine must be started first."), /* @__PURE__ */ React.createElement("div", { className: "gp-row" }, /* @__PURE__ */ React.createElement("select", {
			className: "gp-input gp-select",
			"aria-label": "Platform",
			value: platform,
			disabled: busy,
			onChange: (event) => setPlatform(event.target.value)
		}, PLATFORMS.map((p) => /* @__PURE__ */ React.createElement("option", {
			key: p,
			value: p
		}, PLATFORM_NAMES[p]))), /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "gp-button",
			disabled: busy,
			onClick: () => void get()
		}, busy ? "Asking…" : "Get the connect link")), link !== void 0 && /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, /* @__PURE__ */ React.createElement("a", {
			className: "gp-button",
			href: link.url,
			target: "_blank",
			rel: "noopener noreferrer"
		}, "Connect ", PLATFORM_NAMES[link.platform])), problem !== "" && /* @__PURE__ */ React.createElement("p", {
			className: "gp-hint gp-problem",
			role: "alert"
		}, problem));
	}
	function Videos({ call, pubkey, mediaOrigin }) {
		const [path, setPath] = React.useState("");
		const [busy, setBusy] = React.useState("");
		const [note, setNote] = React.useState("");
		const [problem, setProblem] = React.useState("");
		const [lists, setLists] = React.useState({
			raw: void 0,
			edited: void 0
		});
		const [links, setLinks] = React.useState({});
		const list = async () => {
			setProblem("");
			try {
				const next = {
					raw: [],
					edited: []
				};
				for (const folder of ["raw", "edited"]) {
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
				if (chosen !== void 0) setPath(chosen);
				else setNote("No file chosen. On a Mac the chooser opens here; elsewhere, paste the file's full path.");
			} finally {
				setBusy("");
			}
		};
		const upload = async () => {
			const file = path.trim();
			const name = safeName(file);
			if (file === "" || name === void 0) {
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
		const open = async (file) => {
			setProblem("");
			try {
				const link = await call((token, api) => mediaLink(api, token, pubkey, "get", file.key));
				setLinks((all) => ({
					...all,
					[file.key]: link.url
				}));
			} catch (error) {
				setProblem(messageOf(error));
			}
		};
		const rows = (folder, title, empty) => {
			const files = lists[folder];
			return /* @__PURE__ */ React.createElement("div", {
				className: "gp-create-fields",
				"data-gp": `files-${folder}`
			}, /* @__PURE__ */ React.createElement("h4", { className: "gp-subtitle" }, title), files === void 0 ? null : files.length === 0 ? /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, empty) : /* @__PURE__ */ React.createElement("ul", { className: "gp-files" }, files.map((file) => /* @__PURE__ */ React.createElement("li", {
				key: file.key,
				className: "gp-file"
			}, /* @__PURE__ */ React.createElement("span", { className: "gp-file-name" }, file.name), /* @__PURE__ */ React.createElement("span", { className: "gp-hint" }, sizeText(file.size)), links[file.key] !== void 0 ? /* @__PURE__ */ React.createElement("a", {
				className: "gp-button",
				href: links[file.key],
				target: "_blank",
				rel: "noopener noreferrer"
			}, "Open") : /* @__PURE__ */ React.createElement("button", {
				type: "button",
				className: "gp-button",
				onClick: () => void open(file)
			}, "Get link")))));
		};
		return /* @__PURE__ */ React.createElement("section", {
			className: "gp-create",
			"aria-label": "Videos",
			"data-gp": "videos"
		}, /* @__PURE__ */ React.createElement("h3", { className: "gp-section-title" }, "Videos"), /* @__PURE__ */ React.createElement("p", { className: "gp-hint" }, "Upload your footage; the machine cuts reels from it and puts them under Reels."), /* @__PURE__ */ React.createElement("div", { className: "gp-row" }, /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "gp-button",
			disabled: busy !== "",
			onClick: () => void pick()
		}, busy === "pick" ? "Choosing…" : "Choose a video…")), /* @__PURE__ */ React.createElement("div", { className: "gp-row" }, /* @__PURE__ */ React.createElement("input", {
			className: "gp-input gp-grow",
			type: "text",
			autoComplete: "off",
			spellCheck: false,
			"aria-label": "Video file path",
			placeholder: "/Users/you/Movies/clip.mp4",
			value: path,
			disabled: busy !== "",
			onChange: (event) => setPath(event.target.value),
			onKeyDown: (event) => {
				if (event.key === "Enter") {
					event.preventDefault();
					upload();
				}
			}
		}), /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "gp-button",
			disabled: busy !== "" || path.trim() === "",
			onClick: () => void upload()
		}, busy === "upload" ? "Uploading…" : "Upload")), note !== "" && /* @__PURE__ */ React.createElement("p", {
			className: "gp-hint",
			role: "status"
		}, note), problem !== "" && /* @__PURE__ */ React.createElement("p", {
			className: "gp-hint gp-problem",
			role: "alert"
		}, problem), /* @__PURE__ */ React.createElement("div", { className: "gp-row" }, /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "gp-button",
			disabled: busy === "upload",
			onClick: () => void list()
		}, lists.raw === void 0 ? "Show videos" : "Refresh videos")), rows("raw", "Your footage", "No footage yet."), rows("edited", "Reels", "No reels yet."));
	}
}
// src/ui/create-styles.ts
var CREATE_CSS = `
.gp-create {
  --gp-ink: var(--text-standard, #e9eef4);
  --gp-muted: var(--text-metadata, #8290a0);
  --gp-line: var(--border-standard, #2b333d);
  --gp-focus: var(--border-focus, var(--accent-9, #4f9cf9));
  --gp-hover: var(--affordance-row-hover, rgba(128, 140, 160, 0.14));
  display: flex; flex-direction: column; gap: 10px; min-width: 0; color: var(--gp-ink); font-size: 13px; line-height: 1.45;
}
.gp-root.gp-in-tab { height: auto; background: transparent; gap: 14px; padding: 0 0 16px; }
.gp-in-tab .gp-create { padding: 18px 20px; border: 1px solid var(--gp-line); border-radius: 4px; background: var(--gp-card, transparent); }
.gp-create *, .gp-create *::before, .gp-create *::after { box-sizing: border-box; }
.gp-create :focus-visible { outline: 2px solid var(--gp-focus); outline-offset: 2px; }
.gp-create-group { margin: 0; padding: 10px 0 0; border: 0; border-top: 1px solid var(--gp-line); min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.gp-create-group legend { padding: 0 6px 0 0; font-weight: 600; }
.gp-create-fields { display: flex; flex-direction: column; gap: 6px; }
.gp-choice { display: flex; align-items: center; gap: 8px; cursor: pointer; }
.gp-choice[aria-disabled="true"] { opacity: 0.6; cursor: default; }
.gp-hint { margin: 0; color: var(--gp-muted); overflow-wrap: anywhere; }
.gp-choice + .gp-detail { margin: -2px 0 4px 24px; font-size: 12px; }
.gp-question { margin: 0; font-weight: 500; overflow-wrap: anywhere; }
.gp-input { width: 100%; min-width: 0; height: 30px; padding: 0 8px; border: 1px solid var(--gp-line); border-radius: 4px; background: transparent; color: inherit; font: inherit; }
.gp-create code { font-family: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace; overflow-wrap: anywhere; }
.gp-steps { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 4px; }
.gp-step { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; }
.gp-step[data-state="waiting"], .gp-step[data-state="skipped"] { color: var(--gp-muted); }
.gp-mark { width: 1.2em; text-align: center; flex: none; }
.gp-step-state, .gp-step-note { color: var(--gp-muted); font-size: 12px; overflow-wrap: anywhere; min-width: 0; }
.gp-login, .gp-refused { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border: 1px solid var(--gp-line); border-radius: 4px; }
.gp-address { margin: 0; overflow-wrap: anywhere; }
.gp-guide { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.gp-guide a { color: inherit; text-decoration: underline; }
.gp-way { display: flex; flex-direction: column; gap: 8px; min-width: 0; padding-top: 12px; border-top: 1px solid var(--gp-line); }
.gp-way h4 { margin: 0; font-size: 13px; font-weight: 600; }
.gp-way ol { margin: 0; padding-left: 20px; list-style: decimal outside; display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.gp-way li { min-width: 0; }
.gp-way li > * + * { margin-top: 6px; }
.gp-way p { margin: 0; overflow-wrap: anywhere; }
.gp-os { color: var(--gp-muted); font-size: 12px; }
.gp-refusal { display: flex; flex-direction: column; gap: 4px; }
.gp-way .gp-input { max-width: 100%; }
.gp-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.gp-create .gp-button { display: inline-flex; align-items: center; height: 28px; padding: 0 12px; border: 1px solid var(--gp-line); border-radius: 4px;
  background: transparent; color: var(--gp-ink); font: inherit; font-weight: 500; cursor: pointer; }
.gp-create .gp-button:hover:not(:disabled) { background: var(--gp-hover); }
.gp-create .gp-button:disabled { opacity: 0.5; cursor: default; }
.gp-create a.gp-button { text-decoration: none; }
.gp-grow { flex: 1 1 220px; }
.gp-select { width: auto; flex: none; }
.gp-problem { color: var(--text-danger, var(--gp-ink)); }
.gp-section-title { margin: 0; font-size: 13px; font-weight: 600; }
.gp-subtitle { margin: 6px 0 0; font-size: 12px; font-weight: 600; color: var(--gp-muted); }
.gp-files { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 4px; }
.gp-file { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; min-width: 0; }
.gp-file-name { overflow-wrap: anywhere; min-width: 0; }

/* The create form's own card, in the product's brand (its design system's colours and type, copied, and its wordmark as it is): a dark card in
   either theme, so it reads the same in Buzz's light and dark modes. Buzz's own harness control stays outside it, on Buzz's surface. Fonts are
   named, never fetched: a computer without Chakra Petch or Share Tech Mono shows the next font of each stack. */
.gp-brand-card {
  --mt-void: #06060a; --mt-surface: #0a0a0f; --mt-gun: #12161c; --mt-rule: #1e242c; --mt-rule-2: #2b333d;
  --mt-fg: #e9eef4; --mt-fg-2: #a7b2be; --mt-fg-3: #8290a0;
  --mt-cyan: #00d4ff; --mt-cyan-bright: #4aeaff; --mt-cyan-wash: rgba(0, 212, 255, 0.07); --mt-cyan-line: rgba(0, 212, 255, 0.32); --mt-bad: #ff6b5e;
  --mt-display: "Chakra Petch", "Segoe UI", Helvetica, sans-serif;
  --mt-mono: "Share Tech Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  --gp-ink: var(--mt-fg); --gp-muted: var(--mt-fg-2); --gp-line: var(--mt-rule-2); --gp-focus: var(--mt-cyan); --gp-hover: var(--mt-cyan-wash);
  display: flex; flex-direction: column; gap: 12px; min-width: 0; padding: 16px 18px 18px; border: 1px solid var(--mt-rule); border-radius: 4px;
  background: var(--mt-void); color: var(--mt-fg);
}
.gp-brand-card .gp-brand { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; padding-bottom: 12px; border-bottom: 1px solid var(--mt-cyan-line); }
.gp-brand-card .gp-wordmark { display: block; line-height: 0; }
.gp-brand-card .gp-wordmark svg { display: block; height: 18px; width: auto; max-width: 100%; }
.gp-brand-card .gp-brand-line { font-family: var(--mt-mono); font-size: 11px; letter-spacing: 0.16em; color: var(--mt-cyan); }
.gp-brand-card .gp-create-group { padding-top: 12px; border-top-color: var(--mt-rule); gap: 8px; }
.gp-brand-card .gp-create-group legend { font-family: var(--mt-mono); font-weight: 400; font-size: 11px; letter-spacing: 0.12em; text-transform: uppercase; color: var(--mt-fg-3); padding-bottom: 2px; }
.gp-brand-card .gp-question { font-family: var(--mt-display); font-weight: 600; letter-spacing: 0.01em; }
.gp-brand-card .gp-choice { padding: 8px 10px; border: 1px solid var(--mt-rule); border-radius: 3px; background: var(--mt-surface); transition: border-color 120ms ease, background-color 120ms ease; }
.gp-brand-card .gp-choice:hover { border-color: var(--mt-cyan-line); }
.gp-brand-card .gp-choice:has(input:checked) { border-color: var(--mt-cyan); background: var(--mt-cyan-wash); }
.gp-brand-card .gp-choice:has(input:checked) > span { color: var(--mt-fg); }
.gp-brand-card .gp-choice > span { font-family: var(--mt-display); font-weight: 500; letter-spacing: 0.02em; }
.gp-brand-card .gp-choice + .gp-detail { margin: -4px 0 4px 12px; color: var(--mt-fg-2); }
.gp-brand-card input[type="radio"], .gp-brand-card input[type="checkbox"] { accent-color: var(--mt-cyan); }
.gp-brand-card .gp-input { height: 32px; background: var(--mt-gun); border-color: var(--mt-rule-2); color: var(--mt-fg); font-family: var(--mt-mono); }
.gp-brand-card .gp-input:focus { border-color: var(--mt-cyan); outline: none; box-shadow: 0 0 0 1px var(--mt-cyan-line); }
.gp-brand-card .gp-button { border-color: var(--mt-cyan-line); color: var(--mt-cyan-bright); font-family: var(--mt-display); font-weight: 600; letter-spacing: 0.04em; }
.gp-brand-card .gp-button:hover:not(:disabled) { background: var(--mt-cyan-wash); border-color: var(--mt-cyan); }
.gp-brand-card a { color: var(--mt-cyan); }
.gp-brand-card code { color: var(--mt-cyan-bright); font-family: var(--mt-mono); }
.gp-brand-card .gp-problem { color: var(--mt-bad); }
.gp-brand-card .gp-login, .gp-brand-card .gp-refused { border-color: var(--mt-rule-2); background: var(--mt-surface); }
@media (prefers-reduced-motion: reduce) { .gp-brand-card .gp-choice { transition: none; } }
/* The waking animation (src/ui/Waking.tsx): the brand card's colours and type, a bar that scans and dots that count while the machine comes
   up, a steady glow once it is online. With reduced motion on, nothing moves: the bar is whole and the dots are still. */
.gp-waking {
  --mt-void: #06060a; --mt-rule: #1e242c; --mt-fg: #e9eef4; --mt-cyan: #00d4ff; --mt-cyan-line: rgba(0, 212, 255, 0.32);
  --mt-display: "Chakra Petch", "Segoe UI", Helvetica, sans-serif;
  --mt-mono: "Share Tech Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  display: flex; flex-direction: column; gap: 6px; min-width: 0; padding: 14px 18px; border: 1px solid var(--mt-rule); border-radius: 4px;
  background: var(--mt-void); color: var(--mt-fg);
}
.gp-waking-title { font-family: var(--mt-display); font-weight: 600; font-size: 18px; letter-spacing: 0.08em; color: var(--mt-cyan); }
.gp-waking-line { font-family: var(--mt-mono); font-size: 12px; letter-spacing: 0.16em; }
.gp-waking-dots::after { content: ""; display: inline-block; width: 3ch; text-align: left; animation: gp-waking-dots 1.2s steps(4, end) infinite; }
.gp-waking-bar { position: relative; display: block; height: 3px; overflow: hidden; background: var(--mt-rule); }
.gp-waking-bar > span { position: absolute; top: 0; bottom: 0; left: 0; width: 18%; background: var(--mt-cyan); animation: gp-waking-scan 1.3s ease-in-out infinite alternate; }
.gp-waking[data-phase="online"] .gp-waking-bar > span { width: 100%; animation: gp-waking-glow 1.6s ease-in-out infinite alternate; }
@keyframes gp-waking-scan { from { left: 0; } to { left: 82%; } }
@keyframes gp-waking-glow { from { opacity: 1; } to { opacity: 0.6; } }
@keyframes gp-waking-dots { 0% { content: ""; } 25% { content: "."; } 50% { content: ".."; } 75% { content: "..."; } }
@media (prefers-reduced-motion: reduce) {
  .gp-waking-bar > span, .gp-waking[data-phase="online"] .gp-waking-bar > span { animation: none; width: 100%; left: 0; opacity: 1; }
  .gp-waking-dots::after { animation: none; content: "..."; }
}
`;
// src/ui/icons.ts
/**
* The page's entry in navigation and search: a ghost. It is one shape in one colour on purpose: Buzz draws a page's icon as an `<img>`,
* which cannot take the theme's colour, so `CSS` (ui/styles) paints this shape in the entry's own text colour instead and uses this
* image only as the mask. The eyes are holes in the shape (even-odd), so they show the entry's background.
*/
var PAGE_ICON = "data:image/svg+xml," + encodeURIComponent("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill-rule=\"evenodd\" d=\"M12 3a7 7 0 0 0-7 7v10.5l2.33-1.75L9.67 20.5 12 18.75l2.33 1.75 2.34-1.75L19 20.5V10a7 7 0 0 0-7-7zM9.5 9.3a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4zm5 0a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4z\"/></svg>");
// src/ui/styles.ts
var CSS = `
/* [DOM] The page's entry in navigation and search. The host draws its icon as an <img> of PAGE_ICON, which cannot follow the theme, so
   paint the same shape in the entry's text colour (a mask) and move the image's own pixels out of its box. It matches only an <img>
   whose src is exactly PAGE_ICON, so no other icon is touched. If a later host draws the icon some other way this stops matching and the
   icon is simply the plain black one. */
img[src="${PAGE_ICON}"] {
  background-color: currentColor;
  -webkit-mask: url("${PAGE_ICON}") center / contain no-repeat;
  mask: url("${PAGE_ICON}") center / contain no-repeat;
  object-position: 999px 0;
}
.gp-root {
  --gp-ink: var(--text-standard, #e9eef4);
  --gp-muted: var(--text-metadata, #8290a0);
  --gp-bg: var(--surface-base, #0b0d11);
  --gp-card: var(--surface-panel, #12161c);
  --gp-line: var(--border-standard, #2b333d);
  --gp-focus: var(--border-focus, var(--accent-9, #4f9cf9));
  --gp-hover: var(--affordance-row-hover, rgba(128, 140, 160, 0.14));
  display: flex; flex-direction: column; height: 100%; min-height: 0; min-width: 0;
  background: var(--gp-bg); color: var(--gp-ink); font-size: 13px; line-height: 1.45;
}
.gp-root *, .gp-root *::before, .gp-root *::after { box-sizing: border-box; }
.gp-root :focus-visible { outline: 2px solid var(--gp-focus); outline-offset: 2px; }
.gp-bar { display: flex; align-items: center; flex: none; min-height: 44px; padding: 6px 16px; border-bottom: 1px solid var(--gp-line); }
.gp-title { margin: 0; font-size: 13px; font-weight: 600; letter-spacing: 0.04em; overflow-wrap: anywhere; }
.gp-body { flex: 1; min-height: 0; overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 14px; }
.gp-panel { max-width: 560px; padding: 18px 20px; border: 1px solid var(--gp-line); border-radius: 4px; background: var(--gp-card);
  display: flex; flex-direction: column; align-items: flex-start; gap: 10px; }
.gp-panel h2 { margin: 0; font-size: 13px; letter-spacing: 0.06em; text-transform: uppercase; font-weight: 600; }
.gp-status { margin: 0; font-size: 15px; font-weight: 500; overflow-wrap: anywhere; }
.gp-facts { margin: 0; display: grid; grid-template-columns: max-content 1fr; gap: 4px 12px; }
.gp-facts dt { color: var(--gp-muted); }
.gp-facts dd { margin: 0; font-family: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace; overflow-wrap: anywhere; }
.gp-note { margin: 0; max-width: 560px; color: var(--gp-muted); }
.gp-button { display: inline-flex; align-items: center; height: 28px; padding: 0 12px; border: 1px solid var(--gp-line); border-radius: 4px;
  background: transparent; color: var(--gp-ink); font: inherit; font-weight: 500; cursor: pointer; }
.gp-button:hover:not(:disabled) { background: var(--gp-hover); }
.gp-button:disabled { opacity: 0.5; cursor: default; }
.gp-form { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; width: 100%; }
.gp-input { width: 100%; max-width: 320px; height: 28px; padding: 0 8px; border: 1px solid var(--gp-line); border-radius: 4px;
  background: transparent; color: var(--gp-ink); font: inherit; font-family: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace; }
.gp-buttons { display: flex; flex-wrap: wrap; gap: 8px; }
.gp-problem { color: var(--text-danger, var(--gp-ink)); overflow-wrap: anywhere; }
.gp-agent p { margin: 0; overflow-wrap: anywhere; }
.gp-agent h2 { text-transform: none; letter-spacing: 0.02em; }
.gp-agent .gp-facts dd { font-family: inherit; }
.gp-agent .gp-facts dd.gp-mono { font-family: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace; }
.gp-refused { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; padding: 10px 12px; border: 1px solid var(--gp-line);
  border-radius: 4px; width: 100%; }
.gp-label { color: var(--gp-muted); }
.gp-steps { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; width: 100%; }
.gp-steps ol { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 8px; width: 100%; }
.gp-copy { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.gp-code { font-family: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace; overflow-wrap: anywhere; user-select: all;
  padding: 2px 6px; border: 1px solid var(--gp-line); border-radius: 4px; }
`;
// src/ui/Page.tsx
function createPage(host) {
	const StatusScreen = createStatusScreen(host);
	return function GhostProtocolPage() {
		const [state, setState] = React.useState({ state: "checking" });
		const [round, setRound] = React.useState(0);
		React.useEffect(() => {
			const abort = new AbortController();
			setState({ state: "checking" });
			checkDocker(host, abort.signal).then((check) => {
				if (check && !abort.signal.aborted) setState(check);
			});
			return () => abort.abort();
		}, [round]);
		const [typed, setTyped] = React.useState("");
		const [shown, setShown] = React.useState();
		const [rejected, setRejected] = React.useState(false);
		const show = () => {
			const slug = slugOf(typed);
			setRejected(slug === void 0);
			if (slug !== void 0) setShown(slug);
		};
		const failed = state.state === "unavailable" || state.state === "unsupported";
		return /* @__PURE__ */ React.createElement("div", { className: "gp-root" }, /* @__PURE__ */ React.createElement("header", { className: "gp-bar" }, /* @__PURE__ */ React.createElement("h1", { className: "gp-title" }, "GHOST Protocol")), /* @__PURE__ */ React.createElement("div", { className: "gp-body" }, /* @__PURE__ */ React.createElement("section", {
			className: "gp-panel",
			"aria-labelledby": "gp-docker"
		}, /* @__PURE__ */ React.createElement("h2", { id: "gp-docker" }, "Docker"), /* @__PURE__ */ React.createElement("p", {
			className: "gp-status",
			role: failed ? "alert" : "status"
		}, textOf(state.state)), state.state === "ready" && /* @__PURE__ */ React.createElement("dl", { className: "gp-facts" }, /* @__PURE__ */ React.createElement("dt", null, "Docker version"), /* @__PURE__ */ React.createElement("dd", null, state.version)), /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "gp-button",
			disabled: state.state === "checking",
			onClick: () => setRound((n) => n + 1)
		}, "Check again")), /* @__PURE__ */ React.createElement("section", {
			className: "gp-panel",
			"aria-labelledby": "gp-agent-form"
		}, /* @__PURE__ */ React.createElement("h2", { id: "gp-agent-form" }, "Agent"), /* @__PURE__ */ React.createElement("form", {
			className: "gp-form",
			onSubmit: (event) => {
				event.preventDefault();
				show();
			}
		}, /* @__PURE__ */ React.createElement("label", { htmlFor: "gp-slug" }, WORDS$1.slugLabel), /* @__PURE__ */ React.createElement("input", {
			id: "gp-slug",
			className: "gp-input",
			type: "text",
			value: typed,
			autoComplete: "off",
			spellCheck: false,
			maxLength: 80,
			"aria-invalid": rejected,
			"aria-describedby": "gp-slug-help",
			onChange: (event) => setTyped(event.target.value)
		}), /* @__PURE__ */ React.createElement("p", {
			id: "gp-slug-help",
			className: "gp-note"
		}, WORDS$1.slugHelp), rejected && /* @__PURE__ */ React.createElement("p", {
			className: "gp-problem",
			role: "alert"
		}, WORDS$1.slugBad), /* @__PURE__ */ React.createElement("button", {
			type: "submit",
			className: "gp-button"
		}, WORDS$1.show))), shown !== void 0 && /* @__PURE__ */ React.createElement(StatusScreen, {
			key: shown,
			slug: shown
		}), /* @__PURE__ */ React.createElement("p", { className: "gp-note" }, "GHOST Protocol runs as a container in Docker on this computer. This page checks Docker and shows an agent's status.")));
	};
}
// src/bridge/type.ts
var BRIDGE_TYPE_ID = "desktop-key";
var HEX64 = /^[0-9a-f]{64}$/;
/** The thread root an event replies to, read from its NIP-10 `e` tags as GHOST Protocol's channel reads it; undefined at the top level. */
function threadOf(event) {
	let root;
	let reply;
	for (const t of event.tags) {
		if (t[0] !== "e" || typeof t[1] !== "string" || !HEX64.test(t[1])) continue;
		if (t[3] === "root") root = t[1];
		else if (t[3] === "reply") reply = t[1];
	}
	return reply ? root ?? reply : void 0;
}
/** What a thread can start with: every kind Buzz shows as a row in a channel, and a forum's posts and comments. Asked for with the root's id, because a relay can search for seconds for an id asked for alone. */
var ROOT_KINDS = [
	9,
	40002,
	40008,
	40099,
	45001,
	45003,
	48100,
	48103
];
/** The messages of a thread the agent may read, for the delivery's thread context; undefined when they could not be read. */
async function threadEvents(delivery, root) {
	try {
		return await delivery.agent.query([{
			ids: [root],
			kinds: ROOT_KINDS
		}, {
			kinds: [9],
			"#e": [root],
			limit: 200
		}]);
	} catch {
		return;
	}
}
/** One delivery for the agent: a mention or DM Desktop admits, with its thread; anything else is declined. */
async function handle(deps, delivery) {
	const event = delivery.trigger.event;
	if (delivery.trigger.type !== "mention" || event === void 0 || !deps.harness) return delivery.ignored?.();
	const conversation = await deps.harness.conversation(delivery, "thread");
	if (conversation === void 0) return delivery.ignored?.();
	const root = threadOf(event);
	const context = root === void 0 ? void 0 : await threadEvents(delivery, root);
	if (!deps.deliver(delivery.agent.pubkey, {
		id: event.id,
		event,
		...context === void 0 ? {} : { context },
		...conversation.where === "DM" ? { dm: true } : {}
	})) delivery.ignored?.();
}
function bridgeAgentType(deps) {
	return {
		id: BRIDGE_TYPE_ID,
		title: "Megatech, key in Buzz",
		description: "Your GHOST Protocol agent in Docker on this computer, for a community that requires your organization's sign-in. Buzz holds its key, so it works only while Buzz is open, and it answers mentions and direct messages only.",
		defaults: () => ({ config: {} }),
		summary: () => "On this computer, key in Buzz",
		run: (delivery) => handle(deps, delivery),
		timeoutMs: 6e4
	};
}
/** The JSON-RPC methods carried to Desktop: MCP's handshake, the tools, and the notifications. */
var MCP_METHODS = Object.freeze([
	"initialize",
	"notifications/initialized",
	"ping",
	"tools/list",
	"tools/call",
	"notifications/cancelled"
]);
Object.freeze([
	"agent_create",
	"agent_update",
	"self_handoff",
	"solo_worker_archive",
	"solo_worker_connections",
	"solo_worker_create",
	"solo_worker_list",
	"solo_worker_read",
	"solo_worker_readiness",
	"solo_worker_send",
	"solo_worker_stop",
	"team_update"
]);
/**
* GHOST Protocol's Buzz tools, the only ones an agent reaches through the bridge: those of the buzz-mcp its image builds (block/buzz-app
* v1.0.9: src/buzz-mcp/tools.ts `TOOLS` and src/buzz-mcp/solo-worker.ts `SOLO_WORKER_TOOLS`), less BRIDGE_EXCLUDED. The image keeps the
* same lists (adapters/buzz/src/bridge-tools.mjs, held to its pinned buzz-mcp.tools by a test); this one decides.
*/
var GP_TOOLS = Object.freeze([
	"agent_read",
	"agent_types",
	"buzz_help",
	"canvas_get",
	"canvas_history",
	"canvas_restore",
	"canvas_set",
	"channel_archive",
	"channel_create",
	"channel_delete",
	"channel_get",
	"channel_join",
	"channel_leave",
	"channel_list",
	"channel_move",
	"channel_unarchive",
	"channel_update",
	"delete",
	"dm",
	"edit",
	"media_get",
	"member_add",
	"member_list",
	"member_remove",
	"mem_get",
	"mem_rm",
	"mem_set",
	"notes_get",
	"notes_rm",
	"notes_set",
	"pin",
	"react",
	"read",
	"reply_in_subthread",
	"repo",
	"search",
	"send",
	"tabs",
	"team_read",
	"users",
	"workspace_list"
]);
var TOOLS = new Set(GP_TOOLS);
var toolAllowed = (name) => typeof name === "string" && TOOLS.has(name);
var ID = /^[A-Za-z0-9._:-]{1,64}$/;
var isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
var rpcId = (m) => {
	const id = m.id;
	return typeof id === "string" || typeof id === "number" || id === null ? id : void 0;
};
/** The answer to a refused message: a tool error for a tool call, which the agent reads, a JSON-RPC error otherwise. */
function refused(m, why) {
	const id = rpcId(m);
	if (id === void 0 || id === null) return void 0;
	if (m.method === "tools/call") return {
		jsonrpc: "2.0",
		id,
		result: {
			content: [{
				type: "text",
				text: why
			}],
			isError: true
		}
	};
	return {
		jsonrpc: "2.0",
		id,
		error: {
			code: -32601,
			message: why
		}
	};
}
/** Judges one line from the container. */
function judgeLine(text) {
	let v;
	try {
		v = JSON.parse(text);
	} catch {
		return {
			kind: "drop",
			why: "not JSON"
		};
	}
	if (!isObject(v)) return {
		kind: "drop",
		why: "not an object"
	};
	if (v.t === "hello") return v.v === 1 ? { kind: "hello" } : {
		kind: "drop",
		why: "another bridge version"
	};
	if (v.t !== "mcp") return {
		kind: "drop",
		why: "unknown type"
	};
	if (typeof v.id !== "string" || !ID.test(v.id)) return {
		kind: "drop",
		why: "no id"
	};
	const m = v.message;
	if (!isObject(m) || m.jsonrpc !== "2.0" || typeof m.method !== "string") return {
		kind: "drop",
		why: "not JSON-RPC"
	};
	if (m.id !== void 0 && rpcId(m) === void 0) return {
		kind: "drop",
		why: "a JSON-RPC id that is neither a string nor a number"
	};
	if (!MCP_METHODS.includes(m.method)) {
		const why = `the method ${m.method.slice(0, 60)} is not carried to Buzz Desktop`;
		return {
			kind: "refuse",
			id: v.id,
			answer: refused(m, why),
			why
		};
	}
	if (m.method === "tools/call") {
		const name = isObject(m.params) ? m.params.name : void 0;
		if (!toolAllowed(name)) {
			const why = `no Buzz tool named ${String(name).slice(0, 60)} here: a GHOST Protocol agent has only its own Buzz tools`;
			return {
				kind: "refuse",
				id: v.id,
				answer: refused(m, why),
				why
			};
		}
	}
	return {
		kind: "ask",
		id: v.id,
		message: m
	};
}
/** Desktop's answer, as it goes back: with the request's own JSON-RPC id, and for `tools/list`, only GP_TOOLS. */
function answerFor(message, reply) {
	const out = isObject(reply) ? { ...reply } : { error: {
		code: -32603,
		message: "Buzz Desktop gave no answer"
	} };
	out.jsonrpc = "2.0";
	out.id = message.id ?? null;
	if (message.method === "tools/list" && isObject(out.result) && Array.isArray(out.result.tools)) out.result = {
		...out.result,
		tools: out.result.tools.filter((t) => isObject(t) && toolAllowed(t.name))
	};
	return out;
}
/** A failed answer from Desktop's handler (it threw): the agent reads the error's words. */
function failureFor(message, error) {
	if (message.id === void 0 || message.id === null) return void 0;
	const text = error instanceof Error ? error.message : "Buzz Desktop could not do that";
	if (message.method === "tools/call") return {
		jsonrpc: "2.0",
		id: message.id,
		result: {
			content: [{
				type: "text",
				text: text.slice(0, 2e3)
			}],
			isError: true
		}
	};
	return {
		jsonrpc: "2.0",
		id: message.id,
		error: {
			code: -32603,
			message: text.slice(0, 2e3)
		}
	};
}
/** One line to write. */
var line = (value) => `${JSON.stringify(value)}\n`;
// src/bridge/link.ts
/** Deliveries kept while the bridge is not up, oldest dropped first: the hub in the container keeps more. */
var HELD_MAX = 20;
var BACKOFF = [
	1e3,
	2e3,
	5e3,
	1e4,
	3e4
];
var encoder = new TextEncoder();
function startLink(d) {
	const setTimer = d.setTimer ?? ((f, ms) => setTimeout(f, ms));
	const clearTimer = d.clearTimer ?? ((t) => clearTimeout(t));
	const backoff = d.backoffMs ?? BACKOFF;
	const note = d.note ?? (() => {});
	let proc;
	let wanted = true;
	let tries = 0;
	let timer;
	let inFlight = 0;
	const held = [];
	let refusal;
	const write = (p, text) => {
		p.write(text).catch(() => note("a write to the bridge failed"));
	};
	const answer = async (p, id, message) => {
		const notification = message.id === void 0 || message.id === null;
		if (!notification && inFlight >= 8) {
			note("refused: too many requests at once");
			write(p, line({
				t: "mcp-reply",
				id,
				message: {
					jsonrpc: "2.0",
					id: message.id,
					error: {
						code: -32e3,
						message: "too many Buzz requests at once; try again"
					}
				}
			}));
			return;
		}
		const tools = d.tools();
		if (!tools) {
			if (!notification) write(p, line({
				t: "mcp-reply",
				id,
				message: {
					jsonrpc: "2.0",
					id: message.id,
					error: {
						code: -32e3,
						message: "Buzz Desktop does not run this agent now"
					}
				}
			}));
			return;
		}
		if (!notification) inFlight++;
		try {
			const reply = await tools(message);
			refusal = void 0;
			if (!notification) write(p, line({
				t: "mcp-reply",
				id,
				message: answerFor(message, reply)
			}));
		} catch (error) {
			refusal = error instanceof Error ? error.message.slice(0, 300) : "Buzz Desktop could not act for the agent";
			const failed = failureFor(message, error);
			if (failed) write(p, line({
				t: "mcp-reply",
				id,
				message: failed
			}));
		} finally {
			if (!notification) inFlight--;
		}
	};
	const take = (p, text) => {
		const judged = judgeLine(text);
		switch (judged.kind) {
			case "hello": return;
			case "drop": return note(`dropped: ${judged.why}`);
			case "refuse":
				note("refused: a method or tool off the list");
				if (judged.answer) write(p, line({
					t: "mcp-reply",
					id: judged.id,
					message: judged.answer
				}));
				return;
			case "ask":
				answer(p, judged.id, judged.message);
				return;
		}
	};
	const again = () => {
		if (!wanted || timer !== void 0) return;
		const wait = backoff[Math.min(tries++, backoff.length - 1)] ?? 3e4;
		timer = setTimer(() => {
			timer = void 0;
			open();
		}, wait);
	};
	const open = async () => {
		if (!wanted || proc) return;
		let pending = "";
		let size = 0;
		let p;
		try {
			p = await d.start(d.call, {
				onStdout: (data) => {
					let rest = data;
					for (;;) {
						const nl = rest.indexOf("\n");
						if (nl < 0) {
							pending += rest;
							size += encoder.encode(rest).length;
							if (size > 1048576) {
								note("dropped: a line over the size cap; the bridge starts again");
								pending = "";
								size = 0;
								p.kill();
							}
							return;
						}
						const text = pending + rest.slice(0, nl);
						rest = rest.slice(nl + 1);
						pending = "";
						size = 0;
						if (encoder.encode(text).length > 1048576) note("dropped: a line over the size cap");
						else if (text.trim() !== "") take(p, text);
					}
				},
				onStderr: () => {}
			});
		} catch {
			again();
			return;
		}
		if (!wanted) {
			p.kill();
			return;
		}
		proc = p;
		tries = 0;
		write(p, line({
			t: "hello",
			v: 1,
			agent: d.agent,
			relay: d.relay
		}));
		for (const text of held.splice(0)) write(p, text);
		p.exited.then(() => {
			if (proc === p) proc = void 0;
			again();
		});
	};
	open();
	return {
		deliver(delivery) {
			const text = line({
				...delivery,
				t: "delivery"
			});
			if (proc) return write(proc, text);
			held.push(text);
			if (held.length > HELD_MAX) {
				held.shift();
				note("dropped: a delivery while the bridge was down");
			}
		},
		up: () => proc !== void 0,
		refusal: () => refusal,
		async stop() {
			wanted = false;
			if (timer !== void 0) clearTimer(timer);
			timer = void 0;
			const p = proc;
			proc = void 0;
			if (p) {
				await p.end().catch(() => {});
				await p.kill().catch(() => {});
			}
		}
	};
}
// src/bridge/keeper.ts
/** The slug of an agent of this type: its name's, and the start of its key, so two agents of one name never share a container. */
function bridgedSlug(agent) {
	const base = slugFromName(agent.name);
	return base === void 0 ? void 0 : `${base}-${agent.pubkey.slice(0, 8)}`;
}
function startKeeper(d) {
	const type = `${d.pluginId}/${BRIDGE_TYPE_ID}`;
	const links = /* @__PURE__ */ new Map();
	const making = /* @__PURE__ */ new Map();
	const problems = /* @__PURE__ */ new Map();
	const RETRY_MS = 6e4;
	const failed = (pubkey, text) => problems.set(pubkey, {
		text,
		at: Date.now()
	});
	const tools = /* @__PURE__ */ new Map();
	const retiring = /* @__PURE__ */ new Map();
	const removing = /* @__PURE__ */ new Set();
	const timers = /* @__PURE__ */ new Set();
	const setTimer = d.setTimer ?? ((f, ms) => setTimeout(f, ms));
	const clearTimer = d.clearTimer ?? ((t) => clearTimeout(t));
	let stopped = false;
	const toolsOf = (agent) => {
		const handle = d.agents.handle?.(agent.key);
		if (!handle || !d.agents.harness) return void 0;
		const kept = tools.get(agent.pubkey);
		if (kept?.handle === handle) return kept.mcp;
		const mcp = d.agents.harness.tools(handle);
		tools.set(agent.pubkey, {
			handle,
			mcp
		});
		return mcp;
	};
	const make = async (agent) => {
		const slug = d.book.get(agent.pubkey) ?? bridgedSlug(agent);
		if (slug === void 0) return void failed(agent.pubkey, "Give the agent a name with at least one letter or number, as docker names are made of them.");
		const controller = new AbortController();
		making.set(agent.pubkey, controller);
		try {
			const flow = d.flow();
			await provisionBridged(flow, {
				slug,
				name: agent.name,
				community: agent.relay,
				owner: agent.owner,
				pubkey: agent.pubkey,
				signal: controller.signal
			});
			d.book.set(agent.pubkey, slug);
			problems.delete(agent.pubkey);
			if (controller.signal.aborted) return;
			links.set(agent.pubkey, startLink({
				start: flow.start,
				call: commands$1.bridge(slug),
				agent: agent.pubkey,
				relay: agent.relay,
				tools: () => toolsOf(agent),
				note: d.note
			}));
		} catch (error) {
			failed(agent.pubkey, error instanceof CreateError ? error.message : "GHOST Protocol could not start the agent.");
		} finally {
			making.delete(agent.pubkey);
		}
	};
	const isRunning = (pubkey) => {
		const snapshot = d.agents.snapshot?.();
		return snapshot === void 0 || snapshot.status !== "ready" || snapshot.running.some((a) => a.pubkey === pubkey && !a.deleting);
	};
	const removeNow = async (pubkey) => {
		if (isRunning(pubkey)) return "running";
		const slug = d.book.get(pubkey);
		if (slug === void 0) return "unknown";
		const link = links.get(pubkey);
		links.delete(pubkey);
		tools.delete(pubkey);
		making.get(pubkey)?.abort();
		await link?.stop();
		const done = await removeBridged(d.flow().start, slug, pubkey, new AbortController().signal);
		if (done === "another-agent") return done;
		retiring.delete(pubkey);
		if (d.book.get(pubkey) === slug) d.book.delete(pubkey);
		problems.delete(pubkey);
		return "removed";
	};
	const retire = async (pubkey, slug) => {
		removing.add(pubkey);
		const controller = new AbortController();
		const link = links.get(pubkey);
		links.delete(pubkey);
		tools.delete(pubkey);
		making.get(pubkey)?.abort();
		try {
			await link?.stop();
			if (await removeBridged(d.flow().start, slug, pubkey, controller.signal) === "another-agent") d.note?.("not removed: the container answers for another agent");
			retiring.delete(pubkey);
			if (d.book.get(pubkey) === slug) d.book.delete(pubkey);
			problems.delete(pubkey);
		} catch {
			d.note?.("a deleted agent's container could not be removed yet; trying again in a minute");
			if (!stopped) {
				const t = setTimer(() => {
					timers.delete(t);
					sync();
				}, RETRY_MS);
				timers.add(t);
			}
		} finally {
			removing.delete(pubkey);
		}
	};
	const sync = () => {
		if (stopped) return;
		const snapshot = d.agents.snapshot?.();
		if (!snapshot || snapshot.status !== "ready") return;
		for (const agent of snapshot.agents) {
			if (agent.type !== type || !agent.deleting) continue;
			const slug = d.book.get(agent.pubkey);
			if (slug !== void 0) retiring.set(agent.pubkey, slug);
		}
		const listed = new Set(snapshot.agents.map((a) => a.pubkey));
		for (const [pubkey, slug] of retiring) if (!listed.has(pubkey) && !removing.has(pubkey)) retire(pubkey, slug);
		const here = new Map(snapshot.running.filter((a) => a.type === type && !a.deleting && !a.unfinished).map((a) => [a.pubkey, a]));
		for (const [pubkey, agent] of here) if (!links.has(pubkey) && !making.has(pubkey) && Date.now() - (problems.get(pubkey)?.at ?? -Infinity) >= RETRY_MS) make(agent);
		for (const [pubkey, link] of links) {
			if (here.has(pubkey)) continue;
			links.delete(pubkey);
			tools.delete(pubkey);
			link.stop();
		}
		for (const [pubkey, controller] of making) if (!here.has(pubkey)) controller.abort();
	};
	const unsubscribe = d.agents.subscribe?.(sync);
	sync();
	return {
		deliver(agent, delivery) {
			const link = links.get(agent);
			if (!link) return false;
			link.deliver(delivery);
			return true;
		},
		problem: (agent) => problems.get(agent)?.text ?? links.get(agent)?.refusal(),
		up: (agent) => links.get(agent)?.up() === true,
		running: (agent) => isRunning(agent),
		remove: (agent) => removeNow(agent),
		stop() {
			stopped = true;
			for (const t of timers) clearTimer(t);
			timers.clear();
			unsubscribe?.();
			for (const controller of making.values()) controller.abort();
			for (const link of links.values()) link.stop();
			links.clear();
		}
	};
}
// src/index.tsx
var inject = [
	"react",
	"pages",
	"host",
	"agents",
	"relay"
];
/** The id in manifest.json: Buzz keys an agent type `<plugin id>/<type id>`. A unit test holds the two equal. */
var PLUGIN_ID = "megatech.ghost-protocol";
/** The tab of a personal agent, on this computer or hosted: the brand's name, in capitals. */
var TAB_TITLE = "GHOST PROTOCOL";
function apply(ctx) {
	provideReact(ctx.react);
	ctx.effect(() => {
		const style = document.createElement("style");
		style.dataset.ghostProtocol = "";
		style.textContent = CSS + CREATE_CSS;
		document.head.append(style);
		return () => style.remove();
	});
	ctx.pages.register({
		id: "ghost-protocol",
		title: "GHOST Protocol",
		icon: PAGE_ICON,
		primary: true,
		layout: "workspace",
		component: createPage(ctx.host)
	});
	const progress = createProgress();
	const secrets = createSecrets();
	const book = createBook();
	const content = createContentStore();
	const hosted = createHosted({
		host: ctx.host,
		store: content,
		book,
		owner: () => ownerFrom(ctx.relay),
		now: () => Date.now()
	});
	ctx.effect(() => () => hosted.stop());
	const ContentForm = createContentForm({
		host: ctx.host,
		relay: ctx.relay,
		store: content
	});
	const folders = typeof ctx.host.resolveDirectory === "function" ? createFolderHost(ctx.host) : void 0;
	ctx.agents.register(agentType({
		host: ctx.host,
		relay: ctx.relay,
		progress,
		secrets,
		book,
		content,
		hosted,
		...createParts(progress, secrets, ContentForm, folders)
	}));
	const agents = ctx.agents;
	const keeper = agents.harness && agents.snapshot && agents.subscribe && agents.handle ? startKeeper({
		agents,
		pluginId: PLUGIN_ID,
		book,
		flow: () => {
			const start = startOn(ctx.host);
			if (!start) throw new CreateError("This Buzz cannot start programs. Use the Buzz desktop app.");
			return {
				start,
				checkDocker: (signal) => checkDocker(ctx.host, signal),
				progress: createProgress(),
				token: () => "",
				clearToken: () => {},
				sleep,
				now: () => Date.now()
			};
		}
	}) : void 0;
	if (keeper) {
		ctx.effect(() => () => keeper.stop());
		ctx.agents.register(bridgeAgentType({
			harness: agents.harness,
			deliver: keeper.deliver
		}));
	}
	const ours = (agent) => agent.type === `megatech.ghost-protocol/ghost-protocol` || agent.type === `megatech.ghost-protocol/desktop-key`;
	const machine = (agent) => {
		if (isContent(agent.config)) return true;
		if (agent.type === `megatech.ghost-protocol/ghost-protocol`) hosted.look(agent);
		return typeof agent.pubkey === "string" && content.machine(agent.pubkey) !== void 0;
	};
	ctx.agents.registerTab({
		id: "ghost-protocol",
		title: TAB_TITLE,
		component: createAgentTab(ctx.host, book, {
			is: (agent) => agent.type === `${PLUGIN_ID}/${BRIDGE_TYPE_ID}`,
			slug: (agent) => bridgedSlug(agent),
			problem: (pubkey) => keeper?.problem(pubkey),
			running: (pubkey) => keeper?.running(pubkey) ?? true,
			remove: async (pubkey) => keeper ? keeper.remove(pubkey) : "unknown"
		}, folders),
		when: (agent) => ours(agent) && !machine(agent),
		subscribe: hosted.subscribe
	});
	const personal = (agent) => {
		const product = machineProduct(agent, content);
		return product !== "ripper" && product !== "content";
	};
	const waking = createWaking();
	if (typeof ctx.inject === "function") ctx.inject(["conversationFocus"], (scope) => {
		scope.effect(() => wakeOnOpen({
			focus: scope.conversationFocus,
			host: ctx.host,
			store: content,
			waking,
			now: () => Date.now()
		}));
	});
	const machineTab = createContentTab({
		host: ctx.host,
		relay: ctx.relay,
		store: content,
		waking
	});
	ctx.agents.registerTab({
		id: "content-machine",
		title: "Content machine",
		component: machineTab,
		when: (agent) => ours(agent) && machine(agent) && !personal(agent)
	});
	ctx.agents.registerTab({
		id: "personal-machine",
		title: TAB_TITLE,
		component: machineTab,
		when: (agent) => ours(agent) && machine(agent) && personal(agent)
	});
}
export { PLUGIN_ID, TAB_TITLE, apply, inject };

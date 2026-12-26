// A stand-in for Megatech's order service, for the browser specs: both stages in Node's memory, with made-up values and no network. It answers the
// routes the plugin calls as the service's contract says, above all these two: `GET /v1/machines/{pubkey}` is 404 `not_found` for a machine that
// is not there and for somebody else's alike, and `DELETE` is 200 for both, so a 200 there never proves that something ended. `calls` is every
// request it was sent, as `METHOD stage path`, and `interrupts` the body of each Stop. One service serves every browser profile of a test, as the real one serves every computer.
import { randomBytes, randomUUID } from "node:crypto";

const HOSTS = { "content-api.megatech.systems": "production", "content-api.megatech-staging.systems": "staging" };

/** `newKey` makes an agent's key pair, `{ secret, pubkey }`. */
export function createOrderService({ newKey }) {
  const calls = [];
  const interrupts = [];
  const sessions = new Map();
  const machines = new Map();
  const secrets = new Map();
  const state = { down: false };
  const reply = (status, body) => ({ status, headers: {}, body: JSON.stringify(body) });
  const no = (status, error) => reply(status, { ok: false, error });
  const view = ({ stage: _stage, owner, others, ...machine }) => ({ ok: true, machine: { ...machine, others, senders: [owner, ...(others.on ? others.people : [])] } });

  const answer = (input) => {
    const url = new URL(input.url);
    const stage = HOSTS[url.host];
    if (stage === undefined) throw new Error(`not the order service: ${url.host}`);
    const method = input.method ?? "GET";
    calls.push(`${method} ${stage} ${url.pathname}`);
    if (state.down) throw new Error("no answer");
    const body = input.body ? JSON.parse(input.body) : {};
    if (url.pathname === "/v1/identity/challenge") return reply(200, { ok: true, code: randomBytes(16).toString("hex"), expiresAt: Date.now() + 300_000 });
    if (url.pathname === "/v1/identity/verify") {
      const token = randomBytes(16).toString("hex");
      sessions.set(token, { stage, pubkey: body.attestation[1] });
      return reply(200, { ok: true, sessionToken: token, pubkey: body.attestation[1], expiresAt: Date.now() + 7_200_000 });
    }
    // A session of one stage is nothing to the other.
    const session = sessions.get((input.headers?.authorization ?? "").replace(/^Bearer /, ""));
    if (session === undefined || session.stage !== stage) return no(401, "unauthorized");
    const now = Date.now();
    if (method === "POST" && url.pathname === "/v1/claims/redeem") {
      const { secret, pubkey } = newKey();
      secrets.set(pubkey, secret);
      machines.set(pubkey, { others: { on: false, people: [], open: [], seen: ["claude_ai_Google_Calendar"], rev: 0, available: true }, stage, owner: session.pubkey, agentPubkey: pubkey, orderId: randomUUID(), state: "created", relayUrl: body.relayUrl, createdAt: now, updatedAt: now, lastStatus: null, lastSeenAt: null, product: "personal" });
      return reply(201, view(machines.get(pubkey)));
    }
    const [, pubkey, action] = /^\/v1\/machines\/([0-9a-f]{64})(?:\/([a-z]+))?$/.exec(url.pathname) ?? [];
    const found = machines.get(pubkey);
    const machine = found?.stage === stage && found.owner === session.pubkey ? found : undefined;
    if (method === "DELETE" && action === undefined) {
      if (machine) machine.state = "removed";
      return reply(200, { ok: true });
    }
    if (machine === undefined) return no(404, "not_found");
    if (method === "GET" && action === undefined) return reply(200, view(machine));
    if (method === "POST" && action === "activate") {
      machine.state = "running";
      return reply(200, view(machine));
    }
    // The switch for other people: made over the state it names, and with the owner's signature when it gives more.
    if (method === "PUT" && action === "others") {
      const had = machine.others;
      if (body.rev !== had.rev) return no(409, "conflict");
      const gives = (body.on && !had.on) || body.people.some((key) => !had.people.includes(key)) || body.open.some((name) => !had.open.includes(name));
      if (gives && body.attestation?.[1] !== machine.owner) return no(400, "bad_attestation");
      machine.others = { ...had, on: body.on, people: body.people, open: body.open, rev: had.rev + 1 };
      return reply(200, view(machine));
    }
    if (method === "POST" && action === "interrupt") {
      interrupts.push(body);
      return reply(200, { ok: true, queued: machine.state === "running" });
    }
    return no(404, "not_found");
  };

  return {
    calls,
    interrupts,
    machines,
    secrets,
    /** Whether it answers at all. */
    setDown: (down) => void (state.down = down),
    /** Gives a page this service behind `ctx.host.request` (test/web/fixture.tsx). Call it before the page opens. */
    expose: (page) => page.exposeFunction("__gpRequest", (input) => {
      try {
        return answer(input);
      } catch (error) {
        return { failed: String(error) };
      }
    }),
  };
}

import { describe, expect, it } from "vitest";
import { ContentError, createApi, errorOf } from "../../src/content/api";
import { challengeDigest, currentSession, DOMAIN, ownerTag, signIn, withSession } from "../../src/content/session";
import { createContentStore, scopeOf } from "../../src/content/store";
import { API, challengeBody, CODE, COMMUNITY, contentHost, fail, json, memoryStorage, OWNER, SIG, sessionBody, TOKEN } from "./support/content-host";

// Proving the Buzz key to Megatech's order service: the code, the digest Buzz signs over, the verify call, and the session that is kept
// and made again.

const deps = (host: ReturnType<typeof contentHost>["host"], now = () => Date.now()) => {
  const { storage } = memoryStorage();
  const store = createContentStore(storage);
  return { host, api: createApi(host, API), store, community: COMMUNITY, owner: OWNER, now };
};

describe("the challenge digest", () => {
  it("is the lowercase hex sha256 of the domain and the code (vectors from shasum -a 256, not from this code)", async () => {
    expect(DOMAIN).toBe("megatech-content:v1:");
    expect(await challengeDigest("0123456789abcdef0123456789abcdef")).toBe("3f6ef8b81165ce5f174cd8184ca774b4b091ba4f9ab2ff71026f2ee9761e296a");
    expect(await challengeDigest("ffffffffffffffffffffffffffffffff")).toBe("32d389434ac2ad3562ae4ca307d604c99d11745a1ed1793259c47f2530856147");
  });
});

describe("signIn", () => {
  it("asks for a code, has Buzz sign the code's digest (not the code), verifies with the tag, and keeps the session for this community and owner", async () => {
    const { host, sent, signed } = contentHost({ "POST /v1/identity/challenge": json(200, challengeBody()), "POST /v1/identity/verify": json(200, sessionBody()) });
    const d = deps(host);
    const { challenge, session } = await signIn(d);
    expect(challenge.code).toBe(CODE);
    expect(signed).toEqual(["3f6ef8b81165ce5f174cd8184ca774b4b091ba4f9ab2ff71026f2ee9761e296a"]);
    expect(sent.map((s) => `${s.method} ${s.url}`)).toEqual([`POST ${API}/v1/identity/challenge`, `POST ${API}/v1/identity/verify`]);
    expect(sent[0]?.body).toEqual({});
    expect(sent[1]?.body).toEqual({ code: CODE, attestation: ["auth", OWNER, "", SIG] });
    expect(sent[1]?.headers).toEqual({ accept: "application/json", "content-type": "application/json" });
    // Neither call carries a bearer: there is no session yet.
    expect(sent.every((s) => s.headers.authorization === undefined)).toBe(true);
    expect(session.token).toBe(TOKEN);
    expect(d.store.session(scopeOf(COMMUNITY, OWNER))?.token).toBe(TOKEN);
  });

  it("refuses a tag Buzz signed with another key, or with conditions, before it verifies anything", async () => {
    const other = contentHost({ "POST /v1/identity/challenge": json(200, challengeBody()) }, { tagOwner: "e".repeat(64) });
    await expect(signIn(deps(other.host))).rejects.toThrow("Buzz signed with another key than the one signed in here. Sign in again.");
    expect(other.sent.map((s) => s.path)).toEqual(["/v1/identity/challenge"]);

    const conditioned = contentHost({});
    conditioned.host.prepareRemoteAgentAuthorization = async () => ["auth", OWNER, "kind=1", SIG];
    await expect(ownerTag(conditioned.host, OWNER, "f".repeat(64))).rejects.toThrow("Buzz's signature was not a usable owner attestation.");
  });

  it("refuses a session the service answered for another key", async () => {
    const { host } = contentHost({ "POST /v1/identity/challenge": json(200, challengeBody()), "POST /v1/identity/verify": json(200, sessionBody("e".repeat(64))) });
    await expect(signIn(deps(host))).rejects.toThrow("Megatech proved another key than the one signed in here.");
  });

  it("says so when this Buzz cannot sign, or cannot make a request", async () => {
    const noSign = contentHost({ "POST /v1/identity/challenge": json(200, challengeBody()) });
    delete noSign.host.prepareRemoteAgentAuthorization;
    await expect(signIn(deps(noSign.host))).rejects.toThrow("This Buzz cannot sign for your key. Update Buzz.");
    const noRequest = contentHost({});
    delete noRequest.host.request;
    await expect(signIn(deps(noRequest.host))).rejects.toThrow("This Buzz cannot reach Megatech. Use the Buzz desktop app.");
  });

  it("maps the verify refusals to their own words", async () => {
    for (const [error, words] of [
      ["invalid_code", "That buy link has expired or was used. Get a new one."],
      ["bad_attestation", "Megatech did not accept Buzz's signature for your key. Sign in to Buzz again and retry."],
    ] as const) {
      const { host } = contentHost({ "POST /v1/identity/challenge": json(200, challengeBody()), "POST /v1/identity/verify": fail(400, error) });
      await expect(signIn(deps(host))).rejects.toThrow(words);
    }
  });
});

describe("the kept session", () => {
  it("is used while it lasts, and made again a minute before it ends", async () => {
    let clock = 1_000_000;
    const { host, sent } = contentHost({ "POST /v1/identity/challenge": json(200, challengeBody()), "POST /v1/identity/verify": json(200, { ...sessionBody(), expiresAt: 1_000_000 + 2 * 3600_000 }) });
    const d = deps(host, () => clock);
    await currentSession(d);
    await currentSession(d);
    expect(sent.filter((s) => s.path === "/v1/identity/verify")).toHaveLength(1);
    clock = 1_000_000 + 2 * 3600_000 - 30_000;
    await currentSession(d);
    expect(sent.filter((s) => s.path === "/v1/identity/verify")).toHaveLength(2);
  });

  it("is a bearer on the call, and after a 401 it is dropped, made again once, and the call is made again", async () => {
    const { host, sent } = contentHost({
      "POST /v1/identity/challenge": json(200, challengeBody()),
      "POST /v1/identity/verify": json(200, sessionBody()),
      "GET /v1/orders/x": [fail(401, "unauthorized"), json(200, { ok: true })],
    });
    const d = deps(host);
    const api = d.api;
    const answer = await withSession(d, (token) => api.call({ method: "GET", path: "/v1/orders/x", token }));
    expect(answer).toEqual({ ok: true });
    expect(sent.map((s) => s.path)).toEqual(["/v1/identity/challenge", "/v1/identity/verify", "/v1/orders/x", "/v1/identity/challenge", "/v1/identity/verify", "/v1/orders/x"]);
    expect(sent.filter((s) => s.path === "/v1/orders/x").map((s) => s.headers.authorization)).toEqual([`Bearer ${TOKEN}`, `Bearer ${TOKEN}`]);
  });

  it("does not sign in again for any other failure", async () => {
    const { host, sent } = contentHost({ "POST /v1/identity/challenge": json(200, challengeBody()), "POST /v1/identity/verify": json(200, sessionBody()), "GET /v1/orders/x": fail(404, "not_found") });
    const d = deps(host);
    await expect(withSession(d, (token) => d.api.call({ method: "GET", path: "/v1/orders/x", token }))).rejects.toMatchObject({ code: "not_found", status: 404 });
    expect(sent.filter((s) => s.path === "/v1/identity/verify")).toHaveLength(1);
  });
});

describe("errors", () => {
  it("gives each of the service's codes its own line, a rate limit its wait, and anything else one line that says so", () => {
    const of = (status: number, body: string, headers: Record<string, string> = {}) => errorOf({ status, headers, body });
    expect(of(409, JSON.stringify({ ok: false, error: "not_paid" })).message).toBe("The order is not paid yet.");
    expect(of(409, JSON.stringify({ ok: false, error: "order_closed" })).message).toBe("That order is closed (ended, expired or failed). Buy again.");
    expect(of(409, JSON.stringify({ ok: false, error: "relay_refused", message: "not shown" })).message).toBe(
      "This community's relay does not let your agent in, so nothing was started. Either the relay's admin has not turned on owner attestations (BUZZ_ALLOW_NIP_OA_AUTH=true), or you are not a member of that relay. Once that is put right, press Finish setup on the agent: your order waits.",
    );
    expect(of(403, JSON.stringify({ ok: false, error: "not_allowed" })).message).toBe("Your Megatech account is not on the list for content machines yet.");
    expect(of(429, JSON.stringify({ ok: false, error: "rate_limited" }), { "retry-after": "42" }).message).toBe("Too many tries. Wait 42 seconds and try again.");
    expect(of(429, JSON.stringify({ ok: false, error: "rate_limited" })).message).toBe("Too many tries. Wait a minute and try again.");
    const odd = of(502, "<html>bad gateway</html>");
    expect(odd).toBeInstanceOf(ContentError);
    expect(odd).toMatchObject({ code: "unexpected", status: 502 });
    expect(odd.message).toBe("Megatech answered something this plugin does not read (HTTP 502). Try again, or update this plugin.");
    expect(of(400, JSON.stringify({ ok: false, error: "something_new" })).code).toBe("unexpected");
  });

  it("names the origin when there is no answer at all", async () => {
    const { host } = contentHost({ "POST /v1/identity/challenge": "throw" });
    await expect(signIn(deps(host))).rejects.toMatchObject({ code: "network", status: 0, message: "Could not reach Megatech (content-api.megatech.systems). Check your connection and try again." });
  });
});

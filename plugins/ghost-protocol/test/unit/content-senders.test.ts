import { describe, expect, it } from "vitest";
import { createApi } from "../../src/content/api";
import { changeSenders, SENDERS, short, withoutSender } from "../../src/content/senders";
import { AGENT, API, contentHost, json, machineBody, TOKEN } from "./support/content-host";

// The rules of the allowed-senders list: the owner first and never taken out, the others only ever taken off, and nothing that adds one.

const OWNER = "a".repeat(64); // the owner of support/content-host.ts's machine
const K1 = "1".repeat(64);
const K2 = "2".repeat(64);

describe("the list", () => {
  it("does not write over a list that no longer has the owner first", () => {
    expect(withoutSender([K1], OWNER, K1)).toEqual({ ok: false, problem: SENDERS.changed });
    expect(withoutSender([], OWNER, K1)).toEqual({ ok: false, problem: SENDERS.changed });
  });
  it("takes a key out, never the owner, never one that is not there", () => {
    expect(withoutSender([OWNER, K1, K2], OWNER, K1)).toEqual({ ok: true, senders: [OWNER, K2] });
    expect(withoutSender([OWNER, K1], OWNER, OWNER)).toEqual({ ok: false, problem: SENDERS.ownerStays });
    expect(withoutSender([OWNER, K1], OWNER, K2)).toEqual({ ok: false, problem: SENDERS.notThere });
  });
  it("shows a key by its first eight and last four characters", () => {
    expect(short(`${"1234abcd"}${"0".repeat(52)}${"wxyz"}`)).toBe("1234abcd…wxyz");
  });
});

describe("changeSenders", () => {
  const route = (senders: string[], after: string[] = [OWNER]) => ({ [`GET /v1/machines/${AGENT}`]: json(200, machineBody("running", { senders })), [`PUT /v1/machines/${AGENT}/senders`]: json(200, machineBody("running", { senders: after })) });
  it("reads the list again, makes the change from what it read, and writes the whole list, in that order", async () => {
    // The tab showed [owner, K1]; the machine has [owner, K1, K2] now: removing K1 keeps K2.
    const { host, sent } = contentHost(route([OWNER, K1, K2], [OWNER, K2]));
    const machine = await changeSenders(createApi(host, API), TOKEN, AGENT, (current) => withoutSender(current, OWNER, K1));
    expect(sent.map((s) => [s.method, s.path, s.body])).toEqual([["GET", `/v1/machines/${AGENT}`, undefined], ["PUT", `/v1/machines/${AGENT}/senders`, { senders: [OWNER, K2] }]]);
    expect(machine.senders).toEqual([OWNER, K2]);
  });
  it("sends nothing when the change can not be made, and says why", async () => {
    const { host, sent } = contentHost(route([OWNER, K1]));
    await expect(changeSenders(createApi(host, API), TOKEN, AGENT, (current) => withoutSender(current, OWNER, OWNER))).rejects.toThrow(SENDERS.ownerStays);
    await expect(changeSenders(createApi(host, API), TOKEN, AGENT, (current) => withoutSender(current, OWNER, K2))).rejects.toThrow(SENDERS.notThere);
    expect(sent.map((s) => s.method)).toEqual(["GET", "GET"]);
  });
});

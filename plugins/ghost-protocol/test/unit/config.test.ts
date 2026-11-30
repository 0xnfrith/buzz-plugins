import { describe, expect, it } from "vitest";
import { CONTENT_NOT_PAID, chosenFrom, contentFrom, isContent, startingConfig } from "../../src/gp/config";

// The config Buzz keeps with each agent, read the way provision and activate read it: a personal agent on this computer with both
// questions answered, or a content machine with its paid order, is a config that makes anything.

const saved = { place: "local", selfUpdate: true, claudeWay: "token" } as const;

describe("chosenFrom", () => {
  it("takes the config of every agent made before the content machine was shown: it has no `machine`", () => {
    expect(chosenFrom(saved)).toEqual({ selfUpdate: true, claudeWay: "token" });
    expect(chosenFrom({ ...saved, selfUpdate: false, claudeWay: "login" })).toEqual({ selfUpdate: false, claudeWay: "login" });
  });

  it("starts a new agent as a personal agent: the starting config has no `machine` either", () => {
    expect(startingConfig()).not.toHaveProperty("machine");
    expect(startingConfig("login")).not.toHaveProperty("machine");
  });

  it("never reads a content machine as a personal agent, whatever else the config holds: it runs no docker", () => {
    for (const config of [{ ...saved, machine: "content" }, { ...saved, machine: "content", place: "hosted" }, { machine: "content" }, { machine: "content", selfUpdate: null }]) {
      expect(chosenFrom(config), JSON.stringify(config)).toEqual({ problem: "A content machine is not made on this computer." });
    }
  });

  it("refuses any other `machine`, and an empty one, rather than reading it as a personal agent", () => {
    for (const machine of ["personal", "", null, 5, {}]) {
      expect(chosenFrom({ ...saved, machine }), String(machine)).toEqual({ problem: "Choose which agent to make." });
    }
  });

  it("still refuses Hosted and an unanswered question, as it did", () => {
    expect(chosenFrom({ ...saved, place: "hosted" })).toEqual({ problem: "Hosted is coming soon." });
    expect(chosenFrom({ ...saved, selfUpdate: null })).toMatchObject({ problem: expect.stringContaining("Answer the question") });
    expect(chosenFrom(undefined)).toMatchObject({ problem: expect.stringContaining("Choose where") });
  });
});

describe("contentFrom", () => {
  const ORDER = "11111111-2222-4333-8444-555555555555";
  it("reads a content machine's paid order, and says Create waits for one without it", () => {
    expect(contentFrom({ ...saved, machine: "content", orderId: ORDER })).toEqual({ orderId: ORDER });
    expect(contentFrom({ machine: "content", orderId: ORDER })).toEqual({ orderId: ORDER });
    for (const orderId of [undefined, "", "not-an-id", "AAAAAAAA-2222-4333-8444-555555555555", 5]) {
      expect(contentFrom({ machine: "content", orderId }), String(orderId)).toEqual({ problem: CONTENT_NOT_PAID });
    }
    expect(CONTENT_NOT_PAID).toBe("Buy the content machine first: Create agent waits until the order is paid.");
    expect(contentFrom(saved)).toEqual({ problem: "Choose which agent to make." });
  });
  it("knows a content machine's config by `machine` alone", () => {
    expect(isContent({ machine: "content" })).toBe(true);
    for (const config of [saved, undefined, null, "content", { machine: "personal" }]) expect(isContent(config), String(config)).toBe(false);
  });
});

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ContentError, type Machine, type MachineState } from "../../src/content/api";
import { CANCEL, canCancel, cancelFailure, cancelScreen } from "../../src/content/cancel";
import { ORDER } from "./support/content-host";

// The content machine's Cancel: what it says, when the tab offers it, what an owner reads when it did not end, and, pinned from the source because nothing
// here runs the tab, that nothing is sent until the owner says yes to the ask.

const folder = join(dirname(fileURLToPath(import.meta.url)), "../..");
const tab = readFileSync(join(folder, "src/ui/ContentTab.tsx"), "utf8");
const count = (text: string, part: string): number => text.split(part).length - 1;

const machine = (state: MachineState, orderId = ORDER): Machine => ({ agentPubkey: "a".repeat(64), orderId, state, relayUrl: "wss://relay.example.org", createdAt: 1, updatedAt: 2, lastStatus: null, lastSeenAt: null, product: null });

describe("the words", () => {
  it("say what a cancel ends, that it is at once, and that the period paid for is not refunded", () => {
    expect(CANCEL.ask).toMatch(/removes the machine/);
    expect(CANCEL.ask).toMatch(/ends your subscription now/);
    expect(CANCEL.ask).toMatch(/not be charged again/);
    expect(CANCEL.ask).toMatch(/not refunded/);
    // The ask promises only what the cancel does: no more charges is for once the subscription has ended, which it can not while the payment service refuses, and the pending screen says so.
    expect(CANCEL.ask).toBe("Cancel this agent? This removes the machine and everything it keeps, and ends your subscription now. Once it has ended you will not be charged again, and the period you have paid for is not refunded.");
    expect(CANCEL.ask).not.toMatch(/You will not be charged again/);
    expect(CANCEL.done).toMatch(/subscription has ended/);
    // Delete is Buzz's own, and Buzz shows nothing of billing: the line says it asks, and that only Cancel says whether it ended.
    expect(CANCEL.deleting).toMatch(/Deleting this agent in Buzz also stops and removes the machine/);
    expect(CANCEL.deleting).toMatch(/asks Megatech to end the subscription/);
    expect(CANCEL.deleting).toMatch(/does not tell you whether it ended/);
    expect(CANCEL.deleting).toMatch(/ Cancel here does\.$/);
    for (const [name, words] of Object.entries(CANCEL)) expect(words.length, name).toBeGreaterThan(0);
  });

  it("say, when the subscription has not ended, that it has not, that the machine is removed, who ends it and what to do if nothing comes, and never that it ended or that no more is charged", () => {
    expect(CANCEL.notEnded).toMatch(/^The machine is removed, but Megatech couldn't end your subscription yet\./);
    expect(CANCEL.notEnded).toMatch(/will confirm by email/);
    expect(CANCEL.notEnded).toMatch(/If you don't hear from Megatech, contact Megatech\.$/);
    expect(CANCEL.notEnded).not.toMatch(/subscription has ended|not be charged|refund/);
    // the old words stay for a subscription that has ended
    expect(CANCEL.done).toBe("Cancelled. The machine is removed and your subscription has ended.");
    // a public repository: the words name Megatech and nothing internal
    expect(CANCEL.notEnded).not.toMatch(/room|channel|alert|stripe/i);
  });

  it("say nothing the old words said: the subscription is no longer left for Megatech to end", () => {
    for (const words of Object.values(CANCEL)) expect(words).not.toMatch(/does not end the subscription|ask Megatech to end it/);
    expect(tab).not.toMatch(/does not end the subscription|ask Megatech to end it/);
  });
});

describe("cancelScreen", () => {
  it("is pending only when the service says the subscription is to end, and done for every other answer, a service that does not say included", () => {
    expect(cancelScreen({ state: "ended", subscription: "to_end" })).toBe("pending");
    for (const subscription of ["none", "active", "ended", null] as const) expect(cancelScreen({ state: "ended", subscription }), String(subscription)).toBe("done");
  });
});

describe("canCancel", () => {
  it("offers the button for a machine that is not removed, with the order it was made for", () => {
    expect((["created", "starting", "running", "failed"] as MachineState[]).map((state) => [state, canCancel(machine(state))])).toEqual([["created", true], ["starting", true], ["running", true], ["failed", true]]);
    expect(canCancel(machine("removed"))).toBe(false);
  });

  it("offers nothing before the machine is known, and nothing for an order that is not a UUID", () => {
    expect(canCancel(undefined)).toBe(false);
    for (const bad of ["", "nope", `${ORDER}/x`, `../${ORDER}`]) expect(canCancel(machine("running", bad)), bad).toBe(false);
  });
});

describe("cancelFailure", () => {
  it("tells a start that is still running in its own words, and any other refusal of the service in the service's", () => {
    expect(cancelFailure(new ContentError("conflict", 409, "The machine is busy, failed or was removed."))).toBe(CANCEL.startRunning);
    expect(cancelFailure(new ContentError("provisioner_unavailable", 502, "Megatech could not start or stop the machine."))).toBe("Megatech could not start or stop the machine.");
    expect(cancelFailure(new ContentError("network", 0, "Could not reach Megatech. Check your connection and try again."))).toBe("Could not reach Megatech. Check your connection and try again.");
  });

  it("says one fixed line for anything that is not the service's, and never the error's own text", () => {
    for (const error of [new Error("secret detail"), "secret detail", undefined, null, { message: "secret detail" }]) {
      const said = cancelFailure(error);
      expect(said).toBe(CANCEL.failed);
      expect(said).not.toMatch(/secret/);
    }
  });
});

describe("the tab: nothing is sent until the owner says yes", () => {
  it("calls the cancel in one place, and that place is behind the yes", () => {
    expect(count(tab, "cancelOrder(")).toBe(1);
    const start = tab.indexOf("const cancel = () => {");
    expect(start).toBeGreaterThan(0);
    expect(tab.indexOf("cancelOrder(")).toBeGreaterThan(start);
    // the only control that runs it is the yes
    expect(count(tab, "onClick={cancel}")).toBe(1);
    expect(tab.slice(tab.indexOf('data-gp="cancel-yes"'), tab.indexOf('data-gp="cancel-yes"') + 200)).toContain("onClick={cancel}");
  });

  it("says the subscription has not ended when the service says so: the answer decides the screen, and the pending words are an alert in the tab", () => {
    expect(count(tab, "setCancelStep(cancelScreen(cancelled));")).toBe(1);
    expect(tab).toContain('"idle" | "asking" | "working" | "done" | "pending"');
    const pending = tab.slice(tab.indexOf('cancelStep === "pending"'), tab.indexOf('cancelStep === "pending"') + 220);
    expect(pending).toContain('role="alert"');
    expect(pending).toContain("{CANCEL.notEnded}");
    // the flat words are said in one place, for the screen that is `done` only
    expect(count(tab, "{CANCEL.done}")).toBe(1);
    expect(tab.slice(tab.indexOf('cancelStep === "done"'), tab.indexOf('cancelStep === "done"') + 160)).toContain("{CANCEL.done}");
  });

  it("asks first: the Cancel button only opens the ask, and keeping closes it and clears what it said", () => {
    expect(tab.slice(tab.indexOf('data-gp="cancel"'), tab.indexOf('data-gp="cancel"') + 120)).toContain('onClick={() => setCancelStep("asking")}');
    expect(tab).toContain('setCancelStep("idle");');
    expect(tab).toContain('setCancelProblem("");');
    expect(tab).toContain("{CANCEL.ask}");
  });

  it("offers the button only while canCancel says so and no ask is open, and shuts both buttons while it works so that one yes sends one call", () => {
    expect(tab).toContain('{canCancel(machine) && cancelStep === "idle" && (');
    expect(count(tab, 'disabled={cancelStep === "working"}')).toBe(2);
    expect(tab).toContain('cancelStep === "working" ? CANCEL.working : CANCEL.yes');
  });

  it("reads the order from the machine the service answered, or from this computer's own record of it, and never from the agent's name", () => {
    expect(tab).toContain("const orderId = machine?.orderId ?? store.machine(pubkey)?.orderId;");
    expect(tab).toContain("if (orderId === undefined) return;");
  });

  it("clears the old words where it must: a new try starts with none, keeping closes the ask with none, and a done cancel says its line", () => {
    // a retry: the words of the last refusal are cleared before the call is made
    const run = tab.slice(tab.indexOf("const cancel = () => {"), tab.indexOf("cancelOrder("));
    expect(run).toContain('setCancelStep("working");');
    expect(run).toContain('setCancelProblem("");');
    // keeping: both the step and the words go back
    const keep = tab.slice(tab.indexOf('data-gp="cancel-keep"'), tab.indexOf('data-gp="cancel-keep"') + 260);
    expect(keep).toContain('setCancelStep("idle");');
    expect(keep).toContain('setCancelProblem("");');
    // done: the line is rendered for that step, with its words, as a status
    const done = tab.slice(tab.indexOf('{cancelStep === "done" && ('), tab.indexOf('{cancelStep === "done" && (') + 220);
    expect(done).toContain('role="status"');
    expect(done).toContain('data-gp="cancel-done"');
    expect(done).toContain("{CANCEL.done}");
  });

  it("looks at the machine again when the cancel ends, so the tab says Removed, and puts a refusal in the ask where the owner can try again", () => {
    expect(tab).toContain("setCancelStep(cancelScreen(cancelled));\n          setLook((n) => n + 1);");
    expect(tab).toContain("setCancelProblem(cancelFailure(error));");
    expect(tab).toContain('setCancelStep("asking");');
  });
});

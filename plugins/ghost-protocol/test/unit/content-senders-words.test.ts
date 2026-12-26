import { describe, expect, it } from "vitest";
import { SENDERS } from "../../src/content/senders";

// What the tab's "Who can give it work" says of everybody else. A hosted agent may listen to people the owner let in by telling the agent, and an order service from before the switch does not know them:
// so no line that stands over or under that list tells the owner that nobody else is heard.

describe("who can give a hosted machine work", () => {
  it.each([
    ["the hint above the list", SENDERS.hint],
    ["the line under an empty list", SENDERS.none],
    ["the line over a list that may lack somebody", SENDERS.byWord],
  ])("%s does not tell the owner that nobody else is heard", (_where, text) => {
    expect(/[^.]*\b(?:no one else|nobody else|only you)\b[^.]*\./i.exec(text)?.[0].trim()).toBeUndefined();
  });
  it("says where to ask for the ones it does not show", () => {
    expect(SENDERS.byWord).toMatch(/not shown here: ask the agent/);
  });
});

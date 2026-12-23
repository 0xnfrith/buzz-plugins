import { describe, expect, it } from "vitest";
import { startingConfig } from "../../src/gp/config";
import { CLAUDE_LEADS } from "../../src/gp/constants";
import { waysFor } from "../../src/ui/CreateForm";
import { agentType } from "../../src/agent-type";
import { createHosted } from "../../src/content/hosted";
import { createContentStore } from "../../src/content/store";
import { createBook } from "../../src/gp/book";
import { createProgress, createSecrets } from "../../src/gp/progress";

// Which way of signing in to Claude the form leads with is one constant. Both ways are built, so the form follows the constant, whichever
// it holds, and a test can say what each value does.

describe("the way Claude leads with", () => {
  it("is the sign-in by address, the one way the owner's claude.ai connectors load; the setup token is the fallback", () => {
    expect(CLAUDE_LEADS).toBe("login");
  });

  it("is the starting choice of a new agent, and the first of the two choices on the form", () => {
    for (const leads of ["token", "login"] as const) {
      expect(startingConfig(leads).claudeWay).toBe(leads);
      expect(waysFor(leads)).toEqual(leads === "token" ? ["token", "login"] : ["login", "token"]);
      expect(waysFor(leads)[0]).toBe(leads);
    }
    expect(startingConfig()).toEqual({ place: "local", selfUpdate: null, claudeWay: CLAUDE_LEADS });
  });

  it("is what the registered type starts a new agent with", () => {
    const type = agentType({
      host: {},
      relay: { snapshot: () => ({ status: "connecting" }) },
      progress: createProgress(),
      secrets: createSecrets(),
      book: createBook(() => undefined),
      content: createContentStore(() => undefined),
      hosted: createHosted({ host: {}, store: createContentStore(() => undefined), book: createBook(() => undefined), owner: () => "", now: () => 0 }),
      CreateConfiguration: undefined,
      Create: undefined,
    });
    expect(type.defaults().config.claudeWay).toBe(CLAUDE_LEADS);
  });
});

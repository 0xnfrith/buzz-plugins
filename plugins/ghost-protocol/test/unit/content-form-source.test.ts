import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BUY_LEGEND, CLAUDE_NOTE } from "../../src/ui/ContentForm";

// The two forms that carry the product to the buy step. Their pieces are tested one by one (the product in the configuration, the buy page per
// product and stage, the stored purchase, the order read back for its own product), but nothing runs the forms that call them in a unit test:
// the browser spec checks the choice and the legend, and never reaches the link. A form that left the product out of one of these calls would send a
// person who chose Ripper to the content machine's page, or show an order bought for one product on the other's form. So each call is pinned
// here, as the source says it.

const folder = join(dirname(fileURLToPath(import.meta.url)), "../..");
const content = readFileSync(join(folder, "src/ui/ContentForm.tsx"), "utf8");
const create = readFileSync(join(folder, "src/ui/CreateForm.tsx"), "utf8");
const count = (text: string, part: string): number => text.split(part).length - 1;

describe("ContentForm: what the product decides", () => {
  it("reads the product from the settings, once, and every use below is of that one", () => {
    expect(count(content, "const product = productOf(config);")).toBe(1);
  });

  it("opens the buy page of the product: the link names the product, and no call leaves it out", () => {
    expect(count(content, 'buyUrl(stage, code ?? "", product)')).toBe(1);
    expect(count(content, 'buyUrl(stage, code ?? "")')).toBe(0);
    expect(count(content, "buyUrl(")).toBe(1);
  });

  it("shows the order pasted for this product, and no other: the order is read back for its own product", () => {
    expect(count(content, "activeOrderId(orderFor(purchase, product), config.orderId)")).toBe(1);
    expect(count(content, "purchase?.orderId")).toBe(0);
  });

  it("keeps the product of a pasted order, and takes the other product's off a new one", () => {
    expect(count(content, "const { product: _other, ...kept } = purchase ?? {};")).toBe(1);
    expect(count(content, 'store.setPurchase(scope, { ...kept, orderId: id, ...(product !== "content" ? { product } : {}) });')).toBe(1);
  });

  it("names what is being bought, in both steps of the form", () => {
    expect(count(content, "<legend>{BUY_LEGEND[product]}</legend>")).toBe(2);
    expect(BUY_LEGEND).toEqual({ content: "Buy a content machine", ripper: "Buy Ripper", personal: "Buy a hosted personal agent" });
  });
});

describe("CreateForm: the one hosted machine that is sold", () => {
  it("offers Ripper, and saves the product with the choice", () => {
    expect(count(create, 'onChange={() => onChange(withProduct(config, "ripper"))}')).toBe(1);
    expect(count(create, 'value="ripper"')).toBe(1);
    expect(count(create, 'checked={content && product === "ripper"}')).toBe(1);
    expect(count(create, "<span>Ripper, hosted</span>")).toBe(1);
  });

  it("offers the content machine no more: it is retired, and the form has no choice for it, in its markup or in what it saves", () => {
    expect(count(create, 'withProduct(config, "content")')).toBe(0);
    expect(count(create, 'value="content"')).toBe(0);
    expect(count(create, 'product === "content"')).toBe(0);
    expect(count(create, "Content machine, hosted")).toBe(0);
    // three choices of the one group: the personal agent, the hosted personal agent, and Ripper
    expect(count(create, 'name="gp-machine"')).toBe(3);
  });
});

describe("the note on signing in to Claude, where a person buys or redeems", () => {
  it("names both accounts, the plan first, and says what a Console account means before they choose", () => {
    const plan = CLAUDE_NOTE.indexOf("your Claude plan");
    const byUse = CLAUDE_NOTE.indexOf("your own Claude Console account");
    expect(plan).toBeGreaterThan(-1);
    expect(byUse).toBeGreaterThan(plan);
    expect(CLAUDE_NOTE).toContain("say “console” there");
    expect(CLAUDE_NOTE).toContain("it costs by use, billed to you by Claude, and Claude's own connectors (mail, calendar, files) don't load with it");
  });

  it("is on both steps of the form", () => {
    expect(count(content, "{CLAUDE_NOTE}")).toBe(2);
  });
});

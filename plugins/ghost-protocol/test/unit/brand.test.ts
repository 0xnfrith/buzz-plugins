import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { CREATE_CSS } from "../../src/ui/create-styles";
import { WORDMARK_SVG } from "../../src/ui/wordmark";

describe("the create form's brand card", () => {
  it("draws the design system's dark wordmark file as it is: its bytes, pinned by their hash", () => {
    expect(`sha256:${createHash("sha256").update(WORDMARK_SVG, "utf8").digest("hex")}`).toBe("sha256:05fe1ec4f1528ce17c9c2f3293123ddc9f39920a8be7342151f01f176a1f0271");
    expect(WORDMARK_SVG).toMatch(/^<svg [^>]*role="img"/);
  });

  it("uses the brand's colours and type, and fetches no font or file", () => {
    for (const token of ["--mt-void: #06060a", "--mt-cyan: #00d4ff", "--mt-fg: #e9eef4", '"Chakra Petch"', '"Share Tech Mono"']) expect(CREATE_CSS).toContain(token);
    expect(CREATE_CSS).not.toMatch(/@import|@font-face|url\(/);
  });
});

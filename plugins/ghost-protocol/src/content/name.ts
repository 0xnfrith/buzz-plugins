// The name typed in New agent's dialog is the hosted agent's name for good: it goes with the purchase to the order service, which keeps it, and the agent starts under it.
// One rule for a name, the order service's own: a well-formed string of 1 to 64 characters, on one line, with no control character.
export const NAME_MAX = 64;

/** Shown when the dialog's name is not one, before anything is sent: the order stays, and Create agent can be pressed again. */
export const NAME_PROBLEM = `The agent's name is 1 to ${NAME_MAX} characters on one line, with no control characters. Change it and press Create agent again; your order is kept.`;

// The C0 and C1 controls and the two line separators (U+2028 and U+2029, made from their code points).
const FORBIDDEN = new RegExp(`[\\u0000-\\u001f\\u007f-\\u009f${String.fromCharCode(0x2028, 0x2029)}]`);

// A surrogate half with no other half beside it: text that is not well formed, which no name is.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** The name this text is, trimmed, or null when it is not one. */
export function agentNameOf(value: string): string | null {
  if (typeof value !== "string" || LONE_SURROGATE.test(value)) return null;
  const name = value.trim();
  const length = [...name].length;
  return length >= 1 && length <= NAME_MAX && !FORBIDDEN.test(name) ? name : null;
}

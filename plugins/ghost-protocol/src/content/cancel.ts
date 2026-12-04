// What the content machine's tab says and does about cancelling: the one button that ends what the owner bought. It calls the order's own cancel (`cancelOrder`,
// src/content/api.ts), which retires the machine, ends the order and ends its subscription at once, and it asks first, because nothing here can be undone and the period
// paid for is not refunded. Buzz's own Delete does the same work through `DELETE /v1/machines/{pubkey}`; this is the button that says so, and ends the subscription whatever
// the machine's state is.
import { type Cancelled, ContentError, type Machine } from "./api";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const CANCEL = {
  button: "Cancel and stop paying",
  ask: "Cancel this agent? This removes the machine and everything it keeps, and ends your subscription now. Once it has ended you will not be charged again, and the period you have paid for is not refunded.",
  yes: "Yes, cancel it",
  keep: "No, keep it",
  working: "Cancelling…",
  done: "Cancelled. The machine is removed and your subscription has ended.",
  // The service says the order is ended and its subscription is not (`to_end`): the owner may still be charged, so this never says the subscription has ended or that nothing more will be charged,
  // and what it promises is what Megatech does on being told: it ends the subscription and confirms by email.
  notEnded: "The machine is removed, but Megatech couldn't end your subscription yet. Megatech has been told, will end it and will confirm by email. If you don't hear from Megatech, contact Megatech.",
  startRunning: "The machine is still starting. Wait two minutes, then cancel again.",
  failed: "Something went wrong, and nothing was changed. Try again.",
  deleting: "Deleting this agent in Buzz also stops and removes the machine and asks Megatech to end the subscription, but Buzz does not tell you whether it ended. Cancel here does.",
} as const;

/** What the tab says after a cancel that answered: `done` (the subscription has ended, or the service does not say otherwise) or `pending` (the order is ended and its subscription is not: `to_end`). */
export function cancelScreen(cancelled: Cancelled): "done" | "pending" {
  return cancelled.subscription === "to_end" ? "pending" : "done";
}

/** Whether the tab offers the button: a machine that is not removed yet, with the order it was made for. */
export function canCancel(machine: Machine | undefined): boolean {
  return machine !== undefined && machine.state !== "removed" && UUID.test(machine.orderId);
}

/** What the owner reads when a cancel did not end: a start that is still running is told in its own words, a refusal of the service in its own, and anything else is fixed. */
export function cancelFailure(error: unknown): string {
  if (error instanceof ContentError) return error.code === "conflict" ? CANCEL.startRunning : error.message;
  return CANCEL.failed;
}

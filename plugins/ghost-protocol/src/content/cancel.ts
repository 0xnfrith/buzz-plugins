// What the content machine's tab says and does about cancelling: the one button that ends what the owner bought. It calls the order's own cancel (`cancelOrder`,
// src/content/api.ts), which retires the machine, ends the order and ends its subscription at once, and it asks first, because nothing here can be undone and the period
// paid for is not refunded. Buzz's own Delete does the same work through `DELETE /v1/machines/{pubkey}`; this is the button that says so, and ends the subscription whatever
// the machine's state is.
import { ContentError, type Machine } from "./api";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const CANCEL = {
  button: "Cancel and stop paying",
  ask: "Cancel this agent? This removes the machine and everything it keeps, and ends your subscription now. You will not be charged again, and the period you have paid for is not refunded.",
  yes: "Yes, cancel it",
  keep: "No, keep it",
  working: "Cancelling…",
  done: "Cancelled. The machine is removed and your subscription has ended.",
  startRunning: "The machine is still starting. Wait two minutes, then cancel again.",
  failed: "Something went wrong, and nothing was changed. Try again.",
  deleting: "Deleting this agent in Buzz does the same: it stops and removes the machine and ends the subscription.",
} as const;

/** Whether the tab offers the button: a machine that is not removed yet, with the order it was made for. */
export function canCancel(machine: Machine | undefined): boolean {
  return machine !== undefined && machine.state !== "removed" && UUID.test(machine.orderId);
}

/** What the owner reads when a cancel did not end: a start that is still running is told in its own words, a refusal of the service in its own, and anything else is fixed. */
export function cancelFailure(error: unknown): string {
  if (error instanceof ContentError) return error.code === "conflict" ? CANCEL.startRunning : error.message;
  return CANCEL.failed;
}

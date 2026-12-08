// One agent's bridge: `gp bridge` in its container (`docker exec -i <container> gp bridge`), kept running while Desktop runs the agent
// and this plugin is on, and started again when it ends. Desktop's deliveries are written to its stdin; its stdout's lines are judged
// (protocol.ts) and only GHOST Protocol's own Buzz tools are asked of Desktop, at most IN_FLIGHT_MAX at once. Nothing a line says is
// logged, and no credential crosses: Desktop signs each answer itself.
import type { Call, Proc, StartDocker } from "../docker";
import { answerFor, BRIDGE_VERSION, failureFor, IN_FLIGHT_MAX, judgeLine, line, MAX_LINE, type RpcMessage } from "./protocol";

/** Desktop's Buzz tools for the agent: one JSON-RPC message in, its answer out (Buzz's `McpHandler`). */
export type McpHandler = (message: unknown) => Promise<unknown>;

export type LinkDeps = Readonly<{
  start: StartDocker;
  /** `docker exec -i <container> gp bridge`. */
  call: Call;
  agent: string;
  relay: string;
  /** Desktop's tools for the agent now, or undefined while Desktop does not run it. Asked again for each request. */
  tools(): McpHandler | undefined;
  /** Counts of what was dropped or refused, by kind only. */
  note?(what: string): void;
  /** Waits before a new start, growing to the last. */
  backoffMs?: readonly number[];
  setTimer?(f: () => void, ms: number): unknown;
  clearTimer?(t: unknown): void;
}>;

/** Deliveries kept while the bridge is not up, oldest dropped first: the hub in the container keeps more. */
const HELD_MAX = 20;
const BACKOFF = [1000, 2000, 5000, 10_000, 30_000];
const encoder = new TextEncoder();

export type Link = Readonly<{
  /** Hands a delivery to the agent: written at once when the bridge is up, else held for it. */
  deliver(delivery: Readonly<Record<string, unknown>>): void;
  /** Whether `gp bridge` runs now. */
  up(): boolean;
  /** Buzz Desktop's words when it last refused to act for the agent (a sign-in that lapsed, a key its organization does not know), until it acts again. */
  refusal(): string | undefined;
  stop(): Promise<void>;
}>;

export function startLink(d: LinkDeps): Link {
  const setTimer = d.setTimer ?? ((f, ms) => setTimeout(f, ms));
  const clearTimer = d.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  const backoff = d.backoffMs ?? BACKOFF;
  const note = d.note ?? (() => {});
  let proc: Proc | undefined;
  let wanted = true;
  let tries = 0;
  let timer: unknown;
  let inFlight = 0;
  const held: string[] = [];
  let refusal: string | undefined;

  const write = (p: Proc, text: string) => {
    p.write(text).catch(() => note("a write to the bridge failed"));
  };

  const answer = async (p: Proc, id: string, message: RpcMessage) => {
    const notification = message.id === undefined || message.id === null;
    if (!notification && inFlight >= IN_FLIGHT_MAX) {
      note("refused: too many requests at once");
      write(p, line({ t: "mcp-reply", id, message: { jsonrpc: "2.0", id: message.id, error: { code: -32000, message: "too many Buzz requests at once; try again" } } }));
      return;
    }
    const tools = d.tools();
    if (!tools) {
      if (!notification) write(p, line({ t: "mcp-reply", id, message: { jsonrpc: "2.0", id: message.id, error: { code: -32000, message: "Buzz Desktop does not run this agent now" } } }));
      return;
    }
    if (!notification) inFlight++;
    try {
      const reply = await tools(message);
      refusal = undefined;
      if (!notification) write(p, line({ t: "mcp-reply", id, message: answerFor(message, reply) }));
    } catch (error) {
      refusal = error instanceof Error ? error.message.slice(0, 300) : "Buzz Desktop could not act for the agent";
      const failed = failureFor(message, error);
      if (failed) write(p, line({ t: "mcp-reply", id, message: failed }));
    } finally {
      if (!notification) inFlight--;
    }
  };

  const take = (p: Proc, text: string) => {
    const judged = judgeLine(text);
    switch (judged.kind) {
      case "hello":
        return;
      case "drop":
        return note(`dropped: ${judged.why}`);
      case "refuse":
        note("refused: a method or tool off the list");
        if (judged.answer) write(p, line({ t: "mcp-reply", id: judged.id, message: judged.answer }));
        return;
      case "ask":
        void answer(p, judged.id, judged.message);
        return;
    }
  };

  const again = () => {
    if (!wanted || timer !== undefined) return;
    const wait = backoff[Math.min(tries++, backoff.length - 1)] ?? 30_000;
    timer = setTimer(() => {
      timer = undefined;
      void open();
    }, wait);
  };

  const open = async () => {
    if (!wanted || proc) return;
    let pending = "";
    let size = 0;
    let p: Proc;
    try {
      p = await d.start(d.call, {
        onStdout: (data) => {
          let rest = data;
          for (;;) {
            const nl = rest.indexOf("\n");
            if (nl < 0) {
              pending += rest;
              size += encoder.encode(rest).length;
              // A line that never ends is no line: the stream is cut, and started again.
              if (size > MAX_LINE) {
                note("dropped: a line over the size cap; the bridge starts again");
                pending = "";
                size = 0;
                void p.kill();
              }
              return;
            }
            const text = pending + rest.slice(0, nl);
            rest = rest.slice(nl + 1);
            pending = "";
            size = 0;
            if (encoder.encode(text).length > MAX_LINE) note("dropped: a line over the size cap");
            else if (text.trim() !== "") take(p, text);
          }
        },
        onStderr: () => {},
      });
    } catch {
      again();
      return;
    }
    if (!wanted) {
      void p.kill();
      return;
    }
    proc = p;
    tries = 0;
    write(p, line({ t: "hello", v: BRIDGE_VERSION, agent: d.agent, relay: d.relay }));
    for (const text of held.splice(0)) write(p, text);
    void p.exited.then(() => {
      if (proc === p) proc = undefined;
      again();
    });
  };

  void open();
  return {
    deliver(delivery) {
      const text = line({ ...delivery, t: "delivery" });
      if (proc) return write(proc, text);
      held.push(text);
      if (held.length > HELD_MAX) {
        held.shift();
        note("dropped: a delivery while the bridge was down");
      }
    },
    up: () => proc !== undefined,
    refusal: () => refusal,
    async stop() {
      wanted = false;
      if (timer !== undefined) clearTimer(timer);
      timer = undefined;
      const p = proc;
      proc = undefined;
      if (p) {
        await p.end().catch(() => {});
        await p.kill().catch(() => {});
      }
    },
  };
}

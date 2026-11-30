// A stand-in for Buzz's `host.request`, `host.prepareRemoteAgentAuthorization` and `host.spawn` for the content machine's tests. Requests are
// answered by a route table (method and path, the order service's or the bucket's), and every request, signature and process is recorded,
// so a test can see exactly what the plugin sent. As the real host, each is a method: called on anything but the host, it throws.
import type { Host, HostRequest, HostResponse, OwnerAuthorization, SpawnOptions } from "../../../src/buzz";
import manifest from "../../../manifest.json" with { type: "json" };

export const OWNER = "a".repeat(64);
export const AGENT = "b".repeat(64);
export const ORDER = "11111111-2222-4333-8444-555555555555";
export const CODE = "0123456789abcdef0123456789abcdef";
export const TOKEN = "c".repeat(32);
export const SIG = "d".repeat(128);
export const COMMUNITY = "wss://relay.example.com";
export const API = "https://content-api.megatech.systems";

export type Answer = Readonly<{ status: number; body?: unknown; headers?: Record<string, string> }> | "throw";
/** `METHOD /path` (no origin, no query) to an answer, or a list of answers given in turn (the last repeats). */
export type Routes = Record<string, Answer | Answer[]>;

export type Sent = Readonly<{ method: string; url: string; path: string; headers: Record<string, string>; body: unknown; timeoutMs: number | undefined }>;
export type Spawned = Readonly<{ id: string; args: readonly string[]; stdin: string; program: string; declared: readonly string[] }>;

export const json = (status: number, body: unknown, headers: Record<string, string> = {}): Answer => ({ status, body, headers });
export const fail = (status: number, error: string, headers: Record<string, string> = {}): Answer => json(status, { ok: false, error }, headers);

export const machineBody = (state = "created", over: Record<string, unknown> = {}) => ({
  ok: true,
  machine: { agentPubkey: AGENT, orderId: ORDER, state, senders: [OWNER], relayUrl: COMMUNITY, createdAt: 1, updatedAt: 2, lastStatus: null, lastSeenAt: null, ...over },
});
export const sessionBody = (pubkey = OWNER) => ({ ok: true, sessionToken: TOKEN, pubkey, expiresAt: Date.now() + 2 * 3600_000 });
export const challengeBody = (code = CODE) => ({ ok: true, code, expiresAt: Date.now() + 5 * 60_000 });

type Declared = { id: string; program: string; args?: string[] };

export function contentHost(routes: Routes, options: { owner?: string; tagOwner?: string; spawn?: Record<string, { code: number | null; stdout?: string; stderr?: string } | "missing"> } = {}) {
  const sent: Sent[] = [];
  const signed: string[] = [];
  const spawned: Spawned[] = [];
  const turns = new Map<string, number>();
  const host: Host = {
    async request(this: unknown, input: HostRequest): Promise<HostResponse> {
      if (this !== host) throw new Error("request must be called on the host");
      const url = new URL(input.url);
      const method = input.method ?? "GET";
      const key = `${method} ${url.pathname}`;
      sent.push({ method, url: input.url, path: url.pathname, headers: { ...(input.headers ?? {}) }, body: input.body === undefined ? undefined : JSON.parse(input.body), timeoutMs: input.timeoutMs });
      const route = routes[key];
      if (route === undefined) return { status: 404, headers: {}, body: JSON.stringify({ ok: false, error: "not_found" }) };
      const list = Array.isArray(route) ? route : [route];
      const turn = turns.get(key) ?? 0;
      turns.set(key, turn + 1);
      const answer = list[Math.min(turn, list.length - 1)] as Answer;
      if (answer === "throw") throw new Error("network down");
      return { status: answer.status, headers: answer.headers ?? {}, body: typeof answer.body === "string" ? answer.body : JSON.stringify(answer.body ?? {}) };
    },
    async prepareRemoteAgentAuthorization(this: unknown, value: string): Promise<OwnerAuthorization> {
      if (this !== host) throw new Error("prepareRemoteAgentAuthorization must be called on the host");
      signed.push(value);
      return ["auth", options.tagOwner ?? options.owner ?? OWNER, "", SIG];
    },
    async spawn(this: unknown, id: string, spawnOptions: SpawnOptions = {}) {
      if (this !== host) throw new Error("spawn must be called on the host");
      const declared = (manifest.host.processes as Declared[]).find((process) => process.id === id);
      if (declared === undefined) throw new Error(`process ${id} is not declared`);
      const script = options.spawn?.[id];
      if (script === undefined || script === "missing") throw new Error(`program not found: ${declared.program}`);
      const record = { id, args: [...(spawnOptions.args ?? [])], stdin: "", program: declared.program, declared: declared.args ?? [] };
      spawned.push(record);
      let resolve!: (code: number | null) => void;
      const exited = new Promise<number | null>((r) => (resolve = r));
      return {
        exited,
        async write(data: string) {
          record.stdin += data;
        },
        async end(data?: string) {
          if (data !== undefined) record.stdin += data;
          if (script.stdout) spawnOptions.onStdout?.(script.stdout);
          if (script.stderr) spawnOptions.onStderr?.(script.stderr);
          resolve(script.code);
        },
        async kill() {
          resolve(null);
        },
      };
    },
  };
  return { host, sent, signed, spawned };
}

/** A storage in memory, the shape the stores read. */
export function memoryStorage() {
  const memory = new Map<string, string>();
  return { memory, storage: () => ({ getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => void memory.set(key, value) }) };
}

/** A signal that never aborts. */
export const NEVER = new AbortController().signal;

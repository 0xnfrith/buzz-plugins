// Registers the built plugin the way Buzz registers an installed one, with these changes, each because the web build lacks what a signed-in desktop app has:
//  - the host's attestation call reaches the harness's broker, and the spec cannot sign as the harness's user: the spec exposes a fake host as `window.__vouchAuthorize` (a made-up user whose key really signs), and the plugin is
//    given that user's key as the signed-in one (`window.__vouchViewer`);
//  - the requests are the spec's own: the session's `read` asks `window.__vouchRead` and its outbox's `send` gives the message to `window.__vouchSend`, so the spec decides what the channel holds and reads what was sent.
// Nothing in the plugin knows the difference.
import * as vouch from "./plugin.js";
import manifest from "./manifest.json";

declare global {
  interface Window {
    __vouchAuthorize?: (agent: string) => Promise<unknown>;
    __vouchRead?: (filters: unknown) => Promise<unknown[]>;
    __vouchSend?: (input: unknown) => Promise<string>;
    __vouchViewer?: string;
  }
}

export const vouchFixture = {
  manifest: { id: manifest.id, name: manifest.name, apiVersion: 1 as const },
  module: {
    inject: vouch.inject,
    apply(ctx: any) {
      ctx.host.prepareRemoteAgentAuthorization = (agent: string) => window.__vouchAuthorize!(agent);
      const session = {
        read: (filters: unknown) => window.__vouchRead!(filters),
        outbox: { supports: (kind: number) => kind === 9, send: (input: unknown) => (void window.__vouchSend!(input), "sent-1") },
      };
      const relay = { snapshot: () => ({ ...ctx.relay.snapshot(), viewer: window.__vouchViewer, session }), subscribe: (l: () => void) => ctx.relay.subscribe(l) };
      // Buzz's context has its methods on its prototype: everything but `relay` is the real one, each method bound to it.
      return vouch.apply(new Proxy(ctx, { get: (target, prop) => (prop === "relay" ? relay : ((v) => (typeof v === "function" ? v.bind(target) : v))(Reflect.get(target, prop))) }));
    },
  },
};

// PROTOTYPE. A door for agents that run outside the Buzz app: a message from the owner's own agent, in one exact form, gets a card,
// and the owner's press files it with Buzz's own plugin requests (or its installer, for an update by link). No imports, no host access.
export const inject = ["react", "conversation", "relay", "navigation"];

/** Agents trusted without the owner's signature on their profile. For the prototype only: ghost's profile does not carry one yet. */
const LISTED_AGENTS = ["c3715030c8a8367cffbdd96f09805e4e62f3ad4517001566df5debb228f6d29d"];

const SELF = "megatech.plugin-door";
const STORE = "megatech.plugin-door.v1";
const KEPT = 200;
/** A request older than this is expired: no press can start it any more. */
const LIFE_S = 24 * 60 * 60;
/** How far an agent's clock may be ahead. */
const AHEAD_S = 15 * 60;

const ID = "[a-z][a-z0-9-]*(?:\\.[a-z0-9-]+)*";
// The whole message, from its first character to its last. A quote, a code block or a word around it is another text.
const FORM = new RegExp(`^Plugin request: (remove|turn on|turn off|update) (${ID})\\nWhy: ([^\\n]{1,300})\\n\\[Open it in Buzz\\]\\((buzz://[^\\s()]{1,3000})\\)\\n?$`);
const ACTIONS = {
  remove: { api: "remove", noun: "remove", did: "Removed" },
  "turn on": { api: "enable", noun: "turn on", did: "Turned on" },
  "turn off": { api: "disable", noun: "turn off", did: "Turned off" },
  update: { api: "update", noun: "update", did: "Updated" },
};

/** "closed": the review of an update ended with no change. Buzz does not say whether the owner declined, or the download failed. */
const DECIDED = ["approved", "declined", "closed"];

/** What a message asks for, or undefined. Pure: it says nothing about who may ask. */
export function parse(content) {
  if (typeof content !== "string") return undefined;
  const found = FORM.exec(content);
  if (!found) return undefined;
  const [, action, id, why, link] = found;
  const reason = why.trim();
  // Control, direction and invisible characters could make a reason read as something else.
  if (id.length > 80 || !reason || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(reason)) return undefined;
  if (action !== "update") return link === `buzz://settings?section=plugins&pluginId=${id}` ? { action, id, reason } : undefined;
  let url;
  try {
    url = new URL(link);
  } catch {
    return undefined;
  }
  const keys = [...url.searchParams.keys()];
  const [of, at, sha256] = ["id", "url", "sha256"].map((key) => url.searchParams.get(key));
  if (!/^buzz:\/\/plugin-install\?/.test(link) || keys.length !== 3 || new Set(keys).size !== 3) return undefined;
  if (of !== id || !/^https:\/\/[^\s?#@]+$/.test(at ?? "") || !/^[0-9a-f]{64}$/.test(sha256 ?? "")) return undefined;
  return { action, id, reason, url: at, sha256 };
}

/** The owner's answer, posted under the owner's key: our own fixed words and the checked id, never a word of the agent's. */
export const answerText = (decision, action, id) => `Plugin request ${decision}: ${action} ${id}`;

export function apply(ctx) {
  const React = ctx.react;
  const h = React.createElement;
  const optional = (name) => {
    try {
      return ctx.reflect.get(name);
    } catch {
      return undefined;
    }
  };
  const session = () => {
    const now = ctx.relay.snapshot();
    return now?.status === "ready" ? now.session : undefined;
  };

  // Who may ask ------------------------------------------------------------------------------------------------------------------
  /** "verified": the owner's own signature stands in the agent's signed profile, and Buzz checked it. "listed": on this file's list. */
  function trust(author) {
    const live = session();
    if (!live?.viewer || author === live.viewer) return undefined;
    if (live.profiles.owner?.(author) === live.viewer) return "verified";
    return LISTED_AGENTS.includes(author) ? "listed" : undefined;
  }
  /** The message is the author's own, whole and first text: not signed by another key, not edited, not a copy of someone's words. */
  const firstHand = (message) =>
    (message.signerId === undefined || message.signerId === message.authorId) &&
    !message.edited && !message.editId && !message.forward && !message.relayedFrom && !message.workflowOwnerId;
  const asked = (message) => (firstHand(message) ? parse(message.content) : undefined);

  // A row asks once whether a message is ours. Buzz may not have checked the author's profile by then, so ask for it and register
  // the renderer again when the answer comes: that is what makes the rows ask again.
  const undecided = new Set();
  function matches(message) {
    if (!asked(message)) return false;
    if (trust(message.authorId)) return true;
    const live = session();
    if (live && message.authorId !== live.viewer && !undecided.has(message.authorId)) {
      undecided.add(message.authorId);
      void live.profiles.ensure([message.authorId], "background").catch(() => {});
    }
    return false;
  }

  // What this computer knows of each request, by message id ----------------------------------------------------------------------
  const listeners = new Set();
  let known = {};
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? "{}");
    if (saved && typeof saved === "object" && !Array.isArray(saved)) known = saved;
  } catch {
    // Unreadable: start empty. The worst case is a card that asks again.
  }
  const read = (id) => (Object.hasOwn(known, id) ? known[id] : undefined);
  function write(id, value) {
    const { [id]: _old, ...rest } = known;
    known = Object.fromEntries([...Object.entries(rest), ...(value ? [[id, value]] : [])].slice(-KEPT));
    try {
      localStorage.setItem(STORE, JSON.stringify(known));
    } catch {
      // Kept in memory only.
    }
    for (const listener of listeners) listener();
  }
  const subscribe = (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };

  // Buzz's own mechanism ---------------------------------------------------------------------------------------------------------
  function door() {
    const service = optional("pluginRequests");
    return typeof service?.forAgent === "function" && typeof service.subscribe === "function" ? service : undefined;
  }
  const nameOf = (author) => {
    const name = session()?.profiles.snapshot().get(author)?.name;
    return (typeof name === "string" ? name.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, 60) : "") || `agent ${author.slice(0, 8)}`;
  };
  const asAgent = (author) => {
    const agent = door()?.forAgent({ pubkey: author, name: nameOf(author), live: () => !!trust(author) });
    return ["list", "request", "status", "disable"].every((key) => typeof agent?.[key] === "function") ? agent : undefined;
  };
  /** The names seen on this computer, so that a card can still name a plugin that is gone. */
  const names = new Map();
  async function installed(author, id) {
    const answer = await asAgent(author)?.list();
    if (!Array.isArray(answer?.plugins)) throw new Error("no list");
    const found = answer.plugins.find((plugin) => plugin.id === id);
    if (found) names.set(id, found.name);
    return found;
  }
  /** What the list says after a decision, so that the answer reports what is so and not what was meant to be. */
  async function isDone(author, ask) {
    const plugin = await installed(author, ask.id);
    if (ask.action === "remove") return !plugin;
    if (ask.action === "update") return plugin?.revision === ask.sha256;
    return plugin?.enabled === (ask.action === "turn on");
  }

  // The answer, in the request's thread -------------------------------------------------------------------------------------------
  function settle(message, ask, decision) {
    if (DECIDED.includes(read(message.id)?.state)) return;
    let told = false;
    try {
      const root = message.threadRootId ?? message.id;
      const say = (mentions) => session().messages.reply(message.channelId, root, answerText(decision, ask.action, ask.id), mentions, [], message.id);
      try {
        say([message.authorId]);
      } catch {
        // Buzz mentions members of the room only. Without the mention the answer still stands in the thread.
        say([]);
      }
      told = true;
    } catch (error) {
      console.warn("plugin-door: the answer was not sent", error);
    }
    write(message.id, { state: decision, told });
  }

  // Requests filed since this copy started. Buzz forgets its own when it restarts, and then `status` says "expired".
  const filed = new Map();
  /** Updates whose review is open now. */
  const reviewing = new Set();
  async function follow() {
    for (const [messageId, { message, ask, requestId }] of [...filed]) {
      const state = asAgent(message.authorId)?.status(requestId)?.state;
      if (state === "pending") continue;
      filed.delete(messageId);
      if (state === "declined") settle(message, ask, "declined");
      else if (state === "approved" && (await isDone(message.authorId, ask).catch(() => false))) settle(message, ask, "approved");
      else write(messageId, undefined);
    }
  }
  if (door()) ctx.effect(() => door().subscribe(() => void follow()));

  const expired = (message) => {
    const age = Date.now() / 1000 - message.createdAt;
    return age > LIFE_S || age < -AHEAD_S;
  };
  const openPlugins = async (pluginId) => {
    const page = { version: 1, kind: "settings", section: "plugins" };
    try {
      await ctx.navigation.open(pluginId ? { ...page, pluginId } : page);
    } catch (error) {
      // Buzz before 1.0.17 doesn't know a plugin's own page.
      if (!pluginId) throw error;
      await ctx.navigation.open(page);
    }
  };

  /** The owner pressed. Everything is checked again, now: the card may have stood there for hours. */
  async function start(message) {
    const ask = asked(message);
    if (!ask || !trust(message.authorId)) throw new Error("This message can no longer ask for anything.");
    if (expired(message)) throw new Error("This request is too old. Ask for a new one.");
    if (ask.action === "update") {
      const installer = optional("pluginInstaller");
      if (typeof installer?.requestInstall !== "function" || !installer.sources?.includes("url")) throw new Error("This Buzz has no review for an update by link.");
      reviewing.add(message.id);
      write(message.id, { state: "filed" });
      const outcome = await installer.requestInstall({ id: ask.id, url: ask.url, sha256: ask.sha256 }).catch(() => "unavailable");
      reviewing.delete(message.id);
      if (outcome === "cancelled") settle(message, ask, "closed");
      else if ((outcome === "updated" || outcome === "installed") && (await isDone(message.authorId, ask).catch(() => false))) settle(message, ask, "approved");
      else {
        write(message.id, undefined);
        throw new Error("Buzz could not open its review now. Close any other plugin review and try again.");
      }
      return;
    }
    const agent = asAgent(message.authorId);
    if (!agent) throw new Error("This Buzz does not take the request.");
    if (ask.action === "turn off") {
      // Buzz has no review for this one, so the card asked, twice.
      await agent.disable(ask.id);
      if (!(await isDone(message.authorId, ask))) throw new Error("Buzz did not turn it off.");
      settle(message, ask, "approved");
      return;
    }
    const { requestId } = await agent.request({ action: ACTIONS[ask.action].api, id: ask.id, reason: ask.reason });
    if (typeof requestId !== "string") throw new Error("This Buzz answered in a way this plugin does not know.");
    filed.set(message.id, { message, ask, requestId });
    write(message.id, { state: "filed" });
    await openPlugins();
  }

  // The card ---------------------------------------------------------------------------------------------------------------------
  function Button(props) {
    const Host = optional("ui")?.Button;
    return Host ? h(Host, { size: "sm", ...props }) : h("button", { type: "button", disabled: props.disabled, onClick: props.onClick }, props.children);
  }
  const quiet = { className: "text-secondary", style: { overflowWrap: "anywhere" } };

  function Card({ message }) {
    const ask = asked(message);
    const record = React.useSyncExternalStore(subscribe, () => read(message.id));
    const trusted = React.useSyncExternalStore((listener) => session()?.profiles.subscribe(listener) ?? (() => {}), () => trust(message.authorId));
    const [plugin, setPlugin] = React.useState({ status: "loading" });
    const [confirming, setConfirming] = React.useState(false);
    const [working, setWorking] = React.useState(false);
    const [failure, setFailure] = React.useState("");
    const id = ask?.id;
    React.useEffect(() => {
      if (!id) return undefined;
      let on = true;
      const look = () =>
        installed(message.authorId, id).then(
          (found) => on && setPlugin(found ? { status: "installed", ...found } : { status: "absent" }),
          () => on && setPlugin({ status: "unknown" }),
        );
      void look();
      const timer = setInterval(look, 5000);
      return () => {
        on = false;
        clearInterval(timer);
      };
    }, [id, record, message.authorId]);
    if (!ask || !trusted) return h("p", { style: { margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" } }, message.content);

    const { noun, did } = ACTIONS[ask.action];
    const agent = nameOf(message.authorId);
    // The name is the one on this computer. The agent's message cannot choose it.
    const what = names.has(ask.id) ? `“${names.get(ask.id)}”` : ask.id;
    const filedNow = record?.state === "filed" && (filed.has(message.id) || reviewing.has(message.id));
    const press = (work) => async () => {
      setWorking(true);
      setFailure("");
      try {
        await work();
      } catch (error) {
        setFailure(error instanceof Error ? error.message : String(error));
      } finally {
        setWorking(false);
        setConfirming(false);
      }
    };

    let note;
    let buttons = [];
    const settings = (label, id) => h(Button, { key: "settings", variant: "subtle", onClick: press(() => openPlugins(id)) }, label);
    if (DECIDED.includes(record?.state)) {
      note = `${{ approved: did, declined: "Declined, nothing changed", closed: "The review was closed, nothing changed" }[record.state]}. ${record.told ? `${agent} was told in this thread.` : `${agent} was not told: the answer could not be sent.`}`;
    } else if (expired(message)) {
      note = `This request is older than a day and can't be used any more. ${agent} can ask again.`;
    } else if (ask.id === SELF) {
      note = "This card can't change the plugin that draws it. Do it in Settings.";
      buttons = [settings("Open Settings", ask.id)];
    } else if (plugin.status === "unknown" || !door()) {
      note = `This Buzz doesn't take ${agent}'s request from here. You can ${noun} the plugin yourself in Settings, under Plugins.`;
      buttons = [settings("Open Settings", ask.id)];
    } else if (plugin.status === "loading") {
      note = "Looking at your plugins…";
    } else if (filedNow) {
      note = ask.action === "update" ? "Buzz's own review is open." : "Waiting for you in Settings, under “Requested by agents”.";
      buttons = ask.action === "update" ? [] : [settings("Open the review")];
    } else if (plugin.status === "absent") {
      note = "This plugin isn't installed on this computer, so there is nothing to do.";
    } else if (ask.action === "remove" && plugin.bundled) {
      note = "This plugin is part of Buzz and can't be removed.";
    } else if ((ask.action === "turn on" && plugin.enabled) || (ask.action === "turn off" && !plugin.enabled) || (ask.action === "update" && plugin.revision === ask.sha256)) {
      note = `Nothing to do: it is already ${ask.action === "update" ? "this version" : plugin.enabled ? "on" : "off"}.`;
    } else if (confirming) {
      note = `Turn ${what} off now? It stops at once. You can turn it on again in Settings.`;
      buttons = [
        h(Button, { key: "no", variant: "subtle", disabled: working, onClick: () => setConfirming(false) }, "Cancel"),
        h(Button, { key: "yes", variant: "prominent", disabled: working, onClick: press(() => start(message)) }, "Turn off"),
      ];
    } else {
      const next = ask.action === "turn off" ? "Nothing changes until you confirm." : "Buzz's own review opens next. Nothing changes until you confirm there.";
      note = `${next} Your decision is posted in this thread under your name, so that ${agent} knows.`;
      buttons = [
        h(Button, { key: "no", variant: "subtle", disabled: working, onClick: () => settle(message, ask, "declined") }, "Decline"),
        h(Button, { key: "yes", variant: "prominent", disabled: working, onClick: ask.action === "turn off" ? () => setConfirming(true) : press(() => start(message)) }, "Review"),
      ];
    }

    const from = ask.url ? ` · new version from ${new URL(ask.url).host}, sha256 ${ask.sha256.slice(0, 12)}…` : "";
    return h(
      "section",
      {
        "aria-label": `Plugin request: ${noun} ${ask.id}`,
        style: {
          display: "flex", flexDirection: "column", gap: "var(--space-2)", boxSizing: "border-box", width: "100%", maxWidth: "36rem",
          padding: "var(--space-3)", border: "1px solid var(--border-standard)", borderRadius: "var(--radius-control)", background: "var(--surface-panel)",
        },
      },
      h("strong", { style: { overflowWrap: "anywhere" } }, `${agent} asks to ${noun} ${what}`),
      h("span", { style: { overflowWrap: "anywhere" } }, `${agent}'s reason: ${ask.reason}`),
      h("span", quiet, `${ask.id}${from}`),
      h("span", quiet, trusted === "verified" ? `${agent} is your agent: your signature is on its profile.` : `${agent}'s key is on this plugin's list. Its profile doesn't carry your signature.`),
      h("span", { ...quiet, role: "status" }, note),
      failure && h("span", { role: "alert", className: "error", style: { overflowWrap: "anywhere" } }, failure),
      buttons.length > 0 && h("div", { style: { display: "flex", flexWrap: "wrap", justifyContent: "flex-end", gap: "var(--space-1)" } }, ...buttons),
    );
  }

  // Registration, in a scope of its own that can end and start again -------------------------------------------------------------
  let shown;
  const show = () => {
    const last = shown;
    shown = (async () => {
      await (await last)?.dispose();
      return ctx.inject(["conversation"], (scope) => {
        scope.conversation.registerMessage({ id: "ask", title: "Plugin request from your agent", matches, component: Card, ownsSurface: true });
      });
    })();
    void shown.catch((error) => console.error("plugin-door", error));
  };
  show();
  ctx.effect(() => {
    let stop = () => {};
    let live;
    const heard = () => {
      const now = [...undecided].filter((author) => trust(author));
      if (!now.length) return;
      for (const author of now) undecided.delete(author);
      show();
    };
    const bind = () => {
      if (session() === live) return;
      live = session();
      stop();
      undecided.clear();
      stop = live?.profiles.subscribe(heard) ?? (() => {});
    };
    bind();
    const unbind = ctx.relay.subscribe(bind);
    return () => {
      unbind();
      stop();
    };
  });
}

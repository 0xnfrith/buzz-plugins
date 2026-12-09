# Notes

What the plugin does through Buzz's plugin API, what was checked, and against which Buzz.

- **Pinned Buzz:** block/buzz-app `51d63954c074e94497dc030b54a204d34b7471be` (the browser tests' `BUZZ_APP_REF`).
- **Through the API alone.** No DOM reach. The page and the Settings card are `ctx.pages.register` and `ctx.settingsCards.register`. Reading is `ctx.relay.snapshot().session.read` (events the host has checked). Sending is `session.outbox.send` (the host signs and publishes; no prompt). Signing is `ctx.host.prepareRemoteAgentAuthorization`.
- **The attestation call** is optional on the host's type and undocumented for plugins. It returns `["auth", owner, "", sig]`, a signature by the signed-in user's key over `sha256("nostr:agent-auth:" + agent + ":")`, with empty conditions, and refuses an agent key equal to the owner's. If a Buzz drops it, the page says this Buzz cannot sign, and nothing is sent. Without the plugin, the same attestation comes from Settings → Security → "Authorize external identity".
- **Why a `vouch` tag and not an `auth` tag.** An `auth` tag on the user's own message could be read by a relay as a claim about that message. The tag carries the same three values under its own name, and the requester rebuilds the attestation from it.
- **Checked:** unit tests (the request parser, the settings, the signing call's refusals, fixed error words, timeout and shape check, and that the attestation verifies) and the browser suite in Buzz's web build (the page, the confirm, Cancel, the reply's exact tags and that its signature verifies, the Settings card). The web build's harness user cannot sign for the spec, so the spec gives the host a made-up user whose key really signs, and the session's read and send are the spec's.
- **Not checked yet:** a run in the desktop app by hand, and against a real relay.

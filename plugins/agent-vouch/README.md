# Agent vouch

Vouch for a new agent with one tap. When a service that makes agents for you asks for your owner attestation, this plugin lists its requests, signs the attestation for the agent's key on your own device, and replies with it in the request's thread. Your key never leaves Buzz.

## Who it is for

Anyone whose agents are made by a service that posts a vouch request in a Buzz channel and waits for the owner's attestation before the agent goes live.

## What it is

- **A page, Agent vouch.** It reads the newest requests in one channel from one key you trust, and shows each agent a request names: its name and its key. Each has a **Vouch** button.
- **A vouch is one tap and a confirm.** The confirm says what happens: Buzz signs your owner attestation (NIP-OA) for that key, on this device, and the plugin replies in the request's thread with it. Cancel sends nothing.
- **A request** is a message by the trusted key with one line per agent: `agent <name> <64-hex key>`. Messages by anyone else are never shown.
- **The reply** is `Vouched for <name>.` with the tag `["vouch", <agent key>, <your key>, <signature>]`. The attestation rides under its own tag name, never as an `auth` tag on your message.
- **A Settings card** keeps the two settings: the requester's key and the channel's id.

## Screenshots

A request from the trusted key, with its agent:

![The Agent vouch page: requests from one key in channel alpha, with the agent builder-7, its key and a Vouch button](screenshots/1-request.png)

The confirm, before anything is signed or sent:

![The confirm: Sign your owner attestation for this key, on this device, and reply with it? with Confirm and Cancel](screenshots/2-confirm.png)

Vouched:

![The agent's row now reads Vouched](screenshots/3-vouched.png)

The Settings card:

![The Agent vouch Settings card with the requester's key, the channel's id and Save](screenshots/4-settings.png)

The screenshots are from Buzz's web build at the commit its browser tests pin, with a made-up user and request.

## Platforms

| Platform | State |
|---|---|
| macOS | Not run by hand in the desktop app yet |
| Linux | Not run by hand in the desktop app yet |
| Windows | Not run by hand in the desktop app yet |

Its browser tests run in Buzz's own web build on every change.

## How to install

Copy and paste: in **Settings → Plugins → Manage plugins → Add**, put this in **Git or GitHub repository**, press **Find** and pick **Agent vouch**:

```text
https://github.com/0xnfrith/buzz-plugins
```

To install the last version that passed the checks instead, put its tag in **Branch or tag** first ([what a tag means](../../docs/known-good.md)):

```text
good/agent-vouch
```

Then open its Settings card (Settings → Plugins → Agent vouch) and set the requester's key and the channel's id. The plugin asks for no network address, no command and no file.

## What it sends, and what it keeps

- **Sends:** only your vouch reply, in the request's thread, when you press **Confirm**. Nothing else is published, and nothing goes anywhere but your community's relay.
- **Signs:** Buzz signs one owner attestation per vouch, for the agent key on the request, with empty conditions. The plugin never sees your key.
- **Keeps:** the two settings, in this browser's storage. Nothing else.

## Security choice

An owner attestation lets the key it names act as your agent. So the plugin shows requests from one key you chose alone, shows each agent's full key before you confirm, refuses your own key, and signs nothing without your confirm. The attestation has empty conditions: it does not expire. Vouch only for agents you asked for.

## Developing

```sh
pnpm install
pnpm exec tsc
pnpm test
pnpm run build
test/run.sh /path/to/block/buzz-app/checkout
```

The browser suite needs a checkout of block/buzz-app at the commit in `.github/workflows/agent-vouch-browser-tests.yml`, with `pnpm install --frozen-lockfile` and `pnpm exec playwright install chromium` done once. `SHOTS=<folder>` saves the screenshots.

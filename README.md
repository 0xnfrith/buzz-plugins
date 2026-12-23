<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/banner-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="assets/banner-light.svg">
  <img alt="MEGATECH: Buzz plugins" src="assets/banner-dark.svg" width="100%">
</picture>

<p align="center">Welcome. These are plugins for <a href="https://github.com/block/buzz-app">Buzz</a>, Block's open-source chat app: pick one, read it, install it.</p>

<p align="center">
  <a href="https://github.com/block/buzz-app"><img alt="Works with Buzz 1.0" src="https://img.shields.io/badge/works%20with-Buzz%201.0-00d4ff?style=flat-square&labelColor=12161c"></a>
  <a href="#the-plugins"><img alt="4 plugins, 4 cooking" src="https://img.shields.io/badge/plugins-4%20%2B%204%20cooking-00d4ff?style=flat-square&labelColor=12161c"></a>
  <a href="LICENSE"><img alt="Apache License 2.0" src="https://img.shields.io/badge/license-Apache%202.0-00d4ff?style=flat-square&labelColor=12161c"></a>
  <br>
  <a href="https://megatech.systems"><b>megatech.systems</b></a>
</p>

## The plugins

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="plugins/vim"><img src="assets/cards/vim.svg" width="100%" alt="Vim mode: the cursor on a message, a thread pane, visual mode"></a>
      <br><b><a href="plugins/vim">Vim mode</a></b>
      <br>Move through Buzz with vim keys: messages, channels, threads, pages and the message box.
    </td>
    <td width="50%" valign="top">
      <a href="plugins/beeper"><img src="assets/cards/beeper.svg" width="100%" alt="Beeper: the chat list and a chat, a reply sending, a refused reply"></a>
      <br><b><a href="plugins/beeper">Beeper</a></b>
      <br>Your Beeper chats inside Buzz, read and answered through Beeper Desktop on the same computer.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="plugins/linear"><img src="assets/cards/linear.svg" width="100%" alt="Linear: the board, a card being dragged, the details panel"></a>
      <br><b><a href="plugins/linear">Linear</a></b>
      <br>Your Linear board inside Buzz. Drag a card to another column to change its state.
    </td>
    <td width="50%" valign="top">
      <a href="plugins/artifacts"><img src="assets/cards/artifacts.svg" width="100%" alt="Artifacts: a public Claude artifact, a sample permissions page, as a browser shows it"></a>
      <br><b><a href="plugins/artifacts">Artifacts</a></b>
      <br>Your saved web pages, such as Claude artifacts, in Buzz's built-in browser. macOS only.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="plugins/agent-skills-highlighter"><img src="assets/cards/agent-skills-highlighter.svg" width="100%" alt="Agent Skills Highlighter: a highlighted skill and its card"></a>
      <br><b><a href="plugins/agent-skills-highlighter">Agent Skills Highlighter</a></b> · 🍳 <i>cooking</i>
      <br>A <code>/skill-name</code> in a message lights up, and its card says what the skill is.
    </td>
    <td width="50%" valign="top">
      <a href="docs/building.md"><img src="assets/cards/your-plugin.svg" width="100%" alt="Your plugin: read the build guide"></a>
      <br><b><a href="docs/building.md">Your plugin</a></b>
      <br>Build your own. The build guide has every rule we follow.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="plugins/megatech-ui"><img src="assets/cards/megatech-ui.svg" width="100%" alt="Megatech UI: a number on each unread direct message, in the dark and the light theme, and its switch"></a>
      <br><b><a href="plugins/megatech-ui">Megatech UI</a></b> · 🍳 <i>cooking</i>
      <br>An unread direct message shows how many messages wait, where Buzz shows only a dot.
    </td>
  </tr>
</table>

<sub>🍳 cooking means a work in progress: it runs and is tested, and it will still change. Also here: <a href="plugins/key-probe"><code>plugins/key-probe</code></a>, a measuring tool for the vim tests. You do not need it.</sub>

## Install in 3 steps

In the Buzz **desktop** app (the browser build cannot install plugins):

1. Open **Settings → Plugins → Manage plugins** and press **Add**.
2. Enter `https://github.com/0xnfrith/buzz-plugins` as the **Git or GitHub repository** and press **Find**. Or load a plugin's **folder**, such as `plugins/vim`, from a clone.
3. Pick the plugin, press **Continue**, review what it asks for, and press **Install plugin**.

Copy and paste. The repository, for **Git or GitHub repository**:

```text
https://github.com/0xnfrith/buzz-plugins
```

Or get the files and load a plugin's folder (such as `plugins/vim`) with **Browse**:

```sh
git clone https://github.com/0xnfrith/buzz-plugins.git
```

The last version of a plugin that passed the checks, for **Branch or tag** (Vim mode here; [what a tag means](docs/known-good.md)):

```text
good/vim
```

Some plugins need one more step, such as pasting your own token or key: each plugin's page says how. Updating, turning a plugin off and safe mode are in [`docs/install.md`](docs/install.md).

**GHOST Protocol** needs more than the plugin: Docker, a paid Claude plan (Pro, Max, Ultra, Team or Enterprise), and a relay with owner attestations on (`BUZZ_ALLOW_NIP_OA_AUTH=true`, turned on by its admin; off by default). A relay without it is not supported yet. The owner key that signs the attestation must itself be a member of the relay (your own Buzz account there is). Start at [its plugin page](plugins/ghost-protocol#before-you-start), then GHOST Protocol's own [quick start](https://github.com/0xnfrith/ghost-protocol/blob/main/docs/quick-start.md). [`plugins/ghost-protocol/AGENTS.md`](plugins/ghost-protocol/AGENTS.md) has the whole chain, from adding the plugin to a running agent.

> [!IMPORTANT]
> Plugins run as trusted code inside the app, not in a sandbox. Read the code before you install it; it is all plain JavaScript.

## What runs where

| Plugin | macOS | Linux | Windows |
| --- | --- | --- | --- |
| [Vim mode](plugins/vim) | should work, untested | **works, tested** | should work, untested |
| [Beeper](plugins/beeper) | should work, untested | **works, tested** ¹ | should work, untested |
| [Linear](plugins/linear) | should work, untested | **works, tested** | should work, untested ² |
| [Artifacts](plugins/artifacts) | should work, untested ³ | not supported | not supported |
| [Agent Skills Highlighter](plugins/agent-skills-highlighter) 🍳 | **works, tested** ⁵ | **works, tested** | not supported ⁴ |
| [Agent Stats](plugins/agent-stats) 🍳 | should work, untested | should work, untested ⁶ | should work, untested |
| [Megatech support](plugins/megatech-support) (coming soon) | should work, untested | works against a mock only ⁷ | should work, untested |
| [Agent vouch](plugins/agent-vouch) 🍳 | should work, untested | should work, untested | should work, untested |
| [Megatech UI](plugins/megatech-ui) 🍳 | should work, untested ⁹ | should work, untested ⁹ | should work, untested ⁹ |
| [GHOST Protocol](plugins/ghost-protocol) | one hand run worked ⁸ | should work, untested ⁸ | not checked ⁸ |

"Tested" means run by hand in the Buzz 1.0 desktop app on that system. Every plugin is also tested in Buzz's own web build, in headless Chromium, and each plugin's page says what was and was not checked.

<sub>¹ Against a fake Beeper Desktop; it has not been run against a real one yet. ² Windows has no key store the plugin can reach, so the key is kept in the app's profile as plain text, and the plugin says so. ³ Needs macOS 14 or later. The built-in browser it opens pages in has not been run yet; its page and Settings card have, on Linux. ⁴ It needs <code>sh</code>, which Windows does not have. ⁵ On a Mac, the highlight, the card, its description and its source line were run; the rest of its checks ran on Linux and in the browser tests. ⁶ In Buzz's web build only, in headless Chromium; the desktop app has not run it. ⁷ Coming soon: the support service does not exist yet, so the plugin talks to a placeholder address and is tested against a fake service. It has run in Buzz's web build and, in an earlier version, in the desktop app on Linux; the desktop app has not run its latest change. ⁸ It checks that Docker is running, makes an agent from New agent and shows one agent's status, with four buttons. It runs in Buzz's web build with the program call replaced by a fake `docker`, because only the desktop app can start a program. One hand run on a Mac worked: an agent made in the desktop app ran, with Claude active and the relay connected, and answered a direct message (that run was before the Harness entry was renamed Megatech and had three choices); OrbStack was used on the Mac run. Docker Desktop is the engine Buzz's docs expect, but it has not been run here. Not run yet: the Megatech Harness entry and its three choices in the desktop app, a stranger's own install through the Git importer (the plugin was already installed on that Mac), the address way of signing in to Claude, the desktop app on Windows and on Linux, Docker Desktop and other Docker engines; nobody has checked whether Buzz can start `docker` on Windows. In CI it has not met a real GHOST Protocol: its `pull` entry names the public v0.23.34 image, the one that release's `get.sh` pins. Once its workflow is switched on, the pin moves to each release by itself, in a pull request whose full CI runs first, and is not run by hand first (v0.22.0 was pulled and checked by hand on Linux, v0.16.0 was started there, and the plugin's own create flow was run by hand against the v0.15.2 image, as far as the attestation; see "Not covered" in the plugin's README). ⁹ In Buzz's web build only, in headless Chromium, at the commit the tests are pinned to (v1.0.2) and at Block's v1.0.22; the desktop app has not run it.</sub>

## For builders

Start from Block's own starter (`buzzodz plugin init`, see [Block's plugin docs](https://github.com/block/buzz-app/blob/main/docs/plugin-architecture.md)), then follow [`docs/building.md`](docs/building.md): the plugin API first, the page DOM only where the API stops; colours from the host's theme; everything cleaned up when the plugin is updated; no network, no keys and no eval, except a connector to one declared service with the user's own credential; measure before and after big changes; test against Buzz's own web build.

**Tests.** `tools/check/check` runs, on your machine, the tests CI would run for your branch, each with the command its workflow runs (the workflows call it too: `tools/check/check <row>/<job>`), and on a green run of a committed, clean worktree writes a record of the commit to `~/.gp/checks/<owner>/<repo>/<commit>` (owner and repo read from `origin`). `tools/check/check rows` lists the jobs. Node is one exact version, in `.github/check/node-version`, which every workflow reads; pnpm is `pnpm@12.16.1` through corepack; the script refuses another Node or pnpm. What it cannot run on a builder's machine it skips by name, with the reason, and never counts as passed: the macOS job of the GHOST Protocol fake docker tests (`needs_macos`), the GHOST Protocol install check, which imports the pushed branch from GitHub (`needs_pushed_branch`), the Vim key latency gate, which is the CI runner's numbers (`ci_runner_timing`), the AI sorter's tests without its pinned Bun build (`bun_not_pinned_build`), Linear's real Secret Service tests without `dbus-run-session`, `gnome-keyring-daemon` and `secret-tool` (`needs_secret_service`), and the browser suites without a checkout of block/buzz-app at the workflows' `BUZZ_APP_REF` (`needs_buzz_app`, `app_not_at_BUZZ_APP_REF`): set `BUZZ_APP_DIR` to one, or make one with `plugins/ghost-protocol/test/local.sh browser`. Megatech UI has a second browser job, at the newer release its workflow names: run `tools/check/check megatech-ui/browser-newest` with `BUZZ_APP_DIR` set to a checkout there (else it is skipped with `app_not_at_MEGATECH_UI_NEWEST_REF`).

To send a change, see [`CONTRIBUTING.md`](CONTRIBUTING.md). One rule worth knowing first: a change to a key of vim mode must add the key to the latency suite, which fails a pull request whose p99 key-to-paint time is over 50 ms.

<details>
<summary><b>Folder map</b></summary>

```
plugins/              plugins you can install, one folder each
  vim/                vim mode for Buzz
  beeper/             your Beeper inbox inside Buzz
  linear/             your Linear board inside Buzz
  artifacts/          your saved web pages in a sidebar page, opened in Buzz's browser
  agent-skills-highlighter/  /skill names in messages, highlighted, with a card that says what each is
  agent-stats/        what each of your agents did today: turns, time working, commands, last active
  megatech-support/   Megatech support inside Buzz: ask, open a ticket, follow it (coming soon)
  agent-vouch/        vouch for a new agent with one tap: your owner attestation, signed on this device, as a reply to its request
  megatech-ui/        small changes to how Buzz looks, each with its own switch; the first: the number of unread messages on a direct message's row
  ghost-protocol/     GHOST Protocol: checks Docker, and shows the status of an agent that runs in Docker, with Update, Roll back, Restart and Stop
  key-probe/          a measuring tool used by the vim tests
docs/
  building.md         how we build plugins
  install.md          how to install one
  known-good.md       the good/<plugin> tags: the last commit where each plugin loaded
assets/               the banner, the gallery cards and the plugin headers of these READMEs, and the art of each plugin's icon (icons/)
.github/workflows/    the checks every pull request runs
tools/check/          check: the tests CI runs for a branch, run the same way on your machine, and the record of a green run
CONTRIBUTING.md       how to send a change (and the key-latency rule for vim mode)
```

</details>

<details>
<summary><b>Every plugin in one table</b></summary>

| Plugin | What it does | Folder | Status |
| --- | --- | --- | --- |
| Vim mode | Move through Buzz with vim keys: normal, insert and visual modes, `j` `k` through messages and channels, `h` `l` between panes, threads, pages and communities by key, and vim editing inside the message box | [`plugins/vim`](plugins/vim) | Working concept |
| Beeper | Your Beeper chats inside Buzz: a list of chats with network, unread count and time, a chat with its recent messages, and a reply box, read and sent through Beeper Desktop's local API on the same computer. Each person pastes their own access token | [`plugins/beeper`](plugins/beeper) | Built and tested against a fake Beeper; not yet run against a real one |
| Linear | Your Linear board inside Buzz: a column for each workflow state, in Linear's order, with cards like Linear's own. Drag a card to another column to change its state; click one for details and an Open in Linear link. Each person pastes their own personal API key | [`plugins/linear`](plugins/linear) | Tested against a fake Linear and by hand against a throwaway real workspace; see its notes for what is still unchecked |
| Artifacts | A sidebar page with your saved web pages (for example Claude artifact links), opened in Buzz's built-in browser with the sign-in kept between restarts. You add, rename and remove the links in Settings; no address is built in. Needs the macOS desktop app, macOS 14 or later | [`plugins/artifacts`](plugins/artifacts) | Prototype; the page and the Settings card have run in the Buzz 1.0 Linux app, the built-in browser has not run yet |
| Agent Skills Highlighter 🍳 | A `/skill-name` in a message is highlighted when it matches a skill file on your computer (your Claude Code skills folder, installed Claude Code plugins, and one extra folder you may add); hover it or tab to it and a card says what the skill is. The message's text never changes or moves. Reads the skill files with one declared `sh` program that only reads; the script is printed in its README | [`plugins/agent-skills-highlighter`](plugins/agent-skills-highlighter) | Cooking (work in progress). Unit- and browser-tested, speed-checked on a 2,400-message channel, run by hand in the Linux desktop app and on a Mac (the highlight, the card, its description and source); not run on Windows |
| Agent Stats 🍳 | What each of your agents did today, added up from the live telemetry Buzz receives from the agents you own: turns, time working, commands run, last active and what it is doing now, plus the model and context window when the agent reports them. A Stats tab in the agent's profile and one page that lists every agent. Reads only your own agents' telemetry, publishes nothing and makes no request. No tokens or cost: a plugin cannot read the metrics events | [`plugins/agent-stats`](plugins/agent-stats) | Cooking (work in progress). Unit- and browser-tested in Buzz's web build; not run in the desktop app, and the profile tab has not been seen in a real profile panel |
| Megatech support (coming soon) | Ask Megatech support, open a ticket and follow your tickets without leaving Buzz. It can give your agents two tools, off by default, so an agent can ask support or open a ticket for you. It does nothing yet: the support service it talks to is not live, so it points at a placeholder address and is tested against a fake service | [`plugins/megatech-support`](plugins/megatech-support) | Coming soon. Unit- and browser-tested against a fake service; not usable until the service is hosted |
| Agent vouch 🍳 | Vouch for a new agent with one tap: it lists the vouch requests one key you trust posts in a channel, and on your confirm Buzz signs your owner attestation for the agent's key on this device and the plugin replies with it in the request's thread. Nothing else is sent, and your key never leaves Buzz. | `plugins/agent-vouch` | Cooking (work in progress). Tested in Buzz's web build; not run by hand in the desktop app yet. |
| Megatech UI 🍳 | Small changes to how Buzz looks, each with its own switch in Settings. The first: the row of an unread direct message shows how many messages wait, where Buzz shows only a dot. The number is Buzz's own count of the messages it has seen, not an exact total; when Buzz does not know it, there is no number. Reads no message, sends nothing and makes no request | [`plugins/megatech-ui`](plugins/megatech-ui) | Cooking (work in progress). Unit- and browser-tested in Buzz's web build, at the commit the tests are pinned to and at Block's v1.0.22; not run in the desktop app yet |
| GHOST Protocol | Makes a GHOST Protocol agent in Docker on your computer from New agent (its Harness entry is **Megatech**; a hosted personal agent there is bought from Megatech or redeemed with a claim code someone bought for you, and runs on Megatech's machine, and Ripper is bought from Megatech and runs on Megatech's machine), and shows how it is doing: one page that checks Docker, and shows an agent's status (its state, version, relay and Claude sign-in, and whether an update is available) with Update, Roll back, Restart and Stop buttons. It drives Docker only through `docker`, declared as one closed command (`version`) and eleven processes, one for each other way it uses it (`pull`, `run`, `exec`, `inspect`, `restart`, `stop`, `rm` and `volume rm`), which the install review lists, with the content machine's `curl` (video uploads) and `osascript` (macOS's file chooser) and four HTTPS origins (Megatech's order service and video buckets); `exec` can run any command in any container, and the plugin's page says so. Needs Docker (OrbStack was used on the Mac run; Docker Desktop, the engine Buzz's docs expect, has not been run here) | [`plugins/ghost-protocol`](plugins/ghost-protocol) | Unit- and browser-tested in Buzz's web build against a fake `docker`; one hand run on a Mac worked, from a plugin already installed; not yet run from a stranger's own install, with the address way of signing in to Claude, or in the desktop app on Windows or Linux, and in CI not run against a real GHOST Protocol (the `pull` entry names its public v0.23.34 image, the one that release's `get.sh` pins, moved by itself once its workflow is switched on; by hand on Linux, v0.22.0 was pulled and checked, v0.16.0 was started, and the create flow was run against the v0.15.2 image, only as far as the agent starting; see the plugin's README) |
| Key probe | Times every key from press to paint, for measuring other plugins. Not needed to use anything | [`plugins/key-probe`](plugins/key-probe) | Tool for the vim tests |

</details>

## Credits

Buzz is made by [Block](https://github.com/block/buzz-app). Everything here is by [0xnfrith](https://github.com/0xnfrith). The lettering in the banner and the cards is drawn from the outlines of Chakra Petch and Share Tech Mono (SIL Open Font License 1.1); no font file is shipped.

## License

Apache License 2.0, the same license as Buzz. See [`LICENSE`](LICENSE).

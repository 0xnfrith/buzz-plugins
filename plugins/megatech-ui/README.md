# Megatech UI

> [!NOTE]
> 🍳 **Cooking.** This plugin is a work in progress: it runs and is tested in Buzz's web build, and it was run once by hand in the desktop app on macOS. It will still change.

## What it is

Small changes to how Buzz looks. Each one is a part of its own, with its own switch in Settings. There is one so far:

**The number on unread direct messages.** Buzz marks the row of an unread direct message with a dot. With this plugin the row shows how many messages wait. Open the conversation, and the number goes.

![Four direct messages in Buzz's sidebar on the dark theme: three with a number at the end of the row, one read and without](screenshots/unread-dark.png)

![The same on the light theme](screenshots/unread-light.png)

The people and numbers in the screenshots are made up.

## Getting started

Copy and paste: in **Settings → Plugins → Manage plugins → Add**, put this in **Git or GitHub repository**, press **Find** and pick **Megatech UI**:

```text
https://github.com/0xnfrith/buzz-plugins
```

To install the last version that passed the checks instead, put its tag in **Branch or tag** first ([what a tag means](../../docs/known-good.md)):

```text
good/megatech-ui
```

1. Install the plugin: Settings, Plugins, Manage plugins, Add, then **Browse** to this folder (`plugins/megatech-ui`, the one with `manifest.json` and `plugin.js`), or add this repository as a Git repository. The plugin asks for no program, no network address and no file.
2. That is all: the number is on from the start.
3. To switch a part off or on, open **Settings** and choose **Megatech UI** under Plugins.

You need a Buzz that lets a plugin draw on the sidebar's rows (block/buzz-app has had that since 4 November 2026). On an older one the part says so in Settings, and nothing changes.

## What the number means

It counts **the messages Buzz has seen** in that conversation since you last opened it. It is not an exact total: messages Buzz has not loaded are missing from it, and Buzz says the same of its own counts.

| | |
| --- | --- |
| **What counts** | Messages from the others in the conversation, their replies in threads too. Your own do not count. |
| **More than 99** | The row shows `99+`. |
| **Buzz does not know the count** | No number, and never a 0. If Buzz shows its dot, the dot stays. |
| **You opened the conversation** | The number goes at once. Buzz's own dot can come back for a moment, until Buzz has marked the messages as read. |
| **You marked it unread by hand** | You see the count Buzz has for it. In newer versions of Buzz (seen in v1.0.22) that is every message it holds from the others, not only new ones, and Buzz says the same number itself. While the conversation is open there is no number; afterwards it is back, until Buzz ends the mark. In v1.0.2 Buzz has no count then, and its dot stays. |
| **The conversation is muted** | No number, as Buzz shows no dot there either. |
| **The sidebar shows icons** | Buzz has its own number there, and the plugin adds none. |

Conversations with several people get a number too. The rows of channels and of chats with your agents under Solo stay as they are.

## How it works

Buzz has a service for drawing on the sidebar's rows, and the plugin uses it. The count is Buzz's own; the plugin only shows it, with Buzz's own badge where Buzz has one for plugins, and else with a small one of its own. The colours are the theme's: the number has the colour of the dot it replaces. A screen reader hears what it hears without the plugin, because Buzz's row already says how many messages are unread.

The plugin reads no message, sends nothing and makes no request. It keeps one thing: which parts are on, in the app's `localStorage` under the plugin's id.

Each part runs by itself. Switched off, it leaves nothing behind: the rows are Buzz's own again. If a part fails, the others go on, and its switch says what happened.

## Platforms

| macOS | Linux | Windows |
| --- | --- | --- |
| **works, tested** by hand, once | should work, untested | should work, untested |

On macOS the numbers on unread direct messages were seen in the desktop app, and that one goes when its conversation is opened. Everything else was tested in Buzz's own web build, in headless Chromium. The plugin uses nothing that is specific to an operating system. [What was and was not checked](NOTES.md#what-was-and-was-not-checked).

## Tests

```
node --test plugins/megatech-ui/test/*.test.mjs                     # the unit tests, no install
plugins/megatech-ui/test/run.sh /path/to/block/buzz-app/checkout     # the browser tests
```

The browser tests need the checkout installed (`pnpm install --frozen-lockfile`, `pnpm exec playwright install chromium`) and at one of the two commits named in `.github/workflows/megatech-ui-tests.yml`. Set `SHOTS` to a folder to have them write the screenshots.

## License

Apache License 2.0, as the rest of this repository.

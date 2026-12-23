# Installing a plugin

Plugins load in the Buzz **desktop** app. The browser build cannot install plugins.

Every installable plugin here is a folder with a built `manifest.json` and `plugin.js` (and sometimes a `README.md`). Buzz never runs a build or an install script, so it only offers folders that already hold those two files.

## From a folder on your computer

1. Get the files: clone this repository, or download it.
2. In Buzz open the profile menu (your picture at the top right) and choose **Plugins**. **Settings → Plugins → Manage plugins** opens the same page.
3. Press **Add**, then **Browse** in the box on the left, and pick the plugin's own folder, for example `plugins/vim`.
4. Review what the plugin asks for, check the **Enable plugin** switch in the review, and press **Install plugin**.

To get the files:

```sh
git clone https://github.com/0xnfrith/buzz-plugins.git
```

Buzz remembers the folder. When the files in it change, open the plugin under **Plugins → Installed** and press **Check for updates**, then **Update**, to install the new version. An enabled plugin stays enabled, and the old version is disposed before the new one starts.

## From a Git repository

1. Open the profile menu (your picture at the top right), choose **Plugins** and press **Add**.
2. In the **Git or GitHub repository** field, enter the repository: an HTTPS or SSH URL, or a GitHub `owner/repository`. For this one: `https://github.com/0xnfrith/buzz-plugins`.
3. Optionally fill **Branch or tag** below it. Leave it empty for the default branch. Leave **Folder** empty too: Buzz then looks through the whole repository.
4. Press **Find**. **Choose a plugin** lists one row for each folder that has a built `plugin.js` beside its `manifest.json`, with the plugin's name, the repository and path, and its manifest id.
5. Pick one and press **Continue**. The review shows what the plugin asks for. Press **Install plugin**.

Copy and paste the repository, and, for the last version that passed the checks, a plugin's tag (Vim mode here; [`known-good.md`](known-good.md) says what a tag means):

```text
https://github.com/0xnfrith/buzz-plugins
```

```text
good/vim
```

Notes:

- In this repository the list shows the folders under `plugins/`: `plugins/vim` (Vim mode), `plugins/beeper` (the Beeper inbox), `plugins/linear` (the Linear board), `plugins/artifacts` (saved web pages in Buzz's browser), `plugins/agent-skills-highlighter` (Agent Skills Highlighter, `/skill` names in messages, highlighted), `plugins/agent-stats` (Agent Stats, what each of your agents did today), `plugins/agent-vouch` (Agent vouch, vouch for a new agent with one tap), `plugins/megatech-ui` (Megatech UI, small changes to how Buzz looks: the number of unread messages on a direct message's row) and `plugins/ghost-protocol` (GHOST Protocol, checks Docker and shows the status of an agent that runs in it, with Update, Roll back, Restart and Stop; needs Docker Desktop).
- Folders with a `manifest.json` but no built `plugin.js` are listed under **Folders skipped** ("No built plugin.js beside manifest.json; build the plugin first").
- To install the last version of a plugin that was checked, put its tag in **Branch or tag**: `good/vim`, `good/linear` and so on. What the tag means, and what it does not prove, is in [`known-good.md`](known-good.md).
- Do not paste a GitHub `tree/...` URL (a link to a folder on a branch). Buzz rejects it before cloning. Give the repository, and the branch or tag in its own field.
- Each plugin installs and updates on its own. Its details pane shows its source (repository, branch or tag, and path) and a **Check for updates** button. Git is only checked when you press it; Buzz does not follow the repository by itself.
- A plugin that has left this repository stays on your computer and works as before, because Buzz runs its own copy. **Check for updates** then says "Couldn't check for updates. The saved repository has no plugin at its installed path." To remove it, open it under **Plugins → Installed** and choose **Delete** from its **⋯** menu.
- Picking a plugin whose manifest id is already installed says **Already installed**. To switch a plugin to another source, delete it and add it again.
- Private repositories over HTTPS are not supported by Buzz's importer; SSH uses your running SSH agent.

## Turning a plugin off

Open the profile menu, choose **Plugins**, then **Installed**, and press **Disable** on its row. To delete it, open it and choose **Delete** from its **⋯** menu. Some plugins also have their own switch: Vim mode turns its keys off and on with Cmd+Shift+E (Ctrl+Shift+E on Windows and Linux).

If a plugin ever freezes the app at startup, start Buzz with `BUZZODZ_SAFE_MODE=1` to skip installed plugins for that launch.

## Trust

Plugins run as trusted code inside the app, not in a sandbox. Install only plugins whose code you have read or whose author you trust. Everything here is plain JavaScript you can read before installing.

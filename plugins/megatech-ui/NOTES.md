# Megatech UI: notes

What went through Buzz's API and what did not, how the parts are kept apart, what the design tries found, and what was and was not checked. Written while building the plugin; read it before you add a part.

**Tested against** block/buzz-app `51d63954c074e94497dc030b54a204d34b7471be` (v1.0.2, 13 November 2026), the commit every plugin's browser tests run at, and `3076796f4adab620be15e16cc26fdc59d057cb4c` (v1.0.22, 22 December 2026), Block's newest release when this was written. The workflow `.github/workflows/megatech-ui-tests.yml` runs the browser tests at both (`BUZZ_APP_REF` and `MEGATECH_UI_NEWEST_REF`); `test/app-ref.test.mjs` keeps this line in step. The suite was also run once, by hand, at block/buzz-app `2302c0570` (23 December 2026, v1.0.23-preview.4): it passed.

The two versions differ in what matters here, which is why the suite runs at both:

| | v1.0.2 | v1.0.22 |
| --- | --- | --- |
| `ctx.reflect.get("ui")` (Buzz's controls for plugins, `CountBadge` and `SwitchPreferenceRow` among them) | not there: the plugin draws its own | there, and used |
| Icons in place of rows in the sidebar | no | yes, with Buzz's own number |
| Buzz's dot on a direct message | `[data-channel-priority]`, or `[data-channel-activity]` with an unread thread | `[data-channel-needs-you]` |
| Marked unread by hand | on this device; Buzz has no count | the count is every message Buzz holds from the others |

## Through the plugin API

| Need | Route | Where it is written down |
| --- | --- | --- |
| Draw on a direct message's row | `ctx.reflect.get("sidebarRows")?.register({ version: 1, id, render(row, Default) })`: `render` gets each row and Buzz's drawing of it, and gives back what to draw | `src/features/channel-navigation/sidebar-rows-service.ts`; `docs/plugin-architecture.md`, "Decorating host sidebar rows and adding sort modes", at v1.0.2 (v1.0.22 no longer has that file, and its documents name `render` only in passing) |
| The number | `row.unread.row?.observedCount`, else `row.unread.observedCount` | The comments on `UnreadSnapshot` in `src/features/relay/unread.ts` |
| Buzz's own badge and switches | `ctx.reflect.get("ui")`, each control used only if it is there | `src/features/plugin-ui/contract.ts` |
| The switches' card | `ctx.settingsCards.register({ id, title, group: "Plugins", component })` | `src/features/settings/service.ts` |

`sidebarRows` and `ui` are never in `inject`: a plugin that injects a service its Buzz lacks never starts.

What to know about `render` (all read in the source, and met in the tests):

- It runs for every row, again and again (any change of unread state, presence, selection, menu), and inside Buzz's own component, so it calls no hook and looks nothing up. Ours reads one number and makes one element around the row.
- When it throws or gives back something that is no element, Buzz drops what **every** plugin drew on that row. So each part's `render` catches its own errors (`registerRows`).
- `null` hides the row, so it is never given back unless another plugin hid the row first.
- Moving Buzz's row in the tree makes it anew: focus and an open menu are lost. So the wrapper is the same with a number and without.
- v1.0.22 also calls it for rows that are scrolled out of sight, with an empty `<span>` in place of the row. Nothing may be read from `Default`.
- It gets no word of the icon view, and none of a mute. Both are read from Buzz's attributes, in CSS (below).

### The DOM

Tagged `[DOM]` in `plugin.js`. Two things, both gone with the part:

- **One `<style>` for each part**, because Buzz has no style service.
- **The number's place.** A plugin can wrap the row but not draw inside it. So the number lies over the end of the row, in room that CSS makes at the place of Buzz's marks, and Buzz's dot is made invisible (not removed: Buzz looks for these marks when it shows that something unread is out of sight). The rules use Buzz's attributes `data-channel-indicators`, `data-channel-priority`, `data-channel-activity`, `data-channel-needs-you`, `data-channel-working`, `data-channel-temporary`, `data-channel-muted`, `data-channel-dragging`, `data-card-display`, `data-channel-sidebar-row` and `data-selected`. If Buzz renames one, the row still works, but the number can look wrong: without `data-channel-indicators` no room is made and it covers the end of a long name; without `data-channel-sidebar-row` or `data-selected` it keeps its usual colours on the open conversation's row; without one of the others it can stand beside the dot, stand too close to another mark, or show on a muted row or an icon.

## Decisions

- **The count is the row's, not the conversation's.** `row.unread.row` goes to 0 when the conversation is opened, before Buzz has marked anything as read. That is the "it goes when you open it" of this part. v1.0.22 keeps its own dot until the messages are marked as read, so the dot can come back for a moment.
- **Unknown is not zero.** Buzz's `null` (nothing seen yet) draws nothing.
- **Marked unread by hand: Buzz's count stands, whatever it is.** In v1.0.22 that is every message it holds from the others. Buzz says the same number to a screen reader and draws it in the icon view, so the plugin does not invent another. Opening such a conversation does not end the mark there, so the plugin leaves the number out while the conversation is open (`row.selected`). Afterwards it is back, until Buzz ends the mark.
- **A muted conversation gets no number**, because Buzz draws no dot there: the number takes the dot's place and is not a new signal.
- **The number has the dot's colour** (`--affordance-prominent-mark`, with `--text-on-prominent` on it). Buzz's badge is a quiet grey in a row, which is weaker than the dot it would replace.
- **Hidden from screen readers.** Buzz's row already says "3 unread" (v1.0.22) or "3 observed unread messages" (v1.0.2).

- **The dot goes only for a number that is there.** The rules that hide it ask for a drawn badge, not for a count. So a badge that fails leaves the row as Buzz draws it.

## Adding a part

A part is an entry of `PARTS` in `plugin.js`: `{ id, label, description, on, css, start(scope, tools) }`.

- `start` registers everything through `scope`, a child scope of the plugin. Switching the part off ends that scope, and with it all the part added. Nothing may be added past it.
- `css` is one style sheet, put in and taken out with the part. Name every class after the plugin.
- `tools.rows(scope, draw)` is for the sidebar's rows. It keeps an error in `draw` to the part, and gives what the part drew a key of its own. Without the key a real fault came up in the tests: when a part that had failed was switched off, React took the failed error boundary for the next part's, and that part's drawing was gone.
- `tools.guard(element, key)` draws nothing where the element fails, and the part's switch says so.
- A part that throws in `start` is ended at once, with what it had begun. It is tried again when it is switched off and on.
- The number stands in the middle of all that was drawn before it: Buzz's row, and whatever parts and plugins whose names sort earlier added. One that adds height to a direct message's row moves the number off the row's middle.
- Ending a scope takes a moment, and Buzz refuses a contribution whose name is still there. So each start gets a new name, and each part has a queue.

A part that fails is tried in the browser by adding made-up ones (`window.__megatechUiParts` in `test/web/fixture.tsx`).

## A look of our own: what was tried

Tried once each, to know what a later part could do. None of it is in the plugin. The web build was tried at both commits above, in dark and in light, in headless Chromium.

- **Colours, type sizes and corners for the whole window: works in the web build.** One style sheet that gives Buzz's own CSS variables other values, and one attribute on `<html>` to switch it, reach nearly everything. Over twelve views more than 99 of 100 painted colours changed, and all text sizes but the emoji's and one small drawing's. What stays has fixed values in Buzz: the little calendar on a date line, the corners of tooltips and check boxes, and in v1.0.2 the corners of message bubbles. With the switch off or the plugin off, every element had its old values again.
- **A font of our own: from bytes, not from an address.** Without rules for the page all three ways load: bytes given to `FontFace`, a `data:` address in `@font-face`, a `blob:` address. With the desktop app's own content security policy (`src-tauri/tauri.conf.json`) put on the page, the bytes load and both addresses are refused: the policy names no source for fonts, so only Buzz's own files count.
- **Both in the desktop app on macOS: the same answers.** It draws with WebKit, not with Chromium, so a throwaway plugin was loaded there once, by hand. The font loaded from bytes; the `data:` and the `blob:` address were refused. The style sheet was accepted. In dark, by the plugin's own count on one page, more than 99 of 100 colours followed, and nearly all text sizes, typefaces and corners. Among what stayed were some corners of messages and the little calendar; the plugin named only the first few, so that list is not complete. Light was judged by eye. The look reached the whole window in both, and was gone when the plugin was deleted.

A part that sets Buzz's variables for the whole window goes past what `docs/building.md` lets a plugin style, and past Buzz's own guide for plugins. It needs a decision by the maintainer, written down here, before it is built.

## What was and was not checked

Checked:

- **Unit tests** (`test/*.test.mjs`, `node --test`, no install): which number a row gets, for every shape of count; what is drawn; the switches and their saving, with storage blocked and with something else in its place; parts that are off, flipped quickly, failing at the start and on a row; an older Buzz without the service; the plugin ending in the middle of a flip.
- **Browser tests** (`test/web/megatech-ui.spec.mjs`) in Buzz's own production web build at the two commits above, in headless Chromium: two unread messages show a 2, a third one makes it a 3 while the row keeps its focus, and opening the conversation takes the number away; a click on the number itself opens it; the rows of channels, and every row with the switch off and with the plugin off, compared as HTML; the plugin going while its number shows; an unknown count; marked unread by hand, and opened then; muted; a choice that cannot be saved; a row that is dragged (Buzz's mark for it set by hand); 120 messages under a long name, and a conversation of several people, in a sidebar of the usual and of the smallest width; an agent at work in the conversation; the icon view (v1.0.22 only); contrast of at least 4.5 to 1 in both themes, and the dot's colour, on a plain row and on the open conversation's; a badge that fails; parts that fail, beside parts that work.
- **The check after a merge** (`.github/after-merge/load-check`), run by hand: the plugin loads, is active, and its card opens.
- **The desktop app on macOS**, once, by hand: the plugin was loaded from its folder, unread direct messages showed their numbers in place of the dot, and a number went when its conversation was opened.
- **Speed**, measured once by hand at v1.0.2, in headless Chromium, with 120 unread direct messages: 30 new messages, one after another, cost Buzz 95 to 99 ms of script without the plugin and 171 to 193 ms with it, about 3 ms for each message, and 7 to 15 ms of style in all. Working out the style of the whole page took about 14 ms with it and 12 ms without.
- **Nothing piles up**, measured once by hand at v1.0.2: after 10 and after 50 flips of the switch, with the garbage collected, there were as many event listeners (2,162) and nearly as many nodes (11,666 and 11,676). The heap grew by about 11 kB a flip.

Not checked:

- **The rest of the desktop app.** On macOS only what is said above was tried, and the app's version was not noted. The switch, the card, updating and removing the plugin, muted and marked conversations and the icon view were not tried there. On Linux and Windows it has not been run at all.
- **A temporary conversation** (`data-channel-temporary`): its clock is moved before the number, but no test makes a direct message that has one.
- **Real relay data.** The counts in the tests are the web build's own, from made-up messages.

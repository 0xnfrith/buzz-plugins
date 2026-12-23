#!/bin/bash
# plugin.sh update|toggle|install-probe: drive the Plugins page (the profile menu -> Plugins) in the real app, the way a hand would.
#   update         Vim mode: reinstall from the folder it was loaded from (the work tree) ("Update" in the details panel);
#                  does nothing when the installed code already equals the work tree's
#   toggle         Vim mode: the details panel's main button, Disable or Enable
#   install-probe  install the key probe (Add -> Browse -> the GTK folder chooser -> Install plugin) from a temporary folder that
#                  holds key-probe.js as plugin.js and a manifest.json, and is removed at the end: Buzz keeps its own copy.
#                  Neither name may be in the repository: Buzz's install window would show the folder to everybody.
# Clicks at fixed places: the app's window at 0,0 and 1200x800, the plugin list not scrolled, no dialog open, Buzz 1.0.22 on
# Linux, and no plugin added but Vim mode and the key probe. If the layout differs, move the numbers in the click lines.
# Afterwards run check.sh to see what is installed.
. "$(dirname "$0")/lib.sh"
click() { xdotool mousemove "$1" "$2" click 1; sleep "${3:-1.5}"; }
open_plugins() {
  focus_app
  xdotool key --delay 150 Escape; sleep 0.5
  click 1064 22            # the profile menu
  click 825 197 2.5        # Plugins
}
# A click beside a panel closes it.
close_settings() { click 1127 105 1.5; xdotool mousemove "$PARK_X" "$PARK_Y"; }
vim_row() {
  click 388 454 1.5        # Installed: the plugins you added come first, by name
  click 520 523 2          # the Vim mode row, below the Key probe's -> its details panel
}
# Makes the folder the key probe is installed from, and sets $probe to it.
make_probe_folder() {
  probe=$(mktemp -d) || exit 1
  trap 'rm -rf "$probe"' EXIT
  cp "$HERE/key-probe.js" "$probe/plugin.js" && cat >"$probe/manifest.json" <<'JSON' || exit 1
{
  "id": "megatech.key-probe",
  "name": "Key probe (test tool, do not install)",
  "apiVersion": 1,
  "description": "A measuring tool for testing other plugins. It adds nothing to Buzz and nobody needs it to use any plugin: do not install it."
}
JSON
}
case "$1" in
  update)
    # When nothing changed on disk there is no Update button to press.
    if "$HERE/check.sh" | grep -q '^megatech.vim-mode: .* MATCHES'; then echo "Vim mode is already the work tree's"; exit 0; fi
    open_plugins; vim_row
    click 450 375 4        # Check for updates (details panel)
    click 575 375 3.5      # Update, which the check brings up beside it
    click 1042 737 6       # Update (confirm dialog)
    close_settings ;;
  toggle)
    open_plugins; vim_row
    click 412 330 3        # Disable / Enable
    close_settings ;;
  install-probe)
    make_probe_folder
    open_plugins
    click 1156 74 2        # Add
    click 390 480 3        # Browse: the GTK folder chooser opens as a window of its own
    # No window manager here: give the chooser the keyboard (the newest window with its title), then type the path.
    chooser=$(xdotool search --name 'Choose a plugin folder' | tail -1)
    xdotool mousemove 59 59 click 1; sleep 1.5          # Home (Enter in the location box does nothing from Recent)
    xdotool windowfocus "$chooser"; sleep 0.5
    xdotool key ctrl+l; sleep 1
    xdotool type --delay 30 "$probe/"; sleep 1.5
    xdotool key Return; sleep 3                         # into the folder: the host's "Review plugin access" opens
    click 939 397 4                                     # Install plugin (Enable plugin is already on)
    close_settings ;;
  *) echo "usage: plugin.sh update|toggle|install-probe" >&2; exit 1 ;;
esac

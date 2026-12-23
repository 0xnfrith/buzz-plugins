#!/bin/bash
# check.sh: what the real app has installed: each plugin's id, whether its code equals the work tree's (Vim mode) and a screenshot.
. "$(dirname "$0")/lib.sh"
python3 - "$HERE" <<'PY'
import json, hashlib, os, sys
here = sys.argv[1]
# The released app's profile, or a development build's: the one that was used last.
profiles = [os.path.expanduser(f'~/.local/share/{app}/profiles/default') for app in ('xyz.block.buzz.desktop', 'dev.local.buzz.foundation')]
d = max((p for p in profiles if os.path.exists(p + '/registry.json')), key=lambda p: os.path.getmtime(p + '/registry.json'))
reg = json.load(open(d + '/registry.json'))['installed']
for pid, r in reg.items():
    art = json.load(open(f"{d}/artifacts/{pid}/{r['current']}.json"))
    sha = hashlib.sha256(art['code'].encode()).hexdigest()[:12]
    src = {'megatech.vim-mode': os.path.join(here, '..', '..', 'plugin.js'), 'megatech.key-probe': os.path.join(here, 'key-probe.js')}.get(pid)
    mark = ''
    if src and os.path.exists(src):
        tree = hashlib.sha256(open(src, 'rb').read()).hexdigest()[:12]
        mark = 'MATCHES the work tree' if tree == sha else f'DIFFERS from the work tree ({tree})'
    print(f'{pid}: installed {sha} {mark}')
PY

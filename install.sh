#!/usr/bin/env bash
# Install this fork under its own UUID so the extensions.gnome.org updater
# (which tracks the upstream UUID) can no longer overwrite it.
set -euo pipefail

cd "$(dirname "$(readlink -f "$0")")"

UPSTREAM_UUID="vitalsWidget@ctrln3rd.github.com"
FORK_UUID="${FORK_UUID:-vitalsWidget@alexhu98.github.com}"
FORK_NAME="${FORK_NAME:-vitals widget (fork)}"
FORK_URL="${FORK_URL:-https://github.com/alexhu98/vitals-widget}"

EXT_ROOT="$HOME/.local/share/gnome-shell/extensions"
UPDATES_ROOT="$HOME/.local/share/gnome-shell/extension-updates"
DEST="$EXT_ROOT/$FORK_UUID"

echo "==> Building and installing $FORK_UUID"
make install UUID="$FORK_UUID"

echo "==> Rewriting metadata.json for the fork"
python3 - "$DEST/metadata.json" "$FORK_UUID" "$FORK_NAME" "$FORK_URL" <<'PY'
import json, sys
path, uuid, name, url = sys.argv[1:]
with open(path) as f:
    meta = json.load(f)
meta.update(uuid=uuid, name=name, url=url)
with open(path, "w") as f:
    json.dump(meta, f, indent=2)
    f.write("\n")
PY

if [ -d "$EXT_ROOT/$UPSTREAM_UUID" ] || [ -d "$UPDATES_ROOT/$UPSTREAM_UUID" ]; then
    echo "==> Removing upstream copy ($UPSTREAM_UUID)"
    gnome-extensions disable "$UPSTREAM_UUID" 2>/dev/null || true
    rm -rf "${EXT_ROOT:?}/$UPSTREAM_UUID" "${UPDATES_ROOT:?}/$UPSTREAM_UUID"
fi

echo "==> Updating enabled-extensions"
NEW_LIST=$(python3 - "$UPSTREAM_UUID" "$FORK_UUID" "$(gsettings get org.gnome.shell enabled-extensions)" <<'PY'
import ast, sys
upstream, fork, raw = sys.argv[1:]
raw = raw.removeprefix("@as ")
items = [u for u in ast.literal_eval(raw) if u != upstream]
if fork not in items:
    items.append(fork)
print(str(items))
PY
)
gsettings set org.gnome.shell enabled-extensions "$NEW_LIST"

echo
echo "✅ Installed $FORK_UUID to $DEST"
if [ "${XDG_SESSION_TYPE:-}" = "x11" ]; then
    echo "   Restart GNOME Shell to load it: Alt+F2, type r, Enter."
else
    echo "   Log out and back in to load it (Wayland can't restart the shell in place)."
fi

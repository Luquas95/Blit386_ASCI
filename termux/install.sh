#!/usr/bin/env bash
# Sets up Termux (Android) to play BLIT386 games with blit-term. Run it in Termux:
#
#   curl -fsSL https://raw.githubusercontent.com/Luquas95/Blit386_ASCI/main/termux/install.sh | bash
#
# Bun has no Android build, so blit-term runs in a Linux container (proot-distro, Ubuntu by default) and plays sound
# through PulseAudio in Termux. Safe to run again: it only adds what is missing.
#   BLIT_DISTRO   container to use (default: ubuntu)
#   BLIT_TERM_REF branch or tag of blit-term to install (default: main)
set -euo pipefail

# Everything runs from main, called on the last line: with `curl | bash` a command that reads stdin (dpkg asking
# about a config file) or a download cut short can then not run half a script.
main() {

REPO=Luquas95/Blit386_ASCI
REF="${BLIT_TERM_REF:-main}"
DISTRO="${BLIT_DISTRO:-ubuntu}"
RAW="https://raw.githubusercontent.com/$REPO/$REF"

say() { printf '\n==> %s\n' "$*"; }
die() {
  printf 'install.sh: %s\n' "$*" >&2
  exit 1
}

[ -n "${PREFIX:-}" ] && command -v pkg >/dev/null 2>&1 || die "run this in Termux on Android"

say "Termux packages (proot-distro, pulseaudio, git, curl)"
pkg install -y proot-distro pulseaudio git curl

say "Linux container: $DISTRO"
if proot-distro login "$DISTRO" -- true >/dev/null 2>&1; then
  echo "already installed"
else
  proot-distro install "$DISTRO"
fi

say "Inside $DISTRO: sound libraries, Bun and blit-term"
# shellcheck disable=SC2016 # expanded inside the container
inner='
set -eu
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
# Package names differ between releases (Ubuntu 24.04+ / Debian 13 use the t64 names).
pick() { for p in "$@"; do if apt-cache show "$p" >/dev/null 2>&1; then echo "$p"; return; fi; done; }
apt-get install -y -q curl unzip git ca-certificates libasound2-plugins libdbus-1-3 \
  "$(pick libasound2t64 libasound2)" "$(pick libpipewire-0.3-0t64 libpipewire-0.3-0)"
# ALSA (which blit-term uses) -> PulseAudio in Termux. The server runs outside this container, so the client must not
# use shared memory with it (else "Protocol error"); blit-play points PULSE_CLIENTCONFIG at this file.
# Only when there is no ALSA setting yet (or ours): never overwrite one made by hand.
if [ ! -s /etc/asound.conf ] || grep -q blit-play /etc/asound.conf; then
  printf "# blit-play: sound goes to PulseAudio in Termux\npcm.!default { type pulse }\nctl.!default { type pulse }\n" > /etc/asound.conf
else
  echo "keeping your /etc/asound.conf; sound needs it to send the default device to PulseAudio (type pulse)"
fi
mkdir -p /etc/blit-play
printf "enable-shm = no\nenable-memfd = no\n" > /etc/blit-play/pulse-client.conf
export BUN_INSTALL=/opt/bun
if [ ! -x /opt/bun/bin/bun ]; then curl -fsSL https://bun.sh/install | SHELL=/bin/sh bash; fi
# --backend=copyfile: proot fakes hard links, and a hard-linked blit-term cannot find its own files.
# Installed once; blit-play --update installs a newer one.
if [ -x /opt/bun/bin/blit-term ]; then
  echo "blit-term is already installed (update it with: blit-play --update)"
else
  /opt/bun/bin/bun add -g --backend=copyfile "github:$1"
fi
/opt/bun/bin/bun --version
'
proot-distro login "$DISTRO" -- /bin/bash -c "$inner" setup "$REPO#$REF"

say "Termux settings"
# Termux reads ~/.termux/termux.properties, else ~/.config/termux/termux.properties: edit the one in use.
props="$HOME/.termux/termux.properties"
if [ ! -e "$props" ] && [ -e "$HOME/.config/termux/termux.properties" ]; then
  props="$HOME/.config/termux/termux.properties"
fi
mkdir -p "$(dirname "$props")"
touch "$props"
# A file without a final newline would glue our first line to its last setting.
if [ -s "$props" ] && [ -n "$(tail -c1 "$props")" ]; then echo >>"$props"; fi
[ -e "$props.bak" ] || cp "$props" "$props.bak"
# Volume buttons change the volume (Termux takes them as Ctrl / Fn otherwise).
if grep -q '^[[:space:]]*volume-keys' "$props"; then
  sed -i 's/^[[:space:]]*volume-keys.*/volume-keys=volume/' "$props"
else
  echo 'volume-keys=volume' >>"$props"
fi
# A key row for games, unless you have your own.
if ! grep -q '^[[:space:]]*extra-keys[[:space:]]*=' "$props"; then
  cat >>"$props" <<'EOF'
extra-keys = [['ESC','TAB','CTRL','ALT','ENTER','HOME','UP','END'],['SPACE','/','-','BKSP','LEFT','DOWN','RIGHT','PGDN']]
EOF
fi
echo "saved $props (backup: $props.bak)"
termux-reload-settings 2>/dev/null || echo "restart Termux to apply them"

say "blit-play command"
curl -fsSL "$RAW/termux/blit-play" -o "$PREFIX/bin/blit-play"
chmod +x "$PREFIX/bin/blit-play"
termux-fix-shebang "$PREFIX/bin/blit-play" 2>/dev/null || true
mkdir -p "$HOME/games"

say "Done. Get a game and play it:"
cat <<'EOF'
  cd ~/games
  git clone https://github.com/<someone>/<game>.git
  blit-play <game>
Tap the game to click, use the arrow keys above the keyboard; Ctrl+C quits.
EOF
}

main "$@"

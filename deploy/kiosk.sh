#!/usr/bin/env bash
# Launched by pitchtribe-kiosk.service: full-screen Chromium inside the cage
# Wayland kiosk compositor, pointed at this screen's player page.
set -euo pipefail

URL="${PITCHTRIBE_URL:-http://localhost/player/?screen=@HOSTNAME@}"
# Each Pi shows the screen named after its hostname (lounge-tv.local → lounge-tv).
SCREEN_ID="$(hostname | tr -c 'a-zA-Z0-9_\n-' '-')"
URL="${URL//@HOSTNAME@/$SCREEN_ID}"
if [[ "${PITCHTRIBE_WIFI_SETUP:-0}" == 1 ]]; then
  URL="http://127.0.0.1:8090/"
fi
CHROMIUM="${CHROMIUM:-$(command -v chromium || command -v chromium-browser)}"
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
export PULSE_SERVER="unix:$XDG_RUNTIME_DIR/pulse/native"
PROFILE="${HOME}/.config/pitchtribe-chromium"
mkdir -p "$PROFILE"

# Wait (up to ~60 s) for the server so the screen doesn't open on an error page.
# The page retries by itself too, so carry on regardless. Both health paths are tried
# because this URL may be the app's player page or the signage server's clubhouse wall.
if [[ "${PITCHTRIBE_WIFI_SETUP:-0}" != 1 ]]; then
  origin="$(printf '%s' "$URL" | sed -E 's#^([a-z]+://[^/]+).*#\1#')"
  for _ in $(seq 1 30); do
    curl -fsS -o /dev/null --max-time 2 "${origin}/healthz" && break
    curl -fsS -o /dev/null --max-time 2 "${origin}/api/health" && break
    sleep 2
  done
else
  # systemd considers a Type=simple helper started before its HTTP listener
  # binds. Keep waiting so Chromium cannot launch on a connection error page.
  until curl -fsS -o /dev/null --max-time 2 "$URL"; do
    sleep 1
  done
fi

# ------------------------------------------------------------------- audio
# Bingo reads the numbers out, so point this user's ALSA default at the output
# the TV is actually on before Chromium starts: both its media playback and the
# speech-dispatcher voice follow that default. pitchtribe-audio-sink explains
# why the card cannot be left to choose. Redone on every start, because the TV
# may be on the other HDMI socket by the time the card next boots.
#
# The choice is recorded in the runtime directory because it is made once, here,
# and a clubhouse does not switch its TV on in that order: pitchtribe-audio-watch
# compares it with what the kernel can see later on.
SINK_PICKER="$(command -v pitchtribe-audio-sink || echo "$(dirname "$0")/audio-sink.sh")"
# Through bash, so that running this from a checkout (where the picker is a
# 0644 file) chooses an output instead of quietly finding none.
SINK="$(bash "$SINK_PICKER" 2>/dev/null || true)"
STATE_DIR="${RUNTIME_DIRECTORY:-/run/pitchtribe-kiosk}"
# Best effort: running this script by hand, outside systemd, must still start a
# screen rather than fail on a directory it has no business creating.
[[ -d "$STATE_DIR" ]] && printf '%s\n' "${SINK:-none}" >"$STATE_DIR/audio-sink" 2>/dev/null || true
if [[ -n "$SINK" ]]; then
  echo "pitchtribe-kiosk: audio out on card $SINK ($(cat "/proc/asound/card$SINK/id" 2>/dev/null))"
  # PipeWire mixes Chromium and speech-dispatcher before ALSA's card-specific
  # VC4 HDMI conversion. Native dmix cannot open the Pi 5 HDMI PCM as S16_LE.
  cat >"$HOME/.asoundrc" <<EOF
# Written by pitchtribe-kiosk on every start - edit deploy/kiosk.sh, not this.
pcm.!default {
    type pulse
}
ctl.!default {
    type pulse
}
EOF
  # The session manager may start after the kiosk's login session. Wait for
  # its socket, then choose the sink whose ALSA card matches the TV selector.
  AUDIO_ROUTE="$(command -v pitchtribe-audio-route || echo "$(dirname "$0")/audio-route.sh")"
  if ! bash "$AUDIO_ROUTE" "$SINK"; then
    echo "pitchtribe-kiosk: shared audio route unavailable for card $SINK" >&2
  fi
  # HDMI has no mixer; the headphone jack can come up muted. Best effort.
  for control in Master PCM Headphone; do
    amixer -c "$SINK" sset "$control" 100% unmute >/dev/null 2>&1 || true
  done
else
  echo "pitchtribe-kiosk: no audio output found; Bingo will show the numbers in silence" >&2
fi

# Clear "Chromium didn't shut down correctly" after a power cut.
prefs="$PROFILE/Default/Preferences"
if [[ -f "$prefs" ]]; then
  sed -i 's/"exited_cleanly":false/"exited_cleanly":true/; s/"exit_type":"Crashed"/"exit_type":"Normal"/' "$prefs"
fi

exec cage -d -s -- "$CHROMIUM" \
  --user-data-dir="$PROFILE" \
  --ozone-platform=wayland \
  --kiosk \
  --app="$URL" \
  --noerrdialogs \
  --disable-infobars \
  --no-first-run \
  --disable-session-crashed-bubble \
  --disable-features=Translate,MediaRouter \
  --check-for-update-interval=31536000 \
  --autoplay-policy=no-user-gesture-required \
  --enable-speech-dispatcher \
  --password-store=basic \
  --overscroll-history-navigation=0 \
  --enable-gpu-rasterization \
  --ignore-gpu-blocklist

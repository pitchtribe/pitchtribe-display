#!/usr/bin/env bash
# Installed as pitchtribe-audio-watch, run by pitchtribe-audio-watch.service.
# Restarts the kiosk when the TV turns up on an HDMI socket the kiosk is not
# playing out of.
#
# kiosk.sh chooses the audio output once, when Chromium starts, and that is the
# wrong moment for a clubhouse: the card is left on and the TV is switched on in
# the evening. With the TV off or in standby the connector reports no monitor,
# so a Pi 4 settles for the headphone socket and a Pi 5 finds no output at all —
# and nothing afterwards revisits the choice. The numbers then show on a TV that
# is now on, in silence, for the whole session. That is the PIT-402 fault
# arriving by a different route: switch-on order rather than card 0.
#
# Only HDMI appearing, or moving socket, counts. A TV being switched off needs
# nothing done: there is nobody to hear it, and the socket it leaves behind
# still works when it comes back on, so acting on that would restart the screen
# every night for no gain.
#
# Restarting the kiosk is deliberate rather than rewriting ~/.asoundrc under a
# running Chromium: the restart re-opens the whole chain (Chromium's own output
# and the speech-dispatcher connection behind the page's voice) against the new
# default, where a rewritten file only reaches whatever opens a stream next. The
# cost is a few seconds of black screen at the moment the TV is warming up.
#
# Testable off a Pi: PITCHTRIBE_ASOUND repoints /proc/asound, SYSTEMCTL replaces
# the restart, and PITCHTRIBE_AUDIO_WATCH_TICKS runs a fixed number of checks.
# See deploy/test-audio-watch.sh.
set -uo pipefail

INTERVAL="${PITCHTRIBE_AUDIO_WATCH_INTERVAL:-15}"
# A floor between restarts, so an HDMI switch flapping between its inputs cannot
# put the screen into a restart loop.
FLOOR="${PITCHTRIBE_AUDIO_WATCH_FLOOR:-120}"
TICKS="${PITCHTRIBE_AUDIO_WATCH_TICKS:-0}" # 0 = until stopped
STATE="${PITCHTRIBE_KIOSK_RUNTIME:-/run/pitchtribe-kiosk}/audio-sink"
UNIT="${PITCHTRIBE_KIOSK_UNIT:-pitchtribe-kiosk.service}"
SYSTEMCTL="${SYSTEMCTL:-systemctl}"
SINK_PICKER="${PITCHTRIBE_AUDIO_SINK:-$(command -v pitchtribe-audio-sink || echo "$(dirname "$0")/audio-sink.sh")}"

last_restart=0
candidate=""

tick() {
  # systemd makes this file's directory when the kiosk starts and removes it
  # when the kiosk stops, so no file means there is no screen to restart.
  if [[ ! -r "$STATE" ]]; then candidate=""; return 0; fi
  local inuse best now
  inuse="$(cat "$STATE" 2>/dev/null || true)"
  # Through bash, not the shebang: in a checkout (a bench run, or the tests) the
  # picker is a 0644 file, and silently getting no answer out of it is the one
  # failure this unit exists to prevent.
  best="$(HDMI_ONLY=1 WAIT=0 bash "$SINK_PICKER" 2>/dev/null || true)"
  # No TV audio anywhere: leave the output the kiosk settled for alone.
  if [[ -z "$best" || "$best" == "$inuse" ]]; then candidate=""; return 0; fi
  # Seen once can be a connector halfway through its handshake; seen twice in a
  # row is a television.
  if [[ "$candidate" != "$best" ]]; then candidate="$best"; return 0; fi
  now="$(date +%s)"
  if (( now - last_restart < FLOOR )); then return 0; fi
  echo "pitchtribe-audio-watch: TV audio is on card $best, the kiosk is playing out of ${inuse:-none}; restarting $UNIT"
  last_restart="$now"
  candidate=""
  "$SYSTEMCTL" restart "$UNIT" || echo "pitchtribe-audio-watch: restarting $UNIT failed" >&2
}

done_ticks=0
while :; do
  tick
  done_ticks=$((done_ticks + 1))
  if (( TICKS > 0 && done_ticks >= TICKS )); then break; fi
  sleep "$INTERVAL"
done

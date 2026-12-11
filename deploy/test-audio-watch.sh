#!/usr/bin/env bash
# Tests deploy/audio-watch.sh: when a TV switched on after the screen makes the
# kiosk restart, and — just as important — when it must not. Faked /proc/asound
# trees and a fake systemctl, so the behaviour that decides whether an evening's
# Bingo is called out loud can be checked without a Pi.
# Run: bash deploy/test-audio-watch.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WATCH="$HERE/audio-watch.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
fails=0
pass() { printf 'ok   %s\n' "$1"; }
fail() { printf 'FAIL %s: %s\n' "$1" "$2"; fails=$((fails + 1)); }

# A fake systemctl that records what it was asked to do, so a test can tell a
# restart from a quiet tick. Named through SYSTEMCTL rather than put on PATH:
# the script takes it from there, and a sandbox that rewrites PATH would
# otherwise turn every restart into a silent "command not found" pass.
mkdir -p "$TMP/bin"
cat >"$TMP/bin/systemctl" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$RESTART_LOG"
EOF
chmod +x "$TMP/bin/systemctl"

card() { # $1 tree  $2 card number  $3 id  [$4 monitor_present  $5 eld_valid]
  local dir="$TMP/$1/card$2"
  mkdir -p "$dir"
  printf '%s\n' "$3" >"$dir/id"
  if [[ $# -ge 5 ]]; then
    printf 'monitor_present\t\t%s\neld_valid\t\t%s\nmonitor_name\t\tTEST TV\n' "$4" "$5" >"$dir/eld#0.0"
  fi
}

# $1 name  $2 tree  $3 recorded sink ("-" = the kiosk is not running)  $4 ticks
# $5 expected restarts  [$6 extra env assignment]
run() {
  local name="$1" tree="$2" recorded="$3" ticks="$4" want="$5" extra="${6:-}"
  local run_dir="$TMP/run-$name" log="$TMP/log-$name" got out
  run_dir="${run_dir// /_}"; log="${log// /_}"
  mkdir -p "$run_dir"
  [[ "$recorded" == "-" ]] || printf '%s\n' "$recorded" >"$run_dir/audio-sink"
  : >"$log"
  out="$(env SYSTEMCTL="$TMP/bin/systemctl" RESTART_LOG="$log" \
    PITCHTRIBE_ASOUND="$TMP/$tree" \
    PITCHTRIBE_KIOSK_RUNTIME="$run_dir" \
    PITCHTRIBE_AUDIO_SINK="$HERE/audio-sink.sh" \
    PITCHTRIBE_AUDIO_WATCH_TICKS="$ticks" \
    PITCHTRIBE_AUDIO_WATCH_INTERVAL=0 \
    ${extra:+"$extra"} \
    bash "$WATCH" 2>&1)"
  got="$(grep -c 'restart' "$log" 2>/dev/null || true)"
  if [[ "$got" == "$want" ]]; then
    pass "$name"
  else
    fail "$name" "expected $want restart(s), got $got${out:+ — output: $out}"
  fi
}

# ---------------------------------------------------------------------- Pi 4
# The clubhouse case: the card was on with the TV off, so the kiosk settled for
# the headphone socket (card 0). The TV is switched on in the evening and HDMI0
# now reports a monitor. Nothing in the image noticed this before PIT-402's
# follow-up, and the whole session was called in silence.
card pi4_tv_on 0 Headphones
card pi4_tv_on 1 vc4hdmi0 1 1
card pi4_tv_on 2 vc4hdmi1 0 0
run "a TV switched on after the screen restarts the kiosk" pi4_tv_on 0 2 1

# One sighting is not enough: a connector can report a monitor halfway through
# its handshake and then clear it again.
run "a single sighting does not restart the screen" pi4_tv_on 0 1 0

# ----------------------------------------------------------------- no change
# The kiosk is already playing out of the socket the TV is on. This is the
# normal state of every card in the field and must be completely quiet.
card settled 0 Headphones
card settled 1 vc4hdmi0 1 1
run "the output already in use is left alone" settled 1 4 0

# A TV switched off at the end of the night: the socket it leaves behind still
# works when it comes back, so restarting the screen would cost a black screen
# and buy nothing.
card tv_off 0 Headphones
card tv_off 1 vc4hdmi0 0 0
card tv_off 2 vc4hdmi1 0 1
run "a TV switched off does not restart the screen" tv_off 1 4 0

# A Pi 5 with no TV audio at all: the kiosk recorded "none" and there is still
# nothing to move to.
card pi5_dark 0 vc4hdmi0 0 0
card pi5_dark 1 vc4hdmi1 0 0
run "no TV audio anywhere stays quiet" pi5_dark none 4 0

# The same Pi 5 once the TV is on. "none" is the recorded value a Pi 5 gets at
# boot with the TV off, and this is the restart that gives it a voice.
card pi5_tv_on 0 vc4hdmi0 0 0
card pi5_tv_on 1 vc4hdmi1 1 1
run "a Pi 5 that found no output at boot follows the TV" pi5_tv_on none 2 1

# ------------------------------------------------------------- kiosk is down
# systemd removes the runtime directory when the kiosk stops, so there is no
# recorded output. Restarting a kiosk that is deliberately stopped (a card in
# Wi-Fi setup, or one an engineer has stopped) is not this unit's business.
run "no restart while the kiosk is not running" pi4_tv_on - 4 0

# ------------------------------------------------------------------- flapping
# An HDMI switch cycling between its inputs must not turn into a restart loop:
# the floor allows the first restart and swallows the rest.
card flap 0 Headphones
card flap 1 vc4hdmi0 1 1
run "the restart floor stops a flapping switch looping the screen" flap 0 8 1

# With the floor removed, the same run shows the floor is what held it back
# rather than the script quietly doing nothing.
run "without the floor the same change is acted on repeatedly" flap 0 8 4 \
  PITCHTRIBE_AUDIO_WATCH_FLOOR=0

printf '\n%s\n' "$([[ $fails -eq 0 ]] && echo 'all audio-watch tests passed' || echo "$fails test(s) failed")"
exit $((fails > 0))

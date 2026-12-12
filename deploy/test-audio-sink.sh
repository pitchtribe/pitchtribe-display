#!/usr/bin/env bash
# Tests deploy/audio-sink.sh against faked /proc/asound trees, so the choice
# that decides whether a club hears the Bingo caller can be checked without a
# Pi. Run: bash deploy/test-audio-sink.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SINK="$HERE/audio-sink.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
fails=0
pass() { printf 'ok   %s\n' "$1"; }
fail() { printf 'FAIL %s: %s\n' "$1" "$2"; fails=$((fails + 1)); }

card() { # $1 tree  $2 card number  $3 id  [$4 monitor_present  $5 eld_valid]
  local dir="$TMP/$1/card$2"
  mkdir -p "$dir"
  printf '%s\n' "$3" >"$dir/id"
  if [[ $# -ge 5 ]]; then
    printf 'monitor_present\t\t%s\neld_valid\t\t%s\nmonitor_name\t\tTEST TV\n' "$4" "$5" >"$dir/eld#0.0"
  fi
}

check() { # $1 name  $2 tree  $3 expected stdout ("" = expect failure)
  local got status
  got="$(PITCHTRIBE_ASOUND="$TMP/$2" WAIT=0 bash "$SINK" 2>/dev/null)"
  status=$?
  if [[ -z "$3" ]]; then
    [[ $status -ne 0 && -z "$got" ]] && pass "$1" || fail "$1" "expected no sink, got '$got' (exit $status)"
  else
    [[ "$got" == "$3" ]] && pass "$1" || fail "$1" "expected card $3, got '$got' (exit $status)"
  fi
}

# A Pi 4: the headphone jack is card 0, so ALSA's untouched default misses the
# TV entirely. This is the club's reported fault, and the case that matters.
card pi4 0 Headphones
card pi4 1 vc4hdmi0 1 1
card pi4 2 vc4hdmi1 0 0
check "Pi 4 with the TV on HDMI0 picks the HDMI card, not card 0" pi4 1

# The same Pi with the TV moved to the second socket.
card pi4b 0 Headphones
card pi4b 1 vc4hdmi0 0 0
card pi4b 2 vc4hdmi1 1 1
check "Pi 4 with the TV on HDMI1 follows the TV" pi4b 2

# A Pi 5 has no headphone jack at all.
card pi5 0 vc4hdmi0 0 0
card pi5 1 vc4hdmi1 1 1
check "Pi 5 picks the socket with the TV on it" pi5 1

# Pi 5 kernel 6.18 reports this newer ELD shape without monitor_present or
# eld_valid. The first card is a Samsung TV with LPCM support; the second is
# an unplugged connector whose ELD is still present.
card pi5_eld 0 vc4hdmi0
cat >"$TMP/pi5_eld/card0/eld#0" <<'ELD'
monitor_name		SAMSUNG
connection_type		HDMI
eld_version		[0x2] CEA-861D or below
sad_count		1
sad0_coding_type	[0x1] LPCM
ELD
card pi5_eld 1 vc4hdmi1
cat >"$TMP/pi5_eld/card1/eld#0" <<'ELD'
monitor_name
connection_type		HDMI
eld_version		[0x0] reserved
sad_count		0
ELD
check "Pi 5 kernel 6.18 ELD chooses the Samsung TV" pi5_eld 0

# A monitor that reports no audio (DVI adapter, or an HDMI switch in the way):
# the jack is worse than the TV but better than certain silence.
card dvi 0 Headphones
card dvi 1 vc4hdmi0 1 0
check "no usable HDMI audio falls back to the headphone jack" dvi 0

# Nothing to fall back to.
card none 0 vc4hdmi0 0 0
check "a Pi 5 with no TV audio reports no sink rather than guessing" none ""

mkdir -p "$TMP/empty"
check "no sound cards at all reports no sink" empty ""

# An unplugged connector keeps its ELD file but clears monitor_present.
card unplug 0 Headphones
card unplug 1 vc4hdmi0 0 1
check "a stale ELD with the TV unplugged is not chosen" unplug 0

# HDMI_ONLY is the question pitchtribe-audio-watch asks: has the TV turned up,
# with no fallback standing in for an answer. The jack must not be offered here,
# or the watcher would read "there is a TV on card 0" off a Pi 4 with no TV at
# all and restart the screen for nothing.
hdmi_only() { # $1 name  $2 tree  $3 expected stdout ("" = expect failure)
  local got status
  got="$(PITCHTRIBE_ASOUND="$TMP/$2" WAIT=0 HDMI_ONLY=1 bash "$SINK" 2>/dev/null)"
  status=$?
  if [[ -z "$3" ]]; then
    [[ $status -ne 0 && -z "$got" ]] && pass "$1" || fail "$1" "expected no sink, got '$got' (exit $status)"
  else
    [[ "$got" == "$3" ]] && pass "$1" || fail "$1" "expected card $3, got '$got' (exit $status)"
  fi
}

# A Pi 4 with the TV off: a jack to fall back on, and no TV to follow.
card tv_off_only 0 Headphones
card tv_off_only 1 vc4hdmi0 0 0

hdmi_only "HDMI_ONLY names the socket the TV is on" pi4 1
hdmi_only "HDMI_ONLY accepts the Pi 5 kernel 6.18 ELD" pi5_eld 0
hdmi_only "HDMI_ONLY never answers with the headphone jack" dvi ""
hdmi_only "HDMI_ONLY with the TV off reports nothing at all" tv_off_only ""

printf '\n%s\n' "$([[ $fails -eq 0 ]] && echo 'all audio-sink tests passed' || echo "$fails test(s) failed")"
exit $((fails > 0))

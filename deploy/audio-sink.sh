#!/usr/bin/env bash
# Installed as pitchtribe-audio-sink. Prints the ALSA card number the TV can
# hear, or exits 1 if this card has no output at all.
#
# Bingo reads the numbers out, so the screen needs an output the TV is actually
# on. A Pi OS Lite card has no PulseAudio, so ALSA's own default applies — and
# that is card 0, which on a Pi 4 is the 3.5 mm headphone jack, not the TV. A
# club reported "the numbers show but nobody calls them": the voice was being
# read down a socket with nothing plugged into it.
#
# So ask the kernel which HDMI connector has a monitor attached (its ELD) and
# prefer that. kiosk.sh runs this on every start, because the TV may be on the
# other HDMI socket, or on none, by the time the card next boots.
#
# HDMI_ONLY=1 asks the narrower question — which socket has the TV on it, with
# no fallback — which is what pitchtribe-audio-watch needs to tell "the TV just
# came on" from "there is still no TV".
#
# PITCHTRIBE_ASOUND repoints /proc/asound so this can be tested off a Pi; see
# deploy/test-audio-sink.sh.
set -uo pipefail

ASOUND="${PITCHTRIBE_ASOUND:-/proc/asound}"

card_id() { cat "$ASOUND/card$1/id" 2>/dev/null || true; }

# Newer vc4 ELD files can omit monitor_present and eld_valid. In that format,
# a nonzero ELD version, a monitor name, and at least one audio descriptor are
# the evidence that the connected screen accepts sound. Never override an
# explicit "not present" or "invalid" value from the older format.
eld_has_audio() {
  local eld="$1"
  if grep -q '^monitor_present[[:space:]]' "$eld" || grep -q '^eld_valid[[:space:]]' "$eld"; then
    grep -q '^monitor_present[[:space:]]*1[[:space:]]*$' "$eld" \
      && grep -q '^eld_valid[[:space:]]*1[[:space:]]*$' "$eld"
    return
  fi
  grep -Eq '^eld_version[[:space:]]+\[0x[1-9a-fA-F][0-9a-fA-F]*\]' "$eld" \
    && grep -Eq '^monitor_name[[:space:]]+[^[:space:]]' "$eld" \
    && grep -Eq '^sad_count[[:space:]]+[1-9][0-9]*[[:space:]]*$' "$eld"
}

# An HDMI output whose connector reports a monitor that accepts audio.
hdmi_sink() {
  local dir eld n
  for dir in "$ASOUND"/card[0-9]*; do
    [[ -d "$dir" ]] || continue
    n="${dir##*/card}"
    [[ "$(card_id "$n")" == vc4hdmi* ]] || continue
    for eld in "$dir"/eld#*; do
      [[ -f "$eld" ]] || continue
      eld_has_audio "$eld" || continue
      printf '%s' "$n"
      return 0
    done
  done
  return 1
}

# The Pi 4's headphone jack. Second choice, but better than silence on a
# monitor whose speakers are not there or not wired for sound.
jack_sink() {
  local dir n
  for dir in "$ASOUND"/card[0-9]*; do
    [[ -d "$dir" ]] || continue
    n="${dir##*/card}"
    [[ "$(card_id "$n")" == *Headphones* ]] && { printf '%s' "$n"; return 0; }
  done
  return 1
}

# HDMI is hot-plug and the connector may still be settling when the kiosk
# starts, so give the ELD a few seconds to appear before settling for the jack.
# WAIT=0 skips the wait, which is what the tests and audio-check want.
sink=""
for _ in $(seq 1 "${WAIT:-10}"); do
  sink="$(hdmi_sink || true)"
  [[ -n "$sink" ]] && break
  sleep 1
done
[[ -n "$sink" ]] || sink="$(hdmi_sink || true)"
[[ -n "$sink" || "${HDMI_ONLY:-0}" == 1 ]] || sink="$(jack_sink || true)"
[[ -n "$sink" ]] || exit 1
printf '%s\n' "$sink"

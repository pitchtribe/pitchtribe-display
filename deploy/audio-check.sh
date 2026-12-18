#!/usr/bin/env bash
# Installed as pitchtribe-audio-check. Run it on a card whose screen shows the
# Bingo numbers but calls none of them out, and it says which of the three
# things that can be wrong is wrong:
#
#   1. no output the TV can hear   — nothing is plugged in, or ALSA is pointed
#                                    at the Pi 4's headphone jack
#   2. no voice                    — speech-dispatcher or espeak-ng cannot run
#   3. Chromium has no voice       — the browser was built without
#                                    speech-dispatcher, so the page is silent
#                                    even though the card can speak
#
# Nothing here changes the card: it reads state and plays a test sound. Turn
# the TV up first — a pass is something you hear.
set -uo pipefail

KIOSK_USER="${KIOSK_USER:-pitchtribe-kiosk}"
KIOSK_UID="$(id -u "$KIOSK_USER" 2>/dev/null || true)"
say() { printf '\n== %s\n' "$1"; }
have() { command -v "$1" >/dev/null 2>&1; }
as_kiosk() { sudo -u "$KIOSK_USER" env XDG_RUNTIME_DIR="/run/user/$KIOSK_UID" PULSE_SERVER="unix:/run/user/$KIOSK_UID/pulse/native" "$@"; }

say "Sound cards the kernel found"
if [[ -r /proc/asound/cards ]]; then
  cat /proc/asound/cards
else
  echo "no /proc/asound — the kernel has no sound card at all"
fi

say "Which HDMI sockets have a TV on them"
found_hdmi=0
for dir in /proc/asound/card[0-9]*; do
  [[ -d "$dir" ]] || continue
  n="${dir#/proc/asound/card}"
  id="$(cat "$dir/id" 2>/dev/null || true)"
  for eld in "$dir"/eld#*; do
    [[ -f "$eld" ]] || continue
    present="$(sed -n 's/^monitor_present[[:space:]]*//p' "$eld" | head -n 1)"
    valid="$(sed -n 's/^eld_valid[[:space:]]*//p' "$eld" | head -n 1)"
    name="$(sed -n 's/^monitor_name[[:space:]]*//p' "$eld" | head -n 1)"
  version="$(sed -n 's/^eld_version[[:space:]]*//p' "$eld" | head -n 1)"
  count="$(sed -n 's/^sad_count[[:space:]]*//p' "$eld" | head -n 1)"
  echo "card $n ($id): monitor_present=${present:-not reported} eld_valid=${valid:-not reported} eld_version=${version:-?} sad_count=${count:-?} ${name:+name=$name}"
  done
done
if have pitchtribe-audio-sink && [[ -n "$(HDMI_ONLY=1 WAIT=0 pitchtribe-audio-sink 2>/dev/null || true)" ]]; then
  found_hdmi=1
fi
[[ "$found_hdmi" == 1 ]] || echo "no HDMI audio sink selected — check the ELD fields above"

say "Where the kiosk user is sending sound"
asoundrc="$(getent passwd "$KIOSK_USER" | cut -d: -f6)/.asoundrc"
if [[ -f "$asoundrc" ]]; then
  grep -E 'card|device' "$asoundrc"
else
  echo "$asoundrc missing — the kiosk has no selected ALSA default. The HDMI"
  echo "selector may have found no sink; a kiosk restart alone may not fix it."
fi

say "Is the kiosk still on the output the TV is on"
in_use="$(cat /run/pitchtribe-kiosk/audio-sink 2>/dev/null || true)"
tv_on=""
have pitchtribe-audio-sink \
  && tv_on="$(HDMI_ONLY=1 WAIT=0 pitchtribe-audio-sink 2>/dev/null || true)"
if ! have pitchtribe-audio-sink; then
  echo "pitchtribe-audio-sink is not installed, so this card predates PIT-402:"
  echo "update it (deploy/install.sh) before reading anything else here."
elif [[ -z "$in_use" ]]; then
  echo "the kiosk is not running, so it has recorded no output"
elif [[ -z "$tv_on" ]]; then
  echo "kiosk output: card $in_use. No HDMI socket reports a TV with audio, so"
  echo "there is nothing to follow — switch the TV on and run this again."
elif [[ "$tv_on" == "$in_use" ]]; then
  echo "kiosk output: card $in_use, which is the socket the TV is on. Correct."
else
  if [[ "$in_use" == none ]]; then
    echo "the kiosk started with no audio output at all (the TV was off then),"
    echo "and the TV is now on card $tv_on."
  else
    echo "kiosk output: card $in_use, but the TV is on card $tv_on."
  fi
  echo "pitchtribe-audio-watch should have caught this within a minute:"
  echo "  systemctl status pitchtribe-audio-watch"
  echo "Restarting the kiosk picks the TV up straight away:"
  echo "  systemctl restart pitchtribe-kiosk"
fi

say "speech-dispatcher's output method"
grep -E '^(AudioOutputMethod|AudioALSADevice|DefaultModule)' /etc/speech-dispatcher/speechd.conf 2>/dev/null \
  || echo "not set in /etc/speech-dispatcher/speechd.conf"

say "Shared audio server and selected sink"
if have pactl && as_kiosk pactl info >/dev/null 2>&1; then
  as_kiosk pactl get-default-sink
  as_kiosk pactl list short sinks
else
  echo "PipeWire PulseAudio socket is unavailable to $KIOSK_USER"
fi

say "Does the card make a sound at all (turn the TV up)"
sound_opened=0
if have aplay && [[ -f /usr/share/sounds/alsa/Front_Center.wav ]]; then
  if as_kiosk aplay -q /usr/share/sounds/alsa/Front_Center.wav; then
    sound_opened=1
    echo "aplay opened the output; report whether 'front centre' was audible"
  else
    echo "aplay failed: the chosen output cannot be opened"
  fi
elif have speaker-test; then
  if as_kiosk timeout 3 speaker-test -t sine -f 440; then
    echo "speaker-test finished; report whether the tone was audible"
  else
    result=$?
    if [[ "$result" == 124 ]]; then
      echo "speaker-test reached its 3-second limit; report whether the tone was audible"
    else
      echo "speaker-test failed (exit $result)"
    fi
  fi
else
  echo "alsa-utils is not installed, so there is nothing to test with"
fi

say "Does the voice work outside the browser"
voice_returned=0
if have spd-say; then
  if as_kiosk timeout 10 spd-say -w "Eleven. Legs. Eleven." 2>&1; then
    voice_returned=1
    echo "spd-say returned cleanly; report whether the voice was audible"
  else
    echo "spd-say failed or timed out; inspect speech-dispatcher and the audio device"
  fi
else
  echo "speech-dispatcher is not installed"
fi

say "What Chromium is being asked to do"
grep -E 'enable-speech-dispatcher|CHROMIUM=' /etc/default/pitchtribe-kiosk /usr/local/bin/pitchtribe-kiosk 2>/dev/null \
  | sed 's/^/  /'
echo
if [[ "$sound_opened" != 1 ]]; then
  echo "The ALSA output could not be opened. Fix that before diagnosing the caller"
  echo "or Chromium: both playlist video and the caller can be silent for this reason."
elif [[ "$voice_returned" != 1 ]]; then
  echo "ALSA opened, but the spoken test failed. Inspect speech-dispatcher errors."
else
  echo "If both tests were audible but Bingo is silent, collect kiosk logs with"
  echo "the Bingo board open:"
  echo "  journalctl -u pitchtribe-kiosk -b --no-pager | tail -40"
  echo "A clean spd-say exit alone does not prove Chromium has a usable voice."
fi

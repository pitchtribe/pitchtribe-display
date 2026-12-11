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
say() { printf '\n== %s\n' "$1"; }
have() { command -v "$1" >/dev/null 2>&1; }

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
    echo "card $n ($id): monitor_present=${present:-?} eld_valid=${valid:-?} ${name:+name=$name}"
    [[ "$present" == 1 && "$valid" == 1 ]] && found_hdmi=1
  done
done
[[ "$found_hdmi" == 1 ]] || echo "none — a DVI adapter, an HDMI switch, or a TV that reports no audio"

say "Where the kiosk user is sending sound"
asoundrc="$(getent passwd "$KIOSK_USER" | cut -d: -f6)/.asoundrc"
if [[ -f "$asoundrc" ]]; then
  grep -E 'card|device' "$asoundrc"
else
  echo "$asoundrc missing — the kiosk has not started since this card was"
  echo "updated, so ALSA's own default (card 0) applies. On a Pi 4 that is the"
  echo "headphone jack. Restart it: systemctl restart pitchtribe-kiosk"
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
  || echo "not set in /etc/speech-dispatcher/speechd.conf — it will try PulseAudio, which this card has not got"

say "Does the card make a sound at all (turn the TV up)"
if have aplay && [[ -f /usr/share/sounds/alsa/Front_Center.wav ]]; then
  sudo -u "$KIOSK_USER" aplay -q /usr/share/sounds/alsa/Front_Center.wav \
    && echo "played a test sound — you should have heard 'front centre'" \
    || echo "aplay failed: the chosen output cannot be opened"
elif have speaker-test; then
  sudo -u "$KIOSK_USER" timeout 3 speaker-test -t sine -f 440 >/dev/null 2>&1
  echo "played a 440 Hz tone for 3 seconds"
else
  echo "alsa-utils is not installed, so there is nothing to test with"
fi

say "Does the voice work outside the browser"
if have spd-say; then
  uid="$(id -u "$KIOSK_USER" 2>/dev/null || true)"
  if sudo -u "$KIOSK_USER" env XDG_RUNTIME_DIR="/run/user/$uid" spd-say -w "Eleven. Legs. Eleven." 2>&1; then
    echo "spd-say returned cleanly — if you heard it, the card can speak and"
    echo "anything still silent is Chromium's end (case 3 above)"
  else
    echo "spd-say failed — speech-dispatcher or espeak-ng is the problem (case 2)"
  fi
else
  echo "speech-dispatcher is not installed"
fi

say "What Chromium is being asked to do"
grep -E 'enable-speech-dispatcher|CHROMIUM=' /etc/default/pitchtribe-kiosk /usr/local/bin/pitchtribe-kiosk 2>/dev/null \
  | sed 's/^/  /'
echo
echo "If every step above passed and the screen is still silent, the voice list"
echo "Chromium offers the page is empty. Collect it with the Bingo board open:"
echo "  journalctl -u pitchtribe-kiosk -b --no-pager | tail -40"
echo "and report that on PIT-402 — the page then needs a fallback that does not"
echo "depend on the browser's own speech support."

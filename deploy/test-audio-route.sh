#!/usr/bin/env bash
# Host check for the PipeWire sink chosen from the kiosk's ALSA card number.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
cat >"$tmp/pactl" <<'MOCK'
#!/usr/bin/env bash
case "$*" in
  info) exit 0 ;;
  'list sinks') cat <<'SINKS'
Sink #11
    Name: alsa_output.headphones
    Properties:
        alsa.card = "0"
Sink #12
    Name: alsa_output.hdmi0
    Properties:
        alsa.card = "1"
Sink #13
    Name: alsa_output.hdmi1
    Properties:
        alsa.card = "2"
SINKS
    ;;
  'list short sink-inputs') printf '42\t1\tPipeWire\n' ;;
  'set-default-sink '*|'move-sink-input '*) printf '%s\n' "$*" >>"$PITCHTRIBE_TEST_LOG" ;;
  *) exit 4 ;;
esac
MOCK
chmod +x "$tmp/pactl"
export PATH="$tmp:$PATH" PITCHTRIBE_TEST_LOG="$tmp/log" PITCHTRIBE_AUDIO_WAIT=1
# The CI launcher may use BASH_ENV to reset PATH in child shells.
export BASH_ENV=
bash "$here/audio-route.sh" 1 >"$tmp/out"
grep -qx 'set-default-sink alsa_output.hdmi0' "$tmp/log"
grep -qx 'move-sink-input 42 alsa_output.hdmi0' "$tmp/log"
: >"$tmp/log"
if bash "$here/audio-route.sh" 9 >"$tmp/out" 2>"$tmp/err"; then
  echo 'missing ALSA card unexpectedly selected a sink' >&2; exit 1
fi
grep -q 'no PipeWire sink for ALSA card 9' "$tmp/err"
[[ ! -s "$tmp/log" ]]
echo 'audio-route tests passed'

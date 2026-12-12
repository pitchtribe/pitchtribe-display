#!/usr/bin/env bash
# Select the PipeWire sink backed by the ALSA card chosen by audio-sink.sh.
# Run as pitchtribe-kiosk after its user session has started.
set -euo pipefail

card="${1:?ALSA card number required}"
[[ "$card" =~ ^[0-9]+$ ]] || { echo "invalid ALSA card: $card" >&2; exit 2; }

ready=0
for _ in $(seq 1 "${PITCHTRIBE_AUDIO_WAIT:-15}"); do
  if pactl info >/dev/null 2>&1; then ready=1; break; fi
  sleep 1
done
[[ "$ready" == 1 ]] || { echo "PipeWire PulseAudio socket did not start" >&2; exit 1; }

sink="$(LC_ALL=C pactl list sinks | awk -v card="$card" '
  /^Sink #[0-9]+/ { if (matched && chosen == "") chosen = name; name = ""; matched = 0 }
  $1 == "Name:" { name = $2 }
  $1 == "alsa.card" && $2 == "=" {
    value = $3; gsub(/"/, "", value); if (value == card) matched = 1
  }
  END { if (matched && chosen == "") chosen = name; if (chosen != "") print chosen }
')"
[[ -n "$sink" ]] || { echo "no PipeWire sink for ALSA card $card" >&2; exit 1; }

pactl set-default-sink "$sink"
# A previous speech-dispatcher stream can survive a kiosk restart. Move it to
# the same TV rather than leaving it on yesterday's default sink.
while IFS=$'\t' read -r input_id _; do
  [[ "$input_id" =~ ^[0-9]+$ ]] || continue
  pactl move-sink-input "$input_id" "$sink"
done < <(pactl list short sink-inputs)
echo "pitchtribe-kiosk: PipeWire sink $sink (ALSA card $card)"

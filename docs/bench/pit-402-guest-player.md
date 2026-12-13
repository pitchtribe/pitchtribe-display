# Guest player commissioning

## Pi 5 HDMI audio evidence (12 December 2026)

On the operator's Pi 5 (kernel `6.18.65+rpt-rpi-2712`, Samsung TV on
`vc4hdmi0`), the five-second `sysdefault:CARD=vc4hdmi0` tone was **audible**.
The `Interrupted system call` at the end is `timeout` ending the test. The
same operator heard a direct `plughw:0,0` tone, but the v1.1.4 kiosk's
`dmix` default and the native `dmix:CARD=vc4hdmi0,DEV=0` probe both failed
before playback with `requested or auto-format is not available`. Playlist
MP4 and Bingo calls remained silent on v1.1.4. The working `sysdefault`
probe was run with the kiosk stopped, so it does **not** establish that two
clients can play concurrently or that the caller works.

The VC4 HDMI device needs IEC958 framing; Raspberry Pi's card-specific
`sysdefault` performs that conversion. A shared route must preserve the
conversion and allow Chromium media and speech playback in the kiosk session.
Raspberry Pi documents PipeWire as a software audio mixer for Pi OS Lite.
Before changing the image, bench that route as the kiosk user on Pi 5 and
Pi 4: confirm the selected TV sink, an audible diagnostic tone, an audible
playlist MP4, and an audible Bingo call during Bingo takeover. Record
the installed revision, commands, exit status, service logs, and audible
results. Keep the current image available for rollback. No shared route is
accepted by the `sysdefault` tone alone.

### PipeWire candidate acceptance (unreleased)

Daniel tested standard candidate `v1.1.4-9-g0f2e7af` on a Pi 5 with the
Samsung TV on `vc4hdmi0` (13 December 2026). `dpkg-query` found
`libasound2-plugins:arm64` version `1.2.12-2+b1`. `pitchtribe-audio-check`
reported the Samsung PipeWire HDMI sink and opened the ALSA default. Daniel
heard both diagnostic phrases ("front centre" and "Eleven"), a Bingo call,
and the playlist MP4. The MP4 had been muted in the application settings
during the earlier trial; it played after that setting was corrected. The
report does not explicitly confirm the transition from an unmuted MP4 to Bingo
and back. Daniel subsequently reported that a call did not play over an MP4,
but that audio still worked after a reboot and a TV off/on cycle. The player
pauses the playlist video and music during Bingo takeover; it does not call
numbers while the MP4 is on screen. This observation does not by itself show
a mixer failure. A takeover transition, Pi 4, and phone/TV QA remain acceptance
checks. This is candidate hardware evidence, not a released image result.

The PR candidate installs Raspberry Pi's documented Pi OS Lite PipeWire
packages, uses the kiosk user's login session for audio, and selects the
PipeWire sink backed by the detected HDMI ALSA card. On a **candidate image**,
reboot with the TV on the Pi input, then record these checks:

```bash
sudo -u pitchtribe-kiosk env XDG_RUNTIME_DIR=/run/user/$(id -u pitchtribe-kiosk) pactl info
sudo -u pitchtribe-kiosk env XDG_RUNTIME_DIR=/run/user/$(id -u pitchtribe-kiosk) pactl get-default-sink
sudo pitchtribe-audio-check
sudo journalctl -b -u pitchtribe-kiosk -n 60 --no-pager
```

Report which diagnostic sounds were **heard**, not only command exit status.
Then play an unmuted playlist MP4 and confirm its soundtrack is audible. Start
Bingo takeover while the MP4 is playing: the board must replace the video and
the MP4 audio must stop. Call a **new** number after the board appears and
confirm the call is audible. Return to the playlist and confirm MP4 audio
resumes. Record whether the board was visible for each call. Repeat this
sequence after a kiosk restart and after the TV is switched off and back on.
On Pi 4, also confirm the default is HDMI
rather than the headphone jack. If the shared server or selected sink is
missing, preserve the logs and do not release the candidate.

Two faults were reported from a club running v1.1.0, and both are fixed on this
branch:

1. **A phone on the guest Wi-Fi got a 502 from the Bingo QR.** The portal
   forwards `/play/` to the dashboard on loopback and was built with a
   hard-coded port 8080. The dashboard is on **80** on a stock card
   (`PITCHTRIBE_PORT`, `deploy/install.sh`), so nothing was listening.
   install.sh now renders the club's real port into
   `pitchtribe-portal.service` as `PLAYER_PORT`, and `playerProxy()` refuses to
   start without one rather than guessing. The earlier note in this file
   claiming 8080 was "the standard image app port" was wrong.
2. **The numbers were not read out.** The screen reads them through Chromium's
   speech-dispatcher voice, and nothing in the image ever chose an audio
   output. A Pi OS Lite card has no PulseAudio, so ALSA's own default applies —
   card 0, which on a Pi 4 is the 3.5 mm headphone jack, not the TV.
   `pitchtribe-audio-sink` now picks the HDMI output whose connector reports a
   monitor, `kiosk.sh` makes that the kiosk user's default on every start, and
   speech-dispatcher is pointed at ALSA instead of a PulseAudio server that
   does not exist.
3. **The same silence, by switch-on order.** That choice is made once, when
   Chromium starts, and a clubhouse does not boot in that order: the card is on
   all day and the TV is switched on in the evening. With the TV off the
   connector reports no monitor, so a Pi 4 settles for the headphone socket and
   a Pi 5 finds no output at all — and nothing revisited it, so the evening was
   called in silence on a card that had been fixed. `pitchtribe-audio-watch`
   now watches for a TV turning up on a socket the kiosk is not using and
   restarts the kiosk, which re-takes the decision. A TV being switched *off*
   is deliberately ignored: the socket still works when it returns, so acting
   on that would black the screen out every night for nothing.

## Verified on the host (no hardware)

- `node --test test/portal-play-proxy.test.js test/install-ports.test.js` — 11
  passed, including the required-port and 502 regressions.
- `bash deploy/test-audio-sink.sh` — 10 passed: Pi 4 jack-is-card-0, TV on either
  HDMI socket, Pi 5 with no jack, a monitor that reports no audio, a stale ELD,
  no cards at all, and the `HDMI_ONLY` question the watcher asks.
- `bash deploy/test-audio-watch.sh` — 9 passed: a TV switched on after the
  screen (Pi 4 and Pi 5), one sighting not being enough, an output already in
  use left alone, a TV switched off left alone, a stopped kiosk left alone, and
  the restart floor holding a flapping HDMI switch to one restart.
- `cd app && npm test` — 449/464. The 15 failures are present unchanged on
  `main` in this sandbox (sports/feed tests that need outbound network).
- `bash -n` on install.sh, kiosk.sh, audio-sink.sh, audio-check.sh.

Nothing here is hardware evidence. Both fixes were derived from the reported
symptoms and the code, not observed on a Pi.

## On a Pi 4 and a Pi 5

Record image revision, model, OS/kernel, app SHA, phone OS/browser versions and
redacted evidence for each step. Never put AP credentials in a photo or a log.

### The 502

1. Install or update from this branch with `PITCHTRIBE_PORTAL=1`, then check the
   port actually reached the unit:
   `systemctl show -p Environment pitchtribe-portal.service` shows
   `PLAYER_PORT=80` on a stock card, matching `PORT` in `pitchtribe.service`.
2. Join a phone to the guest Wi-Fi, accept the terms, scan the TV's QR. The
   join page must load from `http://10.42.0.1/play/` with no external requests.
3. Repeat on a card installed with `PITCHTRIBE_PORT=8080`; the unit must say
   `PLAYER_PORT=8080` and the phone must still load. The original patch could
   serve only this case, and no stock card.
4. Confirm the isolation still holds from the guest bridge: `/admin`,
   `/api/auth/me`, `/api/settings`, `/play/../admin` and the dashboard port
   itself all stay unreachable, and the captive-portal probes still work.
5. Stop `pitchtribe.service` and confirm a phone gets a prompt 502 rather than a
   hang, then start it again and confirm recovery.

### The spoken calls

6. `sudo pitchtribe-audio-check` with the TV volume up. Record its output: the
   card list, which HDMI connector reports a monitor, the chosen sink from the
   kiosk user's `~/.asoundrc`, the test sound and the test call.
7. Start a game and confirm each new number is spoken once, in step with the
   board, and that an undo, a new game and a screen joining mid-game speak
   nothing.
8. Move the TV to the other HDMI socket and confirm the calls follow it
   (`journalctl -u pitchtribe-kiosk -b | grep 'audio out'`). The watcher should
   do this on its own within a minute; a manual
   `systemctl restart pitchtribe-kiosk` is the fallback, and needing it is a
   finding worth recording.
9. On a Pi 4 with the TV on HDMI and nothing in the headphone socket, confirm
   the calls come out of the TV. This is the reported fault.
10. **The clubhouse switch-on order**, which is how the fault comes back. Boot
    the card with the TV off or unplugged, wait for the screen service to
    settle, then switch the TV on without touching the Pi. Within about a
    minute `journalctl -u pitchtribe-audio-watch -b` should say the TV is on
    card *n* while the kiosk was playing out of something else, the kiosk should
    restart once, and a called number should then be heard. Repeat on the Pi 5,
    where the card starts with no audio output at all. Then leave the TV on and
    confirm the log stays quiet — a card that restarts its screen on a timer is
    a worse fault than the one being fixed.
11. Switch the TV off and leave it off for a few minutes: nothing should
    restart. Switch it back on and confirm the calls are still audible without
    a restart, because the socket it left is the one still configured.
12. Record whether a playlist MP4 has audio on the same TV. If `aplay` cannot
    open `default`, fix the kiosk audio output before drawing conclusions about
    the caller or Chromium voices. A clean `spd-say` exit is not proof that the
    browser spoke. If the MP4 and diagnostic sound work but Bingo remains
    silent, record the caller status and kiosk journal with the board open.

    On the Pi 5 kernel 6.18, `plughw:0,0` can play a tone while the v1.1.4
    `default` mixer fails with `requested or auto-format is not available`.
    The native `dmix:CARD=vc4hdmi0,DEV=0` probe on the Samsung Pi 5 also failed
    with `requested or auto-format is not available` before any tone. The VC4
    HDMI hardware takes IEC958 subframes; ALSA's card-specific `sysdefault`
    device provides PCM conversion. To verify that route without changing the
    installed configuration, run this one command with the TV on its Pi input.
    It stops the screen briefly and restarts it when the probe exits:

    ```bash
    sudo bash -c 'trap "systemctl start pitchtribe-kiosk" EXIT; systemctl stop pitchtribe-kiosk; pkill -u pitchtribe-kiosk -x sd_dummy || true; runuser -u pitchtribe-kiosk -- timeout 5s speaker-test -D sysdefault:CARD=vc4hdmi0 -c 2 -r 48000 -t sine -f 440'
    ```

    Confirm the output says `Playback device is sysdefault:CARD=vc4hdmi0`.
    Output that says `dmix:CARD=vc4hdmi0,DEV=0` is the earlier failed probe and
    does not test the conversion route. Report the complete probe output and
    whether the TV made a tone. Exit 124
    and an interrupted-system-call message after five audible seconds are from
    `timeout`; an ALSA open error before a tone is a failure. Confirm the screen
    returned afterward. This test does not change the installed audio path. A tone
    here proves the ALSA HDMI conversion route, not concurrent playback from
    Chromium and speech-dispatcher. The image still needs a software mixer
    that can feed that route; do not treat this probe as caller acceptance.

    On Daniel's Pi 5 candidate image `v1.1.4-8-gb210cbe`, the Bingo call
    "Eleven" was audible and PipeWire selected the Samsung HDMI sink. The
    diagnostic `aplay` failed because the image lacked
    `libasound_module_pcm_pulse.so`; the same MP4 has sound on a phone but was
    silent in the kiosk. The updated image must contain Debian's
    `libasound2-plugins` package, which supplies that module. After flashing
    the updated candidate, record `cat /etc/pitchtribe-release`,
    `dpkg-query -W libasound2-plugins`, and `sudo pitchtribe-audio-check`.
    Confirm the diagnostic "front centre", spoken "Eleven", and that same
    playlist MP4 are all audible on the TV. Start Bingo takeover from the
    playing MP4, call a new number with the board visible, then return to the
    playlist. Record audible results for each transition. A clean process exit
    alone is not an audible pass. Keep the prior SD card as the rollback image.

### The rest of the feature

13. Two guest phones: independent cards, live calls, auto and manual marking,
    retention across a refresh and a reconnect.
14. Valid and invalid claims, caller accept/reject, TV player count, and old
    cards invalidated by a new game.
15. Keep SSE open for five minutes, reconnect a phone, restart
    `pitchtribe-portal.service`, repeat. No leaked sockets.
16. Mobile and TV screenshots with no credentials in them, plus pass/fail per
    item. QA reviews the user-facing flow; Security owns the proxy boundary — it
    cleared the forwarding logic at SHA-256
    `135025541b11c312ec38e6a492c0649c22de50b4e5a538527d1fed8e9f9b7c3a`, and the
    port wiring and audio changes are new since that review.

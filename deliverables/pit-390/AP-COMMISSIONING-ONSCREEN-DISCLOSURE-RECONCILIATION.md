# AP commissioning boundary — reconciled against on-screen disclosure (PIT-390)

**Status:** written against PIT-389 commit `0e245ae` on branch
`feat/pit-389-ap-onscreen-disclosure` (not yet merged to `main` at document
creation). The `online()` guard from PIT-387 (`b97c4c2`) has since merged to
`main` and is reflected in §3. No implementation file was edited to produce
this document.

**Verdict: residual risk is ACCEPTABLE for the stated venue deployment model
(short staffed window, TV in a clubhouse, not a public space), but two gaps
should be put to the owner as named decisions, not absorbed silently.** Both
predate this document and were called out as **blocking** in the superseded
contracts below; PIT-389 did not introduce them, but it is the change that
makes them live. See **Finding 1** and **Finding 2**.

---

## 0. Supersession notice

This document supersedes, for the AP-commissioning feature, the following
documents. They were never merged — all four live only on parked branches
that diverged from an old `main` and were never opened as a PR. **Do not
revive them cold; read this document instead.**

| Branch | Document(s) | Disposition |
|---|---|---|
| `design/pit-312-ap-commissioning` | `AP-COMMISSIONING-DESIGN.md` (535 L) | Superseded by what actually shipped (§1 below). The design proposed a broker action (`setup-credential`) that PIT-389 did not build; PIT-389 used a simpler group-readable disclosure file instead. Historical interest only. |
| `security/pit-313-ap-commissioning-boundary` | `AP-COMMISSIONING-SECURITY-BOUNDARY.md` (960 L) | Superseded by its own PIT-314 revision, then by this document. |
| `security/pit-314-ap-commissioning-reconciliation` | `AP-COMMISSIONING-DESIGN.md` (602 L), `AP-COMMISSIONING-SECURITY-BOUNDARY.md` (1276 L), `CHIEF-OF-STAFF-REVIEW.md` (195 L) | **Most current pre-PIT-389 contract.** Its R0, §2, §3, §5 requirements are carried forward below where still applicable (§3, §4). Its F1 and F2 findings are **not resolved** by what shipped — see Findings 1 and 2. Superseded as the live contract by this document. |
| `security/pit-316-dashboard-wifi-boundary` | `DASHBOARD-WIFI-BOUNDARY.md` (1222 L) | **Out of scope here and not reconciled by this document.** It covers dashboard-initiated Wi-Fi reconfiguration over the LAN — a different attack surface, different trigger, different blocking findings (F3/F4/F5) — not the first-boot AP commissioning flow this document covers. It is parked, unimplemented, and written against a stale tree. Treat it as dead until someone re-opens that feature against current `main`; do not merge its findings into this document's verdict. |

---

## 1. What actually shipped (PIT-389, commit `0e245ae`)

The owner decided the setup AP's WPA2 key should be shown on the TV so a phone
can join without a USB-UART adapter or keyboard. The shipped mechanism:

- `setup-network.py` (root process, binds `10.77.0.1:8088`, `WINDOW = 300`
  seconds, `:29`) writes `/run/pitchtribe-setup/ap-disclosure.json` —
  `{ssid, key, deadline}` — mode `0640 root:pitchtribe-wifi`, atomically
  (`setup-network.py:99-117`, `_write_disclosure`). The `RUNTIME` directory is
  made traversable by the `pitchtribe-wifi` group
  (`_make_runtime_kiosk_traversable`, `setup-network.py:88-96`, mode `0710`).
- `wifi-startup.py` (kiosk-UID process, binds `127.0.0.1:8090` — unchanged
  host/port, `:14-15`) reads that file (`_read_disclosure`,
  `wifi-startup.py:115-122`) and, when present, serves an HTML credential
  page from its `GET /` handler instead of the normal Wi-Fi picker: SSID,
  key, a `WIFI:T:WPA;S:…;P:…;;` QR code, a QR for `http://10.77.0.1:8088/`,
  and a countdown that polls `GET /ap-status` every 5 s
  (`wifi-startup.py:278-310`, `/ap-status` at `:296`). This is the page the
  kiosk's Chromium renders to HDMI.
- The UART channel (`setup-serial.py`) is retained as a best-effort second
  channel. Its failure no longer aborts the window (`setup-network.py:228-246`;
  previously a `RuntimeError('owner UART unavailable')` hard-gated the AP).
- The AP-facing listener's route set is **unchanged**: `setup-network.py`'s
  `do_GET`/`do_POST` (`:161-197`) still serve exactly `GET /` and `POST
  /connect`, exact-path match, 404 on everything else. The disclosure page is
  never served on `10.77.0.1:8088` — it is rendered only by the kiosk's own
  loopback process on `127.0.0.1:8090`, which nftables already restricts to
  the kiosk UID. **R0, from the PIT-313/314 contract (the AP-facing listener
  must stay a separate process/port from the 8090 startup listener) holds.**

This matches the task description's framing: the new exposure is **on-screen
disclosure**, not a widened network boundary. The radio-facing attack surface
is identical to what shipped before PIT-389.

---

## 2. Threat model, stated plainly

**Anyone with line of sight to the TV during the up-to-300-second window can
read the SSID and key and commission the box.** This includes anyone who
photographs the screen, screen-shares it, or simply walks past. The key is
the same one that would otherwise have gone out over UART into the owner's
custody (`setup-serial.py`'s comment, pre-PIT-389: *"keep the serial receiver
in the owner's custody; the AP key appears only there. Do not point the
receiver at a public screen"*) — that custody boundary is gone by design. The
owner's mitigation is operational: keep the TV in the owner's line of sight
during commissioning, and COMMISSIONING.md now says so.

**Anyone in radio range who has learned the key — by sight, by asking someone
who saw the screen, or by brute-forcing a weak key — can attempt to join**
once the AP is up. This is bounded by the WPA2 handshake (an attacker who
does not know the key cannot complete it) and is where §3's controls apply.

**The two threats compose over time, not just at one instant**, because of
Finding 1 below: the key shown on screen is not rotated per window.

---

## 3. Compensating controls that survive, and their actual status

These are real, and each is cited against the current tree, not assumed:

- **The 300-second window.** `WINDOW = 300` (`setup-network.py:29`), checked
  server-side on every request via `allowed()` (`setup-network.py:142-146`:
  `time.monotonic() < self.server.controller.deadline`). The deadline is set
  once at raise and is not extended by any request.
- **The key is 100 bits of CSPRNG entropy**, `os.getrandom(13)` base32
  truncated to 20 chars (`setup-identity.py:19-21`), validated on read as
  `[A-Z2-7]{20}` (`setup-identity.py:30`). **It is per-card, not per-window —
  see Finding 1.** The issue description's framing ("per-card... key") is
  accurate; it is not the per-window ephemeral key the superseded contract
  required.
- **The single-use nonce.** `secrets.token_urlsafe(32)` minted per window
  (`setup-network.py:216`), compared with `secrets.compare_digest`, voided on
  submit including on a failed attempt (`setup-network.py:150-151` region).
  This defends CSRF on `/connect`; it is not a pairing or presence proof
  (that role, per the superseded contract's C5.6, is filled by the key
  itself — see Finding 1 for why that argument weakens once the key stops
  being ephemeral).
- **The `10.77.0.0/24` + exact `Host` check on the AP-facing listener.**
  `allowed()` (`setup-network.py:142-146`) gates every request on client
  address in `10.77.0.0/24`, `Host == '10.77.0.1:8088'`, and the deadline.
  This is real and unchanged by PIT-389.
- **The connected-station short-circuit.** `run_window` returns immediately
  if `wlan0` is already addressed (`setup-network.py:203-207`, landed as
  PIT-380, commit `40408b5`, already on `main`). This prevents the AP from
  reopening on a card that already has a working station link.
- **A device-agnostic online() gate — MERGED (`b97c4c2`, PIT-387).** `online()`
  polls `nmcli` CONNECTIVITY for up to `ONLINE_WAIT` seconds and returns `True`
  as soon as NetworkManager reports connectivity (`setup-network.py`, landed
  2026-12-08). It replaces the single-read `wlan0` guard that could race the
  DHCP lease and would never fire on an Ethernet-commissioned Pi. The window
  only opens if `online()` returns `False` — meaning the box is not reachable
  by any interface when setup starts. This is a real shipped control as of
  `main` at the time this document was written.
- **The window only opens on a box not yet on a network.** True today via the
  guest-Wi-Fi/`hostapd`/unmanaged-device guards at the top of `run_window`
  (`setup-network.py:196-202`) plus the connected-station check above. There
  is still no re-authentication requirement for re-raising a window on an
  **unconfigured** card beyond the automatic-retry cap — that part of the
  superseded contract's C4.4/C4.5 was not in this document's scope to verify
  line-by-line, and is not reconciled here; it is unaffected by PIT-389.

---

## 4. Findings

### Finding 1 — The displayed key is the long-lived per-card identity key, not a per-window ephemeral one.

**Target:** `deploy/setup/setup-network.py:308` (`data = identity()`, called
once in `main()`), `deploy/setup/setup-identity.py:18-21` (`identity()`,
reused unchanged by every window for the life of the card).

**Severity:** High, for the deployment model this feature targets. Not a
regression introduced by PIT-389's code — the key has always been long-lived
— but PIT-389 is the change that moves its disclosure from owner-custody UART
to a screen, and the PIT-313/314 contract named this exact combination as its
#4 outright refusal condition: *"The AP passphrase is long-lived and
displayed on the TV. Per-window ephemeral, or not on the screen."* That
contract's closing section named this as the single most likely way an
implementation would diverge, and it is what happened: *"A design that reuses
`identity.json`'s key and displays it on the TV has substituted a public
screen for the owner-custody UART channel that key was designed for, and has
not noticed."*

**Consequence.** Anyone who sees the screen once — or photographs it — holds
a credential that opens **every future commissioning window on that card,
indefinitely**, not just the window they saw. Re-commissioning a card months
later re-displays the identical key. Rotation exists
(`setup-identity.py rotate`) but requires shell access, which is exactly what
this feature exists to avoid needing.

It also quietly weakens the argument behind §3's "no separate pairing code
needed" design choice (the superseded contract's C5.6), which rests on the
key being single-use proof of screen access. A key that is reused across
every future window is no longer single-use proof of anything at the time
it's reused — the person joining is proving they saw the screen *at some
point*, not that they are standing in front of it now.

**Recommendation (not a block on PIT-389 — the owner's call).** Generate the
WPA2 passphrase fresh per window from `os.getrandom`, held only in the window
process's memory and the `0600` `/run` keyfile, destroyed with the window.
Keep `identity.json`'s SSID suffix — it is not a secret and a stable per-card
label is useful. This is the fix the superseded contract already specified
in full (F2); it was simply never implemented.

### Finding 2 — The connector-token gate is still keyed to a marker every automatic, unauthenticated window creates.

**Target:** `deploy/setup/wifi-privileged.py:255-258` (gates `tunnel-enable`
and `tunnel-disable` on `SETUP_ACTIVE` = `/run/pitchtribe-setup/active`),
`deploy/setup/setup-network.py:226` (`file_atomic(ACTIVE, 'active\n')`,
written by every window, automatic or not).

**Severity:** Medium-high, unchanged from the superseded contract's own
assessment (its C4.6/F1 finding gave this severity and the same reasoning).
Not introduced or worsened in its mechanics by PIT-389 — the GPIO17 button
that used to make `active` mean "a human is physically present" was already
retired in PIT-179, before PIT-389. **PIT-389 does change who can reach this
gate**, because the window that creates `active` is now one anyone with line
of sight to the TV can join, where it previously required a UART receiver in
the owner's possession.

`/run/pitchtribe-setup/active` carries two claims that stopped being the same
claim once the trigger stopped being a physical button: "setup owns the
radio" (read by `portal-apply.sh` and the radio-exclusion check in
`wifi-privileged.py`) and "a human proved physical presence" (read by
`wifi-privileged.py:255-258` to permit the connector-token intake). An
automatic, unauthenticated window makes the first claim true and the second
false, while the marker still asserts both. The reachable surface inside such
a window is bounded by PIT-232's other remediations (account-pinned tokens,
`Origin`/`Content-Type` checks) — it is not full token-intake — but
`/remote-access/off` (unlinking a club's support credential, recoverable only
by a new PitchTribe-issued token) is reachable by anyone who joins the AP
during an automatic window.

**Recommendation (not a block on PIT-389 — the owner's call).** Split the
marker as the superseded contract specified: keep `active` meaning radio
ownership (unchanged readers), add a `presence` marker written only by an
authenticated re-commission or a physical gesture, and gate `tunnel-enable`/
`tunnel-disable` on `presence`, not `active`. This is independent of Finding
1 and can land separately.

---

## 5. What this document does not change

- R0 and the two-listener separation (§1). Confirmed intact, not reopened.
- The 300 s window, the nonce, the `Host`/subnet checks (§3). Confirmed
  intact, not reopened.
- Anything in `deploy/setup/*.py`, `image/build.sh`, `COMMISSIONING.md` or
  `docs/setup.html` — those belong to PIT-389 and are not touched here.
- The dashboard Wi-Fi reconfiguration surface (PIT-316's scope). Not
  reconciled by this document; see §0.

## 6. For the owner

Residual risk is acceptable to ship PIT-389 as-is for the stated venue model.
Two things should be decided on the record, not left as an implicit
acceptance:

1. **Is a key that stays valid for the life of the card, now shown on a
   screen instead of handed to the owner over UART, acceptable indefinitely
   — or should Finding 1's per-window rotation be scheduled as follow-up?**
2. **Is the connector-token gate's reliance on a marker an unauthenticated
   window now creates acceptable — or should Finding 2's marker split be
   scheduled?**

Neither finding blocks PIT-389; both were already known, named, and marked
blocking in documents that never shipped before this feature did.

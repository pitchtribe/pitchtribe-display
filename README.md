# PitchTribe — website

[![Deploy to Cloudflare Pages](https://github.com/pitchtribe/pitchtribe-display/actions/workflows/deploy.yml/badge.svg)](https://github.com/pitchtribe/pitchtribe-display/actions/workflows/deploy.yml)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-2ce6a8.svg)](LICENSE)

The site for **PitchTribe** — open-source digital signage for sports and social clubs,
running on a Raspberry Pi 4 or 5. Noticeboards, fixtures, bar menus and a guest Wi-Fi portal, managed
from any device on the club's own network. A **Raspberry Pi Zero 2 W** can run the player only —
no dashboard — as a cheaper option for extra screens, once a Pi 4 or 5 is in place as the server.

**Live at [pitchtribe.media](https://pitchtribe.media).**

This repository contains the website and the signage software, which installs on a Pi as one package
with `deploy/install.sh`:

- [`app/`](app/README.md): the signage app. A Node.js server with a management dashboard and a kiosk
  player. It hosts the sports engine below at `/sports`.
- [`signage-server/`](signage-server/README.md): the sports engine. It collects fixtures, live scores and
  results (display page, JSON API, webhook push, MCP). The app uses it as a library, and it can also run on its own.

## Hosting

| Hostname | Behaviour |
| --- | --- |
| `pitchtribe.media` | Canonical. Served by Cloudflare Pages via a custom domain. |
| `www.pitchtribe.media` | 301 → `pitchtribe.media` |
| `pitchtribe.co.uk` | 301 → `pitchtribe.media` |
| `www.pitchtribe.co.uk` | 301 → `pitchtribe.media` |
| `pitchtribe-website.pages.dev` | Pages default domain; serves the same build. |
| `bingo.pitchtribe.co.uk` | Bingo event-calendar holding page (`bingo/`; `pitchtribe-bingo` Pages project). |
| `bingo.cpfa.pitchtribe.co.uk` | CPFA Bingo holding page (`cpfa-bingo/`; `pitchtribe-bingo-cpfa` Pages project). |

The three redirects are Cloudflare **Single Redirect** rules in each zone's
`http_request_dynamic_redirect` phase, not DNS changes — they fire at the edge, so each zone keeps
its own apex record and its email routing (MX/SPF/DKIM) untouched.

## Repository layout

| Path | Purpose |
| --- | --- |
| `html/` | Static root, copied verbatim into `dist/`. Add a page here. |
| `html/index.html` | Landing page |
| `html/buy.html` | `/buy` — parts list, ready-built units, installation |
| `docs/` | `/docs/` — the user documentation (setup guide, dashboard, troubleshooting…). Built by `scripts/docs-build.mjs`; see [Documentation](#documentation) |
| `image/build.sh` | Builds the ready-to-flash SD card image (Raspberry Pi OS Lite + PitchTribe); `.github/workflows/image.yml` runs it |
| `html/_headers` | Cloudflare Pages response headers (CSP and cache policy) |
| `src/styles.css` | Tailwind v4 entry point: design tokens, component classes |
| `scripts/fingerprint.mjs` | Content-hashes built assets and rewrites HTML references |
| `scripts/i18n-build.mjs`, `i18n/` | Builds `/fr/`, `/es/`, `/de/`, `/it/`, `/pt/`, `/pl/`, `/ru/`, `/zh/`, `/ja/` from the English pages and `i18n/<lang>.json`, plus hreflang tags and the sitemap |
| `wrangler.toml` | Pages project config for the main site (`pages_build_output_dir = "./dist"`) |
| `wrangler.bingo.toml` | Pages project config for the Bingo holding page (`pitchtribe-bingo`) |
| `wrangler.cpfa-bingo.toml` | Pages project config for CPFA Bingo (`pitchtribe-bingo-cpfa`) |
| `.github/workflows/deploy.yml` | CI: build on pull requests, build and deploy on push to `main` (covers main site, bingo, and CPFA bingo) |
| `.github/workflows/release.yml` | Release workflow: tags `main`, builds the SD card image and flips the GitHub release to latest once all assets are uploaded |
| `.github/workflows/pr-issue-scope.yml` | CI: fails any PR whose commits reference more than one issue key (enforces the branch-per-issue rule) |
| `.github/workflows/setup-tests.yml` | CI: runs `deploy/setup/` unit tests on every PR |
| `signage-server/` | Sports fixtures/scores server: display page, JSON API, webhook push, MCP. Not part of the site build |
| `dist/` | Build output (git-ignored) |
| `app/` | Signage app: dashboard, player and server — see [`app/README.md`](app/README.md) |
| `deploy/` | Raspberry Pi installer, systemd units and kiosk launcher for the app |
| `deploy/setup/` | Python scripts for Wi-Fi commissioning: `setup-network.py` runs first on a fresh card, creates an AP and shows credentials on the TV screen so the club can connect their router without a keyboard |
| `deploy/ssh/` | sshd drop-in that hardens remote access — see [Device hardening](#device-hardening) |
| `bingo/` | Bingo event-calendar holding page (plain HTML/CSS, no build step; deployed to `pitchtribe-bingo` Pages) |
| `bingo-shared/` | Shared CSS injected into `bingo/` and `cpfa-bingo/` at build time |
| `cpfa-bingo/` | CPFA Bingo holding page (deployed to `pitchtribe-bingo-cpfa` Pages) |
| `home-assistant/` | Home Assistant integration package for PitchTribe |
| `.github/workflows/app.yml` | CI: tests the signage app when `app/` or `deploy/` change |

## Languages

The English pages in `html/` are the single source of truth. At build time `scripts/i18n-build.mjs` generates a copy of each page in nine more languages:

- `i18n/source.json` lists every translatable English string: text, `alt`, `aria-label`, `title` and meta descriptions.
- `i18n/<lang>.json` maps a string's position in that list to its translation.
- A string with no translation shows in English, so the site never breaks.
- The nine translated website routes are partial. The dashboard and documentation are in English; the player supports ten languages for built-in labels, dates and times. Club-authored content stays in its original language.

After editing English text:

```bash
npm run i18n:update   # append new English strings to i18n/source.json (positions never shift)
npm run i18n:check    # list what still needs translating, per language
npm run i18n:check -- --min-coverage=65 # fail if any offered locale drops below the current partial-translation floor
```

Translations are inserted as plain text: no HTML tags, and `&` must be written as `&amp;`. The build rejects anything else.
The header has a language switcher that works without JavaScript. Every page gets hreflang alternates, and the sitemap lists all languages.

## Documentation

The docs at [pitchtribe.media/docs](https://pitchtribe.media/docs/) are written for club volunteers, not developers, and live in `docs/`:

- `docs/_layout.html` is the page shell (header, sidebar, footer).
- `docs/<slug>.html` is one page's content. It starts with a front-matter comment: `<!-- {"title": "…", "description": "…"} -->`.
- `docs/img/` holds pictures, served at `/docs/img/`.

To add a page, create the file and add it to `NAV` in `scripts/docs-build.mjs`, which sets the sidebar order. The build writes `dist/docs/<slug>.html`, which Pages serves at `/docs/<slug>`. It adds the pages to the sitemap, and it fails if a `/docs/` link points at a page that doesn't exist. Code blocks written as `<pre data-copy>` get a Copy button.

The docs are English only for now. Screenshots of the dashboard come from the real app, so retake them when its screens change.

## Local development

Requires Node 22 (see `.nvmrc`).

```bash
npm ci
npm run build     # clean → copy html/ → compile Tailwind → fingerprint assets
npm run dev       # build, then watch and recompile CSS on change
npm run preview   # build, then serve dist/ on Cloudflare's runtime at http://localhost:8788
```

`docker compose up` also serves a built `dist/` with nginx at http://localhost:8088.

> Changes to `html/*.html` only reach `dist/` through a build — `npm run dev` watches CSS, not markup.

### What the build does

1. **clean** — removes `dist/`.
2. **copy** — copies `html/` into `dist/` unchanged.
3. **build:css** — compiles `src/styles.css` into `dist/assets/app.css`, minified.
4. **fingerprint** — renames each asset to include a content hash (`app.248da1c0.css`) and rewrites
   every reference in the built HTML, then fails the build if an unhashed reference survives.

Step 4 exists because `_headers` caches `/assets/*` for a year while HTML is `must-revalidate`. With
stable filenames a returning visitor could hold last week's stylesheet alongside today's markup and
see the page render half-styled. Hashing the filename makes every build a new URL, so the long cache
is safe and changes land immediately.

## Deployment

Pushing to `main` builds the site and deploys three separate Cloudflare Pages projects:

| Project | Pages project | Config |
| --- | --- | --- |
| Main site | `pitchtribe-website` | `wrangler.toml` |
| Bingo holding page | `pitchtribe-bingo` | `wrangler.bingo.toml` |
| CPFA Bingo holding page | `pitchtribe-bingo-cpfa` | `wrangler.cpfa-bingo.toml` |

Each uses **Direct Upload** rather than a Git integration — CI owns the build. The main site's
deploy command is:

```
wrangler pages deploy dist --project-name=pitchtribe-website --branch=main
```

All three deploy jobs run in the **`cloudflare_api`** GitHub environment, because that is where
`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are scoped. A job can only read repository-level
secrets plus secrets scoped to its own environment, so moving those secrets to repository level
means changing `environment:` in `deploy.yml` to match. The job fails fast and names the missing
variable if either secret resolves empty.

The API token needs the **Cloudflare Pages: Edit** permission and nothing more.

A deploy can also be run manually with `workflow_dispatch`, or from a workstation with
`npx wrangler login && npm run deploy`.

## Device hardening

A club Pi sits on a shared network, often in a public room, and nobody administers it. The
hardening lives in the code that provisions the card — `deploy/*.service`, `deploy/ssh/`,
`deploy/install.sh` and `image/build.sh` — not in a separate configuration-management layer, so
flashing a card and running the installer give the same result. `app/test/hardening.test.js`
pins the decisions below, and runs in CI with the rest of the app tests.

**The dashboard** (`deploy/pitchtribe.service`) runs as the unprivileged `pitchtribe` user under a
systemd sandbox: `ProtectSystem=strict` with `/var/lib/pitchtribe` as the only writable path, so a
flaw in the dashboard cannot rewrite the code that serves it; a `@system-service` syscall filter;
`RestrictAddressFamilies`, `RestrictNamespaces`, `ProtectProc=invisible` and `UMask=0077`.

**The boot configuration** (`image/build.sh`) disables the serial console (`enable_uart=0`, which is
otherwise a root shell for anyone who can reach the board) and the Bluetooth radio, and boots
quietly so the screen shows nothing before the kiosk.

The quiet boot is `image/harden-cmdline.sh`, and the part that does the work is moving the kernel
console to `tty3`. On a stock card it is `tty1` — the HDMI output — and the first boot writes to it
for a while (the card resizes its own filesystem and reboots, then cloud-init runs) before the kiosk
takes the screen; `quiet` alone leaves a club TV showing boot text. `getty@tty1` is already off
(`deploy/install.sh`), so once the console moves, nothing writes to the screen the room can see. The
trade-off: if the kiosk never starts, the TV now stays black instead of showing the boot log — a
keyboard and **Alt+F3** still bring it up, and `journalctl -b` over SSH is the better route anyway.
Re-enabling the serial console for debugging means putting back both `enable_uart=1` in `config.txt`
and `console=serial0,115200` in `cmdline.txt`.

**SSH** (`deploy/ssh/10-pitchtribe-hardening.conf`) is off until someone switches it on in
**Settings → Remote access**. The drop-in refuses root logins and empty passwords, and limits
authentication attempts, sessions and the login grace time.

Four things are deliberately **not** done, each because it breaks the product:

| Not done | Why |
| --- | --- |
| Empty `CapabilityBoundingSet` on the dashboard | It serves ports 80 and 443 as a non-root user and needs `CAP_NET_BIND_SERVICE`. Emptying the set stops it starting at all. |
| `MemoryDenyWriteExecute` | V8 maps its JIT pages write-then-execute; Node exits on start. |
| OverlayFS read-only root | The club's whole configuration — database, media, backups — lives in `/var/lib/pitchtribe` on the root filesystem, so an overlay root discards it on every reboot. |
| A UFW firewall | The guest Wi-Fi portal runs its own nftables ruleset (`deploy/portal/portal-apply.sh`) and the two would fight over the same tables. A deny-incoming default also needs holes for mDNS, DHCP and DNS or it breaks `http://pitchtribe.local` and the portal. |

`PasswordAuthentication` stays enabled and SSH stays on port 22 for the same reason: Remote access
works by setting a password for the login, and the setup docs tell people to use the default port.

### First-boot Wi-Fi commissioning

A fresh card has no Wi-Fi credentials and no way for a club volunteer to supply them without a keyboard.
`deploy/setup/setup-network.py` solves this: on first boot it brings the Pi up as a temporary access point,
displays the AP name, password and a QR code directly on the connected TV, and waits for someone to
join that AP and open the setup page in a browser to enter the club's Wi-Fi password. Once the Pi
connects to the club network it tears down the AP and hands off to the main app.

The setup services are tested without hardware by `deploy/setup/test_setup_network.py` and
`deploy/setup/test_wifi_privileged.py` (run via `.github/workflows/setup-tests.yml`).

### Guest Wi-Fi on the card

The dashboard offers **Guest Wi-Fi** on every card, so the card has to be able to carry it out:
`image/build.sh` installs the portal by default (`PITCHTRIBE_PORTAL=0` leaves it out). Without it the
club switches guest Wi-Fi on, is told the network "updates in a few seconds", and no network ever
appears — which is exactly what happened to the first v0.4.0 card. The dashboard now also reports
whether the helper is present (`installed` in `GET /api/portal`) and says so on the page rather than
reporting success.

Installing it changes nothing until someone switches guest Wi-Fi on. `pitchtribe-portal-apply` is
the only thing that starts these, from the saved settings, so `deploy/install.sh` keeps all three out
of the boot sequence: `dnsmasq` is disabled (its stock configuration would answer DHCP and DNS on
every interface — a second, unasked-for DHCP server on the club's network), `hostapd` stays masked
as Debian ships it, and `pitchtribe-portal.service` is not enabled because it binds the guest bridge
address `10.42.0.1`, which only exists while guest Wi-Fi is on.

The one-line installer still leaves guest Wi-Fi out unless asked
(`curl -sSL https://pitchtribe.media/install.sh | sudo PITCHTRIBE_PORTAL=1 bash`), because a Pi
installed by hand is not necessarily the club's signage box.

### HTTPS on the dashboard

The dashboard serves HTTPS on 443 as well as HTTP on 80 (`app/lib/tls.js`, `HTTPS_PORT` in
`deploy/pitchtribe.service`; `PITCHTRIBE_HTTPS_PORT=0` serves plain HTTP only). The certificate is
**self-signed**, and that is not a shortcut — it is the only kind this device can have. No
certificate authority will issue for a `.local` name or a `192.168.x.x` address, so a club Pi cannot
have a certificate a browser trusts without a public DNS name and a service to issue against it.

What self-signed HTTPS does buy: the admin password and the session cookie stop crossing the club's
network in the clear, and `auth.sessionCookie` adds `Secure` to the cookie when the request arrives
over TLS. What it does not buy is authentication — so the dashboard shows the certificate's SHA-256
fingerprint under **Settings → Secure connection**, which makes the browser's warning something to
check rather than click past.

Design decisions worth keeping:

- **The key is generated on the Pi**, on first start, into `DATA_DIR`. The image build never starts
  the dashboard (`start_now` is a no-op under `PITCHTRIBE_IMAGE_BUILD`), so no key is baked into the
  card — a private key shared by every club would be worse than no HTTPS at all.
- **HTTP is not redirected by default.** Turning it on (Settings → Secure connection) redirects only
  dashboard *page loads*, and never `localhost` or `/player` — the kiosk and the club's other screens
  run browsers with no keyboard to dismiss a certificate warning with, and they carry nothing
  private. `?nossl` on the dashboard URL comes back over HTTP if a phone will not get past the
  warning.
- **The certificate names the Pi, not its address** (`<host>.local`, `<host>`, `localhost`): DHCP
  changes the address, and re-issuing on every change would churn the fingerprint that makes the
  warning checkable.
- **It is re-issued before it expires** (395 days, replaced within 30 of expiry, swapped in with
  `setSecureContext` so a Pi that is never rebooted does not start serving an expired certificate,
  which browsers treat far more harshly than an untrusted one) and when the Pi is renamed.
- **A certificate that cannot be made turns HTTPS off**, logs why, and leaves the dashboard on HTTP.
  HTTPS must never be a condition of a club getting its screens.
- **No HSTS header, and the redirect is a 302 rather than a 301.** Both would be remembered by every
  phone in the club, so a certificate the club turns out not to want could not be turned off from
  the dashboard it had locked them out of.

A certificate browsers actually trust would mean a public hostname under a PitchTribe-owned domain
resolving to the club's LAN address, with DNS-01 ACME issuing against it and the certificate
delivered to the card — the approach Plex takes with `*.plex.direct`. That is a cloud service with a
running cost, not a device change, and the TLS plumbing here is what it would plug into.

## Releases

A release is a tag on `main` plus the SD card images attached to it, which the website's download links fetch from the latest release. Each release ships two images:

| Asset | Target hardware | Contents |
| --- | --- | --- |
| `pitchtribe-rpi-arm64.img.xz` | Pi 4 and Pi 5 | Full system: dashboard, player, sports engine, installer |
| `pitchtribe-rpi-player-arm64.img.xz` | Raspberry Pi Zero 2 W | Player only: kiosk and sports engine, no dashboard |

Corresponding `.json` files (`pitchtribe-imager.json`, `pitchtribe-player-imager.json`) describe each image for Raspberry Pi Imager.

- **To release:** open **Actions → Release → Run workflow** and enter the version (e.g. `v0.2.0`, matching `app/package.json`). The workflow tags `main`, creates the release and builds both images. That build runs `.github/workflows/image.yml` as a reusable workflow, and takes about 15 minutes.
- **To redo a release that went wrong** (for example one whose tag points at the wrong commit): run it again with **replace** ticked. It deletes the old release and tag first.

**It publishes second.** The release is created as a *prerelease*, the images are attached over the following
quarter of an hour, and a last job flips it to the latest release only once all four assets
(`pitchtribe-rpi-arm64.img.xz`, `pitchtribe-imager.json`, `pitchtribe-rpi-player-arm64.img.xz`, `pitchtribe-player-imager.json`)
are downloadable from it. That ordering is the point: `/releases/latest`
is the download button on the site and the Imager repository in the docs, so it must not answer a version
before there is an image behind it — and a build that fails leaves a prerelease nobody is pointed at
instead of a public download that 404s. If a release is still marked *pre-release* after a run, read the
run's log: the image never finished, and the version is not shipped.

Publishing a release by hand on GitHub still works — the tag push starts the same image build — but use the
Release button for a finished `vX.Y.Z`: a full release created by hand becomes `/releases/latest`
immediately, with nothing to download until the build catches up.

### A card for one building

**There is one line, `main`, and one release button.** A card that shows one club's own wall instead
of a playlist is a *configured* base card, not a build of its own: the same released image, plus a
`clubhouse.json` in its data directory and a kiosk pointed at `/feeds/clubhouse`. See
[`signage-server/CLUBHOUSE.md`](signage-server/CLUBHOUSE.md).

This was briefly done the other way — a long-lived `caldecote` branch with its own numbering and its
own release button, tagged `caldecote-0.0.1` … `0.0.3`. **That line is retired** (archived at
`archive/caldecote-line`, and those three prereleases are marked *withdrawn — do not flash*). It is
worth knowing why, because the reasoning applies to the next building that asks:

- A branch per building needs a merge forward per base release, forever, and the base system had to
  grow a second release workflow, a second version file and four branch filters to carry it. All of
  that is overhead paid every week to hold content that changes once.
- Every fault it actually shipped was a **content-delivery** fault, not a code fault — the right page
  with the wrong club on it, three times over. Config in a data directory has none of those seams.
- A non-`v*` tag is still forced to a prerelease by `image.yml`, so no such tag could move the
  download link a stranger clicks. That guard stays, because it costs one line and it is the one that
  protects the public button.

What survived the retirement is all of it bar the branch: the wall, the six-metre measurement, the
Full-Time adapter, the soak instrument and `deploy/club-content.sh` are base code on `main`.

## Conventions worth knowing

These are the three things that have caused real defects here.

**Tailwind scans `html/` and nothing else.** `src/styles.css` imports Tailwind with `source(none)`
and an explicit `@source "../html"`. Without that, Tailwind's automatic content detection scans
every non-ignored file in the repo and harvests ordinary prose as class names — `README.md`,
`package.json` and a workflow step name were each contributing phantom utilities (`.visible`,
`.contents`, `.inline`, `.static`). Prose inside `html/` can still do this, so diff the generated
CSS after a copy change and confirm the class set only gained utilities the markup actually uses.

**The inline script is pinned by hash.** `html/_headers` sets a strict CSP, and the one inline
script in each page is allow-listed by its SHA-256. Change that script and the CSP must be
regenerated, or the `js` class is never added and every progressive enhancement silently stops:

```bash
printf "%s" "document.documentElement.classList.add('js')" | openssl dgst -sha256 -binary | base64
```

**Prices on the site carry a date.** The hardware costs in the FAQ and on `/buy` are a dated
snapshot, because Raspberry Pi board prices moved three times during 2026. Re-check them when
touching that copy, and keep the date stamp honest.

## Licence

[MIT](LICENSE) — © 2026 Daniel Newbury, trading as PitchTribe.

## About

PitchTribe is a UK sole trader, registered and covered by public liability insurance.

- **Address:** Bedfordshire, United Kingdom
- **Sales and installation enquiries:** sales@pitchtribe.media
- **Press:** press@pitchtribe.media

Ready-built units and on-site installation are quoted per job — see
[pitchtribe.media/buy](https://pitchtribe.media/buy). The software itself is MIT-licensed and free,
and building it yourself from the published parts list is a first-class option.

Raspberry Pi is a trademark of Raspberry Pi Ltd. PitchTribe is not affiliated with Raspberry Pi Ltd.

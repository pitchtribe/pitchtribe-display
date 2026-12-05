# PIT-363 validation — 5 December 2026

Result: **PASS.** `bingo.cpfa.pitchtribe.co.uk` is live, serving the reviewed PIT-361/362/368 revision, over valid HTTPS, with homepage/calendar navigation and mobile rendering verified in a real browser against the live custom domain.

## Deployed revision

- Content source: `deliverables/pit-361/cpfa-bingo-site/` at commit `7316b6e` (`fix(pit-368): publish confirmed CPFA Bingo venue address`) on `feat/pit-366-bingo-layout-fixes`. This is the latest reviewed revision: PIT-362 corrected the venue name to Upper Caldecote Pavilion, and PIT-368 added the full confirmed address (Harvey Close, Upper Caldecote, SG18 9BQ). Ticket price and booking remain explicitly marked to-be-confirmed; no `.ics` download exists (time zone unconfirmed); the 2027 monthly dates are labelled provisional.
- Deploy pipeline: [PR #80](https://github.com/pitchtribe/pitchtribe-display/pull/80), merged to `main` as `e6d131f`. Mirrors the reproducible deploy path PIT-365 added for `bingo.pitchtribe.co.uk`: a static `cpfa-bingo/` root at the repo root, `wrangler.cpfa-bingo.toml`, and `build-cpfa-bingo` / `deploy-cpfa-bingo` jobs in `.github/workflows/deploy.yml`, deployed via `cloudflare/wrangler-action` using the existing `cloudflare_api` environment secrets. GitHub Actions run [47521902118](https://github.com/pitchtribe/pitchtribe-display/actions/runs/47521902118) deployed it on merge.
- Pages project: `pitchtribe-bingo-cpfa` (new Cloudflare Pages project, account `ad7861717c55f5e2f439ca07d7402f35`), created via the Cloudflare API alongside this PR — separate from `pitchtribe-bingo`, `healing-pavilion` and `pitchtribe-website`, so none of those are affected.
- Custom domain `bingo.cpfa.pitchtribe.co.uk` attached to that Pages project, and a `CNAME → pitchtribe-bingo-cpfa.pages.dev` (proxied) DNS record added to the `pitchtribe.co.uk` zone. Dashboard/API-side configuration, not a repo diff — its effect is verified below. Note: `cpfa.pitchtribe.co.uk` itself is a pre-existing, unrelated CNAME to a Cloudflare Tunnel (a different client service); `bingo.cpfa.pitchtribe.co.uk` is a distinct, more specific DNS name and does not affect or depend on it.

## Byte-identity check (live vs. reviewed source)

| Path | Live SHA-256 (custom domain) | Local source (`deliverables/pit-361/cpfa-bingo-site/`) | Match |
|---|---|---|---|
| `/` → `index.html` | `4063ff49…e96dcb0b` | `4063ff49…e96dcb0b` | ✅ |
| `/calendar.html` → `/calendar` (308 clean-URL redirect) | `9d04cf91…8884a140` | `9d04cf91…8884a140` | ✅ |

A successful `wrangler pages deploy` exit code is not proof by itself — this confirms the bytes actually served by `bingo.cpfa.pitchtribe.co.uk` are identical to the reviewed PIT-361/362/368 package, not just that the GitHub Actions job reported success.

## HTTPS, routing, DNS

- Cloudflare DNS-over-HTTPS (`cloudflare-dns.com/dns-query`) confirms public resolution of `bingo.cpfa.pitchtribe.co.uk` to Cloudflare anycast addresses (`172.67.169.63`, `104.21.63.25`). This sandbox's own resolver had not yet picked up the new record at verification time, so checks below used `curl --resolve` / Chromium `--host-resolver-rules` pinned to the Cloudflare anycast IP — the same class of propagation lag PIT-359 documented for the sibling bingo domain.
- `curl -sSI --resolve bingo.cpfa.pitchtribe.co.uk:443:172.67.169.63 https://bingo.cpfa.pitchtribe.co.uk/` → `HTTP/2 200`, valid TLS, `server: cloudflare`.
- `/calendar.html` → `308` → `/calendar`, both ends return `200` with the correct content (Cloudflare Pages' standard clean-URL redirect, same as `bingo.pitchtribe.co.uk`).
- `/does-not-exist` → `404`.
- Security headers from `_headers` (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Permissions-Policy`, etc.) are present on the live responses — `_headers` is byte-identical to the PIT-358/359 original, reused unchanged.

## Browser verification against the live domain

`deliverables/pit-363/verify-live.mjs` was run with `CPFA_BINGO_PREVIEW_URL=https://bingo.cpfa.pitchtribe.co.uk` and `CPFA_BINGO_RESOLVE_IP=172.67.169.63` using a real Playwright Chromium instance, covering desktop (1440×1100) and mobile (390×844) for both `/` and `/calendar.html`.

| Page | Viewport | HTTP | h1 text | Overflow | Download links | Address shown | First night shown | Console errors | Failed requests | First keyboard focus |
|---|---:|---:|---|---:|---:|---:|---:|---:|---:|---|
| Home | 1440×1100 | 200 | "CPFA Bingo is coming!" | No | 0 | Yes | Yes | 0 | 0 | `#main-content` |
| Calendar | 1440×1100 | 200 | "Eyes down for what's next." | No | 0 | Yes | Yes | 0 | 0 | `#main-content` |
| Home | 390×844 | 200 | "CPFA Bingo is coming!" | No | 0 | Yes | Yes | 0 | 0 | `#main-content` |
| Calendar | 390×844 | 200 | "Eyes down for what's next." | No | 0 | Yes | Yes | 0 | 0 | `#main-content` |

Overall result: **PASS**, zero failures (`evidence/browser-results.json`). Full-page screenshots are `evidence/desktop-home-1440.png`, `evidence/desktop-calendar-1440.png`, `evidence/mobile-home-390.png`, `evidence/mobile-calendar-390.png` — visually inspected: single-column mobile layout, no clipped content, nav and CTA readable, confirmed venue name and full address visible, no fabricated ticket price or booking details.

"Address shown" / "First night shown" check that the rendered page body contains the exact confirmed strings "Upper Caldecote Pavilion, Harvey Close, Upper Caldecote, SG18 9BQ" and "Friday 11 December 2026" respectively — i.e. this is the corrected PIT-368 revision, not the earlier "to be confirmed" one.

Zero calendar-download links were found on either page, which is correct per the PIT-367 correction: no `.ics` is in scope for this release because the time zone is unconfirmed, so there is no download content-type to check. `calendar.html` states this explicitly to visitors.

**Environment note:** this sandbox has no root/apt access, so Playwright's downloaded headless-shell binary (`error while loading shared libraries: libglib-2.0.so.0`) could not launch directly. Reused the exact workaround already proven for PIT-359: `LD_LIBRARY_PATH` pointed at a pre-built sysroot under a sibling agent workspace this session has read access to, and `FONTCONFIG_FILE` pointed at the small font-cache config from that same run, so Chromium has real fonts and shared libraries without needing package installation.

## Rollback

No local Cloudflare credentials are used for the actual deploy — it only happens through the repo's `cloudflare_api` GitHub Actions environment, same as `pitchtribe-website` and `pitchtribe-bingo`. To roll back:

1. **Fastest:** in the Cloudflare dashboard → Pages → `pitchtribe-bingo-cpfa` → Deployments, select the last-known-good deployment and "Rollback to this deployment". This repoints the custom domain's active deployment without touching DNS.
2. **Via git:** revert commit `e6d131f` on `main` (or push a fixed commit touching `cpfa-bingo/`) — `.github/workflows/deploy.yml`'s `build-cpfa-bingo` / `deploy-cpfa-bingo` jobs build and deploy automatically on merge to `main`.
3. **To take the subdomain down entirely:** remove the `bingo.cpfa.pitchtribe.co.uk` custom domain from the `pitchtribe-bingo-cpfa` Pages project (Cloudflare dashboard → Pages → project → Custom domains), and/or delete the `CNAME bingo.cpfa.pitchtribe.co.uk` DNS record from the `pitchtribe.co.uk` zone. Neither action affects `cpfa.pitchtribe.co.uk` (a separate, pre-existing tunnel record for an unrelated service), `bingo.pitchtribe.co.uk`, `healing.pitchtribe.co.uk`, or the main PitchTribe site.

## Scope check

- No existing Cloudflare Pages project, DNS record, or deploy job was modified — `pitchtribe-website`, `pitchtribe-bingo` and `healing-pavilion` projects and their domains are unchanged; `cpfa.pitchtribe.co.uk`'s existing tunnel CNAME is unchanged.
- No event dates, venue, price or booking details were added or changed by this deploy task — the live content is exactly the already-reviewed PIT-361/362/368 package.
- A known, separately-flagged issue (local `feat/pit-366-bingo-layout-fixes` branch history vs. `origin/main`, the same class as PIT-365 finding F1) was not touched or worked around by this deploy: the deploy pipeline added here lives on `main` and pulls its static content from a plain `cpfa-bingo/` directory committed directly to `main`, independent of that divergent branch.

# PIT-361 validation — 5 December 2026 (updated PIT-370)

Result: **PASS for implementation handoff.** Deployment and live-domain checks (new Cloudflare Pages project, custom domain `bingo.cpfa.pitchtribe.co.uk`, DNS) are out of scope for this issue and belong to whoever owns deployment.

**PIT-370 update (2026-12-05):** cherry-picked `fix(pit-368)` onto this branch to add confirmed venue address (Upper Caldecote Pavilion, Harvey Close, Upper Caldecote, SG18 9BQ); fixed all internal `index.html`/`calendar.html` hrefs to `/` and `/calendar` to prevent Cloudflare Pages 308 redirects.

This uses curl-level static-delivery and content checks, matching the depth PIT-358 used for its own static-delivery section. No browser/Playwright pass was run for this deliverable — not required per the PIT-361 brief.

## Local static server

```sh
cd deliverables/pit-361/cpfa-bingo-site
python3 -m http.server 4174
```

## HTTP response checks

```sh
curl -s -D - -o /tmp/pit361-index.html    http://127.0.0.1:4174/              | head -n 20
curl -s -D - -o /tmp/pit361-calendar.html http://127.0.0.1:4174/calendar.html | head -n 20
curl -s -D - -o /tmp/pit361-site.css      http://127.0.0.1:4174/site.css      | head -n 20
curl -s -D - -o /tmp/pit361-headers       http://127.0.0.1:4174/_headers      | head -n 20
curl -s -D - -o /tmp/pit361-404.html      http://127.0.0.1:4174/does-not-exist | head -n 10
```

Results:

| Path | HTTP | Content-Type (local server) |
|---|---:|---|
| `/` | 200 | `text/html` |
| `/calendar.html` | 200 | `text/html` |
| `/site.css` | 200 | `text/css` |
| `/_headers` | 200 | `application/octet-stream` (Python's dev server doesn't have a MIME mapping for `_headers`; the file's own contents declare the correct `text/html`/`text/css` rules for the real static host, same as PIT-358) |
| `/does-not-exist` | 404 | served by Python's built-in 404 page locally; `404.html` is present in the package for the production static host to pick up, matching the PIT-358 pattern |

All five requests returned the expected status with no errors in the server log.

## Confirmed-fact verification (exact wording, verbatim)

```sh
grep -n "Friday 11 December 2026\|7:45pm\|Cash prizes\|last Friday of every month\|CPFA" /tmp/pit361-index.html
grep -n "Friday 11 December 2026\|7:45pm\|Cash prizes to be won\|last Friday of the month\|provisional\|CPFA" /tmp/pit361-calendar.html
```

Confirmed, found verbatim in both pages:

- `Friday 11 December 2026`
- `7:45pm`
- `Cash prizes to be won` / `cash-prize`
- `last Friday of every month` (index) / `last Friday of the month` (calendar)
- `CPFA` brand throughout nav, headings, footer
- `Upper Caldecote Pavilion, Harvey Close, Upper Caldecote, SG18 9BQ` (confirmed per PIT-368)

## "To be confirmed" guard (nothing invented)

```sh
grep -n -i "to be confirmed\|awaiting confirmation" /tmp/pit361-index.html /tmp/pit361-calendar.html
grep -n -iE "price:|book now|£[0-9]|tickets from" /tmp/pit361-index.html /tmp/pit361-calendar.html
```

- Ticket price and booking are explicitly labelled "to be confirmed" in the home status band, the calendar's confirmed-event card, and the footer on every page.
- Venue address is now confirmed (Upper Caldecote Pavilion, Harvey Close, Upper Caldecote, SG18 9BQ — per user-supplied PIT-368 data) and no longer marked to-be-confirmed.
- "Full venue address and postcode" has been removed from the calendar's waiting-to-confirm list.
- The invented-detail guard search for prices or booking phrases (`£`, "book now", "tickets from") found **no matches other than the literal "Ticket price:" label itself**, i.e. no fabricated price or booking detail is present anywhere.

## No calendar-download functionality

```sh
grep -n -i "\.ics\|download=" /tmp/pit361-index.html /tmp/pit361-calendar.html
```

No matches. No `.ics` links and no `download` attributes exist anywhere in the package, consistent with the time zone not being confirmed.

## Provisional 2027 dates match exactly

```sh
for d in 2027-01-29 2027-02-26 2027-03-26 2027-04-30 2027-05-28 2027-06-25 2027-07-30 2027-08-27 2027-09-24 2027-10-29 2027-11-26 2027-12-31; do date -d "$d" +"%Y-%m-%d is a %A"; done
grep -n "2027" cpfa-bingo-site/calendar.html
```

All twelve dates confirmed as Fridays by `date -d`, and all twelve appear verbatim on `calendar.html` under a heading and lead paragraph that call them "provisional" and distinguish them from the single confirmed 11 December 2026 date.

## Reused-pattern and cross-contamination guards

```sh
grep -rn "PitchTribe Bingo" deliverables/pit-361/cpfa-bingo-site/      # expect no matches — brand fully updated to "CPFA Bingo"
grep -rnE "Henlow|Cathy|Healing" deliverables/pit-361/cpfa-bingo-site/ # expect no matches — no stray facts from unrelated deliverables
diff deliverables/pit-361/cpfa-bingo-site/_headers deliverables/pit-358/bingo-site/_headers  # expect identical
diff deliverables/pit-361/cpfa-bingo-site/site.css  deliverables/pit-358/bingo-site/site.css  # expect identical
```

All four checks passed as expected: no leftover "PitchTribe Bingo" brand text, no stray facts from unrelated issues, and `_headers`/`site.css` are byte-identical to the PIT-358 originals (reused as-is, per the brief).

## Structure and accessibility (static inspection, not a full browser pass)

- Both pages keep the "Skip to main content" link, `aria-current="page"` on the active nav item, and one visible `h1`.
- Decorative Bingo art (`.bingo-card`, `.empty-art`) remains `aria-hidden="true"`.
- No JavaScript is required and no third-party resources are requested; `site.css` is the only external reference and is served from the same directory.

## Known limitation

This validation pass is curl/grep-based only, as permitted by the PIT-361 brief ("You do NOT need Playwright/browser screenshots for this task"). Visual rendering, contrast and viewport checks were not re-run because `site.css` is unmodified from PIT-358, which already passed that validation (see `deliverables/pit-358/VALIDATION.md`).

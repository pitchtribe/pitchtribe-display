# PIT-358 — Bingo holding page handoff

**Note (PIT-365, 5 December 2026):** this handoff package was moved from `bingo-site/` in this folder to the tracked path `bingo/` at the repo root, which is now the live deploy source on `main`. The contents below are unchanged and kept for historical record.

## Deliverable

`bingo-site/` is a self-contained static package for `bingo.pitchtribe.co.uk`:

- `index.html` — cheerful Bingo holding page
- `calendar.html` — usable and explicit no-dates-yet calendar state
- `site.css` — responsive styles; no external fonts, scripts or assets
- `_headers` — static-host security and MIME headers

The package follows the proven Healing delivery shape: plain static files, relative navigation, no application server, no tunnel, no build step and no third-party runtime dependencies. The distinct design is made entirely with HTML and CSS, so there is no unlicensed or unverified artwork.

## Verified content provenance

Checked on 5 December 2026:

1. PIT-357 contains only the request for a Bingo holding page and calendar at `bingo.pitchtribe.co.uk`.
2. PIT-358 contains the implementation constraints but no event facts.
3. PIT-359 and PIT-360 contain deployment/review instructions but no event facts.
4. A company issue-record search for “Bingo” returned only PIT-357 through PIT-360.
5. A repository search found no Bingo content or artwork.
6. The live Healing site and PIT-343/PIT-349 records established the static Cloudflare Pages pattern. Healing dates, venue, organiser, session format and contact facts were deliberately not reused.

No Bingo dates, start/finish times, venue, attendance/booking instructions, contact details, or supplied artwork were found. The public pages therefore make no claims about them. No ICS/calendar download is included.

## Missing information before calendar events can be published

- Confirmed date for each event
- Start and finish time, including the intended time zone
- Confirmed venue name and address
- Attendance or booking instructions
- Public contact details, if the organiser wants them shown
- Approved Bingo artwork, if supplied artwork should replace the CSS-only design

Once those details have a named source, add the explicit dates to `calendar.html`. Only then add calendar downloads, using the confirmed time zone and stable event identifiers. Do not infer a recurrence rule from a small date list.

## Release handoff

The Webmaster owns deployment under PIT-359. Publish the contents of `bingo-site/` as the complete static root for the Bingo Cloudflare Pages project; do not deploy this directory over Healing or the main PitchTribe website. Verify `/`, `/calendar.html`, `/site.css`, navigation in both directions, response MIME types, and the deployed byte hashes. Roll back to the prior Cloudflare Pages deployment if any production check fails.

## Local preview

From `bingo-site/`, run a static HTTP server, for example:

```sh
python3 -m http.server 4173
```

Then open `http://127.0.0.1:4173/` and `http://127.0.0.1:4173/calendar.html`.

# PIT-361 — CPFA Bingo holding page and calendar

## Deliverable

`cpfa-bingo-site/` is a self-contained static package for `bingo.cpfa.pitchtribe.co.uk`:

- `index.html` — CPFA Bingo holding page, leading with the confirmed first night
- `calendar.html` — the one confirmed event, plus the confirmed recurring pattern from 2027
- `site.css` — responsive styles, reused unchanged from PIT-358 (`bingo-site/site.css`); no external fonts, scripts or assets
- `_headers` — static-host security and MIME headers, reused unchanged from PIT-358
- `404.html` — not-found page, matching the PIT-358 pattern

This is the CPFA client variant of the PIT-358 "PitchTribe Bingo" holding page: same proven static-site pattern (plain HTML/CSS, relative navigation, no application server, no build step, no third-party runtime dependency), rebranded for a different client and — unlike PIT-358 — with some real confirmed facts to show.

## Verified facts used, and their source

Source for all facts below: **issue PIT-361**, supplied by the user on **2026-12-05**.

| Fact | Where it appears |
|---|---|
| First event: Friday 11 December 2026 | `index.html` hero copy and status band; `calendar.html` confirmed-event card |
| First game starts 7:45pm | `index.html` hero copy and status band; `calendar.html` confirmed-event card |
| Cash prizes to be won | `index.html` hero copy and status band; `calendar.html` confirmed-event card |
| Recurring pattern: last Friday of every month from 2027 | `index.html` promise grid ("Monthly nights"); `calendar.html` recurring-pattern section |
| Client/brand: "CPFA" → "CPFA Bingo", hosted on PitchTribe infrastructure | Page titles, nav brand, footer on every page |
| Venue name: Upper Caldecote Pavilion (user comment on PIT-361, 2026-12-05T07:57:40Z — supplied after the original brief, propagated here per the PIT-367 correction) | `index.html` hero/status band/footer; `calendar.html` confirmed-event card and footer; `404.html` footer |

The provisional 2027 dates listed on `calendar.html` (29 Jan, 26 Feb, 26 Mar, 30 Apr, 28 May, 25 Jun, 30 Jul, 27 Aug, 24 Sep, 29 Oct, 26 Nov, 31 Dec — all confirmed as Fridays with `date -d`) are **not** individually-confirmed facts from PIT-361; they are shown as a calculated consequence of the confirmed recurrence rule, and are explicitly labelled "provisional" and distinguished from the single confirmed 11 December 2026 date in both the heading copy and the list framing.

Two of those provisional dates land on public holidays — **Friday 26 March 2027 is Good Friday** and **Friday 31 December 2027 is New Year's Eve**. Both follow the stated rule correctly, so neither was skipped or moved; instead each is flagged inline on `calendar.html` as awaiting organiser confirmation that the night still goes ahead, per the PIT-367 finding that this is a client decision, not something an agent should decide unilaterally. An `ask_user_questions` interaction has been raised on PIT-361 to get that decision (and to ask whether a street address/postcode for the venue exists yet).

## What's still missing

These were not supplied and are marked "to be confirmed" everywhere they would otherwise appear, rather than invented:

- Full venue street address / postcode for Upper Caldecote Pavilion (the pavilion name itself is confirmed)
- Ticket price / cost
- Booking link or payment instructions
- Confirmed time zone for event times
- Whether the two holiday-clashing dates (26 Mar 2027, 31 Dec 2027) go ahead as scheduled

No calendar download (`.ics`) functionality has been built, for the same reason PIT-358's README gave: a confirmed time zone is needed before calendar downloads can be generated correctly. Times are shown as plain clock times (e.g. "7:45pm") without asserting a specific IANA time zone.

## Release handoff

This deliverable is implementation only — no live deployment or DNS work has been attempted, and none should be inferred from this package. Whoever owns deployment will need to:

1. Create a new Cloudflare Pages project for this client (do not deploy over PIT-358's Bingo project, Healing, or the main PitchTribe website).
2. Attach the custom domain `bingo.cpfa.pitchtribe.co.uk` to that new project.
3. Publish the contents of `cpfa-bingo-site/` as the complete static root.
4. Verify `/`, `/calendar.html`, `/site.css`, `/_headers`, navigation in both directions, and response MIME types on the live domain.
5. Roll back to the prior deployment if any production check fails.

Once venue, ticket price, booking details and a confirmed time zone are available (with a named source), update `calendar.html` accordingly and only then consider adding calendar downloads.

## Local preview

From `cpfa-bingo-site/`, run a static HTTP server, for example:

```sh
python3 -m http.server 4174
```

Then open `http://127.0.0.1:4174/` and `http://127.0.0.1:4174/calendar.html`.

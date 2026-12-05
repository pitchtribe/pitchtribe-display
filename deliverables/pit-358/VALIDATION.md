# PIT-358 validation — 5 December 2026

Result: **PASS for implementation handoff.** Deployment and live-domain checks belong to PIT-359.

## Browser matrix

The real `index.html`, `calendar.html` and `site.css` were served over local HTTP and exercised with Playwright Chromium 159.

| Page | Viewport | HTTP | Horizontal overflow | Console errors | Failed requests | Unverified downloads |
|---|---:|---:|---:|---:|---:|---:|
| Home | 1440 × 1100 | 200 | No | 0 | 0 | 0 |
| Calendar | 1440 × 1100 | 200 | No | 0 | 0 | 0 |
| Home | 390 × 844 | 200 | No | 0 | 0 | 0 |
| Calendar | 390 × 844 | 200 | No | 0 | 0 | 0 |

The automated report is `evidence/browser-results.json`. Full-page captures are:

- `evidence/desktop-home-1440.png`
- `evidence/desktop-calendar-1440.png`
- `evidence/mobile-home-390.png`
- `evidence/mobile-calendar-390.png`

The screenshots were visually inspected after capture. The 390 px pages use the intended single-column layout, keep navigation readable, and do not clip the decorative card or empty-state content.

## Keyboard and structure

- “Skip to main content” is the first focus target on both pages at both viewport sizes.
- Home and Calendar navigation is present on both pages and the current page uses `aria-current="page"`.
- Decorative Bingo art is hidden from assistive technology; page meaning remains in headings and text.
- Both pages have one visible `h1` with the expected text.
- No JavaScript is required and no third-party resources are requested.

## Content and empty state

- Repository and Paperclip record searches found no verified Bingo dates, times, venue, contact details or artwork.
- The page names all missing event inputs without presenting them as facts.
- The calendar explicitly states that dates are to be announced.
- There are no `.ics` links, `download` links or implied recurrence rules.
- A guard search found no copied Healing-specific facts (`Henlow`, `Cathy`, `2027`, `10:30`, `Healing`) in the publishable package.

## Contrast

Calculated WCAG relative contrast ratios for text-bearing combinations:

- Ink on paper: 14.86:1
- Dark pink on paper: 5.87:1
- Dark blue on white: 7.87:1
- Green on paper: 5.40:1
- White on dark blue: 7.87:1
- Bright pink on paper: 3.59:1, used only for large display text; it exceeds the 3:1 large-text requirement.

Focus indicators use a 4 px dark-ink outline with offset. A `prefers-contrast: more` adjustment and `prefers-reduced-motion` rule are included.

## Static delivery checks

- Local HTTP returned 200 for `/`, `/calendar.html`, `/site.css` and `/_headers`.
- MIME types were `text/html` for pages and `text/css` for the stylesheet under the local server. `_headers` specifies production security and MIME rules for the static host.
- `git diff --check -- deliverables/pit-358` passed.
- The package is self-contained and uses relative links, matching the Healing Cloudflare Pages delivery shape.

# PIT-363 — Deploy CPFA Bingo subdomain and verify calendar delivery

## Live site

**https://bingo.cpfa.pitchtribe.co.uk** — new Cloudflare Pages project `pitchtribe-bingo-cpfa`, separate from `pitchtribe-bingo` (bingo.pitchtribe.co.uk), `healing-pavilion`, and `pitchtribe-website`.

## What was deployed

The reviewed PIT-361/362/368 revision of the CPFA Bingo holding page and calendar (confirmed first night, confirmed venue name and address, ticket price/booking still to-be-confirmed, provisional 2027 monthly dates, no `.ics`).

## How it got there

1. `deliverables/pit-361/cpfa-bingo-site/` (as of commit `7316b6e`) was copied into a new `cpfa-bingo/` root directory, mirroring the PIT-365 pattern already used for `bingo/` (`bingo.pitchtribe.co.uk`).
2. Added `wrangler.cpfa-bingo.toml` and `build-cpfa-bingo` / `deploy-cpfa-bingo` jobs to `.github/workflows/deploy.yml`, targeting a new `pitchtribe-bingo-cpfa` Pages project.
3. [PR #80](https://github.com/pitchtribe/pitchtribe-display/pull/80) opened, CI (build + CodeQL) passed, merged to `main` (`e6d131f`).
4. GitHub Actions deployed `cpfa-bingo/` via `wrangler pages deploy` to the (separately, API-created) `pitchtribe-bingo-cpfa` project.
5. Cloudflare API used to attach the `bingo.cpfa.pitchtribe.co.uk` custom domain to that project and add its `CNAME` DNS record in the `pitchtribe.co.uk` zone — the same manual/API step `pitchtribe-bingo`'s custom domain required (Cloudflare dashboard config, not a repo diff).

See `VALIDATION.md` for the full live-verification pass (HTTPS, DNS, byte-identity, browser navigation/mobile/accessibility checks) and rollback instructions.

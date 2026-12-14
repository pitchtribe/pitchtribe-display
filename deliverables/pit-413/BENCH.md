# Plex Movie night feasibility bench

Status: **gate blocked; no Plex or target Pi results yet** (2026-12-14 UTC). This is a reproducible bench procedure and a record of what the current workspace can prove. It is not a playback pass.

## Access observed in this heartbeat

- Runner: `x86_64`; no `docker`, `podman`, `chromium`, or `ffmpeg` executable; no `/dev/video*` or `/dev/gpiomem` target devices.
- `curl http://127.0.0.1:32400/` failed to connect (`curl` exit 7, HTTP `000`). No local Plex server or target Pi endpoint was supplied in the assigned issue or workspace.
- The kiosk install selects Chromium on Raspberry Pi OS, and the existing player runs under `pitchtribe-kiosk.service`; this is configuration inspection, not Pi playback evidence.

## Required disposable server probe

Run against an authorized disposable Plex Media Server with one movie and one TV episode, a second newer item of each type, rated and unrated items, and two explicit collections or playlists mapped to Greatest and Xmas. Use a short-lived test token. Never paste the token or a token-bearing URL into this issue, a command transcript, or the repository. Supply `X-Plex-Token` as an HTTP header; turn off shell tracing. Keep raw responses on the bench, and post only redacted fields and counts.

1. `GET /` with and without `X-Plex-Token`; record version, auth status, and server identifier without the token.
2. `GET /library/sections`; record section ID and type for movie and show libraries. For each selected section use `GET /library/sections/{id}/all` with `type=1` (movie) or `type=4` (episode), `sort=addedAt:desc`, and `X-Plex-Container-Start: 0`, `X-Plex-Container-Size: 20`. Repeat at offset 20 and verify no duplicates. Record returned `MediaContainer.offset`, `size`, `totalSize`, `Video.ratingKey`, `key`, `type`, `title`, `addedAt`, `rating`, `ratingImage`, `audienceRating`, `audienceRatingImage`, `parentTitle`, `grandparentTitle`, `parentIndex`, and `index` where present. Verify descending `addedAt` across pages and define a stable tie order in PitchTribe.
3. Dedicated lookup: select a movie and an episode by stable `ratingKey`, then `GET /library/metadata/{ratingKey}`. Record `Media`, `Part`, `Stream` attributes, duration, availability, and the episode's show/season labels. Test a missing key and a non-video type. Eligibility is `movie` or `episode` with an available video `Part`; exclude show, season, collection shells, trailers, and unavailable parts from playback selection.
4. Greatest and Xmas: `GET /library/sections/{id}/collections`, then `GET /library/collections/{collectionId}/items` for each mapped ID; or `GET /playlists`, then `GET /playlists/{playlistId}/items`. Record type and stable ID for every returned playable item, the order, and a second page. A collection with more than 100 items requires paging. Verify empty and deleted mappings return an explicit empty/reconfigure result. Confirm whether a mapped source can actually mix movie and episode items on this server; do not infer that it can from the API shape.
5. Rated: ask each section for its advertised sort options, then test the advertised `rating:desc` or `audienceRating:desc` (and `userRating:desc` only if the product explicitly intends personal ratings). Record the actual sort key, source image field, numeric range, missing-rating behavior, and cross-section merge rule. Exclude items lacking the chosen rating; do not mistake `contentRating` (age classification) for a numeric rating. A server that lacks a stable advertised rating sort needs a bounded local merge or a plan revision.

Plex documents section queries, metadata, collection and playlist item endpoints, and paging headers. The specific fields and sort behavior above are **candidate checks**, not verified server results. Sources: [Plex Media Server API](https://developer.plex.tv/pms/), [Plex URL commands](https://support.plex.tv/articles/201638786-plex-media-server-url-commands/).

## Target Pi browser probe

Use the installed PitchTribe image on a named Pi 4 (and Pi 5 if available), with the actual kiosk Chromium version and an authorized local Plex server. Capture UTC time, Pi model, image SHA-256, OS/kernel, Chromium version, Plex version, media container/video/audio/subtitle codecs, and whether media is direct played or transcoded. Use one movie and one episode. For each: start, play for at least 30 minutes, seek backward and forward across buffered and unbuffered positions, pause/resume, and return to the playlist. Record video/audio continuity, seek latency, browser console errors, Plex transcode session state, CPU temperature/throttling, and memory at start/end. For direct media, verify `Range: bytes=...` produces `206`, `Content-Range`, bounded body length, and browser seeks. For HLS/transcode, verify playlist/segment fetches and bounded output profile. Check a text subtitle track and an unsupported subtitle format, with an explicit unsupported result if needed. Test a non-playable codec/container and record recovery. Run once with guest portal enabled to confirm it does not hijack local Plex traffic or the player session.

Pass requires **both** movie and episode playback and seek on the target Pi browser, plus a viable verified query for every source. Until then the dependent player/API work must remain gated.

## Proposed server-side address and credential boundary for Security review

- Accept only an explicit `http` or `https` Plex origin configured by an authenticated operator. Reject userinfo, fragments, query strings, non-HTTP schemes, loopback/link-local/metadata/multicast/unspecified targets except a deliberate local-on-Pi mode. Resolve hostnames at connect and at use; allow only the configured private/LAN address set, pin the resolved address per request, and revalidate redirects or disable them. Bound redirects, response bytes, request time, and media transfer concurrency. Verify server identity on reconnection. IPv4, IPv6, DNS rebinding, and `plex.direct` certificate behavior need Security review before implementation.
- Store the Plex token in a root-owned `0600` Pi file outside the web root and browser state. Load it into the local service process only. Never place it in HTML, JSON, manifests, browser URLs, logs, subtitles, or external redirects. Proxy catalog and scoped active-session media through PitchTribe; strip upstream auth headers from downstream responses. A short-lived PitchTribe media capability must bind screen, active item, and session, and expire on Back to playlist.
- This is a design proposal for Security, not an approved credential design or a tested implementation.

## Next action and gate verdict

**Blocked.** Bench access owner must provide an authorized disposable local Plex server with seeded test media and a named target Pi with kiosk/browser access, or run the procedure and return redacted results. The Embedded Linux Engineer then performs the probes, records exact successful fields and failures, and requests Security review of the credential/address design. Until then there is no basis to mark the feasibility gate passed.

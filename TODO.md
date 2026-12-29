# To do

## Outstanding work across the listening history transition

- [ ] Show a numeric Ready to Sync playlist badge and hide it at zero.
- [ ] Restore playlist scroll position, sorting, filters and track review context.
- [ ] Use cached Lidarr availability before album requests.
- [ ] Audit and eliminate redundant Lidarr API requests.
- [ ] Update affected cache entries after successful album requests.
- [ ] Improve return navigation after requesting an album without a full reload.
- [ ] Compare Recheck Missing Tracks frequency with lightweight Health Checks and event-driven updates.
- [ ] Display Lidarr presence, availability and monitoring status before submission.

- [ ] Review job event retention and disk use separately. Preserve job summaries and investigate high-volume jobs before any cleanup.
- [ ] Future ListenBrainz integration via Multi-Scrobbler for Apple Music, Plex and Plexamp. Plan authentication, initial and incremental sync, caching, first and last plays, counts, missing music, artist and recording identification, approved requests and feedback to the external ledger. Never write directly to Plex databases.

## After Build 127

- Future · Optional verified 24-bit to 16-bit FLAC conversion with dithering, artwork and metadata preservation, original-file protection and progress reporting.

## Build 125 completed

- [x] Mirror-first history routing, failed-track retries and provider statistics.

## Build 124 completed

- [x] MusicBrainz history retry scheduling, progress recovery and lookup counters.

## Build 123 completed

- [x] Historical recording identification and confirmation feedback. File transfer, reconciliation and backfill remain external.


## Build 122 completed

- [x] Listening History ledger snapshot import, cached matching, review and requests. PlayTally conversion stays with the external ledger.

## Build 120 completed

- [x] When an album lookup returns no results, retry without explicit guest credits (feat., ft., featuring) in the album title. Test Hirie — Sun and Shine (feat. Eric Rachmany) - Single → Sun and Shine. Preserve original metadata and version labels, and handle service errors separately.
- [x] Improve Recommended for you. Expand the listening pool from 6 to 30 artists, balancing recent listens with longer-term favorites. Show six different artists first whenever possible and cap the entire section at two albums per artist, including Show more. Backfill from additional artists after filtering and rotate recommendations daily. Preserve official-album-only, ownership, Various Artists and per-user Blocklist exclusions. Test the Green Day example and limited eligible results.
- [x] Add a Refresh Recommendations button directly to Discover with progress and completion feedback. Respect existing refresh permissions.
- [x] After Lidarr imports, recheck affected LOST tracks once Plex sees playable files. Include stale automatic mappings only visible in playlist health, even when the Plex scan fingerprint is unchanged. Batch retries, protect manual/legacy and queued choices, and mark each confidently recovered playlist Ready to Sync without writing to Plex. Test delayed Plex indexing and multiple playlists.
- [x] Investigate Replay 2015 track 16, Skillet – Comatose (3:50). Playlist shows LOST while Fix Match returns an automatic suggestion for the original album at 100%. Recheck stale mappings using current inventory, distinguish recoverable matches from unresolved losses, and verify recovery on sync. Protect manual choices and exclude the 4:54 iTunes Session version.
- [x] Share silence and version filtering across Lidarr inventory and local file duplicate checks. Recognize reprises and named remixes. Test Grease tracks 01/24 (reprise), 28 Bloodhound Gang [silence] paths, and Rick Astley’s Together Forever tracks 03/19 (Love’s Leap remix). Merge overlapping warnings for the same files. Preserve genuine duplicates, verified hashes and hard links.

- [x] Retry temporary MusicBrainz 503 responses with backoff, remove redundant artist prefixes and try song searches after empty album results. Distinguish lookup failures from empty searches.

## Build 118 completed

- [x] Add a filterable 24-bit FLAC finding under Issues → Quality. Use the file's decoded stream metadata (bits_per_sample), independent of filenames and Lidarr labels. Refresh older cached scans missing bit depth. Group affected tracks by album, show file paths, and clear resolved findings after rescanning. Leave 16-bit and unknown-depth files unflagged. Report only, without changing files or triggering downloads.

- [x] Keep New Releases and exclude Various Artists throughout Discover, including cached results and trending charts. Skip Various Artists when choosing artists for recommendations so it never appears in “Because you listen to…” explanations.
- [x] Apply each listener’s Blocklist across Discover, including blocked artists and albums. Filter before limiting results so eligible albums fill the available slots. Test cached results and separate accounts.
- [x] In Jobs & Cache, put runtime on a separate line in smaller, muted text below Last Completed. Check desktop and mobile spacing.
- [x] Try alternative artwork providers before showing the music note placeholder.
- [x] Exclude bootlegs, unofficial releases and interview albums from Discover by default.
- [x] In Recommended for You, show only confirmed official albums. Exclude singles, EPs, session releases and compilations even when official. Skip releases with unknown status or type. Apply this to every provider and cached results before filling the section.
- [x] Limit consecutive recommendations from the same artist to give other artists more visibility.
- [x] Align titles, descriptions, Request Album buttons and three-dot menus across Discover cards.
- [x] Show which provider suggested each album and why it was recommended.
- [x] Show release dates in New Releases and sort newest first.

## Build 119 completed

- [x] Suppress duplicate findings for silence placeholders such as “[silence]”, “(Silence)” and “Silent Track”. Match the whole normalized track title, ignoring case, brackets and punctuation. Fall back to the filename without the track number or extension when the title is missing. Keep checking songs such as “The Sound of Silence” and preserve duplicate findings between non-placeholder files in mixed groups.
- [x] Fix false “Possible alternate copies” findings when album and recording IDs group distinct recordings. Check version evidence in tags, album folders and filenames before grouping. Regression case: Taylor Swift’s “Bad Blood” on 1989 (2014) versus 1989 (Taylor’s Version) (2023). Clear stale findings on rescan. Preserve genuine same-recording candidates, hash verification and hard-link detection regardless of bitrate.
- [x] In Issues → Quality, apply the upgrade threshold to every audio format. Flag only files with a known measured bitrate below 256 kbps. Skip unknown bitrates and files at 256 kbps or higher. Clear obsolete findings on rescan and test the threshold across formats. Keep the separate 24-bit FLAC finding independent.
- [x] Add a personal listening trends and statistics dashboard.

## Deployment checks and other work

- [ ] Verify Build 120 on Replay 2015, Discover, album search and duplicate examples after fresh scans.

- [ ] Verify Build 119 listening trends after Refresh Discover and review the 1989 editions, silence and quality findings after Scan Files.

- [ ] Verify Build 118 Discover filters, mobile job spacing and 24-bit FLAC results after refreshing the deployed inventories.

- [ ] **Build 117 deployment checks.** Test Tracearr with a local key and map listeners. Run Refresh Discover, compare at least two accounts, verify album exclusions and check the optional ListenBrainz token. Confirm personal names survive a shared source edit.

- [ ] **Build 116 deployment checks.** Retry the three affected playlists together after the album change. Confirm replacement IDs and playback order in Plex.

- [ ] **Build 112 deployment checks.** Compare schedule loading and Library response times with and without background jobs. Check the observed Lidarr interval in Jobs & Cache after two successful checks. Verify shared names in the member preview.
- [ ] **Build 113 deployment checks.** Recheck Kid Favorites, inspect missing tracks and verify an inherited name changes on the same Plex playlist ID while a personal name stays intact.
- [x] **Build 115 Jobs and Performance.** Expose queue times, runtimes and background workload. Reduce repeated matching and hidden-tab polling.
- [ ] **Build 115 deployment checks.** Recheck Please Please Please before manual selection, confirm the Library shortcut and compare bulk job timings in Performance.
- [x] **Build 114 Library diagnostics and missing track rechecks.** Include scan freshness, association findings, recheck controls and match explanations.
- [ ] **Build 114 deployment checks.** Check Please Please Please across five playlists, measure bulk recheck duration, and confirm unchanged scans skip repeat matching.

- [x] **Automated beta publishing.** Workflow prepared to publish the two verified native runtime images to GHCR only after the existing validation and security gates pass. No local Docker required.
- [x] **First automated publication.** Build 110 passed both architecture scans, published to GHCR and was verified on the LXC.
- [ ] **Build 111 live verification.** Repeat the failing health check and recheck the missing album. Verify the original request survives and any re-add requires explicit review.

- [x] **Idle request polling and write amplification.** Build 110 distinguishes active work from old waiting records and coalesces unchanged routine checks. Regression tests pass; verify job frequency and database timings on the deployment.
- [x] **Last.fm availability.** Disable API access by default in Build 110, preserve historical data and existing settings, and skip refresh/enrichment work while disabled.
- [ ] **Build 110 deployment acceptance.** Check request job cadence, pending/failed request visibility, Plex finalization and Library/foreground latency during idle and active jobs. Compare phase-level CPU and SQLite timings before changing lock architecture. Scan the exact runtime image.
- [x] **Frontend formatting (WP1).** Preserve the pinned Prettier configuration, formatting-only source changes, adjusted UI regression checks, and CI format gate from the maintainer's commit.
- [ ] **Remaining maintenance work (deferred).** Behavior-preserving complex function splits, targeted Plex coverage, Docker Scout fork-PR handling, route authorization matrix coverage and debug lookup caching. Profile contention before modifying locking.


- [x] **M2 — Refactor the sync engine.** Split saved match state, source observations, matching and sync workflow into focused modules. Separate identity repair, dry-run reporting, verification and output phases; retain the Syncer API, destination locks and recovery. Implemented in build 103.

- [x] **Remaining audit code changes.** Job budgets, strict quality gates, runtime logging, provider/sync coverage, descriptive tests, asset cleanup, RapidFuzz and authenticated runtime pins are implemented in build 103. See AUDIT.md for validation and operational limits.

- [x] **M3/M4 — Network consistency and timeouts.** Route application HTTP calls through the shared transport, enforce finite connection/read bounds, and preserve authenticated redirect, artwork, and playlist-write protections. Implemented in build 98.

- [x] **Page performance and visible loading.** Reduce repeated Library rebuilding and history lookup work; show nonblocking loading, background refresh, preparation progress and retry feedback. Implemented in build 101.

- [x] **Activity-only refresh feedback and responsive reads.** Remove page-shifting banners, compact job polling/history, reuse saved matching links and avoid unrelated scoring on strong identity matches. Implemented in build 102.


- [x] **Sidebar failure wording.** Describe previous failures, interruptions and partial completion explicitly; link directly to the relevant job and acknowledge only loaded, expanded details. Implemented in build 104.
- [ ] **Deployment validation.** Confirm current foreground latency and live Plex playlist behavior on the deployment; scan the exact new runtime image after Docker authentication or source push.

- [x] **Album linking latency.** Use a separate account-scoped Library index for linking, history availability and existing-album artwork; avoid catalog-only releases, Issues and artist profile preparation. Shared Library rules preserve artwork and identity. Implemented in build 105; deployed timings remain to be checked.
- [x] **MusicBrainz fallback diagnostics.** Keep mirror and public exception boundaries separate, identify public failures correctly and retry transient public fallback failures once under the public limiter. Implemented in build 105.

- [x] **Background matching cost and contention diagnostics.** Reduce repeated text parsing, prefilter strong titles and bound candidate ranking without changing acceptance rules. Add Library phase/CPU and slow SQLite timings. Implemented in build 106; deployment logs still need to distinguish remaining full-view CPU from database waits.

- [ ] **Observed background contention.** Build 107 deployment shows a 45.07s full Library build (8.23s thread CPU), an 18.43s linking build (1.49s CPU), slow SQLite executions with little thread CPU, and job polling dropping from 1–3s to 0.09s after health completion. Isolate CPU scheduling/GIL pressure from actual database/file I/O waits before changing locking.

- [x] **Repeat-copy API keys and clear historical alerts.** Retain newly generated keys for the owning browser session and add bulk acknowledgement in Job history. Implemented in build 108.

- [x] **Reduce repeated background work.** Adaptive request polling, cache-first artwork, scoped miss caches, exact bounded fallback ranking, optional metadata handling and targeted state saves implemented in build 109. Verify idle/active timings on the deployment. Historical job failures remain in History.

# To do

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
- [ ] **Last.fm replacement (deferred).** Evaluate subscription-free metadata and recommendation providers separately; do not introduce a replacement or paid dependency in Build 110.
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

# Changelog

## 1.0.0.136 · Beta

- Browse ListenBrainz history by play, track, album or artist. Search, filter dates, review missing albums and open Plex or the album request dialog.
- Rebuild individual timestamps on the next token-backed export and keep saved totals available during import.
- Show recommendations, new releases and trending albums before history on Discover. Open all missing albums and prefill requests with the most-played missing song.
- Try up to six Radio artists for three usable results. Continue after isolated server errors and pause on rate limits, access failures or three consecutive service failures.

## 1.0.0.135 · Beta

- Use the required ListenBrainz Radio artist prompt syntax. Continue with other artists after a rejected prompt and isolate rate limits and service failures by account.
- Report failed Radio lookups separately in Refresh Discover and keep cached results available.

## 1.0.0.134 · Beta

- Combine automatic missing-track rechecks per account. Space routine runs three hours apart and group confirmed imports over five minutes. Manual rechecks bypass these waits.
- Flag AAC below 230.4 kbps and MP3 below 313.6 kbps. Run Scan Files to refresh existing findings.

## 1.0.0.133 · Beta

- Show the account's Ready to Sync count in desktop and mobile navigation, explain pending changes, and list recent recoveries.
- Sync All Ready applies queued matches and checks that the selected playlists are still ready before starting. Playlists awaiting source review stay out of the batch.
- Use saved recording and duration evidence for LOST replacements. Keep ambiguous, manual and legacy matches available for review.
- Show the ListenBrainz failure stage and actionable diagnostics without including provider responses or credentials.

## 1.0.0.132 · Beta

- Reuse unchanged artist tracks, files and rename previews on scheduled Lidarr scans. Run Now still requests a full scan.
- Recheck missing tracks on inventory changes, slow repeated unchanged request checks and prioritize interactive jobs over routine polling.
- Reuse recent Lidarr status and profile data, show pending approvals and active requests, and update Discover cards in place. Preserve scroll position on return from track review.
- Show storage by category, separate detailed job event retention from job history, and offer optional trimming during database optimization. Check available space before backups and compaction.

## 1.0.0.131 · Beta

- Hide ignored or linked cards immediately, restore them on save errors and keep the current Discover view.
- Compare listens across albums using cached tracks. Expand missing titles, filter by play count, review match totals and recheck history in Discover.
- Add mirror-only metadata and artwork identification plus a manual full reimport for backdated plays.

## 1.0.0.130 · Beta

- Show Link to Library directly on listening history cards for admins. Keep Request Album and Ignore album visible and omit artist exclusions on these cards.

## 1.0.0.129 · Beta

- Sync recent ListenBrainz plays while full exports are pending or temporarily unavailable. Retry deferred exports on the next sync and show partial coverage in Discover.

## 1.0.0.128 · Beta

- Replace Tracearr and Plex history reads with per-user ListenBrainz sync, optional full exports and listening trends.
- Show Albums listened to but not in your library on Discover, sorted by plays with manual requests and Blocklist controls.

## 1.0.0.127 · Beta

- Retire imported listening history, identification jobs, exports, listening trends and Last.fm. Preserve existing records and account decisions in storage.
- Keep Discover album linking on the shared library search and preserve manual album requests.

## 1.0.0.126 · Beta

- Test saved MusicBrainz mirrors independently of public search. Show individual timings and retain previous capabilities during temporary outages.

## 1.0.0.125 · Beta

- Default to mirror-only history searches when configured. Add independent fallback controls, public-only recheck and separate pacing and counts.
- Defer isolated failed recordings, preserve start times and display retry countdowns. Allow three minutes for the multi-step connection test.

## 1.0.0.124 · Beta

- Resume history searches after temporary MusicBrainz outages and application restarts.
- Report partial runs, online and cached searches, failures, skips and automatic confirmations.
- Add configurable history pacing and reconnect the Listening History page to active jobs.

## 1.0.0.123 · Beta

- Identify historical recordings from saved libraries, earlier decisions and optional MusicBrainz searches.
- Review suggestions and corrections individually or confirm selected high-confidence results together.
- Download confirmed recording identities or configure atomic owner-only file exports.

## 1.0.0.122 · Beta

- Replace Last.fm discovery with account-specific Listening History. Retire its credential and schedule while retaining cached records and shared Discover features.
- Preview manual or owner-mounted CSV snapshots, skip identical files and preserve decisions by track key.
- Match against saved inventories, filter pending plays and review album requests before submission.

## 1.0.0.121 · Beta

- Show Lidarr availability before album requests, with an explicit retry when status is unknown.
- Apply artist and album blocks across playlist matching, missing results and request checks.
- Skip silence placeholders for upgrades and allow 2% variation below 256 kbps.

- Import Apple Music text exports into new text playlists or supplement an existing personal Apple Music playlist after checking its visible tracks.
- Pause potentially truncated Apple Music reads and preserve retained Plex entries during partial creation and ordered gap repair.

## 1.0.0.120 · Beta — 2026-12-28

- Recheck LOST automatic mappings after Plex confirms imports and on inventory changes. Mark recovered playlists Ready to Sync.
- Share duplicate filters for reprises, named remixes and silence, and consolidate warnings for the same paths.
- Rotate recommendations from recent and frequent listeners’ favorites, cap albums per artist and add Refresh Recommendations.
- Retry temporary MusicBrainz errors and simplify empty album searches before trying the song.

## 1.0.0.119 · Beta — 2026-12-28

- Add My listening trends to Discover with 7-, 30- and 90-day personal summaries from mapped Tracearr or Plex history.
- Flag upgrade candidates only below 256 kbps across formats. Keep 24-bit FLAC findings separate.
- Distinguish version labels when suggesting alternate copies and exclude silence placeholders from duplicate checks.

## 1.0.0.118 · Beta — 2026-12-28

- Restrict recommendations to verified official albums, rotate artists and explain each suggestion. Exclude blocked items, Various Artists and known unofficial or interview releases across Discover.
- Sort New Releases by date, try alternate artwork and align Discover card actions.
- Report 24-bit FLAC files under Issues → Quality using stream metadata. Rescans clear resolved findings.
- Display scheduled job runtime below the last completion link.

## 1.0.0.117 · Beta — 2026-12-28

- Build personal album suggestions from mapped Tracearr sessions or Plex history. Add MusicBrainz albums, optional ListenBrainz Radio recommendations and regional Apple Music charts.
- Refresh Discover in the background, check saved library and request status, and let listeners dismiss albums or artists.
- Search, filter and sort shared playlist sources. Inspect the provider, URL and personal name before editing or unpublishing a source.

## 1.0.0.116 · Beta — 2026-12-27

- Check Plex additions before writing and recover obsolete automatic matches after album replacements. Reuse verified replacements across playlists in the same account and sync batch.
- Identify omitted tracks in Jobs, preserve protected choices and verify the ordered result before accepting a repair.

## 1.0.0.115 · Beta — 2026-12-27

- Resolve otherwise ambiguous Lidarr recordings with a unique exact playable Plex match. Show competing catalog entries and Plex links when a recheck remains ambiguous.
- Place the permission-aware diagnostics shortcut below the Music Library heading.
- Add queue and runtime details, scheduled job durations and an on-demand 24-hour performance report for administrators.
- Index recording groups and Plex IDs, remove resolved occurrences in one pass per playlist, and pause job and health polling in hidden tabs.

## 1.0.0.114 · Beta — 2026-12-27

- Add Library diagnostics to Issues with scan freshness, link coverage, broken associations and selectable finding totals.
- Recheck one missing song across playlists or all missing tracks in the selected accounts. Automatically recheck changed Plex inventories and explain unresolved matches without writing to Plex.
- Update settings directions to Jobs & Cache.

## 1.0.0.113 · Beta — 2026-12-27

- Edit a shared source’s name and URL together. Update subscribed Plex playlists in place on sync and retain personal names.
- Show Needs Review for uncertain removals and changed replacement lists. Let each member retry, keep the current playlist, accept changes or preserve missing tracks.

## 1.0.0.112 · Beta — 2026-12-27

- Load job and playlist schedules in batches, keep the previous schedule view available during refresh, and show administrators the interval between recent successful Lidarr checks.
- Let administrators rename a shared source or reset its name. Browsing, previews and future subscriptions use the shared name. Existing Plex copies are unchanged.
- Serve saved pages without decoding and rebuilding their JSON on each request. Flag tracks with incomplete Plex metadata in Issues.

## 1.0.0.111 · Beta — 2026-12-27

- Continue matching when a source or catalog artist is blank. Health checks now distinguish matching errors from Plex response errors.
- Show **Missing from Lidarr** when a failed download loses its album link. Retain the previous failure, requesters and original request date on re-add.
- Add **Recheck Lidarr** to the administrator request menu. Check the live album list, saved ID and queue before releasing a stale link.

## 1.0.0.110 · Beta — 2026-12-27

- Update Pillow to 13.0.0, certifi to 2026.11.20 and Soup Sieve to 4.1.6 to address Docker Scout findings before publication.
- Preserve the maintainer's frontend formatting change and enforce pinned Prettier checks in CI.
- Publish the exact verified AMD64 and ARM64 beta runtime images from GitHub Actions after all existing quality and security checks succeed. Stable images are unaffected.

- Reconcile old waiting requests without active queue entries every 15 minutes instead of every 30 seconds. Keep active downloads/imports, confirmed searches, finalization and newly observed events responsive.
- Coalesce unchanged routine request-check timestamps to at most one persisted update per 15 minutes; save real status changes and explicit refreshes immediately, retaining webhook conflict protection.
- Disable Last.fm API access by default, including on upgrades. Preserve saved credentials, preferences, history, recommendations, links and artist metadata. Skip Last.fm scheduled/startup refreshes and metadata enrichment while disabled, and continue to show saved Discovery data. An administrator may explicitly opt in again in Settings.


## 1.0.0.109 · Beta — 2026-10-18

- Poll unfinished requests every 30 seconds and reconcile idle request history every 15 minutes; react sooner to new request and webhook events.
- Serve authorized cached images before connecting to Plex, share same-image requests, and retain unrelated cached covers when one cover changes.
- Treat missing optional artist metadata as a cached absence, preserve saved metadata, and retry transient read-only metadata failures once.
- Preserve automatic matching decisions using conservative fallback score bounds and inventory-scoped negative caches sensitive to credits, duration, aliases and saved links.
- Encode writes and decode reads outside database connections where safe; compare only changed state keys while retaining transactional conflict checks, with separate database phase timings.
- Show current work and queued counts in navigation; retain historical failures and review controls in Job History.

## 1.0.0.108 · Beta — 2026-10-16

- Keep newly generated personal API keys available to view and copy again in Account through the owner’s browser session. Older hash-only keys require one manual regeneration.
- Preserve keys through Plex reauthentication and permission changes; remove stored values on revocation and redact personal key patterns in diagnostics.
- Add Clear job alerts in History to acknowledge previous failed, interrupted and partial results together without deleting history or changing running jobs.

## 1.0.0.107 · Beta — 2026-10-16

- Clear automatically followed terminal activity after 30 seconds; keep deliberately opened job-history details available.
- Show the finish date/time on completed activity headers and stop pinning collapsed historical panels.
- Acknowledge terminal jobs when dismissed, including collapsed details.

## 1.0.0.106 · Beta — 2026-10-16

- Reduce matching CPU during health checks and automatic retries with cached text preparation and a conservative native title prefilter; retain full fuzzy fallback and recording safeguards.
- Rank review candidates using optimistic score bounds, preserving exhaustive ordering, duplicate groups and tie handling while avoiding unnecessary full scoring.
- Log inventory, ranking, Library preparation phases, thread CPU and slow SQLite statements/commits without SQL values or additional database writes.

## 1.0.0.105 · Beta — 2026-10-16

- Use a separately cached Library linking index for album linking and listening-history availability, without preparing catalog-only releases, Issues or artist profiles.
- Reuse the same album identity, selected artwork, availability and track rules as Library; serve existing-album covers without forcing a full Library rebuild.
- Keep linking caches scoped to account, permissions and credentials; invalidate for relevant album, artwork, track and inventory changes.
- Attribute MusicBrainz public fallback failures correctly and retry transient public failures once within the public request limiter.

## 1.0.0.104 · Beta — 2026-10-16

- Describe unreviewed historical job failures, interruptions and partial completions explicitly in navigation.
- Open the relevant job directly and mark only successfully loaded, expanded job details reviewed; keep review state account-scoped.
- Keep active jobs first, queued-only badge counts, and background preparation failures in Activity.

## 1.0.0.103 · Beta — 2026-10-16

- Add job runtime budgets and visible stopping status while preserving safe Plex writes and recovery.
- Separate source observations, match state, matching and sync workflow phases; retain the public Syncer interface.
- Require clean lint and formatting across all Python sources, scripts and tests.
- Route runtime messages through redacted logging with shared job and diagnostic severity.
- Replace unmaintained matching dependencies with RapidFuzz while preserving integer score behavior.
- Authenticate every pinned Python runtime artifact with SHA-256 hashes and replace a withdrawn Soup Sieve pin.
- Expand provider and sync tests, enforce coverage minimums in CI, and name tests by behavior.
- Consolidate the stylesheet cascade, remove duplicate icons, and document the compose template’s LAN port exposure.

## 1.0.0.102 · Beta — 2026-10-16

- Move page-read and refresh feedback into an expandable Background updates section in Activity; remove page-shifting banners and routine settings indicators.
- Poll compact job results and history without decoding full health/source previews; retain full job details and immediate per-playlist completion signals.
- Keep authentication database reads off the event loop, skip disabled debug polling logs, and read cancellation flags without loading full results.
- Reuse account-scoped saved matching links, invalidating them when inventory, path mappings or manual links change.
- Find the same strong song identities before fully scoring unrelated titles; preserve fuzzy fallback, recording/version guards and duration checks.
- Make automatic suggestions usable while alternate candidates continue loading.

## 1.0.0.101 · Beta — 2026-10-16

- Keep the full Library model cached across unrelated playlist and account updates, while preserving account, permission, credential, artwork and inventory invalidation.
- Load block rules once and index album track associations during Discover/listening-history preparation; avoid building an empty discovery feed.
- Keep inventory loading locks scoped to each account and prevent invalidated cache work from being republished.
- Show page loading and background refresh progress with elapsed time and queued preparation status; retain usable saved data and offer retry when refresh fails.
- Verify loading and refresh behavior at phone, desktop and ultrawide sizes under the production security policy.

## 1.0.0.100 · Beta — 2026-10-15

- Tolerate regular, unlinked SQLite WAL/SHM files after bounded rechecks; retain strict main database, symlink, hard-link and nonregular-file checks.

## 1.0.0.99 · Beta — 2026-10-15

- Recheck transient unlinked SQLite WAL/SHM files before rejecting a database connection, while retaining symlink and hard-link protections.
- Include the rejected database file and its attributes in safety-check errors.

## 1.0.0.98 · Beta — 2026-10-13

- Route service calls through one network layer with separate connection and read timeout limits, including MusicBrainz sessions and protected artwork downloads.
- Keep stream handling with its caller, redact request credentials from error logs, and prevent automatic redirects on authenticated calls.
- Report stalled response reads as timeouts and retain single-attempt playlist writes.

## 1.0.0.97 · Beta — 2026-10-13

- Keep Missing track details and actions correctly aligned when administrator selection controls are absent.
- Stack actions below track details on mobile and align the user selector with the toolbar.

## 1.0.0.96 · Beta — 2026-10-13

- Added read-only permission to view all users’ requests.
- Administrators can filter Missing tracks by user and manually match for their accounts.
- Removed the redundant More section from Account.

## 1.0.0.95 · Beta — 2026-10-13

- Preserve X in artist names when parsing Apple Music credits; recognize saved credits affected by the earlier parser.
- Include structured artist credits when evaluating automatic suggestions and identify the exact track and playlist when queued automatic validation fails.

## 1.0.0.94 · Beta — 2026-10-13

- Block inline stylesheet injection and external HTTP images while preserving dynamic themes, artwork, menus and modals. Add a headless browser CSP check to CI.
- Avoid repeated credential-file scans and unnecessary permission changes on database connections; retain link checks and expand the bounded repository cache.
- Expand sync outcome tests for duplicate warnings, missing tracks, write/readback failures and dry runs.
- Remove unused imports and extend formatting checks to storage, browser security and sync support modules.

## 1.0.0.93 · Beta — 2026-10-13

- Validate and pin notification destinations, disable webhook redirects, and keep delivery errors credential-safe. Local notification servers require explicit access.
- Avoid the API-key write lock when its usage timestamp is current; recheck account status and key validity before updating a due timestamp.
- Apply a default HTTP timeout and centralize configured-secret redaction.
- Allow update checks to be disabled in About and keep scheduled checks inactive while disabled.
- Add incremental lint and formatting checks to CI, source-fetching and sync safety tests, and frontend-independent routing tests.
- Correct Apple Music's fallback parser for unfamiliar page layouts.

## 1.0.0.92 · Beta — 2026-10-12

Initial beta release of Harmonia, with Plex playlist syncing, manual match review, library browsing, music discovery, album requests, and multiple-user support.

# Audit status — build 1.0.0.136

## Build 136

Checked imported timeline replacement, duplicate listens, date boundaries, account isolation, album drill-down and Radio fallback with local fixtures. Real ListenBrainz export completeness, live Radio results and disk usage depend on each account.

## Build 135

Verified Radio prompts, HTTP 400 handling, account isolation after HTTP 429, and sanitized diagnostics with simulated responses. Live token validation remains untested.

## Build 134

Checked bitrate boundaries, AAC and ALAC distinction, retained findings, automatic recheck grouping, manual job separation and follow-up timing with local fixtures. Live job frequency remains unverified.

## Build 133

Checked playlist badge counts, selected sync scope, changed readiness before execution, source review exclusions, alternate editions, recording conflicts, ambiguous ties and manual LOST protection. Simulated ListenBrainz failures without exposing response bodies or credentials. Live playlists and provider accounts were not modified.

## Build 132

Checked job detail expiry, active job protection, low-space rejection, backup and restore, artist detail reuse, cache replacement, inventory triggers, poll backoff and request guards. Live scan savings and backup capacity depend on library changes, compression and filesystem quotas.

## Build 131

Simulated pending saves, stale results and rollback. Checked cross-album identity, conflicting recording IDs and pending reimports. Live exports and mirror metadata depend on deployment configuration.

## Build 130

Listening history card controls retain existing permissions and reuse the library linking dialog. Other Discover menus retain artist exclusions.

## Build 129

Tested simulated export failures and recovery paths. Public recent listens checked live. Authenticated exports require deployment verification.

## Build 128

ListenBrainz uses per-account mappings, write-only token fields and aggregate caches. Imports do not submit listens or request albums. Live export and deployment checks remain pending.

## Build 127

Retire history and Last.fm jobs on startup for the owner and members. Historical state remains dormant. Legacy album choices and exclusions continue to apply. No playback database changes.

## Build 126

Mirror tests disable redirects and run all seven checks directly on the saved server.

## Build 125

History defaults to the configured mirror without forwarding empty searches or errors. Public rechecks require a user action. Cache entries distinguish mirror settings and explicit public searches. Retry positions refer to the checksum-verified snapshot. Tests use simulated providers.

## Build 124

History retries reuse the same account job and verify the original snapshot checksum. The cursor and counters are saved with evidence. Delayed work releases the worker and respects cancellation. The existing public MusicBrainz rate limiter stays active. Retry and restart tests use simulated service responses.

## Build 123

Browser session routes isolate evidence and exports by account. Confirmation accepts server-generated candidate IDs. Only the server operator sets the export directory. Writes use atomic replacement and reject the configured input path. External playback eligibility and conflict handling remain independent.

The code changes for the tracked findings are implemented. A new vulnerability scan of this exact build remains pending in the GitHub Actions release workflow. This is not a clean-scan result.

## Build 122

History requires a browser session. Imports are account-scoped, bounded and validated before replacement. Only the owner can use the operator-configured file. No upload chooses a server path. Automatic imports default off. Plex and Lidarr matching uses inventory snapshots without acquisition or playback writes.

## Build 120

- Recovery uses the listener's playable inventory, saved source and existing automatic-match protections. Pending decisions and legacy or manual choices remain protected. Recovery itself makes no Plex writes.
- Preserve verified duplicate evidence. Reuse the administrator schedule action for Discover. Bound interactive retries by the configured count.

## Build 119

- Reuse mapped history for per-account summaries with the existing mapping revision check. No new provider requests or raw session storage.
- Regression coverage includes account isolation, rolling period boundaries, mixed duplicate groups, filename fallback and bitrate thresholds. File checks remain read-only.

## Build 118

- Check per-account Discover exclusions and official release evidence on saved results. Optional Apple artwork enrichment uses bounded, cached artist lookups.
- Read FLAC bit depth during local file scans. Findings are advisory and do not initiate file changes or requests.

## Build 117

- Restrict Tracearr setup and testing to administrator browser sessions. Mask both provider credentials on reads, bind saved keys to their URL, suppress external error bodies and disable redirects on adapter calls.
- Map listeners by server and user IDs. Separate personal feed projections and change the cache key when mapping settings change. Keep raw plays in memory during refresh.
- Test member access denial, provider outages, fallback selection, pending requests, owned albums and the shared source filters. Live authenticated provider checks remain deployment work.

## Build 116

- Scope recovery to the repository and Plex identity. Disable redirects on metadata checks and reject incomplete inventory reads or conflicting publications.
- Require recording and duration evidence. Stop on ambiguity, protected choices or merging distinct IDs. Preserve the ordered recovery snapshot until verification or successful restoration.

## Build 115

The catalog tie fallback uses the account’s playable Plex inventory. It requires a unique exact identity with duration and recording safeguards and leaves ambiguous Lidarr IDs unresolved. Regression cases cover a solo recording alongside a duet, two playable copies, alternate releases, unknown durations, and five playlist occurrences. The admin-only job performance endpoint aggregates status and timing columns without returning payloads, results or account identities.

A local synthetic comparison grouped 100 selected recordings among 28,266 catalog rows in 3.45 seconds with repeated identity comparisons and 0.034 seconds with a single index build and lookups. Both produced the same groups. This measures grouping alone and excludes matching scores, network, storage and live LXC contention.

## Build 114

Rechecks use the target account’s saved Plex inventory and existing confidence rules. Only an administrator browser session can select another account. The worker checks playlist permissions and rereads protected decisions before saving. Tests cover five playlist occurrences, user isolation, inventory changes during matching, ambiguous versions, queued decisions and manual or lost selections. Rechecks leave Plex playlists and Lidarr requests untouched.

Library diagnostics use the existing Issues permission and projection. Broken association findings require fresh inventory evidence. Review the results before changing links.

## Build 113

Shared source edits require administrator access. Replacement URLs go through provider validation and duplicate checks. Review decisions belong to the member account and are bound to the source URL, Plex playlist and compared track lists. Sync rechecks the decision before writing. A known short response cannot be approved.

## Build 112

Local synthetic benchmarks on the development Mac measured a median of 86.4 ms before and 3.3 ms after batching schedule history for ten schedules and 5,000 completed jobs with 2 KB results. Reading a 1.1 MB saved JSON response during unrelated SQLite writes took 6.6 ms before and 2.0 ms after removing redundant serialization. These measurements exclude network time, full inventory preparation and live LXC contention.

Shared name changes require administrator access and update only the shared source record. Tests cover cached previews, member denial, future subscription names and preservation of an existing copy. Saved responses retain the existing account and permission checks. The polling interval display reads two successful job timestamps without contacting Lidarr.

## Build 111

Empty artist variant lists now score zero without changing matching thresholds. Album reconciliation keeps historical failure evidence separate from active links. The admin recheck verifies live Lidarr data and rejects concurrent request changes. Regression tests cover blank credits, queue protection, service errors, webhook races, request history and admin menu access.

## Completed implementation

| Finding | Resolution and evidence |
| --- | --- |
| B1 | MusicBrainz connection errors use the imported HTTPException; connection tests exercise safe service errors. |
| B2 | Dependencies are untracked and ignored; clean frontend installation/build is tested in CI. |
| B3 | Repository writes preserve unrelated keys; API-key activity updates use targeted SQL without restoring stale account state. |
| B4 | Plex writes retain a durable ordered snapshot, destination lock, verification and restoration path. Duplicate-only omissions are warnings. |
| S1 | API keys have explicit scopes and fail closed on unscoped administrative access. Keys do not expire. |
| S2 | Route access defaults to administrator-only; capability and account-isolation tests exercise member access. |
| S3 | Sign-in has per-source limits without the globally exhaustible starts bucket. |
| S4 | Session/account reads use targeted lookups and API-key hash indexing. |
| S5 | CSP rejects inline stylesheet attributes and external HTTP images; real React components pass production-policy browser checks. |
| S6 | Plex sharing XML uses defusedxml. |
| N1 | API-key activity updates avoid a write transaction when an update is not due. |
| N2 | Notification destinations are validated and DNS-pinned, redirects are refused, and service errors are redacted. Private destinations require explicit opt-in. |
| N3 | Per-lane runtime budgets, visible stopping state, checkpoint deadlines, remaining HTTP budgets and unexpected worker-exit detection are implemented. See execution boundary below. |
| N4 | Configured secrets use shared redaction, including runtime events and upstream diagnostics. |
| N5 | Compose explicitly documents all-interface LAN publishing and the loopback alternative for a local reverse proxy. The default intentionally continues to support LAN access. |
| N6 | Update/notification traffic uses bounded transports; update checks can be disabled. |
| M1 | All Python runtime sources, scripts and tests pass strict Ruff lint and formatting. The lint backlog/baseline exemption is removed. |
| M2 | Syncer remains the public facade. Saved decisions, source observations, matching and workflow phases now have separate modules; destination verification, dry-run reporting, verification/persistence and summaries have explicit boundaries. sync_playlist complexity falls from 63 to 17. |
| M3 | HTTP calls use the named shared network module rather than a misleading requests alias. Specialized pinned transports retain their security boundaries. |
| M4 | Shared HTTP calls have finite connection/read bounds, safe retry rules and credential-aware redirect restrictions. |
| M5 | Routine connections avoid the full secure-files traversal; repository instances use the bounded 128-entry cache. |
| M6 | Revision-trigger behavior has regression coverage. |
| M7 | Runtime services emit levelled, redacted events instead of shadowing print. Job capture is retained, events are not duplicated, and console verbosity is preserved. Launcher version/help and early setup/dependency diagnostics retain intentional terminal output. |
| T1 | Provider parsing, artwork fallbacks, failures and sync safety have expanded coverage. CI enforces overall/provider/sync coverage minimums and reports the measurements. |
| T2 | The backend suite passes without requiring a built frontend artifact. |
| T3 | Tests are named by behavior rather than build/release numbers; shared test imports are updated. |
| H1 | Root documentation describes current installation and operation. |
| H2 | Seven byte-identical PNG copies are removed. One app.css preserves the full stylesheet cascade; build/release-named stylesheets are removed. |
| H3 | The dependency lock documents the current runtime target without a stale build reference. |
| H4 | RapidFuzz replaces fuzzywuzzy and its Levenshtein accelerators. A 900-pair golden corpus preserves integer, punctuation, Unicode, credit and token score behavior. |
| H5 | Every runtime pin has permitted SHA-256 artifact hashes; pip enforces them. Python 3.12 AMD64 and ARM64 Alpine wheels were downloaded and authenticated. The withdrawn Soup Sieve 3.0.1 pin is replaced by 3.0.3. |
| H6 | Strict lint, formatting and coverage checks are required in CI. Both architecture Scout steps passed on the published revision; a fresh scan is required after pushing this build. |

## Validation

The Build 110 beta publishing workflow adds an isolated package-write job requiring success of all existing checks. It imports checksummed archives of the two actual scanned runtime images, validates labels and platform identities, and promotes only the upstream beta revision. The workflow, archive checks, stale-run guards and digest promotion have local regression coverage. All 1,023 backend tests pass at 75.5% overall coverage after the publishing change; existing module coverage floors and strict lint pass. The combined branch also preserves the maintainer's frontend formatting commit; pinned frontend formatting, the production build and all 30 frontend scripts pass again. After dependency updates and GHCR access configuration, Actions run 52130766073 published both platforms successfully.

Initial Build 110 bundle before publication: based on the verified v1.0.0.109 Git tag. Python 3.12 local verification: 1,016 backend tests pass at 75.5% overall coverage; all per-module coverage minimums pass. Strict lint/formatting, 30 frontend regression checks and the production frontend build pass. Regression coverage includes idle vs active request scheduling, timestamp write coalescing, webhook conflict protection, opt-in Last.fm API access, scheduled and manual refresh gating, and saved-data retention. No security boundary files or runtime dependencies changed. The previously deployed Build 109 showed frequent idle request polling despite no queue entries; these source-level corrections still require live deployment measurement. No new Docker image, Scout scan, production CSP browser run, or live Plex/Lidarr acceptance test was performed for Build 110.


Build 109: the Python 3.12 container coverage run passes 1,006 tests at 75.2% overall coverage. Strict lint/formatting, 29 frontend checks and the production frontend build pass. The final shared-settings cache fix also passes its targeted regression tests.

Build 108: 992 backend tests pass locally and in the Python 3.12 runtime container, with 74.7% overall coverage; strict lint/formatting, 29 frontend checks and the production frontend build pass. Account retrieval, cross-account isolation, browser-session requirements, legacy hash-only keys, regeneration, revocation and bulk alert acknowledgement have regression coverage.

Build 103 validation baseline:

- Strict lint and formatting pass for the entire Python tree.
- Final backend suite: 968 tests pass; coverage is 74.3% overall, Spotify 96.6%, Apple Music 92.5%, matching 79.1% and sync workflow 67.0%. All 968 tests also pass in the hardened Python 3.12 container.
- Frontend regression scripts and the production build pass.
- Production CSP and Activity-only read feedback pass headless browser checks at phone, desktop and ultrawide sizes.
- Container startup repairs nested configuration ownership, drops privileges, rejects unsafe links, preserves music files and reaches healthy state.
- The runtime verifies zlib 1.3.2-r1, native artwork codecs, RapidFuzz, SQLite, timezone data and TLS trust.
- Existing GitHub Scout success: [AMD64 and ARM64 workflow](https://github.com/rstuke82/harmonia/actions/runs/38305258820), published revision e6f80ee. This does not certify the new image.

## Execution boundary and deployment checks

Job cancellation is cooperative. A destructive Plex replacement retains its lock and recovery snapshot until the current safe unit finishes or recovery is attempted. The scheduler never frees a live worker merely because its deadline elapsed. A blocked native call cannot be forcibly killed safely inside a Python thread. Restarting the container marks unfinished work interrupted, and the next replacement checks durable recovery first. A hard process kill is not a safe substitute for playlist recovery.

The compose template publishes the application for LAN access. Apply the documented loopback binding when using a reverse proxy on the same host; use the deployment guide for internet exposure.

After pushing the source, the new GitHub quality/browser and both architecture runtime scans must pass. Local Scout can be retried after Docker authentication. Live Plex behavior and production latency still require validation on the deployment; local mocks and container tests do not establish those results.

## Deployment observations through build 107

A live health check completed successfully, but foreground latency remains load-sensitive. The supplied deployment log shows a full Library preparation taking 45.07s (8.23s thread CPU), a linking preparation taking 18.43s (1.49s CPU), and job polling dropping from seconds to 0.09s after health completion. Slow SQLite statement wall times alone do not distinguish database waiting from CPU scheduling/GIL contention. Profiling the unsuccessful matching fallback and remaining Library contention is still pending.

Build 108 retains newly generated personal API-key values in private account records for later retrieval by the owning browser session. Hash-based authentication, scopes and revocation remain in place; public account responses omit the value and API-key authentication cannot access key-management routes. Previous hash-only keys require manual regeneration to become retrievable.

## Build 109 performance changes

Background request status uses a 30-second interval for unfinished work and 15-minute idle reconciliation, with new-event checks. Authorized Plex cache hits avoid client construction and network I/O; per-image requests share work and cover selection invalidates only the selected target. Optional artist misses are cached without error-level failures, transient reads retry once, and saved metadata is preserved. Automatic fallback retains exhaustive winner semantics with conservative bounds; negative decisions are scoped to the saved inventory, account, credits, durations, aliases, source links and shared mapping/link revisions. State saves pre-encode only intended edits and read only touched keys; connection setup/scope and JSON-decode timings remain separate. Deployment timings and latest-image vulnerability scans still require live verification.

# Harmonia

A self-hosted music companion for Plex, with Spotify and Apple Music playlist syncing, music discovery, and optional Lidarr album requests.

Bring your playlists into your own music library. Harmonia matches source tracks to music available in Plex, helps you review missing or ambiguous matches, and keeps your Plex playlists up to date.

[Releases](https://github.com/rstuke82/harmonia/releases) · [Report an issue](https://github.com/rstuke82/harmonia/issues)

## Features

- **Playlist syncing:** Import public Spotify and Apple Music playlists, or create playlists from text. Sync manually or on a schedule.
- **Match review:** Compare Plex candidates, including track durations, and save manual selections. Review missing tracks, manage artist aliases, and ignore tracks or block artists.
- **Discovery:** Find unowned albums using Tracearr or Plex history, MusicBrainz, optional ListenBrainz Radio and regional Apple Music charts. Browse recent additions and requests.
- **Album requests:** Find releases using MusicBrainz and request albums through an optional Lidarr integration. To verify a single request, open **Requests → ⋯ → Recheck Lidarr** as an administrator. If the album is missing, choose **Re-add to Lidarr** and review the release before confirming. Rechecking alone never adds an album.
- **Library review:** Browse saved library inventory, review availability and associations, and investigate library issues.
- **Multiple users:** Plex sign-in, personal playlists, administrator-managed permissions, and album request approval.
- **Background work:** Scheduled tasks, visible job progress, activity logs, and persistent job history. Interrupted bulk metadata refreshes resume after restart, retaining completed artists and retrying unfinished or failed artists.
- **Responsive interface:** Use Harmonia on desktop or mobile, with an installable web app.

Harmonia syncs playlists to music you can access in Plex. It does not download audio from Spotify or Apple Music. Optional Lidarr requests use your existing Lidarr download and import setup.

## Requirements

- Docker with the Docker Compose plugin.
- A Plex Media Server with a music library.
- A Plex account that owns the server for initial administrator setup.
- Network access from Harmonia to Plex and the services you enable.

Optional integrations:

| Integration | Purpose |
| --- | --- |
| Lidarr | Album requests, download/import status, and additional library and track identity information |
| Listening History | Private CSV snapshots of pending plays |
| Local music mount | File scanning and duplicate diagnostics |

Lidarr and local filesystem access are not required for basic Plex playlist syncing. MusicBrainz supplies release metadata; an optional metadata mirror can be configured in Settings.

## Docker installation

Create a folder for Harmonia and download the Compose template:

```bash
mkdir -p harmonia
cd harmonia
curl -fL https://raw.githubusercontent.com/rstuke82/harmonia/main/compose.yaml.example \
  -o compose.yaml
```

The repository stores the template as `compose.yaml.example`; the command saves it locally as `compose.yaml`, which Docker Compose reads automatically. Use this in a new installation folder: downloading again replaces an existing `compose.yaml`.

Review `compose.yaml` before starting. Set your timezone and optionally enable the read-only music mount. The template contains:

```yaml
services:
  harmonia:
    container_name: harmonia
    # Image tags: latest (stable), beta, or a published version.
    image: ghcr.io/rstuke82/harmonia:latest
    restart: unless-stopped
    ports:
      - "8173:8173"
    environment:
      HARMONIA_PORT: "8173"
      HARMONIA_DATA_DIR: /config
      HARMONIA_IMAGE: ghcr.io/rstuke82/harmonia:latest
      # Used for update notifications; does not automatically install updates.
      # Options: stable (image :latest) or beta (image :beta).
      HARMONIA_UPDATE_CHANNEL: stable
      # Change this to your timezone, for example America/Chicago.
      TZ: Etc/UTC
    volumes:
      - ./config:/config
      # Optional: local library scanning (read-only).
      # Replace the example host path with your music library location.
      # - /path/to/music:/music:ro
    stop_grace_period: 30s
```

The container prepares its dedicated `/config` storage at startup, then runs Harmonia as UID/GID `10001`. It does not change the music library.

Start Harmonia from the folder containing `compose.yaml`:

```bash
docker compose up -d
```

Open `http://SERVER-IP:8173`, or `http://localhost:8173` if Docker is running on your computer.

The example publishes port 8173 on the host's available interfaces. Use it on a trusted network. For public access, configure HTTPS and restrict access to the application port as described below.

## First-run setup

1. Open Harmonia in your browser.
2. Retrieve the one-time setup key from the container's startup logs:

   ```bash
   docker compose logs harmonia
   ```

   If needed, retrieve the key directly before setup is complete:

   ```bash
   docker compose exec harmonia cat /config/setup-key
   ```

3. Enter the setup key and sign in with the Plex account that owns your server.
4. Complete the Plex server and music-library selection. This establishes the initial administrator.
5. Allow the initial Plex inventory scan to finish. Follow its progress in Jobs.
6. Configure any optional services in Settings and review task schedules.

Keep the setup key private. It is consumed after administrator setup and is not required for normal sign-in.

Plex and Lidarr addresses must be reachable from inside the container. `localhost` in a service URL refers to the Harmonia container, not your Docker host or another container.

Administrators manage additional users and their permissions through Users. New members require approval for album requests by default.

## Using Harmonia

### Playlists

Administrators can use **Settings → Shared Playlist Sources → Manage shared sources → ⋯ → Edit shared source** to change the name and URL. Subscribers follow the new URL on sync. Harmonia renames the existing Plex playlist on the next successful sync unless the member has chosen a personal name. For older copies without a subscription ID, Harmonia infers membership from the original provider and playlist ID and treats a name matching the original shared title as inherited.

Open **Review changes** on the playlist when a replacement source changes its tracks or a shorter list cannot be verified. Compare additions, removals and moves. **Retry** checks again. **Keep Existing** pauses updates for that list. **Accept changes & sync** uses the reviewed list. **Preserve missing tracks & sync** keeps missing tracks at the end on future syncs. Empty responses and responses below a declared total cannot be accepted.

Open Playlists and add a public Spotify or Apple Music playlist URL, or choose Create from Text. Review the destination name and sync settings, then follow the background job in Jobs.

In Apple Music on Mac, select a playlist and choose **File → Library → Export Playlist → Text**. In Harmonia choose **Add Playlist → Create from Text → Import Apple Music text export**. Review the count and select **Save & Sync**. Harmonia reads English Name, Artist, Album and optional Time columns locally, preserving order and repeated rows. The limit is 10,000 tracks and 16 MB. Use **Edit Track List** to refresh a snapshot later.

Blocklisted artists and albums are excluded from Missing, rechecks and matching. Run a health check to refresh stored counts after changing a blocklist. Saved matches and source tracks remain available if you unblock them.

Select an album in a request dialog to check Lidarr. The check reuses positive inventory results for up to 15 minutes. **Refresh status** checks Lidarr directly. Downloaded albums link to Library for Plex investigation. Administrators can search incomplete albums and explicitly monitor an unmonitored album before searching. Member requests retain the existing approval rules.

For a personal Apple Music playlist already registered in Harmonia, open it and choose **Use Apple Music Export** to keep its Plex ID. Harmonia checks the visible titles and artists in order on each sync. A mismatch or shorter replacement export pauses the update. Changes beyond Apple's public preview require a fresh export. The first sync after attaching an export only extends an ordered playlist. If the existing order conflicts, review the playlist before retrying. A public response of exactly 300 tracks without an attached export also pauses the update because Apple can report 300 even for larger playlists.

Harmonia matches source tracks to available Plex music. Missing or ambiguous tracks remain available for review. Choose a candidate to queue a manual match, then apply your match changes and sync. Tracks that cannot be matched are not replaced with arbitrary music.

Each playlist can follow the server schedule, use a custom schedule, or sync manually. Review ignored tracks and blocked artists in Blocklist.

### Discovery and library

Discover brings together recently added Plex albums, recent requests, and enabled recommendation features. Library provides album and track details from saved inventory.

In **Issues → Scan and metadata**, filter by **Incomplete Plex metadata** to find tracks missing a title, artist or album in the last saved Plex inventory. This check does not edit music files.

**Settings → Jobs & Cache → Performance** lets administrators compare the last 24 hours of job activity across accounts. Select Refresh for a new snapshot. The table includes currently queued and running jobs, page preparation and request checks. Queue time measures creation to start. Runtime measures start to finish. Failed and interrupted jobs count toward finished totals. Concurrent jobs overlap, so summed runtime can exceed 24 hours. Jobs history also shows individual timings.

**Jobs & Cache** shows the gap between the previous successful Lidarr request check finishing and the latest successful check starting. Active work normally becomes eligible after 30 seconds and idle requests after 15 minutes. New events, manual refreshes, restarts and worker availability can change the observed gap.

**Library → Library diagnostics** opens Issues with scan times, linked and imported track totals, link methods and counts by finding. Select a finding to see the affected albums and tracks. Refresh stale inventories before relinking. Only users with Issues access see these diagnostics.

On **Missing tracks**, use **Recheck Match** for one song across its playlists or **Recheck All Missing** for the selected users. Search and track filters do not narrow the bulk action. The refresh icon reloads saved results. Rechecks run as background jobs using each account’s last completed Plex inventory. Expand **Match diagnostics** for a per-playlist explanation if a track remains unresolved.

When Lidarr lists multiple recordings that duration cannot separate, Harmonia can use a single playable Plex entry with the same normalized title, artist and album. It must score 100%, agree within one second and pass recording and guest-credit checks. Unresolved ties show up to six competing catalog entries with durations and visible Plex links in Match diagnostics.

During sync, Harmonia checks new playlist entries against Plex in batches. If an ID disappears after an album replacement, Harmonia checks the live library and looks for a unique recording within five seconds of the reference duration. Manual and legacy choices require review. A failed write gets at most one verification retry before rollback. Jobs shows the affected tracks and replacement IDs. If rollback fails, the saved playlist snapshot remains available for the next sync.

Plex scans skip previously checked, unchanged inventories. Use Recheck Match to retry a previous decision after a matcher update. Successful matches leave the missing list and mark playlists ready to sync. Only a sync updates Plex playlists. Reviewed choices, ignored tracks and protected lost matches remain in place.

Saved inventory keeps normal browsing from requiring a full live scan. After adding or changing music, check the inventory timestamp and refresh the relevant service scan in Settings → Jobs & Cache if needed.

Issues provides diagnostic findings for review. An association problem, partial import, or duplicate candidate is evidence to investigate rather than permission to remove music.

### Set up Discover

1. In **Settings → Services → Tracearr**, enter the server URL and a read-only Tracearr API key. Prefer HTTPS. HTTP exposes the key to anyone who can observe that connection.
2. Choose **Test connection & find listeners**. Match each Harmonia account to its listener, enable Tracearr and save. The Plex fallback uses local server history account IDs. The owner defaults to 1. Members without an explicit Plex mapping skip that fallback.
3. Select the two-letter Apple Music chart country (US by default). Optionally add a ListenBrainz token for similar artists. Listeners can set their discovery range in account preferences.
4. Run **Refresh Discover** in **Settings → Jobs & Cache**. It runs every 12 hours by default. Confirm your Plex and Lidarr scans are current before requesting albums.

The worker reads up to 2,500 recent music sessions per service over 90 days. Tracearr plays must have ended and reached 30 seconds or the watched threshold. Mapped Tracearr plays take priority over Plex. The worker keeps raw sessions in memory, stores per-account recommendations and sends artist lookups to the configured MusicBrainz service and optionally ListenBrainz. It does not submit scrobbles. Charts are cached for 12 hours, artist albums for a day and related artists for a week. A refresh budgets 18 uncached album lookups across accounts. The local catalog supplies additional suggestions even without a ListenBrainz token.

**Recommended for you** requires evidence of an official album. Singles, EPs, compilations, session releases and unverified suggestions are skipped. Discover excludes Various Artists and respects each listener’s Blocklist. With iTunes enrichment enabled, artwork lookups can send artist names to Apple. After updating, run **Scan Lidarr Library** for release dates and **Refresh Discover** in Jobs & Cache to rebuild suggestions.

In **Issues**, run **Scan Files** and filter **Quality → 24-bit FLAC**. Harmonia reads stream bit depth even when filenames omit it. Older FLAC entries without bit depth are checked again. Unknown depths stay unflagged. The check leaves files and downloads alone. Rescan after replacing files to clear findings.

Use the album menu to dismiss a recommendation or artist. Restore exclusions in **Blocklist**.

### Listening History

Open **Listening History** (under **More** on mobile). Choose a UTF-8 CSV up to 8 MiB and 50,000 rows. Review matches, changes and omissions before choosing **Import snapshot**. Use this exact header.

```csv
track_key,artist,album,title,events,sources,earliest,latest
```

Use a unique persistent key per row, semicolon-separated sources and Unix seconds. Each snapshot replaces pending play counts. Omitted keys leave the active list and keep their decisions and request links. A header-only file clears the active list. Identical bytes skip import. Imported source labels such as lastfm are historical provenance. The upgrade removes the Last.fm API key and refresh schedule while retaining previously saved history and metadata.

Matching reads the current account’s Plex inventory and shared Lidarr cache. Open the page after a scan or choose **Recheck library matches**. A missing artist requires review. Choose a Plex recording or ignore and restore tracks locally. **Find album** opens the existing MusicBrainz and Lidarr flow. Known missing Lidarr albums can be selected for a confirmed batch. Existing permissions and approval rules apply. The external ledger handles playback timestamps. Harmonia never edits the Plex database.

For optional owner imports, merge these lines into the existing service in Compose. Mount a dedicated directory containing only the snapshot, readable by the container. Publish complete files by atomic replacement.

```yaml
services:
  harmonia:
    volumes:
      - /opt/harmonia/history:/history:ro
    environment:
      HARMONIA_HISTORY_FILE: /history/history-discovery.csv
      HARMONIA_HISTORY_AUTO_IMPORT: "0"
```

Recreate the container and choose **Preview server file**. Set the optional switch to "1" to replace the owner snapshot after successful owner Plex scans when the file changes. This bypasses manual snapshot confirmation. It never submits album requests.

#### Recording identification and feedback

Start with **Identify All**. The background job checks saved Plex and Lidarr tracks and previous confirmations. It can automatically confirm a unique exact Plex match with a known artist and album. Missing artists require album and title evidence and manual confirmation. The high-confidence filter allows selection by page. Review alternate versions individually. **Find correction** shows alternatives for a confirmed track. Replacing a confirmation advances its timestamp. A local Plex selection alone is separate from ledger confirmation.

For an optional second pass enable MusicBrainz and choose **Recheck Unresolved**. Lookups can send title, artist and album to the configured provider or public MusicBrainz. They use a seven-day per-account cache and the shared public rate limiter. A large run can take hours. Under **Settings → MusicBrainz**, a configured mirror with recording search handles Listening History by default. Empty results are cached. Separate opt-ins allow public fallback for empty responses and unavailable mirrors. Without a configured mirror the public service is used. **Search unresolved on public MusicBrainz** explicitly bypasses the mirror after confirmation. Mirror and public history intervals default to one and two seconds respectively. Each search counts once, with individual mirror and public calls reported separately. Normal interactive album searches retain their existing fallback rules.

Isolated timeouts and temporary failures go to the end of the run. Repeated failures, rate limiting or an explicit retry delay can pause it earlier. Harmonia releases the worker while waiting and preserves the original start time. Backoff starts at 15 seconds and increases to 30 minutes. A longer Retry-After takes precedence. A successful online search resets the delay. After eight retries, a continuing outage marks the run partially completed. Use **Recheck Unresolved** with MusicBrainz enabled when the service recovers. Check Jobs for progress. Restarting Harmonia resumes saved progress for the same snapshot. Cancellation stays in effect. An older completed Build 123 run needs one manual recheck. No action here orders music.

**Download confirmed CSV** generates a full UTF-8 snapshot named `history-identifications.csv`, including confirmations retained after source rows disappear. The export timestamp records file generation, not successful external ingestion. Treat CSV fields as data when opening in spreadsheet applications.

```csv
track_key,artist,album,title,recording_mbid,release_group_mbid,plex_rating_key,match_method,confirmed_at,release_mbid,duration_ms,plex_guid
```

Missing identifiers are blank. Methods are `automatic` and `manual`. Confirmation times use Unix seconds. Refresh the Plex inventory to capture track GUIDs. For automatic owner exports, add a separate writable directory to the existing Compose service. Ensure the container user can create files and the transfer process can read them.

```yaml
services:
  harmonia:
    volumes:
      - /opt/harmonia/identifications:/identifications:rw
    environment:
      HARMONIA_HISTORY_EXPORT_DIR: /identifications
```

The owner file is replaced atomically when confirmations are saved. Keep the incoming snapshot directory read-only. Members can download only their own confirmations. The external importer must validate eligibility, handle corrections and prevent duplicate playback events. Harmonia does not backfill Plex.

In **Settings → Shared Playlist Sources**, search by name or URL, filter by provider or name type and use the three-dot menu to edit, copy, reset or unpublish a source. Personal overrides remain in place when a shared name changes. Unpublishing keeps existing Plex copies.

Open **Discover → My listening trends** after **Refresh Discover**. Choose 7, 30 or 90 days for play totals, active days, daily plays and the top five artists, albums and tracks. Each day covers 24 hours counting back from the refresh. Totals include only dated plays in the retrieved sample (up to 2,500 sessions per service across accounts). Tracearr takes priority over Plex for each listener. Harmonia saves summaries with the listener’s feed and keeps individual play timestamps in memory only.

Run **Issues → Scan Files** to refresh findings. Upgrade candidates require a known positive bitrate below 250.88 kbps for any audio format (256 kbps with 2% tolerance). Silence placeholders are excluded from bitrate upgrades. The 24-bit FLAC check is independent. Alternate-copy checks compare version labels in tags, filenames and folders, including re-recordings. Silence placeholders are excluded from duplicate checks. **Verify Duplicates** still checks matching file contents and hard links for other tracks.

**Refresh Recommendations** on Discover runs the administrator’s existing Refresh Discover job. Recommended for you rotates daily when refreshed and shows at most two albums per artist. It considers up to 30 listening-history artists, subject to the shared lookup budget, and shows distinct artists first.

After confirmed Lidarr imports and Plex inventory updates, Harmonia checks for missing tracks and stale automatic mappings. Confident recoveries mark playlists **Ready to Sync**. Sync Now or the next scheduled sync applies changes to Plex. Members use their own Plex inventory. Run Scan Files to update older duplicate findings for reprises, remixes and silence placeholders.

### Album requests

Empty MusicBrainz album searches can retry without guest credits or a repeated artist prefix, then search by song. Temporary HTTP 503 failures use the configured retry count with increasing delays. Closing the dialog cancels retries.


Configure Lidarr in Settings with its URL, API key, and request defaults. Test the connection and select the appropriate root folder and profiles.

Choose Request Album, review the release results, and select the album you want. Administrator approval may be required before an album is added or searched. Track progress in Requests and follow related work in Jobs.

**Imported into Lidarr and available in Plex are separate stages.** Harmonia shows Waiting for Plex while an imported album is awaiting Plex confirmation, Partially available when only part is available, and Available when full availability is confirmed. Needs attention indicates a failure or condition requiring review.

For timely import updates, configure Lidarr's webhook using the endpoint and authentication details provided by Harmonia. In Account → API Access, enable “Receive Lidarr webhooks” for the administrator key used by Lidarr. The endpoint must be reachable from Lidarr. Inventory scans and polling also contribute to saved availability; Plex still needs to discover imported files.

## Configuration and storage

Configure Plex, Lidarr, matching preferences, users, and scheduled tasks through the web interface. Update notifications can be disabled in Settings → About. Connection credentials belong in Harmonia Settings, not in a public Compose file.

| Setting | Purpose |
| --- | --- |
| `HARMONIA_PORT` | Port used by the application inside the container |
| `HARMONIA_DATA_DIR` | Persistent application storage; `/config` in the supplied template |
| `HARMONIA_UPDATE_CHANNEL` | Update notification channel: `stable` or `beta` |
| `TZ` | Timezone for the container and scheduled work |

The template's `HARMONIA_IMAGE` value records the selected image reference. Changing it alone does not change Compose's `image:` entry; keep the two references consistent.

In `./config:/config`, `./config` is the folder on your host and `/config` is its location inside Harmonia. This folder contains the database, settings, saved state, and other persistent application files. Keep it when updating or recreating the container.

### Optional local file scanning

Uncomment the example music volume and replace `/path/to/music` with your library's host path. Keep `:ro` to give Harmonia read-only access.

Configure the corresponding path mapping in Harmonia's library-management settings. A path reported by Lidarr or Plex may differ from the path visible inside Harmonia; for example, the same files may appear under `/data/media/music` in one service and `/music` in another.

Local scans and duplicate verification provide diagnostic evidence. They do not delete, move, or retag music files. Start scans from Settings → Jobs & Cache and review the results in Issues.

## Beta image publishing (maintainers)

Pushing to `beta` in the upstream repository runs the existing Runtime image security workflow. Both native AMD64 and ARM64 runtime images must pass quality, browser, runtime, frontend and Docker Scout checks before the publishing job runs. It publishes the verified image archives (not a rebuild) as a multi-platform image to GHCR with the `beta`, numeric version and source-commit tags. The stable `latest` tag is never changed. Stale workflow reruns do not promote an older Git revision over the current beta.

The publishing job uses GitHub's per-workflow token with package-write permission; no local Docker installation is needed. For an existing GHCR package, grant this repository write access in **Package settings → Manage Actions access** if necessary. Keep the repository's existing Docker Scout credentials configured as Actions secrets. A failed validation or scan blocks publishing; check the workflow result and the published image before updating a deployment.

## Updates and backups

Before updating, create a backup in Settings → Backups and download it to a private location. Backups contain service credentials and should not be committed to Git or shared with bug reports. Harmonia backups do not include your music files or Plex's own database.

Update the selected Docker image and recreate the container:

```bash
docker compose pull
docker compose up -d
docker compose logs --tail=100 harmonia
```

Update notifications do not install updates automatically. Review [release notes](https://github.com/rstuke82/harmonia/releases) for changes requiring configuration updates.

For a complete filesystem backup, stop Harmonia, copy the entire host configuration folder to a private backup location, and start Harmonia again. Restoring app state through Settings → Backups replaces Harmonia state without rolling back Plex playlists or music files.

## Public access

Put Harmonia behind an HTTPS reverse proxy before exposing it to the internet. Restrict the application port so it can only be reached through the intended proxy.

For a proxy on the same host, use a loopback port mapping:

```yaml
ports:
  - "127.0.0.1:8173:8173"
```

Configure `HARMONIA_HTTPS_ONLY=true` and set `HARMONIA_TRUSTED_PROXIES` to the actual addresses of your trusted proxy. A proxy in another container or machine needs an appropriately reachable network path. Do not trust all client addresses.

See [deployment and security guidance](SECURITY-DEPLOYMENT.md) for forwarding headers, proxy networking, and verification. Protect configuration files, credentials, and backups as carefully as the application itself.

## API access

Personal API keys start read-only. Enable playlist or album-request permissions in Account → API Access when needed for automation. Only administrators can enable Lidarr webhook access. Existing keys without saved permissions become read-only; enable the required permissions before using those integrations. Changing permissions keeps the same key. Keys never expire; regenerating a key immediately disables its previous value. Newly generated keys remain visible and copyable in Account → API Access. Administrator settings and key management require a browser session.

## Troubleshooting

| Problem | What to check |
| --- | --- |
| Container cannot write configuration | Confirm the host configuration folder is writable by UID/GID `10001`. Change ownership only on Harmonia's configuration folder. |
| Plex or Lidarr connection fails | Test from Settings. Confirm the URL is reachable from the container and includes any configured URL base. |
| Library is empty after setup | Check the initial scan in Jobs and retry failed scans from Settings → Jobs & Cache. |
| Imported album is waiting for Plex | Confirm Plex has scanned the files and that the selected library and path mappings are correct. Review the related job and refresh Plex inventory if needed. |
| Playlist track remains missing | Review its candidates, duration, source metadata, and availability in the signed-in user's Plex library. |
| Local scanning cannot see music | Check the read-only mount and the path mapping visible inside Harmonia. |

Use Jobs and Activity for application progress and errors. Container logs are available with:

```bash
docker compose logs --tail=200 harmonia
```

When [reporting an issue](https://github.com/rstuke82/harmonia/issues), include the Harmonia version and build, installation method, steps to reproduce, expected and actual behavior, and relevant sanitized logs. Remove tokens, API keys, setup keys, and personal information before sharing.

## License

Harmonia is distributed under the [GNU General Public License v2.0](LICENSE). Retain the included license and copyright notices when redistributing the source or modified versions.

Plex, Spotify, Apple Music, Lidarr, Last.fm, and MusicBrainz are independent services. Harmonia is not affiliated with or endorsed by them.

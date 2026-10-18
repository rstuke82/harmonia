import { formatDuration } from './trackDuration';
import ActionFeedback from './ActionFeedback';
import { RequestAlbumLabel, CanRequest, getAccount } from './Auth';
import ErrorNotice from './ErrorNotice';
import { trackOrigin, returnFromTrack, usePageState } from './Navigation';
import IgnoreDialog from './IgnoreDialog';
import { AddLidarrAlbum } from './Lidarr';
import { LidarrRequestStatus } from './LidarrRequests';
import SongPreview from './SongPreview';
import { useCallback, useEffect, useState } from 'react';
import { api, Job, activeJob } from './api';
import { matchLabel, matchStatusKey } from './labels';
import { filterMatches, FilterMenu, FilterChips, SortMenu, Icon } from './Controls';
export default function TrackDetails({
  track,
  jobs,
  enqueue,
}: {
  track: any;
  jobs: Job[];
  enqueue: (action: string, payload?: any) => Promise<Job>;
}) {
  const canManage = !!getAccount()?.admin || getAccount()?.can_playlists !== false;
  const [data, setData] = useState<any>(null),
    [keys, setKeys] = useState<string[]>([]),
    [query, setQuery] = usePageState('track-query:' + JSON.stringify(track), ''),
    [filters, setFilters] = usePageState<string[]>('track-filters:' + JSON.stringify(track), []),
    [sort, setSort] = usePageState('track-sort:' + JSON.stringify(track), 'name'),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [preview, setPreview] = useState<any>(null),
    [manual, setManual] = useState(false),
    [search, setSearch] = useState(''),
    [candidates, setCandidates] = useState<any[]>([]),
    [selected, setSelected] = useState<any>(null),
    [jobId, setJobId] = useState('');
  const [ignore, setIgnore] = useState(false),
    [lidarr, setLidarr] = useState(false),
    [notice, setNotice] = useState('');
  const [operation, setOperation] = useState('Loading track details');
  const identity = JSON.stringify(track);
  const load = useCallback(async () => {
    setOperation('Loading track details');
    setBusy(true);
    try {
      const value = await api.trackDetails(JSON.parse(identity));
      setData(value);
      setKeys((old) =>
        old.length
          ? old.filter((k) => value.memberships.some((m: any) => m.key === k))
          : value.memberships.length === 1
            ? [value.memberships[0].key]
            : [],
      );
      setPreview(null);
      setError('');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }, [identity]);
  useEffect(() => {
    void load();
  }, [load]);
  const job = jobs.find((j) => j.id === jobId);
  useEffect(() => {
    if (job && !activeJob(job)) {
      void load();
      setJobId('');
    }
  }, [job?.status, load]);
  function selection(next: string[]) {
    setKeys(next);
    setPreview(null);
  }
  async function makePreview(mode: string) {
    setOperation(mode === 'automatic' ? 'Retrying automatic matching' : 'Preparing manual match');
    setBusy(true);
    setError('');
    try {
      setPreview(
        await api.trackPreview({
          ...track,
          mode,
          playlist_keys: keys,
          plex_id: mode === 'manual' ? selected?.plex_id : undefined,
        }),
      );
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const originalDuration =
    track.duration ??
    data?.memberships?.flatMap((m: any) => m.tracks || []).find((t: any) => t.source?.duration != null)?.source
      .duration;
  async function find() {
    setOperation('Searching Plex');
    setBusy(true);
    try {
      setCandidates(await api.candidates({ ...track, duration: originalDuration, query: search }));
      setError('');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const rows = (data?.memberships || [])
    .filter(
      (m: any) =>
        m.name.toLowerCase().includes(query.toLowerCase()) &&
        filterMatches(filters, (f) =>
          f === 'Needs Attention'
            ? ['unresolved', 'missing', 'unmatched', 'lost', 'error', 'mismatch'].some((k) => m.statuses[k] > 0)
            : m.statuses[matchStatusKey(f)] > 0,
        ),
    )
    .sort(
      (a: any, b: any) =>
        (sort.split(':')[0] === 'occurrences' ? a.occurrences - b.occurrences : a.name.localeCompare(b.name)) *
        (sort === 'occurrences' || sort.endsWith(':desc') ? -1 : 1),
    );
  useEffect(() => {
    setKeys((old) => old.filter((k) => rows.some((r: any) => r.key === k)));
    setPreview(null);
  }, [query, filters, rows.map((r: any) => r.key).join('|')]);
  useEffect(() => {
    const allowed = ['Needs Attention', 'Ignored', 'Manual', 'Automatic'];
    if (filters.some((f) => !allowed.includes(f.replace(/^!/, ''))))
      setFilters(
        Array.from(
          new Set(
            filters
              .map((f) => (f === 'Auto' ? 'Automatic' : ['Missing', 'LOST'].includes(f) ? 'Needs Attention' : f))
              .filter((f) => allowed.includes(f.replace(/^!/, ''))),
          ),
        ),
      );
  }, []);
  const count =
    data?.memberships.filter((m: any) => keys.includes(m.key)).reduce((n: number, m: any) => n + m.occurrences, 0) || 0;
  return (
    <>
      <a
        href={`#${trackOrigin()?.route || 'search'}`}
        onClick={(e) => {
          e.preventDefault();
          returnFromTrack();
        }}
      >
        ← {trackOrigin()?.label || 'Back to Search'}
      </a>
      {lidarr && <AddLidarrAlbum track={track} onClose={() => setLidarr(false)} />}{' '}
      {ignore && (
        <IgnoreDialog
          track={{ ...track, memberships: (data?.memberships || []).filter((m: any) => keys.includes(m.key)) }}
          close={() => setIgnore(false)}
          done={async () => {
            setNotice('Ignore queued. Plex changes apply on the next sync.');
            window.dispatchEvent(new Event('jobs-refresh'));
          }}
        />
      )}
      {notice && (
        <p className="success-notice" role="status">
          {notice}
        </p>
      )}
      <ActionFeedback track={track} />
      <section className="panel track-heading">
        <div>
          <h2>{track.title}</h2>
          <p>
            {track.artist}
            {track.album ? ` · ${track.album}` : ''}
          </p>
          {data && (
            <p className="muted">
              {data.occurrences} saved occurrences in {data.memberships.length} playlists
            </p>
          )}
        </div>
        <div className="actions">
          <button
            disabled={!canManage || busy || !keys.length}
            onClick={() => {
              setManual(true);
              setPreview(null);
            }}
          >
            Choose Manual Match
          </button>
          <button
            className="primary"
            disabled={!canManage || busy || !keys.length}
            onClick={() => {
              setManual(false);
              void makePreview('automatic');
            }}
          >
            Retry Auto Matching
          </button>
          <CanRequest>
            <button onClick={() => setLidarr(true)}>
              <RequestAlbumLabel />
            </button>
          </CanRequest>
          <button disabled={!canManage || busy || !keys.length} onClick={() => setIgnore(true)}>
            Ignore
          </button>
          <p className="muted" role="status">
            {busy
              ? `${operation}…`
              : !keys.length
                ? 'Select playlists below to match or ignore this track.'
                : `${keys.length} playlist(s) selected for matching or ignoring.`}
          </p>
        </div>
      </section>
      <LidarrRequestStatus track={track} />
      <SongPreview key={identity} track={track} />
      {error && <ErrorNotice error={error} />}
      {busy && <p role="status">{operation}…</p>}
      <div className="track-layout">
        <section className="panel">
          <div className="panel-head">
            <h2>Playlists containing this track</h2>
            <div className="actions">
              <FilterMenu
                choices={['Needs Attention', 'Ignored', 'Manual', 'Automatic']}
                value={filters}
                onChange={setFilters}
              />
              <SortMenu
                choices={{ name: 'Playlist name', 'occurrences:desc': 'Occurrences' }}
                value={sort === 'occurrences' ? 'occurrences:desc' : sort}
                onChange={setSort}
              />
              <button
                className="icon-button"
                title="Refresh track details"
                aria-label="Refresh track details"
                disabled={busy}
                onClick={load}
              >
                <Icon name="refresh" />
              </button>
            </div>
          </div>
          <input
            className="track-search"
            aria-label="Filter playlists"
            placeholder="Filter playlists"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <FilterChips value={filters} onChange={setFilters} />
          <div className="selection-bar">
            <span>
              {keys.length} playlists selected · {count} occurrences
            </span>
            <button className="small-button" onClick={() => selection(rows.map((r: any) => r.key))}>
              Select visible
            </button>
            <button className="small-button" onClick={() => selection([])}>
              Clear selection
            </button>
          </div>
          <div className="table-scroll">
            <table className="track-table">
              <thead>
                <tr>
                  <th>Select</th>
                  <th>Playlist</th>
                  <th>Occurrences</th>
                  <th>Match type / Current Plex match</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((m: any) => (
                  <tr key={m.key}>
                    <td>
                      <input
                        aria-label={`Select ${m.name}`}
                        type="checkbox"
                        checked={keys.includes(m.key)}
                        onChange={(e) =>
                          selection(e.target.checked ? [...keys, m.key] : keys.filter((k) => k !== m.key))
                        }
                      />
                    </td>
                    <td>
                      <a href={`#playlist/${encodeURIComponent(m.key)}`}>{m.name}</a>
                    </td>
                    <td>
                      {m.occurrences}
                      {m.source_basis === 'historical health'
                        ? ' (historical; refresh source)'
                        : !m.count_exact
                          ? ' (known minimum)'
                          : ''}
                    </td>
                    <td>
                      {Array.from(new Map(m.tracks.map((t: any) => [`${t.status}:${t.plex_id}`, t])).values()).map(
                        (t: any, i) => (
                          <div key={i}>
                            <span className="pill">{matchLabel(t.status)}</span>
                            <small>
                              {t.plex_id
                                ? `${t.match?.title || track.title} — ${t.match?.artist || 'Plex ID ' + t.plex_id}`
                                : 'No match'}
                            </small>
                          </div>
                        ),
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data && !rows.length && (
            <div className="empty-state">
              <p>No known playlist occurrences match this view.</p>
              <button
                onClick={() => {
                  setQuery('');
                  setFilters([]);
                }}
              >
                Clear Filters
              </button>
            </div>
          )}
          <p className="muted">
            Membership uses current saved source lists with pending edits. Historical health results are labeled when no
            saved source exists. Refresh a playlist to discover source changes. Matching uses the existing
            track-identity rules.
          </p>
          {data?.unknown_playlists.length > 0 && (
            <details>
              <summary>
                {data.unknown_playlists.length} playlists need a source refresh for exact membership counts
              </summary>
              {data.unknown_playlists.map((name: string) => (
                <p key={name}>{name}</p>
              ))}
            </details>
          )}
        </section>
        <section className="panel preview-panel">
          <h2>{preview ? `${preview.mode === 'automatic' ? 'Auto' : 'Manual'} match preview` : 'Review changes'}</h2>
          {!preview && (
            <p>
              Select playlists, then retry automatic matching or choose a manual match. Your saved matches remain
              unchanged until you apply a preview.
            </p>
          )}
          {preview && (
            <>
              <p>
                {preview.playlist_count} playlists · {preview.occurrences} occurrences will change
              </p>
              {preview.changes.map((c: any, i: number) => (
                <div className="preview-change" key={i}>
                  <strong>{c.playlist_name}</strong>
                  <p>
                    {c.candidate.title} — {c.candidate.artist}
                  </p>
                  <span>
                    {matchLabel(c.before)} → {c.provenance === 'automatic' ? 'Auto' : 'Manual'}
                  </span>
                </div>
              ))}
              {preview.unchanged.map((c: any, i: number) => (
                <p className="muted" key={i}>
                  {c.playlist}: {c.reason}
                </p>
              ))}
              <p>
                Apply the saved match queue when ready; each affected playlist syncs once. Duplicate occurrences and
                source order are retained where Plex supports them.
              </p>
              <div className="actions">
                <button
                  className="primary"
                  disabled={busy || !preview.changes.length}
                  onClick={async () => {
                    setOperation('Queuing changes');
                    setBusy(true);
                    try {
                      await api.stageMatchPreview(preview.preview_id);
                      setPreview(null);
                      setError('');
                      setNotice('Match saved to the queue. Apply queued matches when you are ready to sync.');
                    } catch (e: any) {
                      setError(e.message);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Queue {preview.mode === 'automatic' ? 'Auto' : 'Manual'} Match
                </button>
                <button onClick={() => setPreview(null)}>Cancel</button>
              </div>
            </>
          )}
        </section>
      </div>
      {manual && (
        <section className="panel">
          <h2>Choose a manual match</h2>
          <p className="muted">Original duration: {formatDuration(originalDuration)}</p>
          <form
            className="add"
            onSubmit={(e) => {
              e.preventDefault();
              void find();
            }}
          >
            <input
              aria-label="Search Plex library"
              placeholder="Search Plex library"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <button disabled={busy}>Search</button>
          </form>
          {candidates.map((c) => (
            <div key={c.plex_id}>
              <button
                className={`candidate ${selected?.plex_id === c.plex_id ? 'chosen' : ''}`}
                key={c.plex_id}
                onClick={() => {
                  setSelected(c);
                  setPreview(null);
                }}
              >
                <span>
                  <strong>{c.title}</strong>
                  <small>
                    {c.track_artist || c.artist} · {c.album}
                  </small>
                  <small>
                    Duration: {formatDuration(c.duration)}
                    {c.track_number ? ` · Track ${c.track_number}` : ''}
                    {c.edition ? ` · ${c.edition}` : ''}
                  </small>
                  {!!c.other_entries?.length && (
                    <small>{1 + c.other_entries.length} Plex entries for this recording</small>
                  )}
                </span>
                <b>{c.score}%</b>
              </button>
              {!!c.other_entries?.length && (
                <details>
                  <summary>Other Plex entries ({c.other_entries.length})</summary>
                  {c.other_entries.map((other: any) => (
                    <button
                      className="candidate"
                      key={other.plex_id}
                      onClick={() => {
                        setSelected(other);
                        setPreview(null);
                      }}
                    >
                      <span>
                        <strong>{other.title}</strong>
                        <small>
                          {other.artist} · {other.album} · {formatDuration(other.duration)}
                        </small>
                      </span>
                      <b>{other.score}%</b>
                    </button>
                  ))}
                </details>
              )}
            </div>
          ))}
          <button disabled={busy || !selected || !keys.length} onClick={() => makePreview('manual')}>
            Preview Manual Match for {keys.length} Playlists
          </button>
        </section>
      )}
    </>
  );
}

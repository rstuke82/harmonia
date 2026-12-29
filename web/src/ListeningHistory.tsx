import { useState, useEffect, useMemo } from 'react';
import { request } from './api';
import { useAccount } from './Auth';
import { AddLidarrAlbum } from './Lidarr';

type Identity = {
  id: string;
  artist: string;
  album: string;
  title: string;
  provider: string;
  confidence: string;
  match_method: string;
  recording_mbid: string;
  duration_ms: number;
  release_mbid: string;
  plex_rating_key: string;
};
type Row = {
  suggestions?: Identity[];
  identity?: Identity;
  reason?: string;
  track_key: string;
  artist: string;
  album: string;
  title: string;
  events: number;
  sources: string[];
  earliest: number;
  latest: number;
  status: string;
  availability?: string;
  album_id?: string;
  choices: { artist: string; title: string; album: string; plex_id: string }[];
  pin?: string;
  auto?: string;
  ignored?: boolean;
  request?: { album_id: string };
};
type Snapshot = {
  feedback?: {
    last: number;
    total: number;
    pending: number;
    new: number;
    corrected: number;
    error: string;
    automatic: boolean;
    active_job?: string;
  };
  rows: Row[];
  counts: Record<string, number>;
  events: number;
  checksum?: string;
  configured: boolean;
  cache?: { plex: boolean; lidarr: boolean };
  imported?: number;
  added?: number;
  changed?: number;
  absent?: number;
  unchanged?: boolean;
};
const path = '/api/listening-history';
const date = (s: number) => new Date(s * 1000).toLocaleDateString();
const albumKey = (r: Row) => JSON.stringify([r.identity?.artist || r.artist, r.identity?.album || r.album]);
export default function ListeningHistory() {
  const user = useAccount(),
    canRequest = user?.lidarr_enabled !== false && (user?.admin || user?.can_request);
  const [data, setData] = useState<Snapshot>(),
    [preview, setPreview] = useState<Snapshot>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [selected, select] = useState<any>(),
    [filter, setFilter] = useState(''),
    [status, setStatus] = useState(''),
    [source, setSource] = useState(''),
    [min, setMin] = useState(1),
    [since, setSince] = useState(''),
    [sort, setSort] = useState('Most plays'),
    [page, setPage] = useState(0),
    [group, setGroup] = useState('Tracks'),
    [basket, setBasket] = useState<Row[]>([]);
  const view = preview || data;
  const [online, setOnline] = useState(false),
    [job, setJob] = useState(''),
    [evidence, setEvidence] = useState(''),
    [picked, setPicked] = useState<string[]>([]);
  const feedback = data?.feedback;
  const [retryAt, setRetryAt] = useState(0),
    [clock, setClock] = useState(Date.now());
  useEffect(() => {
    if (!retryAt || !job) return;
    const id = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [retryAt, job]);
  useEffect(() => {
    if (!job) return;
    let stopped = false,
      timer: number;
    async function check() {
      try {
        const result = await request<any>('/api/jobs/' + job);
        if (stopped) return;
        if (['queued', 'running', 'cancelling'].includes(result.status)) {
          const retry = result.status === 'queued' && result.result?.retry_at;
          setRetryAt(retry || 0);
          setClock(Date.now());
          setMessage(
            retry
              ? result.progress + ' · Scheduled for ' + new Date(retry * 1000).toLocaleTimeString()
              : result.progress || 'Checking recordings…',
          );
          timer = window.setTimeout(check, retry ? Math.max(3000, Math.min(30000, retry * 1000 - Date.now())) : 5000);
          return;
        }
        setJob('');
        await run();
        setMessage(
          result.error || (result.status === 'cancelled' ? result.progress : result.result?.summary) || result.status,
        );
      } catch (e: any) {
        if (!stopped) {
          setJob('');
          setError(e.message);
        }
      }
    }
    void check();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [job]);
  async function identify(key?: string, mode = 'all', publicOnly = false) {
    if (
      publicOnly &&
      !window.confirm(
        'Search unresolved tracks using public MusicBrainz? This sends song, artist and album names outside your mirror.',
      )
    )
      return;
    setRetryAt(0);
    setBusy(true);
    setError('');
    try {
      const res = await request<{ id: string }>(path + '/identify', {
        method: 'POST',
        body: JSON.stringify({
          key,
          mode,
          online: publicOnly || online,
          public_only: publicOnly || undefined,
          checksum: data?.checksum,
        }),
      });
      setOnline(false);
      setJob(res.id);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function download() {
    setBusy(true);
    try {
      const res = await fetch(path + '/export', { method: 'POST' });
      if (!res.ok) throw Error('Export failed. Retry after checking your session.');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(await res.blob());
      a.download = 'history-identifications.csv';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      await run();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  function confirmRows(rows: Row[], candidate?: Identity) {
    if (!rows.length) return;
    const entries = rows.map((r) => [r.track_key, candidate || r.suggestions![0]] as const);
    if (
      !window.confirm(
        'Confirm these recordings for the external history ledger? No albums will be requested.\n' +
          entries.map(([, c]) => c.artist + ' — ' + c.title + ' · ' + c.album).join('\n'),
      )
    )
      return;
    void run('/confirm', {
      checksum: data?.checksum,
      selections: Object.fromEntries(entries.map(([k, c]) => [k, c.id])),
    });
  }

  async function run(action = '', body: any = {}) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (body instanceof File) {
        if (body.size > 8388608) throw Error('Choose a CSV up to 8 MiB.');
        body = { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await body.arrayBuffer()) };
      }
      const result = await request<Snapshot>(
        path + action,
        action ? { method: 'POST', body: JSON.stringify(body) } : undefined,
      );
      if (result.unchanged) {
        setMessage('Identical snapshot skipped.');
        return;
      }
      if (action === '/preview') setPreview(result);
      else {
        setData(result);
        if (result.feedback?.active_job) setJob(result.feedback.active_job);
        setPreview(undefined);
      }
      if (action === '/import') setMessage('Snapshot imported. No albums requested.');
      if (action !== '/decision' && action) {
        setPage(0);
        setStatus('');
        setEvidence('');
      }
      setBasket([]);
      setPicked([]);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void run();
  }, []);
  const sources = useMemo(() => Array.from(new Set(view?.rows.flatMap((r) => r.sources))).sort(), [view]);
  const groups = useMemo(() => {
    const map = new Map<string, Row[]>();
    for (const r of view?.rows || []) {
      if (
        (evidence === 'ready' &&
          (r.identity ||
            r.suggestions?.[0]?.confidence !== 'High' ||
            ['Blocked', 'Ignored', 'No pending plays'].includes(r.status))) ||
        (evidence === 'review' && (r.identity || !r.suggestions?.length)) ||
        (evidence === 'confirmed' && !r.identity) ||
        (evidence === 'unresolved' && (r.identity || r.suggestions?.length)) ||
        (status && r.status !== status) ||
        (source && !r.sources.includes(source)) ||
        r.events < min ||
        (since && r.latest * 1000 < new Date(since + 'T00:00:00').getTime()) ||
        ![r.artist, r.album, r.title, r.identity?.artist, r.identity?.album]
          .join(' ')
          .toLowerCase()
          .includes(filter.toLowerCase())
      )
        continue;
      const key = group === 'Albums' ? albumKey(r) : group === 'Artists' ? r.identity?.artist || r.artist : r.track_key;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(r);
    }
    return Array.from(map, ([key, rows]) => ({
      key,
      rows,
      total: rows.reduce((n, r) => n + r.events, 0),
      latest: rows.reduce((n, r) => Math.max(n, r.latest), 0),
    })).sort((a, b) =>
      sort === 'Most plays'
        ? b.total - a.total
        : sort === 'Latest'
          ? b.latest - a.latest
          : a.rows[0].artist.localeCompare(b.rows[0].artist),
    );
  }, [view, status, source, min, since, filter, group, sort, evidence]);
  const current = Math.min(page, Math.max(0, Math.ceil(groups.length / 40) - 1));
  function decide(r: Row, changes: any) {
    void run('/decision', { checksum: data?.checksum, track_key: r.track_key, ...changes });
  }
  function keys(r: Row) {
    return !(r.identity?.artist || r.artist) || !(r.identity?.album || r.album)
      ? [r.track_key]
      : data!.rows
          .filter(
            (x) => albumKey(x) === albumKey(r) && ['Missing', 'Review', 'Identified'].includes(x.status) && !x.request,
          )
          .map((x) => x.track_key)
          .slice(0, 500);
  }
  async function submit() {
    if (!window.confirm('Submit these album requests?\n' + basket.map((r) => r.artist + ' — ' + r.album).join('\n')))
      return;
    setBusy(true);
    let sent = 0;
    try {
      for (const r of basket) {
        await request('/api/requests-user/add', {
          method: 'POST',
          body: JSON.stringify({
            album_id: r.album_id,
            title: r.album,
            artist: r.artist,
            history_source: { track_keys: keys(r) },
          }),
        });
        sent++;
      }
      await run();
      setMessage(sent + ' requests submitted.');
    } catch (e: any) {
      await run();
      setError(sent + ' submitted. ' + e.message);
    } finally {
      setBusy(false);
    }
  }
  function track(r: Row) {
    return (
      <article key={r.track_key} style={{ padding: '1rem 0', borderTop: '1px solid var(--border)' }}>
        <div className="panel-head">
          <strong>{r.title}</strong>
          <span>
            {r.status} · {r.events} pending
          </span>
        </div>
        <div>
          {r.artist || 'Unknown artist'} · {r.album || 'Unknown album'}
        </div>
        <small className="muted">
          {r.sources.join(', ')} · {date(r.earliest)} – {date(r.latest)} {r.availability && ' · ' + r.availability}{' '}
          {r.request && ' · Request linked'}
        </small>
        {r.identity && (
          <p>
            <strong>
              Confirmed · {r.identity.artist} — {r.identity.title}
            </strong>{' '}
            · {r.identity.album} · {r.identity.match_method}
          </p>
        )}
        {!preview && !['Ignored', 'Blocked', 'No pending plays'].includes(r.status) && (
          <>
            <div className="actions">
              <button disabled={!!job} onClick={() => identify(r.track_key)}>
                {r.identity ? 'Find correction' : 'Identify'}
              </button>
              {r.reason && <small>{r.reason}</small>}
            </div>
            {!!r.suggestions?.length && (
              <details open={!r.identity && r.suggestions.length === 1}>
                <summary>{r.suggestions.length} recording options</summary>
                {r.suggestions.map((c) => (
                  <div key={c.id} style={{ padding: '0.6rem', overflowWrap: 'anywhere' }}>
                    <strong>
                      {c.artist} — {c.title}
                    </strong>{' '}
                    · {c.album} · {c.provider} · {c.confidence}
                    {c.duration_ms ? ' · ' + Math.round(c.duration_ms / 1000) + 's' : ''}
                    <div className="muted">
                      {c.recording_mbid && 'Recording ' + c.recording_mbid}{' '}
                      {c.release_mbid && 'Edition ' + c.release_mbid}{' '}
                      {c.plex_rating_key && 'Plex #' + c.plex_rating_key}
                    </div>
                    <div className="actions">
                      <button onClick={() => confirmRows([r], c)}>
                        {r.identity ? 'Replace confirmation' : 'Confirm recording'}
                      </button>
                      {!r.identity && c.confidence === 'High' && (
                        <label>
                          <input
                            type="checkbox"
                            disabled={picked.length >= 500 && !picked.includes(r.track_key)}
                            checked={picked.includes(r.track_key)}
                            onChange={(e) =>
                              setPicked(
                                e.target.checked ? [...picked, r.track_key] : picked.filter((k) => k !== r.track_key),
                              )
                            }
                          />{' '}
                          Include in confirmation
                        </label>
                      )}
                    </div>
                  </div>
                ))}
              </details>
            )}
          </>
        )}
        {!preview && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
            {(r.choices.length > 0 || r.pin) && (
              <select
                aria-label={'Plex match for ' + r.title}
                value={r.pin || ''}
                onChange={(e) => decide(r, { pin: e.target.value })}
              >
                <option value="">{r.auto ? 'Automatic Plex match' : 'Choose Plex recording'}</option>
                {r.pin && !r.choices.some((p) => p.plex_id === r.pin) && (
                  <option value={r.pin}>Previous match unavailable</option>
                )}
                {r.choices.map((p) => (
                  <option key={p.plex_id} value={p.plex_id}>
                    {p.artist} · {p.album} · #{p.plex_id}
                  </option>
                ))}
              </select>
            )}
            <button onClick={() => decide(r, { ignored: !r.ignored })}>{r.ignored ? 'Restore' : 'Ignore'}</button>
            {canRequest && ['Missing', 'Review', 'Identified'].includes(r.status) && !r.request && (
              <>
                <button
                  onClick={() =>
                    select({
                      title: r.identity?.title || r.title,
                      artist: r.identity?.artist || r.artist,
                      album: r.identity?.album || r.album,
                      history_source: { track_keys: keys(r) },
                    })
                  }
                >
                  Find album
                </button>
                {r.status === 'Missing' && r.album_id && (
                  <label>
                    <input
                      type="checkbox"
                      checked={basket.some((x) => x.album_id === r.album_id)}
                      onChange={(e) =>
                        setBasket(e.target.checked ? [...basket, r] : basket.filter((x) => x.album_id !== r.album_id))
                      }
                    />{' '}
                    Select album
                  </label>
                )}
              </>
            )}
          </div>
        )}
      </article>
    );
  }
  return (
    <section className="panel">
      <h2>Listening History</h2>
      <p className="muted">
        Pending historical plays from your latest snapshot. Matching uses saved libraries. Importing never requests
        music.
      </p>
      {error && <p role="alert">{error}</p>}
      <p role="status">{busy ? 'Checking history…' : message}</p>
      <fieldset disabled={busy} style={{ border: 0, padding: 0, minWidth: 0 }}>
        {!preview ? (
          <div className="panel-head">
            <label>
              Preview CSV{' '}
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void run('/preview', f);
                  e.target.value = '';
                }}
              />
            </label>
            {data?.configured && <button onClick={() => run('/preview')}>Preview server file</button>}
            {data?.checksum && <button onClick={() => run('/recheck')}>Recheck library matches</button>}
          </div>
        ) : (
          <div className="panel">
            <h3>
              Preview · {preview.added} new · {preview.changed} changed · {preview.absent} no longer listed
            </h3>
            <p>Import replaces pending counts. Decisions stay saved for tracks that return.</p>
            <button className="primary" onClick={() => run('/import', { checksum: preview.checksum })}>
              Import snapshot
            </button>{' '}
            <button
              onClick={() => {
                setPreview(undefined);
                setPage(0);
                setStatus('');
              }}
            >
              Cancel
            </button>
          </div>
        )}
        {view?.checksum && (
          <>
            <h3>
              {view.rows.length.toLocaleString()} tracks · {view.events.toLocaleString()} pending plays ·{' '}
              {new Set(view.rows.filter((r) => r.status === 'Missing').map(albumKey)).size} missing albums
            </h3>
            {!preview && feedback && (
              <section className="panel">
                <h3>Recording identification</h3>
                <p>Unique exact Plex matches can be confirmed automatically. Review recovered artists before export.</p>
                <label>
                  <input type="checkbox" checked={online} onChange={(e) => setOnline(e.target.checked)} /> Allow
                  MusicBrainz searches for this run. Searches share song, artist and album names.
                </label>
                <div className="actions">
                  <button disabled={!!job} onClick={() => identify()}>
                    Identify All
                  </button>
                  <button disabled={!!job} onClick={() => identify(undefined, 'unresolved')}>
                    Recheck Unresolved
                  </button>
                  <button disabled={!!job} onClick={() => identify(undefined, 'unresolved', true)}>
                    Search unresolved on public MusicBrainz
                  </button>
                  {job && <a href="#activity">View Jobs</a>}
                  {job && retryAt > 0 && (
                    <strong>
                      Waiting for MusicBrainz · retry in {Math.max(0, Math.ceil(retryAt - clock / 1000))}s
                    </strong>
                  )}
                  <select
                    aria-label="Recording status"
                    value={evidence}
                    onChange={(e) => {
                      setEvidence(e.target.value);
                      setPage(0);
                    }}
                  >
                    <option value="">All identifications</option>
                    <option value="ready">High confidence</option>
                    <option value="review">Suggestions to review</option>
                    <option value="confirmed">Confirmed</option>
                    <option value="unresolved">Unresolved</option>
                  </select>
                  {evidence === 'ready' && (
                    <button
                      onClick={() =>
                        setPicked(
                          groups
                            .slice(current * 40, current * 40 + 40)
                            .flatMap((g) => g.rows.map((r) => r.track_key))
                            .slice(0, 40),
                        )
                      }
                    >
                      Select up to 40 on this page
                    </button>
                  )}
                  {picked.length > 0 && (
                    <button
                      className="primary"
                      onClick={() => confirmRows(view.rows.filter((r) => picked.includes(r.track_key)))}
                    >
                      Confirm selected ({picked.length})
                    </button>
                  )}
                </div>
                <h3>Identification export</h3>
                <p>
                  {feedback.total} confirmed · {feedback.new} new · {feedback.corrected} corrected · {feedback.pending}{' '}
                  awaiting export
                </p>
                <p className="muted">
                  Last export · {feedback.last ? new Date(feedback.last * 1000).toLocaleString() : 'Never'} · Automatic
                  file export {feedback.automatic ? 'on' : 'off'}
                </p>
                {feedback.error && <p role="alert">{feedback.error}</p>}
                <button onClick={download}>Download confirmed CSV</button>
              </section>
            )}
            {view.imported && <p>Imported {new Date(view.imported * 1000).toLocaleString()}</p>}
            {(!view.cache?.plex || !view.cache?.lidarr) && (
              <p>Inventory incomplete. Run the missing library scans in Jobs &amp; Cache and recheck matches.</p>
            )}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
              {['', ...Object.keys(view.counts)].map((s) => (
                <button
                  key={s}
                  aria-pressed={s === status}
                  className={s === status ? 'primary' : ''}
                  onClick={() => {
                    setPage(0);
                    setStatus(s);
                  }}
                >
                  {s ? s + ' · ' + view.counts[s] : 'All tracks'}
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'end' }} onChange={() => setPage(0)}>
              <input
                aria-label="Search history"
                placeholder="Artist, album or track"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
              <select aria-label="Group by" value={group} onChange={(e) => setGroup(e.target.value)}>
                {['Tracks', 'Albums', 'Artists'].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
              <select aria-label="Sort history" value={sort} onChange={(e) => setSort(e.target.value)}>
                {['Most plays', 'Latest', 'Artist'].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
              <select aria-label="Source" value={source} onChange={(e) => setSource(e.target.value)}>
                <option value="">All sources</option>
                {sources.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
              <label>
                Min plays{' '}
                <input
                  style={{ width: 80 }}
                  type="number"
                  min="0"
                  value={min}
                  onChange={(e) => setMin(Number(e.target.value))}
                />
              </label>
              <label>
                Played since <input type="date" value={since} onChange={(e) => setSince(e.target.value)} />
              </label>
            </div>
            <div className="panel-head">
              <p>{groups.length} results</p>
              {basket.length > 0 && <button onClick={submit}>Review {basket.length} album requests</button>}
              <button disabled={!current} onClick={() => setPage(current - 1)}>
                Previous
              </button>
              <span>{current + 1}</span>
              <button disabled={(current + 1) * 40 >= groups.length} onClick={() => setPage(current + 1)}>
                Next
              </button>
            </div>
            {groups.slice(current * 40, current * 40 + 40).map((g) =>
              group === 'Tracks' ? (
                track(g.rows[0])
              ) : (
                <details key={g.key}>
                  <summary>
                    {g.rows[0].identity?.artist || g.rows[0].artist || 'Unknown artist'}{' '}
                    {group === 'Albums' && ' · ' + (g.rows[0].identity?.album || g.rows[0].album)} · {g.rows.length}{' '}
                    tracks · {g.total} pending
                  </summary>
                  {g.rows.map(track)}
                </details>
              ),
            )}
          </>
        )}
      </fieldset>
      {selected && (
        <AddLidarrAlbum
          track={selected}
          onClose={() => {
            select(undefined);
            void run();
          }}
        />
      )}
    </section>
  );
}

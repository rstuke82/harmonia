import { useState, useEffect, useMemo } from 'react';
import { request } from './api';
import { useAccount } from './Auth';
import { AddLidarrAlbum } from './Lidarr';

type Row = {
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
const albumKey = (r: Row) => JSON.stringify([r.artist, r.album]);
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
        setPreview(undefined);
      }
      if (action === '/import') setMessage('Snapshot imported. No albums requested.');
      if (action !== '/decision' && action) {
        setPage(0);
        setStatus('');
      }
      setBasket([]);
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
        (status && r.status !== status) ||
        (source && !r.sources.includes(source)) ||
        r.events < min ||
        (since && r.latest * 1000 < new Date(since + 'T00:00:00').getTime()) ||
        ![r.artist, r.album, r.title].join(' ').toLowerCase().includes(filter.toLowerCase())
      )
        continue;
      const key = group === 'Albums' ? albumKey(r) : group === 'Artists' ? r.artist : r.track_key;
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
  }, [view, status, source, min, since, filter, group, sort]);
  const current = Math.min(page, Math.max(0, Math.ceil(groups.length / 40) - 1));
  function decide(r: Row, changes: any) {
    void run('/decision', { checksum: data?.checksum, track_key: r.track_key, ...changes });
  }
  function keys(r: Row) {
    return !r.artist || !r.album
      ? [r.track_key]
      : data!.rows
          .filter((x) => albumKey(x) === albumKey(r) && ['Missing', 'Review'].includes(x.status) && !x.request)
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
            {canRequest && ['Missing', 'Review'].includes(r.status) && !r.request && (
              <>
                <button
                  onClick={() =>
                    select({
                      title: r.title,
                      artist: r.artist,
                      album: r.album,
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
                    {g.rows[0].artist || 'Unknown artist'} {group === 'Albums' && ' · ' + g.rows[0].album} ·{' '}
                    {g.rows.length} tracks · {g.total} pending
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

import { useEffect, useState } from 'react';
import { request } from './api';
import { useAccount } from './Auth';
import { AddLidarrAlbum } from './Lidarr';
import { LibraryLink } from './Discover';
import AlbumCover from './AlbumCover';
import ErrorNotice from './ErrorNotice';
import './listening.css';

const tabs = { recent: 'Recently played', tracks: 'Tracks', albums: 'Albums', artists: 'Artists', missing: 'Missing' };
const labels: Record<string, string> = {
  library: 'In library',
  missing: 'Missing',
  unidentified: 'Unidentified album',
  ignored: 'Ignored',
  mixed: 'Mixed',
};
const date = (n: number) => new Date(n * 1000).toLocaleDateString();
const count = (n: number, word: string) => n.toLocaleString() + ' ' + word + (n === 1 ? '' : 's');
function bounds(range: string, from: string, to: string) {
  const p = new URLSearchParams();
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  if (range === 'custom') {
    if (from) p.set('start', String(new Date(from + 'T00:00:00').getTime() / 1000));
    if (to) {
      const end = new Date(to + 'T00:00:00');
      end.setDate(end.getDate() + 1);
      p.set('end', String(end.getTime() / 1000));
    }
  } else if (range !== 'all') {
    if (range === 'year') d.setMonth(0, 1);
    else if (range === 'previous') {
      d.setMonth(0, 1);
      p.set('end', String(+d / 1000));
      d.setFullYear(d.getFullYear() - 1);
    } else d.setDate(d.getDate() - Number(range) + 1);
    p.set('start', String(+d / 1000));
  }
  return p;
}
export default function ListeningHistory({ missing }: { missing: boolean }) {
  const user = useAccount();
  const [view, setView] = useState(missing ? 'missing' : 'tracks'),
    [status, setStatus] = useState(''),
    [focus, setFocus] = useState<{ artist: string; album: string }>(),
    [q, setQ] = useState(''),
    [order, setOrder] = useState('most'),
    [offset, setOffset] = useState(0),
    [range, setRange] = useState('all'),
    [from, setFrom] = useState(''),
    [to, setTo] = useState(''),
    [data, setData] = useState<any>(),
    [busy, setBusy] = useState(true),
    [error, setError] = useState(''),
    [revision, reload] = useState(0),
    [album, setAlbum] = useState<any>(),
    [link, setLink] = useState<any>(),
    [notice, say] = useState(''),
    [saving, save] = useState(false);
  const refresh = () => reload((n) => n + 1);
  useEffect(() => {
    let active = true;
    setBusy(true);
    setError('');
    const timer = setTimeout(async () => {
      const params = bounds(range, from, to);
      params.set('view', view);
      params.set('q', q);
      if (focus) {
        params.set('artist', focus.artist);
        params.set('album', focus.album);
      }
      params.set('status', status);
      params.set('order', order);
      params.set('offset', String(offset));
      try {
        const result = await request<any>('/api/listenbrainz/history?' + params);
        if (active) {
          if (offset && !result.rows?.length) setOffset(0);
          setData(result);
        }
      } catch (e: any) {
        if (active) setError(e.message);
      } finally {
        if (active) setBusy(false);
      }
    }, 220);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [view, status, q, order, range, from, to, offset, revision, focus]);
  useEffect(() => {
    window.addEventListener('lidarr-requested', refresh);
    return () => window.removeEventListener('lidarr-requested', refresh);
  }, []);
  async function act(r: any, target?: any) {
    save(true);
    say('');
    try {
      await request(target ? '/api/discover/album-link' : '/api/discover/blocked-albums', {
        method: target ? 'PUT' : 'POST',
        body: JSON.stringify({
          artist: r.artist,
          album: r.album,
          ...(target ? { album_id: target.library_album_id } : { mbid: r.mbid || '' }),
        }),
      });
      say(r.album + (target ? ' linked to your library.' : ' ignored. Manage exclusions in Blocklist.'));
      refresh();
    } catch (e: any) {
      say(e.message);
    } finally {
      save(false);
    }
  }
  const stats = data?.stats;
  function drill(row: any) {
    setView('tracks');
    setFocus({ artist: row.artist, album: row.album || '' });
    if (view === 'missing') setStatus('missing');
    setQ('');
    setOffset(0);
  }
  return (
    <div className="lb-history">
      <div className="panel-head">
        <div>
          <h1>Listening History</h1>
          {data?.connected && (
            <p className="muted">
              <a href={data.profile} target="_blank" rel="noreferrer">
                ListenBrainz ↗
              </a>{' '}
              · {data.pending ? 'Full export pending' : data.full ? 'Full history' : 'Partial history'}
              {data.updated ? ' · Synced ' + new Date(data.updated * 1000).toLocaleString() : ''} ·{' '}
              {(data.storage / 1048576).toFixed(1)} MB on disk
            </p>
          )}
        </div>
        <button disabled={busy} onClick={refresh}>
          Refresh
        </button>
      </div>
      {data?.connected === false && (
        <section className="panel">
          <h2>Connect ListenBrainz</h2>
          <p>
            {user?.admin ? (
              <a href="#settings/listenbrainz">Set up your ListenBrainz account</a>
            ) : (
              'Ask your administrator to connect your ListenBrainz username.'
            )}
          </p>
        </section>
      )}
      {stats && (
        <>
          {!data.full && (
            <p className="muted">
              Recent plays and date filters include only imported timestamps.{' '}
              {data.pending
                ? 'Your saved totals remain available while the export is prepared.'
                : 'A full import requires a ListenBrainz token.'}
            </p>
          )}
          <div className="lb-stats">
            {Object.entries({
              plays: 'Total plays',
              tracks: 'Unique tracks',
              artists: 'Unique artists',
              missing: 'Missing tracks',
            }).map(([key, label]) => (
              <div key={key} className="panel">
                <small className="muted">{label}</small>
                <strong>{stats[key].toLocaleString()}</strong>
              </div>
            ))}
          </div>
          <div className="actions">
            {Object.entries(tabs).map(([key, name]) => (
              <button
                key={key}
                aria-pressed={view === key}
                className={view === key ? 'primary' : ''}
                onClick={() => {
                  setView(key);
                  setFocus(undefined);
                  setOffset(0);
                  setStatus('');
                }}
              >
                {name}
              </button>
            ))}
          </div>
          {focus && (
            <div className="actions">
              <button
                onClick={() => {
                  setFocus(undefined);
                  setOffset(0);
                }}
              >
                {[focus.artist, focus.album].filter(Boolean).join(' · ')} ×
              </button>
            </div>
          )}
          <div className="lb-filters" onChange={() => setOffset(0)}>
            <input
              type="search"
              aria-label="Search history"
              maxLength={200}
              placeholder="Search artist, album or track"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <select aria-label="Date range" value={range} onChange={(e) => setRange(e.target.value)}>
              {[
                ['all', 'All time'],
                ['1', 'Today'],
                ['7', 'Last 7 days'],
                ['30', 'Last 30 days'],
                ['90', 'Last 90 days'],
                ['year', 'This year'],
                ['previous', 'Last year'],
                ['custom', 'Custom dates'],
              ].map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            {range === 'custom' && (
              <>
                <label>
                  From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
                </label>
                <label>
                  Through <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
                </label>
              </>
            )}
            {view !== 'missing' && (
              <select aria-label="Library status" value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="">All statuses</option>
                {['library', 'missing', 'ignored', 'unidentified'].map((s) => (
                  <option key={s} value={s}>
                    {labels[s]}
                  </option>
                ))}
              </select>
            )}
            {view !== 'recent' && (
              <select aria-label="Sort history" value={order} onChange={(e) => setOrder(e.target.value)}>
                <option value="most">Most played</option>
                <option value="least">Least played</option>
                <option value="last">Recently played</option>
                <option value="first">First listened</option>
              </select>
            )}
          </div>
        </>
      )}
      {error && <ErrorNotice error={error} />}
      {notice && <p role="status">{notice}</p>}
      {busy ? (
        <p role="status">Loading listening history…</p>
      ) : (
        !error &&
        stats && (
          <section className="panel">
            <div className="panel-head">
              <h2>
                {tabs[view as keyof typeof tabs]} · {data.total.toLocaleString()}
              </h2>
              {data.total > data.page_size && (
                <div className="actions">
                  <button disabled={!offset} onClick={() => setOffset(offset - data.page_size)}>
                    Previous
                  </button>
                  <span>
                    {offset + 1}–{offset + data.rows.length}
                  </span>
                  <button
                    disabled={offset + data.page_size >= data.total}
                    onClick={() => setOffset(offset + data.page_size)}
                  >
                    Next
                  </button>
                </div>
              )}
            </div>
            {!data.total && (
              <p>{!data.indexed ? 'Waiting for the next ListenBrainz sync.' : 'No plays match these filters.'}</p>
            )}
            {data.rows.map((r: any, i: number) => {
              const grouped = view === 'albums' || view === 'missing',
                artist = view === 'artists',
                unowned = r.status === 'missing' || r.missing > 0;
              return (
                <article className="lb-row" key={JSON.stringify([r.artist, r.album, r.title, r.stamp, i])}>
                  {artist ? <strong className="lb-rank">{offset + i + 1}</strong> : <AlbumCover src={r.artwork} />}
                  <div>
                    {artist || grouped ? (
                      <button className="link" onClick={() => drill(r)}>
                        {artist ? r.artist : r.album}
                      </button>
                    ) : (
                      <strong>{r.title}</strong>
                    )}
                    {!artist && (
                      <div className="muted">
                        {r.artist}
                        {!grouped && r.album ? ' · ' + r.album : ''}
                      </div>
                    )}
                    <small>
                      {grouped || artist ? count(r.track_count, 'track') + ' · ' : ''}
                      {artist || r.status === 'mixed' ? r.missing + ' missing' : labels[r.status]}
                    </small>
                  </div>
                  <div>
                    {r.stamp ? (
                      <time>{new Date(r.stamp * 1000).toLocaleString()}</time>
                    ) : (
                      <>
                        <strong>{count(r.plays, 'play')}</strong>
                        <div className="muted">
                          <small>
                            {date(r.first)}
                            {r.first !== r.last ? ' – ' + date(r.last) : ''}
                          </small>
                        </div>
                      </>
                    )}
                  </div>
                  {!artist && (
                    <div className="actions">
                      {r.plex_url && (
                        <a href={r.plex_url} target="_blank" rel="noreferrer">
                          Open in Plex ↗
                        </a>
                      )}
                      {unowned && r.album && (
                        <>
                          {r.availability === 'Not Available' &&
                          user?.lidarr_enabled !== false &&
                          (user?.admin || user?.can_request) ? (
                            <button onClick={() => setAlbum({ artist: r.artist, album: r.album, title: r.title })}>
                              Request Album
                            </button>
                          ) : (
                            <small>{r.availability}</small>
                          )}
                          {user?.admin && (
                            <button disabled={saving} onClick={() => setLink(r)}>
                              Link to Library
                            </button>
                          )}
                          <button disabled={saving} onClick={() => act(r)}>
                            Ignore Album
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </section>
        )
      )}
      {album && <AddLidarrAlbum track={album} onClose={() => setAlbum(null)} />}
      {link && (
        <LibraryLink
          row={link}
          close={() => setLink(null)}
          submit={(target) => {
            setLink(null);
            void act(link, target);
          }}
        />
      )}
    </div>
  );
}

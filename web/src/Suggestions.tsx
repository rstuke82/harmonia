import RefreshRecommendations from './RefreshRecommendations';
import { useState, useEffect } from 'react';
import { request, savedPath } from './api';
import { useAccount } from './Auth';
import AlbumCover, { CoverStatus } from './AlbumCover';
import { ActionMenu } from './Controls';
import ErrorNotice from './ErrorNotice';
import ActionFeedback, { recordAction } from './ActionFeedback';

const listened = 'Albums listened to but not in your library';
const path = '/api/discover/suggestions';
export default function Suggestions({
  onRequest,
  onLink,
}: {
  onRequest: (a: any) => void;
  onLink: (a: any, submit: (target: any) => void) => void;
}) {
  const user = useAccount(),
    [data, setData] = useState<any>(null),
    [error, fail] = useState(''),
    [limits, setLimits] = useState<Record<string, number>>({}),
    [notice, say] = useState(''),
    [hidden, setHidden] = useState<Record<string, boolean>>({}),
    [minimum, setMinimum] = useState(1);
  const identity = (a: any) => a.history_key || JSON.stringify([a.artist, a.album]);
  function dismiss(a: any, value: boolean) {
    setHidden((old) => ({ ...old, [identity(a)]: value }));
  }
  function link(a: any) {
    onLink(a, async (target) => {
      dismiss(a, true);
      try {
        await request('/api/discover/album-link', {
          method: 'PUT',
          body: JSON.stringify({ artist: a.artist, album: a.album, album_id: target.library_album_id }),
        });
        recordAction({ artist: a.artist, album: a.album }, { message: 'Linked to library.' });
        say(a.album + ' linked to library.');
      } catch (e: any) {
        dismiss(a, false);
        fail(e.message);
      }
    });
  }
  useEffect(() => {
    let active = true,
      seq = 0;
    async function load() {
      const id = ++seq;
      try {
        const next = await request<any>(path);
        if (active && id === seq) {
          setData(next);
          fail('');
        }
      } catch (e: any) {
        if (active && id === seq) fail(e.message);
      }
    }
    const reload = (e: Event) => {
      if (savedPath((e as CustomEvent).detail.path) === path) void load();
    };
    const requested = (e: Event) => {
      const target = (e as CustomEvent).detail;
      if (!target?.album_id) return;
      setData(
        (prev: any) =>
          prev && {
            ...prev,
            rows: prev.rows.map((a: any) =>
              a.album_id === target.album_id || (target.album && a.album === target.album && a.artist === target.artist)
                ? { ...a, requestable: false, availability: 'Requested' }
                : a,
            ),
          },
      );
    };
    const changed = (e: Event) => {
      if (
        ['/api/requests-user/add', '/api/lidarr/add', '/api/lidarr/search-existing'].includes(
          (e as CustomEvent).detail.path,
        )
      )
        return;
      if (/^\/api\/(library|requests-user|lidarr|discover)/.test((e as CustomEvent).detail.path)) void load();
    };
    void load();
    window.addEventListener('lidarr-requested', requested);
    window.addEventListener('saved-data-changed', changed);
    window.addEventListener('saved-view-updated', reload);
    return () => {
      active = false;
      window.removeEventListener('saved-view-updated', reload);
      window.removeEventListener('lidarr-requested', requested);
      window.removeEventListener('saved-data-changed', changed);
    };
  }, [user?.id]);
  async function hide(a: any, artist = false) {
    if (!artist) dismiss(a, true);
    try {
      await request('/api/discover/blocked-' + (artist ? 'artists' : 'albums'), {
        method: 'POST',
        body: JSON.stringify(
          artist
            ? { name: a.artist, mbid: a.artist_mbid || '' }
            : { artist: a.artist, album: a.album, mbid: a.mbid || '' },
        ),
      });
      setData((d: any) => ({ ...d, rows: d.rows.filter((r: any) => (artist ? r.artist !== a.artist : r !== a)) }));
      say('Hidden from Discover. Manage exclusions in Blocklist.');
    } catch (e: any) {
      if (!artist) dismiss(a, false);
      fail(e.message);
    }
  }
  return (
    <>
      {error && <ErrorNotice error={error} />}
      {notice && <p role="status">{notice}</p>}
      {!data && !error && <p role="status">Loading saved recommendations…</p>}
      {data && (
        <div className="panel-head">
          <p className="muted">
            {data.updated_at
              ? 'Updated ' + new Date(data.updated_at * 1000).toLocaleString()
              : 'Recommendations will appear after Refresh Discover runs.'}
          </p>
          {user?.admin && <RefreshRecommendations />}
          {user?.admin && <a href="#settings/tasks">Jobs &amp; Cache →</a>}
        </div>
      )}
      {data?.updated_at && !data.rows.length && <p>No new albums match your preferences.</p>}
      {data?.listening?.plays > 0 && (
        <details className="panel">
          <summary>My listening trends · {data.listening.plays.toLocaleString()} plays · ListenBrainz</summary>
          <div className="form-grid">
            {['artists', 'albums', 'tracks'].map((k) => (
              <div key={k}>
                <h3>Top {k}</h3>
                <ol>
                  {data.listening[k].map(([name, count]: [string, number]) => (
                    <li key={name}>
                      {name} · {count.toLocaleString()}
                    </li>
                  ))}
                </ol>
              </div>
            ))}
          </div>
        </details>
      )}
      {['Recommended for you', 'New releases', 'Trending now', listened, 'Explore new artists'].map((section) => {
        const rows =
            data?.rows.filter(
              (a: any) => a.section === section && !hidden[identity(a)] && (section !== listened || a.plays >= minimum),
            ) || [],
          limit = limits[section] || 6;
        return rows.length || (section === listened && data && (data.listening || user?.admin)) ? (
          <section key={section}>
            <div className="panel-head">
              <h2>{section}</h2>
              {section === listened && data.listening && (
                <>
                  <label>
                    Minimum plays{' '}
                    <select value={minimum} onChange={(e) => setMinimum(Number(e.target.value))}>
                      {[1, 2, 3, 5, 10, 25, 50].map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </label>
                  <a href="#listening/missing">View all</a>
                  <RefreshRecommendations history />
                </>
              )}
              {rows.length > 6 && (
                <button onClick={() => setLimits({ ...limits, [section]: limit >= rows.length ? 6 : limit + 6 })}>
                  {limit >= rows.length ? 'Show fewer' : 'Show more'}
                </button>
              )}
            </div>
            {section === listened && data.listening?.total_tracks != null && (
              <p className="muted">
                {data.listening.plays.toLocaleString()} plays · {data.listening.total_tracks} tracks ·{' '}
                {data.listening.matched} matched · {data.listening.missing} missing · {data.listening.ignored} ignored ·{' '}
                {data.listening.unidentified} without album · {data.listening.other} other · {rows.length} albums shown
              </p>
            )}
            {section === listened && (
              <p className="muted">
                {!data.listening ? (
                  <a href="#settings/listenbrainz">Connect ListenBrainz in Services</a>
                ) : data.listening.deferred ? (
                  'Showing recent listens. ListenBrainz could not provide full history. Harmonia will retry next sync.'
                ) : data.listening.pending ? (
                  'Full history export pending. The next sync will check again.'
                ) : !data.listening.updated ? (
                  'Waiting for the first ListenBrainz sync.'
                ) : (
                  (data.listening.full ? 'Full history' : 'Recent history') +
                  ' · Updated ' +
                  new Date(data.listening.updated * 1000).toLocaleString() +
                  (rows.length
                    ? ' · Most played first'
                    : minimum > 1
                      ? ' · No albums meet this minimum.'
                      : ' · No missing albums found. Check that library scans are current.')
                )}
              </p>
            )}
            <div className="discover-grid suggestion-grid">
              {rows.slice(0, limit).map((a: any) => (
                <article className="panel album-card" key={a.history_key}>
                  <AlbumCover src={a.artwork} alternatives={a.covers}>
                    <CoverStatus row={a} />
                  </AlbumCover>
                  <h3>{a.album}</h3>
                  <p>{a.artist}</p>
                  <div className="suggestion-info">
                    {section === 'New releases' && a.released && <time dateTime={a.released}>{a.released}</time>}
                    {section === listened ? (
                      <>
                        <details>
                          <summary>
                            <strong>
                              {a.plays} {a.plays === 1 ? 'play' : 'plays'} · {a.missing_tracks} missing{' '}
                              {a.missing_tracks === 1 ? 'track' : 'tracks'}
                            </strong>
                          </summary>
                          <ul>
                            {a.tracks?.map((t: string, i: number) => (
                              <li key={i}>{t}</li>
                            ))}
                          </ul>
                        </details>
                        <small className="muted">
                          First listened {new Date(a.first * 1000).toLocaleDateString()}
                          <br />
                          Last listened {new Date(a.last * 1000).toLocaleDateString()}
                        </small>
                      </>
                    ) : (
                      <small className="muted">{a.recommendation_reason}</small>
                    )}
                    <small className="suggestion-source">
                      {[a.seed && data.source, a.provider].filter(Boolean).join(' · ')}
                    </small>
                  </div>
                  <div className={section === listened ? 'actions listening-actions' : 'actions'}>
                    {section === listened && user?.admin && <button onClick={() => link(a)}>Link to Library</button>}
                    {a.requestable ? (
                      <button
                        disabled={user?.lidarr_enabled === false || (!user?.can_request && !user?.admin)}
                        onClick={() => onRequest({ title: a.top_song || '', artist: a.artist, album: a.album })}
                      >
                        Request Album
                      </button>
                    ) : (
                      <span>{a.availability}</span>
                    )}
                    {section === listened ? (
                      <button className="ignore-listened" onClick={() => hide(a)}>
                        Ignore album
                      </button>
                    ) : (
                      <ActionMenu label={'Actions for ' + a.album}>
                        <button onClick={() => hide(a)}>Not interested</button>
                        <button onClick={() => hide(a, true)}>Don’t recommend this artist</button>
                        {user?.admin && <button onClick={() => link(a)}>Already owned · Link to Library</button>}
                      </ActionMenu>
                    )}
                  </div>
                  <div className="suggestion-feedback">
                    <ActionFeedback track={{ artist: a.artist, album: a.album }} />
                  </div>
                </article>
              ))}
            </div>
          </section>
        ) : null;
      })}
    </>
  );
}

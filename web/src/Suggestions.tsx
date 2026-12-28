import RefreshRecommendations from './RefreshRecommendations';
import ListeningStats from './ListeningStats';
import { useState, useEffect } from 'react';
import { request, savedPath } from './api';
import { useAccount } from './Auth';
import AlbumCover, { CoverStatus } from './AlbumCover';
import { ActionMenu } from './Controls';
import ErrorNotice from './ErrorNotice';
import ActionFeedback from './ActionFeedback';

const path = '/api/discover/suggestions';
export default function Suggestions({ onRequest, onLink }: { onRequest: (a: any) => void; onLink: (a: any) => void }) {
  const user = useAccount(),
    [data, setData] = useState<any>(null),
    [error, fail] = useState(''),
    [limits, setLimits] = useState<Record<string, number>>({}),
    [notice, say] = useState('');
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
    const changed = (e: Event) => {
      if (/^\/api\/(library|requests-user|lidarr|discover)/.test((e as CustomEvent).detail.path)) void load();
    };
    void load();
    window.addEventListener('saved-data-changed', changed);
    window.addEventListener('saved-view-updated', reload);
    return () => {
      active = false;
      window.removeEventListener('saved-view-updated', reload);
      window.removeEventListener('saved-data-changed', changed);
    };
  }, [user?.id]);
  async function hide(a: any, artist = false) {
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
              ? (data.source
                  ? data.source + ' · ' + data.plays.toLocaleString() + ' music plays'
                  : 'No mapped music plays') +
                ' · Updated ' +
                new Date(data.updated_at * 1000).toLocaleString()
              : 'Recommendations will appear after Refresh Discover runs.'}
          </p>
          {user?.admin && <RefreshRecommendations />}
          {user?.admin && <a href="#settings/tasks">Jobs &amp; Cache →</a>}
        </div>
      )}
      {data && <ListeningStats stats={data.stats} />}
      {data?.updated_at && !data.rows.length && <p>No new albums match your preferences.</p>}
      {['Recommended for you', 'New releases', 'Explore new artists', 'Trending now'].map((section) => {
        const rows = data?.rows.filter((a: any) => a.section === section) || [],
          limit = limits[section] || 6;
        return rows.length ? (
          <section key={section}>
            <div className="panel-head">
              <h2>{section}</h2>
              {rows.length > 6 && (
                <button onClick={() => setLimits({ ...limits, [section]: limit >= rows.length ? 6 : limit + 6 })}>
                  {limit >= rows.length ? 'Show fewer' : 'Show more'}
                </button>
              )}
            </div>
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
                    <small className="muted">{a.recommendation_reason}</small>
                    <small className="suggestion-source">
                      {[a.seed && data.source, a.provider].filter(Boolean).join(' · ')}
                    </small>
                  </div>
                  <div className="actions">
                    {a.requestable ? (
                      <button
                        disabled={user?.lidarr_enabled === false || (!user?.can_request && !user?.admin)}
                        onClick={() => onRequest({ title: '', artist: a.artist, album: a.album })}
                      >
                        Request Album
                      </button>
                    ) : (
                      <span>{a.availability}</span>
                    )}
                    <ActionMenu label={'Actions for ' + a.album}>
                      <button onClick={() => hide(a)}>Not interested</button>
                      <button onClick={() => hide(a, true)}>Don’t recommend this artist</button>
                      {user?.admin && <button onClick={() => onLink(a)}>Already owned · Link to Library</button>}
                    </ActionMenu>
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

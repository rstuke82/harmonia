import { AddLidarrAlbum } from './Lidarr';
import { useAccount } from './Auth';
import ErrorNotice from './ErrorNotice';
import { usePageState } from './Navigation';
import { useEffect, useState } from 'react';
import { trackLink } from './Controls';
import { api } from './api';
export default function SearchPage({ initialQuery }: { initialQuery?: string }) {
  const account = useAccount(),
    canRequest = account?.lidarr_enabled !== false && !!(account?.admin || account?.can_request);
  const [albumSearch, setAlbumSearch] = useState<string | null>(null);
  const [query, setQuery] = usePageState('search-query', initialQuery || ''),
    [result, setResult] = useState<any>(null),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(false);
  useEffect(() => {
    if (initialQuery !== undefined) setQuery(initialQuery);
  }, [initialQuery]);
  useEffect(() => {
    let alive = true;
    setError('');
    setResult(null);
    setLoading(!!query.trim());
    if (!query.trim()) return;
    const timer = setTimeout(async () => {
      try {
        const rows = await api.search(query.trim());
        if (alive) setResult(rows);
      } catch (e: any) {
        if (alive) setError(e.message);
      } finally {
        if (alive) setLoading(false);
      }
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [query]);
  return (
    <>
      {albumSearch !== null && (
        <AddLidarrAlbum
          track={{ title: '', artist: '', album: '' }}
          searchQuery={albumSearch}
          onClose={() => setAlbumSearch(null)}
        />
      )}
      <section className="panel search-page">
        <h1>Search results{query ? ` for “${query}”` : ''}</h1>
        <p className="muted">Enter any artist, album, or song name. Words can be in any order.</p>
        <button
          disabled={!query.trim() || !canRequest}
          title={
            !canRequest
              ? account?.lidarr_enabled === false
                ? 'Lidarr is disabled'
                : 'Album requests are disabled for your account'
              : undefined
          }
          onClick={() => setAlbumSearch(query.trim())}
        >
          Find albums to request
        </button>
        {error && <ErrorNotice error={error} />}
        {loading && <p role="status">Searching…</p>}
        {!query.trim() && <p>Enter a name to find playlists or tracks across your collection.</p>}
        {result && (
          <>
            <h2>Artists ({result.artists?.length || 0})</h2>
            {result.artists?.map((a: any) => (
              <p key={a.id}>
                <a href={'#library/artist/' + encodeURIComponent(a.id)}>{a.name}</a>
              </p>
            ))}
            <h2>Playlists ({result.playlists.length})</h2>
            {result.playlists.map((p: any) => (
              <p key={p.key}>
                <a href={`#playlist/${encodeURIComponent(p.key)}`}>{p.name}</a>
              </p>
            ))}
            <h2>Tracks ({result.track_count})</h2>
            {result.track_count > 200 && (
              <p className="muted">Showing the first 200 tracks. Refine your search to narrow the results.</p>
            )}
            {result.tracks.map((t: any, i: number) => (
              <article className="search-result" key={i}>
                <a className="track-title" href={trackLink(t)}>
                  {t.title}
                </a>
                <p>
                  {t.artist}
                  {t.album ? ` · ${t.album}` : ''} ·{' '}
                  <a href={`#playlist/${encodeURIComponent(t.playlist_key)}`}>{t.playlist_name}</a>
                </p>
              </article>
            ))}
            <h2>Plex inventory</h2>
            <p className="muted">
              Last scan:{' '}
              {result.inventory_checked_at?.plex
                ? new Date(result.inventory_checked_at.plex * 1000).toLocaleString()
                : 'Not scanned'}
            </p>
            {result.plex_tracks?.map((t: any) => (
              <p key={t.plex_id}>
                <a href={'#library/album/' + encodeURIComponent('plex:' + t.plex_album_id)}>
                  {t.title} — {t.artist} · {t.album}
                </a>{' '}
                · Available at last scan
              </p>
            ))}
            <h2>Albums in Lidarr</h2>
            <p className="muted">
              Last scan:{' '}
              {result.inventory_checked_at?.lidarr
                ? new Date(result.inventory_checked_at.lidarr * 1000).toLocaleString()
                : 'Not scanned'}
            </p>
            {result.lidarr_albums?.map((a: any) => (
              <p key={a.id}>
                <a href={'#library/album/' + encodeURIComponent(a.album_id)}>
                  {a.artist} — {a.title}
                </a>{' '}
                · Managed at last scan
              </p>
            ))}
            {!result.artists?.length &&
              !result.playlists.length &&
              !result.track_count &&
              !result.plex_tracks?.length &&
              !result.lidarr_albums?.length && (
                <div className="empty-state">
                  <p>No results for “{query}”. Try another name or artist.</p>
                  <button onClick={() => setQuery('')}>Clear Search</button>
                </div>
              )}
          </>
        )}
      </section>
    </>
  );
}

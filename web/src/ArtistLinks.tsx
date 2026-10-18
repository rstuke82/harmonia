import { useEffect, useState } from 'react';
import { request } from './api';
import ErrorNotice from './ErrorNotice';
import Modal from './Modal';

type Provider = 'musicbrainz' | 'apple' | 'spotify' | 'plex';
const providerName: Record<Provider, string> = {
  musicbrainz: 'MusicBrainz',
  apple: 'Apple Music',
  spotify: 'Spotify',
  plex: 'Plex',
};

export default function ArtistLinks({
  artist,
  initialProvider = 'musicbrainz',
  onClose,
  onSaved,
}: {
  artist: any;
  initialProvider?: Provider;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [data, setData] = useState<any>(null),
    [provider, setProvider] = useState<Provider>(initialProvider),
    [query, setQuery] = useState(artist.name),
    [rows, setRows] = useState<any[]>([]),
    [searched, setSearched] = useState(false),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    request('/api/library/artists/' + artist.id + '/links')
      .then(setData)
      .catch((e) => setError(e.message));
  }, [artist.id]);
  function selectProvider(value: Provider) {
    if (busy) return;
    setProvider(value);
    setRows([]);
    setSearched(false);
    setError('');
  }
  async function search() {
    if (busy) return;
    setBusy(true);
    setSearched(false);
    try {
      setRows(
        await request(`/api/library/artists/${artist.id}/links/${provider}/search`, {
          method: 'POST',
          body: JSON.stringify({ query }),
        }),
      );
      setSearched(true);
      setError('');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function choose(row: any) {
    if (busy) return;
    setBusy(true);
    try {
      const value = provider === 'musicbrainz' ? row.id : provider === 'apple' ? String(row.artistId) : row.id,
        url =
          provider === 'apple' ? row.artistLinkUrl || row.artistViewUrl || '' : provider === 'spotify' ? row.url : '';
      setData(
        await request('/api/library/artists/' + artist.id + '/links', {
          method: 'PUT',
          body: JSON.stringify({ provider, value, url }),
        }),
      );
      setRows([]);
      setSearched(false);
      onSaved();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function remove(which: Provider) {
    if (busy) return;
    setBusy(true);
    try {
      setData(await request(`/api/library/artists/${artist.id}/links/${which}`, { method: 'DELETE' }));
      onSaved();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal onClose={() => !busy && onClose()} busy={busy}>
      <section
        className="modal match-dialog artist-links-modal service-links-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="artist-links-title"
      >
        <div className="modal-header">
          <div>
            <h2 id="artist-links-title">Manage Artist Links</h2>
            <p>{artist.name}</p>
          </div>
          <button disabled={busy} onClick={onClose}>
            Close
          </button>
        </div>
        <div className="modal-body">
          {error && <ErrorNotice error={error} />}
          <section className="link-provider">
            <div>
              <strong>Plex</strong>
              <p>
                {data?.plex_artist_id ? (
                  <>
                    {data.plex_url ? (
                      <a href={data.plex_url} target="_blank" rel="noreferrer">
                        {data.plex_artist_name || `Artist ${data.plex_artist_id}`} ↗
                      </a>
                    ) : (
                      <span>{data.plex_artist_name || `Artist ${data.plex_artist_id}`}</span>
                    )}
                    <small>
                      {data.plex_available ? data.plex_source : 'Saved artist is not in the latest Plex scan'}
                    </small>
                  </>
                ) : (
                  <span className="muted">Not linked</span>
                )}
              </p>
            </div>
            <div className="actions">
              <button disabled={busy} onClick={() => selectProvider('plex')}>
                Search / Change
              </button>
              {data?.plex_source === 'Harmonia override' && (
                <button disabled={busy} onClick={() => remove('plex')}>
                  Use Automatic Link
                </button>
              )}
            </div>
          </section>
          <section className="link-provider">
            <div>
              <strong>MusicBrainz</strong>
              <p>
                {data?.musicbrainz_id ? (
                  <>
                    <a href={'https://musicbrainz.org/artist/' + data.musicbrainz_id} target="_blank" rel="noreferrer">
                      {data.musicbrainz_id} ↗
                    </a>
                    <small>Identity from {data.musicbrainz_source}</small>
                  </>
                ) : (
                  <span className="muted">Not linked</span>
                )}
              </p>
            </div>
            <div className="actions">
              <button disabled={busy} onClick={() => selectProvider('musicbrainz')}>
                Search / Change
              </button>
              {data?.musicbrainz_source === 'Harmonia override' && (
                <button disabled={busy} onClick={() => remove('musicbrainz')}>
                  Use Lidarr Link
                </button>
              )}
            </div>
          </section>
          <section className="link-provider">
            <div>
              <strong>Apple Music / iTunes</strong>
              <p>
                {data?.itunes_id ? (
                  <a href={data.itunes_url || '#'} target="_blank" rel="noreferrer">
                    Artist {data.itunes_id} ↗
                  </a>
                ) : (
                  <span className="muted">Not linked</span>
                )}
              </p>
            </div>
            <div className="actions">
              <button disabled={busy} onClick={() => selectProvider('apple')}>
                Search / Change
              </button>
              {data?.itunes_id && (
                <button disabled={busy} onClick={() => remove('apple')}>
                  Remove
                </button>
              )}
            </div>
          </section>
          <section className="link-provider">
            <div>
              <strong>Spotify</strong>
              <p>
                {data?.spotify_url ? (
                  <a href={data.spotify_url} target="_blank" rel="noreferrer">
                    Open linked artist ↗
                  </a>
                ) : (
                  <span className="muted">Not linked</span>
                )}
              </p>
            </div>
            <div className="actions">
              <button disabled={busy} onClick={() => selectProvider('spotify')}>
                Search / Change
              </button>
              {data?.spotify_url && (
                <button disabled={busy} onClick={() => remove('spotify')}>
                  Remove
                </button>
              )}
            </div>
          </section>
          <form
            className="artist-link-search matching-search"
            onSubmit={(e) => {
              e.preventDefault();
              void search();
            }}
          >
            <label>
              Search {providerName[provider]}
              <input disabled={busy} value={query} onChange={(e) => setQuery(e.target.value)} />
            </label>
            <button disabled={busy || !query.trim()}>{busy ? 'Searching…' : 'Search'}</button>
          </form>
          {searched && !rows.length && (
            <p className="muted">
              {provider === 'spotify'
                ? 'No Spotify artist link was found through MusicBrainz. Review the MusicBrainz artist link and try again.'
                : provider === 'plex'
                  ? 'No matching artist was found in the latest Plex music-library scan.'
                  : `No ${providerName[provider]} artists matched this search.`}
            </p>
          )}
          <div className="artist-link-results">
            {rows.map((row: any) => (
              <button disabled={busy} key={row.id || row.artistId} onClick={() => choose(row)}>
                <strong>{row.name || row.artistName}</strong>
                <small>
                  {provider === 'musicbrainz'
                    ? [row.type, row.country, row.disambiguation].filter(Boolean).join(' · ')
                    : provider === 'apple'
                      ? row.primaryGenreName || 'Apple Music artist'
                      : provider === 'plex'
                        ? `${row.album_count} albums · ${row.track_count} tracks${row.match_score < 100 ? ` · ${row.match_score}% name match` : ''}`
                        : [row.country, row.disambiguation, 'Spotify artist'].filter(Boolean).join(' · ')}
                </small>
                <span>Select</span>
              </button>
            ))}
          </div>
        </div>
      </section>
    </Modal>
  );
}

import { useEffect, useState } from 'react';
import { request } from './api';
import ErrorNotice from './ErrorNotice';
import Modal from './Modal';
import { FilterMenu, SortMenu, FilterChips, filterMatches, Icon } from './Controls';

function jobNotice(job: any) {
  window.dispatchEvent(new CustomEvent('jobs-refresh'));
  return `Queued. Follow progress in Activity (${job.id.slice(0, 8)}).`;
}
export function LocalLibrarySettings() {
  const [value, setValue] = useState<any>(null),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    request('/api/settings/local-library')
      .then(setValue)
      .catch((e) => setError(e.message));
  }, []);
  async function save() {
    setBusy(true);
    setError('');
    try {
      setValue(await request('/api/settings/local-library', { method: 'PUT', body: JSON.stringify(value) }));
      setMessage('Saved. Run a local scan to update the library.');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel settings-panel">
      <h2>Local Music Library</h2>
      <p>
        Scan audio files and reconcile MusicBrainz identities. Scanning is read-only: no tags, folders, or files are
        changed.
      </p>
      {error && <ErrorNotice error={error} />}
      {!value && !error && <p>Loading settings…</p>}
      {value && (
        <fieldset disabled={busy} className="lidarr-fields">
          <label className="playlist-choice">
            <input
              type="checkbox"
              checked={value.enabled}
              onChange={(e) => setValue({ ...value, enabled: e.target.checked })}
            />
            Use local files for Library
          </label>
          <label className="playlist-choice">
            <input
              type="checkbox"
              checked={value.itunes_enrichment ?? true}
              onChange={(e) => setValue({ ...value, itunes_enrichment: e.target.checked })}
            />
            Use iTunes for supplemental metadata when refreshing artists
          </label>
          <p>
            Mount your music folder into the container as read-only, for example <code>/music</code>. Enter the
            container path below. If Plex sees the same files at another path, supply that path too.
          </p>
          {value.roots.map((r: any, i: number) => (
            <div className="form-grid" key={i}>
              <label>
                Music folder
                <input
                  value={r.path}
                  placeholder="/music"
                  onChange={(e) =>
                    setValue({
                      ...value,
                      roots: value.roots.map((v: any, n: number) => (n === i ? { ...v, path: e.target.value } : v)),
                    })
                  }
                />
              </label>
              <label>
                Same folder in Plex (optional)
                <input
                  value={r.plex_path}
                  placeholder="/data/media/music"
                  onChange={(e) =>
                    setValue({
                      ...value,
                      roots: value.roots.map((v: any, n: number) =>
                        n === i ? { ...v, plex_path: e.target.value } : v,
                      ),
                    })
                  }
                />
              </label>
              <button onClick={() => setValue({ ...value, roots: value.roots.filter((_: any, n: number) => i !== n) })}>
                Remove Folder
              </button>
            </div>
          ))}
          <div className="actions">
            <button onClick={() => setValue({ ...value, roots: [...value.roots, { path: '', plex_path: '' }] })}>
              Add Music Folder
            </button>
            <button className="primary" onClick={save}>
              Save Changes
            </button>
          </div>
          <p>
            <a href="#settings/musicbrainz">MusicBrainz release preferences →</a> ·{' '}
            <a href="#settings/tasks">Schedule scans in Jobs &amp; Cache →</a>
          </p>
        </fieldset>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}

export default function LocalLibrary() {
  const [data, setData] = useState<any>(null),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [query, setQuery] = useState(''),
    [artist, setArtist] = useState(''),
    [selected, setSelected] = useState(''),
    [attention, setAttention] = useState(false),
    [filters, setFilters] = useState<string[]>([]),
    [sort, setSort] = useState('name:asc'),
    [modal, setModal] = useState<any>(null),
    [id, setId] = useState(''),
    [editions, setEditions] = useState<any[]>([]),
    [busy, setBusy] = useState(false),
    [artistCandidates, setArtistCandidates] = useState<any>({ rows: [], itunes: [] });
  async function load() {
    try {
      const next = await request<any>('/api/library/local');
      setData(next);
      setArtist((key) =>
        key ? next.artists.find((a: any) => a.key === key || a.source_keys.includes(key))?.key || key : '',
      );
      setError('');
    } catch (e: any) {
      setError(e.message);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  async function queue(path: string, body: any = {}) {
    setBusy(true);
    setError('');
    try {
      const j = await request(path, { method: 'POST', body: JSON.stringify(body) });
      setMessage(jobNotice(j));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const album = data?.rows.find((r: any) => r.album_id === selected),
    currentArtist = data?.artists.find((r: any) => r.key === artist);
  const subset = (prefix: string) =>
    filters.filter((v) => v.replace(/^!/, '').startsWith(prefix + ':')).map((v) => v.replace(prefix + ':', ''));
  const [field, direction] = sort.split(':');
  const compare = (a: any, b: any) => {
    const x = a[field] ?? '',
      y = b[field] ?? '';
    return (typeof x === 'number' ? x - y : String(x).localeCompare(String(y))) * (direction === 'desc' ? -1 : 1);
  };
  const rows = (data?.rows || [])
    .filter(
      (r: any) =>
        (!currentArtist || currentArtist.album_ids.includes(r.album_id)) &&
        `${r.artist} ${r.title}`.toLowerCase().includes(query.toLowerCase()) &&
        filterMatches(subset('status'), (f) => r.status === f) &&
        filterMatches(subset('type'), (f) => r.type === f || r.secondary_types.includes(f)),
    )
    .sort(compare);
  const artists = (data?.artists || [])
    .filter(
      (a: any) =>
        a.name.toLowerCase().includes(query.toLowerCase()) &&
        filterMatches(filters, (f) =>
          f === 'Linked to MusicBrainz'
            ? !!a.artist_id
            : f === 'Unlinked artist'
              ? !a.artist_id
              : f === 'Needs Attention'
                ? a.issues > 0
                : false,
        ),
    )
    .sort(compare);
  const releaseTypes = ['Album', 'EP', 'Single', 'Live', 'Compilation', 'Remix', 'Soundtrack'],
    states = ['Available', 'Partial', 'Missing', 'Needs Attention', 'Awaiting Plex', 'Plex scan pending'];
  const labels = Object.fromEntries([
    ...releaseTypes.map((v) => ['type:' + v, v]),
    ...states.map((v) => ['status:' + v, v]),
  ]);
  function openArtist(a: any) {
    setArtist(a.key);
    setSelected('');
    setQuery('');
    setFilters([]);
    setSort('year:asc');
    setAttention(false);
  }
  function back() {
    if (selected) setSelected('');
    else {
      setArtist('');
      setQuery('');
      setFilters([]);
      setSort('name:asc');
    }
  }
  async function releaseOptions() {
    setBusy(true);
    setError('');
    try {
      const result = await request<any>('/api/library/local/releases/' + album.album_id);
      setEditions(result.rows);
      setModal({ kind: 'editions' });
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function saveFolder(folder: string) {
    setBusy(true);
    setError('');
    try {
      await request('/api/library/local/folders/' + folder + '/link', {
        method: 'PUT',
        body: JSON.stringify({ release_id: id.trim() }),
      });
      setModal(null);
      setMessage('Association saved; file tags remain unchanged.');
      setSelected('');
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function candidates(a: any) {
    setArtistCandidates({ rows: [], itunes: [] });
    setId(a.artist_id || '');
    setModal({ kind: 'artist-link', artist: a });
    try {
      setArtistCandidates(await request('/api/library/local/artist-candidates?key=' + encodeURIComponent(a.key)));
    } catch (e: any) {
      setError(e.message);
    }
  }
  return (
    <>
      <section className="panel local-library-header">
        <div className="panel-head">
          <div>
            {(artist || selected) && (
              <button className="small-button" onClick={back}>
                ← {selected ? 'Albums' : 'Artists'}
              </button>
            )}
            <h2>{album?.title || currentArtist?.name || 'Artists'}</h2>
            <p className="muted">
              {currentArtist
                ? `${currentArtist.local_albums} local albums · ${currentArtist.tracks} tracks${currentArtist.genre ? ' · ' + currentArtist.genre : ''}`
                : `${data?.artists.length ?? '…'} artists in your music library`}
            </p>
            {currentArtist && (
              <div className="actions">
                {currentArtist.artist_id ? (
                  <a
                    href={'https://musicbrainz.org/artist/' + currentArtist.artist_id}
                    target="_blank"
                    rel="noreferrer"
                  >
                    MusicBrainz ↗
                  </a>
                ) : (
                  <span className="muted">MusicBrainz artist not linked</span>
                )}
                {currentArtist.itunes_url && (
                  <a href={currentArtist.itunes_url} target="_blank" rel="noreferrer">
                    Apple Music ↗
                  </a>
                )}
                <button className="small-button" onClick={() => candidates(currentArtist)}>
                  {currentArtist.artist_id ? 'Review Artist Link' : 'Link MusicBrainz'}
                </button>
                <button
                  className="small-button"
                  disabled={busy}
                  onClick={() => queue('/api/library/local/artist-metadata', { artist_key: currentArtist.key })}
                >
                  Refresh Metadata
                </button>
              </div>
            )}
          </div>
          <div className="actions">
            <button
              onClick={() => {
                setAttention(!attention);
                setSelected('');
              }}
            >
              Needs Attention · {data?.errors.length || 0}
            </button>
            <button onClick={load} aria-label="Refresh library">
              <Icon name="refresh" />
            </button>
          </div>
        </div>
        {!artist && (
          <div className="actions">
            <button disabled={busy} onClick={() => queue('/api/library/local/scan')}>
              Scan Local Files
            </button>
            <button
              onClick={() => {
                setModal({ kind: 'artist' });
                setId('');
              }}
            >
              Add Artist Catalog
            </button>
            <a href="#settings/local-library">Library Settings</a>
          </div>
        )}
        {message && (
          <p role="status">
            {message} <a href="#activity">View Activity</a>
          </p>
        )}
        {error && <ErrorNotice error={error} />}
        {!data && <p>Loading library…</p>}
        {data && !data.checked_at && <p>Run your first Local Music Library Scan in Settings → Jobs.</p>}
        {!album && !attention && (
          <div className="local-library-toolbar">
            <input
              aria-label={artist ? 'Filter albums' : 'Filter artists'}
              placeholder={artist ? 'Filter albums' : 'Filter artists'}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <FilterMenu
              choices={artist ? [] : ['Linked to MusicBrainz', 'Unlinked artist', 'Needs Attention']}
              groups={
                artist
                  ? [
                      { label: 'Release type', choices: releaseTypes.map((v) => 'type:' + v) },
                      { label: 'Availability', choices: states.map((v) => 'status:' + v) },
                    ]
                  : undefined
              }
              labels={labels}
              value={filters}
              onChange={setFilters}
            />
            <SortMenu
              choices={
                artist
                  ? { 'year:asc': 'Release date', 'title:asc': 'Album' }
                  : { 'name:asc': 'Artist', 'local_albums:desc': 'Local albums', 'tracks:desc': 'Tracks' }
              }
              value={sort}
              onChange={setSort}
            />
          </div>
        )}
        <FilterChips value={filters} onChange={setFilters} labels={labels} />
        {data?.checked_at && (
          <small className="library-scan-time">
            Local files checked {new Date(data.checked_at * 1000).toLocaleString()}
          </small>
        )}
      </section>
      {attention ? (
        <section className="panel">
          {data?.errors.map((r: any) => (
            <article className="missing-row" key={r.id}>
              <div>
                <strong>{r.title}</strong>
                <small>{r.artist}</small>
                <p>{r.reason}</p>
              </div>
              {r.album_id && (
                <button
                  onClick={() => {
                    setSelected(r.album_id);
                    setAttention(false);
                  }}
                >
                  Review
                </button>
              )}
            </article>
          ))}
          {data && !data.errors.length && <p>No issues in the current local inventory.</p>}
        </section>
      ) : album ? (
        <section className="panel">
          <h3>
            {album.artist}
            {album.year ? ` · ${album.year}` : ''}
          </h3>
          <p>
            {album.status} · {album.local_count} local files · {album.plex_count} linked to Plex
            {album.expected_tracks ? ` · ${album.expected_tracks} tracks on selected edition` : ''}
          </p>
          <p>{album.reason}</p>
          <div className="actions">
            {!album.album_id.startsWith('unidentified:') && (
              <>
                <a href={'https://musicbrainz.org/release-group/' + album.album_id} target="_blank" rel="noreferrer">
                  MusicBrainz ↗
                </a>
                <button disabled={busy} onClick={releaseOptions}>
                  Review Editions
                </button>
              </>
            )}
            {[...new Set<string>(album.tracks.map((t: any) => t.folder_id))].map((folder) => (
              <button
                key={folder}
                onClick={() => {
                  setModal({ kind: 'folder', folder });
                  setId('');
                }}
              >
                Link MusicBrainz Edition
              </button>
            ))}
            {album.release_ids.map((rid: string) => (
              <button
                key={rid}
                disabled={busy}
                onClick={() => queue('/api/library/local/catalog', { release_id: rid })}
              >
                Load Edition Metadata · {rid.slice(0, 8)}
              </button>
            ))}
          </div>
          {album.tracks.map((t: any) => (
            <article className="missing-row" key={t.id}>
              <div className="grow">
                <strong>
                  {t.track_number}. {t.title}
                </strong>
                <small>
                  {t.format} · {t.bitrate ? Math.round(t.bitrate / 1000) + ' kbps' : 'Bitrate unknown'} ·{' '}
                  {t.link ? 'Linked to Plex' : 'Not confirmed in Plex'}
                </small>
                <small>{t.file}</small>
              </div>
              <button
                onClick={() => {
                  setModal({ kind: 'track', track: t });
                  setId('');
                }}
              >
                Review Recording
              </button>
            </article>
          ))}
        </section>
      ) : !artist ? (
        <section className="panel artist-list">
          {artists.map((a: any) => (
            <article className="artist-list-row" key={a.key}>
              <span className="artist-monogram" aria-hidden="true">
                {a.name.slice(0, 1)}
              </span>
              <div className="artist-list-name">
                <button onClick={() => openArtist(a)}>{a.name}</button>
                <small>
                  {a.local_albums} local albums · {a.tracks} tracks{a.genre ? ' · ' + a.genre : ''}
                </small>
              </div>
              <span className="artist-list-status">{a.artist_id ? 'MusicBrainz linked' : 'Identity needs review'}</span>
              <div className="artist-list-links">
                {a.artist_id && (
                  <a
                    href={'https://musicbrainz.org/artist/' + a.artist_id}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={'Open ' + a.name + ' in MusicBrainz'}
                  >
                    MusicBrainz ↗
                  </a>
                )}
                <button className="small-button" onClick={() => candidates(a)}>
                  {a.artist_id ? 'Review Link' : 'Link MusicBrainz'}
                </button>
                <button className="small-button" onClick={() => openArtist(a)}>
                  View Albums →
                </button>
              </div>
            </article>
          ))}
          {data && !artists.length && <p>No artists match this view.</p>}
        </section>
      ) : (
        <div className="discover-grid library-album-grid">
          {rows.map((r: any) => (
            <article className="panel album-card" key={r.album_id}>
              <button className="album-open" onClick={() => setSelected(r.album_id)}>
                {!r.album_id.startsWith('unidentified:') || r.itunes_artwork ? (
                  <img
                    src={r.itunes_artwork || 'https://coverartarchive.org/release-group/' + r.album_id + '/front-250'}
                    alt=""
                    loading="lazy"
                    onError={(e) => {
                      e.currentTarget.style.visibility = 'hidden';
                    }}
                  />
                ) : (
                  <div className="album-art-placeholder">♫</div>
                )}
                <h3>{r.title}</h3>
              </button>
              {r.year && (
                <p>
                  {r.year}
                  {r.year_source === 'iTunes' ? ' · iTunes date' : ''}
                </p>
              )}
              <p>
                {r.status}
                {r.local_count > 0 ? ` · ${r.local_count} files` : ''}
              </p>
              {r.itunes_url && (
                <a href={r.itunes_url} target="_blank" rel="noreferrer">
                  View on Apple Music ↗
                </a>
              )}
            </article>
          ))}
          {data && !rows.length && <p>No albums match this view.</p>}
        </div>
      )}
      {modal && (
        <Modal onClose={() => setModal(null)} busy={busy}>
          <section className="modal" role="dialog" aria-modal="true" aria-label="MusicBrainz association">
            <div className="modal-header">
              <h2>
                {modal.kind === 'artist-link'
                  ? 'Link ' + modal.artist.name
                  : modal.kind === 'artist'
                    ? 'Add Artist Catalog'
                    : modal.kind === 'editions'
                      ? 'Release Editions'
                      : modal.kind === 'track'
                        ? 'Review Recording'
                        : 'Link Album Edition'}
              </h2>
              <button disabled={busy} onClick={() => setModal(null)}>
                Close
              </button>
            </div>
            <div className="modal-body">
              {error && <ErrorNotice error={error} />}
              {message && <p role="status">{message}</p>}
              {modal.kind === 'artist-link' ? (
                <>
                  <p>
                    MusicBrainz identifies this artist. iTunes only supplies supplemental artwork, genre, and display
                    dates. Your files remain unchanged.
                  </p>
                  <div className="actions">
                    <button
                      disabled={busy}
                      onClick={() => queue('/api/library/local/artist-metadata', { artist_key: modal.artist.key })}
                    >
                      {modal.artist.artist_id ? 'Refresh Metadata' : 'Find Artist Candidates'}
                    </button>
                    <button disabled={busy} onClick={() => candidates(modal.artist)}>
                      Refresh Results
                    </button>
                  </div>
                  <label>
                    MusicBrainz artist ID
                    <input value={id} onChange={(e) => setId(e.target.value)} />
                  </label>
                  <button
                    disabled={busy || !id.trim()}
                    onClick={() =>
                      queue('/api/library/local/artist-metadata', {
                        artist_key: modal.artist.key,
                        artist_id: id.trim(),
                      })
                    }
                  >
                    Use This Artist
                  </button>
                  {artistCandidates.rows.map((a: any) => (
                    <div className="album-result" key={a.id}>
                      <div className="grow">
                        <strong>{a.name}</strong>
                        <p>{[a.type, a.country, a.disambiguation].filter(Boolean).join(' · ')}</p>
                      </div>
                      <a href={'https://musicbrainz.org/artist/' + a.id} target="_blank" rel="noreferrer">
                        Review ↗
                      </a>
                      <button
                        disabled={busy}
                        onClick={() =>
                          queue('/api/library/local/artist-metadata', { artist_key: modal.artist.key, artist_id: a.id })
                        }
                      >
                        Use Artist
                      </button>
                    </div>
                  ))}
                  {modal.artist.artist_id && (
                    <>
                      <h3>iTunes metadata</h3>
                      <p>{artistCandidates.itunes_status}</p>
                      {artistCandidates.itunes.map((a: any) => (
                        <div className="album-result" key={a.artistId}>
                          <span>
                            {a.artistName} · {a.primaryGenreName}
                          </span>
                          <button
                            disabled={busy}
                            onClick={() =>
                              queue('/api/library/local/artist-metadata', {
                                artist_key: modal.artist.key,
                                itunes_id: a.artistId,
                              })
                            }
                          >
                            Use iTunes Artist
                          </button>
                        </div>
                      ))}
                    </>
                  )}
                </>
              ) : modal.kind === 'editions' ? (
                <>
                  <button
                    disabled={busy}
                    onClick={() => queue('/api/library/local/catalog', { group_id: album.album_id })}
                  >
                    Refresh Edition List
                  </button>
                  <p>
                    Ordered by your <a href="#settings/musicbrainz">release preferences</a>. Loading metadata does not
                    replace your files.
                  </p>
                  {!editions.length && <p>Refresh the edition list, then reopen this panel when the job completes.</p>}
                  {editions.map((r) => (
                    <div className="album-result" key={r.id}>
                      <div className="grow">
                        <strong>{r.title}</strong>
                        <p>
                          {r.date || 'Date unknown'} · {r.country || 'Country unknown'} ·{' '}
                          {r.media?.map((m: any) => m.format).join(', ')} · {r.status}
                        </p>
                      </div>
                      <a href={'https://musicbrainz.org/release/' + r.id} target="_blank" rel="noreferrer">
                        Review ↗
                      </a>
                      <button
                        disabled={busy}
                        onClick={() => {
                          setId(r.id);
                          void queue('/api/library/local/catalog', { release_id: r.id });
                        }}
                      >
                        Load Metadata
                      </button>
                    </div>
                  ))}
                </>
              ) : modal.kind === 'track' ? (
                <TrackAssociation
                  track={modal.track}
                  onSaved={() => {
                    setModal(null);
                    void load();
                  }}
                />
              ) : (
                <>
                  <p>
                    {modal.kind === 'artist'
                      ? 'Enter a MusicBrainz artist ID to add their catalog.'
                      : 'Enter a MusicBrainz release ID. Load metadata first, then save the association. File tags are never changed.'}
                  </p>
                  <label>
                    MusicBrainz ID
                    <input
                      value={id}
                      onChange={(e) => setId(e.target.value)}
                      placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                    />
                  </label>
                  <div className="actions">
                    <button
                      disabled={busy || !id.trim()}
                      onClick={() =>
                        queue(
                          '/api/library/local/catalog',
                          modal.kind === 'artist' ? { artist_id: id.trim() } : { release_id: id.trim() },
                        )
                      }
                    >
                      Load Metadata
                    </button>
                    {modal.kind === 'folder' && (
                      <button disabled={busy || !id.trim()} onClick={() => saveFolder(modal.folder)}>
                        Save Association
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          </section>
        </Modal>
      )}
    </>
  );
}
function TrackAssociation({ track, onSaved }: { track: any; onSaved: () => void }) {
  const [id, setId] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const options = (track.selected_release?.media || []).flatMap((m: any) =>
    (m.tracks || []).map((t: any) => ({ ...t, disc: m.position })),
  );
  async function save() {
    setBusy(true);
    try {
      await request('/api/library/local/tracks/' + track.id + '/link', {
        method: 'PUT',
        body: JSON.stringify({ release_id: track.selected_release_id, release_track_id: id }),
      });
      onSaved();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <p>
        {track.title} · {track.album}
      </p>
      <p>Confirm the exact recording on the selected edition. This changes Harmonia’s association only.</p>
      {error && <ErrorNotice error={error} />}
      <select aria-label="Release track" value={id} onChange={(e) => setId(e.target.value)}>
        <option value="">Choose a track</option>
        {options.map((t: any) => (
          <option key={t.id} value={t.id}>
            {t.disc}.{t.position} · {t.title || t.recording?.title}
          </option>
        ))}
      </select>
      {!options.length && <p>Link an edition and load its metadata first.</p>}
      <button disabled={busy || !id} onClick={save}>
        Confirm Association
      </button>
    </>
  );
}

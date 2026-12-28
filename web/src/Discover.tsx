import AlbumAvailability from './AlbumAvailability';
import ArtworkImage from './ArtworkImage';
import AlbumCover, { CoverStatus } from './AlbumCover';
import ActionFeedback, { recordAction } from './ActionFeedback';
import Suggestions from './Suggestions';
import DiscoverShelves from './DiscoverShelves';
import ImportUsers from './ImportUsers';
import { useEffect, useRef, useState } from 'react';
import { request, savedPath } from './api';
import { AddLidarrAlbum } from './Lidarr';
import ErrorNotice from './ErrorNotice';
import { useAccount } from './Auth';
import Modal from './Modal';
import { mbCall, mbLookup, MBSettings } from './MusicBrainz';
import { albumSearchResults } from './albumSearchResults';
export function UserAlbumRequest({ track, onClose }: { track: any; onClose: () => void }) {
  const [title, setTitle] = useState(track.title || ''),
    [artist, setArtist] = useState(track.artist || ''),
    [album, setAlbum] = useState(track.album || ''),
    [rows, setRows] = useState<any[]>([]),
    [selected, setSelected] = useState<any>(null),
    [busy, setBusy] = useState(false),
    [saving, setSaving] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [prefs, setPrefs] = useState<MBSettings | null>(null),
    [showOther, setShowOther] = useState(false),
    [nextOffset, setNextOffset] = useState<number | null>(null);
  const generation = useRef(0),
    controller = useRef<AbortController | null>(null),
    searching = useRef(false),
    submitting = useRef(false);
  function stop() {
    generation.current++;
    controller.current?.abort();
    searching.current = false;
    setBusy(false);
    setMessage('Search cancelled. You can search again.');
  }
  function close() {
    if (submitting.current) return;
    stop();
    onClose();
  }
  function edit(set: (value: string) => void, value: string) {
    if (submitting.current) return;
    stop();
    set(value);
    setRows([]);
    setSelected(null);
    setNextOffset(null);
    setError('');
  }
  async function search(offset = 0) {
    if (searching.current || submitting.current) return;
    searching.current = true;
    const g = ++generation.current,
      abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setError('');
    setShowOther(false);
    if (!offset) {
      setRows([]);
      setSelected(null);
      setNextOffset(null);
    }
    try {
      const preferences =
        prefs || (await mbCall<MBSettings>('/api/requests-user/search-settings', 'GET', undefined, abort.signal));
      if (g !== generation.current) return;
      setPrefs(preferences);
      const apply = (result: any) => {
        if (g === generation.current)
          setRows((old) =>
            offset
              ? Array.from(new Map([...old, ...result.rows].map((row) => [row.album_id, row])).values())
              : result.rows,
          );
      };
      const result = await mbLookup<any>(
        { artist, album, title, recording_offset: offset },
        preferences.retries ?? 2,
        (status) => {
          if (g === generation.current) setMessage(status);
        },
        () => g === generation.current,
        preferences,
        apply,
        abort.signal,
        '/api/requests-user/search-jobs',
      );
      if (g !== generation.current) return;
      apply(result);
      setNextOffset(result.next_recording_offset ?? null);
      setMessage(
        !result.rows.length
          ? 'Search completed. No matching albums were found. Try a shorter title.'
          : `${result.rows.length} album candidates. Choose the album and recording version you want.`,
      );
    } catch (e: any) {
      if (g === generation.current) setError(e.message);
    } finally {
      if (g === generation.current) {
        searching.current = false;
        setBusy(false);
      }
    }
  }
  useEffect(() => {
    void search();
    return () => {
      generation.current++;
      controller.current?.abort();
      searching.current = false;
    };
  }, []);
  async function add(candidate = selected) {
    if (!candidate || searching.current || submitting.current) return;
    submitting.current = true;
    setSelected(candidate);
    setSaving(true);
    setError('');
    try {
      const result = await request<any>('/api/requests-user/add', {
        method: 'POST',
        body: JSON.stringify({
          album_id: candidate.album_id,
          title: candidate.title || track.album || track.title || '',
          artist: candidate.artist || track.artist || '',
          history_source: track.history_source,
        }),
      });
      recordAction(track, {
        message: result.message || 'Request submitted.',
        request_id: result.request_id || candidate.album_id,
      });
      window.dispatchEvent(new CustomEvent('bridge-notice', { detail: { message: result.message } }));
      window.dispatchEvent(new Event('lidarr-requested'));
      onClose();
    } catch (e: any) {
      setError(e.message);
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }
  return (
    <Modal busy={saving} onClose={close}>
      <div className="modal lidarr-modal" role="dialog" aria-modal="true" aria-label="Request album">
        <div className="modal-header">
          <h2>Request Album</h2>
          <button disabled={saving} onClick={close}>
            Close
          </button>
        </div>
        <div className="modal-body">
          {error && <ErrorNotice error={error} />}
          <p role="status">{message}</p>
          <form
            className="musicbrainz-search-fields"
            onSubmit={(e) => {
              e.preventDefault();
              void search();
            }}
          >
            <label>
              Artist
              <input
                disabled={saving}
                maxLength={200}
                value={artist}
                onChange={(e) => edit(setArtist, e.target.value)}
              />
            </label>
            <label>
              Album
              <input disabled={saving} maxLength={200} value={album} onChange={(e) => edit(setAlbum, e.target.value)} />
            </label>
            <label>
              Song
              <input disabled={saving} maxLength={200} value={title} onChange={(e) => edit(setTitle, e.target.value)} />
            </label>
            <button disabled={busy || saving}>Search MusicBrainz</button>
          </form>
          {busy && <button onClick={stop}>Cancel search</button>}
          <div className="lidarr-candidates" aria-busy={busy}>
            {albumSearchResults(rows, showOther, prefs?.release_priority, prefs?.prefer_studio).map((r) => (
              <div className="album-result" key={r.album_id}>
                <button
                  disabled={busy || saving}
                  aria-pressed={selected?.album_id === r.album_id}
                  className={`candidate ${selected?.album_id === r.album_id ? 'chosen' : ''}`}
                  onClick={() => setSelected(r)}
                >
                  {r.artwork && (
                    <ArtworkImage
                      className="album-artwork"
                      src={r.artwork}
                      alt=""
                      loading="lazy"
                      referrerPolicy="no-referrer"
                    />
                  )}
                  <span>
                    <strong>{r.title}</strong>
                    <small>
                      {r.artist} · {r.year || 'Year unknown'} ·{' '}
                      {[r.type, ...(r.secondary_types || [])].filter(Boolean).join(', ')}
                    </small>
                    {r.query_score != null && (
                      <small title="Artist/album query similarity; recording edition not verified">
                        {r.query_score}% {r.query_exact ? '· Exact match' : 'query match'}
                      </small>
                    )}
                  </span>
                </button>
                {/^[0-9a-f-]{36}$/i.test(r.album_id) && (
                  <a
                    className="icon-button"
                    href={`https://musicbrainz.org/release-group/${r.album_id}`}
                    target="_blank"
                    rel="noreferrer"
                    title="Open in MusicBrainz"
                    aria-label="Open album in MusicBrainz"
                  >
                    ↗
                  </a>
                )}
              </div>
            ))}
          </div>
          {rows.some((row) => row.other_release) && (
            <button disabled={saving} aria-expanded={showOther} onClick={() => setShowOther((value) => !value)}>
              {showOther ? 'Hide other releases' : 'Show other releases'} (
              {rows.filter((row) => row.other_release).length})
            </button>
          )}
          {nextOffset != null && (
            <button disabled={busy || saving} onClick={() => search(nextOffset)}>
              Find more recordings
            </button>
          )}
        </div>
        <div className="modal-footer">
          <button disabled={saving} onClick={close}>
            Cancel
          </button>
          {selected && (
            <AlbumAvailability
              key={selected.album_id}
              id={selected.album_id}
              busy={busy || saving}
              onClose={onClose}
              onRequest={() => add()}
            />
          )}
        </div>
      </div>
    </Modal>
  );
}
export default function Discover({
  initialQuery = '',
  trending = false,
}: {
  initialQuery?: string;
  trending?: boolean;
}) {
  const [data, setData] = useState<any>(null),
    [error, setError] = useState(''),
    [prefs, setPrefs] = useState<any>(null),
    [busy, setBusy] = useState(false),
    [selected, setSelected] = useState<any>(null),
    [view, setView] = useState<{ artist?: string; album?: string }>({}),
    [saved, setSaved] = useState<any>(null),
    [visibleCount, setVisibleCount] = useState(8),
    [linking, setLinking] = useState<any>(null);
  const user = useAccount(),
    version = useRef(0),
    alive = useRef(true),
    activeView = useRef(view);
  activeView.current = view;
  function feedPath(v = view) {
    const params = new URLSearchParams(
      v.artist
        ? { artist: v.artist, ...(v.album ? { album: v.album } : {}) }
        : { q: initialQuery, ...(trending ? { trending: 'true' } : {}) },
    );
    return '/api/discover?' + params;
  }
  async function load(v = activeView.current) {
    const token = ++version.current,
      path = feedPath(v);
    setBusy(true);
    setError('');
    try {
      const next = await request<any>(path);
      if (alive.current && token === version.current && savedPath(path) === savedPath(feedPath(activeView.current)))
        setData((old: any) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
    } catch (e: any) {
      if (alive.current && token === version.current) setError(e.message);
    } finally {
      if (alive.current && token === version.current) setBusy(false);
    }
  }
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      version.current++;
    };
  }, []);
  useEffect(() => {
    const updated = (event: Event) => {
      if (savedPath((event as CustomEvent).detail.path) === savedPath(feedPath())) void load();
    };
    window.addEventListener('saved-view-updated', updated);
    return () => window.removeEventListener('saved-view-updated', updated);
  }, [view, initialQuery, trending]);
  useEffect(() => {
    void load();
  }, [view, initialQuery, trending]);
  useEffect(() => {
    if (!trending)
      request('/api/discover/preferences')
        .then((value) => {
          if (alive.current) setPrefs(value);
        })
        .catch((e) => {
          if (alive.current) setError(e.message);
        });
  }, [trending]);
  useEffect(() => {
    const changed = (event: Event) => {
      const path = (event as CustomEvent).detail.path;
      if (path.startsWith('/api/discover') || path.startsWith('/api/library')) {
        setSaved(null);
        void load();
      }
    };
    window.addEventListener('saved-data-changed', changed);
    return () => window.removeEventListener('saved-data-changed', changed);
  }, [view, initialQuery, trending]);
  function open(artist: string, album?: string) {
    version.current++;
    if (!view.artist) setSaved({ data, scroll: window.scrollY });
    const v = { artist, album };
    activeView.current = v;
    setView(v);
    setData(null);
    setError('');
    window.scrollTo(0, 0);
  }
  function back() {
    version.current++;
    activeView.current = {};
    setView({});
    setError('');
    setBusy(false);
    if (saved) {
      setData(saved.data);
      requestAnimationFrame(() => window.scrollTo(0, saved.scroll));
    } else setData(null);
  }

  const home = !trending && !initialQuery && !view.artist;
  return (
    <>
      {home && (
        <>
          <Suggestions key={user?.id} onRequest={setSelected} onLink={setLinking} />
          <DiscoverShelves />
        </>
      )}
      {(!home || error || (data && (!data.lastfm_disabled || !!data.rows.length))) && (
        <>
          {view.artist && <button onClick={back}>← Back to Discover</button>}
          <section className="discover-heading">
            <div className="panel-head">
              <h2>{data?.heading || (trending ? 'Albums from trending artists' : 'Recommended for you')}</h2>
            </div>
            {data?.description && <p className="muted">{data.description}</p>}
            {data?.updated_at && <p className="muted">Updated {new Date(data.updated_at * 1000).toLocaleString()}</p>}
            {data && !data.lastfm_disabled && !view.artist && !trending && (
              <p>
                <a href="#account">
                  {prefs?.lastfm_username
                    ? `Last.fm: ${prefs.lastfm_username} · Edit`
                    : 'Connect Last.fm for personalized recommendations'}
                </a>
              </p>
            )}
            {view.artist && (
              <button
                onClick={async () => {
                  try {
                    await request('/api/discover/blocked-artists', {
                      method: 'POST',
                      body: JSON.stringify({ name: view.artist }),
                    });
                    setSaved(null);
                    version.current++;
                    activeView.current = {};
                    setView({});
                    setData(null);
                  } catch (e: any) {
                    setError(e.message);
                  }
                }}
              >
                Block Artist
              </button>
            )}
            {data?.lastfm_disabled && <p className="muted">Last.fm API access is disabled. Showing saved data only.</p>}
            {!data?.lastfm_disabled && data?.refresh_required && (
              <p className="muted">
                Saved Last.fm data is not available for this feed yet.{' '}
                {user?.admin && <a href="#settings/tasks">Run Refresh Last.fm in Jobs &amp; Cache.</a>}
              </p>
            )}
            {error && <ErrorNotice error={error} />}
          </section>
          {busy && <p role="status">Loading saved discovery data…</p>}
          <div className="discover-grid">
            {data?.rows.slice(0, view.artist || initialQuery ? data.rows.length : visibleCount).map((a: any) => (
              <article className="panel album-card" key={`${a.artist}-${a.album}`}>
                <AlbumCover src={a.artwork}>
                  <CoverStatus row={a} />
                </AlbumCover>
                <h3>
                  <a
                    href="#"
                    onClick={(e) => {
                      e.preventDefault();
                      void open(a.artist, a.album);
                    }}
                  >
                    {a.album}
                  </a>
                </h3>
                {a.recommendation_reason && <small className="muted">Last.fm · {a.recommendation_reason}</small>}
                <p>
                  <a
                    className="artist-link"
                    href="#"
                    onClick={(e) => {
                      e.preventDefault();
                      void open(a.artist);
                    }}
                  >
                    {a.artist}
                  </a>
                </p>
                <div className="actions">
                  {user?.admin && <button onClick={() => setLinking(a)}>Link to Library</button>}
                  <button
                    disabled={user?.lidarr_enabled === false || (!user?.can_request && !user?.admin)}
                    onClick={() => setSelected({ title: '', artist: a.artist, album: a.album })}
                  >
                    Request Album
                  </button>
                </div>
                <ActionFeedback track={{ artist: a.artist, album: a.album }} />
                {view.album && (
                  <div>
                    {user?.admin && (
                      <AlbumLink artist={a.artist} album={a.album} sourceTracks={a.tracks || []} done={() => load()} />
                    )}
                    <p>{a.availability_detail}</p>
                    {a.plex_url && (
                      <p>
                        <a href={a.plex_url} target="_blank" rel="noreferrer">
                          Open in Plex ↗
                        </a>
                      </p>
                    )}
                    {a.lidarr_url && (
                      <p>
                        <a href={a.lidarr_url} target="_blank" rel="noreferrer">
                          Open in Lidarr ↗
                        </a>
                      </p>
                    )}
                    <p>
                      Last checked: {a.checked_at ? new Date(a.checked_at * 1000).toLocaleString() : 'Not yet scanned'}
                    </p>
                    {a.monitored != null && (
                      <p>
                        Lidarr: {a.monitored ? 'Monitored' : 'Not monitored'} · {a.statistics?.trackFileCount ?? '?'}{' '}
                        files
                      </p>
                    )}
                    {a.lidarr_album_id && (
                      <a
                        href={`https://musicbrainz.org/release-group/${a.lidarr_album_id}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        MusicBrainz release group ↗
                      </a>
                    )}
                    <h4>Lidarr release selection</h4>
                    {a.any_release_ok && <p>Automatic release selection enabled.</p>}
                    {(a.releases || [])
                      .filter((r: any) => r.monitored)
                      .map((r: any) => (
                        <div key={r.foreignReleaseId || r.id}>
                          <strong>{r.title}</strong>
                          <p>
                            {[r.releaseDate, r.country, r.format, r.label, r.catalogNumber]
                              .filter(Boolean)
                              .map(String)
                              .join(' · ')}
                          </p>
                          <p>{r.trackCount ?? '?'} tracks</p>
                          {r.foreignReleaseId && (
                            <a
                              href={`https://musicbrainz.org/release/${r.foreignReleaseId}`}
                              target="_blank"
                              rel="noreferrer"
                            >
                              Review release ↗
                            </a>
                          )}
                        </div>
                      ))}
                    {!(a.releases || []).some((r: any) => r.monitored) && (
                      <p>No selected-release details in the latest scan.</p>
                    )}
                  </div>
                )}
              </article>
            ))}
          </div>
          {data && !view.artist && !initialQuery && data.rows.length > visibleCount && (
            <button onClick={() => setVisibleCount((n) => n + 8)}>Show more albums</button>
          )}
          {data &&
            !busy &&
            !data.rows.length &&
            !data.lastfm_disabled &&
            !data.refresh_required &&
            !data.connect_required && <p>No albums match your current preferences.</p>}
          {data && (
            <p>
              <a href="https://www.last.fm" target="_blank" rel="noreferrer">
                Powered by Last.fm
              </a>{' '}
              · This page uses the latest saved Last.fm refresh.
            </p>
          )}
        </>
      )}
      {home && data && !data.lastfm_disabled && <Discover key={String(prefs?.hide_available)} trending />}
      {!trending && !initialQuery && !view.artist && prefs?.lastfm_username && (
        <HistoryGaps
          canRequest={user?.lidarr_enabled !== false && (!!user?.can_request || !!user?.admin)}
          onRequest={setSelected}
        />
      )}
      {linking && (
        <HistoryLibraryLink
          row={linking}
          close={() => setLinking(null)}
          saved={async () => {
            setLinking(null);
            await load();
          }}
        />
      )}
      {selected && <AddLidarrAlbum track={selected} onClose={() => setSelected(null)} />}
    </>
  );
}

function HistoryGaps({ canRequest, onRequest }: { canRequest: boolean; onRequest: (track: any) => void }) {
  const user = useAccount();
  const [ignoreBusy, setIgnoreBusy] = useState(''),
    [ignoreMessage, setIgnoreMessage] = useState('');
  const [data, setData] = useState<any>(null),
    [error, setError] = useState(''),
    [open, setOpen] = useState(true),
    [historyCount, setHistoryCount] = useState(10),
    [linking, setLinking] = useState<any>(null);
  const version = useRef(0);
  async function ignoreAlbum(a: any) {
    setIgnoreBusy(a.history_key);
    setError('');
    try {
      await request<any>('/api/discover/history-ignored', {
        method: 'POST',
        body: JSON.stringify({
          album: a.album,
          artist: a.artist,
          artists: a.artists || [],
          mbid: a.mbid || '',
          history_key: a.history_key,
        }),
      });
      version.current++;
      setData((old: any) => ({ ...old, rows: old.rows.filter((row: any) => row.history_key !== a.history_key) }));
      setIgnoreMessage(`Ignored ${a.album} in your listening history.`);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setIgnoreBusy('');
    }
  }
  async function load() {
    const token = ++version.current;
    try {
      const d = await request<any>('/api/discover/history-gaps');
      if (token === version.current) {
        setData(d);
        setError('');
      }
    } catch (e: any) {
      if (token === version.current) setError(e.message);
    }
  }
  useEffect(() => {
    void load();
    const requested = () => void load();
    window.addEventListener('lidarr-requested', requested);
    const updated = (event: Event) => {
      if (savedPath((event as CustomEvent).detail.path) === '/api/discover/history-gaps') void load();
    };
    window.addEventListener('saved-view-updated', updated);
    return () => {
      version.current++;
      window.removeEventListener('saved-view-updated', updated);
      window.removeEventListener('lidarr-requested', requested);
    };
  }, []);
  return (
    <section className="panel history-gaps">
      <div className="panel-head">
        <div>
          <h2>Missing from your listening history</h2>
          <p className="muted">Recent Last.fm plays that are not confirmed in your Harmonia Library.</p>
        </div>
        {data?.rows?.length > 0 && (
          <button onClick={() => setOpen((v) => !v)}>
            {open ? 'Collapse' : 'Show'} · {data.rows.length}
          </button>
        )}
      </div>
      {error && <ErrorNotice error={error} />}
      {ignoreMessage && (
        <small role="status" className="muted">
          {ignoreMessage}
        </small>
      )}{' '}
      {!data && !error && <p role="status">Loading saved listening history…</p>}
      {data?.lastfm_disabled && (
        <p className="muted">Last.fm API access is disabled. Saved listening history is retained.</p>
      )}
      {!data?.lastfm_disabled && data?.refresh_required && (
        <p>Listening history has not been refreshed for the current Last.fm settings yet.</p>
      )}
      {data && !data.lastfm_disabled && !data.refresh_required && !data.rows.length && (
        <p>
          {data.configured
            ? 'No albums need review in your current listening history. Available and ignored albums are hidden.'
            : 'Add a Last.fm username in Account to compare listening history.'}
        </p>
      )}
      {open && data?.rows?.length > 0 && (
        <div className="history-gap-list">
          {data.rows.slice(0, historyCount).map((a: any) => (
            <article key={a.history_key || `${a.artist}-${a.album}`}>
              <div>
                {a.artwork ? (
                  <ArtworkImage src={a.artwork} alt="" loading="lazy" />
                ) : (
                  <span className="album-link-placeholder" aria-hidden="true">
                    ♫
                  </span>
                )}
              </div>
              <span>
                <strong>{a.album}</strong>
                <small>
                  {a.artists?.length > 1 ? `${a.artist} · ${a.artists.length} credited performers` : a.artist}
                </small>
                <small>{a.availability_detail}</small>
                <ActionFeedback track={{ artist: a.artist, album: a.album }} />
                <small>
                  {a.plays} recent play{a.plays === 1 ? '' : 's'}
                  {a.last_played ? ` · last played ${new Date(a.last_played * 1000).toLocaleDateString()}` : ''}
                </small>
              </span>
              <div className="actions">
                {user?.admin && <button onClick={() => setLinking(a)}>Link to Library</button>}
                <button
                  disabled={!canRequest}
                  onClick={() =>
                    onRequest({
                      title: a.tracks?.[0] || '',
                      artist: a.artist,
                      album: a.album,
                      history_source: { history_key: a.history_key, artist: a.artist, album: a.album },
                    })
                  }
                >
                  Request Album
                </button>
                <button disabled={!!ignoreBusy} onClick={() => ignoreAlbum(a)}>
                  Ignore
                </button>
              </div>
            </article>
          ))}
        </div>
      )}{' '}
      {data?.updated_at && <p className="muted">Updated {new Date(data.updated_at * 1000).toLocaleString()}</p>}
      {open && data?.rows.length > historyCount && (
        <button onClick={() => setHistoryCount((n) => n + 10)}>Show more listening history</button>
      )}
      {data && !data.refresh_required && (
        <p className="muted">
          Checked {data.scrobbles_checked || 0} scrobbles across {data.albums_checked || 0} albums ·{' '}
          {data.history_days ? `last ${data.history_days} days` : 'all available history'} · at least{' '}
          {data.minimum_plays || 1} play{data.minimum_plays === 1 ? '' : 's'}.
        </p>
      )}
      {linking && (
        <HistoryLibraryLink
          row={linking}
          close={() => setLinking(null)}
          saved={async () => {
            setLinking(null);
            await load();
          }}
        />
      )}
    </section>
  );
}
function CandidateArtwork({ src, label }: { src?: string; label: string }) {
  return (
    <ArtworkImage
      key={src}
      fallback={
        <span className="album-link-placeholder" aria-label={`No artwork for ${label}`}>
          ♫
        </span>
      }
      src={src}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
    />
  );
}

function HistoryLibraryLink({ row, close, saved }: { row: any; close: () => void; saved: () => void }) {
  const [rows, setRows] = useState<any[]>([]),
    [busy, setBusy] = useState(true),
    [error, setError] = useState(''),
    [query, setQuery] = useState('');
  async function load() {
    setBusy(true);
    try {
      const result = await request<any>('/api/discover/history-gaps/candidates', {
        method: 'POST',
        body: JSON.stringify({
          history_key: row.history_key,
          artist: row.artist,
          album: row.album,
          tracks: row.tracks || [],
          artists: row.artists || [],
        }),
      });
      setRows(result.rows);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  async function choose(target: any) {
    setBusy(true);
    try {
      await request('/api/discover/history-gaps/link', {
        method: 'PUT',
        body: JSON.stringify({
          history_key: row.history_key,
          artist: row.artist,
          album: row.album,
          tracks: row.tracks || [],
          artists: row.artists || [],
          target_type: target.target_type,
          target_id: target.target_id,
        }),
      });
      recordAction({ artist: row.artist, album: row.album }, { message: 'Linked to library.' });
      await saved();
    } catch (e: any) {
      setError(e.message);
      setBusy(false);
    }
  }
  const visible = rows.filter((r) => `${r.artist} ${r.title}`.toLowerCase().includes(query.toLowerCase()));
  return (
    <Modal onClose={() => !busy && close()} busy={busy}>
      <section className="modal match-dialog" role="dialog" aria-modal="true" aria-label="Link listening history album">
        <div className="modal-header">
          <div>
            <h2>Link to Library</h2>
            <p>
              {row.album} · {row.artist}
            </p>
          </div>
          <button disabled={busy} onClick={close}>
            Close
          </button>
        </div>
        <div className="modal-body">
          <p>Choose the matching album from Harmonia Library. Artwork and availability match its Library page.</p>
          <input
            type="search"
            aria-label="Filter library albums"
            placeholder="Filter library albums"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {error && <ErrorNotice error={error} />}{' '}
          {busy && !rows.length && <p role="status">Comparing album and track evidence…</p>}
          <div className="album-link-results">
            {visible.map((r) => (
              <article className="album-link-candidate" key={`${r.target_type}-${r.target_id}`}>
                <button className="album-link-summary" disabled={busy} onClick={() => choose(r)}>
                  <CandidateArtwork src={r.artwork} label={r.title} />
                  <span className="album-link-copy">
                    <strong>{r.title}</strong>
                    <span>{r.artist}</span>
                    <small>
                      {r.plex_present || r.target_type === 'plex'
                        ? 'Harmonia Library · Available in Plex'
                        : `Harmonia Library · ${r.state}`}
                    </small>
                    <small>
                      {r.matched_tracks}/{r.source_track_count} recent tracks matched
                    </small>
                  </span>
                  <span className="album-link-score">
                    <strong>{r.score}%</strong>
                    <small>match</small>
                  </span>
                </button>
              </article>
            ))}
          </div>
          {!busy && !visible.length && (
            <p>No matching library albums found. Try a shorter filter or refresh Library scans.</p>
          )}
        </div>
      </section>
    </Modal>
  );
}

export function UserRequests() {
  const [rows, setRows] = useState<any[]>([]),
    [error, setError] = useState('');
  const load = () =>
    request<any[]>('/api/requests-user')
      .then(setRows)
      .catch((e) => setError(e.message));
  useEffect(() => {
    void load();
  }, []);
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Your requests</h2>
        <button onClick={load}>Refresh</button>
      </div>
      {error && <ErrorNotice error={error} />}{' '}
      {rows.map((r) => (
        <article key={r.album_id}>
          <h3>
            {r.title} — {r.artist}
          </h3>
          <p>
            {r.display_status}
            {r.percent != null ? ` · ${r.percent}%` : ''}
          </p>
          <p className="muted">{r.detail}</p>
        </article>
      ))}
      {!rows.length && <p>No album requests yet.</p>}
    </section>
  );
}
export function Users() {
  const [rows, setRows] = useState<any[]>([]),
    [error, setError] = useState(''),
    [selected, setSelected] = useState<any>(null),
    [draft, setDraft] = useState<any>(null),
    [saving, setSaving] = useState(false),
    [importing, setImporting] = useState(false);
  const load = () =>
    request<any[]>('/api/users')
      .then(setRows)
      .catch((e) => setError(e.message));
  useEffect(() => {
    void load();
  }, []);
  function edit(user: any) {
    setSelected(user);
    setDraft({
      ...user,
      can_view_all_requests: !!user.can_view_all_requests,
      can_request: user.can_request !== false,
      can_playlists: user.can_playlists !== false,
      can_library_issues: !!user.can_library_issues,
      auto_approve: user.auto_approve === true,
      can_downloads: !!user.can_downloads,
      can_manage_downloads: !!user.can_manage_downloads,
      disabled: !!user.disabled,
      admin: !!user.admin,
    });
  }
  function status(user: any) {
    return user.pending_login ? 'Awaiting first sign-in' : user.disabled ? 'Disabled' : 'Active';
  }
  function access(user: any) {
    if (user.owner || user.admin) return 'Full access';
    const values = [];
    if (user.can_request !== false)
      values.push(user.auto_approve === true ? 'Requests · automatic approval' : 'Requests · approval required');
    if (user.can_view_all_requests) values.push('View all requests');
    if (user.can_playlists !== false) values.push('Personal playlists');
    if (user.can_library_issues) values.push('Issues');
    if (user.can_manage_downloads) values.push('Manage downloads');
    else if (user.can_downloads) values.push('View downloads');
    return values.join(' · ') || 'No optional access';
  }
  async function save() {
    if (!selected || !draft) return;
    setSaving(true);
    setError('');
    try {
      await request('/api/users/' + selected.id, {
        method: 'PUT',
        body: JSON.stringify({
          disabled: !!draft.disabled,
          can_view_all_requests: !!draft.can_view_all_requests,
          can_request: !!draft.can_request,
          can_playlists: !!draft.can_playlists,
          can_library_issues: !!draft.can_library_issues,
          admin: !!draft.admin,
          can_downloads: !!draft.can_downloads || !!draft.can_manage_downloads,
          can_manage_downloads: !!draft.can_manage_downloads,
          auto_approve: !!draft.auto_approve,
        }),
      });
      setSelected(null);
      setDraft(null);
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }
  const active = rows.filter((u) => !u.disabled && !u.pending_login).length,
    disabled = rows.filter((u) => u.disabled).length,
    pending = rows.filter((u) => u.pending_login).length;
  return (
    <section className="panel users-page">
      <div className="panel-head">
        <div>
          <h2>Users</h2>
          <p className="muted">
            {active} active · {disabled} disabled{pending ? ` · ${pending} awaiting sign-in` : ''}
          </p>
        </div>
        <button onClick={() => setImporting(true)}>Import Plex Users</button>
      </div>
      {error && <ErrorNotice error={error} />}
      <p>
        Accounts inherit their identity and profile picture from Plex. Open a user to review their role and permissions.
      </p>
      <div className="user-directory">
        {rows.map((u) => (
          <article className="user-directory-row" key={u.id}>
            <div className="user-directory-identity">
              {u.avatar ? (
                <img src={u.avatar} alt="" referrerPolicy="no-referrer" />
              ) : (
                <span className="user-avatar-fallback">
                  {String(u.name || '?')
                    .slice(0, 1)
                    .toUpperCase()}
                </span>
              )}
              <div>
                <strong>{u.name}</strong>
                <small>{u.owner ? 'Server owner' : u.admin ? 'Administrator' : 'Member'}</small>
              </div>
            </div>
            <div className="user-access-summary">
              <span>{access(u)}</span>
              <small className={`user-status ${u.disabled ? 'disabled' : u.pending_login ? 'pending' : 'active'}`}>
                {status(u)}
              </small>
            </div>
            <button className="small-button" onClick={() => edit(u)}>
              Edit
            </button>
          </article>
        ))}
      </div>
      {importing && (
        <Modal onClose={() => setImporting(false)}>
          <section className="modal users-modal" role="dialog" aria-modal="true" aria-label="Import Plex users">
            <div className="modal-header">
              <h2>Import Plex Users</h2>
              <button onClick={() => setImporting(false)}>Close</button>
            </div>
            <div className="modal-body">
              <ImportUsers
                embedded
                done={() => {
                  setImporting(false);
                  void load();
                }}
              />
            </div>
          </section>
        </Modal>
      )}
      {selected && draft && (
        <Modal onClose={() => !saving && setSelected(null)} busy={saving}>
          <section className="modal users-modal" role="dialog" aria-modal="true" aria-label={`Edit ${selected.name}`}>
            <div className="modal-header">
              <div>
                <h2>{selected.name}</h2>
                <p>{selected.owner ? 'Server owner' : status(selected)}</p>
              </div>
              <button disabled={saving} onClick={() => setSelected(null)}>
                Close
              </button>
            </div>
            <div className="modal-body">
              <fieldset>
                <legend>Role</legend>
                <label>
                  Access level
                  <select
                    disabled={selected.owner || saving}
                    value={draft.admin ? 'admin' : 'member'}
                    onChange={(e) => setDraft({ ...draft, admin: e.target.value === 'admin' })}
                  >
                    <option value="member">Member</option>
                    <option value="admin">Administrator</option>
                  </select>
                </label>
                {draft.admin && (
                  <p className="muted">
                    Administrators receive full access to users, requests, library management, jobs, and settings.
                  </p>
                )}
              </fieldset>
              {!draft.admin && (
                <>
                  <fieldset>
                    <legend>Requests</legend>
                    <label className="permission-switch">
                      <input
                        type="checkbox"
                        checked={draft.can_view_all_requests}
                        onChange={(e) => setDraft({ ...draft, can_view_all_requests: e.target.checked })}
                      />
                      <span>
                        <strong>View all requests</strong>
                        <small>
                          See requests from all users. Approval, deletion, and management permissions remain separate.
                        </small>
                      </span>
                    </label>
                    <label className="permission-switch">
                      <input
                        type="checkbox"
                        checked={draft.can_request}
                        onChange={(e) => setDraft({ ...draft, can_request: e.target.checked })}
                      />
                      <span>
                        <strong>Request albums</strong>
                        <small>Search for and submit albums to Lidarr.</small>
                      </span>
                    </label>
                    <label className="permission-switch">
                      <input
                        type="checkbox"
                        disabled={!draft.can_request}
                        checked={draft.auto_approve}
                        onChange={(e) => setDraft({ ...draft, auto_approve: e.target.checked })}
                      />
                      <span>
                        <strong>Approve automatically</strong>
                        <small>Send this user’s requests directly to Lidarr.</small>
                      </span>
                    </label>
                  </fieldset>
                  <fieldset>
                    <legend>Playlists</legend>
                    <label className="permission-switch">
                      <input
                        type="checkbox"
                        checked={draft.can_playlists}
                        onChange={(e) => setDraft({ ...draft, can_playlists: e.target.checked })}
                      />
                      <span>
                        <strong>Create and sync personal playlists</strong>
                        <small>Published shared playlists remain visible to members.</small>
                      </span>
                    </label>
                  </fieldset>
                  <fieldset>
                    <legend>Library</legend>
                    <label className="permission-switch">
                      <input
                        type="checkbox"
                        checked={draft.can_library_issues}
                        onChange={(e) => setDraft({ ...draft, can_library_issues: e.target.checked })}
                      />
                      <span>
                        <strong>View Issues</strong>
                        <small>Review saved findings. Library changes and file paths remain administrator-only.</small>
                      </span>
                    </label>
                  </fieldset>
                  <fieldset>
                    <legend>Download visibility</legend>
                    <label className="permission-switch">
                      <input
                        type="checkbox"
                        checked={draft.can_downloads}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            can_downloads: e.target.checked,
                            can_manage_downloads: e.target.checked ? draft.can_manage_downloads : false,
                          })
                        }
                      />
                      <span>
                        <strong>View download progress</strong>
                        <small>Show request progress and download state.</small>
                      </span>
                    </label>
                    <label className="permission-switch">
                      <input
                        type="checkbox"
                        checked={draft.can_manage_downloads}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            can_manage_downloads: e.target.checked,
                            can_downloads: e.target.checked || draft.can_downloads,
                          })
                        }
                      />
                      <span>
                        <strong>Manage downloads</strong>
                        <small>Allow download-management actions on this user’s requests.</small>
                      </span>
                    </label>
                  </fieldset>
                </>
              )}
              <fieldset className="account-state">
                <legend>Account status</legend>
                <label className="permission-switch destructive">
                  <input
                    type="checkbox"
                    disabled={selected.owner}
                    checked={draft.disabled}
                    onChange={(e) => setDraft({ ...draft, disabled: e.target.checked })}
                  />
                  <span>
                    <strong>Disable account</strong>
                    <small>Prevent sign-in and API access until restored.</small>
                  </span>
                </label>
              </fieldset>
            </div>
            <div className="modal-footer">
              <button disabled={saving} onClick={() => setSelected(null)}>
                Cancel
              </button>
              <button className="primary" disabled={saving} onClick={save}>
                {saving ? 'Saving…' : 'Save Changes'}
              </button>
            </div>
          </section>
        </Modal>
      )}
    </section>
  );
}
export function LastfmSettings() {
  const [key, setKey] = useState(''),
    [value, setValue] = useState<any>(null),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    request<any>('/api/settings/lastfm')
      .then(setValue)
      .catch((e) => setMessage(e.message));
  }, []);
  async function save(e: any) {
    e.preventDefault();
    setBusy(true);
    try {
      const result = await request<any>('/api/settings/lastfm', {
        method: 'PUT',
        body: JSON.stringify({ ...value, api_key: key }),
      });
      setValue(result);
      setKey('');
      setMessage(
        result.enabled
          ? 'Last.fm settings saved. The next scheduled refresh will use the new history window.'
          : 'Last.fm disabled. Saved information is retained.',
      );
    } catch (error: any) {
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel">
      <h2>Last.fm</h2>
      <p>
        Last.fm API access is disabled by default. Enable it only if you have working API access. Saved credentials,
        history and recommendations are retained while disabled.
      </p>
      {value && (
        <form onSubmit={save}>
          <label>
            <input
              type="checkbox"
              checked={!!value.enabled}
              onChange={(e) => setValue({ ...value, enabled: e.target.checked })}
            />
            Enable Last.fm API access
          </label>
          <div className="form-grid">
            <label>
              API key
              <input
                type="password"
                autoComplete="off"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder={value.configured ? 'Saved · leave blank to keep' : 'Enter Last.fm API key'}
              />
            </label>
            <label>
              Missing-album history
              <select
                value={value.history_days}
                onChange={(e) => setValue({ ...value, history_days: Number(e.target.value) })}
              >
                <option value={30}>Last 30 days</option>
                <option value={90}>Last 90 days</option>
                <option value={180}>Last 6 months</option>
                <option value={365}>Last year</option>
                <option value={0}>All history</option>
              </select>
            </label>
            <label>
              Minimum plays per album
              <select
                value={value.history_min_plays}
                onChange={(e) => setValue({ ...value, history_min_plays: Number(e.target.value) })}
              >
                {[1, 2, 3, 5, 10].map((n) => (
                  <option value={n} key={n}>
                    {n} play{n === 1 ? '' : 's'}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Maximum suggestions
              <select
                value={value.history_max_suggestions}
                onChange={(e) => setValue({ ...value, history_max_suggestions: Number(e.target.value) })}
              >
                {[25, 50, 100, 200].map((n) => (
                  <option value={n} key={n}>
                    {n} albums
                  </option>
                ))}
              </select>
            </label>
            <label>
              Suggestion order
              <select value={value.history_sort} onChange={(e) => setValue({ ...value, history_sort: e.target.value })}>
                <option value="recent">Most recently played</option>
                <option value="plays">Most played</option>
              </select>
            </label>
          </div>
          <p className="muted">
            When enabled, history loads every page in the selected period. All history includes every available
            scrobble. Progress is saved so interrupted refreshes resume; later refreshes fetch new plays. Follow
            progress in Activity.
          </p>
          <button disabled={busy}>{busy ? 'Saving…' : 'Save Last.fm Settings'}</button>
        </form>
      )}
      <p role="status">{message}</p>
    </section>
  );
}
function AlbumLink({
  artist,
  album,
  sourceTracks,
  done,
}: {
  artist: string;
  album: string;
  sourceTracks: string[];
  done: () => void;
}) {
  const [open, setOpen] = useState(false),
    [query, setQuery] = useState(`${artist} ${album}`),
    [rows, setRows] = useState<any[]>([]),
    [selected, setSelected] = useState<any>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function search() {
    setBusy(true);
    setError('');
    setSelected(null);
    try {
      setRows(
        await request<any[]>('/api/discover/library-albums/search', {
          method: 'POST',
          body: JSON.stringify({ query, artist, album, tracks: sourceTracks }),
        }),
      );
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function save(id: string | null) {
    setBusy(true);
    try {
      await request('/api/discover/album-link', {
        method: 'PUT',
        body: JSON.stringify({ artist, album, album_id: id }),
      });
      setOpen(false);
      done();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        onClick={() => {
          setOpen(true);
          void search();
        }}
      >
        Link to Lidarr Album
      </button>
      {open && (
        <Modal onClose={() => setOpen(false)}>
          <section
            className="modal match-dialog album-link-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Link Lidarr album"
          >
            <div className="modal-header">
              <div>
                <h2>Link {album}</h2>
                <small>{artist} · Choose the matching Lidarr release group</small>
              </div>
              <button onClick={() => setOpen(false)}>Close</button>
            </div>
            <div className="modal-body">
              <p>This association applies to all users. Compare the album and track evidence before saving it.</p>
              <form
                className="album-link-search"
                onSubmit={(e) => {
                  e.preventDefault();
                  void search();
                }}
              >
                <input value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Filter Lidarr albums" />
                <button disabled={busy}>{busy ? 'Searching…' : 'Search Library'}</button>
              </form>
              {error && <ErrorNotice error={error} />}
              <div className="album-link-results">
                {rows.map((r) => (
                  <article
                    className={`album-link-candidate ${selected?.album_id === r.album_id ? 'chosen' : ''}`}
                    key={r.album_id}
                  >
                    <button
                      className="album-link-summary"
                      onClick={() => setSelected(selected?.album_id === r.album_id ? null : r)}
                      aria-pressed={selected?.album_id === r.album_id}
                    >
                      {r.artwork ? (
                        <img src={r.artwork} alt="" />
                      ) : (
                        <span className="album-link-placeholder" aria-hidden="true">
                          ♫
                        </span>
                      )}
                      <span className="album-link-copy">
                        <strong>{r.title}</strong>
                        <span>{r.artist}</span>
                        <small>{[r.year || 'Year unknown', r.type || 'Release', r.state].join(' · ')}</small>
                        <small>
                          {r.files}/{r.track_count || r.candidate_tracks} files · {r.candidate_tracks} catalog tracks
                        </small>
                        {r.selected_release && (
                          <small>
                            Selected release:{' '}
                            {[
                              r.selected_release.releaseDate?.slice?.(0, 4),
                              r.selected_release.country,
                              r.selected_release.format,
                            ]
                              .filter(Boolean)
                              .join(' · ') || r.selected_release.title}
                          </small>
                        )}
                      </span>
                      <span className="album-link-score">
                        <strong>{r.score ?? 0}%</strong>
                        <small>match</small>
                      </span>
                    </button>
                    {selected?.album_id === r.album_id && (
                      <div className="album-link-evidence">
                        <div className="album-link-metrics">
                          <span>
                            <strong>{r.album_score ?? 0}%</strong> artist + album
                          </span>
                          <span>
                            <strong>
                              {r.source_track_count ? r.track_score : '—'}
                              {r.source_track_count ? '%' : ''}
                            </strong>{' '}
                            track titles
                          </span>
                          <span>
                            <strong>
                              {r.source_track_count ? `${r.matched_tracks}/${r.source_track_count}` : '—'}
                            </strong>{' '}
                            tracks matched
                          </span>
                        </div>
                        {r.source_track_count ? (
                          <details open>
                            <summary>Compare tracks</summary>
                            <ol>
                              {r.tracks.map((track: any, index: number) => (
                                <li
                                  className={track.matched ? 'matched' : 'unmatched'}
                                  key={`${track.source}-${index}`}
                                >
                                  <span>{track.source}</span>
                                  <span aria-hidden="true">→</span>
                                  <span>{track.candidate || 'No Library track'}</span>
                                  <strong>{track.score}%</strong>
                                </li>
                              ))}
                            </ol>
                          </details>
                        ) : (
                          <p className="muted">
                            Track comparison is unavailable because the source did not provide a track list.
                          </p>
                        )}
                        <div className="album-link-actions">
                          {r.target_type === 'lidarr' && (
                            <a
                              href={`https://musicbrainz.org/release-group/${r.album_id}`}
                              target="_blank"
                              rel="noreferrer"
                            >
                              Review in MusicBrainz ↗
                            </a>
                          )}
                          <button className="primary" disabled={busy} onClick={() => save(r.album_id)}>
                            Use This Album
                          </button>
                        </div>
                      </div>
                    )}
                  </article>
                ))}
              </div>
              {!busy && !rows.length && <p>No albums found. Try another search or refresh Harmonia Library.</p>}
            </div>
            <div className="modal-footer">
              <button onClick={() => save(null)} disabled={busy}>
                Use Automatic Link
              </button>
              <span>
                {selected
                  ? 'Review the evidence above, then confirm the album.'
                  : 'Select a candidate to compare its tracks.'}
              </span>
            </div>
          </section>
        </Modal>
      )}
    </>
  );
}
export function PendingRequests() {
  const [rows, setRows] = useState<any[]>([]),
    [error, setError] = useState('');
  const load = () =>
    request<any[]>('/api/requests-user/pending')
      .then(setRows)
      .catch((e) => setError(e.message));
  useEffect(() => {
    void load();
  }, []);
  async function act(key: string, approve: boolean) {
    try {
      await request('/api/requests-user/pending/' + encodeURIComponent(key) + (approve ? '/approve' : ''), {
        method: approve ? 'POST' : 'DELETE',
      });
      await load();
      window.dispatchEvent(new Event('lidarr-requested'));
    } catch (e: any) {
      setError(e.message);
    }
  }
  return (
    <>
      {error && <ErrorNotice error={error} />}
      {!!rows.length && (
        <section className="panel">
          <h2>Awaiting approval</h2>
          {rows.map((r) => (
            <article key={r.key}>
              <p>
                {r.artist} — {r.title || r.album_id} · User {r.user_id}
              </p>
              <button onClick={() => act(r.key, true)}>Approve</button>
              <button onClick={() => act(r.key, false)}>Decline</button>
            </article>
          ))}
        </section>
      )}
    </>
  );
}

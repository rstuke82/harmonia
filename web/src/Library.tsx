import AlbumAvailability from './AlbumAvailability';
import ArtworkImage from './ArtworkImage';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getAccount, useAccount } from './Auth';
import { request, readGeneration, savedPath } from './api';
import { albumOrigin, albumReturnLabel, returnFromAlbum } from './Navigation';
import ErrorNotice from './ErrorNotice';
import { FilterMenu, SortMenu, filterMatches, Icon, SecondaryTypesMenu } from './Controls';
import Modal from './Modal';
import ArtistLinks from './ArtistLinks';
import AlbumLinks from './AlbumLinks';
import ArtworkPicker, { ArtworkTarget } from './ArtworkPicker';
import { AddLidarrAlbum } from './Lidarr';

type Cache = {
  data: any;
  at: number;
  pending?: Promise<any>;
  albums: Record<string, any>;
  artists: Record<string, any>;
  issues?: any;
  ui?: any;
};
const caches = new Map<string, Cache>();
window.addEventListener('saved-data-changed', () => {
  for (const c of caches.values()) {
    c.data = null;
    c.at = 0;
    c.albums = {};
    c.artists = {};
    c.issues = undefined;
    c.pending = undefined;
  }
});
function cacheFor() {
  const key = JSON.stringify([
    getAccount()?.id || 'server',
    getAccount()?.admin,
    getAccount()?.can_library_issues,
    getAccount()?.lidarr_enabled,
  ]);
  if (!caches.has(key)) caches.set(key, { data: null, at: 0, albums: {}, artists: {} });
  return caches.get(key)!;
}
function fetchLibrary(c: Cache, force = false) {
  if (!c.pending) {
    const pending = request<any>('/api/library?view=directory&limit=2000' + (force ? '&refresh=true' : ''))
      .then((d) => {
        c.data = d;
        c.at = Date.now();
        return d;
      })
      .finally(() => {
        if (c.pending === pending) c.pending = undefined;
      });
    c.pending = pending;
  }
  return c.pending;
}
function PathLink({ value }: { value: string }) {
  const [open, setOpen] = useState(false);
  return value ? (
    <>
      <button className="path-link" onClick={() => setOpen(!open)} title={value}>
        {value}
      </button>
      {open && <input readOnly value={value} aria-label="Select file path" onFocus={(e) => e.target.select()} />}
    </>
  ) : (
    <span className="muted">Not mapped</span>
  );
}
function Artwork({ src, label, className = '' }: { src?: string; label: string; className?: string }) {
  return (
    <ArtworkImage
      key={src}
      fallback={
        <div className={`library-art-placeholder ${className}`} aria-label={`No artwork for ${label}`}>
          {label.trim().slice(0, 1).toUpperCase() || '♫'}
        </div>
      }
      className={className}
      src={src}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
    />
  );
}

function ServiceMark({ provider }: { provider: 'lidarr' | 'plex' | 'musicbrainz' | 'apple' | 'spotify' }) {
  if (provider === 'lidarr') return <img src="/lidarr-logo.png" alt="" />;
  if (provider === 'apple') return <img src="/apple-music-logo.svg" alt="" />;
  if (provider === 'plex')
    return (
      <svg viewBox="0 0 32 32" role="img">
        <path d="M8 4h7l9 12-9 12H8l9-12z" />
      </svg>
    );
  if (provider === 'spotify')
    return (
      <svg viewBox="0 0 32 32" role="img">
        <circle cx="16" cy="16" r="13" />
        <path
          className="logo-cut"
          d="M8.5 11.7c5.8-1.7 12.4-1 16.7 1.5M9.7 16.2c4.8-1.3 10.4-.7 14 1.3M10.8 20.3c3.9-1 8.2-.5 11.2 1.2"
        />
      </svg>
    );
  if (provider === 'musicbrainz')
    return (
      <svg viewBox="0 0 32 32" role="img">
        <path d="M16 2 29 9.5v13L16 30 3 22.5v-13z" />
        <path className="logo-cut filled" d="M8 20h2V12H8zm3.5 4h2V8h-2zm3.5-2h2V10h-2zm3.5 3h2V7h-2zm3.5-5h2v-8h-2z" />
      </svg>
    );
  return (
    <svg viewBox="0 0 32 32" role="img">
      <path d="M16 3a13 13 0 1 0 13 13A13 13 0 0 0 16 3m0 4a9 9 0 0 1 8.5 6H20a5 5 0 0 0-8 0H7.5A9 9 0 0 1 16 7m0 18a9 9 0 0 1-8.5-6H12a5 5 0 0 0 8 0h4.5a9 9 0 0 1-8.5 6" />
      <circle cx="16" cy="16" r="3" />
    </svg>
  );
}
function ServiceLink({
  name,
  provider,
  url,
  onClick,
}: {
  name: string;
  provider: 'lidarr' | 'plex' | 'musicbrainz' | 'apple' | 'spotify';
  url?: string;
  onClick?: () => void;
}) {
  const label = url ? `Open in ${name}` : `Link or find on ${name}`,
    content = (
      <>
        <span className={`service-mark ${provider}`} aria-hidden="true">
          <ServiceMark provider={provider} />
        </span>
        <span className="sr-only">{label}</span>
      </>
    );
  if (!url && !onClick) return null;
  return url ? (
    <a
      className="service-icon linked"
      href={url}
      target="_blank"
      rel="noreferrer"
      title={label}
      aria-label={label}
      data-label={name}
    >
      {content}
    </a>
  ) : (
    <button className="service-icon unlinked" onClick={onClick} title={label} aria-label={label} data-label={name}>
      {content}
    </button>
  );
}
function AttentionPanel({
  title,
  issues,
  close,
  openAlbum,
}: {
  title: string;
  issues: any[];
  close: () => void;
  openAlbum?: (id: string) => void;
}) {
  return (
    <section className="panel library-attention-panel">
      <div className="panel-head">
        <div>
          <h2>{title}</h2>
          <p>
            {issues.length
              ? `${issues.length} finding${issues.length === 1 ? '' : 's'} from the latest inventory and file audit.`
              : 'No detailed findings are currently available. Refresh the relevant inventories.'}
          </p>
        </div>
        <button onClick={close}>Close</button>
      </div>
      {issues.map((issue: any) => (
        <article key={issue.issue_id || `${issue.issue}-${issue.id || issue.plex_id || issue.title}`}>
          <div>
            <strong>{issue.issue || 'Needs attention'}</strong>
            <p>{[issue.album, issue.title].filter(Boolean).join(' · ')}</p>
            <small>{issue.reason || 'Review the current Lidarr, Plex, and file associations.'}</small>
          </div>
          <div className="actions">
            {openAlbum && issue.album_id && (
              <button onClick={() => openAlbum(String(issue.album_id))}>Review Album</button>
            )}
            {issue.plex_url && (
              <a href={issue.plex_url} target="_blank" rel="noreferrer">
                Open Plex ↗
              </a>
            )}
          </div>
        </article>
      ))}
    </section>
  );
}
function releaseType(row: any) {
  return ['Album', 'EP', 'Single'].includes(row.type) ? row.type : 'Other';
}
function isLive(row: any) {
  return (row.secondary_types || []).some((value: string) => value.toLowerCase() === 'live');
}
function releaseStatus(row: any) {
  if (row.library_state === 'In Library') return { tone: 'available', icon: '✓', text: row.status || 'In Library' };
  if (row.library_state === 'Wanted') return { tone: 'downloading', icon: '↓', text: row.status || 'Wanted' };
  return { tone: 'missing', icon: '−', text: row.status || 'Missing' };
}
function savedDirectoryView() {
  try {
    return localStorage.getItem('harmonia-library-view') === 'table' ? 'table' : 'cards';
  } catch {
    return 'cards';
  }
}

export default function Library({
  initialAlbumId = '',
  initialArtistId = '',
}: {
  initialAlbumId?: string;
  initialArtistId?: string;
}) {
  const cache = cacheFor(),
    saved = cache.ui || {};
  const account = useAccount(),
    admin = !!account?.admin,
    canIssues = admin || !!account?.can_library_issues,
    lidarrEnabled = account?.lidarr_enabled !== false;
  const [requestAlbum, setRequestAlbum] = useState<any>(null);
  const [data, setData] = useState<any>(cache.data),
    [error, setError] = useState(''),
    [query, setQuery] = useState(saved.query || ''),
    [statuses, setStatuses] = useState<string[]>(
      saved.statuses || (saved.status && saved.status !== 'All' ? [saved.status] : []),
    ),
    [releases, setReleases] = useState<string[]>(
      saved.releases || (saved.release && saved.release !== 'All' ? [saved.release] : []),
    ),
    [secondaryTypes, setSecondaryTypes] = useState<string[]>(() => {
      try {
        const v = JSON.parse(localStorage.getItem('harmonia-secondary-types') || 'null');
        if (Array.isArray(v)) return v;
      } catch {}
      return localStorage.getItem('harmonia-show-live') === 'false'
        ? ['Compilation', 'Remix']
        : ['Live', 'Compilation', 'Remix'];
    }),
    [filters, setFilters] = useState<string[]>(saved.filters || []),
    [sort, setSort] = useState(saved.sort || 'name:asc'),
    [directoryView, setDirectoryView] = useState<'cards' | 'table'>(saved.directoryView || savedDirectoryView()),
    [artist, setArtist] = useState<string>(saved.artist || ''),
    [album, setAlbum] = useState<any>(saved.album ? cache.albums[saved.album] : null),
    [tab, setTab] = useState(saved.tab === 'errors' ? 'library' : saved.tab || 'library'),
    [link, setLink] = useState<any>(null),
    [albumServiceLinks, setAlbumServiceLinks] = useState<false | 'musicbrainz' | 'apple' | 'spotify' | 'plex'>(false),
    [albumLink, setAlbumLink] = useState(false),
    [lidarrLink, setLidarrLink] = useState(false),
    [artistLinks, setArtistLinks] = useState<false | 'musicbrainz' | 'apple' | 'spotify' | 'plex'>(false),
    [artPicker, setArtPicker] = useState<ArtworkTarget | null>(null),
    [attentionOpen, setAttentionOpen] = useState(false),
    [candidates, setCandidates] = useState<any[]>([]),
    [albumCandidates, setAlbumCandidates] = useState<any[]>([]),
    [search, setSearch] = useState(''),
    [refreshing, setRefreshing] = useState(false),
    [message, setMessage] = useState(''),
    [opening, setOpening] = useState(false),
    [intentional, setIntentional] = useState(false),
    [working, setWorking] = useState(false);
  const [matchingSearching, setMatchingSearching] = useState(false);
  const matchSearchVersion = useRef(0);
  const [headerCollapsed, setHeaderCollapsed] = useState(false),
    [popularCollapsed, setPopularCollapsed] = useState(false);
  const scrolls = useRef<Record<string, number>>(saved.scrolls || {}),
    views = useRef<Record<string, any>>(saved.views || {}),
    alive = useRef(true),
    openVersion = useRef(0),
    artistMenu = useRef<HTMLDetailsElement>(null),
    albumMenu = useRef<HTMLDetailsElement>(null);
  const view = album
    ? 'album:' + album.album_id
    : tab === 'errors'
      ? 'issues'
      : artist
        ? 'artist:' + artist
        : 'artists';
  async function artistView(id: string, force = false) {
    const version = ++openVersion.current,
      stamp = readGeneration();
    setRefreshing(true);
    try {
      let detail = cache.artists[id];
      {
        detail = await request<any>('/api/library/artists/' + encodeURIComponent(id) + (force ? '?refresh=true' : ''));
        if (stamp === readGeneration()) cache.artists[id] = detail;
      }
      if (alive.current && version === openVersion.current) {
        setData((old: any) => {
          const base = old || cache.data || {};
          return {
            ...base,
            tracks_scanned: detail.tracks_scanned,
            plex_checked_at: detail.plex_checked_at,
            lidarr_checked_at: detail.lidarr_checked_at,
            artists: [...(base.artists || []).filter((a: any) => String(a.id) !== id), detail.artist],
            rows: detail.rows,
            errors: detail.errors,
          };
        });
        setError('');
      }
      return detail;
    } catch (e: any) {
      if (alive.current && version === openVersion.current) setError(e.message);
    } finally {
      if (alive.current && version === openVersion.current) setRefreshing(false);
    }
  }
  async function issueView(force = false) {
    const version = ++openVersion.current;
    let detail = cache.issues;
    {
      detail = await request<any>('/api/library/issues' + (force ? '?refresh=true' : ''));
      cache.issues = detail;
    }
    if (alive.current && version === openVersion.current) setData((old: any) => ({ ...old, ...detail }));
    return detail;
  }
  async function load(force = false, id = artist) {
    if (id) {
      await artistView(id, force);
      return;
    }
    const version = ++openVersion.current,
      stamp = readGeneration();
    setRefreshing(true);
    try {
      if (force) {
        cache.artists = {};
        cache.issues = undefined;
      }
      const d = await fetchLibrary(cache, force);
      if (alive.current && version === openVersion.current) {
        setData(d);
        setError('');
      }
    } catch (e: any) {
      if (alive.current && version === openVersion.current) setError(e.message);
    } finally {
      if (alive.current && version === openVersion.current) setRefreshing(false);
    }
  }
  useEffect(() => {
    const updated = (event: Event) => {
      const path = savedPath((event as CustomEvent).detail.path),
        current = album
          ? '/api/library/albums/' + encodeURIComponent(album.album_id)
          : artist
            ? '/api/library/artists/' + encodeURIComponent(artist)
            : '/api/library?view=directory&limit=2000';
      if (path !== savedPath(current)) return;
      cache.artists = {};
      cache.albums = {};
      cache.issues = undefined;
      if (album) void open(album.album_id);
      else void load();
    };
    window.addEventListener('saved-view-updated', updated);
    return () => window.removeEventListener('saved-view-updated', updated);
  }, [artist, album?.album_id, tab]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      openVersion.current++;
    };
  }, []);
  useEffect(() => {
    openVersion.current++;
    setAlbum(null);
    setAttentionOpen(false);
    if (initialAlbumId) void open(initialAlbumId);
    else if (initialArtistId) selectArtist(initialArtistId);
    else {
      setAlbum(null);
      setArtist('');
      setOpening(false);
      void load(false, '');
    }
  }, [initialAlbumId, initialArtistId]);
  useEffect(() => {
    const home = () => {
      openVersion.current++;
      setArtist('');
      setAlbum(null);
      setTab('library');
      setQuery('');
      setStatuses([]);
      setReleases([]);
      setFilters([]);
      setSort('name:asc');
      setArtistLinks(false);
      setArtPicker(null);
      location.hash = 'library';
      void load(false, '');
      window.scrollTo(0, 0);
    };
    window.addEventListener('library-home', home);
    return () => window.removeEventListener('library-home', home);
  }, []);
  useLayoutEffect(() => {
    window.scrollTo(0, scrolls.current[view] || 0);
    const rememberScroll = () => {
      scrolls.current[view] = window.scrollY;
    };
    window.addEventListener('scroll', rememberScroll, { passive: true });
    return () => window.removeEventListener('scroll', rememberScroll);
  }, [view]);
  useEffect(() => {
    cache.ui = {
      query,
      statuses,
      releases,
      filters,
      sort,
      directoryView,
      artist,
      album: album?.album_id,
      tab,
      scrolls: scrolls.current,
      views: views.current,
    };
    try {
      localStorage.setItem('harmonia-library-view', directoryView);
    } catch {}
  }, [query, statuses, releases, filters, sort, directoryView, artist, album, tab]);
  function remember() {
    views.current[artist || 'artists'] = { query, statuses, releases, sort };
    scrolls.current[view] = window.scrollY;
  }
  function restore(key: string) {
    const v = views.current[key] || {};
    setQuery(v.query || '');
    setStatuses(v.statuses || []);
    setReleases(v.releases || []);
    setSort(v.sort || (key === 'artists' ? 'name:asc' : 'year:desc'));
  }
  function selectArtist(id: string) {
    const target = 'library/artist/' + encodeURIComponent(id);
    if (location.hash.slice(1) !== target) {
      location.hash = target;
      return;
    }
    remember();
    setOpening(false);
    setArtist(id);
    restore(id);
    setAlbum(null);
    setAttentionOpen(false);
    setTab('library');
    void artistView(id);
  }
  function openIssues() {
    location.hash = 'issues';
  }
  function back() {
    openVersion.current++;
    setOpening(false);
    setRefreshing(false);
    setAttentionOpen(false);
    if (album) {
      const origin = albumOrigin()?.route;
      if (origin) {
        returnFromAlbum(origin);
        return;
      }
      const id = String(album.artist_id || artist || '');
      location.hash = id ? 'library/artist/' + encodeURIComponent(id) : 'library';
    } else {
      remember();
      restore('artists');
      location.hash = 'library';
    }
  }
  async function open(id: string, force = false) {
    const target = 'library/album/' + encodeURIComponent(id);
    if (location.hash.slice(1) !== target) {
      location.hash = target;
      return;
    }
    const version = ++openVersion.current,
      stamp = readGeneration();
    scrolls.current[view] = window.scrollY;
    setOpening(true);
    setRefreshing(false);
    setError('');
    const row = data?.rows?.find((r: any) => r.album_id === id);
    if (row && !artist) setArtist(String(row.artist_id));
    setAlbum(cache.albums[id] || null);
    setAttentionOpen(albumOrigin()?.route === 'issues');
    try {
      const d: any = await request('/api/library/albums/' + encodeURIComponent(id) + (force ? '?refresh=true' : ''));
      if (stamp === readGeneration()) cache.albums[id] = d;
      if (alive.current && version === openVersion.current) {
        setAlbum(d);
        if (albumOrigin()?.route === 'issues') setAttentionOpen(true);
        if (d.artist_id) {
          setArtist(String(d.artist_id));
        }
      }
    } catch (e: any) {
      if (alive.current && version === openVersion.current) setError(e.message);
    } finally {
      if (alive.current && version === openVersion.current) setOpening(false);
    }
  }
  async function searchInventory(kind: 'plex-tracks' | 'plex-albums' | 'lidarr-albums', q: string) {
    const version = ++matchSearchVersion.current;
    setSearch(q);
    setMatchingSearching(true);
    setError('');
    try {
      const rows = await request<any[]>('/api/library/' + kind + '?q=' + encodeURIComponent(q));
      if (version === matchSearchVersion.current) {
        if (kind === 'plex-tracks') setCandidates(rows);
        else setAlbumCandidates(rows);
      }
    } catch (e: any) {
      if (version === matchSearchVersion.current) setError(e.message);
    } finally {
      if (version === matchSearchVersion.current) setMatchingSearching(false);
    }
  }
  function find(q: string) {
    return searchInventory('plex-tracks', q);
  }
  async function save(id: string | null) {
    try {
      await request('/api/library/tracks/' + link.id + '/link', {
        method: 'PUT',
        body: JSON.stringify({ plex_id: id }),
      });
      setLink(null);
      await open(album.album_id, true);
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  }
  function findPlexAlbums(q: string) {
    return searchInventory('plex-albums', q);
  }
  async function saveAlbumLink(id: string | null) {
    setWorking(true);
    try {
      const result = await request<any>('/api/library/albums/' + encodeURIComponent(album.album_id) + '/plex-link', {
        method: 'PUT',
        body: JSON.stringify({ plex_album_id: id }),
      });
      setAlbumLink(false);
      setMessage(
        id
          ? `Plex album linked. ${result.linked_tracks} of ${result.total_tracks} imported tracks were associated.`
          : 'Plex album link removed.',
      );
      delete cache.albums[album.album_id];
      await open(album.album_id, true);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setWorking(false);
    }
  }
  function openAlbumLink() {
    if (album.plex_only) {
      setLidarrLink(true);
      void findLidarrAlbums(album.title);
      return;
    }
    setAlbumLink(true);
    setAlbumCandidates([]);
    const value = `${album.artist} ${album.title}`;
    setSearch(value);
    void findPlexAlbums(value);
  }
  async function metadata() {
    try {
      await request<any>('/api/library/artists/' + encodeURIComponent(artist) + '/metadata', { method: 'POST' });
      setMessage('');
      window.dispatchEvent(new Event('jobs-refresh'));
    } catch (e: any) {
      setError(e.message);
    }
  }
  async function addAlbum(monitor?: boolean) {
    if (!album?.musicbrainz_id || working) return;
    setWorking(true);
    setError('');
    try {
      if (monitor !== undefined) {
        const job = await request<any>('/api/lidarr/search-existing', {
          method: 'POST',
          body: JSON.stringify({ album_id: album.musicbrainz_id, monitor_album: monitor, source_artist: album.artist }),
        });
        window.dispatchEvent(
          new CustomEvent('bridge-notice', { detail: { message: 'Album search queued.', job_id: job.id } }),
        );
        window.dispatchEvent(new Event('lidarr-requested'));
        return;
      }
      const settings = await request<any>('/api/settings/lidarr');
      const defaults: any = {};
      for (const key of [
        'root_folder',
        'quality_profile_id',
        'metadata_profile_id',
        'monitor',
        'monitor_new',
        'monitor_album',
        'search_now',
        'tags',
        'tag_existing',
      ])
        defaults[key] = settings[key];
      const preview = await request<any>('/api/lidarr/preview', {
        method: 'POST',
        body: JSON.stringify({
          ...defaults,

          album_id: album.musicbrainz_id,
        }),
      });
      const job = await request<any>('/api/lidarr/add', {
        method: 'POST',
        body: JSON.stringify({ preview_id: preview.preview_id, source_title: '', source_artist: album.artist }),
      });
      setMessage('');
      window.dispatchEvent(
        new CustomEvent('bridge-notice', {
          detail: { message: `Requested in Lidarr: ${album.title}.`, job_id: job.id },
        }),
      );
      window.dispatchEvent(new Event('lidarr-requested'));
      window.dispatchEvent(new Event('jobs-refresh'));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setWorking(false);
    }
  }
  async function blockAlbum() {
    if (!album) return;
    setWorking(true);
    try {
      const title = album.title;
      await request('/api/discover/blocked-albums', {
        method: 'POST',
        body: JSON.stringify({ album: title, artist: album.artist, mbid: album.musicbrainz_id || '' }),
      });
      delete cache.albums[album.album_id];
      cache.artists = {};
      cache.at = 0;
      setAlbum(null);
      await load(true);
      setMessage(`${title} was blocklisted and hidden from Discover and Library.`);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setWorking(false);
    }
  }
  async function runAudit(verify = false) {
    setWorking(true);
    try {
      await request<any>('/api/library/file-audit', {
        method: 'POST',
        body: JSON.stringify({ verify_duplicates: verify }),
      });
      setMessage('');
      window.dispatchEvent(new Event('jobs-refresh'));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setWorking(false);
    }
  }
  async function reviewIssue(t: any) {
    setWorking(true);
    try {
      await request('/api/library/issues/' + t.issue_id + '/review', {
        method: 'PUT',
        body: JSON.stringify({ intentional: !t.intentional }),
      });
      cache.issues = undefined;
      await issueView(true);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setWorking(false);
    }
  }
  const current = (data?.artists || []).find((a: any) => String(a.id) === artist);
  const [field, direction] = sort.split(':');
  const compare = (a: any, b: any) =>
    String(a[field] ?? '').localeCompare(String(b[field] ?? ''), undefined, { numeric: true, sensitivity: 'base' }) *
    (direction === 'desc' ? -1 : 1);
  function clearAlbumFilters() {
    setQuery('');
    setStatuses([]);
    setReleases([]);
    setSecondaryTypes(['Live', 'Compilation', 'Remix']);
    localStorage.setItem('harmonia-secondary-types', JSON.stringify(['Live', 'Compilation', 'Remix']));
  }
  const rows = (data?.rows || [])
    .filter(
      (r: any) =>
        (!artist || String(r.artist_id) === artist) &&
        (r.secondary_types || []).every(
          (v: string) =>
            !['live', 'compilation', 'remix'].includes(v.toLowerCase()) ||
            secondaryTypes.some((x) => x.toLowerCase() === v.toLowerCase()),
        ) &&
        `${r.artist} ${r.title}`.toLowerCase().includes(query.toLowerCase()) &&
        (!statuses.length || statuses.includes(r.library_state)) &&
        (!releases.length || releases.includes(releaseType(r))),
    )
    .sort(compare);
  const artists = (data?.artists || [])
    .filter((a: any) => `${a.name} ${(a.genres || []).join(' ')}`.toLowerCase().includes(query.toLowerCase()))
    .sort(compare);
  function findLidarrAlbums(q: string) {
    setAlbumCandidates([]);
    return searchInventory('lidarr-albums', q);
  }
  async function linkLidarrAlbum(id: string) {
    setWorking(true);
    setError('');
    try {
      await request('/api/library/plex-albums/' + encodeURIComponent(album.plex_album_id) + '/lidarr-link', {
        method: 'PUT',
        body: JSON.stringify({ album_id: id }),
      });
      cache.albums = {};
      cache.artists = {};
      cache.issues = undefined;
      setLidarrLink(false);
      setMessage('Album association saved.');
      await open(id, true);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setWorking(false);
    }
  }
  const issues = (data?.errors || []).filter(
    (t: any) =>
      (intentional || !t.intentional) &&
      filterMatches(filters, (f) => t.issue === f) &&
      `${t.artist} ${t.album} ${t.title}`.toLowerCase().includes(query.toLowerCase()),
  );
  const issueGroups = Object.values(
    issues.reduce(
      (
        groups: Record<string, { key: string; artist: string; album: string; album_id?: string; rows: any[] }>,
        issue: any,
      ) => {
        const key = `${issue.artist || 'Unknown artist'}\u0000${issue.album || 'Unknown album'}`;
        if (!groups[key])
          groups[key] = {
            key,
            artist: issue.artist || 'Unknown artist',
            album: issue.album || 'Unknown album',
            album_id: issue.album_id,
            rows: [],
          };
        groups[key].rows.push(issue);
        return groups;
      },
      {},
    ),
  );
  const currentRows = (data?.rows || []).filter((r: any) => String(r.artist_id) === artist);
  const artistIssues = (data?.errors || []).filter(
    (r: any) =>
      r.issue !== 'iTunes Match review' &&
      (String(r.artist_id || '') === artist ||
        (!r.artist_id && String(r.artist || '').toLowerCase() === String(current?.name || '').toLowerCase())),
  );
  const albumIssues = (Array.isArray(album?.issues) ? album.issues : []).filter(
    (r: any) => r.issue !== 'iTunes Match review',
  );
  const portraitArt = current?.portrait_artwork || current?.artwork || currentRows.find((r: any) => r.artwork)?.artwork;
  const heroArt = current?.hero_artwork;
  const issueCount =
    data?.issue_count ??
    data?.errors?.filter((r: any) => !r.intentional && r.issue !== 'iTunes Match review').length ??
    0;
  async function refresh() {
    const albumId = album?.album_id;
    cache.albums = {};
    cache.artists = {};
    cache.issues = undefined;
    cache.at = 0;
    if (albumId) await open(albumId, true);
    else await load(true);
  }
  function closeAlbumMenu() {
    if (albumMenu.current) albumMenu.current.open = false;
  }
  function closeArtistMenu() {
    if (artistMenu.current) artistMenu.current.open = false;
  }

  return (
    <div className="library-page">
      {initialAlbumId && !album ? (
        <header className="library-page-heading">
          <div>
            <button className="text-button library-breadcrumb" onClick={back}>
              ‹ Library
            </button>
            <h1>Album</h1>
          </div>
        </header>
      ) : tab === 'errors' ? (
        <>
          <header className="library-page-heading">
            <div>
              <button
                className="text-button library-breadcrumb"
                onClick={() => {
                  setTab('library');
                  setAlbum(null);
                }}
              >
                ‹ Library
              </button>
              <h1>Issues</h1>
              <p>Review inventory links and optional read-only file evidence.</p>
            </div>
            <button
              className="icon-button"
              disabled={refreshing || working}
              onClick={refresh}
              aria-label="Refresh library"
            >
              <Icon name="refresh" />
            </button>
          </header>
          <div className="library-toolbar">
            <input
              placeholder="Filter issues"
              aria-label="Filter issues"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <FilterMenu
              choices={[
                'Incomplete Plex metadata',
                'Broken track association',
                'Broken album association',
                'Upgrade candidate',
                '24-bit FLAC',
                'iTunes Match review',
                'Lidarr naming mismatch',
                'Identical files',
                'Hard-linked paths',
                'Possible alternate copies',
                'Duplicate Plex entries',
                'Possible duplicate files',
                'Missing imported file',
                'Unmanaged file',
                'Unmapped path',
                'Link needs review',
                'Plex-only / unlinked',
                'Audit unavailable',
                'Tag read error',
              ]}
              value={filters}
              onChange={setFilters}
            />
          </div>
        </>
      ) : album ? (
        <header className="library-page-heading">
          <div>
            <button className="text-button library-breadcrumb" onClick={back}>
              ‹ {albumReturnLabel(current?.name || album.artist)}
            </button>
          </div>
          <button className="icon-button" disabled={refreshing || working} onClick={refresh} aria-label="Refresh album">
            <Icon name="refresh" />
          </button>
        </header>
      ) : current ? (
        <>
          <button className="text-button library-breadcrumb artist-clean-breadcrumb" onClick={back}>
            ‹ Artists
          </button>
          <section className={`artist-hero ${heroArt ? 'has-wide-hero' : ''} ${headerCollapsed ? 'is-compact' : ''}`}>
            <button
              className="artist-collapse collapse-control"
              aria-label={headerCollapsed ? 'Expand artist header' : 'Collapse artist header'}
              aria-expanded={!headerCollapsed}
              onClick={() => setHeaderCollapsed((v) => !v)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d={headerCollapsed ? 'm6 9 6 6 6-6' : 'm6 15 6-6 6 6'} />
              </svg>
            </button>
            {heroArt && (
              <div className="artist-hero-backdrop">
                <img src={heroArt} alt="" />
              </div>
            )}
            <button
              className="artwork-trigger artist-artwork-trigger"
              title="Choose artist portrait"
              aria-label="Choose artist portrait"
              disabled={!admin || !lidarrEnabled}
              onClick={() =>
                setArtPicker({ target: 'artist', id: String(current.id), kind: 'portrait', name: current.name })
              }
            >
              <Artwork src={portraitArt} label={current.name} className="artist-hero-art" />
            </button>
            <div className="artist-hero-copy">
              <h1>{current.name}</h1>
              <div className="artist-genres">
                {(current.genres || []).map((genre: string) => (
                  <span key={genre}>{genre}</span>
                ))}
              </div>
              {current.description ? (
                <p>{current.description}</p>
              ) : (
                <p className="muted">
                  No artist description is available from the selected source. Refresh metadata or review Metadata
                  Sources in Settings.
                </p>
              )}
              <div className="artist-service-links">
                <ServiceLink name="Lidarr" provider="lidarr" url={current.lidarr_url} />
                <ServiceLink
                  name="Plex"
                  provider="plex"
                  url={current.plex_url}
                  onClick={admin ? () => setArtistLinks('plex') : undefined}
                />
                <ServiceLink
                  name="MusicBrainz"
                  provider="musicbrainz"
                  url={current.mbid ? 'https://musicbrainz.org/artist/' + current.mbid : ''}
                  onClick={admin ? () => setArtistLinks('musicbrainz') : undefined}
                />
                <ServiceLink
                  name="Apple Music"
                  provider="apple"
                  url={current.itunes_url}
                  onClick={admin ? () => setArtistLinks('apple') : undefined}
                />
                <ServiceLink
                  name="Spotify"
                  provider="spotify"
                  url={current.spotify_url}
                  onClick={admin ? () => setArtistLinks('spotify') : undefined}
                />
              </div>
              <div className="artist-summary">
                <strong>{current.album_count} releases</strong>
                <span>{current.available_count} available</span>
                {admin && current.attention_count > 0 && (
                  <button className="attention text-button" onClick={() => setAttentionOpen((v) => !v)}>
                    ! &nbsp;{current.attention_count} release{current.attention_count === 1 ? '' : 's'} need attention
                  </button>
                )}
              </div>
            </div>
            {admin && (
              <details className="artist-overflow" ref={artistMenu}>
                <summary className="icon-button" aria-label="Artist actions">
                  •••
                </summary>
                <div className="row-menu">
                  <button
                    disabled={!lidarrEnabled}
                    onClick={() => {
                      closeArtistMenu();
                      void metadata();
                    }}
                  >
                    Refresh Metadata
                  </button>
                  <button
                    onClick={() => {
                      closeArtistMenu();
                      setArtistLinks('musicbrainz');
                    }}
                  >
                    Manage Artist Links
                  </button>
                  <button
                    onClick={() => {
                      closeArtistMenu();
                      setArtPicker({ target: 'artist', id: String(current.id), kind: 'portrait', name: current.name });
                    }}
                  >
                    Choose Portrait
                  </button>
                  <button
                    onClick={() => {
                      closeArtistMenu();
                      setArtPicker({ target: 'artist', id: String(current.id), kind: 'hero', name: current.name });
                    }}
                  >
                    Choose Background
                  </button>
                </div>
              </details>
            )}
          </section>
          {admin && attentionOpen && (
            <AttentionPanel
              title={`${current.name} · Needs attention`}
              issues={artistIssues}
              close={() => setAttentionOpen(false)}
              openAlbum={(id) => {
                setAttentionOpen(false);
                void open(id);
              }}
            />
          )}
          {!!current.popular_tracks?.length && (
            <section className="artist-popular panel">
              <div className="panel-head">
                <div>
                  <h2>Popular Tracks</h2>
                  <p>Listening activity from Last.fm</p>
                </div>
                <button
                  className="collapse-control"
                  aria-label={popularCollapsed ? 'Expand popular tracks' : 'Collapse popular tracks'}
                  aria-expanded={!popularCollapsed}
                  onClick={() => setPopularCollapsed((v) => !v)}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d={popularCollapsed ? 'm6 9 6 6 6-6' : 'm6 15 6-6 6 6'} />
                  </svg>
                </button>
              </div>
              {!popularCollapsed && (
                <ol>
                  {current.popular_tracks.map((track: any) => (
                    <li key={track.name}>
                      <a href={track.url} target="_blank" rel="noreferrer">
                        <strong>{track.name}</strong>
                        <span>{Number(track.playcount || 0).toLocaleString()} plays</span>
                      </a>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          )}
          <div className="library-toolbar artist-library-toolbar">
            <input
              placeholder="Filter albums…"
              aria-label="Filter albums"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <div className="library-segmented" aria-label="Album availability">
              {['All', 'In Library', 'Missing', 'Wanted'].map((v) => (
                <button
                  aria-pressed={v === 'All' ? !statuses.length : statuses.includes(v)}
                  key={v}
                  onClick={() =>
                    setStatuses(
                      v === 'All' ? [] : statuses.includes(v) ? statuses.filter((x) => x !== v) : [...statuses, v],
                    )
                  }
                >
                  {v}
                </button>
              ))}
            </div>
            <SortMenu
              useChoiceLabels
              choices={{ 'year:desc': 'Release date', 'title:asc': 'Album' }}
              value={sort}
              onChange={setSort}
            />
            <SecondaryTypesMenu
              value={secondaryTypes}
              onChange={(v) => {
                setSecondaryTypes(v);
                localStorage.setItem('harmonia-secondary-types', JSON.stringify(v));
              }}
            />
            <div className="library-segmented release-types" aria-label="Release type">
              {['All', 'Album', 'EP', 'Single', 'Other'].map((v) => (
                <button
                  aria-pressed={v === 'All' ? !releases.length : releases.includes(v)}
                  key={v}
                  onClick={() =>
                    setReleases(
                      v === 'All' ? [] : releases.includes(v) ? releases.filter((x) => x !== v) : [...releases, v],
                    )
                  }
                >
                  {v === 'All' ? 'All releases' : v === 'Album' ? 'Albums' : v === 'Other' ? 'Other' : v + 's'}
                </button>
              ))}
            </div>
          </div>
          {(query || statuses.length > 0 || releases.length > 0 || secondaryTypes.length < 3) && (
            <div className="filter-chips">
              {query && <button onClick={() => setQuery('')}>Search: {query} ×</button>}
              {statuses.map((v) => (
                <button key={v} onClick={() => setStatuses(statuses.filter((x) => x !== v))}>
                  {v} ×
                </button>
              ))}
              {releases.map((v) => (
                <button key={v} onClick={() => setReleases(releases.filter((x) => x !== v))}>
                  {v} ×
                </button>
              ))}
              {['Live', 'Compilation', 'Remix']
                .filter((v) => !secondaryTypes.includes(v))
                .map((v) => (
                  <button
                    key={v}
                    onClick={() => {
                      const next = [...secondaryTypes, v];
                      setSecondaryTypes(next);
                      localStorage.setItem('harmonia-secondary-types', JSON.stringify(next));
                    }}
                  >
                    Not {v} ×
                  </button>
                ))}
              <button className="clear-button" onClick={clearAlbumFilters}>
                Clear Filters
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <header className="library-page-heading">
            <div>
              <h1>Music Library</h1>
              {canIssues && (
                <button type="button" className="text-button" onClick={openIssues}>
                  Library diagnostics →
                </button>
              )}
              <p>
                {data
                  ? `${data.total_artists ?? data.artists.length} artists · ${data.release_count ?? data.rows?.length ?? 0} releases in ${lidarrEnabled ? 'Lidarr' : 'Plex'}`
                  : 'Lidarr collection · mapped files · Plex playback'}
              </p>
            </div>
            <div className="actions">
              <button
                className="icon-button"
                disabled={refreshing || working}
                onClick={refresh}
                aria-label="Refresh library"
              >
                <Icon name="refresh" />
              </button>
            </div>
          </header>
          <div className="library-toolbar">
            <input
              placeholder="Filter artists"
              aria-label="Filter artists"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <SortMenu
              choices={{
                'name:asc': 'Artist',
                'album_count:desc': 'Releases',
                'available_count:desc': 'Available',
                ...(admin ? { 'attention_count:desc': 'Needs attention' } : {}),
              }}
              value={sort}
              onChange={setSort}
            />
            <div className="library-view-switcher" aria-label="Library view">
              <button
                aria-pressed={directoryView === 'cards'}
                title="Cards view"
                aria-label="Cards view"
                onClick={() => setDirectoryView('cards')}
              >
                <Icon name="expanded" />
                <span>Cards</span>
              </button>
              <button
                aria-pressed={directoryView === 'table'}
                title="Table view"
                aria-label="Table view"
                onClick={() => setDirectoryView('table')}
              >
                <Icon name="compact" />
                <span>Table</span>
              </button>
            </div>
          </div>
        </>
      )}

      {message && (
        <p className="library-notice" role="status">
          {message}
        </p>
      )}
      {error && <ErrorNotice error={error} />}
      {!data && !album && !opening && !initialAlbumId && (
        <p role="status">{initialArtistId ? 'Loading artist…' : 'Loading library…'}</p>
      )}
      {data && refreshing && <small role="status">Refreshing…</small>}
      {opening && <small role="status">Loading album…</small>}
      {lidarrEnabled && data && !data.tracks_scanned && (
        <p className="library-notice">
          Run a Lidarr Library Scan in Settings → Jobs &amp; Cache to populate track identities and links.
        </p>
      )}

      {initialAlbumId && !album ? null : tab === 'errors' ? (
        <section className="panel library-issues">
          <div className="panel-head">
            <div>
              <h2>{issues.length} findings</h2>
              <p>Possible copies may be intentional; only verified hashes establish identical files.</p>
            </div>
            <div className="actions">
              {data?.audit?.enabled ? (
                <>
                  <button disabled={working} onClick={() => runAudit()}>
                    Recheck Files
                  </button>
                  <button disabled={working} onClick={() => runAudit(true)}>
                    Verify Duplicates
                  </button>
                </>
              ) : (
                <a href="#settings/file-tools">Enable Scan Local Files</a>
              )}
            </div>
          </div>
          <label className="playlist-choice">
            <input type="checkbox" checked={intentional} onChange={(e) => setIntentional(e.target.checked)} />
            Show intentional
          </label>
          <p className="muted">
            {data?.audit?.checked_at
              ? `Files checked ${new Date(data.audit.checked_at * 1000).toLocaleString()}${data.audit.stale ? ' · Stale — recheck' : ''}`
              : 'Files have not been audited.'}
          </p>
          {issueGroups.map((group: any) => (
            <details className="library-issue-group" key={group.key} open>
              <summary>
                <span>
                  <strong>{group.album}</strong>
                  <small>{group.artist}</small>
                </span>
                <span>
                  {group.rows.length} finding{group.rows.length === 1 ? '' : 's'}
                </span>
              </summary>
              {group.rows.map((t: any) => (
                <article className="missing-row" key={t.issue_id}>
                  <div className="grow">
                    <strong>{t.title}</strong>
                    <span className="pill">
                      {t.issue}
                      {t.intentional ? ' · Intentional' : ''}
                      {t.stale ? ' · Stale evidence' : ''}
                    </span>
                    <p>{t.reason}</p>
                    <details>
                      <summary>Review file evidence ({t.files.length})</summary>
                      {t.files.map((f: string) => (
                        <div key={f}>
                          <PathLink value={f} />
                        </div>
                      ))}
                      {t.evidence?.sha256 && <p className="audit-hash">SHA-256: {t.evidence.sha256}</p>}
                    </details>
                  </div>
                  <div className="actions">
                    <button disabled={working} onClick={() => reviewIssue(t)}>
                      {t.intentional ? 'Reopen Issue' : 'Mark Intentional'}
                    </button>
                    {t.album_id && (
                      <button
                        onClick={() => {
                          setTab('library');
                          void open(t.album_id);
                        }}
                      >
                        Review Album
                      </button>
                    )}
                    {t.plex_url && (
                      <a href={t.plex_url} target="_blank" rel="noreferrer">
                        Open Plex ↗
                      </a>
                    )}
                  </div>
                </article>
              ))}
            </details>
          ))}
          {data && !issues.length && <p>No issues match this view.</p>}
        </section>
      ) : album ? (
        <section className="album-detail">
          <section className="album-detail-hero album-hero-panel">
            <button
              className="artwork-trigger album-artwork-trigger"
              title="Choose album cover"
              aria-label="Choose album cover"
              disabled={!admin}
              onClick={() =>
                setArtPicker({
                  target: 'album',
                  id: String(album.album_id),
                  kind: 'cover',
                  name: `${album.title} — ${album.artist}`,
                  plexLinked: album.plex_linked,
                })
              }
            >
              <Artwork src={album.artwork} label={album.title} />
            </button>
            <div className="album-hero-copy">
              <p className="eyebrow">
                {album.type || 'Album'}
                {album.year ? ` · ${album.year}` : ''}
              </p>
              <h1>{album.title}</h1>
              <h2>{album.artist}</h2>
              <div className="artist-service-links" aria-label="Album services">
                <ServiceLink name="Lidarr" provider="lidarr" url={album.lidarr_url} />
                <ServiceLink
                  name="Plex"
                  provider="plex"
                  url={album.plex_url}
                  onClick={admin && lidarrEnabled ? () => setAlbumServiceLinks('plex') : undefined}
                />
                <ServiceLink
                  name="MusicBrainz"
                  provider="musicbrainz"
                  url={album.musicbrainz_url || ''}
                  onClick={admin ? () => setAlbumServiceLinks('musicbrainz') : undefined}
                />
                <ServiceLink
                  name="Apple Music"
                  provider="apple"
                  url={album.itunes_url}
                  onClick={admin ? () => setAlbumServiceLinks('apple') : undefined}
                />
                <ServiceLink
                  name="Spotify"
                  provider="spotify"
                  url={album.spotify_url}
                  onClick={admin ? () => setAlbumServiceLinks('spotify') : undefined}
                />
              </div>
              <div className="artist-summary album-summary">
                <strong>{album.library_state}</strong>
                <span>
                  {album.in_lidarr
                    ? album.monitored
                      ? 'Monitored in Lidarr'
                      : 'Not monitored in Lidarr'
                    : album.linked_lidarr_album_id
                      ? 'Album associated with Lidarr'
                      : lidarrEnabled
                        ? 'Not linked to Lidarr'
                        : 'Plex library'}
                </span>
                {album.in_lidarr && <span>{album.statistics?.trackFileCount || 0} files</span>}
                {admin && albumIssues.length > 0 && (
                  <button className="attention text-button" onClick={() => setAttentionOpen((v) => !v)}>
                    ! {albumIssues.length} issue{albumIssues.length === 1 ? '' : 's'}
                  </button>
                )}
              </div>
              {album.linked_lidarr_album_id && (
                <button
                  className="text-button album-associated-link"
                  onClick={() => open(album.linked_lidarr_album_id)}
                >
                  Review linked Lidarr album
                </button>
              )}
            </div>
            {admin && (
              <details className="artist-overflow album-overflow" ref={albumMenu}>
                <summary className="icon-button" aria-label="Album actions">
                  •••
                </summary>
                <div className="row-menu">
                  <button
                    onClick={() => {
                      closeAlbumMenu();
                      setAlbumServiceLinks('musicbrainz');
                    }}
                  >
                    Manage Album Links
                  </button>
                  <button
                    onClick={() => {
                      closeAlbumMenu();
                      setArtPicker({
                        target: 'album',
                        id: String(album.album_id),
                        kind: 'cover',
                        name: `${album.title} — ${album.artist}`,
                        plexLinked: album.plex_linked,
                      });
                    }}
                  >
                    Choose Artwork
                  </button>
                  <button
                    disabled={working}
                    onClick={() => {
                      closeAlbumMenu();
                      void blockAlbum();
                    }}
                  >
                    Blocklist Album
                  </button>
                </div>
              </details>
            )}
          </section>
          {admin && attentionOpen && (
            <section className="panel album-issue-actions">
              <div className="panel-head">
                <h2>Album Issues · {albumIssues.length}</h2>
                <button onClick={() => setAttentionOpen(false)}>Close</button>
              </div>
              {albumIssues.map((issue: any) => (
                <article className="issue-finding" key={issue.issue_id}>
                  <strong>
                    {issue.title} · {issue.issue}
                  </strong>
                  <p>{issue.reason}</p>
                  {issue.evidence?.expected_path && (
                    <p>
                      Current: <PathLink value={issue.evidence.existing_path} />
                      Expected: <PathLink value={issue.evidence.expected_path} />
                    </p>
                  )}
                  {issue.evidence?.sha256 && <p className="audit-hash">SHA-256: {issue.evidence.sha256}</p>}
                  {(issue.files || []).map((path: string) => (
                    <PathLink key={path} value={path} />
                  ))}
                  {admin && (
                    <div className="actions">
                      {['Link needs review', 'Plex-only / unlinked', 'Album identity needs review'].includes(
                        issue.issue,
                      ) && (
                        <button onClick={openAlbumLink}>
                          {album.plex_only ? 'Link to Lidarr' : 'Review Plex Album Link'}
                        </button>
                      )}
                      <button
                        disabled={working}
                        onClick={async () => {
                          setWorking(true);
                          try {
                            await request('/api/library/issues/' + issue.issue_id + '/review', {
                              method: 'PUT',
                              body: JSON.stringify({ intentional: !issue.intentional }),
                            });
                            await open(album.album_id, true);
                          } catch (e: any) {
                            setError(e.message);
                          } finally {
                            setWorking(false);
                          }
                        }}
                      >
                        {issue.intentional ? 'Reopen Issue' : 'Mark Intentional'}
                      </button>
                    </div>
                  )}
                </article>
              ))}
            </section>
          )}
          {album.plex_only && lidarrEnabled ? (
            <section className="panel selected-release">
              <div>
                <span className="eyebrow">Album association</span>
                <p>
                  {album.linked_lidarr_album_id
                    ? 'An album association is saved. Track links still require matching recordings.'
                    : 'Choose the same album in your Lidarr library. Saving an association does not request or download a new album.'}
                </p>
              </div>
              {admin && (
                <button disabled={working} onClick={openAlbumLink}>
                  Link to Lidarr
                </button>
              )}
            </section>
          ) : album.plex_only ? (
            <section className="panel">
              <p>Saved Plex album · {album.track_count} tracks</p>
            </section>
          ) : album.in_lidarr ? (
            <section className="panel selected-release">
              <div>
                <span className="eyebrow">Selected release</span>
                {(album.releases || [])
                  .filter((r: any) => r.monitored)
                  .map((r: any) => (
                    <p key={r.id}>
                      <strong>{r.title}</strong>
                      <br />
                      {[r.releaseDate, r.country, r.format, r.label, r.trackCount && `${r.trackCount} tracks`]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  ))}
                {!(album.releases || []).some((r: any) => r.monitored) && (
                  <p>No specific release selected in the current Lidarr scan.</p>
                )}
              </div>
            </section>
          ) : (
            <section className="panel selected-release">
              <div>
                <span className="eyebrow">Missing</span>
                <p>Check current Lidarr availability before requesting this album.</p>
              </div>
              {lidarrEnabled && (admin || account?.can_request) && album.musicbrainz_id && (
                <AlbumAvailability
                  key={album.musicbrainz_id}
                  id={album.musicbrainz_id}
                  busy={working}
                  onRequest={() =>
                    admin ? void addAlbum() : setRequestAlbum({ artist: album.artist, album: album.title, title: '' })
                  }
                  onSearch={admin ? (monitor) => void addAlbum(monitor) : undefined}
                />
              )}
            </section>
          )}
          {(album.in_lidarr || album.plex_only) && (
            <section className="panel album-track-panel">
              <div className="panel-head">
                <div>
                  <h2>Tracks</h2>
                  <p>Ordered by disc and track number.</p>
                </div>
              </div>
              {album.tracks.map((t: any) => (
                <article className="album-track-row" key={t.id}>
                  <span className="track-position">
                    {Number(t.disc_number) > 1 ? `${t.disc_number}.` : ''}
                    {t.track_number || '—'}
                  </span>
                  <div className="grow">
                    <strong>{t.title}</strong>
                    <small>
                      {album.plex_only
                        ? 'In Plex'
                        : t.link
                          ? `Linked to Plex · ${t.link.method}`
                          : t.file
                            ? 'Awaiting Plex / link review'
                            : 'Awaiting Download'}
                    </small>
                    {t.file && (
                      <details>
                        <summary>File paths</summary>
                        <small>Lidarr path</small>
                        <PathLink value={t.lidarr_file || t.file} />
                        <small>Mapped local path</small>
                        <PathLink value={t.local_path} />
                        <small>
                          {t.file_audit_status || 'Not checked'}
                          {t.file_audit_checked_at
                            ? ` · ${new Date(t.file_audit_checked_at * 1000).toLocaleString()}`
                            : ''}
                        </small>
                      </details>
                    )}
                    {t.plex && (
                      <small>
                        Plex: {t.plex.title} · {t.plex.album}
                      </small>
                    )}
                  </div>
                  {t.plex_url && (
                    <a className="small-button" href={t.plex_url} target="_blank" rel="noreferrer">
                      Plex ↗
                    </a>
                  )}
                  {admin && !album.plex_only && (
                    <button
                      className="small-button"
                      disabled={!t.file}
                      onClick={() => {
                        setLink(t);
                        void find(t.title);
                      }}
                    >
                      Review Link
                    </button>
                  )}
                </article>
              ))}
            </section>
          )}
        </section>
      ) : !artist ? (
        <>
          {directoryView === 'table' ? (
            <div className="artist-table-wrap">
              <table className="artist-table">
                <thead>
                  <tr>
                    <th>Artist</th>
                    <th>Releases</th>
                    <th>Available</th>
                    {admin && <th>Needs attention</th>}
                    <th>Genre</th>
                  </tr>
                </thead>
                <tbody>
                  {artists.map((a: any) => {
                    const art =
                      a.artwork ||
                      (data.rows || []).find((r: any) => String(r.artist_id) === String(a.id) && r.artwork)?.artwork;
                    return (
                      <tr
                        key={a.id}
                        onClick={(e) => {
                          if (!(e.target as HTMLElement).closest('button')) selectArtist(String(a.id));
                        }}
                      >
                        <td>
                          <button className="artist-table-name" onClick={() => selectArtist(String(a.id))}>
                            <Artwork src={art} label={a.name} />
                            <strong>{a.name}</strong>
                          </button>
                        </td>
                        <td>{a.album_count}</td>
                        <td>{a.available_count}</td>
                        {admin && (
                          <td>
                            {a.attention_count > 0 ? (
                              <span className="library-status attention">
                                {a.attention_count} release{a.attention_count === 1 ? '' : 's'}
                              </span>
                            ) : (
                              <span className="muted">—</span>
                            )}
                          </td>
                        )}
                        <td>{a.genres?.[0] || <span className="muted">—</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <section className="artist-directory">
              {artists.map((a: any) => {
                const art =
                  a.artwork ||
                  (data.rows || []).find((r: any) => String(r.artist_id) === String(a.id) && r.artwork)?.artwork;
                return (
                  <article className="artist-directory-card" key={a.id}>
                    <button className="artist-directory-main" onClick={() => selectArtist(String(a.id))}>
                      <Artwork src={art} label={a.name} />
                      <span className="artist-card-copy">
                        <strong>{a.name}</strong>
                        {a.genres?.[0] && <small className="artist-card-genre">{a.genres[0]}</small>}
                        <span className="artist-card-metrics">
                          <small>
                            <b>{a.album_count}</b> releases
                          </small>
                          <small>
                            <b>{a.available_count}</b> available
                          </small>
                          {admin && a.attention_count > 0 && (
                            <small className="attention">
                              <b>{a.attention_count}</b> need attention
                            </small>
                          )}
                        </span>
                      </span>
                    </button>
                  </article>
                );
              })}
            </section>
          )}
          {data && !artists.length && (
            <div className="empty-state">
              <h3>No artists match this filter</h3>
              <button onClick={() => setQuery('')}>Clear Filter</button>
            </div>
          )}
        </>
      ) : (
        <div className="artist-releases">
          {['Album', 'EP', 'Single', 'Other'].map((type) => {
            const typedRows = rows.filter((r: any) => releaseType(r) === type);
            return typedRows.length ? (
              <section className="library-release-section" key={type}>
                <h2>{{ Album: 'Albums', EP: 'EPs', Single: 'Singles', Other: 'Other releases' }[type]}</h2>
                <div className="library-album-grid">
                  {typedRows.map((r: any) => {
                    const state = releaseStatus(
                      admin ? r : { ...r, status: /attention|review/i.test(r.status || '') ? '' : r.status },
                    );
                    return (
                      <article className="library-album-entry" key={r.album_id}>
                        <button className="library-album-card" onClick={() => open(r.album_id)}>
                          <div className="library-album-art">
                            <Artwork src={r.artwork} label={r.title} />
                            <span className={`library-status-badge ${state.tone}`} aria-label={state.text}>
                              {state.icon}
                            </span>
                          </div>
                          <strong>{r.title}</strong>
                          <span>{r.year || 'Year unknown'}</span>
                          <small className={state.tone}>{state.text}</small>
                        </button>
                        {lidarrEnabled && (admin || account?.can_request) && !r.in_lidarr && (
                          <button
                            className="small-button"
                            onClick={() => setRequestAlbum({ artist: r.artist, album: r.title, title: '' })}
                          >
                            {'Request Album'}
                          </button>
                        )}
                      </article>
                    );
                  })}
                </div>
              </section>
            ) : null;
          })}
          {data && !rows.length && (
            <div className="empty-state">
              <h3>No releases match this view</h3>
              <button
                onClick={() => {
                  clearAlbumFilters;
                }}
              >
                Clear Filters
              </button>
            </div>
          )}
        </div>
      )}

      {data && (
        <small className="library-scan-time">
          {lidarrEnabled && (
            <>
              Lidarr scan:{' '}
              {data.lidarr_checked_at ? new Date(data.lidarr_checked_at * 1000).toLocaleString() : 'Not scanned'} ·{' '}
            </>
          )}
          Plex scan: {data.plex_checked_at ? new Date(data.plex_checked_at * 1000).toLocaleString() : 'Not scanned'}
        </small>
      )}
      {link && (
        <Modal busy={working} onClose={() => !working && setLink(null)}>
          <section
            className="modal match-dialog matching-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Review track association"
          >
            <div className="modal-header">
              <h2>Link {link.title} to Plex</h2>
              <button disabled={working} onClick={() => setLink(null)}>
                Close
              </button>
            </div>
            <div className="modal-body">
              <p>Select the same recording and edition. This changes the association only.</p>
              <form
                className="matching-search"
                onSubmit={(e) => {
                  e.preventDefault();
                  void find(search);
                }}
              >
                <input value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search Plex tracks" />
                <button disabled={matchingSearching || working}>{matchingSearching ? 'Searching…' : 'Search'}</button>
              </form>
              {error && <ErrorNotice error={error} />}
              {matchingSearching && (
                <p className="muted" role="status">
                  <span className="spinner" />
                  Searching saved inventory…
                </p>
              )}
              {candidates.map((t) => (
                <button
                  disabled={matchingSearching || working}
                  className="candidate"
                  key={t.plex_id}
                  onClick={() => save(t.plex_id)}
                >
                  {t.title} — {t.artist} · {t.album}
                </button>
              ))}
            </div>
            <div className="modal-footer">
              <button disabled={working || matchingSearching} onClick={() => save(null)}>
                Use Automatic Link
              </button>
            </div>
          </section>
        </Modal>
      )}
      {albumLink && (
        <Modal onClose={() => !working && setAlbumLink(false)} busy={working}>
          <section
            className="modal match-dialog matching-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Link album to Plex"
          >
            <div className="modal-header">
              <div>
                <h2>Link Album to Plex</h2>
                <p>
                  {album.artist} — {album.title}
                </p>
              </div>
              <button disabled={working} onClick={() => setAlbumLink(false)}>
                Close
              </button>
            </div>
            <div className="modal-body">
              <p>
                Select the matching Plex album. Harmonia will associate its tracks and use this album for artwork
                updates.
              </p>
              <form
                className="matching-search"
                onSubmit={(e) => {
                  e.preventDefault();
                  void findPlexAlbums(search);
                }}
              >
                <input value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search Plex albums" />
                <button disabled={matchingSearching || working}>{matchingSearching ? 'Searching…' : 'Search'}</button>
              </form>
              {error && <ErrorNotice error={error} />}
              {matchingSearching && (
                <p className="muted" role="status">
                  <span className="spinner" />
                  Searching saved inventory…
                </p>
              )}
              {albumCandidates.map((row) => (
                <button
                  disabled={working || matchingSearching}
                  className="candidate album-link-candidate"
                  key={row.plex_album_id}
                  onClick={() => saveAlbumLink(row.plex_album_id)}
                >
                  <Artwork
                    src={row.artwork ? `/api/library/plex-albums/${encodeURIComponent(row.plex_album_id)}/image` : ''}
                    label={row.album}
                  />
                  <span>
                    <strong>{row.album}</strong>
                    <small>
                      {row.artist} · {row.track_count} tracks
                    </small>
                  </span>
                </button>
              ))}
              {!matchingSearching && !error && !albumCandidates.length && (
                <p className="muted">
                  No Plex albums match this search. Refresh Plex inventory if the album was added recently.
                </p>
              )}
            </div>
            <div className="modal-footer">
              {album.plex_linked && (
                <button disabled={working} onClick={() => saveAlbumLink(null)}>
                  Remove Plex Link
                </button>
              )}
              <button disabled={working} onClick={() => setAlbumLink(false)}>
                Done
              </button>
            </div>
          </section>
        </Modal>
      )}
      {lidarrLink && (
        <Modal onClose={() => !working && setLidarrLink(false)} busy={working}>
          <section
            className="modal match-dialog matching-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Link album to Lidarr"
          >
            <div className="modal-header">
              <div>
                <h2>Link Album to Lidarr</h2>
                <p>
                  {album.artist} — {album.title}
                </p>
              </div>
              <button disabled={working} onClick={() => setLidarrLink(false)}>
                Close
              </button>
            </div>
            <div className="modal-body">
              <p>Choose the same album already in Lidarr. Review the album artist and edition before saving.</p>
              <form
                className="matching-search"
                onSubmit={(e) => {
                  e.preventDefault();
                  void findLidarrAlbums(search);
                }}
              >
                <input value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search Lidarr albums" />
                <button disabled={matchingSearching || working}>{matchingSearching ? 'Searching…' : 'Search'}</button>
              </form>
              {error && <ErrorNotice error={error} />}
              {matchingSearching && (
                <p className="muted" role="status">
                  <span className="spinner" />
                  Searching saved inventory…
                </p>
              )}
              {albumCandidates.map((row) => (
                <button
                  disabled={working || matchingSearching}
                  className="candidate album-link-candidate"
                  key={row.album_id}
                  onClick={() => linkLidarrAlbum(row.album_id)}
                >
                  <Artwork src={row.artwork} label={row.title} />
                  <span>
                    <strong>{row.title}</strong>
                    <small>{row.artist}</small>
                  </span>
                </button>
              ))}
              {!matchingSearching && !error && !albumCandidates.length && (
                <p className="muted">No saved Lidarr albums match. Try another search or run a Lidarr Library Scan.</p>
              )}
            </div>
          </section>
        </Modal>
      )}
      {albumServiceLinks && album && (
        <AlbumLinks
          album={album}
          initialProvider={albumServiceLinks}
          lidarrEnabled={lidarrEnabled}
          onClose={() => setAlbumServiceLinks(false)}
          onAssociation={openAlbumLink}
          onSaved={(links) => {
            const updated = {
              ...album,
              itunes_url: links.apple.url,
              spotify_url: links.spotify.url,
              musicbrainz_url: links.musicbrainz.url,
            };
            cache.albums[album.album_id] = updated;
            cache.at = 0;
            setAlbum(updated);
          }}
        />
      )}
      {artistLinks && current && (
        <ArtistLinks
          artist={current}
          initialProvider={artistLinks}
          onClose={() => setArtistLinks(false)}
          onSaved={() => {
            cache.at = 0;
            delete cache.artists[artist];
            void artistView(artist, true);
          }}
        />
      )}
      {requestAlbum && <AddLidarrAlbum track={requestAlbum} onClose={() => setRequestAlbum(null)} />}
      {artPicker && (
        <ArtworkPicker
          value={artPicker}
          onClose={() => setArtPicker(null)}
          onSaved={(result: any) => {
            const url = result?.candidates?.find((r: any) => r.selected)?.url || result?.selected?.url || '';
            setMessage('');
            window.dispatchEvent(
              new CustomEvent('bridge-notice', {
                detail: {
                  message:
                    result?.sync?.message === 'Using current Plex artwork.'
                      ? 'Using current artwork.'
                      : result?.sync?.status === 'pending'
                        ? 'Artwork saved. Waiting for a Plex link.'
                        : 'Artwork updated.',
                },
              }),
            );
            cache.at = 0;
            cache.albums = {};
            if (artPicker.target === 'album' && album)
              setAlbum({ ...album, artwork: url, artwork_source: result?.selected?.provider || '' });
            if (artPicker.target === 'artist' && data)
              setData({
                ...data,
                artists: data.artists.map((a: any) =>
                  String(a.id) === artPicker.id
                    ? {
                        ...a,
                        [artPicker.kind === 'hero' ? 'hero_artwork' : 'portrait_artwork']: url,
                        ...(artPicker.kind === 'portrait' ? { artwork: url } : {}),
                      }
                    : a,
                ),
              });
            if (artist) {
              delete cache.artists[artist];
              void artistView(artist, true);
            } else void load(true);
            if (album) void open(album.album_id, true);
          }}
        />
      )}
    </div>
  );
}

export function FileToolsSettings() {
  const [data, setData] = useState<any>(null),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    request('/api/settings/file-tools')
      .then(setData)
      .catch((e) => setError(e.message));
  }, []);
  async function save() {
    setBusy(true);
    try {
      setData(await request('/api/settings/file-tools', { method: 'PUT', body: JSON.stringify(data) }));
      setMessage('Saved. Refresh Library to update path links.');
      caches.clear();
      setError('');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel">
      <h2>Library Management</h2>
      <p>
        Lidarr manages the library. These mappings connect its imported file paths to Harmonia’s read-only music mount
        and Plex. An optional local file scan checks only these mapped folders. It reports file evidence without
        creating a separate library or changing files. Mount music read-only into the container.
      </p>
      {error && <ErrorNotice error={error} />}
      {data && (
        <fieldset className="editor-fields" disabled={busy}>
          <label className="playlist-choice">
            <input
              type="checkbox"
              checked={data.audit_enabled || false}
              onChange={(e) => setData({ ...data, audit_enabled: e.target.checked })}
            />
            Enable read-only local file scanning
          </label>
          <p>
            Save your mapped folders first. Run Scan Files from Issues, or schedule the standard audit in Settings →
            Jobs &amp; Cache. Duplicate verification is on demand. Artist enrichment follows Metadata Sources.
          </p>
          {data.mappings.map((m: any, i: number) => (
            <div className="form-grid" key={i}>
              {[
                ['lidarr_path', 'Folder in Lidarr'],
                ['local_path', 'Same folder in Harmonia'],
                ['plex_path', 'Same folder in Plex'],
              ].map(([key, label]) => (
                <label key={key}>
                  {label}
                  <input
                    value={m[key]}
                    onChange={(e) =>
                      setData({
                        ...data,
                        mappings: data.mappings.map((v: any, n: number) =>
                          i === n ? { ...v, [key]: e.target.value } : v,
                        ),
                      })
                    }
                  />
                </label>
              ))}
              <button
                onClick={() => setData({ ...data, mappings: data.mappings.filter((_: any, n: number) => n !== i) })}
              >
                Remove Mapping
              </button>
            </div>
          ))}
          <div className="actions">
            <button
              onClick={() =>
                setData({ ...data, mappings: [...data.mappings, { lidarr_path: '', local_path: '', plex_path: '' }] })
              }
            >
              Add Folder Mapping
            </button>
            <button disabled={busy} onClick={save}>
              {busy ? 'Saving…' : 'Save Changes'}
            </button>
          </div>
        </fieldset>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}

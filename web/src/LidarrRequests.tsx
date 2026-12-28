import { request } from './api';
import { coverStatus } from './AlbumCover';
import { requestSections, requestBatchSize, requestPage, reuseRequestRows } from './requestSections';
import { downloadGroup } from './requestPresentation';
export { downloadGroup } from './requestPresentation';
import ActionFeedback from './ActionFeedback';
import { getAccount } from './Auth';
import { Icon, ActionMenu, SortMenu } from './Controls';
import { usePageState } from './Navigation';
import ErrorNotice from './ErrorNotice';
import { memo, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import Modal from './Modal';
import { AddLidarrAlbum } from './Lidarr';

type Download = {
  queue_id: number;
  download_id: string;
  title: string;
  status: string;
  percent: number | null;
  remaining?: number;
  error?: string;
  error_detail?: string;
};
type Request = {
  discover_hidden?: boolean;
  availability_source?: string;
  availability_checked_at?: number;
  availability?: string;
  availability_detail?: string;
  plex_available?: boolean;
  plex_checked_at?: number;
  key: string;
  library_album_id?: string;
  lidarr_album_mbid?: string;
  artwork?: string;
  year?: string | number;
  title: string;
  artist?: string;
  status: string;
  active: boolean;
  finalize_active?: boolean;
  finalize_status?: string;
  finalize_error?: string;
  lidarr_id?: number;
  error?: string;
  sources: { title: string; artist: string }[];
  downloads?: Download[];
  download_status?: string;
  download_error?: string;
  download_poll_error?: string;
  download_checked_at?: number;
  created_at?: number;
  updated_at?: number;
  link_checked_at?: number;
  lidarr_url?: string;
  lidarr_home_url?: string;
  lidarr_available?: boolean;
  removed_from_lidarr?: boolean;
  previous_failure?: { message?: string };
  fulfilled_at?: number;
  requesters?: { user_id?: string; name?: string; avatar?: string; requested_at?: number; status?: string }[];
};
let rows: Request[] = [];
let inflight: Promise<void> | null = null;
let accountScope = '';
function scopeFor() {
  const user = getAccount();
  return JSON.stringify([
    user?.id,
    user?.admin,
    user?.can_view_all_requests,
    user?.can_downloads,
    user?.can_manage_downloads,
    user?.lidarr_enabled,
  ]);
}
function ensureScope() {
  const scope = scopeFor();
  if (scope !== accountScope) {
    accountScope = scope;
    rows = [];
    inflight = null;
    loaded = false;
    loadError = '';
  }
  return scope;
}
let loadError = '',
  loaded = false;
const listeners = new Set<() => void>(),
  notify = () => listeners.forEach((f) => f());
export const useRequestLoadState = () => {
  useLidarrRequests();
  return { loaded, error: loadError };
};
export const useLidarrRequests = () =>
  useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => {
        listeners.delete(f);
      };
    },
    () => {
      ensureScope();
      return rows;
    },
  );
export function refreshLidarrRequests() {
  const scope = ensureScope(),
    user = getAccount(),
    endpoint =
      user && !user.admin
        ? user.can_downloads || user.can_manage_downloads
          ? '/api/requests-user/downloads'
          : '/api/requests-user'
        : '/api/lidarr/requests';
  if (user?.lidarr_enabled === false) {
    rows = [];
    loaded = true;
    loadError = '';
    notify();
    return Promise.resolve();
  }
  if (inflight) return inflight;
  const pending = request<unknown>(endpoint)
    .then((data) => {
      if (scope !== scopeFor()) return;
      if (!Array.isArray(data) || data.some((row) => !row || typeof row !== 'object' || Array.isArray(row)))
        throw new Error('Could not load request status: unexpected response');
      const next = reuseRequestRows(rows, data as Request[]);
      rows = !loaded || loadError ? [...next] : next;
      loaded = true;
      loadError = '';
      notify();
    })
    .catch((e) => {
      if (scope !== scopeFor()) return;
      loadError = e.message;
      rows = [...rows];
      notify();
    })
    .finally(() => {
      if (inflight === pending) inflight = null;
    });
  inflight = pending;
  return pending;
}
export function LidarrMonitor({ enabled }: { enabled: boolean }) {
  useEffect(() => {
    const updated = (event: Event) => {
      if (
        (event as CustomEvent).detail.path.startsWith('/api/lidarr/requests') ||
        (event as CustomEvent).detail.path.startsWith('/api/requests-user')
      )
        void refreshLidarrRequests();
    };
    window.addEventListener('saved-view-updated', updated);
    return () => window.removeEventListener('saved-view-updated', updated);
  }, []);
  useEffect(() => {
    if (!enabled) return;
    let stopped = false,
      timer: ReturnType<typeof setTimeout>;
    async function tick() {
      if (!document.hidden) await refreshLidarrRequests();
      if (!stopped)
        timer = setTimeout(
          tick,
          rows.some((r) => r.active || r.downloads?.length || r.download_status === 'Searching') ? 15000 : 60000,
        );
    }
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [enabled]);
  return null;
}
const normalize = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
const labels: Record<string, string> = {
  queued: 'Queued',
  added: 'Album added',
  search_pending: 'Searching',
  search_completed: 'Waiting for download',
  search_failed: 'Search failed',
  search_unknown: 'Search submission unconfirmed',
  add_failed: 'Request failed — inspect Lidarr',
};
export function LidarrRequestStatus({
  track,
  albumKey,
}: {
  track?: { title: string; artist: string };
  albumKey?: string;
}) {
  const requests = useLidarrRequests(),
    matches = requests.filter((r) =>
      albumKey
        ? r.key === albumKey
        : !!track &&
          (r.sources || []).some(
            (s) => normalize(s.title) === normalize(track.title) && normalize(s.artist) === normalize(track.artist),
          ),
    );
  return (
    <div className="lidarr-request-status">
      {track && <ActionFeedback track={track} />}{' '}
      {matches.map((r) => (
        <div key={r.key}>
          <a className="small-button" href={`#requests/${encodeURIComponent(r.key)}`} title={r.title}>
            {r.title} · {r.download_status || labels[r.status] || r.status}
            {r.downloads?.[0]?.percent != null ? ` · ${r.downloads[0].percent}%` : ''}
          </a>
          {r.download_poll_error && <small>Status unavailable — showing last known result</small>}
        </div>
      ))}
    </div>
  );
}

const requestedAt = (r: Request) =>
  Math.max(r.created_at || 0, ...(r.requesters || []).map((v) => v.requested_at || 0));
const modifiedAt = (r: Request) => r.updated_at || r.created_at || 0;
const when = (value: number) => (value ? new Date(value * 1000).toLocaleString() : 'Unknown');
function rememberRequestReturn() {
  try {
    sessionStorage.setItem('harmonia-requests-scroll', String(window.scrollY));
  } catch {}
}

function DownloadCard({ record: r, focused }: { record: Request; focused: boolean }) {
  const account = getAccount(),
    canManage =
      account?.admin || (account?.can_manage_downloads && r.requesters?.some((v) => v.user_id === account?.id));
  const [confirm, setConfirm] = useState<{ action: string; download: Download } | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [jobId, setJobId] = useState(''),
    [adding, setAdding] = useState(false);
  const submitting = useRef(false),
    element = useRef<HTMLElement>(null);
  useEffect(() => {
    if (focused) element.current?.scrollIntoView({ block: 'center' });
  }, [focused]);
  async function act(action: string, download?: Download) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch(
        `${account?.admin ? '/api/lidarr/requests' : '/api/requests-user'}/${encodeURIComponent(r.key)}/download-action`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action,
            queue_id: download?.queue_id,
            download_id: download?.download_id,
            confirmed: !!download,
          }),
        },
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || 'Lidarr action failed');
      setConfirm(null);
      setMessage(data.message);
      await refreshLidarrRequests();
    } catch (e: any) {
      setError(e.message);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  async function recheck() {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    setJobId('');
    try {
      const response = await fetch(`/api/lidarr/requests/${encodeURIComponent(r.key)}/repair`, { method: 'POST' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || 'Could not recheck Lidarr');
      setMessage(data.missing ? 'Missing from Lidarr. You can re-add this album.' : 'Album confirmed in Lidarr.');
      await refreshLidarrRequests();
    } catch (e: any) {
      setError(e.message);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  async function finalize() {
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`/api/lidarr/requests/${encodeURIComponent(r.key)}/finalize`, { method: 'POST' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || 'Album refresh could not be queued');
      setMessage('');
      setJobId('');
      window.dispatchEvent(new Event('jobs-refresh'));
      await refreshLidarrRequests();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!window.confirm('Remove this request from Harmonia? The Lidarr album, files, and downloads will remain.'))
      return;
    try {
      const response = await fetch('/api/lidarr/requests/' + encodeURIComponent(r.key), { method: 'DELETE' });
      const result = await response.json();
      if (!response.ok) throw Error(result.detail);
      await refreshLidarrRequests();
    } catch (e: any) {
      setError(e.message);
    }
  }
  const group = downloadGroup(r),
    displayGroup = group === 'Completed' ? 'Available' : group,
    libraryId = r.library_album_id || r.lidarr_album_mbid || r.key,
    href = `#library/album/${encodeURIComponent(libraryId)}`;
  const requester =
      (r.requesters || [])
        .map((v) => v.name)
        .filter(Boolean)
        .join(', ') || (r.created_at ? 'Requester unavailable' : 'Imported from Lidarr'),
    download = r.downloads?.[0];
  const steps = ['Requested', 'Added', 'Searching', 'Downloading', 'Imported', 'Available'],
    step = r.removed_from_lidarr
      ? 0
      : r.plex_available
        ? 5
        : r.download_status === 'Imported into Lidarr'
          ? 4
          : r.downloads?.length || r.download_status === 'Download grabbed'
            ? 3
            : /search/.test(r.status)
              ? 2
              : r.lidarr_available
                ? 1
                : 0;
  return (
    <article ref={element} className={`request-card request-${group.toLowerCase().replaceAll(' ', '-')}`}>
      {r.artwork && <div className="request-card-backdrop" style={{ backgroundImage: `url(${r.artwork})` }} />}
      {adding && (
        <AddLidarrAlbum
          track={{ title: r.sources[0]?.title || '', artist: r.artist || '', album: r.title }}
          searchQuery={`lidarr:${r.key}`}
          onClose={() => setAdding(false)}
        />
      )}
      <a className="request-card-identity" href={href} onClick={rememberRequestReturn}>
        {r.artwork ? (
          <img src={r.artwork} alt="" loading="lazy" referrerPolicy="no-referrer" />
        ) : (
          <span className="request-art-placeholder">♫</span>
        )}
        <span>
          <small>{r.year || 'Album'}</small>
          <strong>{r.title}</strong>
          <em>{r.artist || 'Unknown artist'}</em>
          <span className={`request-stage stage-${group.toLowerCase().replaceAll(' ', '-')}`}>{displayGroup}</span>
        </span>
      </a>
      <div className="request-card-state">
        <p>
          <b>Status</b>
          <span>{coverStatus(r).label}</span>
        </p>
        <p>
          <b>Requested</b>
          <span>
            {when(requestedAt(r))} · {requester}
          </span>
        </p>
        <p>
          <b>Modified</b>
          <span>{when(modifiedAt(r))}</span>
        </p>
        {download && (
          <div className="request-inline-download">
            <strong>
              {download.status}
              {download.percent != null ? ` · ${download.percent}%` : ''}
            </strong>
            {download.percent != null && <progress max={100} value={download.percent} />}
          </div>
        )}
      </div>
      <div className="request-card-actions">
        {account?.admin && !r.lidarr_available && (
          <button className="primary" disabled={busy || r.active} onClick={() => setAdding(true)}>
            Re-add to Lidarr
          </button>
        )}
        {r.lidarr_url ? (
          <a className="button-link small-button" href={r.lidarr_url} target="_blank" rel="noreferrer">
            Open in Lidarr ↗
          </a>
        ) : (
          r.lidarr_home_url && (
            <a className="button-link small-button" href={r.lidarr_home_url} target="_blank" rel="noreferrer">
              Open Lidarr ↗
            </a>
          )
        )}
        <ActionMenu>
          {account?.admin && (
            <button disabled={busy || r.active} onClick={recheck}>
              Recheck Lidarr
            </button>
          )}
          {account?.admin && (
            <button disabled={busy || r.active} onClick={remove}>
              Remove from Harmonia
            </button>
          )}
          {canManage && r.lidarr_id && !r.downloads?.length && r.download_status !== 'Imported into Lidarr' && (
            <button disabled={busy || r.active || r.status === 'search_unknown'} onClick={() => act('search')}>
              Retry Search
            </button>
          )}
          {account?.admin && r.lidarr_id && r.download_status === 'Imported into Lidarr' && (
            <button disabled={busy || r.finalize_active} onClick={finalize}>
              {r.finalize_active ? 'Finalizing…' : 'Refresh This Album'}
            </button>
          )}
        </ActionMenu>
      </div>
      {!r.plex_available && r.finalize_status === 'failed' && r.finalize_error && (
        <p className="warning-notice" role="status">
          {r.finalize_error}
        </p>
      )}
      {(message || jobId) && (
        <p className="inline-job-feedback" role="status">
          {message} {jobId && <a href={`#activity/${jobId}`}>View job →</a>}
        </p>
      )}
      <details className="request-card-details" open={focused || group === 'Needs Action'}>
        <summary>Details</summary>
        <ol className="request-progress" aria-label="Request progress">
          {steps.map((label, index) => (
            <li className={index < step ? 'done' : index === step ? 'current' : ''} key={label}>
              {label}
            </li>
          ))}
        </ol>
        {r.removed_from_lidarr && (
          <p className="warning-notice">This request is retained in Harmonia, but the album is no longer in Lidarr.</p>
        )}
        {r.fulfilled_at && <p className="muted">Lidarr import recorded {when(r.fulfilled_at)}</p>}
        {r.availability_detail && <p className="muted">{r.availability_detail}</p>}
        {r.download_poll_error && (
          <>
            <ErrorNotice error={r.download_poll_error} />
            <p className="muted">Showing last known information.</p>
          </>
        )}
        {r.downloads?.map((d) => (
          <div key={d.queue_id} className="download-item">
            <strong>{d.title}</strong>
            <p>
              {d.status}
              {d.percent != null ? ` · ${d.percent}%` : ''}
              {typeof d.remaining === 'number' ? ` · ${(d.remaining / 1024 / 1024).toFixed(1)} MB remaining` : ''}
            </p>
            {d.error && <ErrorNotice error={d.error} />}{' '}
            {d.error_detail && (
              <details>
                <summary>Show Lidarr details</summary>
                <pre>{d.error_detail}</pre>
              </details>
            )}
            {canManage && d.download_id && d.status !== 'Imported into Lidarr' && (
              <div className="actions">
                <button disabled={busy || r.active} onClick={() => setConfirm({ action: 'cancel', download: d })}>
                  Cancel Download
                </button>
                {d.status !== 'Import blocked' && (
                  <button disabled={busy || r.active} onClick={() => setConfirm({ action: 'replace', download: d })}>
                    Find Another Download
                  </button>
                )}
              </div>
            )}
          </div>
        ))}
        {r.download_error && <ErrorNotice error={r.download_error} />}{' '}
        {!r.downloads?.length && r.error && <ErrorNotice error={r.error} />}{' '}
        {r.previous_failure?.message && <p className="muted">Previous failure: {r.previous_failure.message}</p>}
      </details>
      {error && !confirm && <ErrorNotice error={error} />}
      {confirm && (
        <Modal onClose={() => setConfirm(null)} busy={busy}>
          <section className="modal" role="dialog" aria-modal="true" aria-label="Confirm download removal">
            <h2>{confirm.action === 'replace' ? 'Find another download?' : 'Cancel download?'}</h2>
            <p>
              {r.artist} — {r.title}
            </p>
            <p>{confirm.download.title}</p>
            <p>
              This removes the entire download and its downloaded files from the download client. Already imported
              library music and the album registration remain.
            </p>
            <p>
              {confirm.action === 'replace'
                ? 'The release will be blocklisted and Lidarr will search for a replacement.'
                : 'No immediate replacement will be requested.'}
            </p>
            {error && <ErrorNotice error={error} />}
            <div className="actions">
              <button disabled={busy} onClick={() => setConfirm(null)}>
                Keep Download
              </button>
              <button disabled={busy} onClick={() => act(confirm.action, confirm.download)}>
                {busy ? 'Working…' : confirm.action === 'replace' ? 'Remove & Find Another' : 'Cancel Download'}
              </button>
            </div>
          </section>
        </Modal>
      )}
    </article>
  );
}

const MemoDownloadCard = memo(DownloadCard);
function RequestSection({
  name,
  records,
  albumKey,
  initiallyOpen = false,
}: {
  name: string;
  records: Request[];
  albumKey: string;
  initiallyOpen?: boolean;
}) {
  const section = useRef<HTMLElement>(null);
  const focusedIndex = albumKey ? records.findIndex((record) => record.key === albumKey) : -1;
  const [open, setOpen] = useState(name !== 'Completed' || initiallyOpen || focusedIndex >= 0);
  const [page, setPage] = useState(focusedIndex >= 0 ? Math.floor(focusedIndex / requestBatchSize) : 0);
  const [pageSize, setPageSize] = useState(requestBatchSize);
  const paged = true;
  const history = requestPage(records, page, pageSize);
  useEffect(() => {
    if (focusedIndex >= 0) {
      setOpen(true);
      setPage(Math.floor(focusedIndex / pageSize));
    }
  }, [albumKey, focusedIndex, pageSize]);
  useEffect(() => {
    if (page !== history.page) setPage(history.page);
  }, [page, history.page]);
  const visible = paged ? history.rows : records;
  const changePage = (value: number) => {
    setPage(Math.min(Math.max(0, value), history.pages - 1));
    section.current?.scrollIntoView?.({ block: 'start' });
  };
  return (
    <section ref={section} aria-label={`${name} requests`}>
      <h3>
        {name === 'Completed' ? (
          <button className="request-section-toggle" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
            <svg className="section-chevron" viewBox="0 0 24 24" aria-hidden="true">
              <path d={open ? 'm6 15 6-6 6 6' : 'm6 9 6 6 6-6'} />
            </svg>{' '}
            {name} <span className="pill">{records.length}</span>
          </button>
        ) : (
          <>
            {name} <span className="pill">{records.length}</span>
          </>
        )}
      </h3>
      {open && (
        <>
          <div className="request-feed">
            {visible.map((record) => (
              <MemoDownloadCard key={record.key} record={record} focused={record.key === albumKey} />
            ))}
          </div>
          {paged && (
            <nav className="request-history-pages" aria-label={`${name} request pages`}>
              <span role="status">
                Showing {records.length ? history.page * pageSize + 1 : 0} to{' '}
                {Math.min((history.page + 1) * pageSize, records.length)} of {records.length} results
              </span>
              <label className="request-page-size">
                Display{' '}
                <select
                  aria-label={`${name} results per page`}
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setPage(0);
                  }}
                >
                  {[5, 10, 25, 50, 100].map((size) => (
                    <option key={size} value={size}>
                      {size}
                    </option>
                  ))}
                </select>{' '}
                results per page
              </label>
              <div className="request-page-buttons">
                <button
                  disabled={history.page === 0}
                  onClick={() => changePage(history.page - 1)}
                  aria-label={`Previous ${name.toLowerCase()} request page`}
                >
                  ‹ Previous
                </button>
                <button
                  disabled={history.page === history.pages - 1}
                  onClick={() => changePage(history.page + 1)}
                  aria-label={`Next ${name.toLowerCase()} request page`}
                >
                  Next ›
                </button>
              </div>
            </nav>
          )}
        </>
      )}
    </section>
  );
}

export function LidarrDownloads({ albumKey = '', historyView = false }: { albumKey?: string; historyView?: boolean }) {
  const [lidarrLink, setLidarrLink] = useState(''),
    [refreshing, setRefreshing] = useState(false),
    restored = useRef(false);
  useEffect(() => {
    if (!getAccount()?.admin) return;
    fetch('/api/lidarr/links')
      .then((r) => (r.ok ? r.json() : {}))
      .then((d: any) => setLidarrLink(d.downloads || ''))
      .catch(() => {});
  }, []);
  const allRequests = useLidarrRequests(),
    requests = historyView
      ? allRequests
      : allRequests.filter((r) => !['Completed', 'Cancelled / Failed'].includes(downloadGroup(r))),
    prefix = historyView ? 'requests' : 'downloads';
  const [status, setStatus] = usePageState(prefix + '-status', 'All'),
    [requester, setRequester] = usePageState(prefix + '-requester', 'All'),
    [sort, setSort] = usePageState(prefix + '-sort', 'requested'),
    [direction, setDirection] = usePageState<'asc' | 'desc'>(prefix + '-direction', 'desc');
  const requesters = [...new Set(requests.flatMap((r) => (r.requesters || []).map((v) => v.name || 'Unknown')))].sort(
    (a, b) => a.localeCompare(b),
  );
  const matching = requests.filter(
    (r) =>
      (status === 'All' || downloadGroup(r) === status) &&
      (requester === 'All' || (r.requesters || []).some((v) => (v.name || 'Unknown') === requester)),
  );
  const sorted = [...matching].sort((a, b) => {
    let value = 0;
    if (sort === 'requested') value = requestedAt(a) - requestedAt(b);
    else if (sort === 'updated') value = modifiedAt(a) - modifiedAt(b);
    else if (sort === 'artist')
      value = (a.artist || '').localeCompare(b.artist || '', undefined, { sensitivity: 'base' });
    else if (sort === 'album') value = a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
    else value = downloadGroup(a).localeCompare(downloadGroup(b));
    return value * (direction === 'asc' ? 1 : -1);
  });
  const focused = requests.find((r) => r.key === albumKey),
    hiddenFocus = focused && !matching.some((r) => r.key === albumKey);
  useEffect(() => {
    if (!loaded || restored.current || albumKey) return;
    restored.current = true;
    const value = Number(sessionStorage.getItem('harmonia-requests-scroll') || 0);
    sessionStorage.removeItem('harmonia-requests-scroll');
    if (value) requestAnimationFrame(() => window.scrollTo(0, value));
  }, [albumKey, allRequests.length]);
  const clear = () => {
    setStatus('All');
    setRequester('All');
  };
  return (
    <section className="requests-workflow">
      <div className="requests-heading">
        <div>
          <h2>{historyView ? 'Requests' : 'Download and import progress'}</h2>
          <p className="muted">
            Requests are grouped by status. Your sort applies within each section. Select an album to open its Library
            page.
          </p>
        </div>
        <div className="actions">
          {lidarrLink && (
            <a href={lidarrLink} target="_blank" rel="noreferrer">
              Open Lidarr Downloads ↗
            </a>
          )}
          <button
            className="icon-button"
            disabled={refreshing}
            aria-label="Refresh requests"
            onClick={async () => {
              setRefreshing(true);
              try {
                await refreshLidarrRequests();
              } finally {
                setRefreshing(false);
              }
            }}
          >
            <Icon name="refresh" />
          </button>
        </div>
      </div>
      <div className="requests-toolbar">
        <label>
          <span>Status</span>
          <select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="All">All statuses</option>
            {['Needs Action', 'In Progress', 'Completed', 'Partially Available', 'Cancelled / Failed'].map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Requester</span>
          <select aria-label="Filter by requester" value={requester} onChange={(e) => setRequester(e.target.value)}>
            <option value="All">All requesters</option>
            {requesters.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
        <div className="request-sort-control">
          <SortMenu
            choices={{
              'requested:desc': 'Requested',
              'updated:desc': 'Last updated',
              'artist:asc': 'Artist',
              'album:asc': 'Album',
              'status:asc': 'Status',
            }}
            value={`${sort}:${direction}`}
            onChange={(value) => {
              const [field, order] = value.split(':');
              setSort(field);
              setDirection(order as 'asc' | 'desc');
            }}
          />
        </div>
      </div>
      {(status !== 'All' || requester !== 'All') && (
        <div className="filter-chips">
          {status !== 'All' && <button onClick={() => setStatus('All')}>Status: {status} ×</button>}
          {requester !== 'All' && <button onClick={() => setRequester('All')}>Requester: {requester} ×</button>}
          <button className="clear-button" onClick={clear}>
            Clear Filters
          </button>
        </div>
      )}
      <p className="muted">
        {matching.length} of {requests.length} requests
      </p>
      {hiddenFocus && (
        <p>
          The requested album is hidden by your filters. <button onClick={clear}>Show requested album</button>
        </p>
      )}
      {refreshing && <p role="status">Refreshing…</p>}
      {loadError && <ErrorNotice error={loadError} />}{' '}
      {!loaded && !loadError ? (
        <p role="status">Loading album requests…</p>
      ) : (
        loaded &&
        !matching.length && (
          <div className="empty-state">
            <p>{requests.length ? 'No album requests match your filters.' : 'No album requests to display.'}</p>
            {(status !== 'All' || requester !== 'All') && <button onClick={clear}>Clear Filters</button>}
          </div>
        )
      )}
      <div className="request-sections">
        {requestSections(sorted, downloadGroup).map((section) => (
          <RequestSection
            key={`${section.name}:${status}:${requester}:${sort}:${direction}`}
            name={section.name}
            records={section.rows}
            albumKey={albumKey}
            initiallyOpen={status === 'Completed'}
          />
        ))}
      </div>
    </section>
  );
}

import { useEffect, useRef, useState } from 'react';
import { request } from './api';
import { useAccount } from './Auth';
import { usePageState } from './Navigation';
import { Icon, SortMenu } from './Controls';
import ErrorNotice from './ErrorNotice';
import ActionFeedback, { recordAction } from './ActionFeedback';

type Finding = {
  issue_id: string;
  issue: string;
  artist?: string;
  album?: string;
  title?: string;
  album_id?: string;
  album_key?: string;
  review_album_id?: string;
  identity_review?: boolean;
  reason?: string;
  intentional?: boolean;
  stale?: boolean;
  files?: string[];
  plex_url?: string;
  lidarr_url?: string;
  evidence?: { sha256?: string; existing_path?: string; expected_path?: string };
};
export function issueCategory(issue: string) {
  if (
    [
      'Identical files',
      'Hard-linked paths',
      'Possible alternate copies',
      'Duplicate Plex entries',
      'Possible duplicate files',
    ].includes(issue)
  )
    return 'Duplicates';
  if (
    [
      'Broken track association',
      'Broken album association',
      'Link needs review',
      'Plex-only / unlinked',
      'Lidarr naming mismatch',
      'Album identity needs review',
    ].includes(issue)
  )
    return 'Library links';
  if (['Missing imported file', 'Unmanaged file', 'Unmapped path'].includes(issue)) return 'Files and paths';
  if (['Upgrade candidate', '24-bit FLAC', 'iTunes Match review'].includes(issue)) return 'Quality';
  return 'Scan and metadata';
}
const categories = ['All issues', 'Library links', 'Files and paths', 'Duplicates', 'Quality', 'Scan and metadata'];
const scope = { artist: 'Library', album: 'Issues' };
export default function LibraryIssues() {
  const user = useAccount(),
    admin = !!user?.admin;
  const version = useRef(0);
  const [enabled, setEnabled] = useState<boolean | null>(null),
    [data, setData] = useState<any>(null),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(false),
    [busy, setBusy] = useState(''),
    [limit, setLimit] = useState(30);
  const [query, setQuery] = usePageState('issues-query', ''),
    [category, setCategory] = usePageState('issues-category', 'All issues'),
    [review, setReview] = usePageState('issues-review', 'Needs review'),
    [type, setType] = usePageState('issues-type', 'All types'),
    [sort, setSort] = usePageState('issues-sort', 'findings');
  async function load(force = false) {
    const token = ++version.current;
    setLoading(true);
    try {
      const [value, status] = await Promise.all([
        request<any>('/api/library/issues' + (force ? '?refresh=true' : '')),
        request<any>('/api/library/scan-status'),
      ]);
      if (token !== version.current) return;
      setEnabled(status.enabled);
      setData(value);
      setError('');
    } catch (e: any) {
      if (token === version.current) setError(e.message);
    } finally {
      if (token === version.current) setLoading(false);
    }
  }
  useEffect(() => {
    void load();
    const updated = (event: Event) => {
      if ((event as CustomEvent).detail.path.startsWith('/api/library/issues')) void load();
    };
    window.addEventListener('saved-view-updated', updated);
    return () => {
      version.current++;
      window.removeEventListener('saved-view-updated', updated);
    };
  }, []);
  useEffect(() => setLimit(30), [query, category, review, type, sort]);
  const all: Finding[] = (data?.errors || []).filter((row: Finding) => row.issue !== 'iTunes Match review');
  const relevant = all.filter(
    (row) => review === 'All findings' || (review === 'Intentional' ? row.intentional : !row.intentional),
  );
  const counts = Object.fromEntries(
    categories.map((name) => [
      name,
      relevant.filter((row) => name === 'All issues' || issueCategory(row.issue) === name).length,
    ]),
  );
  const types = Array.from(
    new Set(
      all.filter((row) => category === 'All issues' || issueCategory(row.issue) === category).map((row) => row.issue),
    ),
  ).sort();
  const visible = relevant.filter(
    (row) =>
      (category === 'All issues' || issueCategory(row.issue) === category) &&
      (type === 'All types' || row.issue === type) &&
      [row.artist, row.album, row.title, row.reason, row.issue, ...(row.files || [])]
        .join(' ')
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const grouped = new Map<string, { key: string; artist: string; album: string; album_id?: string; rows: Finding[] }>();
  visible.forEach((row) => {
    const key =
      row.album_key || (row.album_id ? `album:${row.album_id}` : JSON.stringify([row.artist || '', row.album || '']));
    if (!grouped.has(key))
      grouped.set(key, {
        key,
        artist: row.artist || 'Unknown artist',
        album: row.album || 'No album identified',
        album_id: row.review_album_id || row.album_id,
        rows: [],
      });
    grouped.get(key)!.rows.push(row);
  });
  const [sortField, sortDirection] = sort.split(':'),
    sortFactor = (sortDirection || (sortField === 'findings' ? 'desc' : 'asc')) === 'desc' ? -1 : 1;
  const groups = Array.from(grouped.values()).sort(
    (a, b) =>
      (sortField === 'findings'
        ? a.rows.length - b.rows.length
        : sortField === 'artist'
          ? a.artist.localeCompare(b.artist)
          : a.album.localeCompare(b.album)) * sortFactor || a.album.localeCompare(b.album),
  );
  const filtersActive = !!query || category !== 'All issues' || review !== 'Needs review' || type !== 'All types';
  function clearFilters() {
    setQuery('');
    setCategory('All issues');
    setReview('Needs review');
    setType('All types');
  }
  async function mark(row: Finding) {
    setBusy(row.issue_id);
    setError('');
    try {
      await request('/api/library/issues/' + encodeURIComponent(row.issue_id) + '/review', {
        method: 'PUT',
        body: JSON.stringify({ intentional: !row.intentional }),
      });
      setData((value: any) => ({
        ...value,
        errors: value.errors.map((other: Finding) =>
          other.issue_id === row.issue_id ? { ...other, intentional: !row.intentional } : other,
        ),
      }));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  }
  async function scan(verify = false) {
    setBusy('scan');
    setError('');
    try {
      const result = await request<any>('/api/library/file-audit', {
        method: 'POST',
        body: JSON.stringify({ verify_duplicates: verify }),
      });
      recordAction(scope, {
        message: verify ? 'Duplicate verification queued.' : 'File scan queued.',
        job_id: result.id || result.job_id,
      });
      window.dispatchEvent(new Event('jobs-refresh'));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  }
  function albumLink(id: string) {
    return '#library/album/' + encodeURIComponent(id);
  }
  return (
    <div className="issues-page">
      <header className="issues-heading">
        <div>
          <h1>Issues</h1>
          <p className="muted">Review album links, file evidence and potential duplicates.</p>
        </div>
        <div className="actions">
          <a className="button-link" href="#library">
            Open Library
          </a>
          <button
            className="icon-button"
            disabled={loading}
            onClick={() => load(true)}
            aria-label="Refresh saved issues"
          >
            <Icon name="refresh" />
          </button>
        </div>
      </header>
      {data?.diagnostics && (
        <LibraryDiagnostics
          info={data.diagnostics}
          lidarr={user?.lidarr_enabled !== false}
          admin={admin}
          select={(kind) => {
            clearFilters();
            if (kind) setType(kind);
          }}
        />
      )}
      <section className="panel issues-scan">
        <div>
          <strong>Latest file scan</strong>
          <p className="muted">
            {enabled === null
              ? 'Checking scan settings…'
              : !enabled
                ? 'Local file scanning is not enabled'
                : data?.audit?.checked_at
                  ? `${new Date(data.audit.checked_at * 1000).toLocaleString()}${data.audit.stale ? ' · Scan evidence is out of date' : ''}`
                  : 'Scanning is enabled · No completed file scan yet'}
          </p>
          <small className="muted">
            Library links use saved inventories. File scans check configured music folders.
          </small>
        </div>
        {admin && enabled !== null && (
          <div className="actions">
            {enabled ? (
              <>
                <button disabled={!!busy} onClick={() => scan()}>
                  Scan Files
                </button>
                <button disabled={!!busy} onClick={() => scan(true)}>
                  Verify Duplicates
                </button>
              </>
            ) : (
              <a className="button-link" href="#settings/file-tools">
                Configure File Scan
              </a>
            )}
          </div>
        )}
        <ActionFeedback track={scope} />
      </section>
      <div className="issues-categories" aria-label="Issue categories">
        {categories.map((name) => (
          <button
            key={name}
            aria-pressed={category === name}
            className={category === name ? 'active' : ''}
            onClick={() => {
              setCategory(name);
              setType('All types');
            }}
          >
            <span>{name}</span>
            <strong>{data ? counts[name] : '—'}</strong>
          </button>
        ))}
      </div>
      <div className="issues-toolbar">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search artist, album, track or file path"
          aria-label="Search issues"
        />
        <label>
          Review status
          <select value={review} onChange={(e) => setReview(e.target.value)}>
            {['Needs review', 'Intentional', 'All findings'].map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <label>
          Issue type
          <select value={type} onChange={(e) => setType(e.target.value)}>
            <option>All types</option>
            {types.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <SortMenu
          choices={{ 'findings:desc': 'Findings', 'album:asc': 'Album', 'artist:asc': 'Artist' }}
          value={sort}
          onChange={setSort}
        />
      </div>
      {filtersActive && (
        <div className="filter-chips">
          {query && <button onClick={() => setQuery('')}>Search: {query} ×</button>}
          {category !== 'All issues' && (
            <button
              onClick={() => {
                setCategory('All issues');
                setType('All types');
              }}
            >
              {category} ×
            </button>
          )}
          {review !== 'Needs review' && <button onClick={() => setReview('Needs review')}>{review} ×</button>}
          {type !== 'All types' && <button onClick={() => setType('All types')}>{type} ×</button>}
          <button className="clear-button" onClick={clearFilters}>
            Clear Filters
          </button>
        </div>
      )}
      {error && <ErrorNotice error={error} />}
      <p className="muted" role="status">
        {loading && !data
          ? 'Loading saved issues…'
          : data
            ? `${visible.length.toLocaleString()} findings across ${groups.length.toLocaleString()} albums${loading ? ' · Refreshing…' : ''}`
            : ''}
      </p>
      {groups.slice(0, limit).map((group) => (
        <details className="panel issue-album" key={group.key}>
          <summary>
            <span>
              <strong>{group.album}</strong>
              <small>{group.artist}</small>
            </span>
            <span className="issue-count">
              {group.rows.length} {group.rows.length === 1 ? 'finding' : 'findings'}
            </span>
          </summary>
          <div className="issue-album-body">
            {group.album_id && (
              <a className="button-link" href={albumLink(group.album_id)}>
                Review Album
              </a>
            )}
            {group.rows.map((row, index) => (
              <article className="issue-finding" key={row.issue_id || index}>
                <div className="issue-finding-heading">
                  <strong>{row.title || row.issue}</strong>
                  <span className="pill">{row.issue}</span>
                  {row.intentional && <span className="pill">Intentional</span>}
                  {row.stale && <span className="pill attention">Stale evidence</span>}
                </div>
                <p>{row.reason || 'Review the current library association.'}</p>
                <div className="actions">
                  {row.lidarr_url && (
                    <a href={row.lidarr_url} target="_blank" rel="noreferrer">
                      Review Release in Lidarr ↗
                    </a>
                  )}
                  {row.plex_url && (
                    <a href={row.plex_url} target="_blank" rel="noreferrer">
                      Open in Plex ↗
                    </a>
                  )}
                  {admin && row.issue_id && (
                    <button className="small-button" disabled={!!busy} onClick={() => mark(row)}>
                      {busy === row.issue_id ? 'Saving…' : row.intentional ? 'Reopen Issue' : 'Mark Intentional'}
                    </button>
                  )}
                </div>
                {!!row.files?.length && (
                  <details className="issue-evidence">
                    <summary>
                      File evidence · {row.files.length} {row.files.length === 1 ? 'path' : 'paths'}
                    </summary>
                    {row.files.map((path) => (
                      <code key={path}>{path}</code>
                    ))}
                    {row.evidence?.expected_path && (
                      <p>
                        Current: <code>{row.evidence.existing_path}</code>Expected:{' '}
                        <code>{row.evidence.expected_path}</code>
                      </p>
                    )}
                    {row.evidence?.sha256 && <p className="audit-hash">SHA-256: {row.evidence.sha256}</p>}
                    {['Possible alternate copies', 'Identical files', 'Hard-linked paths'].includes(row.issue) && (
                      <small className="muted">
                        Matching names alone do not confirm identical files. Use Verify Duplicates to compare file
                        hashes.
                      </small>
                    )}
                  </details>
                )}
              </article>
            ))}
          </div>
        </details>
      ))}
      {groups.length > limit && (
        <button onClick={() => setLimit((value) => value + 30)}>
          Show more albums · {groups.length - limit} remaining
        </button>
      )}
      {data && !visible.length && (
        <section className="panel empty-state">
          <h2>{all.length ? 'No findings match these filters' : 'No issues found'}</h2>
          <p>
            {all.length
              ? 'Try another category or review status.'
              : 'The latest saved inventory has no findings to review.'}
          </p>
          {all.length > 0 && <button onClick={clearFilters}>Clear Filters</button>}
        </section>
      )}
    </div>
  );
}

function LibraryDiagnostics({
  info,
  admin,
  lidarr,
  select,
}: {
  info: any;
  admin: boolean;
  lidarr: boolean;
  select: (kind: string) => void;
}) {
  function freshness(at: number) {
    if (!at) return 'No completed scan';
    return (
      new Date(at * 1000).toLocaleString() +
      (Date.now() - at * 1000 > 86400000 ? ' · Stale (over 24 hours)' : ' · Current')
    );
  }
  return (
    <section className="panel" aria-label="Library diagnostics">
      <div className="panel-head">
        <h2>Library diagnostics</h2>
        {admin && <a href="#settings/tasks">Run scans in Jobs &amp; Cache →</a>}
      </div>
      <div className="form-grid">
        <div>
          <strong>Plex · {info.plex_tracks.toLocaleString()} tracks</strong>
          <p>{freshness(info.plex_checked_at)}</p>
        </div>
        {lidarr && (
          <div>
            <strong>Lidarr · {info.lidarr_tracks.toLocaleString()} tracks</strong>
            <p>{freshness(info.lidarr_checked_at)}</p>
          </div>
        )}
      </div>
      {lidarr &&
        (info.pending ||
        !info.plex_checked_at ||
        Date.now() - info.plex_checked_at * 1000 > 86400000 ||
        Date.now() - info.lidarr_checked_at * 1000 > 86400000 ? (
          <p className="library-notice">Refresh both inventories before reviewing associations.</p>
        ) : (
          <p>
            {info.linked} of {info.imported} imported tracks linked to Plex ·{' '}
            {Object.entries(info.links)
              .map(([method, count]) => method + ' ' + count)
              .join(' · ') || 'No links'}
          </p>
        ))}
      <div className="actions">
        <button onClick={() => select('')}>All open findings</button>
        {Object.entries(info.findings).map(([kind, count]) => (
          <button key={kind} onClick={() => select(kind)}>
            {kind} · {String(count)}
          </button>
        ))}
      </div>
    </section>
  );
}

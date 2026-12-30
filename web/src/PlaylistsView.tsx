import { getAccount } from './Auth';
import ErrorNotice from './ErrorNotice';
import { useEffect, useState } from 'react';
import { api, request, Job, Playlist } from './api';
import Modal from './Modal';
import { playlistPredicates, FILTER_STORAGE, normalizePlaylistFilters, playlistSyncSelection } from './playlistFilters';
import HealthCard, { RelativeTime, HealthIndicator } from './HealthCard';

import { filterMatches, Icon, FilterMenu, FilterChips, SortMenu } from './Controls';

const savedView = (initial?: string) => {
  try {
    const value = initial
      ? JSON.parse(decodeURIComponent(initial))
      : JSON.parse(localStorage.getItem(FILTER_STORAGE) || '{}');
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
};
const filterChoices = Object.keys(playlistPredicates);
const link = (key: string) => `#playlist/${encodeURIComponent(key)}`;
export default function PlaylistsView({
  playlists,
  loaded,
  busy = false,
  enqueue,
  refresh,
  initialView,
}: {
  initialView?: string;
  playlists: Playlist[];
  loaded: boolean;
  busy?: boolean;
  enqueue: (action: string, payload?: any) => Promise<Job>;
  refresh: () => Promise<void>;
}) {
  const canManage = !!getAccount()?.admin || getAccount()?.can_playlists !== false;
  const [query, setQuery] = useState<string>(() =>
      typeof savedView(initialView).query === 'string' ? savedView(initialView).query : '',
    ),
    [filters, setFilters] = useState<string[]>(() =>
      Array.isArray(savedView(initialView).filters) ? normalizePlaylistFilters(savedView(initialView).filters) : [],
    ),
    [sort, setSort] = useState(() =>
      (() => {
        const s = savedView(initialView).sort;
        return [
          'name:asc',
          'name:desc',
          'last_synced:asc',
          'last_synced:desc',
          'unresolved:asc',
          'unresolved:desc',
          'added_at:asc',
          'added_at:desc',
        ].includes(s)
          ? s
          : s === 'last_synced'
            ? 'last_synced:desc'
            : 'name:asc';
      })(),
    ),
    [error, setError] = useState(''),
    [refreshing, setRefreshing] = useState(false),
    [remove, setRemove] = useState<Playlist[]>([]),
    [removing, setRemoving] = useState(false),
    [recreate, setRecreate] = useState<Playlist[]>([]),
    [recreating, setRecreating] = useState(false);
  const [selected, setSelected] = useState<string[]>([]),
    [deletePlex, setDeletePlex] = useState(false);
  const [view, setView] = useState(() => {
    try {
      return localStorage.getItem('harmonia-view') === 'compact' ? 'compact' : 'expanded';
    } catch {
      return 'expanded';
    }
  });
  const predicates = playlistPredicates;
  const rows = playlists
    .filter(
      (p) =>
        filterMatches(filters, (f) => !!predicates[f]?.(p), 'all') &&
        p.name.toLowerCase().includes(query.trim().toLowerCase()),
    )
    .sort((a, b) =>
      (() => {
        const [field, dir] = sort.split(':');
        const x =
            field === 'name'
              ? a.name
              : field === 'unresolved'
                ? a.unresolved
                : (field === 'added_at' ? a.added_at : a.last_synced)
                  ? Date.parse((field === 'added_at' ? a.added_at : a.last_synced)!)
                  : null,
          y =
            field === 'name'
              ? b.name
              : field === 'unresolved'
                ? b.unresolved
                : (field === 'added_at' ? b.added_at : b.last_synced)
                  ? Date.parse((field === 'added_at' ? b.added_at : b.last_synced)!)
                  : null;
        if (x === null) return y === null ? 0 : 1;
        if (y === null) return -1;
        return (
          (typeof x === 'string'
            ? x.localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' })
            : x - Number(y)) * (dir === 'desc' ? -1 : 1) || a.name.localeCompare(b.name)
        );
      })(),
    );
  useEffect(() => {
    setSelected((current) => current.filter((key) => rows.some((p) => p.key === key)));
  }, [query, filters, playlists]);
  useEffect(() => {
    try {
      localStorage.setItem('bridge-playlist-filters', JSON.stringify({ query, filters, sort }));
    } catch {}
  }, [query, filters, sort]);
  useEffect(() => {
    if (initialView) history.replaceState(null, '', '#playlists');
  }, []);
  const syncSelection = playlistSyncSelection(rows, selected, filters, query);
  const actionKeys = syncSelection.keys;
  const [syncing, setSyncing] = useState(false);
  const ready = playlists.filter((p) => p.ready_to_sync && p.review_status !== 'pending').map((p) => p.key);
  const recovered = playlists
    .flatMap((p) => (p.recent_recoveries || []).map((t) => ({ ...t, playlist: p.name, key: p.key })))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 10);
  async function sync(keys: string[], readyOnly = false) {
    if (syncing || !keys.length) return;
    setSyncing(true);
    try {
      await run(() =>
        enqueue('sync', { scope: 'selected', playlist_keys: keys, ...(readyOnly ? { ready_only: true } : {}) }),
      );
    } finally {
      setSyncing(false);
    }
  }
  async function setMode(keys: string[], mode: string) {
    await run(() =>
      request('/api/playlists/sync-mode', { method: 'PUT', body: JSON.stringify({ playlist_keys: keys, mode }) }),
    );
  }
  function askRemove(items: Playlist[]) {
    setDeletePlex(false);
    setRemove(items);
  }
  function askRecreate(items: Playlist[]) {
    setRecreate(items);
  }
  async function recreatePlaylists() {
    setRecreating(true);
    setError('');
    try {
      for (const playlist of recreate) await api.recreatePlaylist(playlist.key);
      window.dispatchEvent(new Event('jobs-refresh'));
      setRecreate([]);
      setSelected([]);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setRecreating(false);
    }
  }
  async function run(fn: () => Promise<any>) {
    try {
      setError('');
      const result = await fn();
      if (result?.queued) {
        window.dispatchEvent(new CustomEvent('bridge-notice', { detail: result.message }));
        window.dispatchEvent(new Event('jobs-refresh'));
      }
      await refresh();
    } catch (e: any) {
      setError(e.message);
    }
  }
  function toggleView() {
    const next = view === 'compact' ? 'expanded' : 'compact';
    setView(next);
    try {
      localStorage.setItem('harmonia-view', next);
    } catch {}
  }
  function clear() {
    setFilters([]);
    setQuery('');
  }
  return (
    <section className="panel playlist-list">
      <div className="list-controls">
        <h2>Your playlists</h2>
        <div className="actions toolbar-icons">
          <FilterMenu mode="all" choices={Object.keys(predicates)} value={filters} onChange={setFilters} />
          <SortMenu
            choices={{
              'added_at:asc': 'Date added: oldest first',
              'added_at:desc': 'Date added: newest first',
              'name:asc': 'Name: ascending (A–Z)',
              'name:desc': 'Name: descending (Z–A)',
              'last_synced:asc': 'Last synced: oldest first',
              'last_synced:desc': 'Last synced: newest first',
              'unresolved:asc': 'Missing tracks: fewest first',
              'unresolved:desc': 'Missing tracks: most first',
            }}
            value={sort}
            onChange={setSort}
          />
          <button
            className="icon-button"
            aria-label="Refresh playlist list"
            title="Refresh"
            disabled={refreshing}
            onClick={async () => {
              if (refreshing) return;
              setRefreshing(true);
              try {
                await refresh();
              } catch (e: any) {
                setError(e.message);
              } finally {
                setRefreshing(false);
              }
            }}
          >
            <Icon name="refresh" />
          </button>
          <button
            className="icon-button"
            title={`Switch to ${view === 'compact' ? 'expanded' : 'compact'}`}
            aria-label={`Switch to ${view === 'compact' ? 'expanded' : 'compact'} view`}
            onClick={toggleView}
          >
            <Icon name={view} />
          </button>
          <button
            className="primary"
            disabled={!canManage || !loaded || !actionKeys.length || syncing}
            onClick={() => sync(actionKeys)}
          >
            {syncing ? 'Submitting…' : syncSelection.label} ({actionKeys.length})
          </button>
        </div>
      </div>
      {canManage && ready.length > 0 && (
        <div className="actions">
          <button disabled={!loaded || syncing || busy} onClick={() => sync(ready, true)}>
            Sync All Ready ({ready.length})
          </button>
          <small className="muted">
            Includes ready playlists outside your filters and applies their queued matches. Skips pending source
            reviews.
          </small>
        </div>
      )}
      {recovered.length > 0 && (
        <details className="recent-recoveries">
          <summary>Recently recovered tracks</summary>
          <ul>
            {recovered.map((t, i) => (
              <li key={i}>
                <div>
                  <strong>{t.title}</strong> · {t.artist}
                  {t.album ? ' · ' + t.album : ''}
                </div>
                <small>
                  <a href={link(t.key)}>{t.playlist}</a> ·{' '}
                  {t.replacement ? 'Replaced lost match' : 'Found missing track'} ·{' '}
                  <RelativeTime value={t.at} prefix="Recovered" />
                </small>
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="toolbar list-secondary">
        <input
          aria-label="Filter playlists by name"
          placeholder="Filter by playlist name"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <FilterChips value={filters} onChange={setFilters} />
      {loaded && (
        <p className="muted list-count">
          {rows.length} of {playlists.length} playlists{filters.length ? ' · all selected filters apply' : ''}
        </p>
      )}
      {error && <ErrorNotice error={error} />}
      {canManage && loaded && !!rows.length && (
        <div className="selection-bar">
          <label>
            <input
              type="checkbox"
              aria-label="Select all visible playlists"
              checked={rows.length > 0 && selected.length === rows.length}
              onChange={(e) => setSelected(e.target.checked ? rows.map((p) => p.key) : [])}
            />{' '}
            Select visible
          </label>
          {!!selected.length && (
            <>
              <span>{selected.length} selected</span>
              <button onClick={() => setMode(selected, 'inherit')}>Follow Server Schedule</button>
              <button onClick={() => setMode(selected, 'disabled')}>Manual Only</button>
              <button
                className="small-button"
                onClick={() => askRecreate(rows.filter((p) => selected.includes(p.key)))}
              >
                Recreate in Plex
              </button>
              <button
                className="small-button danger-action"
                onClick={() => askRemove(rows.filter((p) => selected.includes(p.key)))}
              >
                Remove selected
              </button>
              <button className="small-button" onClick={() => setSelected([])}>
                Clear selection
              </button>
            </>
          )}
        </div>
      )}
      {rows.map((p) => (
        <article className={`playlist-item ${view}`} key={p.key}>
          <div className="playlist-main">
            <input
              type="checkbox"
              aria-label={`Select ${p.name}`}
              checked={selected.includes(p.key)}
              onChange={(e) =>
                setSelected(e.target.checked ? [...selected, p.key] : selected.filter((k) => k !== p.key))
              }
            />
            <div className="playlist-identity">
              <a className="playlist-name" href={link(p.key)}>
                {p.name}
                {p.review_status === 'pending' && <span className="pill">Needs Review</span>}
              </a>
              <p className="muted">
                {p.source === 'text' ? 'Custom Playlist' : p.source === 'spotify' ? 'Spotify' : 'Apple Music'} ·{' '}
                {p.health?.source_tracks ?? p.saved_matches} tracks ·{' '}
                <RelativeTime value={p.last_synced} prefix="Synced" />
              </p>
              {p.ready_to_sync && p.ready_reasons?.length ? (
                <small className="muted">{p.ready_reasons.join(' · ')}</small>
              ) : null}
            </div>
            <a
              className="small-button"
              href={link(p.key)}
              title={`${p.schedule?.mode === 'custom' ? 'Custom schedule' : p.schedule?.mode === 'disabled' ? 'Manual only' : 'Server schedule'}${p.schedule?.next_run ? ' · Next: ' + new Date(p.schedule.next_run).toLocaleString() : ''}`}
              aria-label={`Sync mode for ${p.name}`}
            >
              <Icon name="autosync" />
              <span>
                {p.schedule?.mode === 'custom' ? 'Custom' : p.schedule?.mode === 'disabled' ? 'Manual' : 'Server'}
              </span>
            </a>
            {p.settings_pending && <span className="pill">Change queued</span>}
            {p.ready_to_sync && <span className="pill">Ready to Sync</span>}
            <HealthIndicator playlist={p} />
            <button disabled={!canManage || syncing} className="small-button" onClick={() => sync([p.key])}>
              Sync Now
            </button>
            {canManage && (
              <details className="playlist-menu">
                <summary aria-label={`More actions for ${p.name}`} title="More actions">
                  ⋯
                </summary>
                <div className="row-menu">
                  <button
                    onClick={(e) => {
                      e.currentTarget.closest('details')?.removeAttribute('open');
                      setMode([p.key], 'inherit');
                    }}
                  >
                    Follow Server Schedule
                  </button>
                  <button
                    onClick={(e) => {
                      e.currentTarget.closest('details')?.removeAttribute('open');
                      setMode([p.key], 'disabled');
                    }}
                  >
                    Manual Only
                  </button>
                  <button
                    onClick={(e) => {
                      e.currentTarget.closest('details')?.removeAttribute('open');
                      askRecreate([p]);
                    }}
                  >
                    Recreate in Plex
                  </button>
                  <button
                    className="danger-action"
                    onClick={(e) => {
                      e.currentTarget.closest('details')?.removeAttribute('open');
                      askRemove([p]);
                    }}
                  >
                    Remove Playlist
                  </button>
                </div>
              </details>
            )}
          </div>
          {view === 'expanded' && (
            <div className="playlist-expanded">
              <p className="muted">
                {p.saved_matches} stored mappings · {p.match_counts?.automatic || 0} Auto ·{' '}
                {p.match_counts?.manual || 0} Manual · {p.match_counts?.legacy || 0} Saved · {p.unresolved} missing ·{' '}
                {p.lost} LOST
              </p>
              <HealthCard playlist={p} />
            </div>
          )}
        </article>
      ))}
      {!loaded ? (
        <p role="status">Loading playlists…</p>
      ) : (
        !rows.length && (
          <div className="empty-state">
            <h3>{playlists.length ? 'No playlists match your filters' : 'No playlists yet'}</h3>
            {playlists.length ? (
              <button onClick={clear}>Clear Filters</button>
            ) : (
              canManage && (
                <a className="button-link" href="#playlists/add">
                  Add Playlist
                </a>
              )
            )}
          </div>
        )
      )}
      {!!recreate.length && (
        <Modal onClose={() => setRecreate([])} busy={recreating}>
          <div className="modal" role="dialog" aria-modal="true" aria-label="Recreate playlists in Plex">
            <h2>
              Recreate {recreate.length} playlist{recreate.length === 1 ? '' : 's'} in Plex?
            </h2>
            <ul>
              {recreate.map((p) => (
                <li key={p.key}>{p.name}</li>
              ))}
            </ul>
            <p>
              This repairs a Plex playlist that was deleted or is no longer accessible. Harmonia keeps its source, saved
              matches, name, and sync schedule, creates a new Plex copy, then syncs it.
            </p>
            <p>
              Any selected playlist that is still accessible in Plex will be left unchanged and reported in Activity.
            </p>
            {error && <ErrorNotice error={error} />}
            <div className="actions">
              <button disabled={recreating} onClick={() => setRecreate([])}>
                Cancel
              </button>
              <button disabled={recreating} className="primary" onClick={recreatePlaylists}>
                {recreating ? 'Queuing…' : 'Recreate in Plex'}
              </button>
            </div>
          </div>
        </Modal>
      )}
      {!!remove.length && (
        <Modal onClose={() => setRemove([])} busy={removing}>
          <div className="modal" role="dialog" aria-modal="true" aria-label="Remove playlists">
            <h2>
              Remove {remove.length} playlist{remove.length === 1 ? '' : 's'}?
            </h2>
            <ul>
              {remove.map((p) => (
                <li key={p.key}>{p.name}</li>
              ))}
            </ul>
            <label className="playlist-choice">
              <input type="radio" name="remove-mode" checked={!deletePlex} onChange={() => setDeletePlex(false)} />{' '}
              Remove from Harmonia only — leave Plex playlists untouched
            </label>
            <label className="playlist-choice">
              <input type="radio" name="remove-mode" checked={deletePlex} onChange={() => setDeletePlex(true)} /> Also
              delete these playlists from Plex
            </label>
            <p>
              {deletePlex
                ? 'The selected Plex playlists will be deleted. Music files in your library are not deleted.'
                : 'Plex playlists will remain unchanged.'}{' '}
              Historical job output is retained.
            </p>
            {error && <ErrorNotice error={error} />}
            <div className="actions">
              <button disabled={removing} onClick={() => setRemove([])}>
                Cancel
              </button>
              <button
                disabled={removing}
                className={deletePlex ? 'danger-action' : ''}
                onClick={async () => {
                  setRemoving(true);
                  try {
                    await enqueue('remove', { playlist_keys: remove.map((p) => p.key), delete_plex: deletePlex });
                    setRemove([]);
                    setSelected([]);
                  } catch (e: any) {
                    setError(e.message);
                  } finally {
                    setRemoving(false);
                  }
                }}
              >
                {deletePlex ? 'Delete from Harmonia and Plex' : 'Remove from Harmonia only'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}

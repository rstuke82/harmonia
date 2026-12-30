import ErrorNotice from './ErrorNotice';
import { useEffect, useState } from 'react';
import { api, Job, request } from './api';
import { stamp } from './HealthCard';
import { Icon } from './Controls';
import Modal from './Modal';

export function About({ jobs }: { jobs: Job[] }) {
  const [data, setData] = useState<any>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<any>(null);
  useEffect(() => {
    request('/api/library/about')
      .then(setSummary)
      .catch((e) => setError(e.message));
  }, []);
  const revision = jobs
    .filter((j) => j.action === 'check_updates')
    .map((j) => `${j.id}:${j.status}`)
    .join('|');
  useEffect(() => {
    api
      .updates()
      .then(setData)
      .catch((e) => setError(e.message));
  }, [revision]);
  const active = jobs.some(
    (j) => j.action === 'check_updates' && ['queued', 'running', 'cancelling'].includes(j.status),
  );
  return (
    <section className="panel about-page">
      <h2>About Harmonia</h2>
      <p className="muted">Your music, connected.</p>
      <dl className="about-facts">
        <div>
          <dt>Version / build</dt>
          <dd>
            <code>{data?.release_name || data?.current_version || 'Loading…'}</code>
          </dd>
        </div>
        <div>
          <dt>Plex library</dt>
          <dd>
            {summary
              ? `${summary.artists} artists · ${summary.albums} albums · ${summary.tracks} tracks`
              : 'Loading saved totals…'}
          </dd>
        </div>
        <div>
          <dt>Total requests</dt>
          <dd>{summary?.requests ?? '…'}</dd>
        </div>
        <div>
          <dt>Data directory</dt>
          <dd>
            <code>{summary?.data_directory || '…'}</code>
          </dd>
        </div>
      </dl>
      <h3>Updates & Support</h3>
      <div className="about-update">
        <Icon name="refresh" />
        <div>
          <h3>
            {data?.enabled === false
              ? 'Update checks are disabled'
              : data?.available
                ? 'An update is available'
                : data?.error
                  ? 'Update check unavailable'
                  : data?.checked_at
                    ? 'You’re up to date'
                    : 'Update check pending'}
          </h3>
          {data?.available && <p>Available version: {data.latest_version}</p>}
          <p className="muted">Last checked: {data?.checked_at ? stamp(data.checked_at) : 'Not yet checked'}</p>
          {data?.error && <ErrorNotice error={data.error} />}
        </div>
      </div>
      <label className="playlist-choice">
        <input
          type="checkbox"
          checked={data?.enabled !== false}
          disabled={!data || busy || active}
          onChange={async (e) => {
            setBusy(true);
            setError('');
            try {
              setData(await api.updateSettings(e.target.checked));
            } catch (e: any) {
              setError(e.message);
            } finally {
              setBusy(false);
            }
          }}
        />{' '}
        Check for updates
      </label>
      <button
        disabled={!data || data.enabled === false || busy || active}
        onClick={async () => {
          setBusy(true);
          try {
            await api.checkUpdates();
            setError('');
          } catch (e: any) {
            setError(e.message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {active ? 'Check queued / running…' : 'Check for Updates'}
      </button>
      {error && <ErrorNotice error={error} />}
      <p className="muted">
        When enabled, checks the {data?.channel || 'stable'} channel every six hours, starting at the time set in Jobs.
        Updates are installed through Docker. Your data remains in the existing data directory.
      </p>
      <p>
        <a href="https://github.com/rstuke82/harmonia/releases" target="_blank" rel="noreferrer">
          Release notes ↗
        </a>{' '}
        · <a href="#settings/tasks">View Jobs &amp; Cache</a>
      </p>
    </section>
  );
}

export function Backups({ jobs }: { jobs: Job[] }) {
  const [data, setData] = useState<any>(null),
    [task, setTask] = useState<any>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [restore, setRestore] = useState<any>(null);
  const revision = jobs
    .filter((j) => ['backup', 'restore_backup'].includes(j.action))
    .map((j) => `${j.id}:${j.status}`)
    .join('|');
  async function load() {
    try {
      const [d, t] = await Promise.all([api.backups(), api.tasks()]);
      setData(d);
      setTask(t.tasks.find((v: any) => v.action === 'backup'));
      setError('');
    } catch (e: any) {
      setError(e.message);
    }
  }
  useEffect(() => {
    void load();
  }, [revision]);
  async function run(fn: () => Promise<any>) {
    setBusy(true);
    try {
      await fn();
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const active = jobs.some(
    (j) => ['backup', 'restore_backup'].includes(j.action) && ['queued', 'running', 'cancelling'].includes(j.status),
  );
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Backups</h2>
        <button className="primary" disabled={busy || active} onClick={() => run(() => api.enqueue('backup'))}>
          {active ? 'Backup / restore in progress…' : 'Back Up Now'}
        </button>
      </div>
      <p className="muted">
        Backs up registered playlists, matches, settings, schedules and job history. Plex music and playlists are not
        included. Browser appearance and filter preferences stay in your browser.
      </p>
      <div className="backup-summary">
        <div>
          <small>Last successful backup</small>
          <strong>{data?.backups[0] ? stamp(data.backups[0].created_at) : 'No backups yet'}</strong>
        </div>
        <div>
          <small>Next scheduled backup</small>
          <strong>{task?.next_run ? stamp(task.next_run) : task ? 'Disabled' : 'Loading…'}</strong>
          <a href="#settings/tasks">Manage schedule</a>
        </div>
      </div>
      <label className="retention-choice">
        Keep scheduled backups{' '}
        <select
          value={data?.retention || 7}
          disabled={busy || !data}
          onChange={(e) => run(() => api.backupSettings(Number(e.target.value)))}
        >
          {[1, 3, 7].map((n) => (
            <option key={n} value={n}>
              {n} backups
            </option>
          ))}
        </select>
      </label>
      <p className="muted">
        Daily at midnight by default. Also keeps the latest five manual backups and five pre-restore backups. Backups
        contain connection credentials; download them to a private location.
      </p>
      {error && <ErrorNotice error={error} />}
      {!data && !error && <p>Loading backups…</p>}
      {data?.backups.map((b: any) => (
        <article className="backup-row" key={b.name}>
          <div>
            <strong>{stamp(b.created_at)}</strong>
            <small>
              {b.kind === 'before-restore' ? 'Safety backup' : b.kind === 'daily' ? 'Scheduled' : 'Manual'} ·{' '}
              {b.version} · {(b.bytes / 1024 / 1024).toFixed(2)} MB
            </small>
          </div>
          <div className="actions">
            <a
              className="button-link small-button"
              href={`/api/backups/${encodeURIComponent(b.name)}/download`}
              download
            >
              <Icon name="download" /> Download
            </a>
            <button disabled={busy || active} onClick={() => setRestore(b)}>
              Restore
            </button>
            <button
              disabled={busy || active}
              onClick={() => {
                if (confirm(`Delete backup from ${stamp(b.created_at)}? This cannot be undone.`))
                  void run(() => request(`/api/backups/${encodeURIComponent(b.name)}`, { method: 'DELETE' }));
              }}
            >
              Delete
            </button>
          </div>
        </article>
      ))}
      {data && !data.backups.length && <p>No backups yet. Review the next run in Jobs, or choose Back Up Now.</p>}
      {restore && (
        <Modal onClose={() => setRestore(null)} busy={busy}>
          <div className="modal" role="dialog" aria-modal="true" aria-label="Restore backup">
            <h2>Restore this backup?</h2>
            <p>
              {stamp(restore.created_at)} · {restore.version}
            </p>
            <p>
              This replaces Harmonia settings, registrations, mappings, schedules and history with this snapshot. Plex
              playlists remain untouched. Work queued before the restore is cancelled.
            </p>
            <p>A safety backup of the current app data will be created first.</p>
            <div className="actions">
              <button disabled={busy} onClick={() => setRestore(null)}>
                Cancel
              </button>
              <button
                disabled={busy}
                className="danger-action"
                onClick={() =>
                  run(async () => {
                    await api.restoreBackup(restore.name);
                    setRestore(null);
                  })
                }
              >
                Restore Backup
              </button>
            </div>
            {error && <ErrorNotice error={error} />}
          </div>
        </Modal>
      )}
    </section>
  );
}

const mb = (bytes: number = 0) =>
  bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
export function DatabaseMaintenance({ jobs }: { jobs: Job[] }) {
  const [data, setData] = useState<any>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [cache, setCache] = useState('musicbrainz'),
    [jobDays, setJobDays] = useState(90),
    [logDays, setLogDays] = useState(14),
    [automatic, setAutomatic] = useState(false),
    [reset, setReset] = useState(false),
    [confirmation, setConfirmation] = useState(''),
    [notice, setNotice] = useState(''),
    [restart, setRestart] = useState(false);
  const active = jobs.some(
    (j) => j.action.startsWith('database_') && ['queued', 'running', 'cancelling'].includes(j.status),
  );
  const revision = jobs
    .filter((j) => j.action.startsWith('database_'))
    .map((j) => `${j.id}:${j.status}`)
    .join('|');
  async function load(check = false) {
    setBusy(true);
    try {
      const result = await api.database(check);
      setData(result);
      setJobDays(result.settings.job_days);
      setLogDays(result.settings.log_days);
      setAutomatic(!!result.settings.automatic);
      setError('');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!restart) void load();
  }, [revision, restart]);
  async function run(action: string) {
    setError('');
    setNotice('');
    try {
      await api.enqueue(action);
      window.dispatchEvent(new Event('jobs-refresh'));
      setNotice('Maintenance queued. Progress is available in Activity.');
    } catch (e: any) {
      setError(e.message);
    }
  }
  return (
    <section className="panel database-maintenance">
      <div className="panel-head">
        <div>
          <h2>Database</h2>
          <p className="muted">Health, retained history, and disposable caches for this Harmonia installation.</p>
        </div>
        <button disabled={busy || restart} onClick={() => load(true)}>
          Check Health & Storage
        </button>
      </div>
      {error && <ErrorNotice error={error} />}{' '}
      {notice && (
        <p className="success-notice" role="status">
          {notice}
        </p>
      )}
      {!data && !error && !restart && <p>Loading database status…</p>}
      {data && (
        <>
          <div className="database-summary">
            <div>
              <small>Database</small>
              <strong>{mb(data.database_bytes)}</strong>
            </div>
            <div>
              <small>Write-ahead log</small>
              <strong>{mb(data.wal_bytes)}</strong>
            </div>
            <div>
              <small>Reclaimable pages</small>
              <strong>{mb(data.reclaimable_bytes)}</strong>
            </div>
            <div>
              <small>Schema</small>
              <strong>{data.schema_version || 'Current'}</strong>
            </div>
          </div>
          <p>Free disk space · {mb(data.free_bytes)}</p>
          {data.storage && (
            <>
              <h3>Database storage by category</h3>
              {Object.keys(data.storage).length ? (
                <div className="database-summary">
                  {Object.entries(data.storage).map(([name, size]) => (
                    <div key={name}>
                      <small>{name}</small>
                      <strong>{mb(Number(size))}</strong>
                    </div>
                  ))}
                </div>
              ) : (
                <p>Storage breakdown unavailable on this SQLite build.</p>
              )}
            </>
          )}
          {data.quick_check && (
            <p className={data.quick_check === 'ok' && !data.foreign_key_issues ? 'success-notice' : 'warning-notice'}>
              Integrity: {data.quick_check}
              {data.foreign_key_issues
                ? ` · ${data.foreign_key_issues} relationship problems`
                : ' · relationships valid'}
            </p>
          )}
          <h3>Routine maintenance</h3>
          <div className="maintenance-actions">
            <article>
              <h4>Optimize</h4>
              <p>Updates query planning data and checkpoints the write-ahead log. This is safe to run regularly.</p>
              <button disabled={active} onClick={() => run('database_optimize')}>
                Optimize Now
              </button>
            </article>
            <article>
              <h4>Compact</h4>
              <p>Creates a safety backup, then rebuilds the database file to reclaim unused space.</p>
              <button
                disabled={active}
                onClick={() => {
                  if (confirm('Create a safety backup and compact the database? Running work must finish first.'))
                    void run('database_compact');
                }}
              >
                Back Up & Compact
              </button>
            </article>
            <article>
              <h4>Rebuild derived data</h4>
              <p>
                Clears generated inventory links and library view caches. Your playlists, requests, matches, and
                settings stay intact.
              </p>
              <button disabled={active} onClick={() => run('database_rebuild')}>
                Rebuild Derived Data
              </button>
            </article>
          </div>
          <h3>History retention</h3>
          <div className="database-retention">
            <label>
              Completed job history
              <select value={jobDays} onChange={(e) => setJobDays(Number(e.target.value))}>
                {[30, 60, 90, 180, 365].map((n) => (
                  <option value={n} key={n}>
                    {n} days
                  </option>
                ))}
              </select>
            </label>
            <label>
              Job details and diagnostic logs
              <select value={logDays} onChange={(e) => setLogDays(Number(e.target.value))}>
                {[7, 14, 30, 60, 90].map((n) => (
                  <option value={n} key={n}>
                    {n} days
                  </option>
                ))}
              </select>
            </label>
            <button
              disabled={active}
              onClick={async () => {
                try {
                  if (!confirm('Create a safety backup and remove expired history and logs?')) return;
                  await api.cleanupDatabase(jobDays, logDays, automatic);
                  setNotice('Database cleanup queued.');
                } catch (e: any) {
                  setError(e.message);
                }
              }}
            >
              Save & Clean Now
            </button>
          </div>
          <label>
            <input type="checkbox" checked={automatic} onChange={(e) => setAutomatic(e.target.checked)} /> Trim expired
            job details during Optimize Database
          </label>
          <p>Automatic trimming keeps job summaries. Clean Now also removes old completed jobs and diagnostic logs.</p>
          <button
            disabled={active}
            onClick={async () => {
              try {
                await request('/api/database/retention', {
                  method: 'PUT',
                  body: JSON.stringify({ job_days: jobDays, log_days: logDays, automatic }),
                });
                setNotice('Retention settings saved.');
              } catch (e: any) {
                setError(e.message);
              }
            }}
          >
            Save retention
          </button>
          <h3>Clear a cache</h3>
          <div className="database-cache">
            <select aria-label="Cache group" value={cache} onChange={(e) => setCache(e.target.value)}>
              {Object.entries(data.cache_groups || {}).map(([key, value]: any) => (
                <option key={key} value={key}>
                  {key.replaceAll('_', ' ')} ({value.entries} entries)
                </option>
              ))}
            </select>
            <button
              disabled={busy || active}
              onClick={async () => {
                if (!confirm(`Clear the ${cache.replaceAll('_', ' ')} cache? It will be rebuilt as needed.`)) return;
                setBusy(true);
                try {
                  const result = await api.clearDatabaseCache(cache);
                  setNotice(`Cleared ${result.deleted} cached records.`);
                  await load();
                } catch (e: any) {
                  setError(e.message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              Clear Selected Cache
            </button>
          </div>
          <p className="muted">
            Cache clearing does not remove manual links, artwork choices, playlist matches, requests, or settings.
          </p>
          <hr />
          <div className="danger-zone">
            <h3>Factory reset</h3>
            <p>
              Erase application data for every account and return to initial Plex administrator setup. A safety backup
              is created first. Plex music and playlists are not changed.
            </p>
            <button className="danger-action" disabled={active} onClick={() => setReset(true)}>
              Factory Reset…
            </button>
          </div>
        </>
      )}
      {reset && (
        <Modal
          onClose={() => {
            setReset(false);
            setConfirmation('');
          }}
          busy={busy}
        >
          <div className="modal" role="dialog" aria-modal="true" aria-label="Factory reset">
            <h2>Reset Harmonia?</h2>
            <p>
              This erases personal data for every account, requests, playlist registrations, matches, schedules,
              settings, history, and cached images after making a safety backup. Restart Harmonia afterward; backup
              files are retained.
            </p>
            <label>
              Type <strong>RESET HARMONIA</strong>
              <input autoFocus value={confirmation} onChange={(e) => setConfirmation(e.target.value)} />
            </label>
            {error && <ErrorNotice error={error} />}
            <div className="actions">
              <button onClick={() => setReset(false)}>Cancel</button>
              <button
                className="danger-action"
                disabled={busy || confirmation !== 'RESET HARMONIA'}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const result = await api.factoryReset(confirmation);
                    setNotice(result.message);
                    setReset(false);
                    setData(null);
                    setRestart(true);
                  } catch (e: any) {
                    setError(e.message);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Erase & Reset
              </button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}

export function Ignored() {
  const [rows, setRows] = useState<any[] | null>(null),
    [error, setError] = useState(''),
    [query, setQuery] = useState(''),
    [scope, setScope] = useState('all'),
    [selected, setSelected] = useState<string[]>([]),
    [busy, setBusy] = useState(false);
  const id = (r: any) => JSON.stringify([r.playlist_key, r.ignore_key]);
  async function load() {
    setRows(await api.ignored());
  }
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, []);
  const filtered = (rows || []).filter(
    (r) =>
      (scope === 'all' || r.playlist_key === scope) &&
      `${r.title} ${r.artist}`.toLowerCase().includes(query.toLowerCase()),
  );
  async function restore(items: any[]) {
    setBusy(true);
    setError('');
    try {
      for (const r of items) await api.restoreIgnore({ playlist_key: r.playlist_key, ignore_key: r.ignore_key });
      setSelected([]);
    } catch (e: any) {
      setError(e.message);
    } finally {
      await load().catch((e) => setError(e.message));
      setBusy(false);
    }
  }
  return (
    <section className="panel ignored-page">
      <h2>Ignored Tracks</h2>
      <p className="muted">Stopping an ignore rule lets matching consider the track on its next sync.</p>
      <div className="toolbar">
        <input
          aria-label="Filter ignored tracks"
          placeholder="Filter tracks or artists"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelected([]);
          }}
        />
        <select
          aria-label="Filter ignored tracks by playlist"
          value={scope}
          onChange={(e) => {
            setScope(e.target.value);
            setSelected([]);
          }}
        >
          <option value="all">All playlists</option>
          {Array.from(new Set((rows || []).map((r) => r.playlist_key))).map((k) => (
            <option key={k} value={k}>
              {k === '__global__'
                ? 'Universal rules'
                : rows?.find((r) => r.playlist_key === k)?.playlist_name || 'Removed playlist'}
            </option>
          ))}
        </select>
      </div>
      <div className="selection-bar">
        <button disabled={busy || !filtered.length} onClick={() => setSelected(filtered.map(id))}>
          Select visible
        </button>
        <button
          disabled={busy || !selected.length}
          onClick={() => restore(filtered.filter((r) => selected.includes(id(r))))}
        >
          Stop Ignoring selected ({selected.length})
        </button>
        <button onClick={() => setSelected([])}>Clear selection</button>
      </div>
      {error && <ErrorNotice error={error} />}
      {filtered.map((r) => (
        <article className="ignored-item" key={id(r)}>
          <input
            type="checkbox"
            aria-label={`Select ${r.title}`}
            checked={selected.includes(id(r))}
            onChange={(e) => setSelected(e.target.checked ? [...selected, id(r)] : selected.filter((k) => k !== id(r)))}
          />
          <div>
            <strong>{r.title}</strong>
            <span>{r.artist}</span>
            <small>{r.playlist_key === '__global__' ? 'Universal rule' : r.playlist_name || 'Removed playlist'}</small>
          </div>
          <button disabled={busy} onClick={() => restore([r])}>
            Stop Ignoring
          </button>
        </article>
      ))}
      {rows === null && !error ? (
        <p>Loading ignored tracks…</p>
      ) : (
        rows && !filtered.length && <p>No ignored tracks match this view.</p>
      )}
    </section>
  );
}

export function Matching() {
  const [aliases, setAliases] = useState<Record<string, string[]>>({}),
    [loaded, setLoaded] = useState(false),
    [canonical, setCanonical] = useState(''),
    [values, setValues] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    api
      .matching()
      .then((d) => {
        setAliases(d.aliases);
        setLoaded(true);
      })
      .catch((e) => setError(e.message));
  }, []);
  async function save() {
    setBusy(true);
    try {
      setAliases((await api.saveAlias(canonical, values.split('\n'))).aliases);
      setCanonical('');
      setValues('');
      setError('');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel">
      <h2>Matching</h2>
      <p className="muted">
        Automatic matching uses the existing matching rules and thresholds. Artist aliases let the matcher recognize
        alternate artist names.
      </p>
      <h3>Artist aliases</h3>
      {error && <ErrorNotice error={error} />}
      {!loaded && !error && <p>Loading aliases…</p>}
      {Object.entries(aliases).map(([name, list]) => (
        <div className="alias-row" key={name}>
          <div>
            <strong>{name}</strong>
            <p>{Array.isArray(list) ? list.join(', ') : String(list)}</p>
          </div>
          <button
            onClick={() => {
              setCanonical(name);
              setValues(Array.isArray(list) ? list.join('\n') : String(list));
            }}
          >
            Edit
          </button>
        </div>
      ))}
      <div className="form-grid">
        <label>
          Canonical artist
          <input value={canonical} onChange={(e) => setCanonical(e.target.value)} />
        </label>
        <label>
          Aliases, one per line
          <textarea rows={4} value={values} onChange={(e) => setValues(e.target.value)} />
        </label>
      </div>
      <p className="muted">Save an existing artist with an empty alias list to remove its alias group.</p>
      {(canonical || values) && (
        <div className="settings-save">
          <button disabled={busy || !canonical.trim()} className="primary" onClick={save}>
            Save Changes
          </button>
          <button
            disabled={busy}
            onClick={() => {
              setCanonical('');
              setValues('');
            }}
          >
            Cancel
          </button>
        </div>
      )}
    </section>
  );
}

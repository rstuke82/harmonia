import { useAccount } from './Auth';
import { request } from './api';
import Modal from './Modal';
import PlaylistScheduleTasks from './PlaylistScheduleTasks';
import ErrorNotice from './ErrorNotice';
import { useEffect, useRef, useState } from 'react';
import { api, Job, activeJob, activityJob } from './api';
import { displayText } from './labels';
import { stamp } from './HealthCard';
import { Icon } from './Controls';
import { actionName, jobResultLabel, jobNeedsAttention, showActivity } from './Activity';
import { markJobsReviewed, reviewedJobs, jobReviewedEvent, isCurrentReview } from './jobReview';
export { actionName } from './Activity';
const startupModes: Record<string, string> = {
  never: 'Never',
  missing: 'If missing',
  outdated: 'If missing or outdated',
  always: 'Always',
};
const intervals: Record<number, string> = {
  0: 'Disabled',
  1: 'Every hour',
  3: 'Every 3 hours',
  6: 'Every 6 hours',
  12: 'Every 12 hours',
  24: 'Daily',
  168: 'Weekly',
};
function When({ value }: { value?: string }) {
  if (!value) return <span>—</span>;
  const diff = Date.parse(value) - Date.now(),
    minutes = Math.max(1, Math.round(Math.abs(diff) / 60000));
  const text = minutes < 60 ? `${minutes}m` : `${Math.round(minutes / 60)}h`;
  return <time title={stamp(value)}>{diff > 0 ? `In ${text}` : `${text} ago`}</time>;
}
// Keep the last successful view only for this signed-in account object.
const scheduleViews = new WeakMap<object, any>();
export default function JobsPanel({ jobs, refresh }: { jobs: Job[]; refresh: () => Promise<void> }) {
  const account = useAccount();
  const generation = useRef(0);
  const [data, setData] = useState<any>(() => account && scheduleViews.get(account)),
    [checking, setChecking] = useState(true),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(''),
    [tab, setTab] = useState('scheduled');
  const revision = jobs.map((j) => `${j.id}:${j.status}`).join('|');
  async function load() {
    const version = ++generation.current;
    setChecking(true);
    try {
      const next = await api.tasks();
      if (version !== generation.current) return;
      if (account) scheduleViews.set(account, next);
      setData(next);
      setError('');
    } catch (e: any) {
      if (version === generation.current) setError(e.message);
    } finally {
      if (version === generation.current) setChecking(false);
    }
  }
  useEffect(() => {
    if (tab !== 'scheduled') return;
    void load();
    return () => {
      generation.current++;
    };
  }, [revision, account, tab]);
  async function run(id: string, fn: () => Promise<any>) {
    setBusy(id);
    try {
      await fn();
      await load();
      await refresh();
      return true;
    } catch (e: any) {
      setError(e.message);
      return false;
    } finally {
      setBusy('');
    }
  }
  const [editing, setEditing] = useState<any>(null);
  async function save() {
    if (!editing) return;
    const ok = await run(editing.id, () =>
      api.saveSchedule(
        {
          action: editing.action,
          scope: editing.scope,
          hours: Number(editing.hours),
          start_time: editing.start_time,
          startup: editing.startup,
        },
        editing.id,
      ),
    );
    if (ok) setEditing(null);
  }
  return (
    <>
      <div className="section-tabs">
        <button aria-pressed={tab === 'scheduled'} onClick={() => setTab('scheduled')}>
          Scheduled jobs
        </button>
        <button aria-pressed={tab === 'history'} onClick={() => setTab('history')}>
          History
        </button>
        {account?.admin && (
          <button aria-pressed={tab === 'performance'} onClick={() => setTab('performance')}>
            Performance
          </button>
        )}
      </div>
      {tab === 'performance' && account?.admin ? (
        <Performance />
      ) : tab === 'history' ? (
        <JobHistory jobs={jobs} refresh={refresh} />
      ) : (
        <section className="panel jobs-settings">
          <div className="panel-head">
            <div>
              <h2>Jobs & Cache</h2>
              {checking && data && <small role="status">Refreshing schedules…</small>}
              <p className="muted">
                Running a job now keeps its existing schedule. Time zone: {data?.timezone || '…'}.
              </p>
            </div>
            <button className="icon-button" aria-label="Refresh jobs" onClick={load}>
              <Icon name="refresh" />
            </button>
          </div>
          {error && <ErrorNotice error={error} />}
          <div className="jobs-table-wrap">
            <table className="jobs-table">
              <thead>
                <tr>
                  <th>Job</th>
                  <th>Worker</th>
                  <th>Last completed</th>
                  <th>Next run</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {(data?.tasks || []).map((t: any) => (
                  <tr key={t.id}>
                    <td>
                      <strong>{t.name}</strong>
                      <small>
                        {intervals[t.hours]} · Startup: {startupModes[t.startup || 'never']}
                      </small>
                      {t.active_job && (
                        <a className="task-result" href={'#activity/' + t.active_job.id}>
                          {t.active_origin === 'startup'
                            ? 'At startup'
                            : t.active_origin === 'scheduled'
                              ? 'Scheduled'
                              : 'Manual'}{' '}
                          · {t.active_job.status} · View job
                        </a>
                      )}
                      {!t.configured && <small>{t.disabled_reason || 'Not configured'}</small>}
                    </td>
                    <td>
                      <span className="pill">{t.worker || 'maintenance'}</span>
                    </td>
                    <td>
                      {t.last_job ? (
                        <>
                          <a href={'#activity/' + t.last_job.id}>
                            <When value={t.last_job.finished_at} />
                          </a>
                          {t.duration != null && <small className="muted">Ran for {secondsLabel(t.duration)}</small>}
                        </>
                      ) : (
                        <span>Never</span>
                      )}
                    </td>
                    <td>{t.enabled ? <When value={t.next_run} /> : <span>Disabled</span>}</td>
                    <td>
                      <div className="actions">
                        <button
                          disabled={checking || !!error || !!busy || (t.action === 'check_updates' && !t.configured)}
                          onClick={() => setEditing({ ...t })}
                        >
                          Edit
                        </button>
                        <button
                          className="primary"
                          disabled={checking || !!error || !!t.active_job || !!busy || !t.configured}
                          onClick={() => run(t.id, () => api.runSchedule(t.id))}
                        >
                          {t.active_job ? 'Running…' : 'Run Now'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!data && !error && <p role="status">Loading saved schedules…</p>}
          {account?.admin && data?.request_checks && (
            <p className="muted">
              Last completed Lidarr request check <When value={data.request_checks.finished_at} />. Time between the
              last two successful checks {Math.floor(data.request_checks.gap_seconds / 60)}m{' '}
              {data.request_checks.gap_seconds % 60}s.
            </p>
          )}
          <div className="startup-settings">
            <h3>Startup jobs</h3>
            <label>
              Prepare saved pages
              <select
                aria-label="Prepare main saved pages at startup"
                disabled={!data || checking || !!error || busy === 'startup-views'}
                value={data?.startup_views || 'outdated'}
                onChange={(e) => run('startup-views', () => api.saveStartupViews(e.target.value))}
              >
                {Object.entries(startupModes)
                  .filter(([key]) => key !== 'missing')
                  .map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
              </select>
            </label>
            <p className="muted">
              Saved pages stay available while background work runs. Unconfigured services are skipped.
            </p>
            <button
              disabled={!!busy}
              onClick={() => {
                if (confirm('Restore all default job schedules?'))
                  void run('defaults', () => api.restoreTaskDefaults());
              }}
            >
              Restore all defaults
            </button>
          </div>
        </section>
      )}
      {tab === 'scheduled' && <PlaylistScheduleTasks revision={revision} />}
      {editing && (
        <Modal onClose={() => !busy && setEditing(null)} busy={!!busy}>
          <section className="modal" role="dialog" aria-modal="true" aria-label="Edit job schedule">
            <div className="modal-header">
              <h2>{editing.name}</h2>
              <button disabled={!!busy} onClick={() => setEditing(null)}>
                Close
              </button>
            </div>
            <div className="modal-body">
              <label>
                Frequency
                <select
                  disabled={editing.fixed || !!busy}
                  value={editing.hours}
                  onChange={(e) => setEditing({ ...editing, hours: Number(e.target.value) })}
                >
                  {Object.entries(intervals).map(([n, label]) => (
                    <option key={n} value={n}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Start time
                <input
                  type="time"
                  value={editing.start_time}
                  onChange={(e) => setEditing({ ...editing, start_time: e.target.value })}
                />
              </label>
              <label>
                At startup
                <select
                  aria-label={`${editing.name} at startup`}
                  value={editing.startup || 'never'}
                  onChange={(e) => setEditing({ ...editing, startup: e.target.value })}
                >
                  {Object.entries(startupModes).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <p className="muted">Startup choices are independent of the recurring frequency.</p>
              {error && <ErrorNotice error={error} />}
            </div>
            <div className="modal-footer">
              <button disabled={!!busy} onClick={() => setEditing(null)}>
                Cancel
              </button>
              <button disabled={!!busy} className="primary" onClick={save}>
                Save Changes
              </button>
            </div>
          </section>
        </Modal>
      )}
    </>
  );
}

export function jobHistorySections(active: Job[], completed: Job[]): [string, Job[]][] {
  const visible = active.filter(activityJob);
  const oldest = (a: Job, b: Job) => (a.created_at || '').localeCompare(b.created_at || '') || a.id.localeCompare(b.id);
  return [
    [
      'Running',
      visible
        .filter((j) => ['running', 'cancelling'].includes(j.status))
        .sort((a, b) => (a.started_at || a.created_at).localeCompare(b.started_at || b.created_at) || oldest(a, b)),
    ],
    ['Queued', visible.filter((j) => j.status === 'queued').sort(oldest)],
    [
      'Completed',
      completed
        .filter((j) => activityJob(j) && !activeJob(j))
        .sort(
          (a, b) =>
            (b.finished_at || b.started_at || b.created_at).localeCompare(
              a.finished_at || a.started_at || a.created_at,
            ) || oldest(a, b),
        ),
    ],
  ];
}

export function JobHistory({ jobs, refresh }: { jobs: Job[]; refresh: () => Promise<void> }) {
  const account = useAccount(),
    [owner, setOwner] = useState(''),
    [worker, setWorker] = useState('');
  const [reviewed, setReviewed] = useState(reviewedJobs);
  useEffect(() => {
    const update = (event: Event) => {
      const e = event as CustomEvent;
      if (isCurrentReview(e))
        setReviewed((previous) => ({ ...previous, ...(e.detail.reviews || { [e.detail.id]: e.detail.finished_at }) }));
    };
    window.addEventListener(jobReviewedEvent, update);
    return () => window.removeEventListener(jobReviewedEvent, update);
  }, []);
  const alerts = jobs.filter(
    (j) =>
      activityJob(j) &&
      !activeJob(j) &&
      jobNeedsAttention(j) &&
      j.finished_at &&
      Number.isFinite(Date.parse(j.finished_at)) &&
      reviewed[j.id] !== j.finished_at,
  );

  const [data, setData] = useState<any>(null),
    [offset, setOffset] = useState(0),
    [error, setError] = useState(''),
    [stopping, setStopping] = useState(false),
    [notice, setNotice] = useState('');
  const revision = jobs.map((j) => `${j.id}:${j.status}`).join('|');
  useEffect(() => {
    let alive = true;
    request<any>(
      `/api/job-history?sections=true&offset=${offset}&owner=${encodeURIComponent(owner)}&worker=${encodeURIComponent(worker)}`,
    )
      .then((v) => {
        if (alive) {
          setData(v);
          setError('');
        }
      })
      .catch((e) => {
        if (alive) setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [offset, revision, owner, worker]);
  const sectionRows = jobHistorySections(data?.active || [], data?.rows || []);
  async function stopPending() {
    if (!confirm('Stop every queued job? Jobs that are already running will continue.')) return;
    setStopping(true);
    setError('');
    setNotice('');
    try {
      const result = await api.cancelPending();
      setNotice(result.message);
      await refresh();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setStopping(false);
    }
  }
  const pending = jobs.some((j) => j.status === 'queued');
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Job history</h2>
        <div className="actions">
          <button
            disabled={!alerts.length}
            onClick={() => {
              markJobsReviewed(alerts);
              setNotice('Previous job alerts cleared. Saved job history and logs are still available.');
            }}
          >
            Clear job alerts
          </button>
          <button disabled={stopping || !pending} onClick={stopPending}>
            {stopping ? 'Stopping…' : 'Stop Pending Jobs'}
          </button>
        </div>
      </div>
      {notice && (
        <p className="success-notice" role="status">
          {notice}
        </p>
      )}
      <div className="job-history-filters">
        <label>
          Worker
          <select
            value={worker}
            onChange={(e) => {
              setWorker(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">All workers</option>
            {['playlist', 'health', 'metadata', 'library', 'downloads', 'lookup', 'maintenance'].map((v) => (
              <option key={v} value={v}>
                {v[0].toUpperCase() + v.slice(1)}
              </option>
            ))}
          </select>
        </label>
        {account?.admin && (
          <label>
            Show activity
            <select
              value={owner}
              onChange={(e) => {
                setOwner(e.target.value);
                setOffset(0);
              }}
            >
              <option value="">All users</option>
              <option value={account.id}>My activity</option>
              {Array.from(
                new Map(
                  jobs
                    .filter((j) => (j as any).owner_id && (j as any).owner_id !== account.id)
                    .map((j) => [(j as any).owner_id, (j as any).owner_name]),
                ).entries(),
              ).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {error && <ErrorNotice error={error} />}
      {data &&
        sectionRows.map(([name, items]) => (
          <section className="job-worker-group" key={name} aria-label={`${name} jobs`}>
            <h3>
              {name} · {items.length}
            </h3>
            {items.map((j) => (
              <JobRow key={j.id} job={j} refresh={refresh} />
            ))}
            {!items.length && (
              <p className="muted">
                No {name.toLowerCase()} jobs{name === 'Completed' ? ' on this page' : ''}.
              </p>
            )}
          </section>
        ))}
      {!data && !error && <p>Loading history…</p>}
      {data && !data.total && !data.active?.length && <p>No jobs match these filters.</p>}
      {data?.total > 0 && (
        <div className="actions">
          <button disabled={!offset} onClick={() => setOffset(Math.max(0, offset - 50))}>
            Previous
          </button>
          <span>
            {offset + 1}–{Math.min(offset + 50, data.total)} of {data.total} completed
          </span>
          <button disabled={offset + 50 >= data.total} onClick={() => setOffset(offset + 50)}>
            Next
          </button>
        </div>
      )}
    </section>
  );
}
export function secondsLabel(value: number | null) {
  if (value == null || !Number.isFinite(value)) return '—';
  if (value > 0 && value < 0.1) return '<0.1s';
  const seconds = Math.round(value);
  return value < 59.95
    ? Math.max(0, value).toFixed(1) + 's'
    : seconds < 3600
      ? Math.floor(seconds / 60) + 'm ' + (seconds % 60) + 's'
      : Math.floor(seconds / 3600) + 'h ' + Math.floor((seconds % 3600) / 60) + 'm';
}
export function timing(job: Job, now = Date.now()) {
  if (job.action === 'history_identify' && job.status === 'queued' && job.result?.retry_at)
    return 'Retry in ' + secondsLabel(Math.max(0, Math.ceil(job.result.retry_at - now / 1000)));
  const start = job.started_at ? Date.parse(job.started_at) : null;
  const end = job.finished_at ? Date.parse(job.finished_at) : activeJob(job) ? now : null;
  const created = Date.parse(job.created_at);
  const parts = [];
  const until = start ?? end;
  if (until != null && until >= created)
    parts.push((job.status === 'queued' ? 'Waiting ' : 'Queue ') + secondsLabel((until - created) / 1000));
  if (start != null && end != null && end >= start)
    parts.push((activeJob(job) ? 'Running ' : 'Runtime ') + secondsLabel((end - start) / 1000));
  return parts.join(' · ');
}

type Work = {
  action: string;
  worker: string;
  queued: number;
  running: number;
  finished: number;
  failed: number;
  average_wait: number | null;
  average_runtime: number | null;
  longest: number | null;
  runtime: number;
};
function Performance() {
  const [snapshot, setSnapshot] = useState<{ rows: Work[]; as_of: string } | null>(null),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(true),
    [revision, setRevision] = useState(0);
  useEffect(() => {
    let current = true;
    setLoading(true);
    request<{ rows: Work[]; as_of: string }>('/api/job-performance')
      .then((value) => {
        if (current) {
          setSnapshot(value);
          setError('');
        }
      })
      .catch((e) => {
        if (current) setError(e.message);
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [revision]);
  return (
    <section className="panel jobs-settings">
      <div className="panel-head">
        <div>
          <h2>Job performance · 24 hours</h2>
          <p className="muted">
            All accounts, including page preparation and request checks. Includes jobs created in the last day and all
            active work. Totals add finished runtimes, which can overlap.
          </p>
          {snapshot && <small>Updated {stamp(snapshot.as_of)}</small>}
        </div>
        <button disabled={loading} onClick={() => setRevision((v) => v + 1)}>
          {loading ? 'Loading…' : 'Refresh'}
        </button>
      </div>
      {error && <ErrorNotice error={error} />}
      {snapshot &&
        (snapshot.rows.length ? (
          <div className="jobs-table-wrap">
            <table className="performance-table">
              <thead>
                <tr>
                  {[
                    'Job',
                    'Running',
                    'Queued',
                    'Finished',
                    'Failed or interrupted',
                    'Avg queue',
                    'Avg run',
                    'Longest run',
                    'Total run',
                  ].map((name) => (
                    <th key={name}>{name}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {snapshot.rows.map((r) => (
                  <tr key={r.action}>
                    <td>
                      <strong>{actionName(r.action)}</strong>
                      <small>{r.worker} worker</small>
                    </td>
                    <td>{r.running}</td>
                    <td>{r.queued}</td>
                    <td>{r.finished}</td>
                    <td>{r.failed}</td>
                    <td>{secondsLabel(r.average_wait)}</td>
                    <td>{secondsLabel(r.average_runtime)}</td>
                    <td>{secondsLabel(r.longest)}</td>
                    <td>{secondsLabel(r.runtime)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>No jobs in this period.</p>
        ))}
    </section>
  );
}

export function JobRow({ job }: { job: Job; refresh?: () => Promise<void> }) {
  const payload = job.payload || {};
  return (
    <article className="job-row">
      <div className="panel-head">
        <div>
          <strong>
            {(job as any).owner_name && `${(job as any).owner_name} · `}
            {actionName(job.action)} ·{' '}
            {job.action === 'history_identify' && job.status === 'queued' && job.result?.retry_at
              ? 'Waiting for MusicBrainz'
              : jobResultLabel(job)}
          </strong>
          <p>{displayText(job.progress)}</p>
          <small>{timing(job)}</small>
          <small>
            {job.worker && `${job.worker[0].toUpperCase() + job.worker.slice(1)} worker · `}
            {stamp(job.started_at || job.created_at)} ·{' '}
            {payload.trigger_label ||
              payload.url ||
              payload.title ||
              { all: 'All playlists', favorites: 'Favorites', automatic: 'Auto Sync playlists' }[
                payload.scope as string
              ] ||
              (['backup', 'check_updates', 'restore_backup'].includes(job.action)
                ? 'Maintenance'
                : ['metadata', 'library', 'downloads'].includes(job.worker || '')
                  ? 'Library services'
                  : 'Selected playlists')}
          </small>
        </div>
        <button onClick={() => showActivity(job.id)}>{activeJob(job) ? 'View live activity' : 'View details'}</button>
      </div>
      {job.error && <ErrorNotice error={displayText(job.error)} />}
    </article>
  );
}

import { useEffect, useRef, useState } from 'react';
import { activeJob, api, request } from './api';

export default function RefreshRecommendations({ history = false }: { history?: boolean } = {}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  async function refresh() {
    const id = ++generation.current;
    setBusy(true);
    setMessage('Checking refresh status…');
    try {
      if (history) {
        const result = await request<any>('/api/discover/suggestions?refresh=true');
        if (id !== generation.current) return;
        setMessage(result.listening ? 'History recheck requested.' : 'No history connected.');
        window.dispatchEvent(new CustomEvent('saved-data-changed', { detail: { path: '/api/discover/suggestions' } }));
        return;
      }
      const task = (await api.tasks()).tasks.find((t: any) => t.action === 'discovery_refresh');
      if (id !== generation.current) return;
      if (!task?.configured) throw new Error('Check Refresh Discover in Jobs & Cache.');
      let job = task.active_job ? await api.job(task.active_job.id) : await api.runSchedule(task.id);
      while (id === generation.current && activeJob(job)) {
        setMessage(job.progress || 'Refreshing recommendations…');
        await new Promise((resolve) => setTimeout(resolve, 3000));
        if (id !== generation.current) return;
        job = await api.job(job.id);
      }
      if (id !== generation.current) return;
      if (job.status !== 'completed') throw new Error(job.error || 'Refresh stopped. See Jobs for details.');
      setMessage(job.result?.summary || 'Recommendations refreshed.');
      window.dispatchEvent(new CustomEvent('saved-data-changed', { detail: { path: '/api/discover/suggestions' } }));
    } catch (e: any) {
      if (id === generation.current) setMessage(e.message);
    } finally {
      if (id === generation.current) setBusy(false);
    }
  }
  return (
    <div>
      <button disabled={busy} onClick={refresh}>
        {busy ? 'Refreshing…' : history ? 'Recheck Listening History' : 'Refresh Recommendations'}
      </button>
      {message && (
        <p role="status" className="muted">
          {message}
        </p>
      )}
    </div>
  );
}

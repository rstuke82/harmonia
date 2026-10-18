import { useEffect, useState } from 'react';
import ErrorNotice from './ErrorNotice';
export default function AvailabilitySettings({ service }: { service: 'plex' | 'lidarr' }) {
  const [data, setData] = useState<any>(null),
    [inventory, setInventory] = useState<any>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState('');
  useEffect(() => {
    let alive = true;
    Promise.all([
      fetch('/api/settings/availability').then((r) => {
        if (!r.ok) throw new Error('Could not load scan options');
        return r.json();
      }),
      fetch('/api/inventory/status').then((r) => r.json()),
    ])
      .then(([d, i]) => {
        if (alive) {
          setData(d);
          setInventory(i[service]);
        }
      })
      .catch((e) => {
        if (alive) setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [service]);
  async function save() {
    setBusy(true);
    try {
      const r = await fetch('/api/settings/availability', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data.settings),
      });
      if (!r.ok) throw new Error('Could not save settings');
      setData(await r.json());
      setNotice('Settings saved.');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel">
      <h2>{service === 'plex' ? 'Plex inventory' : 'Lidarr inventory'}</h2>
      <p>
        {service === 'plex'
          ? 'Keep a persistent inventory of the configured Plex music library. Scanning updates availability only; playlist matching runs during an explicit sync or health check.'
          : 'Keep a persistent inventory of all Lidarr artists and albums, including additions made outside Harmonia. Scanning does not request downloads.'}
      </p>
      {error && <ErrorNotice error={error} />}
      {data && (
        <>
          <div className="availability-options">
            {service === 'lidarr' && (
              <label>
                <input
                  type="checkbox"
                  checked={data.settings.refresh_lidarr}
                  disabled={busy}
                  onChange={(e) =>
                    setData({ ...data, settings: { ...data.settings, refresh_lidarr: e.target.checked } })
                  }
                />
                Enable Lidarr library inventory scans
              </label>
            )}
            {service === 'plex' && (
              <p>
                Browsing and matching use the latest completed scan. Saved inventory does not expire; run or schedule a
                scan to update it.
              </p>
            )}
          </div>
          <button disabled={busy} onClick={save}>
            Save Scan Options
          </button>
          {notice && <p role="status">{notice}</p>}
        </>
      )}
      <p>
        {inventory?.checked_at
          ? `${inventory.count} items · Scanned ${new Date(inventory.checked_at * 1000).toLocaleString()}`
          : data
            ? 'No completed inventory scan yet.'
            : 'Loading inventory status…'}
      </p>
      <a href="#settings/tasks">Manage schedules, run scans, and view results in Tasks →</a>
    </section>
  );
}

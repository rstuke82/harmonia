import { useEffect, useState } from 'react';
import { request } from './api';
type Status = { status: string; monitored: boolean; requested?: boolean; pending?: boolean };
export default function AlbumAvailability({
  id,
  busy,
  onRequest,
  onSearch,
  onClose,
}: {
  id: string;
  busy: boolean;
  onRequest: (monitor: boolean) => void;
  onSearch?: (monitor: boolean) => void;
  onClose?: () => void;
}) {
  const [retry, setRetry] = useState(0),
    [result, setResult] = useState<Status | null>(null),
    [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setResult(null);
    setError('');
    request<Status>('/api/requests-user/album-status/' + encodeURIComponent(id) + (retry ? '?refresh=true' : ''))
      .then((r) => {
        if (active) setResult(r);
      })
      .catch((e) => {
        if (active) setError(e?.message?.includes('blocklist') ? 'Artist or album blocked' : 'Album status unknown');
      });
    return () => {
      active = false;
    };
  }, [id, retry]);
  if (error)
    return (
      <span role="alert">
        {error}{' '}
        <button disabled={busy} onClick={() => setRetry((r) => r + 1)}>
          Retry status check
        </button>
      </span>
    );
  if (!result) return <span role="status">Checking Lidarr…</span>;
  const existing = result.status !== 'Not in Lidarr',
    monitor = existing && !result.monitored;
  return (
    <div className="actions">
      <span role="status">{result.status}</span>
      {result.status === 'Downloaded' ? (
        <>
          <a href={'#library/album/' + encodeURIComponent(id)} onClick={onClose}>
            View album
          </a>
          <small>If Plex is missing this track, check the match.</small>
        </>
      ) : result.requested || result.pending ? (
        <span role="status">{result.requested ? 'Already requested' : 'Awaiting approval'}</span>
      ) : (
        <button
          className="primary"
          disabled={busy}
          onClick={() => (existing && onSearch ? onSearch(monitor) : onRequest(monitor))}
        >
          {busy
            ? 'Working…'
            : !existing
              ? 'Request Album'
              : !onSearch
                ? 'Submit request'
                : monitor
                  ? 'Monitor and search'
                  : result.status === 'Partially downloaded'
                    ? 'Search for missing tracks'
                    : 'Search album'}
        </button>
      )}
      <button disabled={busy} onClick={() => setRetry((r) => r + 1)}>
        Refresh status
      </button>
    </div>
  );
}

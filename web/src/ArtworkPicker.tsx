import { useEffect, useState } from 'react';
import { request } from './api';
import ErrorNotice from './ErrorNotice';
import Modal from './Modal';

export type ArtworkTarget = {
  target: 'album' | 'artist';
  id: string;
  kind: 'cover' | 'portrait' | 'hero';
  name: string;
  plexLinked?: boolean;
};
export default function ArtworkPicker({
  value,
  onClose,
  onSaved,
}: {
  value: ArtworkTarget;
  onClose: () => void;
  onSaved: (result: any) => void;
}) {
  const [data, setData] = useState<any>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [preview, setPreview] = useState<any>(null),
    [sizes, setSizes] = useState<Record<string, string>>({}),
    [failed, setFailed] = useState<Record<string, boolean>>({});
  const endpoint = `/api/library/artwork/${value.target}/${encodeURIComponent(value.id)}/${value.kind}`;
  useEffect(() => {
    let alive = true;
    setData(null);
    setError('');
    async function load() {
      try {
        let result = await request<any>(endpoint);
        if (alive) setData(result);
        if (value.target === 'album' && result.apple_refresh_required) {
          await request('/api/library/albums/' + encodeURIComponent(value.id) + '/artwork/apple/refresh', {
            method: 'POST',
          });
          result = await request<any>(endpoint);
          if (alive) setData(result);
        }
      } catch (e: any) {
        if (alive) setError(e.message);
      }
    }
    void load();
    return () => {
      alive = false;
    };
  }, [endpoint, value.target, value.id]);
  async function choose(row: any) {
    if (busy) return;
    setBusy(true);
    try {
      const result = await request(endpoint, {
        method: 'PUT',
        body: JSON.stringify({ provider: row.provider, url: row.url }),
      });
      setData(result);
      onSaved(result);
      setPreview(null);
      onClose();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function reset() {
    if (busy) return;
    setBusy(true);
    try {
      const result = await request(endpoint, { method: 'DELETE' });
      setData(result);
      onSaved(result);
      setPreview(null);
      onClose();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const title =
    value.kind === 'cover'
      ? 'Choose Album Cover'
      : value.kind === 'portrait'
        ? 'Choose Artist Portrait'
        : 'Choose Artist Background';
  const candidates = Array.isArray(data?.candidates) ? data.candidates : [];
  function rememberSize(url: string, image: HTMLImageElement) {
    const dimensions = `${image.naturalWidth} × ${image.naturalHeight}`;
    setSizes((current) => ({ ...current, [url]: dimensions }));
  }
  return (
    <Modal onClose={() => !busy && onClose()} busy={busy}>
      <section className="modal artwork-modal" role="dialog" aria-modal="true" aria-labelledby="artwork-title">
        <div className="modal-header">
          <div>
            <h2 id="artwork-title">{title}</h2>
            <p>{value.name}</p>
          </div>
          <button disabled={busy} onClick={onClose}>
            Close
          </button>
        </div>
        <div className="modal-body">
          {error && <ErrorNotice error={error} />}
          <p>
            Plex artwork is used automatically. Choosing an image updates Plex and Harmonia. If this item is not in Plex
            yet, your choice will sync once it is linked.
          </p>
          {!data && !error && (
            <p role="status">Loading artwork directly from Fanart.tv and your other enabled sources…</p>
          )}
          {data?.apple_message && (
            <p className="muted" role="status">
              {data.apple_message}
            </p>
          )}
          {data?.fanart_message && (
            <p className="muted" role="status">
              {data.fanart_message}
            </p>
          )}
          {preview && !failed[preview.url] && (
            <div className="artwork-preview">
              <img src={preview.url} alt="" onError={() => setFailed((v) => ({ ...v, [preview.url]: true }))} />
              <div>
                <strong>{preview.label}</strong>
                <span>{sizes[preview.url] || 'Loading dimensions…'}</span>
                <button disabled={busy || preview.selected || preview.stale} onClick={() => choose(preview)}>
                  {preview.selected ? 'Selected' : 'Use This Image'}
                </button>
              </div>
            </div>
          )}
          <div className={`artwork-candidate-grid ${value.kind === 'hero' ? 'wide' : ''}`}>
            {candidates.map((row: any) => (
              <article className={row.selected ? 'selected' : ''} key={row.provider + row.url}>
                {failed[row.url] ? (
                  <div
                    className="artwork-candidate-image artwork-unavailable"
                    aria-label={`${row.label} unavailable`}
                  />
                ) : (
                  <button
                    className="artwork-candidate-image"
                    onClick={() => setPreview(row)}
                    aria-label={`Preview ${row.label}`}
                  >
                    <img
                      src={row.url}
                      alt=""
                      loading="lazy"
                      onLoad={(e) => rememberSize(row.url, e.currentTarget)}
                      onError={() => setFailed((v) => ({ ...v, [row.url]: true }))}
                    />
                    {row.selected && <span>Selected</span>}
                  </button>
                )}
                <strong>{row.label}</strong>
                <small>
                  {failed[row.url] ? 'Image could not be loaded' : sizes[row.url] || 'Dimensions loading'}
                  {row.stale ? ' · Saved source unavailable' : ''}
                </small>
                <button disabled={busy || row.selected || row.stale || failed[row.url]} onClick={() => choose(row)}>
                  {row.selected ? 'Current' : 'Choose'}
                </button>
              </article>
            ))}
          </div>
          {data && !candidates.length && (
            <p>
              No artwork candidates are currently available. Configure Fanart.tv or refresh Plex and artist metadata,
              then try again.
            </p>
          )}
        </div>
        <div className="modal-footer">
          <button disabled={busy || !data?.selected?.url} onClick={reset}>
            Reset to Automatic
          </button>
          <button disabled={busy} onClick={onClose}>
            Done
          </button>
        </div>
      </section>
    </Modal>
  );
}

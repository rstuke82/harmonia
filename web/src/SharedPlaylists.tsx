import { useEffect, useRef, useState } from 'react';
import { request } from './api';
import { useAccount } from './Auth';
import Modal from './Modal';
import { ActionMenu } from './Controls';
export default function SharedPlaylists({ mode = 'browse' }: { mode?: 'browse' | 'sources' }) {
  const user = useAccount(),
    [rows, setRows] = useState<any[]>([]),
    [url, setUrl] = useState(''),
    [name, setName] = useState(''),
    [message, setMessage] = useState(''),
    [loading, setLoading] = useState(false),
    [preview, setPreview] = useState<any>(null),
    [editing, setEditing] = useState<{ id: string; name: string } | null>(null),
    [renameError, setRenameError] = useState(''),
    [busy, setBusy] = useState(false);
  const generation = useRef(0),
    edited = useRef(false);
  const load = () =>
    request<any[]>('/api/shared-playlists')
      .then(setRows)
      .catch((e) => setMessage(e.message));
  useEffect(() => {
    void load();
  }, []);
  async function lookup() {
    if (!url) return;
    const g = ++generation.current;
    setLoading(true);
    try {
      const data = await request<any>('/api/shared-playlists/metadata', {
        method: 'POST',
        body: JSON.stringify({ url }),
      });
      if (g === generation.current && !edited.current) setName(data.name);
    } catch (e: any) {
      setMessage(e.message);
    } finally {
      if (g === generation.current) setLoading(false);
    }
  }
  async function add(r: any) {
    setBusy(true);
    try {
      const job = await request<any>(`/api/shared-playlists/${r.id}/subscribe`, { method: 'POST' });
      setRows((v) => v.map((x) => (x.id === r.id ? { ...x, subscribed: true } : x)));
      setPreview(null);
      window.dispatchEvent(
        new CustomEvent('bridge-notice', { detail: { message: 'Playlist queued.', job_id: job.id } }),
      );
    } catch (e: any) {
      setMessage(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function rename(id: string, name: string | null) {
    setBusy(true);
    setRenameError('');
    setMessage('');
    try {
      const result = await request<any>(`/api/shared-playlists/${encodeURIComponent(id)}/name`, {
        method: 'PUT',
        body: JSON.stringify({ name }),
      });
      setRows((list) => list.map((row) => (row.id === id ? { ...row, ...result } : row)));
      setEditing(null);
      setMessage(`Shared playlist updated to “${result.name}”. Existing Plex copies are unchanged.`);
    } catch (e: any) {
      if (editing) setRenameError(e.message);
      else setMessage(e.message);
    } finally {
      setBusy(false);
    }
  }
  const visible = rows.filter((r) => !r.subscribed);
  return (
    <>
      {mode === 'browse' && !!visible.length && (
        <details className="panel">
          <summary>Shared playlists</summary>
          <p>Preview a shared source or add your own Plex copy.</p>
          {visible.map((r) => (
            <div className="shared-source-row" key={r.id}>
              <button
                className="text-button"
                onClick={async () => {
                  setPreview({ ...r, loading: true });
                  try {
                    const p = await request<any>(`/api/shared-playlists/${r.id}/preview`);
                    setPreview({ ...r, ...p });
                  } catch (e: any) {
                    setPreview({ ...r, error: e.message });
                  }
                }}
              >
                {r.name}
              </button>
              <button disabled={busy || (user?.can_playlists === false && !user?.admin)} onClick={() => add(r)}>
                Add My Copy
              </button>
            </div>
          ))}
        </details>
      )}
      {mode === 'sources' && user?.admin && (
        <details className="panel">
          <summary>Manage shared sources</summary>
          {rows.map((r) => (
            <div className="shared-source-row" key={r.id}>
              <span>{r.name}</span>
              <ActionMenu label={`Actions for ${r.name}`}>
                <button
                  disabled={busy}
                  onClick={() => {
                    setRenameError('');
                    setEditing({ id: r.id, name: r.name });
                  }}
                >
                  Rename
                </button>
                {r.custom_name !== false && (
                  <button disabled={busy} onClick={() => rename(r.id, null)}>
                    Reset to original name
                  </button>
                )}
                <button
                  disabled={busy}
                  onClick={async () => {
                    try {
                      if (!window.confirm(`Unpublish “${r.name}”? Existing Plex copies will be kept.`)) return;
                      await request('/api/shared-playlists/' + r.id, { method: 'DELETE' });
                      await load();
                    } catch (e: any) {
                      setMessage(e.message);
                    }
                  }}
                >
                  Unpublish
                </button>
              </ActionMenu>
            </div>
          ))}
          <form
            className="shared-source-form"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await request('/api/shared-playlists', {
                  method: 'POST',
                  body: JSON.stringify({ url, name, custom_name: edited.current }),
                });
                setUrl('');
                setName('');
                edited.current = false;
                await load();
              } catch (e: any) {
                setMessage(e.message);
              }
            }}
          >
            <label>
              Playlist URL
              <input
                required
                type="url"
                value={url}
                onBlur={lookup}
                onChange={(e) => {
                  generation.current++;
                  setUrl(e.target.value);
                  edited.current = false;
                  setName('');
                }}
              />
            </label>
            <label>
              Name
              <input
                required
                value={name}
                placeholder="Source playlist name"
                onChange={(e) => {
                  edited.current = true;
                  setName(e.target.value);
                }}
              />
            </label>
            <button disabled={loading || !name.trim()}>Publish shared source</button>
          </form>
        </details>
      )}
      {mode === 'sources' && user?.admin && editing && (
        <Modal busy={busy} onClose={() => setEditing(null)}>
          <form
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-label="Rename shared playlist"
            onSubmit={(e) => {
              e.preventDefault();
              void rename(editing.id, editing.name.trim());
            }}
          >
            <div className="modal-header">
              <h2>Rename shared playlist</h2>
            </div>
            <div className="modal-body">
              <label>
                Playlist name
                <input
                  autoFocus
                  required
                  maxLength={200}
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                />
              </label>
              <p className="muted">
                Members will see this name when browsing or adding a copy. Existing Plex copies keep their names.
              </p>
              {renameError && <p role="alert">{renameError}</p>}
            </div>
            <div className="modal-footer">
              <button type="button" disabled={busy} onClick={() => setEditing(null)}>
                Cancel
              </button>
              <button className="primary" disabled={busy || !editing.name.trim()}>
                Save name
              </button>
            </div>
          </form>
        </Modal>
      )}
      {message && <p role="status">{message}</p>}
      {mode === 'browse' && preview && (
        <Modal onClose={() => setPreview(null)}>
          <section className="modal" role="dialog" aria-modal="true" aria-label="Shared playlist preview">
            <div className="modal-header">
              <h2>{preview.name}</h2>
              <button onClick={() => setPreview(null)}>Close</button>
            </div>
            <div className="modal-body">
              {preview.loading && <p>Loading source tracks…</p>}
              {preview.error && <p role="alert">{preview.error}</p>}
              {preview.tracks?.map((t: any, i: number) => (
                <div className="missing-row" key={i}>
                  <span>
                    {i + 1}. {t.title}
                    <small>
                      {t.artist} · {t.album || 'Unknown album'}
                    </small>
                  </span>
                  <span>{t.availability}</span>
                </div>
              ))}
            </div>
            <div className="modal-footer">
              <button
                disabled={busy || preview.loading || (user?.can_playlists === false && !user?.admin)}
                onClick={() => add(preview)}
              >
                Add My Copy
              </button>
            </div>
          </section>
        </Modal>
      )}
    </>
  );
}

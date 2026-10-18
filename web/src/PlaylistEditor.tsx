import { useEffect, useState } from 'react';
import { request } from './api';
import ErrorNotice from './ErrorNotice';
import Modal from './Modal';

export default function PlaylistEditor({ playlistKey }: { playlistKey: string }) {
  const [open, setOpen] = useState(false),
    [data, setData] = useState<any>(null),
    [rows, setRows] = useState<any[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [query, setQuery] = useState(''),
    [results, setResults] = useState<any[]>([]),
    [paste, setPaste] = useState('');
  async function load() {
    setBusy(true);
    setData(null);
    setRows([]);
    setError('');
    try {
      const d = await request<any>('/api/playlists/' + encodeURIComponent(playlistKey) + '/editor');
      setData(d);
      setRows(d.rows);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (open) void load();
  }, [open]);
  function bridge(row: any) {
    return { ...row, editor_id: 'bridge:' + crypto.randomUUID(), origin: 'bridge', source_id: '' };
  }
  function move(index: number, by: number) {
    setRows((value) => {
      const next = [...value];
      [next[index], next[index + by]] = [next[index + by], next[index]];
      return next;
    });
  }
  async function search() {
    setBusy(true);
    try {
      setResults(
        await request<any[]>(
          '/api/playlists/' + encodeURIComponent(playlistKey) + '/editor/search?q=' + encodeURIComponent(query),
        ),
      );
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function appendPaste() {
    setBusy(true);
    try {
      const parsed = await request<any>('/api/playlists/text/parse', {
        method: 'POST',
        body: JSON.stringify({ text: paste, format: 'artist-title' }),
      });
      setRows((v) => [...v, ...parsed.rows.filter((r: any) => r.title && r.artist).map(bridge)]);
      setPaste('');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (busy || !data) return;
    setBusy(true);
    setError('');
    try {
      const job = await request<any>('/api/playlists/' + encodeURIComponent(playlistKey) + '/editor', {
        method: 'PUT',
        body: JSON.stringify({ revision: data.revision, rows }),
      });
      setOpen(false);
      window.dispatchEvent(
        new CustomEvent('bridge-notice', { detail: { message: 'Playlist edits saved. Sync queued.', job_id: job.id } }),
      );
      window.dispatchEvent(new Event('jobs-refresh'));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button onClick={() => setOpen(true)}>Edit Playlist</button>
      {open && (
        <Modal onClose={() => setOpen(false)} busy={busy}>
          <section className="modal playlist-editor" role="dialog" aria-modal="true" aria-label="Edit playlist">
            <div className="modal-header">
              <div>
                <h2>Edit {data?.name || 'Playlist'}</h2>
                <p>Source changes and Harmonia edits are merged on every sync.</p>
              </div>
              <button disabled={busy} onClick={() => setOpen(false)}>
                Close
              </button>
            </div>
            <div className="modal-body">
              {error && <ErrorNotice error={error} />}
              {!data && !error && <p role="status">Loading playlist…</p>}
              {!data && error && (
                <button disabled={busy} onClick={load}>
                  Retry loading playlist
                </button>
              )}
              <fieldset disabled={busy || !data} className="editor-fields">
                <div className="playlist-editor-add">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void search();
                    }}
                  >
                    <input
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Search your Lidarr library"
                      aria-label="Search Lidarr library"
                    />
                    <button disabled={busy}>Search</button>
                  </form>
                  {results.map((r: any, i) => (
                    <button
                      className="candidate"
                      key={`${r.recording_id}-${i}`}
                      onClick={() => setRows((v) => [...v, bridge(r)])}
                    >
                      <strong>{r.title}</strong> — {r.artist} · {r.album || 'Album unknown'} <span>Add</span>
                    </button>
                  ))}
                  <label>
                    Paste tracks to append
                    <textarea
                      rows={4}
                      value={paste}
                      onChange={(e) => setPaste(e.target.value)}
                      placeholder="Artist — Track — Album (optional)"
                    />
                  </label>
                  <button disabled={busy || !paste.trim()} onClick={appendPaste}>
                    Parse & Append
                  </button>
                  <button onClick={() => setRows((v) => [...v, bridge({ title: '', artist: '', album: '' })])}>
                    Add Manually
                  </button>
                </div>
                <ol className="playlist-editor-rows">
                  {rows.map((r: any, i) => (
                    <li key={r.editor_id}>
                      <span>{i + 1}</span>
                      <div>
                        <input
                          value={r.title}
                          aria-label={`Title ${i + 1}`}
                          placeholder="Track"
                          onChange={(e) =>
                            setRows((v) => v.map((x, n) => (n === i ? { ...x, title: e.target.value } : x)))
                          }
                        />
                        <input
                          value={r.artist}
                          aria-label={`Artist ${i + 1}`}
                          placeholder="Artist"
                          onChange={(e) =>
                            setRows((v) => v.map((x, n) => (n === i ? { ...x, artist: e.target.value } : x)))
                          }
                        />
                        <input
                          value={r.album || ''}
                          aria-label={`Album ${i + 1}`}
                          placeholder="Album"
                          onChange={(e) =>
                            setRows((v) => v.map((x, n) => (n === i ? { ...x, album: e.target.value } : x)))
                          }
                        />
                        <small>{r.origin === 'bridge' ? 'Added in Harmonia' : 'From source'}</small>
                      </div>
                      <div>
                        <button disabled={i === 0} aria-label="Move up" onClick={() => move(i, -1)}>
                          ↑
                        </button>
                        <button disabled={i === rows.length - 1} aria-label="Move down" onClick={() => move(i, 1)}>
                          ↓
                        </button>
                        <button aria-label="Remove" onClick={() => setRows((v) => v.filter((_, n) => n !== i))}>
                          ×
                        </button>
                      </div>
                    </li>
                  ))}
                </ol>
              </fieldset>
            </div>
            <div className="modal-footer">
              <span>{rows.length} tracks · duplicates retained</span>
              <button
                className="primary"
                disabled={busy || !data || !rows.length || rows.some((r) => !r.title.trim() || !r.artist.trim())}
                onClick={save}
              >
                Save & Sync
              </button>
            </div>
          </section>
        </Modal>
      )}
    </>
  );
}

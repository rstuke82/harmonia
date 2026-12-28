import { useState } from 'react';
import { request } from './api';
import { appleText } from './appleText';
import Modal from './Modal';
import ErrorNotice from './ErrorNotice';
export default function TextPlaylist({ sourceId }: { sourceId?: string }) {
  const [open, setOpen] = useState(false),
    [name, setName] = useState(''),
    [text, setText] = useState(''),
    [format, setFormat] = useState('artist-title'),
    [rows, setRows] = useState<any[]>([]),
    [page, setPage] = useState(0),
    [revision, setRevision] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const attach = sourceId?.startsWith('applemusic:');
  const offset = page * 100;
  function replaceRows(next: any[]) {
    const invalid = next.findIndex(
      (row) =>
        !row.artist.trim() || !row.title.trim() || [row.artist, row.title, row.album].some((v) => v?.length > 500),
    );
    setPage(Math.max(0, Math.floor(invalid / 100)));
    setRows(next);
  }
  async function loadExport(file: File) {
    setBusy(true);
    setError('');
    try {
      if (file.size > 16 * 1024 * 1024) throw new Error('Choose a text file up to 16 MB.');
      const next = appleText(new Uint8Array(await file.arrayBuffer()));
      replaceRows(next);
      if (!name.trim()) setName(file.name.replace(/\.txt$/i, '').slice(0, 200));
      setText('');
    } catch (e: any) {
      setError(
        e instanceof TypeError
          ? 'Could not decode this export. Choose UTF-8 or Unicode text from Apple Music.'
          : e.message,
      );
    } finally {
      setBusy(false);
    }
  }
  async function start() {
    setError('');
    setOpen(true);
    if (sourceId) {
      setBusy(true);
      try {
        const d = await request<any>('/api/playlists/text/' + sourceId);
        setName(d.name);
        replaceRows(d.tracks);
        setRevision(d.revision);
      } catch (e: any) {
        setError(e.message);
      } finally {
        setBusy(false);
      }
    }
  }
  async function parse() {
    setBusy(true);
    setError('');
    try {
      const d = await request<any>('/api/playlists/text/parse', {
        method: 'POST',
        body: JSON.stringify({ text, format }),
      });
      replaceRows(d.rows);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const problem = rows.findIndex(
    (r) => !r.artist.trim() || !r.title.trim() || [r.artist, r.title, r.album].some((v) => v?.length > 500),
  );
  async function save() {
    setBusy(true);
    setError('');
    try {
      const j = await request<any>('/api/playlists/text', {
        method: 'POST',
        body: JSON.stringify({
          name,
          tracks: rows.map(({ title, artist, album, duration }) => ({ title, artist, duration, album: album || '' })),
          source_id: sourceId || null,
          revision,
        }),
      });
      setOpen(false);
      if (!sourceId) {
        setName('');
        setText('');
        setRows([]);
      }
      window.dispatchEvent(
        new CustomEvent('bridge-notice', {
          detail: {
            message: 'Text playlist saved to the queue. Matching and sync will run in Activity.',
            job_id: j.id,
          },
        }),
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
      <button onClick={start}>
        {attach ? 'Use Apple Music Export' : sourceId ? 'Edit Track List' : 'Create from Text'}
      </button>
      {open && (
        <Modal onClose={() => setOpen(false)} busy={busy}>
          <section
            className="modal match-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Create playlist from text"
          >
            <div className="modal-header">
              <h2>{attach ? 'Use export on this playlist' : sourceId ? 'Edit custom playlist' : 'Create from Text'}</h2>
              <button disabled={busy} onClick={() => setOpen(false)}>
                Close
              </button>
            </div>
            <div className="modal-body">
              <fieldset disabled={busy} className="editor-fields">
                <label>
                  Playlist name
                  <input readOnly={attach} value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
                </label>
                <label>
                  Import Apple Music text export
                  <input
                    type="file"
                    accept=".txt,.tsv"
                    onChange={(e) => {
                      const file = e.currentTarget.files?.[0];
                      e.currentTarget.value = '';
                      if (file) void loadExport(file);
                    }}
                  />
                </label>
                <small>
                  In Music, choose File → Library → Export Playlist and select Text. Choosing a file replaces the
                  preview. This is a snapshot. Import again to update it.
                </small>
                {attach ? (
                  <p>
                    Save & Sync checks the public tracks against this export and keeps your Plex playlist ID. Re-export
                    after changes. A mismatch pauses sync.
                  </p>
                ) : (
                  <>
                    {' '}
                    <p>
                      Or paste a list from an AI, a document, or your own notes. Review the rows before saving.
                      Duplicates and order are kept.
                    </p>
                    <label>
                      Line format
                      <select value={format} onChange={(e) => setFormat(e.target.value)}>
                        <option value="artist-title">Artist — Song — Album (optional)</option>
                        <option value="title-artist">Song — Artist — Album (optional)</option>
                      </select>
                    </label>
                    <textarea
                      aria-label="Tracks to parse"
                      disabled={busy}
                      rows={7}
                      style={{ width: '100%' }}
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      placeholder={'1. CAKE — The Distance — Fashion Nugget\n2. Weezer — Buddy Holly'}
                    />
                    <button disabled={busy || !text.trim()} onClick={parse}>
                      Parse / Replace Rows
                    </button>
                  </>
                )}
                {error && <ErrorNotice error={error} />}
                <div role="status">
                  {rows.length.toLocaleString()} tracks
                  {rows.length > 100 && (
                    <>
                      {' '}
                      · {offset + 1}–{Math.min(rows.length, offset + 100)}{' '}
                      <button disabled={!page} onClick={() => setPage(page - 1)}>
                        Previous
                      </button>{' '}
                      <button disabled={offset + 100 >= rows.length} onClick={() => setPage(page + 1)}>
                        Next
                      </button>
                    </>
                  )}
                </div>
                {rows.slice(offset, offset + 100).map((r, index) => {
                  const i = offset + index;
                  return (
                    <div className="text-track-row" key={i}>
                      <span>{i + 1}</span>
                      {['artist', 'title', 'album'].map((k) => (
                        <input
                          key={k}
                          aria-label={`${k} for row ${i + 1}`}
                          placeholder={k}
                          value={r[k] || ''}
                          onChange={(e) =>
                            setRows((v) => v.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))
                          }
                        />
                      ))}
                      <button
                        onClick={() => {
                          if (offset && offset === rows.length - 1) setPage(page - 1);
                          setRows((v) => v.filter((_, j) => j !== i));
                        }}
                      >
                        Remove
                      </button>
                      {(!r.artist.trim() || !r.title.trim()) && (
                        <small role="status">Needs review: enter an artist and song title.</small>
                      )}
                    </div>
                  );
                })}
                <button
                  disabled={rows.length >= 10000}
                  onClick={() => {
                    setPage(Math.floor(rows.length / 100));
                    setRows((v) => [...v, { artist: '', title: '', album: '' }]);
                  }}
                >
                  Add Row
                </button>
                <p>
                  Saving updates this source and queues a sync. Missing songs remain available for review and album
                  requests.
                </p>
              </fieldset>
            </div>
            <div className="modal-footer">
              {problem >= 0 && (
                <button onClick={() => setPage(Math.floor(problem / 100))}>
                  Review row {problem + 1} · Artist and title required, 500 characters per field
                </button>
              )}
              <button
                disabled={busy || !name.trim() || !rows.length || problem >= 0 || rows.length > 10000}
                onClick={save}
              >
                {busy ? 'Working…' : 'Save & Sync'}
              </button>
            </div>
          </section>
        </Modal>
      )}
    </>
  );
}

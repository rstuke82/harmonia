import { useEffect, useRef, useState } from 'react';
import { request } from './api';
import ErrorNotice from './ErrorNotice';
export function DiscoverPreferences() {
  const [value, setValue] = useState<any>(null),
    [message, setMessage] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  async function load() {
    setError('');
    try {
      setValue(await request('/api/discover/preferences'));
    } catch (e: any) {
      setError(e.message);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  async function save(e: any) {
    e.preventDefault();
    if (busy || !value) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await request('/api/discover/preferences', { method: 'PUT', body: JSON.stringify(value) });
      setMessage('Discover preferences saved.');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel">
      <h2>Discover preferences</h2>
      <p>
        Your linked username identifies saved listening history. New history can only be refreshed if Last.fm API access
        is enabled by an administrator.
      </p>
      {error && <ErrorNotice error={error} />} {!value && !error && <p role="status">Loading preferences…</p>}
      {!value && error && <button onClick={load}>Retry</button>}
      {value && (
        <form onSubmit={save}>
          <fieldset disabled={busy} className="editor-fields">
            <label>
              ListenBrainz discovery range
              <select
                value={value.discovery_mode || 'medium'}
                onChange={(e) => setValue({ ...value, discovery_mode: e.target.value })}
              >
                <option value="easy">Familiar</option>
                <option value="medium">Balanced</option>
                <option value="hard">Adventurous</option>
              </select>
              <small>Applies on the next Discover refresh if ListenBrainz is configured.</small>
            </label>
            <label>
              Last.fm username
              <input
                value={value.lastfm_username}
                onChange={(e) => setValue({ ...value, lastfm_username: e.target.value })}
              />
            </label>
            <label className="permission-switch">
              <input
                type="checkbox"
                checked={!!value.hide_available}
                onChange={(e) => setValue({ ...value, hide_available: e.target.checked })}
              />
              <span>
                <strong>Hide available albums in Discover</strong>
                <small>Applies to Last.fm. New Discover suggestions always exclude owned albums.</small>
              </span>
            </label>
            <button>{busy ? 'Saving…' : 'Save Changes'}</button>
          </fieldset>
        </form>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
export function BlockedArtists() {
  const [rows, setRows] = useState<any[]>([]),
    [albums, setAlbums] = useState<any[]>([]),
    [ignored, setIgnored] = useState<any[]>([]),
    [busy, setBusy] = useState(''),
    [name, setName] = useState(''),
    [error, setError] = useState(''),
    [loaded, setLoaded] = useState(false);
  const submitting = useRef(false);
  async function load() {
    try {
      const [a, b, c] = await Promise.all([
        request<any[]>('/api/discover/blocked-artists'),
        request<any[]>('/api/discover/blocked-albums'),
        request<any[]>('/api/discover/history-ignored'),
      ]);
      setRows(a);
      setAlbums(b);
      setIgnored(c);
      setLoaded(true);
      setError('');
    } catch (e: any) {
      setError(e.message);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  async function act(id: string, path: string, body?: any) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(id);
    setError('');
    try {
      await request(path, { method: body ? 'POST' : 'DELETE', ...(body ? { body: JSON.stringify(body) } : {}) });
      if (body) setName('');
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      submitting.current = false;
      setBusy('');
    }
  }
  return (
    <section className="panel">
      <h2>Blocked artists and albums</h2>
      <p>These artists and albums are hidden from Discover and Library browsing.</p>
      {error && <ErrorNotice error={error} />} {!loaded && !error && <p role="status">Loading blocklist…</p>}
      {error && (
        <button disabled={!!busy} onClick={load}>
          Retry loading blocklist
        </button>
      )}
      {loaded && (
        <>
          <form
            className="add"
            onSubmit={(e) => {
              e.preventDefault();
              void act('add', '/api/discover/blocked-artists', { name });
            }}
          >
            <input
              aria-label="Artist name"
              placeholder="Artist name"
              required
              disabled={!!busy}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <button disabled={!!busy || !name.trim()}>{busy === 'add' ? 'Blocking…' : 'Block Artist'}</button>
          </form>
          <h3>Artists</h3>
          {rows.map((r) => (
            <div className="panel-head" key={r.id}>
              <span>{r.name}</span>
              <button disabled={!!busy} onClick={() => act('artist:' + r.id, '/api/discover/blocked-artists/' + r.id)}>
                Unblock
              </button>
            </div>
          ))}
          {!rows.length && <p className="muted">No blocked artists.</p>}
          <h3>Albums</h3>
          {albums.map((r) => (
            <div className="panel-head" key={r.id}>
              <span>
                {r.album} — {r.artist}
              </span>
              <button disabled={!!busy} onClick={() => act('album:' + r.id, '/api/discover/blocked-albums/' + r.id)}>
                Unblock
              </button>
            </div>
          ))}
          {!albums.length && <p className="muted">No blocked albums. Add one from its album page.</p>}
          <h3>Ignored albums</h3>
          <p className="muted">Hidden from missing listening history.</p>
          {ignored.map((r) => (
            <div className="shared-source-row" key={r.id}>
              <span>
                <strong>{r.album}</strong>
                <small>{r.artist}</small>
              </span>
              <button
                disabled={!!busy}
                onClick={() => act('ignored:' + r.id, '/api/discover/history-ignored/' + encodeURIComponent(r.id))}
              >
                {busy === 'ignored:' + r.id ? 'Restoring…' : 'Restore'}
              </button>
            </div>
          ))}
          {!ignored.length && <p className="muted">No ignored albums.</p>}
        </>
      )}
    </section>
  );
}

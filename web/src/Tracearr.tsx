import { useEffect, useState } from 'react';
import { request } from './api';
import ErrorNotice from './ErrorNotice';

const path = '/api/settings/tracearr';
export default function Tracearr() {
  const [value, set] = useState<any>(null),
    [profiles, setProfiles] = useState<Record<string, string>>({}),
    [busy, setBusy] = useState(false),
    [notice, say] = useState(''),
    [error, fail] = useState('');
  const load = async () => set(await request(path));
  useEffect(() => {
    void load().catch((e) => fail(e.message));
  }, []);
  function change(key: string, v: any) {
    say('');
    fail('');
    if (key === 'url') {
      setProfiles({});
      set({ ...value, url: v, mapping: {}, api_key: '', api_key_saved: false });
      return;
    }
    set({ ...value, [key]: v });
  }
  async function run(test: boolean) {
    setBusy(true);
    fail('');
    say('');
    try {
      const result = await request<any>(path + (test ? '/test' : ''), {
        method: test ? 'POST' : 'PUT',
        body: JSON.stringify(value),
      });
      if (test) {
        setProfiles(result.profiles);
        say(
          Object.keys(result.profiles).length
            ? 'Connected. Match the listeners below, then save changes.'
            : 'Connected. No music sessions found in the last 90 days.',
        );
      } else {
        await load();
        say('Saved. Run Refresh Discover in Jobs & Cache to update recommendations.');
      }
    } catch (e: any) {
      fail(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel">
      <h2>Tracearr &amp; Discover</h2>
      <p className="muted">
        Use music plays from the last 90 days. Harmonia checks up to 2,500 sessions per service and uses Plex when
        Tracearr has no history for a listener.
      </p>
      {error && <ErrorNotice error={error} />}
      {!value && !error && <p role="status">Loading services…</p>}
      {value && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(false);
          }}
        >
          <fieldset className="editor-fields" disabled={busy}>
            <label className="permission-switch">
              <input type="checkbox" checked={value.enabled} onChange={(e) => change('enabled', e.target.checked)} />
              Use Tracearr history
            </label>
            <div className="form-grid">
              <label>
                Tracearr server URL
                <input
                  type="url"
                  required={value.enabled}
                  value={value.url}
                  placeholder="https://tracearr.example.org"
                  onChange={(e) => change('url', e.target.value)}
                />
              </label>
              <label>
                Tracearr API key
                <input
                  type="password"
                  autoComplete="new-password"
                  disabled={value.clear_key}
                  value={value.api_key || ''}
                  placeholder={value.api_key_saved ? 'Leave blank to keep saved key' : 'Enter API key'}
                  onChange={(e) => change('api_key', e.target.value)}
                />
              </label>
            </div>
            {value.url.startsWith('http:') && (
              <small>HTTP sends the key unencrypted. Use only on a trusted network.</small>
            )}
            <div className="actions">
              <button type="button" disabled={!value.url || value.clear_key} onClick={() => run(true)}>
                Test connection &amp; find listeners
              </button>
              {value.api_key_saved && (
                <label>
                  <input
                    type="checkbox"
                    checked={value.clear_key}
                    onChange={(e) => change('clear_key', e.target.checked)}
                  />{' '}
                  Remove saved key
                </label>
              )}
            </div>
            {notice && <p role="status">{notice}</p>}
            <h3>Listener mapping</h3>
            <p className="muted">
              Match each Harmonia user to one Tracearr listener. The Plex fallback uses the server’s local history
              account ID. The server owner defaults to 1. Leave other IDs blank to skip fallback.
            </p>
            {value.accounts.map((a: any) => (
              <div className="listener-map" key={a.id}>
                <strong>{a.name}</strong>
                <label>
                  Tracearr listener
                  <select
                    value={value.mapping[a.id] || ''}
                    onChange={(e) => change('mapping', { ...value.mapping, [a.id]: e.target.value })}
                  >
                    <option value="">No listener</option>
                    {value.mapping[a.id] && !profiles[value.mapping[a.id]] && (
                      <option value={value.mapping[a.id]}>Saved listener · {value.mapping[a.id].slice(-6)}</option>
                    )}
                    {Object.entries(profiles).map(([id, label]) => (
                      <option key={id} value={id}>
                        {label} · {id.slice(-6)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Plex account ID
                  <input
                    inputMode="numeric"
                    pattern="[0-9]+"
                    placeholder={a.owner ? '1' : 'Optional'}
                    value={value.plex_mapping[a.id] || ''}
                    onChange={(e) => change('plex_mapping', { ...value.plex_mapping, [a.id]: e.target.value })}
                  />
                </label>
              </div>
            ))}
            <h3>Discovery services</h3>
            <div className="form-grid">
              <label>
                Apple Music chart country
                <input
                  required
                  maxLength={2}
                  pattern="[A-Za-z]{2}"
                  value={value.country}
                  onChange={(e) => change('country', e.target.value.toUpperCase())}
                />
              </label>
              <label>
                ListenBrainz user token
                <input
                  type="password"
                  autoComplete="new-password"
                  disabled={value.clear_token}
                  value={value.listenbrainz_token || ''}
                  placeholder={value.listenbrainz_token_saved ? 'Leave blank to keep saved token' : 'Optional'}
                  onChange={(e) => change('listenbrainz_token', e.target.value)}
                />
              </label>
            </div>
            {value.listenbrainz_token_saved && (
              <label>
                <input
                  type="checkbox"
                  checked={value.clear_token}
                  onChange={(e) => change('clear_token', e.target.checked)}
                />{' '}
                Remove saved token
              </label>
            )}
            <p className="muted">
              Adding a token enables related artists through ListenBrainz Radio. Artist names are sent to external
              catalogs. Listening sessions and user IDs stay local.
            </p>
            <div className="actions">
              <button className="primary">{busy ? 'Working…' : 'Save changes'}</button>
              <a href="#settings/tasks">Jobs &amp; Cache →</a>
            </div>
          </fieldset>
        </form>
      )}
    </section>
  );
}

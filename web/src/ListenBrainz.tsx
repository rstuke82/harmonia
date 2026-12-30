import { useEffect, useState } from 'react';
import { request } from './api';
import ErrorNotice from './ErrorNotice';

const path = '/api/settings/listenbrainz';
export default function ListenBrainz() {
  const [value, set] = useState<any>(null),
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
    set({ ...value, [key]: v });
  }
  async function reimport() {
    setBusy(true);
    fail('');
    say('');
    try {
      await request(path + '/reimport', { method: 'POST' });
      say('Full history reimport queued. Check Sync ListenBrainz in Jobs for progress.');
    } catch (e: any) {
      fail(e.message);
    } finally {
      setBusy(false);
    }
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
        say(result.verified ? 'Connected to ' + result.verified + ' listeners.' : 'Enter a username to test.');
      } else {
        await load();
        say('Saved. Run Sync ListenBrainz in Jobs & Cache or wait for the next scheduled sync.');
      }
    } catch (e: any) {
      fail(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel">
      <h2>ListenBrainz &amp; Discover</h2>
      <p className="muted">
        Connect each account to a different ListenBrainz username. A username imports the latest 1,000 listens and new
        plays. Add that listener’s token for a full history export and related artists. Large exports may take several
        syncs. Clear a username to disconnect.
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
            {value.accounts.map((a: any) => {
              const listener = value.mapping[a.id] || {};
              function changeListener(patch: any) {
                change('mapping', { ...value.mapping, [a.id]: { ...listener, ...patch } });
              }
              return (
                <div className="listener-map" key={a.id}>
                  <strong>{a.name}</strong>
                  <label>
                    ListenBrainz username
                    <input
                      value={listener.username || ''}
                      onChange={(e) =>
                        changeListener({ username: e.target.value, token: '', saved: false, clear: false })
                      }
                    />
                  </label>
                  <label>
                    User token (optional)
                    <input
                      type="password"
                      autoComplete="new-password"
                      disabled={!listener.username || listener.clear}
                      value={listener.token || ''}
                      placeholder={listener.saved ? 'Leave blank to keep saved token' : 'Enter token'}
                      onChange={(e) => changeListener({ token: e.target.value })}
                    />
                  </label>
                  {listener.saved && (
                    <label>
                      <input
                        type="checkbox"
                        checked={!!listener.clear}
                        onChange={(e) => changeListener({ clear: e.target.checked })}
                      />{' '}
                      Remove saved token
                    </label>
                  )}
                </div>
              );
            })}
            <button type="button" onClick={() => run(true)}>
              Test connection
            </button>
            {notice && <p role="status">{notice}</p>}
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
            </div>
            <p className="muted">
              Sync ListenBrainz runs every 30 minutes by default. Refresh Discover updates recommendations separately.
              Artist names may be sent to music catalogs. Harmonia never submits plays.
            </p>
            <p className="muted">
              For older, backdated plays, save your own token first. Reimport replaces your listening totals from a
              fresh export once it is ready.
            </p>
            <div className="actions">
              <button className="primary">{busy ? 'Working…' : 'Save changes'}</button>
              <button type="button" onClick={reimport}>
                Reimport my full history
              </button>
              <a href="#settings/tasks">Jobs &amp; Cache →</a>
            </div>
          </fieldset>
        </form>
      )}
    </section>
  );
}

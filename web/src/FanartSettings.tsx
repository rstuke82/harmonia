import { useEffect, useState } from 'react';
import { request } from './api';
import ErrorNotice from './ErrorNotice';

export default function FanartSettings() {
  const [state, setState] = useState<any>(null),
    [apiKey, setApiKey] = useState(''),
    [clientKey, setClientKey] = useState(''),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [error, setError] = useState('');
  async function load() {
    try {
      setState(await request('/api/settings/fanart'));
      setError('');
    } catch (e: any) {
      setError(e.message);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  async function save(e: any) {
    e.preventDefault();
    setBusy(true);
    try {
      setState(
        await request('/api/settings/fanart', {
          method: 'PUT',
          body: JSON.stringify({ api_key: apiKey, client_key: clientKey }),
        }),
      );
      setApiKey('');
      setClientKey('');
      setMessage('Fanart.tv settings saved.');
      setError('');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function clear(which: 'api' | 'client') {
    setBusy(true);
    try {
      setState(
        await request('/api/settings/fanart', {
          method: 'PUT',
          body: JSON.stringify(which === 'api' ? { clear_api_key: true } : { clear_client_key: true }),
        }),
      );
      setMessage('Fanart.tv key removed.');
      setError('');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function test() {
    setBusy(true);
    try {
      const result: any = await request('/api/settings/fanart/test', { method: 'POST' });
      setMessage(result.message);
      setError('');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel">
      <h2>Fanart.tv</h2>
      <p>
        Directly loads artist portraits, backgrounds, and album covers using MusicBrainz IDs. Lidarr is not used as an
        artwork proxy.
      </p>
      {error && <ErrorNotice error={error} />}
      <form onSubmit={save}>
        <label>
          Project API key
          <input
            type="password"
            autoComplete="off"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={state?.api_key_configured ? 'Saved · leave blank to keep' : 'Enter Fanart.tv project key'}
          />
        </label>
        {state?.api_key_configured && (
          <button type="button" disabled={busy} onClick={() => clear('api')}>
            Remove Project Key
          </button>
        )}
        <label>
          Personal client key (optional)
          <input
            type="password"
            autoComplete="off"
            value={clientKey}
            onChange={(e) => setClientKey(e.target.value)}
            placeholder={state?.client_key_configured ? 'Saved · leave blank to keep' : 'Optional personal key'}
          />
        </label>
        {state?.client_key_configured && (
          <button type="button" disabled={busy} onClick={() => clear('client')}>
            Remove Personal Key
          </button>
        )}
        <div className="actions">
          <button disabled={busy}>{busy ? 'Saving…' : 'Save Fanart.tv'}</button>
          <button type="button" disabled={busy || !state?.configured} onClick={test}>
            Test Connection
          </button>
          <a href="https://fanart.tv/get-an-api-key/" target="_blank" rel="noreferrer">
            Get an API key ↗
          </a>
        </div>
      </form>
      {message && <p role="status">{message}</p>}
      <p className="muted">
        Either key can authenticate requests. A project key is recommended; a personal key can be added for fresher
        artwork access.
      </p>
    </section>
  );
}

import { useEffect, useRef, useState } from 'react';
import { request } from './api';
import Modal from './Modal';
import ErrorNotice from './ErrorNotice';
type Provider = 'apple' | 'spotify' | 'musicbrainz';
type Selection = Provider | 'plex';
const names: Record<Provider, string> = { musicbrainz: 'MusicBrainz', apple: 'Apple Music', spotify: 'Spotify' };
export default function AlbumLinks({
  album,
  initialProvider = 'musicbrainz',
  onClose,
  onSaved,
  onAssociation,
  lidarrEnabled,
}: {
  album: any;
  initialProvider?: Selection;
  onClose: () => void;
  onSaved: (links: any) => void;
  onAssociation: () => void;
  lidarrEnabled: boolean;
}) {
  const [data, setData] = useState<any>(null),
    [values, setValues] = useState<Record<string, string>>({}),
    [provider, setProvider] = useState<Selection>(initialProvider),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const editor = useRef<HTMLInputElement>(null);
  const base = '/api/library/albums/' + encodeURIComponent(album.album_id) + '/service-links';
  function update(result: any) {
    setData(result);
    setValues(Object.fromEntries(Object.entries(result).map(([key, row]: [string, any]) => [key, row.url || ''])));
  }
  useEffect(() => {
    let alive = true;
    request(base)
      .then((result) => {
        if (alive) update(result);
      })
      .catch((e) => {
        if (alive) setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [base]);
  function select(value: Selection) {
    setProvider(value);
    setError('');
    setNotice('');
    if (value !== 'plex') requestAnimationFrame(() => editor.current?.focus());
  }
  async function save(which: Provider, reset = false) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await request<any>(base + (reset ? '/' + which : ''), {
        method: reset ? 'DELETE' : 'PUT',
        ...(reset ? {} : { body: JSON.stringify({ provider: which, url: values[which] || '' }) }),
      });
      update(result);
      setNotice(
        reset
          ? `${names[which]} uses its automatic link.`
          : `${names[which]} link saved.${result[which]?.artwork_message ? ' ' + result[which].artwork_message : ''}`,
      );
      onSaved(result);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal onClose={onClose} busy={busy}>
      <section
        className="modal match-dialog artist-links-modal service-links-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="album-links-title"
      >
        <div className="modal-header">
          <div>
            <h2 id="album-links-title">Manage Album Links</h2>
            <p>
              {album.title} · {album.artist}
            </p>
          </div>
          <button disabled={busy} onClick={onClose}>
            Close
          </button>
        </div>
        <div className="modal-body">
          {error && <ErrorNotice error={error} />}
          <p className="muted">Review linked services or choose a service to change its link.</p>
          {notice && (
            <p className="success-notice" role="status">
              {notice}
            </p>
          )}
          {!data && !error && <p role="status">Loading links…</p>}
          <section className="link-provider">
            <div>
              <strong>Plex</strong>
              <p>
                {album.plex_url ? (
                  <a href={album.plex_url} target="_blank" rel="noreferrer">
                    Open linked album ↗
                  </a>
                ) : (
                  <span className="muted">Not linked</span>
                )}
              </p>
              <small>{album.plex_linked ? 'Associated with this album' : 'From the latest saved library scan'}</small>
            </div>
            {lidarrEnabled && (
              <button disabled={busy} onClick={() => select('plex')} aria-pressed={provider === 'plex'}>
                Search / Change
              </button>
            )}
          </section>
          {lidarrEnabled && (
            <section className="link-provider">
              <div>
                <strong>Lidarr</strong>
                <p>
                  {album.lidarr_url ? (
                    <a href={album.lidarr_url} target="_blank" rel="noreferrer">
                      Open linked album ↗
                    </a>
                  ) : (
                    <span className="muted">Not linked</span>
                  )}
                </p>
              </div>
              {album.plex_only && (
                <button
                  disabled={busy}
                  onClick={() => {
                    onClose();
                    onAssociation();
                  }}
                >
                  Search / Change
                </button>
              )}
            </section>
          )}
          {data &&
            (Object.keys(names) as Provider[]).map((which) => (
              <section key={which} className="link-provider">
                <div>
                  <strong>{names[which]}</strong>
                  <p>
                    {data[which]?.url ? (
                      <a href={data[which].url} target="_blank" rel="noreferrer">
                        Open linked album ↗
                      </a>
                    ) : (
                      <span className="muted">Not linked</span>
                    )}
                  </p>
                  <small>
                    {data[which]?.manual ? 'Saved link' : data[which]?.url ? 'Automatic link' : 'No album link saved'}
                  </small>
                </div>
                <div className="actions">
                  <button disabled={busy} aria-pressed={provider === which} onClick={() => select(which)}>
                    Change Link
                  </button>
                  {data[which]?.manual && (
                    <button disabled={busy} onClick={() => void save(which, true)}>
                      Use Automatic Link
                    </button>
                  )}
                </div>
              </section>
            ))}
          {provider === 'plex' ? (
            <section className="link-editor">
              <h3>Library association</h3>
              <p className="muted">Compare album artist, edition, and tracks in your saved inventory.</p>
              <button
                className="primary"
                disabled={busy || !lidarrEnabled}
                onClick={() => {
                  onClose();
                  onAssociation();
                }}
              >
                {album.plex_only ? 'Choose Lidarr Album' : 'Choose Plex Album'}
              </button>
            </section>
          ) : (
            data && (
              <form
                className="link-editor"
                onSubmit={(e) => {
                  e.preventDefault();
                  void save(provider);
                }}
              >
                <label htmlFor="album-service-url">{names[provider]} album URL</label>
                <div className="matching-search">
                  <input
                    id="album-service-url"
                    ref={editor}
                    type="url"
                    placeholder={
                      provider === 'apple'
                        ? 'https://music.apple.com/…/album/…'
                        : provider === 'spotify'
                          ? 'https://open.spotify.com/album/…'
                          : 'https://musicbrainz.org/release-group/…'
                    }
                    value={values[provider] || ''}
                    onChange={(e) => setValues({ ...values, [provider]: e.target.value })}
                    disabled={busy}
                  />
                  <button className="primary" disabled={busy}>
                    {busy ? 'Saving…' : 'Save Link'}
                  </button>
                </div>
                <small className="muted">
                  Leave blank to hide this service link. MusicBrainz links do not change the album’s identity.
                </small>
              </form>
            )
          )}
        </div>
        <div className="modal-footer">
          <span>Changes are saved per service.</span>
          <button disabled={busy} onClick={onClose}>
            Done
          </button>
        </div>
      </section>
    </Modal>
  );
}

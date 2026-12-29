import AlbumAvailability from './AlbumAvailability';
import ArtworkImage from './ArtworkImage';
import SearchPage from './SearchPage';
import { recordAction } from './ActionFeedback';
import Suggestions from './Suggestions';
import DiscoverShelves from './DiscoverShelves';
import ImportUsers from './ImportUsers';
import { useEffect, useRef, useState } from 'react';
import { request } from './api';
import { AddLidarrAlbum } from './Lidarr';
import ErrorNotice from './ErrorNotice';
import { useAccount } from './Auth';
import Modal from './Modal';
import { mbCall, mbLookup, MBSettings } from './MusicBrainz';
import { albumSearchResults } from './albumSearchResults';
export function UserAlbumRequest({ track, onClose }: { track: any; onClose: () => void }) {
  const [title, setTitle] = useState(track.title || ''),
    [artist, setArtist] = useState(track.artist || ''),
    [album, setAlbum] = useState(track.album || ''),
    [rows, setRows] = useState<any[]>([]),
    [selected, setSelected] = useState<any>(null),
    [busy, setBusy] = useState(false),
    [saving, setSaving] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [prefs, setPrefs] = useState<MBSettings | null>(null),
    [showOther, setShowOther] = useState(false),
    [nextOffset, setNextOffset] = useState<number | null>(null);
  const generation = useRef(0),
    controller = useRef<AbortController | null>(null),
    searching = useRef(false),
    submitting = useRef(false);
  function stop() {
    generation.current++;
    controller.current?.abort();
    searching.current = false;
    setBusy(false);
    setMessage('Search cancelled. You can search again.');
  }
  function close() {
    if (submitting.current) return;
    stop();
    onClose();
  }
  function edit(set: (value: string) => void, value: string) {
    if (submitting.current) return;
    stop();
    set(value);
    setRows([]);
    setSelected(null);
    setNextOffset(null);
    setError('');
  }
  async function search(offset = 0) {
    if (searching.current || submitting.current) return;
    searching.current = true;
    const g = ++generation.current,
      abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setError('');
    setShowOther(false);
    if (!offset) {
      setRows([]);
      setSelected(null);
      setNextOffset(null);
    }
    try {
      const preferences =
        prefs || (await mbCall<MBSettings>('/api/requests-user/search-settings', 'GET', undefined, abort.signal));
      if (g !== generation.current) return;
      setPrefs(preferences);
      const apply = (result: any) => {
        if (g === generation.current)
          setRows((old) =>
            offset
              ? Array.from(new Map([...old, ...result.rows].map((row) => [row.album_id, row])).values())
              : result.rows,
          );
      };
      const result = await mbLookup<any>(
        { artist, album, title, recording_offset: offset },
        preferences.retries ?? 2,
        (status) => {
          if (g === generation.current) setMessage(status);
        },
        () => g === generation.current,
        preferences,
        apply,
        abort.signal,
        '/api/requests-user/search-jobs',
      );
      if (g !== generation.current) return;
      apply(result);
      setNextOffset(result.next_recording_offset ?? null);
      setMessage(
        !result.rows.length
          ? 'Search completed. No matching albums were found. Try a shorter title.'
          : `${result.rows.length} album candidates. Choose the album and recording version you want.`,
      );
    } catch (e: any) {
      if (g === generation.current) setError(e.message);
    } finally {
      if (g === generation.current) {
        searching.current = false;
        setBusy(false);
      }
    }
  }
  useEffect(() => {
    void search();
    return () => {
      generation.current++;
      controller.current?.abort();
      searching.current = false;
    };
  }, []);
  async function add(candidate = selected) {
    if (!candidate || searching.current || submitting.current) return;
    submitting.current = true;
    setSelected(candidate);
    setSaving(true);
    setError('');
    try {
      const result = await request<any>('/api/requests-user/add', {
        method: 'POST',
        body: JSON.stringify({
          album_id: candidate.album_id,
          title: candidate.title || track.album || track.title || '',
          artist: candidate.artist || track.artist || '',
          history_source: track.history_source,
        }),
      });
      recordAction(track, {
        message: result.message || 'Request submitted.',
        request_id: result.request_id || candidate.album_id,
      });
      window.dispatchEvent(new CustomEvent('bridge-notice', { detail: { message: result.message } }));
      window.dispatchEvent(new Event('lidarr-requested'));
      onClose();
    } catch (e: any) {
      setError(e.message);
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }
  return (
    <Modal busy={saving} onClose={close}>
      <div className="modal lidarr-modal" role="dialog" aria-modal="true" aria-label="Request album">
        <div className="modal-header">
          <h2>Request Album</h2>
          <button disabled={saving} onClick={close}>
            Close
          </button>
        </div>
        <div className="modal-body">
          {error && <ErrorNotice error={error} />}
          <p role="status">{message}</p>
          <form
            className="musicbrainz-search-fields"
            onSubmit={(e) => {
              e.preventDefault();
              void search();
            }}
          >
            <label>
              Artist
              <input
                disabled={saving}
                maxLength={200}
                value={artist}
                onChange={(e) => edit(setArtist, e.target.value)}
              />
            </label>
            <label>
              Album
              <input disabled={saving} maxLength={200} value={album} onChange={(e) => edit(setAlbum, e.target.value)} />
            </label>
            <label>
              Song
              <input disabled={saving} maxLength={200} value={title} onChange={(e) => edit(setTitle, e.target.value)} />
            </label>
            <button disabled={busy || saving}>Search MusicBrainz</button>
          </form>
          {busy && <button onClick={stop}>Cancel search</button>}
          <div className="lidarr-candidates" aria-busy={busy}>
            {albumSearchResults(rows, showOther, prefs?.release_priority, prefs?.prefer_studio).map((r) => (
              <div className="album-result" key={r.album_id}>
                <button
                  disabled={busy || saving}
                  aria-pressed={selected?.album_id === r.album_id}
                  className={`candidate ${selected?.album_id === r.album_id ? 'chosen' : ''}`}
                  onClick={() => setSelected(r)}
                >
                  {r.artwork && (
                    <ArtworkImage
                      className="album-artwork"
                      src={r.artwork}
                      alt=""
                      loading="lazy"
                      referrerPolicy="no-referrer"
                    />
                  )}
                  <span>
                    <strong>{r.title}</strong>
                    <small>
                      {r.artist} · {r.year || 'Year unknown'} ·{' '}
                      {[r.type, ...(r.secondary_types || [])].filter(Boolean).join(', ')}
                    </small>
                    {r.query_score != null && (
                      <small title="Artist/album query similarity; recording edition not verified">
                        {r.query_score}% {r.query_exact ? '· Exact match' : 'query match'}
                      </small>
                    )}
                  </span>
                </button>
                {/^[0-9a-f-]{36}$/i.test(r.album_id) && (
                  <a
                    className="icon-button"
                    href={`https://musicbrainz.org/release-group/${r.album_id}`}
                    target="_blank"
                    rel="noreferrer"
                    title="Open in MusicBrainz"
                    aria-label="Open album in MusicBrainz"
                  >
                    ↗
                  </a>
                )}
              </div>
            ))}
          </div>
          {rows.some((row) => row.other_release) && (
            <button disabled={saving} aria-expanded={showOther} onClick={() => setShowOther((value) => !value)}>
              {showOther ? 'Hide other releases' : 'Show other releases'} (
              {rows.filter((row) => row.other_release).length})
            </button>
          )}
          {nextOffset != null && (
            <button disabled={busy || saving} onClick={() => search(nextOffset)}>
              Find more recordings
            </button>
          )}
        </div>
        <div className="modal-footer">
          <button disabled={saving} onClick={close}>
            Cancel
          </button>
          {selected && (
            <AlbumAvailability
              key={selected.album_id}
              id={selected.album_id}
              busy={busy || saving}
              onClose={onClose}
              onRequest={() => add()}
            />
          )}
        </div>
      </div>
    </Modal>
  );
}
export default function Discover({ initialQuery = '' }: { initialQuery?: string }) {
  const user = useAccount(),
    [selected, setSelected] = useState<any>(null),
    [linking, setLinking] = useState<any>(null),
    [revision, bump] = useState(0);
  if (initialQuery) return <SearchPage initialQuery={initialQuery} />;
  return (
    <>
      <Suggestions key={String(user?.id) + ':' + revision} onRequest={setSelected} onLink={setLinking} />
      <DiscoverShelves />
      {linking && (
        <HistoryLibraryLink
          row={linking}
          close={() => setLinking(null)}
          saved={() => {
            setLinking(null);
            bump((v) => v + 1);
          }}
        />
      )}
      {selected && <AddLidarrAlbum track={selected} onClose={() => setSelected(null)} />}
    </>
  );
}
function CandidateArtwork({ src, label }: { src?: string; label: string }) {
  return (
    <ArtworkImage
      key={src}
      fallback={
        <span className="album-link-placeholder" aria-label={`No artwork for ${label}`}>
          ♫
        </span>
      }
      src={src}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
    />
  );
}

function HistoryLibraryLink({ row, close, saved }: { row: any; close: () => void; saved: () => void }) {
  const [rows, setRows] = useState<any[]>([]),
    [busy, setBusy] = useState(true),
    [error, setError] = useState(''),
    [query, setQuery] = useState('');
  async function load() {
    setBusy(true);
    try {
      const result = await request<any>('/api/discover/history-gaps/candidates', {
        method: 'POST',
        body: JSON.stringify({
          history_key: row.history_key,
          artist: row.artist,
          album: row.album,
          tracks: row.tracks || [],
          artists: row.artists || [],
        }),
      });
      setRows(result.rows);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  async function choose(target: any) {
    setBusy(true);
    try {
      await request('/api/discover/history-gaps/link', {
        method: 'PUT',
        body: JSON.stringify({
          history_key: row.history_key,
          artist: row.artist,
          album: row.album,
          tracks: row.tracks || [],
          artists: row.artists || [],
          target_type: target.target_type,
          target_id: target.target_id,
        }),
      });
      recordAction({ artist: row.artist, album: row.album }, { message: 'Linked to library.' });
      await saved();
    } catch (e: any) {
      setError(e.message);
      setBusy(false);
    }
  }
  const visible = rows.filter((r) => `${r.artist} ${r.title}`.toLowerCase().includes(query.toLowerCase()));
  return (
    <Modal onClose={() => !busy && close()} busy={busy}>
      <section className="modal match-dialog" role="dialog" aria-modal="true" aria-label="Link listening history album">
        <div className="modal-header">
          <div>
            <h2>Link to Library</h2>
            <p>
              {row.album} · {row.artist}
            </p>
          </div>
          <button disabled={busy} onClick={close}>
            Close
          </button>
        </div>
        <div className="modal-body">
          <p>Choose the matching album from Harmonia Library. Artwork and availability match its Library page.</p>
          <input
            type="search"
            aria-label="Filter library albums"
            placeholder="Filter library albums"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {error && <ErrorNotice error={error} />}{' '}
          {busy && !rows.length && <p role="status">Comparing album and track evidence…</p>}
          <div className="album-link-results">
            {visible.map((r) => (
              <article className="album-link-candidate" key={`${r.target_type}-${r.target_id}`}>
                <button className="album-link-summary" disabled={busy} onClick={() => choose(r)}>
                  <CandidateArtwork src={r.artwork} label={r.title} />
                  <span className="album-link-copy">
                    <strong>{r.title}</strong>
                    <span>{r.artist}</span>
                    <small>
                      {r.plex_present || r.target_type === 'plex'
                        ? 'Harmonia Library · Available in Plex'
                        : `Harmonia Library · ${r.state}`}
                    </small>
                    <small>
                      {r.matched_tracks}/{r.source_track_count} recent tracks matched
                    </small>
                  </span>
                  <span className="album-link-score">
                    <strong>{r.score}%</strong>
                    <small>match</small>
                  </span>
                </button>
              </article>
            ))}
          </div>
          {!busy && !visible.length && (
            <p>No matching library albums found. Try a shorter filter or refresh Library scans.</p>
          )}
        </div>
      </section>
    </Modal>
  );
}

export function UserRequests() {
  const [rows, setRows] = useState<any[]>([]),
    [error, setError] = useState('');
  const load = () =>
    request<any[]>('/api/requests-user')
      .then(setRows)
      .catch((e) => setError(e.message));
  useEffect(() => {
    void load();
  }, []);
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Your requests</h2>
        <button onClick={load}>Refresh</button>
      </div>
      {error && <ErrorNotice error={error} />}{' '}
      {rows.map((r) => (
        <article key={r.album_id}>
          <h3>
            {r.title} — {r.artist}
          </h3>
          <p>
            {r.display_status}
            {r.percent != null ? ` · ${r.percent}%` : ''}
          </p>
          <p className="muted">{r.detail}</p>
        </article>
      ))}
      {!rows.length && <p>No album requests yet.</p>}
    </section>
  );
}
export function Users() {
  const [rows, setRows] = useState<any[]>([]),
    [error, setError] = useState(''),
    [selected, setSelected] = useState<any>(null),
    [draft, setDraft] = useState<any>(null),
    [saving, setSaving] = useState(false),
    [importing, setImporting] = useState(false);
  const load = () =>
    request<any[]>('/api/users')
      .then(setRows)
      .catch((e) => setError(e.message));
  useEffect(() => {
    void load();
  }, []);
  function edit(user: any) {
    setSelected(user);
    setDraft({
      ...user,
      can_view_all_requests: !!user.can_view_all_requests,
      can_request: user.can_request !== false,
      can_playlists: user.can_playlists !== false,
      can_library_issues: !!user.can_library_issues,
      auto_approve: user.auto_approve === true,
      can_downloads: !!user.can_downloads,
      can_manage_downloads: !!user.can_manage_downloads,
      disabled: !!user.disabled,
      admin: !!user.admin,
    });
  }
  function status(user: any) {
    return user.pending_login ? 'Awaiting first sign-in' : user.disabled ? 'Disabled' : 'Active';
  }
  function access(user: any) {
    if (user.owner || user.admin) return 'Full access';
    const values = [];
    if (user.can_request !== false)
      values.push(user.auto_approve === true ? 'Requests · automatic approval' : 'Requests · approval required');
    if (user.can_view_all_requests) values.push('View all requests');
    if (user.can_playlists !== false) values.push('Personal playlists');
    if (user.can_library_issues) values.push('Issues');
    if (user.can_manage_downloads) values.push('Manage downloads');
    else if (user.can_downloads) values.push('View downloads');
    return values.join(' · ') || 'No optional access';
  }
  async function save() {
    if (!selected || !draft) return;
    setSaving(true);
    setError('');
    try {
      await request('/api/users/' + selected.id, {
        method: 'PUT',
        body: JSON.stringify({
          disabled: !!draft.disabled,
          can_view_all_requests: !!draft.can_view_all_requests,
          can_request: !!draft.can_request,
          can_playlists: !!draft.can_playlists,
          can_library_issues: !!draft.can_library_issues,
          admin: !!draft.admin,
          can_downloads: !!draft.can_downloads || !!draft.can_manage_downloads,
          can_manage_downloads: !!draft.can_manage_downloads,
          auto_approve: !!draft.auto_approve,
        }),
      });
      setSelected(null);
      setDraft(null);
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }
  const active = rows.filter((u) => !u.disabled && !u.pending_login).length,
    disabled = rows.filter((u) => u.disabled).length,
    pending = rows.filter((u) => u.pending_login).length;
  return (
    <section className="panel users-page">
      <div className="panel-head">
        <div>
          <h2>Users</h2>
          <p className="muted">
            {active} active · {disabled} disabled{pending ? ` · ${pending} awaiting sign-in` : ''}
          </p>
        </div>
        <button onClick={() => setImporting(true)}>Import Plex Users</button>
      </div>
      {error && <ErrorNotice error={error} />}
      <p>
        Accounts inherit their identity and profile picture from Plex. Open a user to review their role and permissions.
      </p>
      <div className="user-directory">
        {rows.map((u) => (
          <article className="user-directory-row" key={u.id}>
            <div className="user-directory-identity">
              {u.avatar ? (
                <img src={u.avatar} alt="" referrerPolicy="no-referrer" />
              ) : (
                <span className="user-avatar-fallback">
                  {String(u.name || '?')
                    .slice(0, 1)
                    .toUpperCase()}
                </span>
              )}
              <div>
                <strong>{u.name}</strong>
                <small>{u.owner ? 'Server owner' : u.admin ? 'Administrator' : 'Member'}</small>
              </div>
            </div>
            <div className="user-access-summary">
              <span>{access(u)}</span>
              <small className={`user-status ${u.disabled ? 'disabled' : u.pending_login ? 'pending' : 'active'}`}>
                {status(u)}
              </small>
            </div>
            <button className="small-button" onClick={() => edit(u)}>
              Edit
            </button>
          </article>
        ))}
      </div>
      {importing && (
        <Modal onClose={() => setImporting(false)}>
          <section className="modal users-modal" role="dialog" aria-modal="true" aria-label="Import Plex users">
            <div className="modal-header">
              <h2>Import Plex Users</h2>
              <button onClick={() => setImporting(false)}>Close</button>
            </div>
            <div className="modal-body">
              <ImportUsers
                embedded
                done={() => {
                  setImporting(false);
                  void load();
                }}
              />
            </div>
          </section>
        </Modal>
      )}
      {selected && draft && (
        <Modal onClose={() => !saving && setSelected(null)} busy={saving}>
          <section className="modal users-modal" role="dialog" aria-modal="true" aria-label={`Edit ${selected.name}`}>
            <div className="modal-header">
              <div>
                <h2>{selected.name}</h2>
                <p>{selected.owner ? 'Server owner' : status(selected)}</p>
              </div>
              <button disabled={saving} onClick={() => setSelected(null)}>
                Close
              </button>
            </div>
            <div className="modal-body">
              <fieldset>
                <legend>Role</legend>
                <label>
                  Access level
                  <select
                    disabled={selected.owner || saving}
                    value={draft.admin ? 'admin' : 'member'}
                    onChange={(e) => setDraft({ ...draft, admin: e.target.value === 'admin' })}
                  >
                    <option value="member">Member</option>
                    <option value="admin">Administrator</option>
                  </select>
                </label>
                {draft.admin && (
                  <p className="muted">
                    Administrators receive full access to users, requests, library management, jobs, and settings.
                  </p>
                )}
              </fieldset>
              {!draft.admin && (
                <>
                  <fieldset>
                    <legend>Requests</legend>
                    <label className="permission-switch">
                      <input
                        type="checkbox"
                        checked={draft.can_view_all_requests}
                        onChange={(e) => setDraft({ ...draft, can_view_all_requests: e.target.checked })}
                      />
                      <span>
                        <strong>View all requests</strong>
                        <small>
                          See requests from all users. Approval, deletion, and management permissions remain separate.
                        </small>
                      </span>
                    </label>
                    <label className="permission-switch">
                      <input
                        type="checkbox"
                        checked={draft.can_request}
                        onChange={(e) => setDraft({ ...draft, can_request: e.target.checked })}
                      />
                      <span>
                        <strong>Request albums</strong>
                        <small>Search for and submit albums to Lidarr.</small>
                      </span>
                    </label>
                    <label className="permission-switch">
                      <input
                        type="checkbox"
                        disabled={!draft.can_request}
                        checked={draft.auto_approve}
                        onChange={(e) => setDraft({ ...draft, auto_approve: e.target.checked })}
                      />
                      <span>
                        <strong>Approve automatically</strong>
                        <small>Send this user’s requests directly to Lidarr.</small>
                      </span>
                    </label>
                  </fieldset>
                  <fieldset>
                    <legend>Playlists</legend>
                    <label className="permission-switch">
                      <input
                        type="checkbox"
                        checked={draft.can_playlists}
                        onChange={(e) => setDraft({ ...draft, can_playlists: e.target.checked })}
                      />
                      <span>
                        <strong>Create and sync personal playlists</strong>
                        <small>Published shared playlists remain visible to members.</small>
                      </span>
                    </label>
                  </fieldset>
                  <fieldset>
                    <legend>Library</legend>
                    <label className="permission-switch">
                      <input
                        type="checkbox"
                        checked={draft.can_library_issues}
                        onChange={(e) => setDraft({ ...draft, can_library_issues: e.target.checked })}
                      />
                      <span>
                        <strong>View Issues</strong>
                        <small>Review saved findings. Library changes and file paths remain administrator-only.</small>
                      </span>
                    </label>
                  </fieldset>
                  <fieldset>
                    <legend>Download visibility</legend>
                    <label className="permission-switch">
                      <input
                        type="checkbox"
                        checked={draft.can_downloads}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            can_downloads: e.target.checked,
                            can_manage_downloads: e.target.checked ? draft.can_manage_downloads : false,
                          })
                        }
                      />
                      <span>
                        <strong>View download progress</strong>
                        <small>Show request progress and download state.</small>
                      </span>
                    </label>
                    <label className="permission-switch">
                      <input
                        type="checkbox"
                        checked={draft.can_manage_downloads}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            can_manage_downloads: e.target.checked,
                            can_downloads: e.target.checked || draft.can_downloads,
                          })
                        }
                      />
                      <span>
                        <strong>Manage downloads</strong>
                        <small>Allow download-management actions on this user’s requests.</small>
                      </span>
                    </label>
                  </fieldset>
                </>
              )}
              <fieldset className="account-state">
                <legend>Account status</legend>
                <label className="permission-switch destructive">
                  <input
                    type="checkbox"
                    disabled={selected.owner}
                    checked={draft.disabled}
                    onChange={(e) => setDraft({ ...draft, disabled: e.target.checked })}
                  />
                  <span>
                    <strong>Disable account</strong>
                    <small>Prevent sign-in and API access until restored.</small>
                  </span>
                </label>
              </fieldset>
            </div>
            <div className="modal-footer">
              <button disabled={saving} onClick={() => setSelected(null)}>
                Cancel
              </button>
              <button className="primary" disabled={saving} onClick={save}>
                {saving ? 'Saving…' : 'Save Changes'}
              </button>
            </div>
          </section>
        </Modal>
      )}
    </section>
  );
}
export function PendingRequests() {
  const [rows, setRows] = useState<any[]>([]),
    [error, setError] = useState('');
  const load = () =>
    request<any[]>('/api/requests-user/pending')
      .then(setRows)
      .catch((e) => setError(e.message));
  useEffect(() => {
    void load();
  }, []);
  async function act(key: string, approve: boolean) {
    try {
      await request('/api/requests-user/pending/' + encodeURIComponent(key) + (approve ? '/approve' : ''), {
        method: approve ? 'POST' : 'DELETE',
      });
      await load();
      window.dispatchEvent(new Event('lidarr-requested'));
    } catch (e: any) {
      setError(e.message);
    }
  }
  return (
    <>
      {error && <ErrorNotice error={error} />}
      {!!rows.length && (
        <section className="panel">
          <h2>Awaiting approval</h2>
          {rows.map((r) => (
            <article key={r.key}>
              <p>
                {r.artist} — {r.title || r.album_id} · User {r.user_id}
              </p>
              <button onClick={() => act(r.key, true)}>Approve</button>
              <button onClick={() => act(r.key, false)}>Decline</button>
            </article>
          ))}
        </section>
      )}
    </>
  );
}

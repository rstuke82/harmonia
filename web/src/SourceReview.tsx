import { useState } from 'react';
import { request, Playlist, Job } from './api';
import Modal from './Modal';
import { useAccount } from './Auth';

type Change = { title: string; artist: string; album: string; position: number; from_position?: number };
type Review = {
  revision: string;
  decision: string;
  previous: number;
  current: number;
  expected?: number;
  blocked: boolean;
  source_changed: boolean;
  last_verified?: string;
  removed: Change[];
  added: Change[];
  moved: Change[];
};

export default function SourceReview({
  playlist,
  enqueue,
  refresh,
}: {
  playlist: Playlist;
  enqueue: (action: string, payload: any) => Promise<Job>;
  refresh: () => Promise<void>;
}) {
  const user = useAccount();
  const [review, setReview] = useState<Review | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState('');
  const path = '/api/source-review/' + encodeURIComponent(playlist.key);
  const state = playlist.review_status;
  const manage = user?.admin || user?.can_playlists !== false;
  if (!state && !notice) return null;
  async function open() {
    setBusy(true);
    setError('');
    try {
      const value = await request<Review>(path);
      if (!value.revision) {
        await refresh();
        setNotice('This review has already been resolved.');
        return;
      }
      setReview(value);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function decide(action: string) {
    if (!review || busy) return;
    setBusy(true);
    setError('');
    try {
      if (action !== 'retry') {
        await request(path, { method: 'PUT', body: JSON.stringify({ revision: review.revision, decision: action }) });
        setReview(null);
        setNotice(
          action === 'keep'
            ? 'Existing tracks kept. This review stays quiet until the source changes.'
            : 'Decision saved. The next sync will verify the source again.',
        );
      }
      if (action !== 'keep') {
        await enqueue(action === 'retry' ? 'health' : 'sync', { scope: 'selected', playlist_keys: [playlist.key] });
        setReview(null);
        setNotice(
          action === 'retry'
            ? 'Source check queued.'
            : 'Sync queued. Harmonia will check for changes again before updating Plex.',
        );
      }
      await refresh();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel">
      <div className="panel-head">
        <strong>
          {state === 'pending' ? 'Needs Review' : state === 'keep' ? 'Existing playlist kept' : 'Source change review'}
        </strong>
        {state && (
          <button disabled={busy} onClick={open}>
            Review changes
          </button>
        )}
      </div>
      {notice && <p role="status">{notice}</p>}
      {!review && error && <p role="alert">{error}</p>}
      {review && (
        <Modal busy={busy} onClose={() => setReview(null)}>
          <section className="modal" role="dialog" aria-modal="true" aria-label="Review playlist changes">
            <div className="modal-header">
              <h2>{playlist.name}</h2>
              <button disabled={busy} onClick={() => setReview(null)}>
                Close
              </button>
            </div>
            <div className="modal-body">
              <p>
                <strong>
                  {review.previous} saved tracks · {review.current} returned by the source
                </strong>
              </p>
              {review.last_verified && (
                <p className="muted">Last saved snapshot · {new Date(review.last_verified).toLocaleString()}</p>
              )}
              {review.source_changed && <p>The administrator changed the shared playlist URL.</p>}
              <p>
                {review.blocked
                  ? 'The source returned no tracks or fewer than its stated total. Retry before applying changes.'
                  : 'Plex has not been changed by this review. Accept uses the updated list. Preserve also keeps missing tracks at the end, including on future syncs.'}
              </p>
              {(['removed', 'added', 'moved'] as const).map((kind) => (
                <details key={kind} open={kind === 'removed' && review[kind].length > 0}>
                  <summary>
                    {{ removed: 'Missing from source', added: 'Added', moved: 'Reordered' }[kind]} (
                    {review[kind].length})
                  </summary>
                  {review[kind].map((t) => (
                    <div className="missing-row" key={t.position}>
                      <span>
                        {t.from_position ? t.from_position + ' → ' : ''}
                        {t.position}. {t.title}
                        <small>
                          {t.artist} · {t.album || 'Unknown album'}
                        </small>
                      </span>
                    </div>
                  ))}
                </details>
              ))}
              <p className="muted">
                Keep Existing pauses sync for this version of the source. A changed list will be checked again.
              </p>
              {error && <p role="alert">{error}</p>}
            </div>
            {manage && (
              <div className="modal-footer" style={{ flexWrap: 'wrap' }}>
                <button disabled={busy} onClick={() => decide('retry')}>
                  Retry
                </button>
                {['pending', 'keep'].includes(review.decision) && (
                  <>
                    {review.decision !== 'keep' && (
                      <button disabled={busy} onClick={() => decide('keep')}>
                        Keep Existing
                      </button>
                    )}
                    {!review.blocked && !!review.removed.length && (
                      <button disabled={busy} onClick={() => decide('preserve')}>
                        Preserve missing tracks &amp; sync
                      </button>
                    )}
                    {!review.blocked && (
                      <button className="primary" disabled={busy} onClick={() => decide('accept')}>
                        Accept changes &amp; sync
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </section>
        </Modal>
      )}
    </section>
  );
}

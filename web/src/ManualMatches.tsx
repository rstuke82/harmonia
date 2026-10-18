import { useEffect, useState } from 'react';
import { request } from './api';
import { getAccount } from './Auth';
import { trackLink } from './Controls';
import ErrorNotice from './ErrorNotice';

type Selection = {
  playlist_key: string;
  playlist_name: string;
  source: { title: string; artist: string };
  plex_id: string;
  search_key: string;
  updated_at?: string | null;
  match: { title?: string; artist?: string; album?: string };
};
type Result = { rows: Selection[]; total: number; page: number; pages: number; page_size: number };
export default function ManualMatches() {
  const [query, setQuery] = useState(''),
    [page, setPage] = useState(1),
    [size, setSize] = useState(25),
    [revision, setRevision] = useState(0);
  const [data, setData] = useState<Result | null>(null),
    [busy, setBusy] = useState(true),
    [error, setError] = useState('');
  const [removing, setRemoving] = useState(false),
    [notice, setNotice] = useState('');
  async function remove(r: Selection) {
    if (
      !confirm(
        `Remove the manual match for ${r.source.title} in ${r.playlist_name}? The next sync will retry automatic matching.`,
      )
    )
      return;
    setRemoving(true);
    setNotice('');
    try {
      await request('/api/account/manual-matches/remove', {
        method: 'POST',
        body: JSON.stringify({
          playlist_key: r.playlist_key,
          search_key: r.search_key,
          plex_id: r.plex_id,
          updated_at: r.updated_at ?? null,
        }),
      });
      setNotice('Manual match removed. Automatic matching will retry on the next sync.');
      setRevision((v) => v + 1);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setRemoving(false);
    }
  }
  const canReview = !!getAccount()?.admin || getAccount()?.can_playlists !== false;
  useEffect(() => {
    let current = true;
    setBusy(true);
    setError('');
    const timer = setTimeout(() => {
      void request<Result>(
        '/api/account/manual-matches?' + new URLSearchParams({ query, page: String(page), page_size: String(size) }),
      )
        .then((v) => {
          if (current) setData(v);
        })
        .catch((e) => {
          if (current) setError(e.message);
        })
        .finally(() => {
          if (current) setBusy(false);
        });
    }, 200);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query, page, size, revision]);
  const first = data?.total ? (data.page - 1) * data.page_size + 1 : 0;
  return (
    <>
      <a href="#account">← Account</a>
      <section className="panel">
        <div className="panel-head">
          <div>
            <h2>Manual Matches</h2>
            <p className="muted">Your applied selections across playlists. Pending changes are in the Match Queue.</p>
          </div>
          <button disabled={busy} onClick={() => setRevision((v) => v + 1)}>
            Refresh
          </button>
        </div>
        <input
          type="search"
          className="track-search"
          aria-label="Search manual matches"
          placeholder="Search track, artist, album or playlist"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(1);
          }}
        />
        {error && <ErrorNotice error={error} />}
        {notice && <p role="status">{notice}</p>} {busy && <p role="status">Loading manual matches…</p>}
        {!busy && !error && data && (
          <>
            {data.rows.map((r) => (
              <article className="missing-row" key={r.playlist_key + '|' + r.source.title + '|' + r.source.artist}>
                <div className="grow">
                  <strong>
                    <a className="track-title" href={trackLink(r.source)}>
                      {r.source.title}
                    </a>
                  </strong>
                  <small>{r.source.artist}</small>
                  <small>
                    Selected: {r.match.title || 'Plex track ' + r.plex_id}
                    {r.match.artist ? ' — ' + r.match.artist : ''}
                    {r.match.album ? ' · ' + r.match.album : ''}
                  </small>
                  <a href={'#playlist/' + encodeURIComponent(r.playlist_key)}>{r.playlist_name}</a>
                </div>
                {canReview && (
                  <div className="actions">
                    <a className="button-link" href={trackLink(r.source)}>
                      Review Match
                    </a>
                    <button disabled={removing || busy} onClick={() => void remove(r)}>
                      Remove Manual Match
                    </button>
                  </div>
                )}
              </article>
            ))}
            {!data.total && (
              <p>{query ? 'No manual matches found for this search.' : 'You have no saved manual matches yet.'}</p>
            )}
            <div className="actions">
              <span>
                Showing {first}–{data.total ? first + data.rows.length - 1 : 0} of {data.total} selections
              </span>
              <label>
                Results per page{' '}
                <select
                  value={size}
                  onChange={(e) => {
                    setSize(Number(e.target.value));
                    setPage(1);
                  }}
                >
                  {[5, 10, 25, 50, 100].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <button disabled={data.page <= 1} onClick={() => setPage(data.page - 1)}>
                Previous
              </button>
              <button disabled={data.page >= data.pages} onClick={() => setPage(data.page + 1)}>
                Next
              </button>
            </div>
          </>
        )}
      </section>
    </>
  );
}

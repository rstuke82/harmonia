import { useState } from 'react';

type Ranked = { name: string; artist: string; plays: number };
type WindowStats = {
  plays: number;
  active_days: number;
  artist_count: number;
  track_count: number;
  daily: number[];
  artists: Ranked[];
  albums: Ranked[];
  tracks: Ranked[];
};

export default function ListeningStats({ stats }: { stats?: Record<string, WindowStats> }) {
  const [days, choose] = useState(30);
  const period = stats?.[days];
  const peak = Math.max(1, ...(period?.daily || []));
  return (
    <details className="panel listening-stats">
      <summary>My listening trends</summary>
      {!period ? (
        <p>Run Refresh Discover in Jobs &amp; Cache to prepare listening statistics.</p>
      ) : (
        <>
          <div className="listening-period" role="group" aria-label="Listening period">
            {[7, 30, 90].map((n) => (
              <button
                key={n}
                aria-pressed={days === n}
                className={days === n ? 'primary' : ''}
                onClick={() => choose(n)}
              >
                {n} days
              </button>
            ))}
          </div>
          {!period.plays ? (
            <p>No dated plays in this period. Check the account mapping or choose a longer period.</p>
          ) : (
            <>
              <div className="listening-counts" aria-live="polite">
                {[
                  [period.plays, 'Plays'],
                  [period.active_days, 'Active days'],
                  [period.artist_count, 'Artists'],
                  [period.track_count, 'Tracks'],
                ].map(([n, label]) => (
                  <div key={label}>
                    <strong>{n.toLocaleString()}</strong>
                    {label}
                  </div>
                ))}
              </div>
              <h3>Daily plays</h3>
              <svg
                viewBox={`0 0 ${days * 10} 100`}
                preserveAspectRatio="none"
                role="img"
                aria-label={`Daily plays, oldest to newest: ${period.daily.join(', ')}`}
              >
                {period.daily.map((n, i) => {
                  const h = (n * 100) / peak;
                  return (
                    <rect key={i} x={i * 10 + 1} width="8" y={100 - h} height={h} rx="1">
                      <title>
                        {days - i - 1 ? days - i - 1 + ' days before latest' : 'Latest 24 hours'} · {n} plays
                      </title>
                    </rect>
                  );
                })}
              </svg>
              <div className="listening-axis muted">
                <span>{days} days ago</span>
                <span>Peak · {peak}</span>
                <span>Last refresh</span>
              </div>
              <div className="listening-ranks">
                {(['artists', 'albums', 'tracks'] as const).map((key) => (
                  <section key={key}>
                    <h3>Top {key}</h3>
                    {!period[key].length && <p className="muted">No {key} reported.</p>}
                    <ol>
                      {period[key].map((row, i) => (
                        <li key={i}>
                          <div>
                            <span>
                              {row.name}
                              {row.artist && <small className="muted">{row.artist}</small>}
                            </span>
                            <strong>{row.plays}</strong>
                          </div>
                        </li>
                      ))}
                    </ol>
                  </section>
                ))}
              </div>
            </>
          )}
          <small className="muted">
            Based on dated plays in the latest history refresh. Each service returns up to 2,500 sessions across
            accounts.
          </small>
        </>
      )}
    </details>
  );
}

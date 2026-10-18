import { currentJobLanes, activityBadgeCount } from './jobActivity';
import { Job, activeJob } from './api';
import { Icon } from './Controls';
import { useLidarrRequests } from './LidarrRequests';
import { actionName, newestActive, showActivity } from './Activity';

export default function ActivityNav({ jobs, page, mobile = false }: { jobs: Job[]; page: string; mobile?: boolean }) {
  const active = newestActive(jobs);
  const queuedCount = activityBadgeCount(jobs);
  const lane = currentJobLanes(active).find((l) => l.playlist_index);
  const downloadCount = useLidarrRequests().filter(
    (r) => r.downloads?.length && r.download_status !== 'Imported into Lidarr',
  ).length;
  const jobLabel = active
    ? active.status === 'queued'
      ? 'Job queued'
      : lane?.mode === 'waiting'
        ? `Waiting for ${lane.service}`
        : lane?.playlist_index
          ? `${active.action === 'sync' ? 'Syncing' : actionName(active.action)} ${lane.playlist_index} of ${lane.playlist_total}`
          : actionName(active.action)
    : '';
  const label =
    [jobLabel, downloadCount ? `${downloadCount} download${downloadCount === 1 ? '' : 's'}` : '']
      .filter(Boolean)
      .join(' · ') || 'No activity';
  return (
    <button
      className={`activity-nav ${page === 'activity' ? 'active' : ''}`}
      aria-current={page === 'activity' ? 'page' : undefined}
      onClick={() => {
        if (active) showActivity(active.id);
        else location.hash = 'activity';
      }}
      title={label}
      aria-label={`Jobs: ${label}`}
    >
      <span className="activity-nav-icon">
        <Icon name="activity" />
        {(active || downloadCount > 0) && <i className="activity-dot" />}
      </span>
      <span>
        {mobile ? 'Activity' : 'Jobs'}
        {!mobile && <small>{label}</small>}
      </span>
      {queuedCount > 0 && (
        <b className="nav-count queued-count" aria-label={`${queuedCount} queued job${queuedCount === 1 ? '' : 's'}`}>
          {queuedCount}
        </b>
      )}
    </button>
  );
}

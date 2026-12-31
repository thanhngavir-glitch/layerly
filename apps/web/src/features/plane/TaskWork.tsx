import { navigate } from '../../app/router.js';
import { timeAgo } from '../../files/relative-time.js';
import { changesPath, hasNews, versionInUse, type PlaneLink, type Work } from './plane-links.js';
import { isWebAddress, type PsdTasks } from './PlaneSection.js';

type Props = { psdId: string; link: PlaneLink; tasks: PsdTasks };

/** Which version somebody has for a task, and what there is to do when it is not the newest. */
export function TaskWork({ psdId, link, tasks: { version, onTell } }: Props) {
  const { work, code } = link;
  if (!work) return null;
  const { task, state, taken, replaced, sent } = work;
  const used = versionInUse(link);
  const status = (
    <p className="ps__hint">
      {task.key === link.key ? 'In Plane' : `${task.key} in Plane`}: {state}
    </p>
  );
  if (!taken || used === undefined) return <div className="task-work">{status}</div>;
  const isOld = used < version;
  return (
    <div className="task-work">
      {status}
      <p className="ps__hint">
        {replaced ? (
          <ReplacedNote {...replaced} />
        ) : (
          <>
            {taken.by.length > 0 ? `Taken by ${taken.by.join(', ')}` : 'Taken'} · version{' '}
            {taken.version} · <When at={taken.at} />
          </>
        )}
      </p>
      {isOld && sent && sent.version > used && <SentNote {...sent} />}
      {isOld && (
        <div className="task-work__actions">
          {onTell && hasNews(link, version) && (
            <button className="btn btn--primary" type="button" onClick={onTell}>
              Change
            </button>
          )}
          <button
            className="btn btn--secondary"
            type="button"
            onClick={() => navigate(changesPath(psdId, code))}
          >
            See changes
          </button>
        </div>
      )}
    </div>
  );
}

export function ReplacedNote({ by, version, at }: NonNullable<Work['replaced']>) {
  return (
    <>
      {by ? `Replaced by ${by}` : 'Replaced'} · version {version} · <When at={at} />
    </>
  );
}

function SentNote({ at, url }: NonNullable<Work['sent']>) {
  const text = (
    <>
      Sent to Plane · <When at={at} />
    </>
  );
  return (
    <p className="ps__hint">
      {isWebAddress(url) ? (
        <a href={url} target="_blank" rel="noopener noreferrer" data-tip="Open the comment">
          {text}
        </a>
      ) : (
        text
      )}
    </p>
  );
}

const When = ({ at }: { at: string }) => (
  <time dateTime={at} title={new Date(at).toLocaleString('en')}>
    {timeAgo(at)}
  </time>
);

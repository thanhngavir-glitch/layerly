import { Icon } from '../../ui/Icon.js';
import { useSignal } from '../../ui/use-signal.js';
import { dismissReport, importStatus } from './import-status.js';
import './psd-design.css';

/** Says that layers are on their way, and later which of them became something else. */
export function ImportCard({ fileId }: { fileId: string }) {
  const { running, report } = useSignal(importStatus);
  if (running > 0)
    return (
      <div className="import-card" role="status" aria-label="Import">
        <div className="import-card__head">
          <span className="spinner" aria-hidden="true" />
          <span className="title">Placing layers…</span>
        </div>
      </div>
    );
  if (report?.fileId !== fileId) return null;
  return (
    <div className="import-card" role="status" aria-label="Import">
      <div className="import-card__head">
        <Icon name="info" />
        <span className="title">Some layers of {report.name} are different here</span>
        <button className="icon-btn" type="button" aria-label="Close" onClick={dismissReport}>
          <Icon name="x" />
        </button>
      </div>
      <div className="import-card__body">
        {report.groups.map(({ text, layers }) => (
          <div key={text}>
            <p>{text}:</p>
            <ul>
              {layers.map((layer, index) => (
                <li key={index}>{layer}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}

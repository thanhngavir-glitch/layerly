import { Icon } from '../ui/Icon.js';
import { useSignal } from '../ui/use-signal.js';
import { pictureUploads } from './pictures.js';

/** Shows pictures that are being uploaded and the ones that failed. */
export function PictureUploads() {
  const uploads = useSignal(pictureUploads);
  if (uploads.length === 0) return null;
  return (
    <div className="uploads" role="status" aria-label="Picture uploads">
      {uploads.map(({ id, name, progress, failure, dismiss, retry }) => (
        <div key={id} className={`upload${failure ? ' is-failed' : ''}`}>
          <Icon name={failure ? 'info' : 'image'} />
          <div className="upload__text">
            <div className="upload__name">{name}</div>
            {failure ? (
              <div className="upload__failure">{failure}</div>
            ) : (
              <progress aria-label={`Uploading ${name}`} max={1} value={progress} />
            )}
          </div>
          {retry && (
            <button className="btn btn--secondary btn--sm" type="button" onClick={retry}>
              Try again
            </button>
          )}
          <button
            className="icon-btn"
            type="button"
            aria-label={failure ? 'Dismiss' : 'Cancel upload'}
            onClick={dismiss}
          >
            <Icon name="x" />
          </button>
        </div>
      ))}
    </div>
  );
}

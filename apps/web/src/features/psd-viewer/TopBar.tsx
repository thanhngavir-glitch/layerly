import { useAppStore } from '../../app/store.js';
import { accountItems } from '../../auth/account-menu.js';
import { Avatar, personColor } from '../../ui/Avatar.js';
import { Icon } from '../../ui/Icon.js';
import { toggleMenu } from '../../ui/Menu.js';

/** The account of the person and the file as it was uploaded, at the top of the right panel. */
export function TopBar({
  onDownload,
  onTell,
}: {
  onDownload: () => void;
  /** While somebody has an older version for a task and was not told about this one. */
  onTell?: () => void;
}) {
  const user = useAppStore((state) => state.user)!;
  return (
    <div className="rp__top">
      <span className="people-stack" />
      <button
        className="rp__me"
        type="button"
        aria-haspopup="menu"
        aria-expanded="false"
        aria-label="Your account"
        onClick={(event) =>
          toggleMenu(event.currentTarget, accountItems(), { placement: 'bottom-end' })
        }
      >
        <Avatar name={user.name} color={personColor(user.id)} />
        <Icon name="chevron-down" className="i--sm" />
      </button>
      {onTell && (
        <button
          className="btn btn--primary rp__share"
          type="button"
          data-tip="Tell the developer what changed"
          onClick={onTell}
        >
          Change
        </button>
      )}
      <button
        className={`btn btn--${onTell ? 'secondary' : 'primary'} rp__share`}
        type="button"
        data-tip="Download the original file"
        onClick={onDownload}
      >
        <Icon name="download" />
        Original
      </button>
    </div>
  );
}

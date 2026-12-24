import { Icon, Logo, type IconName } from '../ui/Icon.js';
import { toggleMenu } from '../ui/Menu.js';
import { useSignal } from '../ui/use-signal.js';
import { helpItems, mainMenuItems } from './menus.js';
import type { EditorSession, LeftView } from './session.js';

const VIEWS: [LeftView, IconName, string][] = [
  ['file', 'file', 'File'],
  ['assets', 'book-open', 'Assets'],
  ['variables', 'braces', 'Variables'],
];

export function Rail({ session }: { session: EditorSession }) {
  const { leftView } = useSignal(session.layout);
  return (
    <nav className="rail" aria-label="Editor navigation">
      <button
        className="rail__logo"
        type="button"
        aria-label="Main menu"
        aria-haspopup="menu"
        aria-expanded="false"
        data-tip="Main menu"
        data-tip-place="right-start"
        onClick={(event) => toggleMenu(event.currentTarget, mainMenuItems(session))}
      >
        <Logo />
      </button>
      {VIEWS.map(([view, icon, label]) => (
        <button
          key={view}
          className="rail__item"
          type="button"
          aria-current={leftView === view}
          onClick={() => session.changeLayout({ leftView: view, isLeftCollapsed: false })}
        >
          <span className="ico">
            <Icon name={icon} />
          </span>
          {label}
        </button>
      ))}
      <div className="rail__spacer" />
      <button
        className="rail__item"
        type="button"
        aria-haspopup="menu"
        aria-expanded="false"
        onClick={(event) =>
          toggleMenu(event.currentTarget, helpItems(session), { placement: 'right-start' })
        }
      >
        <span className="ico">
          <Icon name="circle-help" />
        </span>
        Help
      </button>
    </nav>
  );
}

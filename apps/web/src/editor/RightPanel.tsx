import type { EditorController } from '@design-studio/editor-engine';
import { useEffect, useState } from 'react';
import { useAppStore } from '../app/store.js';
import { accountItems } from '../auth/account-menu.js';
import { PsdBar } from '../features/psd-design/index.js';
import { Avatar } from '../ui/Avatar.js';
import { Icon } from '../ui/Icon.js';
import { toggleMenu } from '../ui/Menu.js';
import { useSignal } from '../ui/use-signal.js';
import { CommentList } from './CommentList.js';
import { DesignPanel } from './DesignPanel.js';
import { zoomItems } from './menus.js';
import type { EditorSession } from './session.js';

const MAX_PEOPLE = 3;

type Tab = 'design' | 'prototype';

/** `controller` is passed on its own so that tools can find it in the React tree. */
export function RightPanel({
  session,
  controller,
}: {
  session: EditorSession;
  controller: EditorController;
}) {
  const [tab, setTab] = useState<Tab>('design');
  const camera = useSignal(controller.camera);
  const tool = useSignal(controller.tool);
  const wantedWords = useSignal(session.psd.wanted);
  useEffect(() => {
    if (wantedWords) setTab('design');
  }, [wantedWords]);
  if (tool === 'comment')
    return (
      <aside className="rp" aria-label="Comments" data-testid="right-panel">
        <TopBar session={session} />
        <PsdBar link={session.psd} isMac={session.mac} />
        <CommentList session={session} />
      </aside>
    );
  const tabButton = (value: Tab, label: string) => (
    <button
      className="tab"
      role="tab"
      type="button"
      aria-selected={tab === value}
      aria-controls={`panel-${value}`}
      onClick={() => setTab(value)}
    >
      {label}
    </button>
  );
  return (
    <aside className="rp" aria-label="Properties" data-testid="right-panel">
      <TopBar session={session} />
      <PsdBar link={session.psd} isMac={session.mac} />
      <div className="rp__tabs">
        <div className="tabs" role="tablist" aria-label="Properties panel">
          {tabButton('design', 'Design')}
          {tabButton('prototype', 'Prototype')}
        </div>
        <button
          className="zoom"
          type="button"
          aria-haspopup="menu"
          aria-expanded="false"
          aria-label="Zoom and view options"
          onClick={(event) =>
            toggleMenu(event.currentTarget, zoomItems(session), { placement: 'bottom-end' })
          }
        >
          <span>{Math.round(camera.zoom * 100)}%</span>
          <Icon name="chevron-down" />
        </button>
      </div>
      <div className="rp__body">
        {tab === 'design' ? (
          <div id="panel-design" role="tabpanel" aria-label="Design">
            <DesignPanel session={session} />
          </div>
        ) : (
          <div id="panel-prototype" role="tabpanel" aria-label="Prototype">
            <p className="ps__hint">Connections between frames are not available yet.</p>
          </div>
        )}
      </div>
    </aside>
  );
}

function TopBar({ session }: { session: EditorSession }) {
  const user = useAppStore((state) => state.user)!;
  const people = useSignal(session.controller.presence.people);
  const self = people.find((person) => person.isSelf);
  const others = people.filter((person) => !person.isSelf);
  const hidden = others.slice(MAX_PEOPLE);
  return (
    <div className="rp__top">
      <div className="people-stack" role="group" aria-label="People in this file">
        {others.slice(0, MAX_PEOPLE).map((person) => (
          <Avatar key={person.id} name={person.name} color={person.color} title={person.name} />
        ))}
        {hidden.length > 0 && (
          <span className="people-more" data-tip={hidden.map((person) => person.name).join(', ')}>
            +{hidden.length}
          </span>
        )}
      </div>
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
        <Avatar name={user.name} color={self?.color ?? 0} />
        <Icon name="chevron-down" className="i--sm" />
      </button>
      <span className="rp__present" data-tip="Presenting is not available yet">
        <button type="button" aria-label="Present" disabled>
          <Icon name="play" />
        </button>
      </span>
      <button
        className="btn btn--primary rp__share"
        type="button"
        onClick={() => session.changeLayout({ dialog: 'share' })}
      >
        Share
      </button>
    </div>
  );
}

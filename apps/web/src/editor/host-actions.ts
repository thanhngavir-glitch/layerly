import { isInsideInstance } from '@design-studio/document';
import type { AppActionId } from '@design-studio/editor-engine';
import { navigate } from '../app/router.js';
import { createFile } from '../files/create-file.js';
import { toggleTheme } from '../ui/theme.js';
import { copyAsPng, copyAsSvg } from './export/export-jobs.js';
import { choosePictures, placePictures } from './pictures.js';
import type { EditorSession } from './session.js';

/** Saving to a PSD is added when the file turns out to belong to one. */
type EveryFile = Exclude<AppActionId, 'save-to-psd'>;

/** What the window around the canvas does for the actions that belong to it. */
export function hostActions(session: EditorSession): Record<EveryFile, () => void> {
  const { layout } = session;
  return {
    'place-image': () =>
      void choosePictures(true).then((files) => placePictures(session, files)),
    export: () => session.changeLayout({ dialog: 'export' }),
    'copy-as-png': () => copyAsPng(session),
    'copy-as-svg': () => copyAsSvg(session),
    actions: () => session.changeLayout({ dialog: 'actions' }),
    'find-in-design': () => {
      const shown = { isUiHidden: false, isLeftCollapsed: false, dialog: undefined };
      session.changeLayout({ ...shown, leftView: 'file' });
      session.search.open();
    },
    shortcuts: () =>
      session.changeLayout({ dialog: layout.value.dialog === 'shortcuts' ? undefined : 'shortcuts' }),
    preferences: () => session.changeLayout({ dialog: 'preferences' }),
    'color-profile': () => session.changeLayout({ dialog: 'preferences' }),
    'memory-usage': () => session.changeLayout({ dialog: 'memory' }),
    'toggle-ui': () => session.changeLayout({ isUiHidden: !layout.value.isUiHidden }),
    'minimize-ui': () => session.changeLayout({ isLeftCollapsed: !layout.value.isLeftCollapsed }),
    'toggle-theme': toggleTheme,
    rename: () => {
      const [id] = session.controller.selection.value.nodeIds;
      // The component names the layers of its instances.
      if (id && isInsideInstance(id)) return;
      session.changeLayout({
        isUiHidden: false,
        isLeftCollapsed: false,
        leftView: 'file',
        renaming: id,
      });
    },
    'new-file': () => void createFile(),
    'back-to-files': () => navigate('/files'),
  };
}

import type { PsdChange } from '@design-studio/psd-io';

const KINDS: Record<PsdChange['kind'], string> = {
  ...{ text: 'Text', picture: 'Picture', added: 'Added', removed: 'Removed', moved: 'Moved' },
  ...{ look: 'Look', shown: 'Shown', hidden: 'Hidden', other: 'File' },
};

export function ChangeLine({ change: { kind, layer, detail } }: { change: PsdChange }) {
  return (
    <>
      <span className={`change-kind is-${kind}`}>{KINDS[kind]}</span>
      <span className="change-text">
        <span>{layer}</span>
        {detail && <small>{detail}</small>}
      </span>
    </>
  );
}

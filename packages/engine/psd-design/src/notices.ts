/** What happens to a layer that the PSD cannot have as it is in the design file. */
export type NoticeKind =
  /** Something that only the design file can draw. */
  | 'picture'
  /** The look of a layer of the PSD was changed, so it cannot stay what it was. */
  | 'flattened'
  /** A text that Photoshop could not show the same way. */
  | 'text-picture'
  /** Goes away together with layers that cannot be seen in the design file. */
  | 'left-out'
  /** Is cut to the layer below it, unlike in the design file. */
  | 'clipped'
  /** Is not between two pixels any more. */
  | 'pixels'
  /** Has nothing to see, so it is not saved. */
  | 'empty'
  /** The look of the frame around everything, which a PSD does not have. */
  | 'frame';
export type Notice = {
  kind: NoticeKind;
  /** The name of the layer. */
  layer: string;
  /** Why, when there are several reasons. */
  reason?: string;
};

/** Something that has to be undone before the design can be saved. */
export type Refusal = { layer?: string; text: string };

const TEXTS: Record<NoticeKind, string> = {
  picture: 'Saved as a picture',
  flattened: 'Becomes a plain picture, because its look was changed',
  'text-picture': 'The text becomes a picture and cannot be edited in Photoshop',
  'left-out': 'Deleted together with hidden or empty layers that are only in the PSD',
  clipped: 'Cut to the layer below it in Photoshop',
  pixels: 'Moved to the nearest whole pixel',
  empty: 'Not saved, because there is nothing to see in it',
  frame: 'Not saved: the fill, corners and effects of the frame around the design',
};

export type NoticeGroup = { text: string; layers: string[] };

/** One line for each thing that happens, with the layers it happens to. */
export function groupNotices(notices: readonly Notice[]): NoticeGroup[] {
  const groups = new Map<string, string[]>();
  for (const { kind, layer, reason } of notices) {
    const text = reason ? `${TEXTS[kind]}. ${reason}` : TEXTS[kind];
    groups.set(text, [...(groups.get(text) ?? []), layer]);
  }
  return [...groups].map(([text, layers]) => ({ text, layers }));
}

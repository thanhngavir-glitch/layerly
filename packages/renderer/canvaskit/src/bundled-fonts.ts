import type { FontOptions } from './font-library.js';

/** The fonts that come with the app. Their licences are next to the files. */
const FAMILIES: [family: string, folder: string, weights: number[]][] = [
  ['Inter', 'inter', [300, 400, 500, 600, 700, 800, 900]],
  ['Be Vietnam Pro', 'be-vietnam-pro', [300, 400, 500, 600, 700, 800, 900]],
  ['Noto Sans', 'noto-sans', [400, 500, 600, 700]],
];
const EMOJI = 'Noto Color Emoji';

export const FONT_FAMILIES = FAMILIES.map(([family]) => family);

export const weightsOf = (family: string): number[] =>
  FAMILIES.find(([name]) => name === family)?.[2] ?? [400, 700];

/** `folder` is where the files are, as an address or on the disk. */
export const bundledFonts = (folder: string): FontOptions => ({
  sources: [
    ...FAMILIES.flatMap(([family, name, weights]) =>
      weights.map((weight) => ({ family, weight, url: `${folder}/${name}/${weight}.ttf` })),
    ),
    { family: EMOJI, weight: 400, url: `${folder}/noto-color-emoji/400.ttf` },
  ],
  fallbacks: ['Inter', 'Noto Sans'],
  lastResort: EMOJI,
});

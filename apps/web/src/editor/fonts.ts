import type { FontOptions } from '@design-studio/renderer-canvaskit';

/** The fonts that come with the app. Their licences are next to the files in `public/fonts`. */
const FAMILIES: [family: string, folder: string, weights: number[]][] = [
  ['Inter', 'inter', [300, 400, 500, 600, 700, 800, 900]],
  ['Be Vietnam Pro', 'be-vietnam-pro', [300, 400, 500, 600, 700, 800, 900]],
  ['Noto Sans', 'noto-sans', [400, 500, 600, 700]],
];
const EMOJI = 'Noto Color Emoji';
const WEIGHT_NAMES: Record<number, string> = {
  300: 'Light',
  400: 'Regular',
  500: 'Medium',
  600: 'Semi Bold',
  700: 'Bold',
  800: 'Extra Bold',
  900: 'Black',
};

export const FONT_FAMILIES = FAMILIES.map(([family]) => family);
export const DOCUMENT_FONTS: FontOptions = {
  sources: [
    ...FAMILIES.flatMap(([family, folder, weights]) =>
      weights.map((weight) => ({ family, weight, url: `/fonts/${folder}/${weight}.ttf` })),
    ),
    { family: EMOJI, weight: 400, url: '/fonts/noto-color-emoji/400.ttf' },
  ],
  fallbacks: ['Inter', 'Noto Sans'],
  lastResort: EMOJI,
};

export const weightsOf = (family: string): number[] =>
  FAMILIES.find(([name]) => name === family)?.[2] ?? [400, 700];
export const weightName = (weight: number): string => WEIGHT_NAMES[weight] ?? String(weight);

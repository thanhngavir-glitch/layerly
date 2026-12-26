import { bundledFonts } from '@design-studio/renderer-canvaskit';

export { FONT_FAMILIES, weightsOf } from '@design-studio/renderer-canvaskit';

const WEIGHT_NAMES: Record<number, string> = {
  300: 'Light',
  400: 'Regular',
  500: 'Medium',
  600: 'Semi Bold',
  700: 'Bold',
  800: 'Extra Bold',
  900: 'Black',
};

/** The fonts that come with the app, in `public/fonts`. */
export const DOCUMENT_FONTS = bundledFonts('/fonts');

export const weightName = (weight: number): string => WEIGHT_NAMES[weight] ?? String(weight);

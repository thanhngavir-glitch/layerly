export type ExportScale = 1 | 2 | 3;
export type ExportFormat = 'png' | 'jpg' | 'webp';

/** One picture to make of everything that is exported. */
export type ExportSetting = {
  id: number;
  scale: ExportScale;
  format: ExportFormat;
  /** Stands between the name and the ending of the file. */
  suffix: string;
  /** What shows through where a JPG would be transparent. */
  background: string;
  /** From 1 to 100. PNG does not have it. */
  quality: number;
};

export const EXPORT_SCALES: readonly ExportScale[] = [1, 2, 3];
export const FORMAT_NAMES: Record<ExportFormat, string> = { png: 'PNG', jpg: 'JPG', webp: 'WebP' };

export function defaultSuffix(scale: ExportScale): string {
  return scale === 1 ? '' : `@${scale}x`;
}

/** A new row uses the first size that is not there yet, and otherwise repeats the last row. */
export function addSetting(settings: readonly ExportSetting[]): ExportSetting[] {
  const last = settings.at(-1);
  const scale =
    EXPORT_SCALES.find((each) => settings.every((other) => other.scale !== each)) ??
    last?.scale ??
    1;
  const { format = 'png', background = '#ffffff', quality = 90 } = last ?? {};
  const id = Math.max(0, ...settings.map((setting) => setting.id)) + 1;
  return [...settings, { id, scale, format, suffix: defaultSuffix(scale), background, quality }];
}

/** The suffix follows the size until somebody writes their own. */
export function changeSetting(
  settings: readonly ExportSetting[],
  id: number,
  change: Partial<ExportSetting>,
): ExportSetting[] {
  return settings.map((setting) => {
    if (setting.id !== id) return setting;
    const next = { ...setting, ...change };
    const isDefault = setting.suffix === defaultSuffix(setting.scale);
    if (change.scale && isDefault) next.suffix = defaultSuffix(change.scale);
    return next;
  });
}

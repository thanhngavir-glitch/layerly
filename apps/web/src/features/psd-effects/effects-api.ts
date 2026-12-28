import type { Effect, EffectFile, EffectKind, EffectLook } from '@design-studio/effects';
import { api, send } from '../../app/api.js';

export type EffectChange = { name?: string; look?: Partial<EffectLook> };
export type NewEffect = {
  kind: EffectKind;
  name: string;
  look: Partial<EffectLook>;
  files: Pick<EffectFile, 'role' | 'name' | 'hash'>[];
};

/** Where the files of effects are uploaded. */
export const EFFECT_FILES = '/api/effect-files';
export const effectFileUrl = (hash: string) => `${EFFECT_FILES}/${hash}`;

/** The effects on one PSD, on the server. */
export function effectsApi(psdId: string) {
  const path = `/api/psds/${encodeURIComponent(psdId)}/effects`;
  return {
    list: async () => (await api<{ effects: Effect[] }>(path)).effects,
    add: (effect: NewEffect) => send<Effect>('POST', path, effect),
    change: (id: string, change: EffectChange) => send<Effect>('PATCH', `${path}/${id}`, change),
    remove: (id: string) => send('DELETE', `${path}/${id}`),
    restore: (id: string) => send<Effect>('POST', `${path}/${id}/restore`),
    /** All of them, or only one. */
    exportUrl: (id?: string) => `${path}/export${id ? `?only=${id}` : ''}`,
  };
}
export type EffectsApi = ReturnType<typeof effectsApi>;

import type { planeLinks } from './tables.js';

type PlaneLink = typeof planeLinks.$inferSelect;

/** The version that whoever does the task has. */
export function inUse({ takenVersion, takenAt, replacedVersion, replacedAt }: PlaneLink) {
  if (takenVersion === null || !takenAt) return undefined;
  return replacedAt && replacedAt > takenAt ? replacedVersion! : takenVersion;
}

/** A cancelled task keeps the time it was started, but nobody works on it. */
export const isCancelled = ({ taskStatus }: PlaneLink) => taskStatus?.stateGroup === 'cancelled';

/** The task that is worked on. A PSD may only be linked to the one that comes before it. */
export const workTaskOf = ({ taskId, taskKey, taskName, taskUrl, taskStatus }: PlaneLink) => ({
  id: taskStatus?.id ?? taskId,
  key: taskStatus?.key ?? taskKey,
  name: taskStatus?.name ?? taskName,
  url: taskStatus?.url ?? taskUrl,
});

/**
 * Several links of a PSD can lead to the same task, which counts once. The first link of each
 * group is the one that counts: the one on the task itself, or else the oldest. Expects the
 * oldest first, and leaves out links that Plane has said nothing about.
 */
export function byWorkTask<Link extends PlaneLink>(links: readonly Link[]): Link[][] {
  const groups = new Map<string, Link[]>();
  for (const link of links) {
    if (!link.taskStatus) continue;
    const { id } = workTaskOf(link);
    const key = `${link.psdId} ${id}`;
    const others = groups.get(key) ?? [];
    groups.set(key, link.taskId === id ? [link, ...others] : [...others, link]);
  }
  return [...groups.values()];
}

/** How both apps compare names. */
const compared = (name: string) => name.normalize('NFC').trim().toLowerCase();
/** The user of Plane's automations, which can start a task as well. */
const AUTOMATION = 'plane';

/** Who does the task, and whoever hears of a change when the person with this name sends it. */
export function peopleOf({ taskStatus }: PlaneLink, userName: string) {
  const { assignees = [], startedBy: starter = null } = taskStatus ?? {};
  const startedBy = starter && compared(starter.name) !== AUTOMATION ? [starter] : [];
  // The same rule as in Plane: nobody is told what they wrote.
  const isOther = ({ name }: { name: string }) => compared(name) !== compared(userName);
  const others = assignees.filter(isOther);
  const namesOf = (people: { name: string }[]) => people.map(({ name }) => name);
  return {
    doers: namesOf(assignees.length > 0 ? assignees : startedBy),
    tells: namesOf(others.length > 0 ? others : startedBy.filter(isOther)),
  };
}

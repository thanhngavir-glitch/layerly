import type { Locator } from '@playwright/test';
import type { Person } from './app.js';
import {
  BLUE,
  box,
  card,
  expect,
  expectReady,
  goTo,
  layersAreDrawn,
  openFolder,
  place,
  psd,
  test as base,
  upload,
  type Folder,
} from './psd.js';

/** What the sample people are: the third one leads, the fourth one develops, the fifth one draws. */
export const test = base.extend<{ lead: Person; dev: Person; artist: Person }>({
  lead: async ({ visit }, use) => use(await visit({ signInAs: 3 })),
  dev: async ({ visit }, use) => use(await visit({ signInAs: 4 })),
  artist: async ({ visit }, use) => use(await visit({ signInAs: 5 })),
});

export const pins = ({ page }: Person) =>
  page.getByRole('group', { name: 'Comment pins' }).getByRole('button');
export const items = ({ page }: Person) => page.locator('.comment-item');
export const thread = ({ page }: Person) => page.getByRole('dialog', { name: 'Comment thread' });
export const messages = (person: Person) => thread(person).getByRole('article');
export const composer = ({ page }: Person) => page.getByRole('textbox', { name: 'Add a comment' });
export const button = ({ page }: Person, name: string) =>
  page.getByRole('button', { name, exact: true });
export const tab = ({ page }: Person, name: string | RegExp) => page.getByRole('tab', { name });
export const tool = ({ page }: Person, name: string) =>
  page.getByRole('toolbar', { name: 'Tools' }).getByRole('button', { name, exact: true });
export const chip = (person: Person, name = 'a.psd') =>
  card(person, name).locator('.comment-count');

export async function send(person: Person, text: string): Promise<void> {
  await composer(person).fill(text);
  await person.press('Enter');
  await expect(messages(person)).toContainText(text);
}
export async function reply(person: Person, text: string): Promise<void> {
  const field = thread(person).getByRole('textbox', { name: 'Reply' });
  await field.fill(text);
  await field.press('Enter');
  await expect(field).toHaveValue('');
}
/** Which pixel of the document a pin points at, while the picture has its own size. */
export async function pointOf(person: Person, one: Locator): Promise<number[]> {
  const [mark, canvas] = [(await one.boundingBox())!, (await person.canvas.boundingBox())!];
  const [left, top] = await place(person, 0, 0);
  return [mark.x - canvas.x - left, mark.y + mark.height - canvas.y - top].map(Math.round);
}

export type Version = { id: string; number: number; hash: string; createdAt: string };
export async function stateOf({ page }: Person, { id }: Folder) {
  const { request } = page.context();
  const [file] = (await (await request.get(`/api/projects/${id}/psds`)).json()).psds;
  const versions = (await (await request.get(`/api/psds/${file.id}/versions`)).json()) as Version[];
  const { hash, version, createdAt } = file as Version & { version: number };
  return {
    id: file.id as string,
    file: { hash, version, createdAt },
    versions: versions.map(({ id: versionId, number, hash: content, createdAt: at }) => ({
      ...{ id: versionId, number, content, at },
    })),
  };
}

export const shade = (name: string, blue: number, width = 400) =>
  psd(
    name,
    [box('Only', 0, 0, width, 300, [40, 90, blue, 255]), box('Mark', 90, 90, 40, 40, BLUE)],
    width,
  );
export async function uploaded(person: Person, folder: Folder, name = 'a.psd'): Promise<void> {
  await openFolder(person, folder);
  await upload(person, [shade(name, 230)]);
  await expectReady(person, name);
  await button(person, 'Close uploads').click();
}
/** Somebody who may saves another version, without leaving the page they are on. */
export async function save(person: Person, id: string, content = shade('a.psd', 250)) {
  const { request } = person.page.context();
  const { hash: base } = await (await request.get(`/api/psds/${id}`)).json();
  const stored = await request.post('/api/blobs', {
    headers: { 'content-type': 'application/octet-stream' },
    data: content.buffer,
  });
  const { hash } = await stored.json();
  const saved = await request.post(`/api/psds/${id}/versions`, { data: { hash, base, older: [] } });
  expect(saved.ok()).toBe(true);
}
/** Starts a comment without the page, where another test looks at that. */
export async function started(
  person: Person,
  id: string,
  versionId: string,
  body: string,
  at?: { x: number; y: number },
): Promise<string> {
  const path = `/api/psds/${id}/versions/${versionId}/comments`;
  const answer = await person.page.context().request.post(path, {
    data: { body, mentions: [], ...at },
  });
  expect(answer.status()).toBe(201);
  return (await answer.json()).id;
}
export async function resolved(person: Person, id: string, threadId: string): Promise<void> {
  const path = `/api/psds/${id}/comments/${threadId}`;
  expect((await person.page.context().request.patch(path, { data: { resolved: true } })).ok()).toBe(
    true,
  );
}

export async function open(person: Person, id: string, search = ''): Promise<void> {
  await goTo(person, `/psd/${id}${search}`);
  await layersAreDrawn(person);
}

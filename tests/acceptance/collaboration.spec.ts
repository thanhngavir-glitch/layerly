import { expect, goTo, test } from './app.js';

test('a shape reaches the other person within half a second', async ({ first, second }) => {
  const url = await first.createEmptyFile();
  await second.open(url);
  await expect(second.layers).toHaveCount(0);
  await first.draw('o', [120, 120], [260, 240]);
  await expect.poll(() => second.outline(), { timeout: 500, intervals: [20] }).toEqual(['Ellipse']);
  await second.click([190, 180]);
  for (const label of ['X position', 'Y position', 'Width', 'Height', 'Fill hex'])
    await expect(second.field(label)).toHaveValue(await first.field(label).inputValue());
});

test('both people see one copy of the sample when they open a new file together', async ({
  first,
  second,
}) => {
  const url = await first.createFile();
  await Promise.all([first.open(url), second.open(url)]);
  for (const person of [first, second]) {
    await person.layer('Welcome frame').locator('.layer__twisty').click();
    await expect
      .poll(() => person.outline())
      .toEqual(['Welcome frame', '-Purple ellipse', '-Blue rectangle']);
  }
});

test('shows who is in the file, their cursor and their selection until they leave', async ({
  first,
  second,
}) => {
  const url = await first.createEmptyFile();
  await expect(first.peers).toHaveCount(0);
  await first.draw('r', [100, 100], [200, 200]);
  await first.click([700, 600]);
  const background = await first.colorAt([500, 400]);

  await second.open(url);
  await expect(first.peers).toHaveCount(1);
  await expect(first.peers).toHaveText('D2');
  await expect(second.peers).toHaveText('D1');

  await second.click([150, 150]);
  await second.page.mouse.move(...(await second.at([500, 400])));
  const nearCursor = () => first.colorAt([504, 406]);
  await expect.poll(nearCursor).not.toEqual(background);
  await expect.poll(() => first.colorAt([150, 100])).not.toEqual(await first.colorAt([150, 150]));

  await goTo(second, '/');
  await expect(first.peers).toHaveCount(0);
  await expect.poll(nearCursor).toEqual(background);
});

test('works without a network and sends the changes afterwards', async ({ first, second }) => {
  const url = await first.createEmptyFile();
  await second.open(url);
  await first.page.context().setOffline(true);
  await expect(first.status).toHaveText('Offline', { timeout: 6000 });
  await first.draw('r', [100, 100], [200, 200]);
  expect(await first.outline()).toEqual(['Rectangle']);
  await first.page.context().setOffline(false);
  await expect(first.status).toHaveText('Saved', { timeout: 10_000 });
  await expect.poll(() => second.outline(), { timeout: 10_000 }).toEqual(['Rectangle']);
});

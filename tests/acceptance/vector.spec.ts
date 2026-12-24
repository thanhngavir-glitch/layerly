import { expect, test, type Person } from './app.js';

type At = [number, number];
const toolbar = (person: Person) => person.page.getByRole('toolbar', { name: 'Vector edit tools' });
const tool = (person: Person, name: string) => toolbar(person).getByRole('button', { name, exact: true });

async function drawTriangle(person: Person): Promise<void> {
  await person.canvas.focus();
  await person.press('p');
  await person.click([200, 100]);
  await person.click([300, 300]);
  await person.click([100, 300]);
  await person.click([200, 100]);
}
/** Whether a place is painted in the grey of a new fill. */
const isFilled = async (person: Person, at: At) => {
  const [r, g, b] = await person.colorAt(at);
  return Math.abs(r! - 196) < 4 && r === g && g === b;
};

test('draws a shape with the pen, and both people see it, also after a reload', async ({ first, second }) => {
  const url = await first.createEmptyFile();
  await second.open(url);
  await drawTriangle(first);
  await expect(first.page.getByText('Vector · editing')).toBeVisible();
  await expect(first.layer('Vector')).toBeVisible();
  await tool(first, 'Paint bucket').click();
  await first.click([200, 250]);
  await tool(first, 'Done').click();
  await expect(toolbar(first)).toHaveCount(0);
  await expect(first.page.getByRole('toolbar', { name: 'Tools' })).toBeVisible();
  await expect(first.field('Width')).toHaveValue('200');
  await expect(first.field('Height')).toHaveValue('200');
  for (const person of [first, second]) {
    await expect.poll(() => isFilled(person, [200, 250])).toBe(true);
    expect(await isFilled(person, [110, 150])).toBe(false);
  }
  await expect(first.status).toHaveText('Saved');
  await second.page.reload();
  await second.isReady();
  await expect.poll(() => isFilled(second, [200, 250])).toBe(true);
  // Only the shape itself can be clicked, not the corners of its box.
  await second.click([110, 150]);
  expect(await second.selected()).toEqual([]);
  await second.click([200, 250]);
  expect(await second.selected()).toEqual(['Vector']);
});

test('undoes one point at a time and shows each one to the other person', async ({ first, second }) => {
  const url = await first.createEmptyFile();
  await second.open(url);
  await first.canvas.focus();
  await first.press('p');
  await first.click([100, 100]);
  await first.drag([300, 100], [300, 160]);
  await first.click([300, 300]);
  await second.layer('Vector').click();
  // The curve reaches above the points that it joins.
  await expect(second.field('Height')).toHaveValue('226.67');
  await first.press('ControlOrMeta+z');
  await expect(second.field('Height')).not.toHaveValue('226.67');
  await first.press('ControlOrMeta+z');
  await expect(second.field('Width')).toHaveValue('0');
  await first.press('ControlOrMeta+z');
  await expect(second.layers).toHaveCount(0);
  await first.press('ControlOrMeta+Shift+z');
  await first.press('ControlOrMeta+Shift+z');
  await first.press('ControlOrMeta+Shift+z');
  await second.layer('Vector').click();
  await expect(second.field('Height')).toHaveValue('226.67');
});

test('turns a rectangle into a vector and changes its points', async ({ first, second }) => {
  const url = await first.createEmptyFile();
  await second.open(url);
  await first.draw('r', [100, 100], [300, 300]);
  await first.press('Enter');
  await expect(first.page.getByText('Vector · editing')).toBeVisible();
  await first.drag([300, 100], [400, 100]);
  await expect(first.page.getByText('1 point', { exact: true })).toBeVisible();
  await expect(first.field('Point X')).toHaveValue('300');
  await expect.poll(() => isFilled(second, [330, 120])).toBe(true);
  await first.fill('Point X', '100');
  await expect.poll(() => isFilled(second, [280, 120])).toBe(false);
  await first.page.getByRole('button', { name: /^Mirroring:/ }).click();
  await first.page.getByRole('menuitemcheckbox', { name: 'Mirror angle and length' }).click();
  await expect(first.page.getByRole('button', { name: 'Mirroring: Mirror angle and length' })).toBeVisible();
  await first.press('Escape');
  await expect(toolbar(first)).toHaveCount(0);
  await expect(first.layer('Rectangle')).toBeVisible();
  await first.press('ControlOrMeta+z');
  await first.press('ControlOrMeta+z');
  await first.press('ControlOrMeta+z');
  await expect(first.field('Corner radius')).toBeVisible();
  await expect.poll(() => isFilled(second, [280, 120])).toBe(true);
});

test('draws by hand with the pencil', async ({ first, second }) => {
  const url = await first.createEmptyFile();
  await second.open(url);
  await first.canvas.focus();
  await first.press('Shift+p');
  const { mouse } = first.page;
  await mouse.move(...(await first.at([100, 200])));
  await mouse.down();
  for (let x = 100; x <= 400; x += 10)
    await mouse.move(...(await first.at([x, 200 + Math.sin(x / 40) * 60])));
  await mouse.up();
  await expect(second.layer('Vector')).toBeVisible();
  await first.press('Escape');
  await first.layer('Vector').click();
  expect(Number(await first.field('Width').inputValue())).toBeCloseTo(300, -1);
  await first.canvas.focus();
  await first.press('Enter');
  await first.press('ControlOrMeta+a');
  const count = first.page.locator('.badge', { hasText: 'points' });
  expect(Number.parseInt((await count.textContent())!, 10)).toBeLessThan(12);
});

test('branches a line and empties one of its areas', async ({ first }) => {
  await first.createEmptyFile();
  await first.draw('r', [100, 100], [300, 300]);
  await first.press('Enter');
  await first.press('p');
  await first.click([100, 100]);
  await first.click([300, 300]);
  await first.press('b');
  await first.click([250, 150]);
  await first.press('Enter');
  await first.press('Escape');
  await expect.poll(() => isFilled(first, [250, 150])).toBe(false);
  expect(await isFilled(first, [150, 250])).toBe(true);
});

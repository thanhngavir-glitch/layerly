import { expect, goTo, test, type Person } from './app.js';

const tool = ({ page }: Person, name: string) =>
  page.getByRole('toolbar', { name: 'Tools' }).getByRole('button', { name, exact: true });
const isChosen = (person: Person, name: string) =>
  expect(tool(person, name)).toHaveAttribute('aria-pressed', 'true');

/** Draws three, each starting on top of the one before, and takes them back one by one. */
async function drawThree(person: Person, name: string): Promise<void> {
  const names = [name, `${name} 2`, `${name} 3`];
  for (const [at, layer] of names.entries()) {
    const start = 100 + at * 60;
    await person.drag([start, start], [start + 100, start + 100]);
    await expect(person.layers).toHaveCount(at + 1);
    expect(await person.selected()).toContain(layer);
    await isChosen(person, name);
  }
  // Nothing that was there has moved, and the panel shows the last one.
  await expect(person.field('Width')).toHaveValue('100');
  await expect(person.field('X position')).toBeEditable();
  for (const left of [2, 1, 0]) {
    await person.press('ControlOrMeta+z');
    await expect(person.layers).toHaveCount(left);
  }
  await isChosen(person, name);
}

const preference = 'Keep tool selected after use';
async function openPreferences({ page }: Person): Promise<void> {
  await page.getByRole('button', { name: 'Main menu' }).click();
  await page.getByRole('menuitem', { name: 'Preferences' }).click();
}

test('a preference keeps the tool, for one person on this computer', async ({ first }) => {
  const { page } = first;
  const url = await first.createEmptyFile();
  await first.draw('r', [100, 100], [200, 200]);
  await isChosen(first, 'Move');
  await first.press('Delete');

  await openPreferences(first);
  const entry = page.getByRole('menuitemcheckbox', { name: preference });
  await expect(entry).toHaveAttribute('aria-checked', 'false');
  await entry.click();
  await first.press('r');
  await drawThree(first, 'Rectangle');
  await first.press('Escape');
  await isChosen(first, 'Move');
  await first.press('o');
  await drawThree(first, 'Ellipse');
  await first.press('v');
  await isChosen(first, 'Move');

  // It is still on after a reload, and can be switched off by name.
  await first.open(url);
  await openPreferences(first);
  await expect(entry).toHaveAttribute('aria-checked', 'true');
  await first.press('Escape');
  await first.press('Escape');
  await first.canvas.focus();
  await first.press('ControlOrMeta+k');
  await page.getByRole('combobox', { name: 'Search actions and tools' }).fill('keep tool');
  const action = page.getByRole('option', { name: preference });
  await expect(action).toContainText('On');
  await first.press('Enter');
  await expect(action).toHaveCount(0);
  await first.draw('r', [100, 100], [200, 200]);
  await isChosen(first, 'Move');

  // Somebody else who signs in here has settings of their own.
  await openPreferences(first);
  await entry.click();
  await goTo({ page }, '/files');
  await page.getByRole('button', { name: /^Your account/ }).click();
  await page.getByRole('menuitem', { name: 'Log out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await goTo({ page }, '/?as=2');
  await expect(page.getByRole('button', { name: 'Create', exact: true })).toBeVisible();
  await first.open(url);
  await openPreferences(first);
  await expect(entry).toHaveAttribute('aria-checked', 'false');
});

test('a double click on a tool keeps it until another one is chosen', async ({ first }) => {
  await first.createEmptyFile();
  const rectangle = tool(first, 'Rectangle');
  const tip = first.page.getByRole('tooltip');
  await rectangle.hover();
  await expect(tip).toContainText('Double-click to keep it selected');
  await rectangle.dblclick();
  await expect(rectangle).toHaveClass(/is-locked/);
  await first.canvas.hover();
  await rectangle.hover();
  await expect(tip).toContainText('Stays selected until you press V or Esc');
  await drawThree(first, 'Rectangle');
  await expect(rectangle).toHaveClass(/is-locked/);

  await first.press('Escape');
  await isChosen(first, 'Move');
  await expect(rectangle).not.toHaveClass(/is-locked/);
  // Choosing it once draws one.
  await rectangle.click();
  await first.drag([100, 100], [200, 200]);
  await isChosen(first, 'Move');

  await tool(first, 'Frame').dblclick();
  await first.press('o');
  await first.drag([300, 100], [400, 200]);
  await isChosen(first, 'Move');
  await tool(first, 'Text').dblclick();
  await expect(tool(first, 'Text')).not.toHaveClass(/is-locked/);
});

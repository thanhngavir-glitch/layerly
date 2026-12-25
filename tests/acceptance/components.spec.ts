import { readFile } from 'node:fs/promises';
import { PNG } from 'pngjs';
import { expect, test, type Person } from './app.js';

type Point = [number, number];
const RED = [230, 57, 70];
const GREEN = [42, 157, 143];

const instancePanel = (person: Person) => person.page.getByRole('region', { name: 'Instance' });
const changes = (person: Person) => person.page.getByRole('list', { name: 'Changes' });
const asset = (person: Person, name: string) =>
  person.page
    .getByRole('region', { name: 'Components in this file' })
    .getByRole('button', { name, exact: true });
const toast = (person: Person) => person.page.locator('.toast-host');
const menuItem = (person: Person, name: string) =>
  person.page.getByRole('menuitem', { name: new RegExp(`^${name}`) });
const hex = (color: number[]) =>
  color.map((part) => part.toString(16).padStart(2, '0')).join('').toUpperCase();

async function show(person: Person, view: 'File' | 'Assets'): Promise<void> {
  await person.page.getByRole('button', { name: view, exact: true }).click();
}
async function open(person: Person, name: string): Promise<void> {
  await person.layer(name).first().locator('.layer__twisty').click();
}
async function rename(person: Person, from: string, to: string): Promise<void> {
  await person.layer(from).dblclick();
  await person.page.getByLabel('Layer name').fill(to);
  await person.press('Enter');
  await expect(person.layer(to)).toBeVisible();
}
/** Waits, because the canvas is drawn a moment after the change. */
const expectColor = (person: Person, at: Point, color: number[]) =>
  expect.poll(() => person.colorAt(at)).toEqual(color);
/** Leaves nothing selected, so that no handle and no cursor of others covers what is looked at. */
async function clearSelection(person: Person): Promise<void> {
  await person.page.mouse.move(...(await person.at([700, 650])));
  await person.canvas.focus();
  await person.press('Escape');
  await person.press('Escape');
  await expect(person.page.getByRole('region', { name: 'Page', exact: true })).toBeVisible();
}

/** Draws a red button of 160 by 60 at 100, 100, with its text in the middle, as a component. */
async function makeButton(person: Person): Promise<void> {
  await person.draw('r', [100, 100], [260, 160]);
  await person.fill('Fill hex', hex(RED));
  await person.canvas.focus();
  await person.press('t');
  await person.click([150, 120]);
  await person.page.keyboard.type('PLAY');
  await person.press('Escape');
  await person.press('ControlOrMeta+a');
  await person.press('ControlOrMeta+Alt+k');
  await expect(person.layer('Component')).toHaveCount(1);
  await rename(person, 'Component', 'Button');
}
/** Holds Alt while dragging, which leaves the original where it is. */
async function dragCopy(person: Person, from: Point, to: Point): Promise<void> {
  await person.page.keyboard.down('Alt');
  await person.drag(from, to);
  await person.page.keyboard.up('Alt');
}

test('a component is used in many places and changes in all of them', async ({ first }) => {
  await first.createEmptyFile();
  await makeButton(first);
  await dragCopy(first, [110, 110], [110, 310]);
  await expect(instancePanel(first)).toContainText('Button');
  await expect(first.field('Y position')).toHaveValue('300');

  await show(first, 'Assets');
  await expect(asset(first, 'Button').locator('img')).toBeVisible();
  await asset(first, 'Button').dragTo(first.canvas, { targetPosition: { x: 500, y: 130 } });
  await expect(first.field('X position')).toHaveValue('420');
  await asset(first, 'Button').click();
  await first.fill('X position', '420');
  await first.fill('Y position', '300');
  await show(first, 'File');
  await expect.poll(() => first.outline()).toEqual(['Button', 'Button', 'Button', 'Button']);

  await first.click([110, 110], { keys: ['ControlOrMeta'] });
  await expect.poll(() => first.selected()).toEqual(['Rectangle']);
  await first.fill('Fill hex', hex(GREEN));
  await clearSelection(first);
  for (const at of [[110, 110], [110, 310], [430, 110], [430, 310]] as Point[])
    await expectColor(first, at, GREEN);
  await first.press('ControlOrMeta+z');
  await expectColor(first, [430, 310], RED);
  await first.press('ControlOrMeta+Shift+z');
  await expectColor(first, [430, 310], GREEN);

  await expect(first.status).toHaveText('Saved');
  await first.page.reload();
  await first.isReady();
  await expectColor(first, [430, 310], GREEN);
});

test('an instance keeps its own words and colours until they are reset', async ({ first }) => {
  await first.createEmptyFile();
  await makeButton(first);
  await dragCopy(first, [110, 110], [110, 310]);
  await clearSelection(first);

  // A double click goes into the instance, and another one into the text.
  await first.page.mouse.dblclick(...(await first.at([165, 320])));
  await expect.poll(() => first.selected()).toEqual(['PLAY']);
  await first.page.mouse.dblclick(...(await first.at([165, 320])));
  await first.press('ControlOrMeta+a');
  await first.page.keyboard.type('SHOP');
  await first.press('Escape');
  await first.click([110, 310], { keys: ['ControlOrMeta'] });
  await first.fill('Fill hex', hex(GREEN));
  await expect(changes(first)).toContainText('Fill');
  await expect(first.field('X position')).toHaveCount(0);

  // The component changes in every other way: names, order and another colour.
  await clearSelection(first);
  await expect.poll(() => first.outline()).toEqual(['Button', '-PLAY', '-Rectangle', 'Button']);
  await first.layer('Button').last().locator('.layer__twisty').click();
  await first.layer('Rectangle').last().click();
  await expect(first.field('X position')).toHaveCount(1);
  await first.layer('Rectangle').last().dblclick();
  await first.page.getByLabel('Layer name').fill('Plate');
  await first.press('Enter');
  await first.press(']');
  await first.press('[');
  await first.fill('Fill hex', '3366CC');
  await expectColor(first, [110, 110], [0x33, 0x66, 0xcc]);
  await expectColor(first, [110, 310], GREEN);
  await first.layer('Button').first().click();
  await expect(changes(first)).toContainText('PLAY');
  await expect(changes(first)).toContainText('Plate');

  await changes(first).getByRole('button', { name: 'Reset fill of Plate' }).click();
  await clearSelection(first);
  await expectColor(first, [110, 310], [0x33, 0x66, 0xcc]);
  await first.click([110, 310]);
  await expect(changes(first).getByRole('listitem')).toHaveCount(1);
  await first.click([110, 310], { button: 'right' });
  await menuItem(first, 'Reset all changes').click();
  await expect(changes(first)).toHaveCount(0);
});

test('layers inside of an instance can be hidden but not taken out or added', async ({ first }) => {
  await first.createEmptyFile();
  await makeButton(first);
  await dragCopy(first, [110, 110], [110, 310]);
  await first.draw('o', [500, 100], [560, 160]);
  await open(first, 'Button');
  const before = await first.outline();
  expect(before).toEqual(['Ellipse', 'Button', '-PLAY', '-Rectangle', 'Button']);

  await first.layer('Ellipse').dragTo(first.layer('Rectangle'));
  await first.layer('Rectangle').dragTo(first.layer('Ellipse'));
  expect(await first.outline()).toEqual(before);
  await first.layer('Rectangle').click();
  await first.press('Delete');
  expect(await first.outline()).toEqual(before);
  await expect(first.layer('Rectangle')).toHaveClass(/is-hidden/);
  await first.press('ControlOrMeta+z');
  await expect(first.layer('Rectangle')).not.toHaveClass(/is-hidden/);
});

test('goes to the main component, swaps and detaches', async ({ first }) => {
  await first.createEmptyFile();
  await makeButton(first);
  await first.draw('o', [100, 250], [160, 310]);
  await first.fill('Fill hex', hex(GREEN));
  await first.canvas.focus();
  await first.press('ControlOrMeta+Alt+k');
  await rename(first, 'Ellipse', 'Coin');
  await dragCopy(first, [110, 110], [410, 110]);
  await first.press('ControlOrMeta+c');
  await first.page.getByRole('button', { name: 'Add new page' }).click();
  await first.canvas.focus();
  await first.press('ControlOrMeta+v');
  await expect.poll(() => first.outline()).toEqual(['Button']);

  await instancePanel(first).getByRole('button', { name: 'Swap instance: Button' }).click();
  const picker = first.page.getByRole('dialog', { name: 'Swap instance' });
  await picker.getByLabel('Search components').fill('coi');
  await picker.getByRole('button', { name: 'Coin', exact: true }).click();
  await expect(instancePanel(first)).toContainText('Coin');

  await instancePanel(first).getByRole('button', { name: 'Go to main component' }).click();
  await expect(first.page.getByRole('option', { selected: true })).toContainText('Page 1');
  expect(await first.selected()).toEqual(['Coin']);
  await first.click([420, 110]);
  await first.press('ControlOrMeta+Alt+b');
  await expect(instancePanel(first)).toHaveCount(0);
  await expect(first.page.locator('.selection-name')).toContainText('Frame');
  await expectColor(first, [420, 115], RED);
});

test('instances outlive their component, which can be restored', async ({ first }) => {
  await first.createEmptyFile();
  await makeButton(first);
  await dragCopy(first, [110, 110], [110, 310]);
  await first.click([110, 110]);
  await first.press('Delete');
  await expect.poll(() => first.outline()).toEqual(['Button']);
  await expectColor(first, [110, 320], RED);
  await first.page.reload();
  await first.isReady();
  await first.click([120, 310]);
  await expect(instancePanel(first)).toContainText('The main component was deleted');
  await show(first, 'Assets');
  await expect(asset(first, 'Button')).toHaveCount(0);
  await instancePanel(first).getByRole('button', { name: 'Restore' }).click();
  await expect(asset(first, 'Button')).toHaveCount(1);
  await show(first, 'File');
  await expect.poll(() => first.outline()).toEqual(['Button', 'Button']);
  await expect(instancePanel(first)).not.toContainText('deleted');
});

test('two people change a component and its instance at the same time', async ({ first, second }) => {
  const url = await first.createEmptyFile();
  await makeButton(first);
  await dragCopy(first, [110, 110], [110, 310]);
  await dragCopy(first, [110, 310], [410, 310]);
  await expect(first.status).toHaveText('Saved');
  await second.open(url);
  await clearSelection(first);

  await second.click([110, 310], { keys: ['ControlOrMeta'] });
  await first.click([110, 110], { keys: ['ControlOrMeta'] });
  await Promise.all([first.fill('Fill hex', hex(GREEN)), second.fill('Fill hex', 'FFCC00')]);
  await Promise.all([clearSelection(first), clearSelection(second)]);
  for (const person of [first, second]) {
    await expectColor(person, [110, 110], GREEN);
    await expectColor(person, [410, 310], GREEN);
    await expectColor(person, [110, 310], [255, 204, 0]);
  }

  // One deletes the component while the other one is working with its instance.
  await first.click([110, 110]);
  await first.press('Delete');
  await second.click([420, 310]);
  await expect(instancePanel(second)).toContainText('The main component was deleted');
  await expectColor(second, [420, 320], GREEN);
  await instancePanel(second).getByRole('button', { name: 'Restore' }).click();
  await expect(first.layer('Button')).toHaveCount(3);
});

test('pasted into another file, a component comes along and a lone instance becomes a frame', async ({
  first,
}) => {
  await first.createEmptyFile();
  await makeButton(first);
  await dragCopy(first, [110, 110], [110, 310]);
  await first.press('ControlOrMeta+c');
  await expect(first.status).toHaveText('Saved');
  await first.page.goto('/files');
  await first.createEmptyFile();
  await first.canvas.focus();
  await first.press('ControlOrMeta+v');
  await expect(toast(first)).toContainText('was pasted as a frame');
  await expect(first.page.locator('.selection-name')).toContainText('Frame');
  await expect.poll(() => first.outline()).toEqual(['Button']);
});

test('comments and exported files see what is inside of an instance', async ({ first }) => {
  await first.createEmptyFile();
  await makeButton(first);
  await dragCopy(first, [110, 110], [110, 310]);
  const download = first.page.waitForEvent('download');
  const exporting = first.page.getByRole('region', { name: 'Export' });
  await exporting.getByLabel('Add export setting').click();
  await exporting.getByRole('button', { name: /^Export (?!size|format)/ }).click();
  const png = PNG.sync.read(await readFile((await (await download).path())!));
  expect([png.width, png.height]).toEqual([160, 60]);
  const at = (5 * png.width + 10) * 4;
  expect([...png.data.subarray(at, at + 3)]).toEqual(RED);

  await first.canvas.focus();
  await first.press('c');
  await first.click([130, 330]);
  await first.page.getByRole('textbox', { name: 'Add a comment' }).fill('Lighter?');
  await first.press('Enter');
  await expect(first.page.getByRole('dialog', { name: 'Comment thread' })).toBeVisible();
  await first.press('Escape');
  const pin = first.page.getByRole('group', { name: 'Comment pins' }).getByRole('button');
  const before = (await pin.boundingBox())!;
  await first.canvas.focus();
  await first.press('Escape');
  await first.drag([110, 310], [210, 360]);
  await expect.poll(async () => (await pin.boundingBox())!.x - before.x).toBe(100);
  expect((await pin.boundingBox())!.y - before.y).toBe(50);
});

/** Makes a red and a green state of the button, which end up at y 100 and y 184. */
async function makeStates(person: Person): Promise<void> {
  await makeButton(person);
  await person.page.getByRole('button', { name: 'Add variant', exact: true }).click();
  await person.click([110, 194], { keys: ['ControlOrMeta'] });
  await person.fill('Fill hex', hex(GREEN));
  await person.layer('Button').click();
  await person.fill('Property name', 'State');
  await person.fill('Value Variant 2', 'Pressed');
  await expect
    .poll(async () => (await person.outline()).filter((name) => /^-\w/.test(name)))
    .toEqual(['-State=Pressed', '-State=Default']);
}
async function chooseState(person: Person, state: string): Promise<void> {
  await instancePanel(person).getByRole('button', { name: /^State:/ }).click();
  await person.page.getByRole('menuitemcheckbox', { name: state }).click();
}

test('an instance keeps its words when it changes to another state', async ({ first, second }) => {
  const url = await first.createEmptyFile();
  await makeStates(first);
  await show(first, 'Assets');
  await asset(first, 'Button').dragTo(first.canvas, { targetPosition: { x: 600, y: 130 } });
  await show(first, 'File');
  await clearSelection(first);
  for (let click = 0; click < 2; click += 1)
    await first.page.mouse.dblclick(...(await first.at([585, 120])));
  await first.press('ControlOrMeta+a');
  await first.page.keyboard.type('SHOP');
  await first.press('Escape');
  await clearSelection(first);
  await first.click([530, 110]);
  await expect(changes(first)).toContainText('PLAY');
  await chooseState(first, 'Pressed');
  await expect(changes(first)).toContainText('PLAY');
  await expectColor(first, [530, 110], GREEN);
  await expect(first.status).toHaveText('Saved');

  // Another person gives the state another name and colour while the instance uses it.
  await second.open(url);
  await second.layer('Button').last().click();
  await second.fill('Value Pressed', 'Down');
  await expect(instancePanel(first).getByRole('button', { name: 'State: Down' })).toBeVisible();
  await second.click([110, 194], { keys: ['ControlOrMeta'] });
  await second.fill('Fill hex', '3366CC');
  await expectColor(first, [530, 110], [0x33, 0x66, 0xcc]);
  await chooseState(first, 'Default');
  await expectColor(first, [530, 110], RED);
});

test('components are combined as variants, which stay with their set', async ({ first }) => {
  await first.createEmptyFile();
  await makeButton(first);
  await dragCopy(first, [110, 110], [410, 110]);
  await first.draw('r', [100, 250], [260, 310]);
  await first.canvas.focus();
  await first.press('ControlOrMeta+Alt+k');
  await rename(first, 'Rectangle 2', 'Flat');
  await first.layer('Button').last().click({ modifiers: ['ControlOrMeta'] });
  await first.click([110, 260], { button: 'right' });
  await menuItem(first, 'Combine as variants').click();
  await expect(first.page.getByRole('region', { name: 'Properties' })).toBeVisible();
  await first.click([420, 110]);
  await instancePanel(first).getByRole('button', { name: /^Property 1:/ }).click();
  await expect(first.page.getByRole('menuitemcheckbox')).toHaveText(['Default', 'Flat']);
  await first.press('Escape');

  // A layer that is no component cannot get into the set.
  await first.draw('o', [500, 300], [540, 340]);
  await first.drag([520, 320], [180, 200]);
  await expect.poll(async () => (await first.outline())[0]).toBe('Ellipse');
});

test('a component lets its instances change a text, hide a layer and swap an icon', async ({
  first,
}) => {
  const { page } = first;
  await first.createEmptyFile();
  await makeButton(first);
  const icons = [
    ['Ellipse', 'Coin', 400, GREEN],
    ['Ellipse 2', 'Gem', 500, [0x33, 0x66, 0xcc]],
  ] as const;
  for (const [drawn, name, x, color] of icons) {
    await first.draw('o', [x, 400], [x + 20, 420]);
    await first.fill('Fill hex', hex([...color]));
    await first.canvas.focus();
    await first.press('ControlOrMeta+Alt+k');
    await rename(first, drawn, name);
  }
  await dragCopy(first, [410, 410], [120, 120]);
  await open(first, 'Button');
  await expect.poll(() => first.outline()).toEqual(['Gem', 'Coin', 'Button', '-Coin', '-PLAY', '-Rectangle']);

  const follow = async (place: 'first' | 'last', name: string) => {
    await page.getByRole('button', { name: 'Add component property' }).click();
    await menuItem(first, 'New property')[place]().click();
    const field = page.getByRole('region', { name: 'Component properties' }).getByLabel('Property name');
    await field.last().fill(name);
    await field.last().press('Enter');
  };
  await follow('last', 'Icon');
  await first.layer('PLAY').click();
  await follow('last', 'Label');
  await first.layer('Rectangle').click();
  await follow('first', 'Plate');

  await first.layer('Button').click();
  await dragCopy(first, [110, 110], [110, 310]);
  const label = instancePanel(first).getByRole('textbox', { name: 'Label' });
  await expect(label).toHaveValue('PLAY');
  await label.fill('SHOP');
  await label.press('Enter');
  await open(first, 'Button');
  await expect(changes(first)).toContainText('Label');
  await instancePanel(first).getByRole('button', { name: 'Icon: Coin' }).click();
  const picker = page.getByRole('dialog', { name: 'Icon' });
  await expect(picker.getByRole('button', { name: 'Button', exact: true })).toBeDisabled();
  await picker.getByRole('button', { name: 'Gem', exact: true }).click();
  await expect(instancePanel(first).getByRole('button', { name: 'Icon: Gem' })).toBeVisible();
  await expectColor(first, [120, 320], [0x33, 0x66, 0xcc]);
  await expectColor(first, [120, 120], GREEN);
  await expectColor(first, [250, 350], RED);
  await instancePanel(first).getByRole('switch', { name: 'Plate' }).uncheck();
  await expect.poll(() => first.colorAt([250, 350])).not.toEqual(RED);
  await expectColor(first, [250, 150], RED);
  await first.press('ControlOrMeta+z');
  await expectColor(first, [250, 350], RED);
});

test('layers follow their constraints in an instance of another size', async ({ first }) => {
  await first.createEmptyFile();
  await makeButton(first);
  await dragCopy(first, [110, 110], [110, 310]);
  await first.fill('Width', '300');
  await clearSelection(first);
  await expectColor(first, [390, 350], RED);
  await first.click([110, 110], { keys: ['ControlOrMeta'] });
  await first.page.getByRole('button', { name: 'Horizontal constraint: Left and right' }).click();
  await first.page.getByRole('menuitemcheckbox', { name: 'Left', exact: true }).click();
  await clearSelection(first);
  await expect.poll(() => first.colorAt([390, 350])).not.toEqual(RED);
  await expectColor(first, [250, 350], RED);
  await expectColor(first, [250, 150], RED);
});

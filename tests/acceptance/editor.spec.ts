import { expect, test } from './app.js';

test('draws with every tool, names the layers and keeps them after a reload', async ({ first }) => {
  await first.createEmptyFile();
  await first.draw('r', [80, 80], [180, 150]);
  await expect(first.page.getByText('Corner radius')).toBeVisible();
  await first.draw('o', [220, 80], [320, 150]);
  await first.draw('l', [80, 200], [180, 260]);
  await first.draw('Shift+L', [220, 200], [320, 260]);
  await first.draw('f', [400, 80], [560, 260]);
  await first.draw('Shift+S', [80, 320], [400, 560]);
  for (const [index, shape] of ['Polygon', 'Star'].entries()) {
    await first.page.getByRole('toolbar').getByRole('button', { name: /shape/i }).click();
    await first.page.getByRole('menu').getByText(shape, { exact: true }).click();
    await first.drag([600 + index * 120, 320], [700 + index * 120, 420]);
  }
  const names = ['Star', 'Polygon', 'Section', 'Frame', 'Arrow', 'Line', 'Ellipse', 'Rectangle'];
  await expect.poll(() => first.outline()).toEqual(names);
  await expect(first.status).toHaveText('Saved');
  await first.page.reload();
  await first.isReady();
  await expect.poll(() => first.outline()).toEqual(names);
});

test('a change made right before a reload is still there', async ({ first }) => {
  await first.createEmptyFile();
  for (let count = 1; count <= 5; count += 1) {
    await first.draw('r', [100, 80 * count], [200, 80 * count + 40]);
    await expect(first.layers).toHaveCount(1);
    await first.page.reload();
    await first.isReady();
    await expect(first.layers).toHaveCount(1);
    await first.press('ControlOrMeta+a');
    await first.press('Delete');
    await expect(first.layers).toHaveCount(0);
    await first.page.reload();
    await first.isReady();
    await expect(first.layers).toHaveCount(0);
  }
});

test('a change that the connection did not carry before a reload comes back', async ({
  first,
  second,
}) => {
  let connections = 0;
  let broken = 0;
  await first.page.routeWebSocket(/\/sync$/, (socket) => {
    const number = (connections += 1);
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      const isUpdate = (JSON.parse(String(message)) as { type: string }).type === 'update';
      if (!(isUpdate && number === broken)) server.send(message);
    });
  });
  const url = await first.createEmptyFile();
  await expect(first.status).toHaveText('Saved');
  broken = connections;
  await first.draw('r', [100, 100], [200, 160]);
  await expect.poll(() => first.outline()).toEqual(['Rectangle']);
  await expect(first.status).toHaveText('Saving…');
  await first.page.reload();
  await first.isReady();
  expect(connections).toBeGreaterThan(broken);
  await expect.poll(() => first.outline()).toEqual(['Rectangle']);
  await second.open(url);
  await expect.poll(() => second.outline()).toEqual(['Rectangle']);
});

test('a line is one stroke, and only an arrow has a head', async ({ first }) => {
  await first.createEmptyFile();
  const background = await first.colorAt([700, 600]);
  await first.draw('l', [100, 100], [300, 100]);
  await first.draw('Shift+L', [100, 200], [300, 200]);
  await first.click([700, 600]);
  await first.page.mouse.move(...(await first.at([700, 620])));
  expect(await first.colorAt([200, 100])).not.toEqual(background);
  expect(await first.colorAt([200, 90])).toEqual(background);
  expect(await first.colorsIn([285, 94], 14, 4)).toEqual([background]);
  expect((await first.colorsIn([285, 194], 14, 4)).length).toBeGreaterThan(1);
});

test('starts a new file as Untitled, with sample content and without asking for a name', async ({
  first,
}) => {
  await expect(first.page.getByPlaceholder('New file name')).toHaveCount(0);
  await first.createFile();
  await expect(first.page.locator('.file-head').getByText('Untitled', { exact: true })).toBeVisible();
  await expect(first.layer('Welcome frame')).toHaveCount(1);
});

test('opens the actions with a shortcut and groups the selected layers', async ({ first }) => {
  await first.createFile();
  await first.canvas.focus();
  await first.press('ControlOrMeta+k');
  await expect(first.page.getByPlaceholder('Search actions and tools')).toBeFocused();
  const actions = first.page.getByRole('listbox', { name: 'Actions' }).getByRole('option');
  expect(await actions.count()).toBeGreaterThan(20);
  await expect(actions.filter({ has: first.page.locator('svg.i') })).toHaveCount(
    await actions.count(),
  );
  await first.press('Escape');
  await expect(first.page.getByRole('dialog')).toHaveCount(0);
  await first.press('ControlOrMeta+a');
  await first.press('ControlOrMeta+g');
  await first.layer('Group').locator('.layer__twisty').click();
  expect(await first.outline()).toEqual(['Group', '-Welcome frame']);
  await first.press('ControlOrMeta+z');
  await expect(first.layer('Group')).toHaveCount(0);
});

test('selects what is visible under the pointer', async ({ first }) => {
  await first.createFile();
  await first.click([220, 190]);
  expect(await first.selected()).toEqual(['Blue rectangle']);
  await first.click([200, 420]);
  expect(await first.selected()).toEqual(['Welcome frame']);
  await first.click([800, 700]);
  expect(await first.selected()).toEqual([]);

  await first.draw('o', [760, 480], [900, 620]);
  await first.press('Escape');
  await first.click([764, 484]);
  expect(await first.selected()).toEqual([]);
  await first.click([830, 550]);
  expect(await first.selected()).toEqual(['Ellipse']);
});

test('leaves locked layers alone and offers canvas actions on empty space', async ({ first }) => {
  await first.createFile();
  await first.click([220, 190]);
  const row = first.layer('Blue rectangle');
  await row.hover();
  await row.getByRole('button', { name: 'Lock' }).click();
  await first.press('Escape');
  await first.click([800, 700]);
  await first.click([220, 190]);
  expect(await first.selected()).not.toContain('Blue rectangle');
  await first.click([780, 700], { button: 'right' });
  const menu = first.page.getByRole('menu');
  await expect(menu).toContainText('Paste here');
  await expect(menu).toContainText('Select all');
  await expect(menu).not.toContainText('Bring to front');
  await first.press('Escape');
  await expect(menu).toHaveCount(0);
});

test('opens the menu of a layer at the pointer and closes it with a click outside', async ({
  first,
}) => {
  await first.createFile();
  await first.click([220, 190], { button: 'right' });
  const menu = first.page.getByRole('menu');
  for (const name of [
    'Copy',
    'Paste here',
    'Bring to front',
    'Send to back',
    'Group selection',
    'Frame selection',
    'Ungroup',
    'Rename',
    'Hide',
    'Lock',
    'Flip horizontal',
    'Flip vertical',
    'Delete',
  ])
    await expect(menu.getByText(name, { exact: true })).toBeVisible();
  const [x, y] = await first.at([220, 190]);
  const box = (await menu.boundingBox())!;
  expect(Math.abs(box.x - x)).toBeLessThan(12);
  expect(Math.abs(box.y - y)).toBeLessThan(12);
  await first.click([800, 750]);
  await expect(menu).toHaveCount(0);
});

test('a new frame is white, carries its name and cuts off what sticks out', async ({ first }) => {
  await first.createEmptyFile();
  const background = await first.colorAt([700, 600]);
  await first.draw('f', [200, 200], [400, 400]);
  await first.click([700, 600]);
  expect(await first.colorAt([300, 300])).toEqual([255, 255, 255]);
  expect((await first.colorsIn([200, 180], 40, 18)).length).toBeGreaterThan(1);

  await first.draw('r', [350, 350], [480, 380]);
  expect(await first.outline()).toEqual(['Frame', '-Rectangle']);
  await first.press('Escape');
  await first.press('Escape');
  await first.click([700, 600]);
  expect(await first.colorAt([375, 365])).not.toEqual([255, 255, 255]);
  expect(await first.colorAt([440, 365])).toEqual(background);
  await first.click([300, 195]);
  await first.click([230, 230]);
  await first.page.getByLabel('Clip content').uncheck();
  await first.click([700, 600]);
  await expect.poll(() => first.colorAt([440, 365])).not.toEqual(background);
});

test('dragging a layer out of its frame keeps its place on the canvas', async ({ first }) => {
  await first.createEmptyFile();
  await first.draw('f', [100, 100], [400, 400]);
  await first.draw('r', [150, 150], [250, 230]);
  await expect(first.field('X position')).toHaveValue('50');
  await first.drag([200, 190], [600, 490]);
  expect(await first.outline()).toEqual(['Rectangle', 'Frame']);
  await expect(first.field('X position')).toHaveValue('550');
  await expect(first.field('Y position')).toHaveValue('450');
});

test('reorders and nests layers by dragging rows', async ({ first }) => {
  await first.createEmptyFile();
  await first.draw('f', [100, 100], [300, 300]);
  await first.draw('r', [400, 100], [500, 200]);
  await first.draw('o', [400, 300], [500, 400]);
  expect(await first.outline()).toEqual(['Ellipse', 'Rectangle', 'Frame']);
  await first.layer('Rectangle').dragTo(first.layer('Frame'));
  await expect.poll(() => first.outline()).toEqual(['Ellipse', 'Frame', '-Rectangle']);
  await first.layer('Frame').dragTo(first.layer('Ellipse'), { targetPosition: { x: 80, y: 2 } });
  await expect.poll(() => first.outline()).toEqual(['Frame', '-Rectangle', 'Ellipse']);
});

test('edits numbers in the design panel with expressions, locks and scrubbing', async ({
  first,
}) => {
  await first.createEmptyFile();
  await first.draw('r', [100, 100], [300, 200]);
  await first.fill('X position', '10*4+2');
  await expect(first.field('X position')).toHaveValue('42');
  await first.page.getByRole('button', { name: 'Lock aspect ratio' }).click();
  await first.fill('Width', '100');
  await expect(first.field('Height')).toHaveValue('50');
  await first.page.getByRole('button', { name: 'Rotate 90°' }).click();
  await expect(first.field('Rotation')).toHaveValue(/^-?90°$/);

  const label = (await first.field('Opacity').locator('xpath=preceding-sibling::*').boundingBox())!;
  await first.page.mouse.move(label.x + 6, label.y + 6);
  await first.page.mouse.down();
  await first.page.mouse.move(label.x - 34, label.y + 6, { steps: 8 });
  await first.page.mouse.up();
  await expect(first.field('Opacity')).toHaveValue('80%');
  await first.press('ControlOrMeta+z');
  await expect(first.field('Opacity')).toHaveValue('100%');
});

test('changes fill and stroke of the selected layer', async ({ first }) => {
  await first.createEmptyFile();
  await first.draw('r', [100, 100], [300, 200]);
  await first.fill('Fill hex', '00AA55');
  await first.page.getByRole('button', { name: 'Add stroke' }).click();
  await first.fill('Stroke hex', 'FF0000');
  await first.fill('Stroke weight', '8');
  await first.click([700, 600]);
  await expect.poll(() => first.colorAt([200, 150])).toEqual([0, 170, 85]);
  await expect.poll(() => first.colorAt([200, 104])).toEqual([255, 0, 0]);
});

test('keeps the pages of a file apart', async ({ first }) => {
  await first.createFile();
  await first.page.getByRole('button', { name: 'Add new page' }).click();
  await expect(first.layers).toHaveCount(0);
  await first.draw('r', [100, 100], [200, 200]);
  expect(await first.outline()).toEqual(['Rectangle']);
  await first.page.getByRole('option', { name: 'Page 1' }).click();
  await expect(first.layer('Rectangle')).toHaveCount(0);
  await expect(first.layer('Welcome frame')).toHaveCount(1);
});

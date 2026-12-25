import type { Person } from './app.js';
import { expect, openInViewer, psd, test } from './psd.js';

const NOTCH = Math.exp(0.15);
const percent = async ({ page }: Person) =>
  Number.parseInt(await page.getByRole('button', { name: /^Zoom/ }).innerText(), 10);
/** The zoom is shown without decimals. */
const isAt = (person: Person, zoom: number) =>
  expect
    .poll(async () => Math.abs((await percent(person)) - zoom * 100), { timeout: 3000 })
    .toBeLessThanOrEqual(1);

/** Turns the wheel over the canvas, with a key held. */
async function wheel(person: Person, deltas: number[], key?: string): Promise<void> {
  if (key) await person.page.keyboard.down(key);
  for (const delta of deltas) await person.page.mouse.wheel(0, delta);
  if (key) await person.page.keyboard.up(key);
}

/** Sends what Safari sends for two fingers on a trackpad. */
const pinch = (person: Person, scales: number[]) =>
  person.canvas.evaluate((canvas, scales) => {
    const { left, top, width, height } = canvas.getBoundingClientRect();
    const send = (type: string, scale: number) => {
      const event = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: left + width / 2,
        clientY: top + height / 2,
      });
      Object.defineProperty(event, 'scale', { value: scale });
      return canvas.dispatchEvent(event);
    };
    send('gesturestart', 1);
    const isLeftToBrowser = scales.map((scale) => send('gesturechange', scale));
    send('gestureend', scales.at(-1)!);
    return isLeftToBrowser;
  }, scales);

/** The same everywhere: a notch of a mouse is a small step, and fingers are followed. */
async function zoomsGently(person: Person): Promise<void> {
  const reset = async () => {
    await person.canvas.focus();
    await person.press('ControlOrMeta+0');
    await isAt(person, 1);
  };
  await reset();
  await person.canvas.hover();
  for (const notch of [100, 120]) {
    await wheel(person, [-notch], 'Meta');
    await isAt(person, NOTCH);
    await reset();
    await wheel(person, [notch], 'Meta');
    await isAt(person, 1 / NOTCH);
    await reset();
  }

  // Browsers report pinching as Ctrl and many small steps.
  let zoom = 1;
  for (let step = 0; step < 5; step += 1) {
    await wheel(person, [-4, -4], 'Control');
    zoom *= Math.exp(8 * 0.008);
    await isAt(person, zoom);
  }
  await wheel(person, Array<number>(10).fill(4), 'Control');
  await isAt(person, 1);

  expect(await pinch(person, [1.1, 1.25, 1.5])).toEqual([false, false, false]);
  await isAt(person, 1.5);
  await pinch(person, [0.8, 0.5]);
  await isAt(person, 0.75);
  await reset();
}

test('the canvas zooms gently with a mouse and follows the fingers', async ({ first }) => {
  await first.createEmptyFile();
  await zoomsGently(first);

  // The wheel alone moves the canvas until the setting says otherwise.
  await first.canvas.hover();
  await wheel(first, [-120]);
  await isAt(first, 1);
  await first.page.getByRole('button', { name: 'Main menu' }).click();
  await first.page.getByRole('menuitem', { name: 'Preferences' }).click();
  await first.page.getByRole('menuitemcheckbox', { name: 'Zoom with scroll wheel' }).click();
  await zoomsGently(first);
  await first.canvas.hover();
  await wheel(first, [-100]);
  await isAt(first, NOTCH);
  await wheel(first, [100]);
  await isAt(first, 1);
});

test('a Photoshop file zooms in the same way', async ({ first, folder }) => {
  await openInViewer(first, folder, psd('zoom.psd'));
  await zoomsGently(first);
  await first.canvas.hover();
  await wheel(first, [-120]);
  await isAt(first, 1);
});

import { expect, test, type Person } from './app.js';

const SENTENCE = 'Người Việt ưu tiên chất lượng';

async function startText(person: Person, at: [number, number]) {
  await person.canvas.focus();
  await person.press('t');
  await person.click(at);
  await expect(field(person)).toBeFocused();
}
const field = (person: Person) => person.page.getByLabel('Text content');

/** Colours that differ clearly from the background, which tells whether something is written. */
async function isWritten(person: Person, at: [number, number], width: number, height: number) {
  const colors = await person.colorsIn(at, width, height);
  return colors.length > 5;
}

test('types Vietnamese on the canvas, and both people see it, also after a reload', async ({
  first,
  second,
}) => {
  const url = await first.createEmptyFile();
  await second.open(url);
  await startText(first, [100, 100]);
  await first.page.keyboard.insertText(SENTENCE);
  await expect(field(first)).toHaveValue(SENTENCE);
  await first.press('Escape');
  await expect(first.layer(SENTENCE)).toBeVisible();
  await expect(field(first)).toHaveCount(0);
  const width = Number(await first.field('Width').inputValue());
  expect(width).toBeGreaterThan(180);
  await expect(first.field('Height')).toHaveValue('19');
  await first.press('Escape');
  for (const person of [first, second]) {
    await expect(person.layer(SENTENCE)).toBeVisible();
    await expect.poll(() => isWritten(person, [100, 92], 200, 16)).toBe(true);
  }
  await expect(first.status).toHaveText('Saved');
  await second.page.reload();
  await second.isReady();
  await expect.poll(() => isWritten(second, [100, 92], 200, 16)).toBe(true);
  await second.layer(SENTENCE).click();
  await expect(second.field('Width')).toHaveValue(String(width));
});

test('accepts the ways in which Vietnamese is typed', async ({ first }) => {
  await first.createEmptyFile();
  await startText(first, [100, 100]);
  // Tools such as Unikey erase what they want to change and write it again.
  await first.page.keyboard.type('nguo');
  await first.press('Backspace');
  await first.press('Backspace');
  await first.page.keyboard.insertText('ươ');
  await first.page.keyboard.type('i ');
  await expect(field(first)).toHaveValue('ngươi ');
  // An input method of the system changes the text while it is being composed.
  await field(first).evaluate((element: HTMLTextAreaElement) => {
    const steps = ['v', 'vi', 'viê', 'việ', 'việt'];
    const start = element.value.length;
    element.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    for (const data of steps) {
      element.dispatchEvent(new CompositionEvent('compositionupdate', { bubbles: true, data }));
      element.setRangeText(data, start, element.value.length, 'end');
      element.dispatchEvent(
        new InputEvent('input', { bubbles: true, data, inputType: 'insertCompositionText', isComposing: true }),
      );
    }
    element.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'việt' }));
  });
  await first.page.keyboard.type('!');
  await expect(field(first)).toHaveValue('ngươi việt!');
  await first.press('Escape');
  await expect(first.layer('ngươi việt!')).toBeVisible();
});

test('two people write in the same text at the same time', async ({ first, second }) => {
  const url = await first.createEmptyFile();
  await second.open(url);
  await startText(first, [100, 100]);
  await first.page.keyboard.insertText('giữa');
  await first.press('Escape');
  await second.layer('giữa').click();
  await second.canvas.focus();
  await second.press('Enter');
  await second.press('ArrowRight');
  await first.canvas.focus();
  await first.press('Enter');
  await first.press('ArrowLeft');
  await Promise.all([
    first.page.keyboard.type('trước ', { delay: 30 }),
    second.page.keyboard.type(' sau', { delay: 30 }),
  ]);
  for (const person of [first, second])
    await expect(field(person)).toHaveValue('trước giữa sau');
  await second.press('Escape');
  await expect(field(first)).toHaveValue('trước giữa sau');
});

test('moves the caret, selects and copies with the keyboard and the mouse', async ({ first }) => {
  await first.createEmptyFile();
  await startText(first, [100, 100]);
  await first.page.keyboard.insertText('một hai ba');
  await first.press('Enter');
  await first.page.keyboard.insertText('bốn');
  await first.press('ArrowUp');
  await first.press('Shift+Home');
  await first.page.keyboard.insertText('x');
  await expect(field(first)).toHaveValue(/^x.*\nbốn$/);
  await first.press('ControlOrMeta+z');
  await expect(field(first)).toHaveValue('một hai ba\nbốn');
  await first.press('ControlOrMeta+a');
  await first.press('ControlOrMeta+c');
  await first.press('ArrowRight');
  await first.press('ControlOrMeta+v');
  await expect(field(first)).toHaveValue('một hai ba\nbốnmột hai ba\nbốn');
  await first.press('ControlOrMeta+z');
  await expect(field(first)).toHaveValue('một hai ba\nbốn');
  await first.press('Escape');
  // A click selects the layer, and a double click opens it with the word under the pointer.
  const [x, y] = await first.at([140, 100]);
  await first.page.mouse.dblclick(x, y);
  await expect(field(first)).toBeFocused();
  await first.page.keyboard.insertText('BA');
  await expect(field(first)).toHaveValue(/^một (BA ba|hai BA)\nbốn$/);
  await first.click([600, 500]);
  await expect(field(first)).toHaveCount(0);
});

test('an empty text disappears when it is left', async ({ first }) => {
  await first.createEmptyFile();
  await startText(first, [100, 100]);
  await first.press('Escape');
  await expect(first.layers).toHaveCount(0);
  await startText(first, [100, 100]);
  await first.page.keyboard.type('a');
  await first.press('Backspace');
  await first.click([600, 500]);
  await expect(first.layers).toHaveCount(0);
});

test('styles a whole text and single words', async ({ first, second }) => {
  const url = await first.createEmptyFile();
  await startText(first, [100, 100]);
  await first.page.keyboard.insertText('Chơi ngay');
  await first.press('Escape');
  await first.fill('Font size', '40');
  await expect(first.field('Height')).toHaveValue('48');
  await first.page.getByRole('button', { name: /^Font: / }).click();
  await first.page.getByRole('menu').getByText('Be Vietnam Pro').click();
  await expect(first.page.getByRole('button', { name: 'Font: Be Vietnam Pro' })).toBeVisible();
  const regular = Number(await first.field('Width').inputValue());
  await first.page.getByRole('button', { name: /^Font weight/ }).click();
  await first.page.getByRole('menu').getByText('Bold', { exact: true }).click();
  await expect.poll(async () => Number(await first.field('Width').inputValue())).toBeGreaterThan(regular);
  // Only the first word becomes red.
  await first.canvas.focus();
  await first.press('Enter');
  await first.press('ArrowLeft');
  for (let count = 0; count < 4; count += 1) await first.press('Shift+ArrowRight');
  await first.fill('Fill hex', 'FF0000');
  await first.canvas.focus();
  await first.press('Escape');
  await first.press('Escape');
  await first.press('Escape');
  await second.open(url);
  const isRed = ([r, g, b]: number[]) => r! > 200 && g! < 60 && b! < 60;
  const isBlack = ([r, g, b]: number[]) => r! < 12 && g! < 12 && b! < 12;
  for (const person of [first, second]) {
    await expect.poll(async () => (await person.colorsIn([100, 80], 80, 45)).some(isRed)).toBe(true);
    expect((await person.colorsIn([215, 80], 80, 45)).some(isRed)).toBe(false);
    expect((await person.colorsIn([215, 80], 80, 45)).some(isBlack)).toBe(true);
  }
});

test('switches between growing and fixed boxes and aligns with the keyboard', async ({ first }) => {
  await first.createEmptyFile();
  await first.draw('t', [100, 100], [260, 200]);
  await expect(field(first)).toBeFocused();
  await first.page.keyboard.insertText('Một đoạn văn đủ dài để xuống dòng trong khung');
  await first.press('Escape');
  await expect(first.field('Width')).toHaveValue('160');
  await expect(first.field('Height')).toHaveValue('100');
  const mode = (name: string) => first.page.getByRole('button', { name, exact: true });
  await expect(mode('Fixed size')).toHaveAttribute('aria-pressed', 'true');
  await mode('Auto height').click();
  await expect(first.field('Height')).toHaveValue('57');
  await first.canvas.focus();
  await first.press('ControlOrMeta+Alt+r');
  await expect(mode('Text align right')).toHaveAttribute('aria-pressed', 'true');
  await mode('Auto width').click();
  await expect(first.field('Height')).toHaveValue('19');
  await first.fill('Width', '120');
  await expect(mode('Auto height')).toHaveAttribute('aria-pressed', 'true');
});

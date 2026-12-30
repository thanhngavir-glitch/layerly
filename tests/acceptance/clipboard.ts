import type { Person } from './app.js';

/** What another program would get: the text that pasting puts into a plain field. */
export async function pasted({ page }: Person): Promise<string> {
  await page.evaluate(() => {
    const field = document.createElement('textarea');
    field.id = 'other-program';
    field.style.cssText = 'position:fixed;top:0;left:0;z-index:9999';
    document.body.append(field);
    field.focus();
  });
  await page.keyboard.press('ControlOrMeta+v');
  const field = page.locator('#other-program');
  // Without any text the field stays empty, so there is nothing to wait for.
  await page.waitForTimeout(150);
  const text = await field.inputValue();
  await field.evaluate((element) => element.remove());
  return text;
}

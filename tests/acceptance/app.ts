import { expect, test as base, type Browser, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';

type Point = [number, number];

/** One person with their own browser session. Coordinates are relative to the canvas. */
export class Person {
  /** Problems that a test causes on purpose. */
  readonly expectedProblems: RegExp[] = [];

  constructor(readonly page: Page) {}

  /** Creates a file in the file list and opens it. */
  async createFile(): Promise<string> {
    await this.page.getByRole('button', { name: 'Create' }).click();
    await this.isReady();
    return this.page.url();
  }

  /** Opens a file and removes the sample content, so that a test starts with an empty page. */
  async createEmptyFile(): Promise<string> {
    const url = await this.createFile();
    await this.canvas.focus();
    await this.press('ControlOrMeta+a');
    await this.press('Delete');
    await expect(this.layers).toHaveCount(0);
    return url;
  }

  async open(url: string): Promise<void> {
    await this.page.goto(url);
    await this.isReady();
  }

  async isReady(): Promise<void> {
    await expect(this.page).toHaveURL(/\/editor\//);
    await expect(this.status).toHaveText('Saved', { timeout: 10_000 });
    await expect(this.page.getByRole('option', { selected: true })).toBeVisible();
  }

  get canvas(): Locator {
    return this.page.getByLabel('Canvas', { exact: true });
  }

  get status(): Locator {
    return this.page.locator('.sync-state');
  }

  get layers(): Locator {
    return this.page.getByTestId('layers-panel').getByRole('treeitem');
  }

  get peers(): Locator {
    return this.page.getByRole('group', { name: 'People in this file' }).locator('.avatar');
  }

  layer(name: string): Locator {
    return this.page.getByTestId('layers-panel').getByRole('treeitem', { name, exact: true });
  }

  selected(): Promise<string[]> {
    return this.page
      .locator('[role=treeitem][aria-selected=true]')
      .evaluateAll((rows) => rows.map((row) => row.getAttribute('aria-label') ?? ''));
  }

  /** Names from top to bottom, with one dash for each level. */
  outline(): Promise<string[]> {
    return this.layers.evaluateAll((rows) =>
      rows.map(
        (row) =>
          '-'.repeat(Number(row.getAttribute('aria-level')) - 1) + row.getAttribute('aria-label'),
      ),
    );
  }

  field(label: string): Locator {
    return this.page.getByTestId('right-panel').getByLabel(label, { exact: true });
  }

  async fill(label: string, value: string): Promise<void> {
    await this.field(label).fill(value);
    await this.field(label).press('Enter');
  }

  press(keys: string): Promise<void> {
    return this.page.keyboard.press(keys);
  }

  async at([x, y]: Point): Promise<Point> {
    const box = (await this.canvas.boundingBox())!;
    return [box.x + x, box.y + y];
  }

  async click(point: Point, options: { button?: 'right'; keys?: string[] } = {}): Promise<void> {
    const { keys = [], button } = options;
    for (const key of keys) await this.page.keyboard.down(key);
    await this.page.mouse.click(...(await this.at(point)), { button });
    for (const key of keys) await this.page.keyboard.up(key);
  }

  async drag(from: Point, to: Point): Promise<void> {
    const { mouse } = this.page;
    await mouse.move(...(await this.at(from)));
    await mouse.down();
    await mouse.move(...(await this.at(to)), { steps: 6 });
    await mouse.up();
  }

  async draw(tool: string, from: Point, to: Point): Promise<void> {
    await this.canvas.focus();
    await this.press(tool);
    await this.drag(from, to);
  }

  /** The colour on the screen at a point of the canvas, as red, green and blue. */
  async colorAt(point: Point): Promise<number[]> {
    return (await this.colorsIn(point, 1, 1))[0]!;
  }

  /** The different colours on the screen in an area of the canvas. */
  async colorsIn(point: Point, width: number, height: number): Promise<number[][]> {
    const [x, y] = await this.at(point);
    const clip = { x: Math.round(x), y: Math.round(y), width, height };
    const { data } = PNG.sync.read(await this.page.screenshot({ clip }));
    const colors = new Map<string, number[]>();
    for (let index = 0; index < data.length; index += 4) {
      const color = [...data.subarray(index, index + 3)];
      colors.set(color.join(), color);
    }
    return [...colors.values()];
  }
}

/** Leaves a page once its fonts are there, because Firefox reports the ones it has to give up. */
export async function goTo({ page }: Pick<Person, 'page'>, path: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.goto(path);
}

type Fixtures = {
  /** Opens a new session. `signInAs` picks one of the sample people. */
  visit: (options?: { signInAs?: number; path?: string }) => Promise<Person>;
  first: Person;
  second: Person;
};

/** Every page fails its test when the browser reports an error or a request goes wrong. */
export const test = base.extend<Fixtures>({
  visit: async ({ browser }, use, testInfo) => {
    const problems: { text: string; page: Page }[] = [];
    const people: Person[] = [];
    const missingThumbnails: { owner: string; problem: string; page: Page }[] = [];
    const sessions: Awaited<ReturnType<Browser['newContext']>>[] = [];
    await use(async ({ signInAs, path = `/?as=${signInAs}` } = {}) => {
      const context = await browser.newContext({
        ...testInfo.project.use,
        ignoreHTTPSErrors: true,
        viewport: { width: 1440, height: 900 },
      });
      sessions.push(context);
      const page = await context.newPage();
      page.on('pageerror', (error) => problems.push({ text: `page error: ${error.message}`, page }));
      page.on('console', (message) => {
        if (message.type() !== 'error') return;
        const { url } = message.location();
        const problem = `console: ${message.text()} (${url})`;
        const owner = /(\/api\/(?:files|psds)\/[\w-]+)\/thumbnail/.exec(url)?.[1];
        if (owner && message.text().includes('404')) missingThumbnails.push({ owner, problem, page });
        else problems.push({ text: problem, page });
      });
      await page.goto(path);
      if (signInAs) await expect(page.getByRole('button', { name: 'Create' })).toBeVisible();
      const person = new Person(page);
      people.push(person);
      return person;
    });
    // Another run may delete its file between the list and the picture. A file that still exists
    // must have the picture its list entry promised.
    for (const { owner, problem, page } of missingThumbnails) {
      const response = await page.context().request.get(owner);
      if (response.status() !== 404) problems.push({ text: problem, page });
    }
    for (const session of sessions) await session.close();
    const isExpected = ({ text, page }: (typeof problems)[number]) =>
      people.some((person) => person.page === page && person.expectedProblems.some((each) => each.test(text)));
    expect(problems.filter((problem) => !isExpected(problem)).map(({ text }) => text)).toEqual([]);
  },
  first: async ({ visit }, use) => {
    const person = await visit({ signInAs: 1 });
    await use(person);
    const id = /\/editor\/([\w-]+)/.exec(person.page.url())?.[1];
    if (!id) return;
    // The editor saves a picture of a file that is open, so leave before deleting it.
    await person.page.goto('about:blank');
    await person.page.context().request.delete(`/api/files/${id}`);
  },
  second: async ({ visit }, use) => use(await visit({ signInAs: 2 })),
});

export { expect };

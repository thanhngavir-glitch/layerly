import { fakePlane, OTHER_TASK_ID, PLANE_KEY } from '../../apps/server/src/tests/fake-plane.js';
import { expect, test, type Person } from './app.js';
import { pasted } from './clipboard.js';
import { openInViewer, psd } from './psd.js';
import { PASSWORD, Share } from './share.js';
import { fakeSso, PRIVATE_KEY } from './vtc-sso.js';

const offsetOf = (project: string) => ['chromium', 'firefox', 'webkit'].indexOf(project);
const UNCONFIRMED = 'Plane has not confirmed this link. Link it again or remove it.';

const section = ({ page }: Person) => page.getByRole('region', { name: 'Plane task' });
const labels = ({ page }: Person) =>
  page.getByRole('group', { name: 'Plane tasks' }).getByRole('link');
const linkButton = (person: Person) =>
  section(person).getByRole('button', { name: 'Link to a Plane task' });
const tasks = (person: Person) => section(person).getByRole('link');
const dialog = ({ page }: Person) =>
  page.getByRole('dialog', { name: /^Link “.+” to a Plane task$/ });
const notice = ({ page }: Person) =>
  page.getByRole('status').filter({ hasText: 'This scene was deleted.' });
const pageRow = ({ page }: Person, name: string) => page.getByRole('option', { name });

async function choose(person: Person, key: string): Promise<void> {
  await dialog(person).getByLabel('Task', { exact: true }).fill(key);
  await dialog(person)
    .getByRole('button', { name: new RegExp(`^${key} `) })
    .click();
}

async function linkTo(person: Person, key: string): Promise<void> {
  await linkButton(person).click();
  await choose(person, key);
  await expect(dialog(person)).toHaveCount(0);
  await expect(section(person).getByRole('link', { name: new RegExp(`^${key} `) })).toBeVisible();
}

/** An empty file with one frame, which stays selected. */
async function frameFile(person: Person): Promise<string> {
  const url = await person.createEmptyFile();
  await person.draw('f', [200, 200], [400, 350]);
  await expect(person.layers).toHaveCount(1);
  return url;
}

/** Where the right edge and the lower edge of the first label are on the canvas. */
async function labelPlace(person: Person): Promise<[number, number]> {
  const canvas = (await person.canvas.boundingBox())!;
  const box = (await labels(person).first().boundingBox())!;
  return [Math.round(box.x + box.width - canvas.x), Math.round(box.y + box.height - canvas.y)];
}

test.describe('links to tasks of Plane', () => {
  let plane: Awaited<ReturnType<typeof fakePlane>>;
  let sso: Awaited<ReturnType<typeof fakeSso>>;
  let share: Share;
  let team: string;

  /** The short link that Plane was given last. */
  const shortLink = () => plane.links.at(-1)!.url;
  const api = async (person: Person, method: 'put' | 'delete', data?: object) => {
    const url = `${team}/api/plugins/plane`;
    const response = await person.page
      .context()
      .request[method](url, { data, headers: { origin: team } });
    expect(response.ok()).toBe(true);
  };
  const connect = (person: Person) =>
    api(person, 'put', { address: plane.address, key: PLANE_KEY });

  type Visit = (options: { path: string }) => Promise<Person>;
  const signedIn = async (visit: Visit, name = 'Anna') => {
    const person = await visit({ path: `${team}/login` });
    await person.page.getByLabel('Email').fill(`${name.toLowerCase()}@example.com`);
    await person.page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await person.page.getByRole('button', { name: 'Log in' }).click();
    await expect(person.page).toHaveURL(`${team}/files`);
    return person;
  };

  test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(150_000);
    const offset = offsetOf(testInfo.project.name);
    plane = await fakePlane();
    sso = await fakeSso();
    share = new Share(4501 + offset, 5601 + offset, {
      PLUGIN_KEY_SECRET: 'ab'.repeat(32),
      VTC_SSO_BASE_URL: sso.address,
      VTC_SSO_SERVICE_ID: 'made-up-service',
      VTC_SSO_PRIVATE_KEY: PRIVATE_KEY,
    });
    const started = await share.start();
    team = started.team;
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    for (const name of ['Binh', 'Anna']) {
      const response = await context.request.post(`${team}/api/auth/signup`, {
        data: {
          name,
          email: `${name.toLowerCase()}@example.com`,
          password: PASSWORD,
          code: started.code,
        },
        headers: { origin: team },
      });
      expect(response.ok()).toBe(true);
      // The first person is the admin.
      if (name !== 'Binh') continue;
      const connected = await context.request.put(`${team}/api/plugins/plane`, {
        data: { address: plane.address, key: PLANE_KEY },
        headers: { origin: team },
      });
      expect(connected.ok()).toBe(true);
    }
    await context.close();
  });
  test.afterAll(async () => {
    share?.remove();
    await sso?.close();
    await plane?.close();
  });
  test.beforeEach(() => {
    plane.members = ['Anna', 'Binh', 'sso.person'];
    plane.script = [];
    plane.links.length = 0;
    sso.person = { userId: '10482', email: 'sso.person@example.com' };
  });

  test('a linked frame shows the key in the section and above it, also for others', async ({
    visit,
  }) => {
    const anna = await signedIn(visit);
    const url = await frameFile(anna);
    await expect(section(anna)).toBeVisible();
    await expect(labels(anna)).toHaveCount(0);

    // The dialog closes with Escape and gives the focus back.
    // By keyboard, because Safari does not focus a button that is clicked.
    await linkButton(anna).press('Enter');
    await expect(dialog(anna).getByLabel('Project')).toContainText('Dự án mẫu (EX)');
    await expect(dialog(anna).getByLabel('Task', { exact: true })).toBeFocused();
    await anna.press('Escape');
    await expect(dialog(anna)).toHaveCount(0);
    await expect(linkButton(anna)).toBeFocused();

    await linkButton(anna).click();
    await dialog(anna).getByLabel('Task', { exact: true }).fill('nothing like it');
    await expect(dialog(anna)).toContainText('No task found.');
    await choose(anna, 'EX-42');
    await expect(anna.page.locator('.toast-host')).toContainText('Linked to EX-42');
    const task = tasks(anna);
    await expect(task).toHaveText('EX-42 Design the shop screen');
    await expect(task).toHaveAttribute('href', 'https://plane.example.com/example/browse/EX-42/');
    await expect(task).toHaveAttribute('target', '_blank');
    await expect(task).toHaveAttribute('rel', /noopener/);
    await expect(labels(anna)).toHaveText(['EX-42']);
    await expect.poll(() => labelPlace(anna)).toEqual([400, 195]);

    // The label goes with the frame, and takes no click from the frame beside it.
    await anna.click([600, 600]);
    await anna.click([300, 280]);
    await expect.poll(() => anna.selected()).toHaveLength(1);
    await anna.drag([300, 280], [350, 320]);
    await expect.poll(() => labelPlace(anna)).toEqual([450, 235]);
    await anna.press('ControlOrMeta+Equal');
    await expect.poll(() => labelPlace(anna)).not.toEqual([450, 235]);

    await expect(anna.status).toHaveText('Saved');
    await anna.page.reload();
    await anna.isReady();
    await expect(labels(anna)).toHaveText(['EX-42']);

    const binh = await signedIn(visit, 'Binh');
    await binh.open(url);
    await expect(labels(binh)).toHaveText(['EX-42']);
    await binh.layers.first().click();
    await expect(tasks(binh)).toContainText('EX-42');
    for (const person of [anna, binh]) await person.page.goto('about:blank');
  });

  test('a short link opens the page of the frame and selects it, once', async ({ visit }) => {
    const anna = await signedIn(visit);
    await anna.createEmptyFile();
    await anna.page.getByRole('button', { name: 'Add new page' }).click();
    await anna.draw('f', [200, 200], [400, 350]);
    await linkTo(anna, 'EX-42');
    await expect(anna.status).toHaveText('Saved');
    const file = anna.page.url().split('?')[0]!;

    // The notice must not show for a moment while the file still loads.
    await anna.page.addInitScript(() => {
      new MutationObserver(() => {
        if (document.body?.textContent?.includes('This scene was deleted.'))
          (window as unknown as { sawNotice: boolean }).sawNotice = true;
      }).observe(document, { subtree: true, childList: true });
    });
    await anna.page.goto(shortLink());
    await expect(anna.page).toHaveURL(file);
    await anna.isReady();
    await expect(pageRow(anna, 'Page 2')).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => anna.selected()).toHaveLength(1);
    await expect(labels(anna)).toHaveText(['EX-42']);
    expect(await anna.page.evaluate(() => 'sawNotice' in window)).toBe(false);

    // A reload does not jump again.
    await anna.page.reload();
    await anna.isReady();
    await expect(pageRow(anna, 'Page 1')).toHaveAttribute('aria-selected', 'true');
    await anna.page.goto('about:blank');
  });

  test('a short link opened signed out leads to the frame, with VTC and with a password', async ({
    visit,
  }) => {
    const anna = await signedIn(visit);
    await anna.createEmptyFile();
    await anna.page.getByRole('button', { name: 'Add new page' }).click();
    await anna.draw('f', [200, 200], [400, 350]);
    await linkTo(anna, 'EX-42');
    await expect(anna.status).toHaveText('Saved');
    const file = anna.page.url().split('?')[0]!;
    await anna.page.goto('about:blank');

    const signIns = [
      (guest: Person) => guest.page.getByRole('link', { name: 'Sign in with VTC' }).click(),
      async (guest: Person) => {
        await guest.page.getByLabel('Email').fill('binh@example.com');
        await guest.page.getByLabel('Password', { exact: true }).fill(PASSWORD);
        await guest.page.getByRole('button', { name: 'Log in' }).click();
      },
    ];
    for (const signIn of signIns) {
      const guest = await visit({ path: shortLink() });
      await expect(guest.page.getByRole('heading', { name: 'Log in' })).toBeVisible();
      await expect(guest.page).toHaveURL(shortLink());
      await signIn(guest);
      await expect(guest.page).toHaveURL(file);
      await guest.isReady();
      await expect(pageRow(guest, 'Page 2')).toHaveAttribute('aria-selected', 'true');
      await expect.poll(() => guest.selected()).toHaveLength(1);
      await expect(labels(guest)).toHaveText(['EX-42']);
      await guest.page.goto('about:blank');
    }
  });

  test('two tasks on one frame, and removing one leaves the other', async ({ visit }) => {
    const anna = await signedIn(visit);
    await frameFile(anna);
    await linkTo(anna, 'EX-42');
    await linkTo(anna, 'EX-43');
    await expect(labels(anna)).toHaveText(['EX-42', 'EX-43']);
    await section(anna).getByRole('button', { name: 'Copy name of EX-43' }).click();
    await expect.poll(() => pasted(anna)).toMatch(/^EX-43 .+/);
    const removed = plane.links.find(({ taskId }) => taskId === OTHER_TASK_ID)!.url;

    await section(anna).getByRole('button', { name: 'Remove link to EX-43' }).click();
    await expect(tasks(anna)).toHaveCount(1);
    await expect(labels(anna)).toHaveText(['EX-42']);
    expect(plane.links).toHaveLength(1);

    anna.expectedProblems.push(/status of 404 .*\/api\/short-links\//);
    await anna.page.goto(removed);
    await expect(anna.page.getByRole('alert')).toHaveText('This link does not exist any more.');
    await anna.page.getByRole('button', { name: 'Back to files' }).click();
    await expect(anna.page).toHaveURL(`${team}/files`);
    await anna.page.goto('about:blank');
  });

  test('a private file is not told in Plane, and its short link opens it for the owner alone', async ({
    visit,
  }) => {
    const anna = await signedIn(visit);
    const file = await frameFile(anna);
    await linkTo(anna, 'EX-42');
    expect(plane.links.map(({ name }) => name)).toEqual(['Frame']);
    await anna.page.getByRole('button', { name: 'Share', exact: true }).click();
    await anna.page.getByRole('radio', { name: 'Private – only you' }).click();
    await expect.poll(() => plane.links.map(({ name }) => name)).toEqual(['Private design']);

    // Binh is the admin.
    const binh = await signedIn(visit, 'Binh');
    binh.expectedProblems.push(/status of 404 .*\/api\/short-links\//);
    await binh.page.goto(shortLink());
    await expect(binh.page.getByRole('alert')).toHaveText('This link does not exist any more.');
    await expect(binh.page.getByText('that file may be private or deleted')).toBeVisible();
    await anna.page.goto(shortLink());
    await expect(anna.page).toHaveURL(new RegExp(`^${file}`));
    await anna.isReady();

    await anna.page.getByRole('button', { name: 'Share', exact: true }).click();
    await anna.page.getByRole('radio', { name: 'Public – anyone with the link' }).click();
    await expect.poll(() => plane.links.map(({ name }) => name)).toEqual(['Frame']);
    await binh.page.reload();
    await binh.isReady();
    for (const person of [anna, binh]) await person.page.goto('about:blank');
  });

  test('a deleted frame is told at its short link, and undo brings everything back', async ({
    visit,
  }) => {
    const anna = await signedIn(visit);
    const url = await frameFile(anna);
    await linkTo(anna, 'EX-42');
    await linkTo(anna, 'EX-43');
    const [first, second] = plane.links.map((link) => link.url);

    await anna.canvas.focus();
    await anna.press('Delete');
    await expect(anna.layers).toHaveCount(0);
    await expect(labels(anna)).toHaveCount(0);
    await anna.press('ControlOrMeta+z');
    await expect(anna.layers).toHaveCount(1);
    await expect(labels(anna)).toHaveText(['EX-42', 'EX-43']);
    await anna.layers.first().click();
    await expect(tasks(anna)).toHaveCount(2);

    await anna.canvas.focus();
    await anna.press('Delete');
    await expect(anna.status).toHaveText('Saved');
    await anna.page.goto(first!);
    await expect(anna.page).toHaveURL(url);
    await expect(notice(anna)).toBeVisible();
    await notice(anna).getByRole('button', { name: 'Remove link' }).click();
    await expect(notice(anna)).toHaveCount(0);
    expect(plane.links.map((link) => link.url)).toEqual([second]);

    await anna.page.goto(second!);
    await expect(notice(anna)).toBeVisible();
    await notice(anna).getByRole('button', { name: 'Close' }).click();
    await expect(notice(anna)).toHaveCount(0);
    expect(plane.links).toHaveLength(1);
    await anna.page.goto('about:blank');
  });

  test('a link stays with its frame, and a copy has none', async ({ visit }) => {
    const anna = await signedIn(visit);
    await frameFile(anna);
    await linkTo(anna, 'EX-42');

    await anna.layers.first().locator('.layer__name').dblclick();
    await anna.page.getByLabel('Layer name').fill('Shop');
    await anna.press('Enter');
    await expect(tasks(anna)).toContainText('EX-42');
    await anna.canvas.focus();
    await anna.press('ControlOrMeta+d');
    await expect(anna.layers).toHaveCount(2);
    await expect(tasks(anna)).toHaveCount(0);
    await expect(labels(anna)).toHaveCount(1);
    await anna.press('Delete');

    await anna.layers.first().click();
    await anna.canvas.focus();
    await anna.press('ControlOrMeta+Alt+k');
    await expect(tasks(anna)).toContainText('EX-42');
    await expect(labels(anna)).toHaveText(['EX-42']);

    // Inside another frame the link can be removed, and no new one can be made.
    await anna.draw('f', [600, 150], [1000, 600]);
    await anna.click([300, 280]);
    await anna.drag([300, 280], [800, 350]);
    // One row on top: the linked frame is now inside the other, which is closed in the list.
    await expect(anna.layers).toHaveCount(1);
    await expect(tasks(anna)).toContainText('EX-42');
    await expect(linkButton(anna)).toHaveCount(0);
    await section(anna).getByRole('button', { name: 'Remove link to EX-42' }).click();
    await expect(section(anna)).toHaveCount(0);
    await anna.page.goto('about:blank');
  });

  test('a PSD can be linked, opened by its short link and unlinked', async ({ visit }) => {
    // Only an admin may upload here.
    const anna = await signedIn(visit, 'Binh');
    const made = await anna.page.context().request.post(`${team}/api/projects`, {
      data: { name: 'Events' },
      headers: { origin: team },
    });
    const id = await openInViewer(anna, await made.json(), psd('poster.psd'));
    await linkTo(anna, 'EX-42');
    const short = shortLink();
    expect(plane.links).toMatchObject([{ kind: 'psd', name: 'poster.psd' }]);

    await anna.page.goto(`${team}/files`);
    await anna.page.goto(short);
    await expect(anna.page).toHaveURL(`${team}/psd/${id}`);
    await expect(tasks(anna)).toContainText('EX-42');
    await section(anna).getByRole('button', { name: 'Remove link to EX-42' }).click();
    await expect(tasks(anna)).toHaveCount(0);
    expect(plane.links).toEqual([]);

    await linkTo(anna, 'EX-43');
    const again = shortLink();
    const removed = await anna.page.context().request.delete(`${team}/api/psds/${id}`, {
      headers: { origin: team },
    });
    expect(removed.ok()).toBe(true);
    anna.expectedProblems.push(
      /status of 410 .*\/api\/short-links\//,
      /status of 404 .*\/api\/psds\//,
    );
    await anna.page.goto(again);
    await expect(anna.page.getByRole('alert')).toHaveText('This Photoshop file was deleted.');
    await anna.page.goto('about:blank');
  });

  test('disconnecting hides the links, the short link still works, and all comes back', async ({
    visit,
  }) => {
    const binh = await signedIn(visit, 'Binh');
    await frameFile(binh);
    await linkTo(binh, 'EX-42');
    await expect(binh.status).toHaveText('Saved');
    const file = binh.page.url();

    await api(binh, 'delete');
    await binh.page.goto(shortLink());
    await expect(binh.page).toHaveURL(file);
    await binh.isReady();
    await expect.poll(() => binh.selected()).toHaveLength(1);
    await expect(binh.page.getByTestId('right-panel').getByLabel('X position')).toBeVisible();
    await expect(section(binh)).toHaveCount(0);
    await expect(labels(binh)).toHaveCount(0);

    await connect(binh);
    await binh.page.reload();
    await binh.isReady();
    await expect(labels(binh)).toHaveText(['EX-42']);
    await binh.layers.first().click();
    await expect(tasks(binh)).toContainText('EX-42');
    await binh.page.goto('about:blank');
  });

  test('a person whom Plane does not know, or knows twice, is told so', async ({ visit }) => {
    const anna = await signedIn(visit);
    await frameFile(anna);
    anna.expectedProblems.push(/status of 403 .*\/api\/plane\/projects/);
    for (const [members, text] of [
      [
        [],
        'Plane has no member with the name “Anna”. Your name in Plane must be the same as in Layerly, and you must be a member of the workspace.',
      ],
      [
        ['Anna', 'anna'],
        'More than one person in Plane has the name “Anna”, so Plane does not know who you are. Ask your Plane admin.',
      ],
    ] as const) {
      plane.members = [...members];
      await linkButton(anna).click();
      await expect(dialog(anna).getByRole('alert')).toHaveText(text);
      await anna.press('Escape');
    }
    // Still signed in.
    await expect(tasks(anna)).toHaveCount(0);
    await expect(linkButton(anna)).toBeVisible();
    await anna.page.goto('about:blank');
  });

  test('a link that Plane has not confirmed says so, and linking again confirms it', async ({
    visit,
  }) => {
    const anna = await signedIn(visit);
    await frameFile(anna);
    await linkButton(anna).click();
    // The search goes out after a pause. It must not take one of the lost answers.
    const searched = anna.page.waitForResponse(/search=EX-42/);
    await dialog(anna).getByLabel('Task', { exact: true }).fill('EX-42');
    await searched;
    const task = dialog(anna).getByRole('button', { name: /^EX-42 / });
    await expect(task).toBeVisible();
    plane.script = ['lose', 'lose'];
    anna.expectedProblems.push(/status of 502 .*\/plane-links/);
    await task.click();
    await expect(dialog(anna).getByRole('alert')).toHaveText(UNCONFIRMED);
    // A search that answers afterwards does not take the reason away.
    const next = anna.page.waitForResponse(/search=EX$/);
    await dialog(anna).getByLabel('Task', { exact: true }).fill('EX');
    await next;
    await expect(dialog(anna).getByRole('alert')).toHaveText(UNCONFIRMED);
    await anna.press('Escape');
    await expect(section(anna)).toContainText(UNCONFIRMED);
    await expect(section(anna)).toContainText('EX-42');
    await expect(tasks(anna)).toHaveCount(0);
    await expect(labels(anna)).toHaveCount(0);

    await linkTo(anna, 'EX-42');
    await expect(section(anna)).not.toContainText(UNCONFIRMED);
    await expect(labels(anna)).toHaveText(['EX-42']);
    await anna.page.goto('about:blank');
  });
});

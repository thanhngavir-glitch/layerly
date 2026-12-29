import { fakePlane, PLANE_KEY } from '../../apps/server/src/tests/fake-plane.js';
import { expect, test, type Person } from './app.js';
import { Share, signUp } from './share.js';

const offsetOf = (project: string) => ['chromium', 'firefox', 'webkit'].indexOf(project);
const menuItem = ({ page }: Person) => page.getByRole('button', { name: 'Plugins', exact: true });
const card = ({ page }: Person) => page.getByRole('article', { name: 'Plane plugin' });
const dialog = ({ page }: Person) => page.getByRole('dialog', { name: 'Connect Plane' });
const press = (person: Person, name: string) =>
  person.page.getByRole('button', { name, exact: true }).click();

test.describe('the Plugins page', () => {
  let plane: Awaited<ReturnType<typeof fakePlane>>;
  let share: Share;
  let team: string;
  let code: string;

  test.beforeAll(async ({}, testInfo) => {
    testInfo.setTimeout(120_000);
    const offset = offsetOf(testInfo.project.name);
    plane = await fakePlane();
    share = new Share(4481 + offset, 5581 + offset, { PLUGIN_KEY_SECRET: 'ab'.repeat(32) });
    ({ team, code } = await share.start());
  });
  test.afterAll(async () => {
    share?.remove();
    await plane?.close();
  });

  test('an admin connects Plane and disconnects it, and no answer holds the key', async ({
    visit,
  }) => {
    const admin = await visit({ path: `${team}/signup?code=${code}` });
    await signUp(admin.page, 'Anna');
    const answers: Promise<string>[] = [];
    admin.page.on('response', (response) => {
      if (!new URL(response.url()).pathname.startsWith('/api/')) return;
      answers.push(
        Promise.all([response.allHeaders(), response.text().catch(() => '')]).then(
          ([headers, body]) => JSON.stringify(headers) + body,
        ),
      );
    });
    await menuItem(admin).click();
    await expect(admin.page).toHaveURL(`${team}/plugins`);
    await expect(card(admin)).toContainText('Off');

    await press(admin, 'Connect');
    const address = dialog(admin).getByLabel('Plane address');
    const key = dialog(admin).getByLabel('API key');
    await expect(key).toHaveAttribute('type', 'password');
    await address.fill('plane.example.com');
    await key.fill('plane_layerly_wrong');
    admin.expectedProblems.push(/status of 400 .*\/api\/plugins\/plane/);
    await dialog(admin).getByRole('button', { name: 'Connect' }).click();
    await expect(address).toHaveAccessibleDescription(
      'Enter an address that starts with http:// or https://.',
    );

    await address.fill(plane.address);
    await dialog(admin).getByRole('button', { name: 'Connect' }).click();
    await expect(key).toHaveAccessibleDescription(/Plane does not accept this key\./);
    await expect(address).not.toHaveAttribute('aria-invalid');
    await expect(card(admin)).toContainText('Off');

    // The key is gone when the dialog opens again.
    await admin.page.getByRole('button', { name: 'Close', exact: true }).click();
    await press(admin, 'Connect');
    await expect(key).toHaveValue('');
    await address.fill(plane.address);
    await key.fill(PLANE_KEY);
    await dialog(admin).getByRole('button', { name: 'Connect' }).click();
    await expect(dialog(admin)).toHaveCount(0);
    await expect(admin.page.locator('.toast-host')).toContainText('Plane is connected');
    await expect(card(admin)).toContainText('Connected');
    await expect(card(admin)).toContainText(plane.address);

    await admin.page.reload();
    await expect(card(admin)).toContainText('Connected');
    await expect(card(admin)).toContainText(plane.address);

    await press(admin, 'Disconnect');
    await expect(card(admin)).toContainText('Off');
    await expect(card(admin).getByRole('button', { name: 'Connect', exact: true })).toBeVisible();
    await admin.page.reload();
    await expect(card(admin)).toContainText('Off');

    const all = (await Promise.all(answers)).join('\n');
    expect(all).toContain(plane.address);
    expect(all).not.toContain(PLANE_KEY);
    expect(share.log).not.toContain(PLANE_KEY);
    await admin.page.goto('about:blank');
  });

  test('somebody who is no admin has no item Plugins and does not see the card', async ({
    visit,
  }) => {
    const member = await visit({ path: `${team}/signup?code=${code}` });
    await signUp(member.page, 'Binh');
    await expect(member.page.getByRole('button', { name: 'Create', exact: true })).toBeVisible();
    await expect(menuItem(member)).toHaveCount(0);
    await member.page.goto(`${team}/plugins`);
    await expect(member.page).toHaveURL(`${team}/files`);
    await expect(card(member)).toHaveCount(0);
    await member.page.goto('about:blank');
  });
});

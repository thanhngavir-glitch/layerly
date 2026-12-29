import { expect, test, type Person } from './app.js';
import { PASSWORD, Share } from './share.js';
import { fakeSso, PRIVATE_KEY } from './vtc-sso.js';

const offsetOf = (project: string) => ['chromium', 'firefox', 'webkit'].indexOf(project);
const button = ({ page }: Person) => page.getByRole('link', { name: 'Sign in with VTC' });
const heading = ({ page }: Person) => page.getByRole('heading', { name: 'Log in' });
const whoIs = async ({ page }: Person) =>
  (await page.context().request.get(new URL('/api/auth/me', page.url()).href)).json();
const failed = 'The sign-in with VTC did not work. Try again.';

test.describe('an app with the sign-in of VTC', () => {
  let sso: Awaited<ReturnType<typeof fakeSso>>;
  let share: Share;
  let team: string;
  let code: string;

  test.beforeAll(async ({}, testInfo) => {
    testInfo.setTimeout(120_000);
    const offset = offsetOf(testInfo.project.name);
    sso = await fakeSso();
    share = new Share(4461 + offset, 5561 + offset, {
      VTC_SSO_BASE_URL: sso.address,
      VTC_SSO_SERVICE_ID: 'made-up-service',
      VTC_SSO_PRIVATE_KEY: PRIVATE_KEY,
    });
    ({ team, code } = await share.start());
  });
  test.afterAll(async () => {
    share?.remove();
    await sso?.close();
  });
  test.beforeEach(() => {
    sso.isWrong = false;
    sso.person = { userId: '10482', email: 'sso.person@example.com' };
  });

  test('two sign-ins of one person give one account with the name from the email', async ({
    visit,
  }) => {
    const first = await visit({ path: `${team}/login` });
    await button(first).click();
    await expect(first.page).toHaveURL(`${team}/files`);
    const account = await whoIs(first);
    expect(account).toMatchObject({ name: 'sso.person', email: 'sso.person@example.com' });

    const second = await visit({ path: `${team}/login` });
    await button(second).click();
    await expect(second.page).toHaveURL(`${team}/files`);
    expect(await whoIs(second)).toMatchObject({ id: account.id });
    for (const person of [first, second]) await person.page.goto('about:blank');
    for (const secret of ['ud=', 'sso.person']) expect(share.log).not.toContain(secret);
  });

  test('the link of a file leads to that file, also after a sign-in that failed', async ({
    visit,
  }) => {
    const owner = await visit({ path: `${team}/login` });
    await button(owner).click();
    await owner.page.getByRole('button', { name: 'Create', exact: true }).click();
    await owner.isReady();
    const link = owner.page.url();
    await owner.page.goto('about:blank');

    const guest = await visit({ path: link });
    await expect(heading(guest)).toBeVisible();
    await button(guest).click();
    await expect(guest.page).toHaveURL(link);
    await guest.isReady();
    await guest.page.goto('about:blank');

    const unlucky = await visit({ path: link });
    sso.isWrong = true;
    await button(unlucky).click();
    await expect(unlucky.page.getByRole('alert')).toHaveText(failed);
    await expect(heading(unlucky)).toBeVisible();
    expect(await whoIs(unlucky)).toEqual({ user: null });
    // What is typed in the form must not lose where this person was going.
    await unlucky.page.getByLabel('Email').fill('somebody@example.com');
    sso.isWrong = false;
    await button(unlucky).click();
    await expect(unlucky.page).toHaveURL(link);
    await unlucky.page.goto('about:blank');
  });

  test('says why a sign-in was refused', async ({ visit }) => {
    const person = await visit({ path: `${team}/login` });
    for (const [problem, text] of [
      ['vtc-conflict', 'Another VTC account already uses this email. Ask an admin.'],
      ['disabled', 'This account is switched off. Ask an admin.'],
      ['rate-limited', 'Too many attempts, try again later.'],
      ['vtc-failed', failed],
      ['constructor', failed],
    ]) {
      await person.page.goto(`${team}/login?problem=${problem}`);
      await expect(person.page.getByRole('alert')).toHaveText(text!);
    }
    // Once the person goes another way, the message is gone.
    await person.page.getByRole('link', { name: 'Sign up' }).click();
    await expect(person.page.getByRole('alert')).toHaveCount(0);
    await expect(button(person)).toHaveCount(0);
  });

  test('a sign-up with a taken name is told so at the name, and another name works', async ({
    visit,
  }) => {
    const vtc = await visit({ path: `${team}/login` });
    await button(vtc).click();
    await expect(vtc.page).toHaveURL(`${team}/files`);
    await vtc.page.goto('about:blank');

    const person = await visit({ path: `${team}/signup?code=${code}` });
    person.expectedProblems.push(/status of 409/);
    await expect(person.page.getByText('Use the name your admin gave you.')).toBeVisible();
    // Another email, so that it is only the name that is taken.
    const name = person.page.getByLabel('Name');
    await name.fill('SSO.Person');
    await person.page.getByLabel('Email').fill('binh@example.com');
    await person.page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await person.page.getByLabel('Invite code').fill(code);
    await person.page.getByRole('button', { name: 'Create account' }).click();
    await expect(name).toHaveAttribute('aria-invalid', 'true');
    await expect(person.page.getByRole('alert')).toHaveText(
      'This name is taken. Use the name that your admin gave you.',
    );
    await name.fill('Binh');
    await person.page.getByRole('button', { name: 'Create account' }).click();
    await expect(person.page).toHaveURL(`${team}/files`);
    await person.page.goto('about:blank');

    const back = await visit({ path: `${team}/login` });
    await back.page.getByLabel('Email').fill('binh@example.com');
    await back.page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await back.page.getByRole('button', { name: 'Log in' }).click();
    await expect(back.page).toHaveURL(`${team}/files`);
    await back.page.goto('about:blank');
  });
});

test('an app without the settings shows no sign-in with VTC', async ({ visit }, testInfo) => {
  test.setTimeout(120_000);
  const offset = offsetOf(testInfo.project.name);
  const share = new Share(4451 + offset, 5551 + offset, {
    VTC_SSO_BASE_URL: '',
    VTC_SSO_SERVICE_ID: '',
    VTC_SSO_PRIVATE_KEY: '',
  });
  try {
    const { team } = await share.start();
    const person = await visit({ path: `${team}/login` });
    await expect(heading(person)).toBeVisible();
    await expect(person.page.getByLabel('Email')).toBeVisible();
    await expect(button(person)).toHaveCount(0);
  } finally {
    share.remove();
  }
});

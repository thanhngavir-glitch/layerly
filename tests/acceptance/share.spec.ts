import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { expect, goTo, test, type Person } from './app.js';
import { answers, PASSWORD, Share, signUp } from './share.js';

const openShare = ({ page }: Person) =>
  page.getByRole('button', { name: 'Share', exact: true }).click();
const inviteField = ({ page }: Person) => page.getByRole('textbox', { name: 'Invite someone new' });

/** What the share button hands out. */
async function shareLink(person: Person): Promise<string> {
  await openShare(person);
  const link = await person.page
    .getByRole('textbox', { name: 'For people with an account' })
    .inputValue();
  await person.page.getByRole('button', { name: 'Close', exact: true }).click();
  return link;
}

test('a team signs up with an invite and opens a shared file in the local network', async ({
  visit,
}, testInfo) => {
  test.setTimeout(180_000);
  const offset = ['chromium', 'firefox', 'webkit'].indexOf(testInfo.project.name);
  const share = new Share(4431 + offset, 5541 + offset);
  try {
    const { team, code, invite } = await share.start();
    test.skip(!/https:\/\/\d/.test(team), 'This computer is in no network.');
    expect(invite).toBe(`${team}/signup?code=${code}`);
    const host = new URL(team).hostname;
    expect(await answers(host, share.port)).toBe(true);
    expect(await answers(host, share.postgresPort)).toBe(false);

    // The one who shares opens it on their own computer, where the address is another one.
    const admin = await visit({ path: `https://localhost:${share.port}/signup?code=${code}` });
    await expect(admin.page.getByLabel('Invite code')).toHaveValue(code);
    await signUp(admin.page, 'Anna');
    await admin.page.getByRole('button', { name: 'Create' }).click();
    await admin.isReady();
    await expect(admin.layers).toHaveCount(0);
    await admin.draw('r', [100, 100], [200, 160]);
    const link = await shareLink(admin);
    expect(link).toBe(team + new URL(admin.page.url()).pathname);

    const guest = await visit({ path: link });
    guest.expectedProblems.push(/status of 403/);
    await expect(guest.page.getByRole('heading', { name: 'Log in' })).toBeVisible();
    await guest.page.getByRole('link', { name: 'Sign up' }).click();
    await signUp(guest.page, 'Binh', 'not-the-code');
    await expect(guest.page.getByText('This invite code is not right.')).toBeVisible();
    await guest.page.getByLabel('Invite code').fill(code);
    await guest.page.getByRole('button', { name: 'Create account' }).click();
    await expect(guest.page).toHaveURL(link);
    await guest.isReady();
    await expect(guest.layer('Rectangle')).toBeVisible();
    await guest.draw('o', [300, 100], [360, 160]);
    await expect(admin.layer('Ellipse')).toBeVisible();
    await expect(admin.peers).toHaveCount(1);

    // Only the first person is an admin.
    const isAdmin = async (person: Person) =>
      (
        await person.page.context().request.get(`https://localhost:${share.port}/api/auth/me`)
      ).json();
    expect(await isAdmin(admin)).toMatchObject({ isAdmin: true });
    const guestSelf = await guest.page.context().request.get(`${team}/api/auth/me`);
    expect(await guestSelf.json()).toMatchObject({ isAdmin: false });

    const picture = await admin.page
      .context()
      .request.post(`https://localhost:${share.port}/api/blobs`, {
        headers: { 'content-type': 'application/octet-stream' },
        data: PNG.sync.write(new PNG({ width: 4, height: 4 })),
      });
    const { hash } = await picture.json();
    const backup = share.backUp();
    expect(readdirSync(backup).sort()).toEqual(['database.dump', 'files.tar']);
    const files = spawnSync('tar', ['-tf', join(backup, 'files.tar')], { encoding: 'utf8' }).stdout;
    expect(files).toContain(`blobs/${hash}`);

    // Starting again with another code keeps the accounts, the file and the people who are in it.
    // Browsers write down every attempt to connect while the server is away.
    const isAway = /WebSocket|can.t establish a connection|connection .* was interrupted/i;
    for (const person of [admin, guest]) person.expectedProblems.push(isAway, /\/thumbnail/);
    const changed = await share.changeCode();
    expect(changed.code).not.toBe(code);
    await expect(guest.status).toHaveText('Saved', { timeout: 15_000 });
    await guest.draw('r', [400, 100], [440, 140]);
    await expect(admin.layers).toHaveCount(3);
    await expect(guest.status).toHaveText('Saved');
    for (const secret of [code, changed.code, PASSWORD]) expect(share.log).not.toContain(secret);

    for (const person of [admin, guest]) await person.page.goto('about:blank');
    expect(share.run('share-stop')).toContain('Stopped');
    expect(await answers(host, share.port)).toBe(false);
    expect(existsSync(join(share.home, 'share.pid'))).toBe(false);

    const again = await share.start();
    expect(again).toMatchObject({ team, code: changed.code });
    const late = await visit({ path: link });
    await late.page.getByLabel('Email').fill('anna@example.com');
    await late.page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await late.page.getByRole('button', { name: 'Log in' }).click();
    await expect(late.page).toHaveURL(link);
    await expect(late.layers).toHaveCount(3);
    await late.page.goto('about:blank');

    share.closeTerminal();
    await expect
      .poll(() => existsSync(join(share.home, 'share.pid')), { timeout: 20_000 })
      .toBe(false);
    expect(await answers(host, share.port)).toBe(false);
    expect(await answers('127.0.0.1', share.postgresPort)).toBe(false);
  } finally {
    share.remove();
  }
});

test('an invite from the share button leads somebody new to the file', async ({
  visit,
}, testInfo) => {
  test.setTimeout(120_000);
  const offset = ['chromium', 'firefox', 'webkit'].indexOf(testInfo.project.name);
  const share = new Share(4491 + offset, 5591 + offset);
  try {
    const { code } = await share.start();
    const own = `https://localhost:${share.port}`;
    const admin = await visit({ path: `${own}/signup?code=${code}` });
    await signUp(admin.page, 'Anna');
    await admin.page.getByRole('button', { name: 'Create', exact: true }).click();
    await admin.isReady();
    await admin.draw('r', [100, 100], [200, 160]);
    const path = new URL(admin.page.url()).pathname;

    // One link for each kind of person.
    await openShare(admin);
    await expect(inviteField(admin)).toHaveValue(/^https/);
    const invite = new URL(await inviteField(admin).inputValue());
    expect(invite.pathname).toBe('/signup');
    expect(Object.fromEntries(invite.searchParams)).toEqual({ code, next: path });
    await admin.page.getByRole('button', { name: 'Close', exact: true }).click();
    const link = await shareLink(admin);
    expect(link).toBe(invite.origin + path);

    // Somebody new who only got the link of the file learns what is missing.
    const lost = await visit({ path: own + path });
    await expect(lost.page.getByRole('heading', { name: 'Log in' })).toBeVisible();
    await expect(lost.page.getByRole('note')).toContainText('You need an invite link to sign up');

    // With the invite they fill in who they are and are in the file.
    const invited = own + invite.pathname + invite.search;
    const guest = await visit({ path: invited });
    await expect(guest.page.getByLabel('Invite code')).toHaveValue(code);
    await signUp(guest.page, 'Binh');
    await expect(guest.page).toHaveURL(own + path);
    await guest.isReady();
    await expect(guest.layer('Rectangle')).toBeVisible();

    // They are no admin, so they are told whom to ask, and the server keeps the code from them.
    await openShare(guest);
    await expect(guest.page.getByRole('group', { name: 'Invite someone new' })).toContainText(
      'Ask an admin',
    );
    await expect(inviteField(guest)).toHaveCount(0);
    await guest.page.getByRole('button', { name: 'Close', exact: true }).click();
    expect(await shareLink(guest)).toBe(link);
    const { request } = guest.page.context();
    expect((await request.get(`${own}/api/admin/invite`)).status()).toBe(403);
    expect(await (await request.get(`${own}/api/config`)).text()).not.toContain(code);

    // Who is signed in already needs no form, and who has an account logs in.
    await guest.page.goto('about:blank');
    await guest.page.goto(invited);
    await expect(guest.page).toHaveURL(own + path);
    await guest.isReady();
    const back = await visit({ path: own + path });
    await back.page.getByLabel('Email').fill('binh@example.com');
    await back.page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await back.page.getByRole('button', { name: 'Log in' }).click();
    await expect(back.page).toHaveURL(own + path);
    await expect(back.layer('Rectangle')).toBeVisible();

    // An admin can also invite people without a file.
    await goTo(admin, `${own}/admin`);
    await admin.page.evaluate(() => {
      const seen = window as unknown as { copied?: string };
      navigator.clipboard.writeText = (text) => {
        seen.copied = text;
        return Promise.resolve();
      };
    });
    await admin.page.getByRole('button', { name: 'Copy invite link' }).click();
    await expect(admin.page.getByText('Invite link copied')).toBeVisible();
    expect(await admin.page.evaluate(() => (window as unknown as { copied?: string }).copied)).toBe(
      `${invite.origin}/signup?code=${code}`,
    );
    expect(share.log).not.toContain(code);
    for (const person of [admin, lost, guest, back]) await person.page.goto('about:blank');
  } finally {
    share.remove();
  }
});

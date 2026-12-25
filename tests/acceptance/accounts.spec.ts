import { expect, goTo, test } from './app.js';

test('the demo does not sign anyone in on the account pages', async ({ visit }) => {
  const { page } = await visit({ path: '/login' });
  await expect(page.getByRole('heading', { name: 'Log in' })).toBeVisible();
  await goTo({ page }, '/signup');
  await expect(page.getByRole('heading', { name: 'Sign up' })).toBeVisible();
  await goTo({ page }, '/reset-password?token=unknown');
  await expect(page.getByRole('heading', { name: 'Set a new password' })).toBeVisible();
});

test('logging out ends at the login page and stays there', async ({ visit }) => {
  const { page } = await visit({ signInAs: 2 });
  await page.getByRole('button', { name: /account/i }).click();
  await page.getByRole('menuitem', { name: 'Log out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Log in' })).toBeVisible();
  await goTo({ page }, '/files');
  await expect(page.getByRole('heading', { name: 'Log in' })).toBeVisible();
  await goTo({ page }, '/');
  await expect(page.getByRole('button', { name: 'Create' })).toBeVisible();
});

test('opening any page of the demo signs in and stays on that page', async ({ visit }) => {
  const first = await visit({ signInAs: 1 });
  await first.page.getByRole('button', { name: 'Create' }).click();
  await first.isReady();
  const file = new URL(first.page.url()).pathname;
  const second = await visit({ path: `${file}?as=2` });
  await second.isReady();
  expect(new URL(second.page.url()).pathname).toBe(file);
  await expect(first.peers).toHaveCount(1);
  const admin = await visit({ path: '/admin' });
  await expect(admin.page.getByRole('heading', { name: 'Accounts' })).toBeVisible();
});

test('refuses a short password before sending it', async ({ visit }) => {
  const { page } = await visit({ path: '/signup' });
  await page.getByLabel('Name').fill('Someone');
  await page.getByLabel('Email').fill('someone@example.com');
  await page.getByLabel('Password', { exact: true }).fill('1234567');
  await page.getByRole('button', { name: /sign up|create account/i }).click();
  await expect(page.getByRole('alert')).toContainText('8');
  await expect(page).toHaveURL(/\/signup$/);
});

test('an admin hands out a reset link that works once', async ({ visit }) => {
  await visit({ signInAs: 3 });
  const admin = await visit({ signInAs: 1 });
  await goTo(admin, '/admin');
  await expect(admin.page.getByRole('heading', { name: 'Accounts' })).toBeVisible();
  const row = admin.page.getByRole('row').filter({ hasText: 'demo3@example.com' });
  await row.getByRole('button', { name: 'Reset password' }).click();
  const dialog = admin.page.getByRole('dialog');
  await expect(dialog).toContainText('24 hours');
  await expect(dialog.getByRole('button', { name: 'Copy' })).toBeVisible();
  const input = dialog.getByRole('textbox');
  await expect(input).toHaveAttribute('readonly', '');
  const link = await input.inputValue();

  const password = `sample-${crypto.randomUUID()}`;
  const { page } = await visit({ path: link });
  const setPassword = async () => {
    await page.getByLabel('New password', { exact: true }).fill(password);
    await page.getByRole('button', { name: /set|save/i }).click();
  };
  await setPassword();
  await expect(page.getByRole('heading', { name: 'Password changed' })).toBeVisible();
  await goTo({ page }, '/login');
  await page.getByLabel('Email').fill('demo3@example.com');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('button', { name: 'Create' })).toBeVisible();

  const reused = await page.request.post('/api/auth/reset', {
    data: { token: new URL(link).searchParams.get('token'), password },
  });
  expect(reused.status()).toBe(400);
});

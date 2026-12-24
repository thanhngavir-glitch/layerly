import { useEffect, useRef, useState } from 'react';
import { api, errorMessage, send } from '../app/api.js';
import { linkTo } from '../app/links.js';
import { navigate } from '../app/router.js';
import { useAppStore } from '../app/store.js';
import { Workspace } from '../files/Workspace.js';
import { Avatar, personColor } from '../ui/Avatar.js';
import { Dialog } from '../ui/Dialog.js';
import { showToast } from '../ui/Toast.js';

type Account = { id: string; email: string; name: string; disabled: boolean; isAdmin: boolean };
type ResetLink = { name: string; url: string; expiresAt: string };

export function AdminPage() {
  const user = useAppStore((state) => state.user)!;
  const [accounts, setAccounts] = useState<Account[]>();
  const [failure, setFailure] = useState<string>();
  const [link, setLink] = useState<ResetLink>();

  useEffect(() => {
    if (!user.isAdmin) return navigate('/files', { replace: true });
    api<Account[]>('/api/admin/users')
      .then(setAccounts)
      .catch((error) => setFailure(errorMessage(error)));
  }, [user.isAdmin]);

  const change = async (account: Account, patch: Partial<Account>) => {
    try {
      await send('PATCH', `/api/admin/users/${account.id}`, patch);
      setAccounts((all) =>
        all?.map((other) => (other.id === account.id ? { ...other, ...patch } : other)),
      );
      // Someone who changes their own account sees the effect right away.
      if (account.id === user.id && patch.isAdmin === false)
        useAppStore.getState().setUser({ ...user, isAdmin: false });
      if (account.id === user.id && patch.disabled) useAppStore.getState().setUser(null);
    } catch (error) {
      showToast(errorMessage(error));
    }
  };
  const reset = async (account: Account) => {
    try {
      const { token, expiresAt } = await send<{ token: string; expiresAt: string }>(
        'POST',
        `/api/admin/users/${account.id}/reset`,
      );
      const url = linkTo(`/reset-password?token=${encodeURIComponent(token)}`);
      setLink({ name: account.name, url, expiresAt });
    } catch (error) {
      showToast(errorMessage(error));
    }
  };

  if (!user.isAdmin) return null;
  return (
    <Workspace crumb="Accounts" page="accounts">
      {failure && (
        <p className="field-error" role="alert">
          {failure}
        </p>
      )}
      <table className="flist accounts" aria-label="Accounts">
        <thead>
          <tr>
            <th>Name</th>
            <th>Role</th>
            <th>Status</th>
            <th>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {accounts?.map((account) => (
            <tr key={account.id} className="row">
              <td className="name">
                <div className="namecell">
                  <Avatar name={account.name} color={personColor(account.id)} />
                  <span className="account-name">
                    {account.name}
                    {account.id === user.id && ' (you)'}
                    <small>{account.email}</small>
                  </span>
                </div>
              </td>
              <td>{account.isAdmin ? 'Admin' : 'Member'}</td>
              <td>{account.disabled ? 'Disabled' : 'Active'}</td>
              <td className="account-actions">
                <button
                  className="btn btn--secondary"
                  type="button"
                  onClick={() => void change(account, { isAdmin: !account.isAdmin })}
                >
                  {account.isAdmin ? 'Remove admin' : 'Make admin'}
                </button>
                <button
                  className="btn btn--secondary"
                  type="button"
                  onClick={() => void change(account, { disabled: !account.disabled })}
                >
                  {account.disabled ? 'Enable' : 'Disable'}
                </button>
                <button
                  className="btn btn--secondary"
                  type="button"
                  onClick={() => void reset(account)}
                >
                  Reset password
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {link && <ResetLinkDialog link={link} onClose={() => setLink(undefined)} />}
    </Workspace>
  );
}

function ResetLinkDialog({ link, onClose }: { link: ResetLink; onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [isCopied, setCopied] = useState(false);
  const copy = async () => {
    input.current!.select();
    await navigator.clipboard.writeText(link.url).then(
      () => setCopied(true),
      () => showToast('Copy the selected link with ⌘C'),
    );
  };
  const expiry = new Date(link.expiresAt).toLocaleString('en', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  return (
    <Dialog
      title={`Reset link for ${link.name}`}
      onClose={onClose}
      footer={
        <button className="btn btn--secondary btn--md" type="button" onClick={onClose}>
          Done
        </button>
      }
    >
      <label className="dlg-label" htmlFor="reset-link">
        One-time link
      </label>
      <div className="copy-row">
        <input
          ref={input}
          className="input input--sm"
          id="reset-link"
          readOnly
          value={link.url}
          onFocus={(event) => event.currentTarget.select()}
        />
        <button className="btn btn--primary btn--md" type="button" onClick={() => void copy()}>
          {isCopied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <p className="dlg-hint">
        Send it to them yourself. It works once and expires in 24 hours, on {expiry}.
      </p>
    </Dialog>
  );
}

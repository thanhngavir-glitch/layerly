import { useEffect, useState } from 'react';
import { api, errorMessage, send } from '../app/api.js';
import { copyLink, invitePath, linkTo } from '../app/links.js';
import { navigate } from '../app/router.js';
import { refreshAccount } from '../app/account.js';
import { roleLabel, ROLES, useMay, type Role } from '../app/roles.js';
import { useAppStore } from '../app/store.js';
import { useInviteCode } from '../app/use-invite-code.js';
import { Workspace } from '../files/Workspace.js';
import { Avatar, personColor } from '../ui/Avatar.js';
import { CopyField } from '../ui/CopyField.js';
import { Dialog } from '../ui/Dialog.js';
import { Icon } from '../ui/Icon.js';
import { toggleMenu } from '../ui/Menu.js';
import { showToast } from '../ui/Toast.js';

type Account = { id: string; email: string; name: string; disabled: boolean; role: Role };
type ResetLink = { name: string; url: string; expiresAt: string };

export function AdminPage() {
  const user = useAppStore((state) => state.user)!;
  const { allowSignup } = useAppStore((state) => state.config);
  const { code, failure: inviteFailure } = useInviteCode(allowSignup);
  const [accounts, setAccounts] = useState<Account[]>();
  const [failure, setFailure] = useState<string>();
  const [link, setLink] = useState<ResetLink>();
  /** The role that an admin is about to give up being one for. */
  const [stepDown, setStepDown] = useState<Role>();
  const isAdmin = useMay('manageAccounts');

  useEffect(() => {
    if (!isAdmin) return navigate('/files', { replace: true });
    api<Account[]>('/api/admin/users')
      .then(setAccounts)
      .catch((error) => setFailure(errorMessage(error)));
  }, [isAdmin]);

  const change = async (account: Account, patch: Partial<Account>) => {
    try {
      await send('PATCH', `/api/admin/users/${account.id}`, patch);
      setAccounts((all) =>
        all?.map((other) => (other.id === account.id ? { ...other, ...patch } : other)),
      );
      // Someone who changes their own account sees the effect right away.
      if (account.id === user.id) await refreshAccount();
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

  const chooseRole = (account: Account, role: Role) => {
    if (role === account.role) return;
    if (account.id === user.id) setStepDown(role);
    else void change(account, { role });
  };

  if (!isAdmin) return null;
  return (
    <Workspace
      crumb="Accounts"
      page="accounts"
      actions={
        allowSignup && (
          <button
            className="btn btn--primary btn--md"
            type="button"
            disabled={code === undefined && !inviteFailure}
            onClick={() =>
              code === undefined
                ? showToast(inviteFailure!)
                : copyLink(invitePath(code), 'Invite link copied')
            }
          >
            Copy invite link
          </button>
        )
      }
    >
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
              <td>
                <button
                  className="select select--outline role-select"
                  type="button"
                  aria-haspopup="menu"
                  aria-label={`Role of ${account.name}: ${roleLabel(account.role)}`}
                  onClick={(event) =>
                    toggleMenu(
                      event.currentTarget,
                      ROLES.map(({ role, label, detail }) => ({
                        ...{ label, detail, checked: role === account.role },
                        run: () => chooseRole(account, role),
                      })),
                    )
                  }
                >
                  <span>{roleLabel(account.role)}</span>
                  <Icon name="chevron-down" />
                </button>
              </td>
              <td>{account.disabled ? 'Disabled' : 'Active'}</td>
              <td className="account-actions">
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
      {stepDown && (
        <Dialog
          title="Stop being an admin?"
          onClose={() => setStepDown(undefined)}
          footer={
            <>
              <button
                className="btn btn--secondary btn--md"
                type="button"
                onClick={() => setStepDown(undefined)}
              >
                Cancel
              </button>
              <button
                className="btn btn--danger btn--md"
                type="button"
                onClick={() => {
                  setStepDown(undefined);
                  void change({ ...user, disabled: false }, { role: stepDown });
                }}
              >
                Change my role
              </button>
            </>
          }
        >
          Your role will be {roleLabel(stepDown)}. You can no longer manage accounts, and only
          another admin can make you an admin again.
        </Dialog>
      )}
      {link && <ResetLinkDialog link={link} onClose={() => setLink(undefined)} />}
    </Workspace>
  );
}

function ResetLinkDialog({ link, onClose }: { link: ResetLink; onClose: () => void }) {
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
      <CopyField
        label="One-time link"
        value={link.url}
        button="Copy"
        hint={`Send it to them yourself. It works once and expires in 24 hours, on ${expiry}.`}
      />
    </Dialog>
  );
}

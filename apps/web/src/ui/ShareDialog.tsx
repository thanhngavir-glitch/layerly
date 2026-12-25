import { invitePath, linkTo } from '../app/links.js';
import { useAppStore } from '../app/store.js';
import { useInviteCode } from '../app/use-invite-code.js';
import { CopyField } from './CopyField.js';
import { Dialog } from './Dialog.js';

/** Links to a page: one for people who have an account and, where that takes a code, an invite. */
export function ShareDialog({ path, onClose }: { path: string; onClose: () => void }) {
  const { allowSignup, needsSignupCode = false } = useAppStore((state) => state.config);
  const hasInvites = allowSignup && needsSignupCode;
  const { code, isAdminOnly, failure } = useInviteCode(hasInvites);
  return (
    <Dialog title="Share this file" onClose={onClose}>
      {!hasInvites ? (
        <CopyField
          label="Link"
          value={linkTo(path)}
          button="Copy link"
          hint="Everyone with an account here can open this link and edit."
        />
      ) : (
        <>
          {isAdminOnly || failure ? (
            <div className="copy-field" role="group" aria-label="Invite someone new">
              <span className="dlg-label">Invite someone new</span>
              <p className="dlg-hint">
                {failure ??
                  'Ask an admin of this app for an invite link. Somebody without an account cannot get in with the link below.'}
              </p>
            </div>
          ) : (
            <CopyField
              label="Invite someone new"
              value={code === undefined ? undefined : linkTo(invitePath(code, path))}
              button="Copy invite link"
              hint="They sign up and come straight to this file. Whoever has this link can make an account, so send it only to people you trust."
            />
          )}
          <CopyField
            label="For people with an account"
            value={linkTo(path)}
            button="Copy link"
            hint="They log in, open this file and can edit it."
          />
        </>
      )}
    </Dialog>
  );
}

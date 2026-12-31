import { useEffect, useState } from 'react';
import { ApiError, errorMessage } from '../app/api.js';
import { loadFileAccess, NO_SUCH_FILE, type FileAccess } from '../app/file-access.js';
import { filePath, invitePath, linkTo } from '../app/links.js';
import { useAppStore } from '../app/store.js';
import { useInviteCode } from '../app/use-invite-code.js';
import { CopyField } from './CopyField.js';
import { Dialog } from './Dialog.js';
import { FileAccessChoice } from './FileAccessChoice.js';

type ShareDialogProps = {
  fileId: string;
  onClose: () => void;
  /** The owner has decided who can open the file. */
  onAccess?: (access: FileAccess) => void;
};

/** Who can open a design file, and the links to it. */
export function ShareDialog({ fileId, onClose, onAccess }: ShareDialogProps) {
  const [access, setAccess] = useState<FileAccess>();
  const [failure, setFailure] = useState<string>();
  useEffect(() => {
    let isActive = true;
    loadFileAccess(fileId).then(
      (loaded) => isActive && setAccess(loaded),
      (error) => {
        const isGone = error instanceof ApiError && error.status === 404;
        if (isActive) setFailure(isGone ? NO_SUCH_FILE : errorMessage(error));
      },
    );
    return () => void (isActive = false);
  }, [fileId]);
  return (
    <Dialog title="Share this file" onClose={onClose}>
      {failure && <p role="alert">{failure}</p>}
      {!access && !failure && <p className="dlg-hint">Loading…</p>}
      {access && (
        <>
          <FileAccessChoice
            fileId={fileId}
            access={access}
            onChange={(next) => {
              setAccess(next);
              onAccess?.(next);
            }}
          />
          {access.isPrivate ? (
            <CopyField
              label="Link"
              value={linkTo(filePath(fileId))}
              button="Copy link"
              hint="As long as this file is private, this link works only for you."
            />
          ) : (
            <Links path={filePath(fileId)} />
          )}
        </>
      )}
    </Dialog>
  );
}

/** One for people who have an account and, where that takes a code, an invite. */
function Links({ path }: { path: string }) {
  const { allowSignup, needsSignupCode = false } = useAppStore((state) => state.config);
  const hasInvites = allowSignup && needsSignupCode;
  const { code, isAdminOnly, failure } = useInviteCode(hasInvites);
  if (!hasInvites)
    return (
      <CopyField
        label="Link"
        value={linkTo(path)}
        button="Copy link"
        hint="Everyone with an account here can open this link and edit."
      />
    );
  return (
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
  );
}

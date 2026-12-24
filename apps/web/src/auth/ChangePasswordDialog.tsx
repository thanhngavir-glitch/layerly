import { useState, type FormEvent } from 'react';
import { ApiError, errorMessage, send } from '../app/api.js';
import { Dialog } from '../ui/Dialog.js';
import { showToast } from '../ui/Toast.js';
import { FormField, MIN_PASSWORD_LENGTH } from './AuthCard.js';

export function ChangePasswordDialog({ onClose }: { onClose: () => void }) {
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ current?: string; password?: string }>({});
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const isShort = password.length < MIN_PASSWORD_LENGTH;
    setErrors({
      current: current ? undefined : 'Enter your current password',
      password: isShort ? `Use at least ${MIN_PASSWORD_LENGTH} characters` : undefined,
    });
    if (!current || isShort) return;
    setBusy(true);
    try {
      await send('POST', '/api/auth/password', { currentPassword: current, password });
      showToast('Password changed. Other devices were logged out.');
      onClose();
    } catch (error) {
      const isWrong = error instanceof ApiError && error.code === 'wrong-password';
      setErrors({ [isWrong ? 'current' : 'password']: errorMessage(error) });
      setBusy(false);
    }
  };
  return (
    <Dialog
      title="Change password"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--secondary btn--md" type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn--primary btn--md"
            type="submit"
            form="change-password"
            disabled={busy}
          >
            Change password
          </button>
        </>
      }
    >
      <form id="change-password" onSubmit={(event) => void submit(event)} noValidate>
        <FormField
          label="Current password"
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={setCurrent}
          error={errors.current}
          autoFocus
        />
        <FormField
          label="New password"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={setPassword}
          error={errors.password}
          hint={`At least ${MIN_PASSWORD_LENGTH} characters`}
        />
      </form>
    </Dialog>
  );
}

import { useState, type FormEvent } from 'react';
import { errorMessage, send } from '../app/api.js';
import { navigate } from '../app/router.js';
import { useAppStore } from '../app/store.js';
import { AuthCard, FormAlert, FormField, MIN_PASSWORD_LENGTH, SubmitButton } from './AuthCard.js';

export function ResetPasswordPage() {
  const [token] = useState(() => new URLSearchParams(window.location.search).get('token'));
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [isDone, setDone] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setFailure(undefined);
    const isShort = password.length < MIN_PASSWORD_LENGTH;
    setError(isShort ? `Use at least ${MIN_PASSWORD_LENGTH} characters` : undefined);
    if (isShort) return;
    setBusy(true);
    try {
      await send('POST', '/api/auth/reset', { token, password });
      setDone(true);
      useAppStore.getState().setUser(null);
    } catch (problem) {
      setFailure(errorMessage(problem));
    }
    setBusy(false);
  };
  const backToLogin = (
    <button className="btn btn--primary btn--lg btn--block" onClick={() => navigate('/login')}>
      Log in
    </button>
  );

  if (!token)
    return (
      <AuthCard
        title="Link not complete"
        subtitle="Open the whole reset link you were given, or ask an admin for a new one."
      >
        {backToLogin}
      </AuthCard>
    );
  if (isDone)
    return (
      <AuthCard title="Password changed" subtitle="Log in with your new password.">
        {backToLogin}
      </AuthCard>
    );
  return (
    <AuthCard title="Set a new password" subtitle="This link works once.">
      <form onSubmit={(event) => void submit(event)} noValidate>
        {failure && <FormAlert>{failure}</FormAlert>}
        <FormField
          label="New password"
          name="password"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={setPassword}
          error={error}
          hint={`At least ${MIN_PASSWORD_LENGTH} characters`}
          autoFocus
        />
        <SubmitButton busy={busy}>Save password</SubmitButton>
      </form>
    </AuthCard>
  );
}

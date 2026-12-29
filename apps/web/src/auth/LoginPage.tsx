import { useState, type FormEvent } from 'react';
import { ApiError, errorMessage, send } from '../app/api.js';
import { linkTo, nextPath } from '../app/links.js';
import { navigate } from '../app/router.js';
import { useAppStore, type User } from '../app/store.js';
import { Icon } from '../ui/Icon.js';
import { AuthCard, FormAlert, FormField, MIN_PASSWORD_LENGTH, SubmitButton } from './AuthCard.js';

type Errors = {
  name?: string;
  email?: string;
  password?: string;
  code?: string;
  form?: string;
  vtc?: string;
};

const EMAIL = /^[^\s@]+@[^\s@]+$/;

const VTC_FAILED = 'The sign-in with VTC did not work. Try again.';
/** Why the server sent somebody back from a sign-in with VTC. Anything else reads as the last one. */
const VTC_PROBLEMS = new Map([
  ['vtc-conflict', 'Another VTC account already uses this email. Ask an admin.'],
  ['disabled', 'This account is switched off. Ask an admin.'],
  ['rate-limited', 'Too many attempts, try again later.'],
]);

export function LoginPage({ mode }: { mode: 'login' | 'signup' }) {
  const { config, setUser } = useAppStore();
  const isSignup = mode === 'signup';
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const query = new URLSearchParams(window.location.search);
  const [code, setCode] = useState(query.get('code') ?? '');
  const needsCode = isSignup && config.needsSignupCode === true;
  const next = nextPath(window.location);
  const problem = query.get('problem');
  const [errors, setErrors] = useState<Errors>(() =>
    !isSignup && problem ? { vtc: VTC_PROBLEMS.get(problem) ?? VTC_FAILED } : {},
  );
  const [busy, setBusy] = useState(false);

  const check = (): Errors => {
    const found: Errors = {};
    if (isSignup && !name.trim()) found.name = 'Enter your name';
    if (!EMAIL.test(email.trim())) found.email = 'Enter an email address, like you@example.com';
    if (!password) found.password = 'Enter your password';
    else if (isSignup && password.length < MIN_PASSWORD_LENGTH)
      found.password = `Use at least ${MIN_PASSWORD_LENGTH} characters`;
    if (needsCode && !code.trim()) found.code = 'Enter the code from your invite';
    return found;
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const found = check();
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    try {
      const { user } = await send<{ user: User }>(
        'POST',
        isSignup ? '/api/auth/signup' : '/api/auth/login',
        isSignup ? { name, email, password, code } : { email, password },
      );
      // A link to a file that needed an account continues to that file.
      navigate(next ?? '/files', { replace: true });
      setUser(user);
    } catch (error) {
      const message = errorMessage(error);
      const reason = error instanceof ApiError ? error.code : undefined;
      if (reason === 'email-used') setErrors({ email: message });
      else if (reason === 'wrong-code') setErrors({ code: message });
      else if (reason === 'name-used') setErrors({ name: message });
      else setErrors({ form: message });
      setBusy(false);
    }
  };
  const switchTo = (page: string, text: string) => {
    const kept = new URLSearchParams();
    if (next) kept.set('next', next);
    if (code) kept.set('code', code);
    const path = kept.size > 0 ? `${page}?${kept}` : page;
    return (
      <a
        href={path}
        onClick={(event) => {
          event.preventDefault();
          setErrors({});
          navigate(path);
        }}
      >
        {text}
      </a>
    );
  };

  if (isSignup && !config.allowSignup)
    return (
      <AuthCard
        title="Sign up"
        subtitle="New accounts are switched off. Ask an admin for access."
        footer={switchTo('/login', 'Back to log in')}
      />
    );
  const subtitle = isSignup
    ? `Create your Layerly account${next ? ' to open the file you were sent' : ''}.`
    : `Use your email and password${next ? ' to open the file you were sent' : ''}.`;
  // The link of a file does not let anybody new in, which they cannot know.
  const lacksInvite =
    !isSignup && next && config.allowSignup && config.needsSignupCode && !query.get('code');
  return (
    <AuthCard
      title={isSignup ? 'Sign up' : 'Log in'}
      subtitle={subtitle}
      footer={
        isSignup ? (
          <>Already have an account? {switchTo('/login', 'Log in')}</>
        ) : config.allowSignup ? (
          <>New here? {switchTo('/signup', 'Sign up')}</>
        ) : (
          'Forgot your password? Ask an admin for a reset link.'
        )
      }
    >
      {lacksInvite && (
        <div className="alert alert--info" role="note">
          <Icon name="info" />
          <div>
            <strong>No account yet?</strong> You need an invite link to sign up. Ask the person who
            sent you this file for one.
          </div>
        </div>
      )}
      {errors.vtc && <FormAlert>{errors.vtc}</FormAlert>}
      {!isSignup && config.vtcSignIn && (
        <>
          {/* At the address of the links, because the server sends the browser back there. */}
          <a
            className="btn btn--secondary btn--lg btn--block"
            href={linkTo(`/api/auth/vtc${next ? `?${new URLSearchParams({ next })}` : ''}`)}
          >
            Sign in with VTC
          </a>
          <p className="login-or">or</p>
        </>
      )}
      <form onSubmit={(event) => void submit(event)} noValidate>
        {errors.form && <FormAlert>{errors.form}</FormAlert>}
        {isSignup && (
          <FormField
            label="Name"
            name="name"
            autoComplete="name"
            value={name}
            onChange={setName}
            error={errors.name}
            hint="Use the name your admin gave you."
            maxLength={100}
            autoFocus
          />
        )}
        <FormField
          label="Email"
          name="email"
          type="email"
          autoComplete="username"
          placeholder="you@example.com"
          value={email}
          onChange={setEmail}
          error={errors.email}
          autoFocus={!isSignup}
        />
        <FormField
          label="Password"
          name="password"
          type="password"
          autoComplete={isSignup ? 'new-password' : 'current-password'}
          value={password}
          onChange={setPassword}
          error={errors.password}
          hint={isSignup ? `At least ${MIN_PASSWORD_LENGTH} characters` : undefined}
        />
        {needsCode && (
          <FormField
            label="Invite code"
            name="code"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={code}
            onChange={setCode}
            error={errors.code}
            hint="It is in the invite link, or ask whoever runs this app."
          />
        )}
        <SubmitButton busy={busy}>{isSignup ? 'Create account' : 'Log in'}</SubmitButton>
      </form>
    </AuthCard>
  );
}

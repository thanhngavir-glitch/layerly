import { useId, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { Icon, Logo } from '../ui/Icon.js';
import { usePage } from '../ui/use-page.js';

export const MIN_PASSWORD_LENGTH = 8;

export function AuthCard({
  title,
  subtitle,
  footer,
  children,
}: {
  title: string;
  subtitle: string;
  footer?: ReactNode;
  children?: ReactNode;
}) {
  usePage(title, 'login');
  return (
    <main className="login-card" aria-labelledby="login-title">
      <div className="login-brand">
        <Logo />
        <span>Design Studio</span>
      </div>
      <h1 id="login-title">{title}</h1>
      <p className="sub">{subtitle}</p>
      {children}
      {footer && <p className="login-foot">{footer}</p>}
    </main>
  );
}

type FieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> & {
  label: string;
  value: string;
  error?: string;
  hint?: string;
  onChange: (value: string) => void;
};

export function FormField({ label, error, hint, onChange, type, ...input }: FieldProps) {
  const id = useId();
  const [isShown, setShown] = useState(false);
  const isPassword = type === 'password';
  return (
    <div className="form-row">
      <label htmlFor={id}>{label}</label>
      <div className="input-wrap">
        <input
          {...input}
          className="input"
          id={id}
          type={isPassword && isShown ? 'text' : type}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || hint ? `${id}-note` : undefined}
          onChange={(event) => onChange(event.target.value)}
        />
        {isPassword && (
          <button
            className="icon-btn"
            type="button"
            aria-label={isShown ? 'Hide characters' : 'Show characters'}
            data-tip={isShown ? 'Hide password' : 'Show password'}
            onClick={() => setShown(!isShown)}
          >
            <Icon name={isShown ? 'eye-off' : 'eye'} />
          </button>
        )}
      </div>
      {error ? (
        <div className="field-error" id={`${id}-note`} role="alert">
          <Icon name="circle-alert" className="i--sm" />
          <span>{error}</span>
        </div>
      ) : (
        hint && (
          <p className="field-hint" id={`${id}-note`}>
            {hint}
          </p>
        )
      )}
    </div>
  );
}

export function FormAlert({ children }: { children: ReactNode }) {
  return (
    <div className="alert alert--danger" role="alert">
      <Icon name="shield-alert" />
      <div>{children}</div>
    </div>
  );
}

export function SubmitButton({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <button
      className={`btn btn--primary btn--lg btn--block${busy ? ' is-loading' : ''}`}
      type="submit"
      disabled={busy}
    >
      {children}
    </button>
  );
}

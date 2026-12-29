import { useState, type FormEvent } from 'react';
import { ApiError, errorMessage } from '../../app/api.js';
import { FormAlert } from '../../auth/AuthCard.js';
import { Dialog } from '../../ui/Dialog.js';
import { planeApi, type PlaneStatus } from './plane-api.js';

/** Which field an error is about. Every other one is about neither and shows above both. */
const FIELD_OF: Record<string, 'address' | 'key'> = {
  invalid_address: 'address',
  not_plane: 'address',
  invalid_key: 'key',
};

export function ConnectDialog({
  onClose,
  onConnected,
}: {
  onClose: () => void;
  onConnected: (status: PlaneStatus) => void;
}) {
  const [address, setAddress] = useState('');
  const [key, setKey] = useState('');
  const [error, setError] = useState<{ field?: 'address' | 'key'; text: string }>();
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(undefined);
    setBusy(true);
    try {
      onConnected(await planeApi.connect(address, key));
    } catch (failure) {
      const field = failure instanceof ApiError ? FIELD_OF[failure.code] : undefined;
      setError({ field, text: errorMessage(failure) });
      setBusy(false);
    }
  };
  const problemOf = (field: 'address' | 'key') =>
    error?.field === field && (
      <p className="field-error" id={`plane-${field}-error`} role="alert">
        {error.text}
      </p>
    );
  const marks = (field: 'address' | 'key') =>
    error?.field === field
      ? { 'aria-invalid': true, 'aria-describedby': `plane-${field}-error` }
      : {};
  return (
    <Dialog
      title="Connect Plane"
      onClose={onClose}
      footer={
        <button
          className="btn btn--primary btn--md"
          type="submit"
          form="connect-plane"
          disabled={busy}
        >
          Connect
        </button>
      }
    >
      <form id="connect-plane" onSubmit={(event) => void submit(event)} noValidate>
        {error && !error.field && <FormAlert>{error.text}</FormAlert>}
        <div className="form-row">
          <label htmlFor="plane-address">Plane address</label>
          <input
            {...marks('address')}
            className="input"
            id="plane-address"
            placeholder="https://plane.example.com"
            autoFocus
            value={address}
            onChange={(event) => setAddress(event.target.value)}
          />
          {problemOf('address')}
        </div>
        <div className="form-row">
          <label htmlFor="plane-key">API key</label>
          <input
            {...marks('key')}
            className="input"
            id="plane-key"
            type="password"
            autoComplete="off"
            value={key}
            onChange={(event) => setKey(event.target.value)}
          />
          {problemOf('key')}
          <p className="field-hint">
            Layerly keeps the key on its server and never shows it again.
          </p>
        </div>
      </form>
    </Dialog>
  );
}

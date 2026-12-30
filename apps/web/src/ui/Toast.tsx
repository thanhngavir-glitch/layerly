import { Signal } from '@design-studio/editor-engine';
import { createPortal } from 'react-dom';
import { useSignal } from './use-signal.js';

type ToastAction = { label: string; run: () => void };
type Toast = { id: number; text: string; action?: ToastAction };
const toasts = new Signal<readonly Toast[]>([]);
const VISIBLE_MS = 3000;
/** Longer when there is something to press. */
const ACTION_VISIBLE_MS = 8000;
let count = 0;

function hide(id: number): void {
  toasts.publish(toasts.value.filter((toast) => toast.id !== id));
}

export function showToast(text: string, action?: ToastAction): void {
  const id = (count += 1);
  toasts.publish([...toasts.value, { id, text, action }]);
  setTimeout(() => hide(id), action ? ACTION_VISIBLE_MS : VISIBLE_MS);
}

export function ToastHost() {
  const visible = useSignal(toasts);
  return createPortal(
    <div className="toast-host" role="status" aria-live="polite">
      {visible.map((toast) => (
        <div key={toast.id} className="toast can-mark">
          {toast.text}
          {toast.action && (
            <button
              className="toast__action"
              type="button"
              onClick={() => {
                hide(toast.id);
                toast.action!.run();
              }}
            >
              {toast.action.label}
            </button>
          )}
        </div>
      ))}
    </div>,
    document.body,
  );
}

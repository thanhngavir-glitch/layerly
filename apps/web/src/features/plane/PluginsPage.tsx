import { useEffect, useState } from 'react';
import { errorMessage } from '../../app/api.js';
import { useMay } from '../../app/roles.js';
import { navigate } from '../../app/router.js';
import { Workspace } from '../../files/Workspace.js';
import { showToast } from '../../ui/Toast.js';
import { ConnectDialog } from './ConnectDialog.js';
import { planeApi, type PlaneStatus } from './plane-api.js';
import './plane.css';

/** The plugins of the team, for admins. */
export function PluginsPage() {
  const isAdmin = useMay('manageAccounts');
  const [status, setStatus] = useState<PlaneStatus>();
  const [failure, setFailure] = useState<string>();
  const [isConnecting, setConnecting] = useState(false);

  useEffect(() => {
    if (!isAdmin) return navigate('/files', { replace: true });
    planeApi
      .status()
      .then(setStatus)
      .catch((error) => setFailure(errorMessage(error)));
  }, [isAdmin]);

  const disconnect = async () => {
    try {
      setStatus(await planeApi.disconnect());
    } catch (error) {
      showToast(errorMessage(error));
    }
  };

  if (!isAdmin) return null;
  return (
    <Workspace crumb="Plugins" page="plugins">
      {failure && (
        <p className="field-error" role="alert">
          {failure}
        </p>
      )}
      {status && (
        <PlaneCard
          status={status}
          onConnect={() => setConnecting(true)}
          onDisconnect={() => void disconnect()}
        />
      )}
      {isConnecting && (
        <ConnectDialog
          onClose={() => setConnecting(false)}
          onConnected={(connected) => {
            setStatus(connected);
            setConnecting(false);
            showToast('Plane is connected');
          }}
        />
      )}
    </Workspace>
  );
}

function PlaneCard({
  status,
  onConnect,
  onDisconnect,
}: {
  status: PlaneStatus;
  onConnect: () => void;
  onDisconnect: () => void;
}) {
  const isOn = status.state === 'on';
  return (
    <article className="plugin" aria-label="Plane plugin">
      <header>
        <svg viewBox="0 0 32 32" aria-hidden="true">
          <rect width="32" height="32" rx="7" fill="#fff" />
          <path d="M6 12l5-3v11l-5 3zm7.5 0l5-3v11l-5 3zm7.500 0l5-3v11l-5 3z" fill="#111" />
        </svg>
        <b>Plane</b>
        <span className={isOn ? 'is-on' : undefined}>{isOn ? 'Connected' : 'Off'}</span>
      </header>
      <p>Links scenes and Photoshop files to Plane tasks, and opens them from the task.</p>
      <footer>
        {status.state === 'on' && (
          <>
            <small>{status.address}</small>
            <button className="btn btn--secondary btn--md" type="button" onClick={onDisconnect}>
              Disconnect
            </button>
          </>
        )}
        {status.state === 'off' && (
          <>
            <small>Needs the address and an API key of Plane</small>
            <button className="btn btn--primary btn--md" type="button" onClick={onConnect}>
              Connect
            </button>
          </>
        )}
        {status.state === 'unavailable' && (
          <small>This server is not set up for Plane. Set PLUGIN_KEY_SECRET.</small>
        )}
      </footer>
    </article>
  );
}

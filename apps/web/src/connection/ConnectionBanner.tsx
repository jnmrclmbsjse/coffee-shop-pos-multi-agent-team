import { useConnectionWatch } from './use-connection-watch';
import './connection-banner.css';

/** For the admin pages. The POS says it in its header row. */
export function ConnectionBanner() {
  const notice = useConnectionWatch();
  // Always in the page, so a screen reader reads the text once when it appears.
  return (
    <div className="connection-banner" role="status">
      {notice === 'noConnection' && (
        <p>
          <strong>No connection</strong> to the shop system.
        </p>
      )}
      {notice === 'saveIsWaiting' && (
        <p>
          <strong>Still saving.</strong> Do not save again yet. If this stays,
          reload and check the list.
        </p>
      )}
    </div>
  );
}

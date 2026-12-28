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
          <strong>Still saving.</strong> The shop system has not replied yet. Do
          not save again until it does. If this message stays, reload the page
          and check the list before you save again.
        </p>
      )}
    </div>
  );
}

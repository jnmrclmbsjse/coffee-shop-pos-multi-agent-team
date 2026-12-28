import { Button } from '../ui/Button';
import { useAuth } from './AuthContext';
import './session-check.css';

/** While the app asks who is signed in. It never waits without a way on. */
export function SessionCheck({ label }: { label: string }) {
  const { sessionCheck, retrySessionCheck } = useAuth();

  if (sessionCheck === 'waiting') {
    return (
      <>
        <span className="spinner spinner-dark" aria-hidden="true" />
        <p>{label}</p>
      </>
    );
  }

  const isRetrying = sessionCheck === 'retrying';
  return (
    <>
      <h1 className="session-check-title">No connection</h1>
      <p className="session-check-text">
        The shop system does not reply. Check the connection, then tap Try
        again. The app opens by itself when the connection is back.
      </p>
      <Button kind="primary" busy={isRetrying} onClick={retrySessionCheck}>
        {isRetrying ? 'Trying again…' : 'Try again'}
      </Button>
    </>
  );
}

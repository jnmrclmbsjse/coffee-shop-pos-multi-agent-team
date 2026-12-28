import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth, type AuthNavigationState, type AuthNotice } from './AuthContext';

const NOTICE_TEXT: Record<AuthNotice, string> = {
  signedOut: 'You have been signed out.',
  sessionEnded: 'Your session ended. Sign in to continue.',
  credentialsChanged:
    'Your password or PIN was changed, so you were signed out. Sign in again to continue.',
};

export function SessionNotice() {
  const auth = useAuth();
  const location = useLocation();
  const notice = (location.state as AuthNavigationState | null)?.authNotice;

  useEffect(() => {
    if (notice) {
      auth.consumeNotice();
    }
  }, [auth.consumeNotice, notice]);

  if (!notice) return null;

  return (
    <div className="session-notice" role="status" aria-live="polite">
      {NOTICE_TEXT[notice]}
    </div>
  );
}

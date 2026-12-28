import { Component, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Button, buttonClass } from './Button';
import './error-boundary.css';

/** React writes the error to the console before it shows the fallback. */
class ErrorBoundary extends Component<
  {
    /** A change shows the children again. */
    resetKey?: string;
    fallback: (tryAgain: () => void) => ReactNode;
    children: ReactNode;
  },
  { isBroken: boolean }
> {
  override state = { isBroken: false };

  static getDerivedStateFromError() {
    return { isBroken: true };
  }

  override componentDidUpdate({ resetKey }: { resetKey?: string }) {
    if (this.state.isBroken && resetKey !== this.props.resetKey) this.tryAgain();
  }

  tryAgain = () => this.setState({ isBroken: false });

  override render() {
    return this.state.isBroken
      ? this.props.fallback(this.tryAgain)
      : this.props.children;
  }
}

/** Keeps the menu usable when one page cannot be shown. */
export function PageBoundary({
  id,
  waysBack,
  children,
}: {
  id?: string;
  /** The first one that is not the broken page is offered. */
  waysBack: { to: string; label: string }[];
  children: ReactNode;
}) {
  const { pathname } = useLocation();
  const back = waysBack.find(({ to }) => to !== pathname);
  return (
    <ErrorBoundary
      resetKey={pathname}
      fallback={(tryAgain) => (
        <main id={id} className="broken-page" role="alert">
          <h1>This page could not be shown</h1>
          <p>Tap Try again. You can also open another page from the menu.</p>
          <div>
            {back && (
              <Link className={buttonClass()} to={back.to}>
                Go to {back.label}
              </Link>
            )}
            <Button kind="primary" onClick={tryAgain}>
              Try again
            </Button>
          </div>
        </main>
      )}
    >
      {children}
    </ErrorBoundary>
  );
}

/** The last resort, when the menu itself is gone. */
export function AppBoundary({ children }: { children: ReactNode }) {
  return (
    <ErrorBoundary
      fallback={(tryAgain) => (
        <main className="broken-page is-whole-app" role="alert">
          <h1>The app could not be shown</h1>
          <p>Tap Try again. If that does not help, tap Go to the start page.</p>
          <div>
            <a className={buttonClass()} href="/">
              Go to the start page
            </a>
            <Button kind="primary" onClick={tryAgain}>
              Try again
            </Button>
          </div>
        </main>
      )}
    >
      {children}
    </ErrorBoundary>
  );
}

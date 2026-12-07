import { Component, type ErrorInfo, type ReactNode } from 'react';

import { isModuleLoadFailure, recoverModuleLoad } from './boot.ts';
import { CrashScreen } from './CrashScreen.tsx';

interface ErrorBoundaryProps {
  readonly children: ReactNode;
  /**
   * What to show instead of a crashed part, when the rest of the game goes on without it (the
   * 3D world without WebGL). Without it, the boundary shows the crash screen with a reload
   * button, never an empty page.
   */
  readonly fallback?: ReactNode;
  /** Told about the crash after it was logged, for a part that explains it in place. */
  readonly onCrash?: (error: unknown) => void;
}

interface ErrorBoundaryState {
  readonly failed: boolean;
}

/**
 * What the console gets about a crash. A development build logs the error itself for
 * debugging. A production build logs only the kind of error: its message may hold values the
 * player decrypted, and decrypted values never go to a log (CLAUDE.md section 9).
 */
export function crashReport(error: unknown, development: boolean): unknown {
  if (development) return error;
  return error instanceof Error ? error.name : typeof error;
}

/**
 * Catches a crash of the interface below it and shows the crash screen (a reload button), or
 * `fallback`. React has no hook for this, so this is the one class component of the client.
 * The crash is logged to the console (see `crashReport`); the screen never shows the error.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { failed: true };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error(
      'Deep Pull: a part of the interface crashed.',
      crashReport(error, import.meta.env.DEV),
      info.componentStack ?? '',
    );
    // A lazy part of the client did not load (an outdated cached file, a dependency the dev
    // server optimized again): one automatic reload fixes it; the crash screen shows meanwhile.
    if (isModuleLoadFailure(error)) recoverModuleLoad(window, error, import.meta.env.DEV);
    this.props.onCrash?.(error);
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    if ('fallback' in this.props) return this.props.fallback;
    return <CrashScreen />;
  }
}

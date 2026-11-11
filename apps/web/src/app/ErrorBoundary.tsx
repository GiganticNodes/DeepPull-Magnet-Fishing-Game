import { Button, Notice, Panel } from '@deeppull/ui';
import { Component, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  readonly children: ReactNode;
  /**
   * What to show instead of a crashed part, when the rest of the game goes on without it (the
   * 3D world without WebGL). Without it, the boundary offers a reload.
   */
  readonly fallback?: ReactNode;
}

interface ErrorBoundaryState {
  readonly failed: boolean;
}

/**
 * Catches a crash of the interface below it and offers a reload, or shows `fallback`. React
 * has no hook for this, so this is the one class component of the client. The error is not
 * shown or logged: it may hold values the player decrypted.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { failed: true };
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    if ('fallback' in this.props) return this.props.fallback;
    return (
      <Panel
        title="Something broke"
        actions={
          <Button
            onClick={() => {
              window.location.reload();
            }}
          >
            Reload the game
          </Button>
        }
      >
        <Notice tone="error">
          The game hit an error it could not recover from. Your progress is safe on chain.
        </Notice>
      </Panel>
    );
  }
}

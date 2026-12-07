import { Button, Notice } from '@deeppull/ui';
import { useConnect, useConnectors, type Connector } from 'wagmi';

import { isJudgeConnector } from '../../app/judge-connector.ts';
import { browserTestAccount } from '../../app/local-test-account.ts';
import { describeFailure } from '../../chain/errors.ts';
import { SeasonPicker } from './SeasonPicker.tsx';
import { SeasonProblem } from './SeasonProblem.tsx';
import { SecretLakebed } from './SecretLakebed.tsx';

/** The name a player reads for a wallet connector. */
function connectorLabel(connector: Connector): string {
  if (isJudgeConnector(connector)) return 'Use the judge wallet';
  if (connector.type === 'mock') {
    // Development only: a browser that plays another account of the node says which.
    const { index } = browserTestAccount();
    return index === 1
      ? 'Use the local test wallet'
      : `Use the local test wallet (account ${String(index)})`;
  }
  return connector.name === 'Injected' ? 'Connect a wallet' : `Connect ${connector.name}`;
}

/**
 * The landing screen (PRD 8.19 and 14): one line of pitch, the one brass action that connects
 * the wallet, the local test wallet as a quiet action on a local node only, the season
 * selector, and how the secret lakebed works.
 */
export function ConnectScreen() {
  const connectors = useConnectors();
  const { mutate: connect, isPending, error } = useConnect();
  // The local test wallet is offered on a local node only, and never as the main action.
  const primary = connectors.find((connector) => connector.type !== 'mock');
  const ordered =
    primary === undefined
      ? connectors
      : [primary, ...connectors.filter((connector) => connector !== primary)];
  return (
    <div className="dp-landing">
      <SeasonProblem />
      <p className="dp-landing__pitch">
        Magnet fishing on a lakebed nobody can see, not even the game.
      </p>
      <div className="dp-landing__actions">
        {ordered.map((connector) => (
          <Button
            key={connector.uid}
            tone={connector === primary ? 'primary' : 'quiet'}
            busy={isPending}
            onClick={() => {
              connect({ connector });
            }}
          >
            {connectorLabel(connector)}
          </Button>
        ))}
      </div>
      {error === null ? null : <Notice tone="error">{describeFailure(error).message}</Notice>}
      <SeasonPicker />
      <SecretLakebed />
    </div>
  );
}

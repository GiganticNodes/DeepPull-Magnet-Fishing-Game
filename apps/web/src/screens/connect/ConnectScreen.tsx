import { Button, Notice, Panel } from '@deeppull/ui';
import { useConnect, useConnectors, type Connector } from 'wagmi';

import { isJudgeConnector } from '../../app/judge-connector.ts';
import { describeFailure } from '../../chain/errors.ts';
import { SeasonPicker } from './SeasonPicker.tsx';
import { SecretLakebed } from './SecretLakebed.tsx';

/** The name a player reads for a wallet connector. */
function connectorLabel(connector: Connector): string {
  if (isJudgeConnector(connector)) return 'Use the judge wallet';
  if (connector.type === 'mock') return 'Use the local test wallet';
  return connector.name === 'Injected' ? 'Connect a browser wallet' : `Connect ${connector.name}`;
}

/**
 * The landing screen (PRD 8.19 and 14): the pitch, the season selector, the wallet that owns
 * the angler, and how the secret lakebed works.
 */
export function ConnectScreen() {
  const connectors = useConnectors();
  const { mutate: connect, isPending, error } = useConnect();
  return (
    <div className="dp-landing">
      <Panel title="Welcome to Deep Pull">
        <p>
          Nobody knows what lies on the lakebed, not even the game. Drive to the lakes, cast your
          magnet, and haul up junk, antiques, and the odd locked safe. Only you see what you catch.
          Connect your wallet to start fishing.
        </p>
        <SeasonPicker />
        <div className="dp-stack">
          {connectors.map((connector) => (
            <Button
              key={connector.uid}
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
      </Panel>
      <SecretLakebed />
    </div>
  );
}

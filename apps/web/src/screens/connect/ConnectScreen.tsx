import { Button, Notice, Panel } from '@deeppull/ui';
import { useConnect, useConnectors, type Connector } from 'wagmi';

import { describeFailure } from '../../chain/errors.ts';

/** The name a player reads for a wallet connector. */
function connectorLabel(connector: Connector): string {
  if (connector.type === 'mock') return 'Use the local test wallet';
  return connector.name === 'Injected' ? 'Connect a browser wallet' : `Connect ${connector.name}`;
}

/** The first screen: connect the wallet that owns the angler. */
export function ConnectScreen() {
  const connectors = useConnectors();
  const { mutate: connect, isPending, error } = useConnect();
  return (
    <Panel title="Welcome to Deep Pull">
      <p>
        Nobody knows what lies on the lakebed, not even the game. Connect your wallet to start
        fishing.
      </p>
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
  );
}

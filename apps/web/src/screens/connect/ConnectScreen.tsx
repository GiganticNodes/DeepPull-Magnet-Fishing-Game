import './title.css';

import { Button, LockIcon, MossTuft, Notice } from '@deeppull/ui';
import { useConnect, useConnectors, type Connector } from 'wagmi';

import { isJudgeConnector } from '../../app/judge-connector.ts';
import { browserTestAccount } from '../../app/local-test-account.ts';
import { describeFailure } from '../../chain/errors.ts';
import { SeasonPicker } from './SeasonPicker.tsx';
import { SeasonProblem } from './SeasonProblem.tsx';
import { SecretLakebed } from './SecretLakebed.tsx';
import { TitleLogo } from './TitleLogo.tsx';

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
 * The landing screen (PRD 8.19 and 14), drawn as the title screen of the game: the stone logo
 * under the pastel sky, one line of pitch on a dark slab, the one sand plank that connects the
 * wallet, the local test wallet as a quiet plank on a local node only, the season selector, and
 * how the secret lakebed works.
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
    <div className="dp-title-screen">
      <SeasonProblem />
      <TitleLogo />
      <p className="dp-title-screen__pitch dp-slab dp-slab--md dp-stone--stone">
        <span className="dp-title-screen__lock dp-slab dp-slab--sm dp-stone--pebble">
          <LockIcon />
        </span>
        Magnet fishing on a lakebed nobody can see, not even the game.
      </p>
      <div className="dp-title-screen__actions">
        {ordered.map((connector, index) => (
          <Button
            key={connector.uid}
            tone={connector === primary ? 'primary' : 'quiet'}
            busy={isPending}
            onClick={() => {
              connect({ connector });
            }}
          >
            {connectorLabel(connector)}
            {index === 0 ? (
              <MossTuft className="dp-title-screen__moss" size={30} variant={2} />
            ) : null}
          </Button>
        ))}
      </div>
      {error === null ? null : <Notice tone="error">{describeFailure(error).message}</Notice>}
      <SeasonPicker />
      <SecretLakebed />
    </div>
  );
}

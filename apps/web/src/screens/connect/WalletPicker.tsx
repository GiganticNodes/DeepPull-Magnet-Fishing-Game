import { Button, Dialog, MossTuft, Notice, WalletIcon } from '@deeppull/ui';
import { useCallback, useId, useState } from 'react';
import { useConnect, useConnectors, type Connector, type CreateConnectorFn } from 'wagmi';

import { isJudgeConnector } from '../../app/judge-connector.ts';
import { browserTestAccount } from '../../app/local-test-account.ts';
import { describeFailure } from '../../chain/errors.ts';
import {
  METAMASK_DOWNLOAD_URL,
  pageHasInjectedProvider,
  walletChoices,
  type WalletOption,
} from './wallet-choices.ts';

/** The name a player reads for the local test wallet of a local node. */
function testWalletLabel(): string {
  // Development only: a browser that plays another account of the node says which.
  const { index } = browserTestAccount();
  return index === 1
    ? 'Use the local test wallet'
    : `Use the local test wallet (account ${String(index)})`;
}

/** The wallet's own EIP-6963 icon, or the stone wallet glyph when it has none or it breaks. */
function WalletLogo({ icon }: { readonly icon: string | undefined }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className="dp-wallet-pick__logo dp-slab dp-slab--sm dp-stone--sand" aria-hidden="true">
      {icon === undefined || broken ? (
        <WalletIcon />
      ) : (
        // Decorative: the wallet's name follows on the same row.
        <img
          src={icon}
          alt=""
          width={24}
          height={24}
          draggable={false}
          onError={() => {
            setBroken(true);
          }}
        />
      )}
    </span>
  );
}

interface WalletGroupProps {
  readonly label: string;
  readonly options: readonly WalletOption<Connector>[];
  /** The connector of the connection on its way, if any. */
  readonly pending: Connector | CreateConnectorFn | undefined;
  readonly onPick: (connector: Connector) => void;
}

/** A labelled list of wallet rows: stone planks with the wallet's icon and name. */
function WalletGroup({ label, options, pending, onPick }: WalletGroupProps) {
  const labelId = useId();
  if (options.length === 0) return null;
  return (
    <section className="dp-wallet-pick__group" aria-labelledby={labelId}>
      <h3 id={labelId} className="dp-wallet-pick__label">
        {label}
      </h3>
      <ul className="dp-wallet-pick__rows">
        {options.map((wallet) => {
          const waiting = wallet.connector === pending;
          return (
            <li key={wallet.connector.uid}>
              {/* Not disabled while it waits, so the focus (and Escape) stays in the dialog. */}
              <button
                type="button"
                className="dp-button dp-button--quiet dp-wallet-pick__row"
                aria-busy={waiting}
                aria-disabled={waiting || undefined}
                onClick={() => {
                  if (!waiting) onPick(wallet.connector);
                }}
              >
                <WalletLogo icon={wallet.icon} />
                <span className="dp-wallet-pick__name">{wallet.name}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * The wallet actions of the title screen. A judge link offers its judge wallet and nothing else.
 * Otherwise one sand plank, "Connect wallet", opens a dialog that lists the wallets of this
 * browser (EIP-6963): MetaMask and Rabby first as recommended, then the others; with no wallet at
 * all it points to MetaMask. On a local node the local test wallet stays one click away as a
 * quiet plank of its own. A failed connection keeps the dialog open with the reason, so the
 * player can pick another wallet; a connection closes it, and the page moves on by itself.
 */
export function WalletPicker() {
  const connectors = useConnectors();
  const { mutate: connect, isPending, error, variables, reset } = useConnect();
  const [opener, setOpener] = useState<HTMLElement>();
  const open = opener !== undefined;
  const pending = isPending ? variables.connector : undefined;

  const close = useCallback(() => {
    setOpener(undefined);
    reset();
  }, [reset]);

  const judge = connectors.find(isJudgeConnector);
  if (judge !== undefined) {
    return (
      <>
        <div className="dp-title-screen__actions">
          <Button
            busy={isPending}
            onClick={() => {
              connect({ connector: judge });
            }}
          >
            Use the judge wallet
            <MossTuft className="dp-title-screen__moss" size={30} variant={2} />
          </Button>
        </div>
        {error === null ? null : <Notice tone="error">{describeFailure(error).message}</Notice>}
      </>
    );
  }

  const testWallet = connectors.find((connector) => connector.type === 'mock');
  const { recommended, others } = walletChoices(connectors, pageHasInjectedProvider());
  const found = recommended.length + others.length > 0;
  const pick = (connector: Connector) => {
    connect(
      { connector },
      {
        onSuccess: () => {
          setOpener(undefined);
        },
      },
    );
  };
  const waitingFor = [...recommended, ...others].find((wallet) => wallet.connector === pending);

  return (
    <>
      <div className="dp-title-screen__actions">
        <Button
          aria-haspopup="dialog"
          onClick={(event) => {
            // A failure of the test wallet should not show up inside the dialog.
            reset();
            setOpener(event.currentTarget);
          }}
        >
          Connect wallet
          <MossTuft className="dp-title-screen__moss" size={30} variant={2} />
        </Button>
        {testWallet === undefined ? null : (
          <Button
            tone="quiet"
            busy={pending === testWallet}
            onClick={() => {
              connect({ connector: testWallet });
            }}
          >
            {testWalletLabel()}
          </Button>
        )}
      </div>
      {open || error === null ? null : (
        <Notice tone="error">{describeFailure(error).message}</Notice>
      )}
      <Dialog
        open={open}
        title="Connect a wallet"
        onClose={close}
        returnFocus={opener}
        className="dp-wallet-pick"
      >
        {found ? (
          <>
            <WalletGroup
              label="Recommended"
              options={recommended}
              pending={pending}
              onPick={pick}
            />
            <WalletGroup label="Other wallets" options={others} pending={pending} onPick={pick} />
          </>
        ) : (
          <div className="dp-wallet-pick__empty">
            <p>No wallet found in this browser. Install one, then reload this page.</p>
            <a
              className="dp-button dp-button--primary dp-wallet-pick__install"
              href={METAMASK_DOWNLOAD_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              Install MetaMask
            </a>
          </div>
        )}
        {waitingFor === undefined ? null : (
          <p className="dp-wallet-pick__wait" role="status">
            Confirm in {waitingFor.name}.
          </p>
        )}
        {error === null ? null : <Notice tone="error">{describeFailure(error).message}</Notice>}
      </Dialog>
    </>
  );
}

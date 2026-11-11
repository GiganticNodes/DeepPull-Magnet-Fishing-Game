import { Button, Notice, Panel, Spinner } from '@deeppull/ui';
import { useGrantPermit, useHasPermit } from '@zama-fhe/react-sdk';
import { useMemo, type ReactNode } from 'react';

import { useGame } from '../../app/GameContext.tsx';

/**
 * Lets the game through once the wallet has signed a decryption permit for this visit. The
 * signature is asked for when the player presses the button, never on its own, and everything
 * below this gate may decrypt without another prompt.
 */
export function PermitGate({ children }: { readonly children: ReactNode }) {
  const { instance } = useGame();
  const contractAddresses = useMemo(() => [instance.game], [instance.game]);
  const permit = useHasPermit({ contractAddresses });
  const grantPermit = useGrantPermit();

  if (permit.data === true) return children;
  if (permit.isLoading) return <Spinner label="Looking for your permit" />;
  return (
    <Panel
      title="Unlock your secrets"
      actions={
        <Button
          busy={grantPermit.isPending}
          onClick={() => {
            grantPermit.mutate(contractAddresses);
          }}
        >
          Sign the permit
        </Button>
      }
    >
      <p>
        Your coins, your cargo, and every catch are encrypted on chain, and only your wallet may
        read them. Sign one permit so that this browser can decrypt them for you during this visit.
        The signature sends nothing and costs nothing.
      </p>
      {grantPermit.isError ? (
        <Notice tone="error">The permit was not signed. You can try again.</Notice>
      ) : null}
    </Panel>
  );
}

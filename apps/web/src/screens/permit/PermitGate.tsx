import { Button, Notice, Spinner } from '@deeppull/ui';
import { useGrantPermit, useHasPermit } from '@zama-fhe/react-sdk';
import { useMemo, type ReactNode } from 'react';

import { useGame } from '../../app/GameContext.tsx';
import { WalletExit } from '../connect/WalletExit.tsx';
import { Step } from '../Step.tsx';

/**
 * Lets the game through once the wallet has signed a decryption permit for this visit. The
 * signature is asked for when the player presses the button, never on its own, and everything
 * below this gate may decrypt without another prompt. The signature sends nothing and costs
 * nothing. "Use another wallet" goes back to the title screen, even while the wallet asks: a
 * permit that is never signed leaves nothing behind.
 */
export function PermitGate({ children }: { readonly children: ReactNode }) {
  const { instance } = useGame();
  const contractAddresses = useMemo(() => [instance.game], [instance.game]);
  const permit = useHasPermit({ contractAddresses });
  const grantPermit = useGrantPermit();

  if (permit.data === true) return children;
  if (permit.isLoading) return <Spinner label="Looking for your permit" />;
  return (
    <Step
      title="Unlock your secrets"
      lead="Sign once, for free, so this browser can read your coins and catches."
      exit={<WalletExit />}
      action={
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
      {grantPermit.isError ? (
        <Notice tone="error">The permit was not signed. Try again.</Notice>
      ) : null}
    </Step>
  );
}

import { Button } from '@deeppull/ui';
import { useConnectors, useDisconnect } from 'wagmi';

import { isJudgeConnector } from '../../app/judge-connector.ts';

export interface WalletExitProps {
  /**
   * True while a wallet transaction of the step is on its way (`register`, `setSession`): a
   * registration that is half sent must not be left behind.
   */
  readonly disabled?: boolean | undefined;
}

/**
 * The way out of a step before the game: it disconnects the wallet, and the page goes back to
 * the title screen with its wallet buttons, so the player can pick another wallet or account.
 * The app has no title screen with a wallet still connected (`GameScreens` shows the title
 * exactly while no wallet is connected), so going back and disconnecting are one action.
 *
 * A judge link plays one judge wallet and offers no other: there the judge banner's "Leave" is
 * the way out, and this shows nothing.
 */
export function WalletExit({ disabled = false }: WalletExitProps) {
  const judge = useConnectors().some(isJudgeConnector);
  const { mutate: disconnect, isPending } = useDisconnect();
  if (judge) return null;
  return (
    <Button
      tone="quiet"
      busy={isPending}
      disabled={disabled}
      onClick={() => {
        disconnect();
      }}
    >
      Use another wallet
    </Button>
  );
}

import { Notice, Spinner } from '@deeppull/ui';
import { useEffect, useMemo } from 'react';
import { useConnection } from 'wagmi';

import { useGame } from '../app/GameContext.tsx';
import { PlayContext, type Play } from '../app/PlayContext.tsx';
import { PurchaseProvider } from '../chain/PurchaseProvider.tsx';
import { useChainNow } from '../chain/use-chain-now.ts';
import { usePlayerProfile, useSessionStatus } from '../chain/use-player.ts';
import { playerScope, usePlayerStore } from '../state/player-store.ts';
import { ConnectScreen } from './connect/ConnectScreen.tsx';
import { RegisterScreen } from './connect/RegisterScreen.tsx';
import { GameBoard } from './GameBoard.tsx';
import { PermitGate } from './permit/PermitGate.tsx';

/** The game of a connected wallet: registration, the session key, the permit, then play. */
function PlayerGame({ wallet }: { readonly wallet: `0x${string}` }) {
  const profile = usePlayerProfile(wallet);
  const session = useSessionStatus(wallet, profile.data, useChainNow());
  const account = session.kind === 'ready' ? session.account : undefined;
  const play = useMemo<Play | undefined>(
    () =>
      profile.data === undefined || account === undefined
        ? undefined
        : { wallet, account, profile: profile.data },
    [wallet, account, profile.data],
  );

  if (profile.isError) {
    return <Notice tone="error">The season could not be reached. Check your connection.</Notice>;
  }
  if (profile.data === undefined) return <Spinner label="Reading your angler" />;
  if (!profile.data.registered) return <RegisterScreen wallet={wallet} mode="register" />;
  if (session.kind === 'loading') return <Spinner label="Looking for your session key" />;
  if (play === undefined) return <RegisterScreen wallet={wallet} mode="renew" />;
  return (
    <PlayContext value={play}>
      <PermitGate>
        <PurchaseProvider>
          <GameBoard />
        </PurchaseProvider>
      </PermitGate>
    </PlayContext>
  );
}

/** Everything a player sees: the connect screen, or the game of the connected wallet. */
export function GameScreens() {
  const { instance } = useGame();
  const { address } = useConnection();
  const enter = usePlayerStore((state) => state.enter);
  const leave = usePlayerStore((state) => state.leave);

  // What one player decrypted must never be shown to another wallet, chain, or season.
  useEffect(() => {
    if (address === undefined) leave();
    else enter(playerScope(instance.chainId, instance.game, address));
  }, [address, instance.chainId, instance.game, enter, leave]);

  return address === undefined ? <ConnectScreen /> : <PlayerGame key={address} wallet={address} />;
}

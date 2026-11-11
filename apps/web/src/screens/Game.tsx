import { Notice, Spinner } from '@deeppull/ui';
import { useEffect, useMemo } from 'react';
import { useConnection } from 'wagmi';

import { useGame } from '../app/GameContext.tsx';
import { PlayContext, type Play } from '../app/PlayContext.tsx';
import { ExhibitProvider } from '../chain/ExhibitProvider.tsx';
import { PurchaseProvider } from '../chain/PurchaseProvider.tsx';
import { useChainNow } from '../chain/use-chain-now.ts';
import { usePlayerProfile, useSessionStatus } from '../chain/use-player.ts';
import { useRetiredKeySweep } from '../chain/retired-keys.ts';
import { useRecordBookLoader } from '../chain/use-record-book.ts';
import { playerScope, usePlayerStore } from '../state/player-store.ts';
import { useRecordBookStore } from '../state/record-book.ts';
import { ConnectScreen } from './connect/ConnectScreen.tsx';
import { JudgeBanner } from './connect/JudgeBanner.tsx';
import { RegisterScreen } from './connect/RegisterScreen.tsx';
import { GameBoard } from './GameBoard.tsx';
import { PermitGate } from './permit/PermitGate.tsx';

/** Keeps the record book of the player current. It needs the permit, so it sits below the gate. */
function RecordBookLoader() {
  useRecordBookLoader();
  return null;
}

/** Brings back the gas money of a session key that an earlier renewal replaced. */
function RetiredKeySweep({ wallet }: { readonly wallet: `0x${string}` }) {
  useRetiredKeySweep(wallet);
  return null;
}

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
      <RetiredKeySweep wallet={wallet} />
      <PermitGate>
        <RecordBookLoader />
        <PurchaseProvider>
          <ExhibitProvider>
            <GameBoard />
          </ExhibitProvider>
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
  const enterBook = useRecordBookStore((state) => state.enter);
  const leaveBook = useRecordBookStore((state) => state.leave);

  // What one player decrypted must never be shown to another wallet, chain, or season.
  useEffect(() => {
    if (address === undefined) {
      leave();
      leaveBook();
    } else {
      const scope = playerScope(instance.chainId, instance.game, address);
      enter(scope);
      enterBook(scope);
    }
  }, [address, instance.chainId, instance.game, enter, leave, enterBook, leaveBook]);

  return (
    <>
      <JudgeBanner />
      {address === undefined ? <ConnectScreen /> : <PlayerGame key={address} wallet={address} />}
    </>
  );
}

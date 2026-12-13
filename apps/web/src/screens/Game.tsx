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
import { useSeasonHealth } from '../chain/use-season-health.ts';
import { playerScope, usePlayerStore } from '../state/player-store.ts';
import { useRecordBookStore } from '../state/record-book.ts';
import { browserTravelPostStorage, useTravelPostStore } from '../state/travel-post-store.ts';
import { browserWildlifeStorage, useWildlifeStore } from '../state/wildlife-store.ts';
import { ConnectScreen } from './connect/ConnectScreen.tsx';
import { JudgeBanner } from './connect/JudgeBanner.tsx';
import { RegisterScreen } from './connect/RegisterScreen.tsx';
import { SeasonProblem } from './connect/SeasonProblem.tsx';
import { WalletExit } from './connect/WalletExit.tsx';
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
  const seasonHealth = useSeasonHealth(false);
  const session = useSessionStatus(wallet, profile.data, useChainNow());
  const account = session.kind === 'ready' ? session.account : undefined;
  const play = useMemo<Play | undefined>(
    () =>
      profile.data === undefined || account === undefined
        ? undefined
        : { wallet, account, profile: profile.data },
    [wallet, account, profile.data],
  );

  // Without a profile nothing can be shown: the screen says why (on the local node, what to run)
  // and checks the season again by itself until the profile can be read. Once there is one, a
  // lost connection keeps the game on screen (the world, the decrypted values, the permit) with
  // a notice, and play goes on when the node answers again. Every step before the game offers
  // the way back to the title screen (`WalletExit`), so a player is never stuck on one.
  const seasonDown = seasonHealth.check !== undefined && seasonHealth.check.health !== 'ready';
  if (profile.data === undefined && (profile.isError || seasonDown)) {
    return (
      <SeasonProblem
        always
        onRetry={() => {
          void profile.refetch();
        }}
        exit={<WalletExit />}
      />
    );
  }
  if (profile.data === undefined) return <Spinner label="Reading your angler" />;
  if (!profile.data.registered) return <RegisterScreen wallet={wallet} mode="register" />;
  if (session.kind === 'loading') return <Spinner label="Looking for your session key" />;
  if (play === undefined) return <RegisterScreen wallet={wallet} mode="renew" />;
  return (
    <PlayContext value={play}>
      {profile.isError ? (
        <div className="dp-connection" role="alert">
          <Notice tone="error">The season cannot be reached right now. Retrying.</Notice>
        </div>
      ) : null}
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
      useWildlifeStore.getState().leave();
      useTravelPostStore.getState().leave();
    } else {
      const scope = playerScope(instance.chainId, instance.game, address);
      enter(scope);
      enterBook(scope);
      // The species this player has seen: not confidential, kept in this browser.
      useWildlifeStore.getState().enter(scope, browserWildlifeStorage());
      // The travel posts this player marked (ADR 0011): not confidential, kept in this browser.
      useTravelPostStore.getState().enter(scope, browserTravelPostStorage());
    }
  }, [address, instance.chainId, instance.game, enter, leave, enterBook, leaveBook]);

  return (
    <>
      <JudgeBanner />
      {address === undefined ? <ConnectScreen /> : <PlayerGame key={address} wallet={address} />}
    </>
  );
}

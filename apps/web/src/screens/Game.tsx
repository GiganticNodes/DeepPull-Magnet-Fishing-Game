import { Notice, Spinner } from '@deeppull/ui';
import { useEffect, useState } from 'react';
import { useConnection } from 'wagmi';

import { useGame } from '../app/GameContext.tsx';
import { playerScope, usePlayerStore } from '../state/player-store.ts';
import { ConnectScreen } from './connect/ConnectScreen.tsx';
import { RegisterScreen } from './connect/RegisterScreen.tsx';
import { Hud } from './hud/Hud.tsx';
import { usePlayerProfile, useSessionStatus } from './hud/use-player.ts';

const CLOCK_TICK_MS = 1_000;

/** The current time in seconds, refreshed every second. */
function useNowSeconds(): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1_000));
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Math.floor(Date.now() / 1_000));
    }, CLOCK_TICK_MS);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return now;
}

/** The game of a connected wallet: registration, the session key, then play. */
function Play({ wallet }: { readonly wallet: `0x${string}` }) {
  const profile = usePlayerProfile(wallet);
  const session = useSessionStatus(wallet, profile.data, useNowSeconds());

  if (profile.isError) {
    return <Notice tone="error">The season could not be reached. Check your connection.</Notice>;
  }
  if (profile.data === undefined) return <Spinner label="Reading your angler" />;
  if (!profile.data.registered) return <RegisterScreen wallet={wallet} mode="register" />;
  if (session.kind === 'loading') return <Spinner label="Looking for your session key" />;
  if (session.kind === 'missing') return <RegisterScreen wallet={wallet} mode="renew" />;
  return <Hud wallet={wallet} profile={profile.data} />;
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

  return address === undefined ? <ConnectScreen /> : <Play key={address} wallet={address} />;
}

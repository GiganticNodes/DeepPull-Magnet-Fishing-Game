import { HandleCacheContext, type HandleCacheSource } from '@deeppull/fhe-client';
import { useCallback, useEffect, type ReactNode } from 'react';
import { useConnection } from 'wagmi';

import { useGame } from '../app/GameContext.tsx';
import { browserStorage } from '../state/settings-store.ts';
import { cloudBackend, cloudSession, useCloudSession } from './cloud-session.ts';
import { playerChannels, recordSettingsStamps } from './prefs-channels.ts';
import { startPrefsSync, storageStampBook } from './prefs-sync.ts';

/**
 * Runs "Sync across devices" for everything below (docs/adr/0024-hybrid-supabase.md): reads the
 * stored auth session, signs it out when another wallet connects, syncs the prefs of the signed
 * in wallet, and gives the decryption hooks of `@deeppull/fhe-client` the sealed cache once it
 * is unlocked. It never asks the wallet for anything: the signatures come from the settings
 * control, after a click. Without a project, or signed out, the children run exactly as before.
 */
export function CloudSync({ children }: { readonly children: ReactNode }) {
  const session = cloudSession();
  const { phase, wallet, sealed } = useCloudSession();
  const { instance } = useGame();
  const { address, status } = useConnection();
  const configured = phase !== 'off';

  useEffect(() => {
    if (!configured) return undefined;
    void session.restore();
    // Settings changed while sync is off still win over an older row at the next sign-in.
    return recordSettingsStamps(storageStampBook(browserStorage()));
  }, [configured, session]);

  // Also when the signed in wallet changes: a restored session of another wallet signs out.
  useEffect(() => {
    if (!configured) return;
    session.walletChanged(
      status === 'connected' ? address : status === 'disconnected' ? null : undefined,
    );
  }, [configured, session, address, status, wallet]);

  const connected = status === 'connected' ? address.toLowerCase() : undefined;
  useEffect(() => {
    const backend = cloudBackend();
    if (backend === undefined || phase !== 'signedIn' || wallet === undefined) return undefined;
    if (connected !== wallet) return undefined;
    const storage = browserStorage();
    const sync = startPrefsSync({
      backend,
      wallet,
      channels: playerChannels({ chainId: instance.chainId, game: instance.game, wallet }, storage),
      stamps: storageStampBook(storage),
    });
    const flush = (): void => {
      if (document.visibilityState === 'hidden') void sync.flush();
    };
    document.addEventListener('visibilitychange', flush);
    return () => {
      document.removeEventListener('visibilitychange', flush);
      sync.stop();
    };
  }, [phase, wallet, connected, instance.chainId, instance.game]);

  useEffect(() => {
    if (sealed === undefined) return undefined;
    // A tab that goes to the background or closes seals what it has not saved yet.
    const flush = (): void => {
      if (document.visibilityState === 'hidden') void sealed.flush();
    };
    document.addEventListener('visibilitychange', flush);
    return () => {
      document.removeEventListener('visibilitychange', flush);
    };
  }, [sealed]);

  const source = useCallback<HandleCacheSource>(
    (scope) =>
      sealed?.belongsTo({
        chainId: scope.chainId,
        game: scope.contractAddress,
        wallet: scope.wallet,
      }) === true
        ? sealed
        : undefined,
    [sealed],
  );

  return <HandleCacheContext value={source}>{children}</HandleCacheContext>;
}

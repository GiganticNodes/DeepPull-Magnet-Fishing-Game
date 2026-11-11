import { LOCATIONS, VEHICLES } from '@deeppull/game-data';
import { Badge, Button, Notice, Panel, Spinner } from '@deeppull/ui';
import { useQuery } from '@tanstack/react-query';
import { useDecryptValues, useGrantPermit, useHasPermit } from '@zama-fhe/react-sdk';
import { useDisconnect } from 'wagmi';

import { PLAYER_REFRESH_MS } from '../../app/config.ts';
import { useGame } from '../../app/GameContext.tsx';
import { formatCoins, shortAddress } from '../../lib/format.ts';
import type { PlayerProfile } from './use-player.ts';

/** The names and messages of an error and its causes, for the development server only. */
function developerDetail(error: unknown): string {
  const parts: string[] = [];
  let current = error;
  while (current instanceof Error && parts.length < 5) {
    parts.push(`${current.name}: ${current.message}`);
    current = current.cause;
  }
  return parts.join(' <- ');
}

/** A handle that was never written: the value behind it is zero. */
const EMPTY_HANDLE = `0x${'0'.repeat(64)}`;

/**
 * The coin balance. It is encrypted on chain, and only the wallet may decrypt it. The first
 * decryption needs a permit, which the wallet signs when the player asks for it, never on
 * its own.
 */
function CoinBalance({ wallet }: { readonly wallet: `0x${string}` }) {
  const { instance, client } = useGame();
  const contractAddresses = [instance.game];
  const permit = useHasPermit({ contractAddresses });
  const grantPermit = useGrantPermit();
  const handle = useQuery({
    queryKey: ['coins-handle', instance.game, wallet],
    queryFn: () => client.read('coinsOf', [wallet]),
    refetchInterval: PLAYER_REFRESH_MS,
  });

  const encrypted = handle.data;
  const decryptable = encrypted !== undefined && encrypted !== EMPTY_HANDLE;
  const decrypted = useDecryptValues(
    decryptable ? [{ encryptedValue: encrypted, contractAddress: instance.game }] : [],
    { enabled: permit.data === true && decryptable },
  );

  if (permit.data !== true) {
    return (
      <Button
        tone="quiet"
        busy={grantPermit.isPending || permit.isLoading}
        onClick={() => {
          grantPermit.mutate(contractAddresses);
        }}
      >
        Show my coins
      </Button>
    );
  }
  if (encrypted === EMPTY_HANDLE) return <strong>0 coins</strong>;
  if (decrypted.isError) {
    return (
      <Notice tone="error">
        Your coins could not be decrypted.{' '}
        {/* The technical reason helps a developer and holds no decrypted value. */}
        {import.meta.env.DEV ? developerDetail(decrypted.error) : null}
      </Notice>
    );
  }
  const coins = encrypted === undefined ? undefined : decrypted.data?.[encrypted];
  return typeof coins === 'bigint' ? (
    <strong>{formatCoins(coins)} coins</strong>
  ) : (
    <Spinner label="Decrypting your coins" />
  );
}

export interface HudProps {
  readonly wallet: `0x${string}`;
  readonly profile: PlayerProfile;
}

/** Who is playing, where they are, what they drive, and what they own. */
export function Hud({ wallet, profile }: HudProps) {
  const { mutate: disconnect } = useDisconnect();
  const location = LOCATIONS.find((candidate) => candidate.id === profile.location);
  const vehicle = VEHICLES.find((candidate) => candidate.vehicleClass === profile.vehicleClass);
  return (
    <Panel
      title="Your angler"
      actions={
        <Button
          tone="quiet"
          onClick={() => {
            disconnect();
          }}
        >
          Disconnect
        </Button>
      }
    >
      <p className="dp-row">
        <Badge>{shortAddress(wallet)}</Badge>
        <Badge tone="good">{location?.name ?? 'On the road'}</Badge>
        <Badge>{vehicle?.name ?? 'No vehicle'}</Badge>
      </p>
      <CoinBalance wallet={wallet} />
    </Panel>
  );
}

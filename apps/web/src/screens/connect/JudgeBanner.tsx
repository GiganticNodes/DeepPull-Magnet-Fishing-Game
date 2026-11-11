import { Badge, Button } from '@deeppull/ui';
import { useConnectors, useDisconnect } from 'wagmi';

import { isJudgeConnector } from '../../app/judge-connector.ts';

/**
 * The "Judge wallet" banner of a tab opened with a judge link (PRD 18.3), above the landing and
 * the steps before the game. In the game the HUD marks the judge wallet and the settings leave.
 * Leaving disconnects the judge connector, which forgets the key; the page then starts again
 * without it.
 */
export function JudgeBanner() {
  const judge = useConnectors().find(isJudgeConnector);
  const { mutate: disconnect, isPending } = useDisconnect();
  if (judge === undefined) return null;
  return (
    <p className="dp-judge" role="status">
      <Badge tone="warning">Judge wallet</Badge>
      <Button
        tone="quiet"
        busy={isPending}
        onClick={() => {
          disconnect({ connector: judge });
        }}
      >
        Leave
      </Button>
    </p>
  );
}

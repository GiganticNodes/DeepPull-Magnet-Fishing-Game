import { deepPullGameAbi } from './generated/abi.ts';
import type { SeasonInstance } from './seasons.ts';

export { deepPullGameAbi };

/** Address and ABI of a season instance, in the shape viem and wagmi take for a contract call. */
export function gameContract(instance: SeasonInstance) {
  return { address: instance.game, abi: deepPullGameAbi } as const;
}

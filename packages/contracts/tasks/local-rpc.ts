/** The address of the local node when `LOCAL_RPC_URL` is not set. */
export const DEFAULT_LOCAL_RPC_URL = 'http://127.0.0.1:8545';

/**
 * The address of the local Hardhat node: `LOCAL_RPC_URL`, or port 8545 on this machine. Moving
 * it lets two local nodes run side by side, for example one for the client and one for a
 * script rehearsal.
 */
export function localRpcUrl(environment: NodeJS.ProcessEnv = process.env): string {
  const value = environment.LOCAL_RPC_URL?.trim();
  return value === undefined || value === '' ? DEFAULT_LOCAL_RPC_URL : value;
}

/** The port of the local node, for `hardhat node --port`. */
export function localRpcPort(environment: NodeJS.ProcessEnv = process.env): number {
  const url = new URL(localRpcUrl(environment));
  if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
    throw new Error(`LOCAL_RPC_URL must point at this machine, not ${url.hostname}.`);
  }
  const port = Number(url.port === '' ? '80' : url.port);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error('LOCAL_RPC_URL names no valid port.');
  }
  return port;
}

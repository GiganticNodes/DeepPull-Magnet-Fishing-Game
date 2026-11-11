import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { NETWORK_NAMES } from '../networks.ts';
import {
  emitAbiModule,
  emitDeploymentsModule,
  parseDeployment,
  type SeasonDeployment,
} from './emit.ts';

/**
 * Writes the generated modules of this package from what `@deeppull/contracts` publishes:
 * the ABI of the compiled game and the recorded season deployments.
 */

const contractsRoot = path.dirname(
  fileURLToPath(import.meta.resolve('@deeppull/contracts/package.json')),
);
const artifactFile = fileURLToPath(
  import.meta.resolve('@deeppull/contracts/artifacts/DeepPullGame.json'),
);
const outputDir = path.join(import.meta.dirname, '..', 'generated');

async function readDeployments(): Promise<SeasonDeployment[]> {
  const deployments: SeasonDeployment[] = [];
  for (const network of NETWORK_NAMES) {
    const networkDir = path.join(contractsRoot, 'deployments', network);
    const files = await readdir(networkDir).catch(() => []);
    for (const file of files.filter((name) => name.endsWith('.json')).sort()) {
      const source = path.join('deployments', network, file);
      const deployment = parseDeployment(
        await readFile(path.join(networkDir, file), 'utf8'),
        source,
      );
      // The folder and the file name are the identity of a deployment.
      if (deployment.network !== network || `${deployment.season}.json` !== file) {
        throw new Error(
          `Deployment file ${source} records ${deployment.network}/${deployment.season}.`,
        );
      }
      deployments.push(deployment);
    }
  }
  return deployments;
}

const artifact = JSON.parse(await readFile(artifactFile, 'utf8')) as { abi?: unknown };
const deployments = await readDeployments();

await mkdir(outputDir, { recursive: true });
await writeFile(path.join(outputDir, 'abi.ts'), emitAbiModule(artifact.abi), 'utf8');
await writeFile(path.join(outputDir, 'deployments.ts'), emitDeploymentsModule(deployments), 'utf8');

console.log(`Wrote the game ABI and ${deployments.length} season deployment(s) to ${outputDir}`);

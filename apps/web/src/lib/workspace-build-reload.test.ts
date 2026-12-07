import { describe, expect, it } from 'vitest';

import { isWorkspaceBuildFile } from './workspace-build-reload.ts';

const ROOT = 'E:\\Game';

describe('the files whose change reloads the page in development', () => {
  it('are the build files of a workspace package', () => {
    expect(
      isWorkspaceBuildFile('E:/Game/packages/fhe-client/dist/generated/deployments.js', ROOT),
    ).toBe(true);
    expect(isWorkspaceBuildFile('E:\\Game\\packages\\game-data\\dist\\index.js', ROOT)).toBe(true);
    expect(isWorkspaceBuildFile('e:/game/packages/fhe-client/dist/index.js', `${ROOT}\\`)).toBe(
      true,
    );
  });

  it('are not the sources of a package or the files of the client', () => {
    expect(isWorkspaceBuildFile('E:/Game/packages/ui/src/Button.tsx', ROOT)).toBe(false);
    expect(isWorkspaceBuildFile('E:/Game/packages/fhe-client/dist', ROOT)).toBe(false);
    expect(isWorkspaceBuildFile('E:/Game/apps/web/src/app/App.tsx', ROOT)).toBe(false);
    expect(isWorkspaceBuildFile('E:/Game/apps/web/dist/index.html', ROOT)).toBe(false);
    expect(isWorkspaceBuildFile('E:/Other/packages/fhe-client/dist/index.js', ROOT)).toBe(false);
    expect(isWorkspaceBuildFile('E:/Game/packages/dist/index.js', ROOT)).toBe(false);
  });
});

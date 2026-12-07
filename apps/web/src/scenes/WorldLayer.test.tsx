import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useWorldLoadStore } from '../state/world-load-store.ts';

/** How the stand-in world behaves on its next mount. */
type SceneMode = 'ok' | 'crash' | 'module' | 'context';
const scene = vi.hoisted((): { mode: SceneMode; mounts: number } => ({ mode: 'ok', mounts: 0 }));

// The real world needs WebGL and PlayCanvas; this one crashes, loses its context, or renders.
vi.mock('./WorldCanvas.tsx', () => ({
  WorldCanvas: function StandIn({ onContextFailure }: { onContextFailure?: () => void }) {
    if (scene.mode === 'crash')
      throw new TypeError("Cannot read properties of undefined (reading 'x')");
    if (scene.mode === 'module') {
      throw new SyntaxError(
        "The requested module '/src/systems/input/space-key.ts' does not provide an export named 'spaceAction'",
      );
    }
    useEffect(() => {
      scene.mounts += 1;
      if (scene.mode === 'context') onContextFailure?.();
    }, [onContextFailure]);
    return <p>the world</p>;
  },
}));

const { WorldLayer } = await import('./WorldLayer.tsx');

beforeEach(() => {
  scene.mode = 'ok';
  scene.mounts = 0;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Renders the layer and lets the lazy world load. */
async function renderLayer() {
  const view = render(<WorldLayer paused={false} />);
  await act(async () => {
    await Promise.resolve();
  });
  return view;
}

describe('the world layer when the 3D view cannot show (bug 149)', () => {
  it('shows the world when nothing goes wrong', async () => {
    await renderLayer();
    expect(await screen.findByText('the world')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reload the 3D view' })).toBeNull();
  });

  it('says so over the world area when the scene crashes, and mounts a new world on reload', async () => {
    scene.mode = 'crash';
    await renderLayer();
    expect(await screen.findByText('The 3D view stopped.')).toBeTruthy();
    // The loading screen gives the window to the panels instead of covering a dead world.
    expect(useWorldLoadStore.getState().ready).toBe(true);
    scene.mode = 'ok';
    fireEvent.click(screen.getByRole('button', { name: 'Reload the 3D view' }));
    expect(await screen.findByText('the world')).toBeTruthy();
    expect(screen.queryByText('The 3D view stopped.')).toBeNull();
  });

  it('reloads the page for a world file that did not load', async () => {
    scene.mode = 'module';
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => undefined);
    await renderLayer();
    expect(await screen.findByText('The 3D view did not load.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reload the 3D view' }));
    expect(reload).toHaveBeenCalled();
  });

  it('says so when the WebGL context is lost for good, and starts a new context on reload', async () => {
    scene.mode = 'context';
    await renderLayer();
    expect(await screen.findByText('The 3D view lost the graphics card.')).toBeTruthy();
    expect(screen.queryByText('the world')).toBeNull();
    scene.mode = 'ok';
    fireEvent.click(screen.getByRole('button', { name: 'Reload the 3D view' }));
    expect(await screen.findByText('the world')).toBeTruthy();
    expect(scene.mounts).toBe(2);
  });
});

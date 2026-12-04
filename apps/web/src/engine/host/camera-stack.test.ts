import { describe, expect, it } from 'vitest';

import { CameraStack } from './camera-stack.ts';

describe('CameraStack', () => {
  it('renders the latest claim, and the one before when it lets go', () => {
    const cameras = new CameraStack('fallback');
    expect(cameras.active).toBe('fallback');
    const releaseOverview = cameras.claim('overview');
    const releasePlayer = cameras.claim('player');
    expect(cameras.active).toBe('player');
    releasePlayer();
    expect(cameras.active).toBe('overview');
    releaseOverview();
    expect(cameras.active).toBe('fallback');
  });

  it('keeps the active camera when an earlier claim lets go, and tells listeners of changes only', () => {
    const cameras = new CameraStack('fallback');
    const changes: string[] = [];
    const unsubscribe = cameras.subscribe(() => changes.push(cameras.active));
    const releaseFirst = cameras.claim('first');
    cameras.claim('second');
    releaseFirst();
    releaseFirst();
    expect(cameras.active).toBe('second');
    expect(changes).toEqual(['first', 'second']);
    unsubscribe();
    cameras.claim('third');
    expect(changes).toEqual(['first', 'second']);
  });
});

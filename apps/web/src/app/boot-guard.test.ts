import { readFileSync } from 'node:fs';
import path from 'node:path';
import { runInThisContext } from 'node:vm';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

import { bootGuardOf, markClientStarted } from './boot.ts';

/**
 * The boot guard and the boot screen of `index.html`, run as the browser runs them: the plain
 * script of the head, then the markup of `#root`. The guard is what stands between a start that
 * fails before React renders and an empty page.
 */
const INDEX_HTML = readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'index.html'),
  'utf8',
);

function guardScript(): string {
  const scripts = [...INDEX_HTML.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? '');
  const guard = scripts.find((code) => code.includes('__deepPullBoot'));
  if (guard === undefined) throw new Error('index.html has no boot guard.');
  return guard;
}

function rootMarkup(): string {
  const match = /<div id="root">([\s\S]*?)<\/div>\s*<script type="module"/.exec(INDEX_HTML);
  if (match?.[1] === undefined) throw new Error('index.html has no boot screen in #root.');
  return `<div id="root">${match[1]}</div>`;
}

function bootState(): string | null {
  return document.querySelector('#root > .dp-boot')?.getAttribute('data-state') ?? null;
}

let errors: MockInstance<typeof console.error>;

beforeEach(() => {
  vi.useFakeTimers();
  errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  document.body.innerHTML = rootMarkup();
  // The guard's own code, exactly as the page runs it: a plain script on the page's globals.
  runInThisContext(guardScript(), { filename: 'index.html' });
});

afterEach(() => {
  // The guards of earlier tests stay registered on the window: started, they do nothing.
  markClientStarted(window);
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('the boot screen of index.html', () => {
  it('says the game is starting, with the failed text and the reload button ready', () => {
    const root = document.getElementById('root');
    expect(root?.textContent).toContain('Starting the game.');
    expect(root?.textContent).toContain('The game could not start.');
    const actions = [...(root?.querySelectorAll('button[data-boot-action]') ?? [])].map(
      (button) => [button.getAttribute('data-boot-action'), button.textContent.trim()],
    );
    expect(actions).toEqual([
      ['reload', 'Reload the game'],
      ['reset', 'Reset local game data'],
    ]);
    expect(bootState()).toBeNull();
  });
});

describe('the reset of local game data', () => {
  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('clears the settings, old wallet connections, and the session storage only', async () => {
    const scope = '31337:0xc3e53f4d16ae77db1c982e75a937b9f60fe63690:0xabc';
    localStorage.setItem('deeppull:settings:v1', '{"mixVersion":1,"bindings":{"ready":["KeyF"]}}');
    localStorage.setItem('deeppull:settings:v0', 'garbage');
    localStorage.setItem('wagmi.store', '{"state":{}}');
    localStorage.setItem('wagmi.recentConnectorId', '"mock"');
    localStorage.setItem(`deeppull:tutorial:v1:${scope}`, '[0,1]');
    localStorage.setItem(`deeppull:wildlife:v1:${scope}`, '["heron"]');
    localStorage.setItem('deeppull.localTestAccount', '6');
    localStorage.setItem('another-app', 'kept');
    sessionStorage.setItem('anything', 'x');
    const reset = bootGuardOf(window)?.resetLocalData;
    if (reset === undefined) throw new Error('the guard offers no reset');
    await expect(reset()).resolves.toBe(4);
    expect(Object.keys(localStorage).sort()).toEqual(
      [
        'another-app',
        'deeppull.localTestAccount',
        `deeppull:tutorial:v1:${scope}`,
        `deeppull:wildlife:v1:${scope}`,
      ].sort(),
    );
    expect(sessionStorage.length).toBe(0);
  });

  it('resolves when the browser refuses site data', async () => {
    vi.spyOn(Storage.prototype, 'key').mockImplementation(() => {
      throw new DOMException('The operation is insecure.', 'SecurityError');
    });
    await expect(bootGuardOf(window)?.resetLocalData?.()).resolves.toBe(0);
  });
});

describe('the boot guard of index.html', () => {
  it('installs a guard that the client can mark as started', () => {
    const guard = bootGuardOf(window);
    expect(guard).toMatchObject({ started: false, failed: false });
    markClientStarted(window);
    expect(bootGuardOf(window)?.started).toBe(true);
  });

  it('shows the failed screen at once when a module script does not load', () => {
    const script = document.createElement('script');
    // Not a script type the test DOM would try to fetch; the guard reads only the element.
    script.type = 'text/x-not-loaded';
    script.src = `${location.origin}/src/main.tsx`;
    document.body.append(script);
    script.dispatchEvent(new Event('error'));
    expect(bootState()).toBe('failed');
    expect(bootGuardOf(window)?.failed).toBe(true);
    expect(errors).toHaveBeenCalledWith(
      'Deep Pull: the game could not start (the script /src/main.tsx did not load).',
    );
  });

  it('shows the failed screen when a module of the page throws while it is evaluated', () => {
    window.dispatchEvent(
      new ErrorEvent('error', {
        message: 'boom',
        filename: `${location.origin}/src/state/settings-store.ts`,
      }),
    );
    expect(bootState()).toBe('failed');
  });

  it('shows the failed screen when the start rejects a promise', () => {
    window.dispatchEvent(new Event('unhandledrejection'));
    expect(bootState()).toBe('failed');
  });

  it('ignores rejections of browser extensions', () => {
    const reason = new Error('User rejected');
    reason.stack = ['Error: User rejected', '    at chrome-extension://abc/inpage.js:1:2'].join(
      '\n',
    );
    window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason }));
    expect(bootState()).toBeNull();
  });

  it('ignores errors of browser extensions and failed images', () => {
    window.dispatchEvent(
      new ErrorEvent('error', { message: 'x', filename: 'chrome-extension://abc/inpage.js' }),
    );
    const image = document.createElement('img');
    document.body.append(image);
    image.dispatchEvent(new Event('error'));
    expect(bootState()).toBeNull();
  });

  it('never logs the page address or the error message (a judge link holds a key)', () => {
    window.dispatchEvent(
      new ErrorEvent('error', {
        message: 'judge key 0xsecret',
        filename: `${location.origin}/src/app/judge.ts`,
      }),
    );
    const logged = errors.mock.calls.flat().join(' ');
    expect(logged).not.toContain('0xsecret');
    expect(logged).not.toContain('#');
    expect(logged).toContain('/src/app/judge.ts');
  });

  it('leaves every error to React once the client started', () => {
    markClientStarted(window);
    window.dispatchEvent(new Event('unhandledrejection'));
    window.dispatchEvent(
      new ErrorEvent('error', { message: 'x', filename: `${location.origin}/src/x.ts` }),
    );
    expect(bootState()).toBeNull();
    expect(errors).not.toHaveBeenCalled();
  });

  it('shows the reload note after 15 s when the game has not rendered', () => {
    vi.advanceTimersByTime(14_999);
    expect(bootState()).toBeNull();
    vi.advanceTimersByTime(1);
    expect(bootState()).toBe('slow');
  });

  it('keeps the failed screen when the 15 s pass after a failure', () => {
    window.dispatchEvent(new Event('unhandledrejection'));
    vi.advanceTimersByTime(15_000);
    expect(bootState()).toBe('failed');
  });

  it('changes nothing after 15 s once React replaced the boot screen', () => {
    const root = document.getElementById('root');
    if (root === null) throw new Error('no root');
    root.innerHTML = '<div class="dp-app">The game</div>';
    vi.advanceTimersByTime(15_000);
    expect(root.innerHTML).toBe('<div class="dp-app">The game</div>');
  });
});

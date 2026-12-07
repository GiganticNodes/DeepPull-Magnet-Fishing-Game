import { readFileSync } from 'node:fs';
import path from 'node:path';
import { runInThisContext } from 'node:vm';
import { fileURLToPath } from 'node:url';

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
  type MockInstance,
} from 'vitest';

import {
  bootGuardOf,
  failureDetail,
  isModuleLoadFailure,
  markClientStarted,
  recoverModuleLoad,
  reportClientFailure,
} from './boot.ts';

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
let warnings: MockInstance<typeof console.warn>;

beforeEach(() => {
  vi.useFakeTimers();
  errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  warnings = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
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

/** The guard of the page, with its reload replaced by a spy. */
function guard() {
  const found = bootGuardOf(window);
  if (found === undefined) throw new Error('index.html installed no guard.');
  return found;
}

let reloads: Mock<() => void>;

function spyOnReload(): void {
  reloads = vi.fn<() => void>();
  guard().reloadPage = reloads;
}

/** A script element of the page; its type keeps the test DOM from fetching it. */
function scriptOf(src: string): HTMLScriptElement {
  const script = document.createElement('script');
  script.type = 'text/x-not-loaded';
  script.src = src;
  document.body.append(script);
  return script;
}

/** The entry script of the client: main.tsx in development, a hashed file in a build. */
function entry(): HTMLScriptElement {
  return scriptOf(`${location.origin}/src/main.tsx`);
}

/** Runs the guard again on the same tab storage, as the page does after a reload. */
function reloadPage(): void {
  // The old page is gone: its guard must not hear the events of the new one.
  markClientStarted(window);
  document.body.innerHTML = rootMarkup();
  runInThisContext(guardScript(), { filename: 'index.html' });
  spyOnReload();
}

/** Lets the guard's reload chain run (the cache clear waits at most 8 s), short of 15 s. */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(8_100);
}

function detail(): string {
  return document.querySelector('#root > .dp-boot .dp-boot__detail')?.textContent ?? '';
}

describe('the boot guard of index.html', () => {
  beforeEach(() => {
    sessionStorage.clear();
    spyOnReload();
  });

  afterEach(() => {
    sessionStorage.clear();
  });

  it('installs a guard that the client can mark as started', () => {
    expect(guard()).toMatchObject({ started: false, failed: false });
    markClientStarted(window);
    expect(bootGuardOf(window)?.started).toBe(true);
  });

  it('reloads once when the entry script or a module it imports does not load', async () => {
    entry().dispatchEvent(new Event('error'));
    await settle();
    expect(reloads).toHaveBeenCalledTimes(1);
    expect(bootState()).toBeNull();
    expect(Number(sessionStorage.getItem('deeppull:boot-retry'))).toBeGreaterThan(0);
  });

  it('shows the failed screen with its details when the reload did not help, and never loops', async () => {
    entry().dispatchEvent(new Event('error'));
    await settle();
    expect(reloads).toHaveBeenCalledTimes(1);

    reloadPage();
    entry().dispatchEvent(new Event('error'));
    await settle();
    expect(reloads).not.toHaveBeenCalled();
    expect(bootState()).toBe('failed');
    expect(guard().failed).toBe(true);
    expect(detail()).toContain('/src/main.tsx');
    expect(errors).toHaveBeenCalledWith(expect.stringContaining('the game could not start'));

    // A third load within five minutes: still no automatic reload.
    reloadPage();
    entry().dispatchEvent(new Event('error'));
    await settle();
    expect(reloads).not.toHaveBeenCalled();
    expect(bootState()).toBe('failed');
  });

  it('allows one more automatic reload five minutes later', async () => {
    entry().dispatchEvent(new Event('error'));
    await settle();
    vi.setSystemTime(Date.now() + 5 * 60 * 1000 + 1);
    reloadPage();
    entry().dispatchEvent(new Event('error'));
    await settle();
    expect(reloads).toHaveBeenCalledTimes(1);
  });

  it('never reloads automatically without session storage', async () => {
    const refused = vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new DOMException('The operation is insecure.', 'SecurityError');
    });
    entry().dispatchEvent(new Event('error'));
    await settle();
    refused.mockRestore();
    expect(reloads).not.toHaveBeenCalled();
    expect(bootState()).toBe('failed');
  });

  it('fails when a module of the start throws while it is evaluated', async () => {
    sessionStorage.setItem('deeppull:boot-retry', String(Date.now()));
    const script = entry();
    window.dispatchEvent(
      new ErrorEvent('error', {
        message: 'SyntaxError: The requested module does not provide an export named x',
        filename: `${location.origin}/src/state/settings-store.ts`,
        lineno: 12,
      }),
    );
    // The error alone does not stop the start: only the entry script ending without a start.
    expect(bootState()).toBeNull();
    script.dispatchEvent(new Event('load'));
    await settle();
    expect(bootState()).toBe('failed');
    expect(detail()).toBe(
      'SyntaxError: The requested module does not provide an export named x (/src/state/settings-store.ts:12)',
    );
  });

  it('ignores a stray error of a file of the site when the client still starts', async () => {
    const script = entry();
    window.dispatchEvent(
      new ErrorEvent('error', { message: 'x', filename: `${location.origin}/src/x.ts` }),
    );
    markClientStarted(window);
    script.dispatchEvent(new Event('load'));
    await settle();
    expect(bootState()).toBeNull();
    expect(reloads).not.toHaveBeenCalled();
  });

  it('ignores errors of browser extensions and of no file at all', async () => {
    window.dispatchEvent(
      new ErrorEvent('error', { message: 'x', filename: 'chrome-extension://abc/inpage.js' }),
    );
    window.dispatchEvent(
      new ErrorEvent('error', { message: 'Cannot redefine property: ethereum', filename: '' }),
    );
    scriptOf('chrome-extension://abc/inpage.js').dispatchEvent(new Event('error'));
    entry().dispatchEvent(new Event('load'));
    await settle();
    expect(bootState()).toBeNull();
    expect(reloads).not.toHaveBeenCalled();
    expect(warnings).toHaveBeenCalledWith(expect.stringContaining('ignored before the start'));
  });

  it('ignores failed images, sounds, style sheets, and Vite scripts', async () => {
    const image = document.createElement('img');
    const audio = document.createElement('audio');
    const sheet = document.createElement('link');
    sheet.rel = 'stylesheet';
    document.body.append(image, audio, sheet);
    for (const element of [image, audio, sheet, scriptOf(`${location.origin}/@vite/client`)]) {
      element.dispatchEvent(new Event('error'));
    }
    await settle();
    expect(bootState()).toBeNull();
    expect(reloads).not.toHaveBeenCalled();
  });

  it('ignores stray rejections before the start, with or without a stack', async () => {
    const plain = new Error('Could not establish connection. Receiving end does not exist.');
    const extension = new Error('User rejected');
    extension.stack = 'Error: User rejected\n    at chrome-extension://abc/inpage.js:1:2';
    for (const reason of [plain, extension, { message: 'no stack' }, undefined, 'text']) {
      window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason }));
    }
    await settle();
    expect(bootState()).toBeNull();
    expect(reloads).not.toHaveBeenCalled();
  });

  it('reloads once for a module of the start that did not load in a rejected import', async () => {
    const reason = new TypeError(
      `Failed to fetch dynamically imported module: ${location.origin}/src/scenes/WorldCanvas.tsx`,
    );
    window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason }));
    await settle();
    expect(reloads).toHaveBeenCalledTimes(1);
    expect(bootState()).toBeNull();
  });

  it('makes the browser forget outdated dev server files before its reload', async () => {
    const fetches = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 204 })));
    vi.stubGlobal('fetch', fetches);
    const used = [
      `${location.origin}/node_modules/.vite/deps/react.js?v=1c2e35be`,
      `${location.origin}/node_modules/.vite/deps/react.js?v=1c2e35be`,
      `${location.origin}/src/main.tsx`,
      'chrome-extension://abc/inpage.js?v=1',
    ];
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue(
      used.map((name) => ({ name }) as PerformanceEntry),
    );
    scriptOf(`${location.origin}/@vite/client`);
    entry().dispatchEvent(new Event('error'));
    await settle();
    expect(fetches).toHaveBeenCalledWith('/__deeppull/clear-http-cache', { cache: 'no-store' });
    // The versioned files of the page are loaded again past every cache, once each.
    expect(fetches).toHaveBeenCalledWith(used[0], { cache: 'reload' });
    expect(fetches).toHaveBeenCalledTimes(2);
    expect(reloads).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it('never shows nor logs the page address, its fragment, or a key', async () => {
    sessionStorage.setItem('deeppull:boot-retry', String(Date.now()));
    const key = `0x${'ab12'.repeat(16)}`;
    const script = entry();
    window.dispatchEvent(
      new ErrorEvent('error', {
        message: `bad judge link ${location.origin}/?season=live#judge=${key} with ${key}`,
        filename: `${location.origin}/src/app/judge.ts?t=1#frag`,
      }),
    );
    script.dispatchEvent(new Event('load'));
    await settle();
    expect(bootState()).toBe('failed');
    const said = [
      detail(),
      ...errors.mock.calls.flat().map(String),
      ...warnings.mock.calls.flat().map(String),
    ].join(' ');
    expect(said).not.toContain(key.slice(2, 20));
    expect(said).not.toContain('#');
    expect(said).not.toContain('season=live');
    expect(said).not.toContain(location.origin);
    expect(said).toContain('/src/app/judge.ts');
  });

  it('takes the failed screen back when the client starts after all', async () => {
    sessionStorage.setItem('deeppull:boot-retry', String(Date.now()));
    entry().dispatchEvent(new Event('error'));
    await settle();
    expect(bootState()).toBe('failed');
    markClientStarted(window);
    expect(bootState()).toBeNull();
    expect(guard().failed).toBe(false);
  });

  it('leaves every error to React once the client started', async () => {
    markClientStarted(window);
    window.dispatchEvent(new Event('unhandledrejection'));
    window.dispatchEvent(
      new ErrorEvent('error', { message: 'x', filename: `${location.origin}/src/x.ts` }),
    );
    entry().dispatchEvent(new Event('error'));
    await settle();
    expect(bootState()).toBeNull();
    expect(reloads).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
  });

  it('reloads once when a crash unmounted the game', async () => {
    markClientStarted(window);
    reportClientFailure(window, new Error('Invalid hook call.'), true);
    await settle();
    expect(reloads).toHaveBeenCalledTimes(1);
  });

  it('shows the failed screen again when a crash unmounted the game after the reload', async () => {
    sessionStorage.setItem('deeppull:boot-retry', String(Date.now()));
    markClientStarted(window);
    const root = document.getElementById('root');
    if (root === null) throw new Error('no root');
    root.innerHTML = '';
    reportClientFailure(window, new Error('Invalid hook call.'), true);
    await settle();
    expect(reloads).not.toHaveBeenCalled();
    expect(bootState()).toBe('failed');
    expect(root.textContent).toContain('The game could not start.');
    expect(detail()).toBe('Error: Invalid hook call.');
  });

  it('says only the kind of a crash in a production build', () => {
    expect(failureDetail(new TypeError('coins 1234'), false)).toBe('TypeError');
    expect(failureDetail(new TypeError('boom'), true)).toBe('TypeError: boom');
  });

  it('reloads once for a lazy part of the client that did not load after the start', async () => {
    markClientStarted(window);
    const error = new TypeError('Failed to fetch dynamically imported module: /src/x.tsx');
    expect(isModuleLoadFailure(error)).toBe(true);
    expect(isModuleLoadFailure(new Error('Invalid hook call.'))).toBe(false);
    expect(recoverModuleLoad(window, error, true)).toBe(true);
    await settle();
    expect(recoverModuleLoad(window, error, true)).toBe(true);
    expect(reloads).toHaveBeenCalledTimes(1);
  });

  it('counts a module served without an export another imports as one that did not load', () => {
    // Bug 149: the dev server served a file read in the middle of a save, empty.
    const chrome = new SyntaxError(
      "The requested module '/src/systems/input/space-key.ts?t=1' does not provide an export named 'spaceAction'",
    );
    expect(isModuleLoadFailure(chrome)).toBe(true);
    expect(isModuleLoadFailure(new SyntaxError('import not found: spaceAction'))).toBe(true);
    expect(
      isModuleLoadFailure(new SyntaxError("Importing binding name 'spaceAction' is not found.")),
    ).toBe(true);
    expect(isModuleLoadFailure(new SyntaxError('Unexpected token'))).toBe(false);
  });

  it('shows the reload note after 15 s when the game has not rendered', () => {
    vi.advanceTimersByTime(14_999);
    expect(bootState()).toBeNull();
    vi.advanceTimersByTime(1);
    expect(bootState()).toBe('slow');
  });

  it('keeps the failed screen when the 15 s pass after a failure', async () => {
    sessionStorage.setItem('deeppull:boot-retry', String(Date.now()));
    entry().dispatchEvent(new Event('error'));
    await vi.advanceTimersByTimeAsync(15_000);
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

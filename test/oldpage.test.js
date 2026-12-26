import { test } from 'node:test';
import assert from 'node:assert/strict';
import Ajv from 'ajv';
import { join } from 'node:path';
import { init } from '../src/client.js';
import { createErrorReporter } from '../src/errors.js';
import { oldPageOf } from '../src/oldpage.js';
import { clientTokenFixture, readJson, schemaDir } from './fixtures.js';

const { token, public_key: key } = clientTokenFixture();
const schema = new Ajv({ allErrors: true, strict: false }).compile(readJson(join(schemaDir, 'browser-error.schema.json')));
const PAGE = 'https://app.example.com/properties/77?q=Virtanen';

/** A tab's sessionStorage: kept across the page loads of one test, as a tab keeps it across reloads. */
function tabStorage({ refuses = false } = {}) {
    const items = new Map();
    return {
        items,
        getItem: (name) => {
            if (refuses) throw new Error('SecurityError');
            return items.has(name) ? items.get(name) : null;
        },
        setItem: (name, value) => {
            if (refuses) throw new Error('SecurityError');
            items.set(name, String(value));
        },
    };
}

/** One page load: a window whose listeners are kept and fired by hand, and whose reloads are counted. */
function page({ storage = tabStorage(), online = true } = {}) {
    const listeners = {};
    const docListeners = {};
    const win = {
        reloads: 0,
        location: { pathname: '/properties/77', href: PAGE, reload: () => (win.reloads += 1) },
        navigator: { onLine: online },
        sessionStorage: storage,
        addEventListener: (type, fn) => (listeners[type] = fn),
        removeEventListener: (type) => delete listeners[type],
        fire: (type, event) => listeners[type]?.(event),
        has: (type) => type in listeners,
        document: {
            addEventListener: (type, fn) => (docListeners[type] = fn),
            removeEventListener: (type) => delete docListeners[type],
            type: (target) => docListeners.input?.({ isTrusted: true, target }),
            script: (target) => docListeners.input?.({ isTrusted: false, target }),
        },
    };

    return win;
}

function load({ release = 'a1', win = page(), ...options } = {}) {
    const sent = [];
    const told = [];
    const client = init({ url: 'https://rec.example.com', key, env: 'production', release, token });
    const reporter = createErrorReporter(client, {
        window: win,
        fetch: async (url, init) => sent.push(JSON.parse(init.body)),
        onOldPage: (info) => told.push(info),
        ...options,
    });
    reporter.install();

    return { sent, told, win, reporter };
}

const chrome = (file = 'https://app.example.com/assets/About-3f2a91.js') => new TypeError(`Failed to fetch dynamically imported module: ${file}`);

function preloadEvent(payload) {
    const event = { payload, defaultPrevented: false };
    event.preventDefault = () => (event.defaultPrevented = true);

    return event;
}

test('a failed load of the page\'s own code reads the same in every bundler and browser', () => {
    const chunk = Object.assign(new Error('Loading chunk 12 failed.\n(missing: https://app.example.com/_next/static/chunks/12.js?v=3)'), {
        name: 'ChunkLoadError',
        request: 'https://app.example.com/_next/static/chunks/12.js?v=3',
    });
    const turbopack = Object.assign(new Error('Failed to load chunk /_next/static/chunks/0a1b2c.js from module 7'), { name: 'ChunkLoadError' });
    const css = Object.assign(new Error('Loading CSS chunk 4 failed.\n(error: https://cdn.example.net/static/css/4.css)'), {
        code: 'CSS_CHUNK_LOAD_FAILED',
        request: 'https://cdn.example.net/static/css/4.css',
    });

    assert.deepEqual(oldPageOf(chrome(), PAGE), { by: 'import', file: '/assets/About-3f2a91.js' });
    assert.deepEqual(oldPageOf(new TypeError('error loading dynamically imported module: https://app.example.com/assets/x-1.js'), PAGE), {
        by: 'import',
        file: '/assets/x-1.js',
    });
    assert.deepEqual(oldPageOf(new TypeError('Importing a module script failed.'), PAGE), { by: 'import', file: null });
    assert.deepEqual(oldPageOf(new Error('Unable to preload CSS for /assets/About-3f2a91.css'), PAGE), { by: 'css', file: '/assets/About-3f2a91.css' });
    assert.deepEqual(oldPageOf(chunk, PAGE), { by: 'webpack', file: '/_next/static/chunks/12.js' });
    assert.deepEqual(oldPageOf(turbopack, PAGE), { by: 'turbopack', file: '/_next/static/chunks/0a1b2c.js' });
    // A file on another origin keeps its origin; a query never leaves.
    assert.deepEqual(oldPageOf(css, PAGE), { by: 'css', file: 'https://cdn.example.net/static/css/4.css' });
    // A router's own error around it is looked through.
    assert.deepEqual(oldPageOf(new Error('Route failed', { cause: chrome() }), PAGE), { by: 'import', file: '/assets/About-3f2a91.js' });

    assert.equal(oldPageOf(new TypeError('x is undefined'), PAGE), null);
    assert.equal(oldPageOf(new TypeError('Failed to fetch'), PAGE), null); // the app's own call, not its code
    assert.equal(oldPageOf('Failed to fetch dynamically imported module', PAGE), null);
    assert.equal(oldPageOf(null, PAGE), null);
});

test('an old page is told once a page load, with its release and the file, and fits the contract', () => {
    const { sent, told, win } = load();

    win.fire('unhandledrejection', { reason: chrome() });
    win.fire('unhandledrejection', { reason: chrome('https://app.example.com/assets/Settings-77aa.js') }); // the same fact

    assert.equal(sent.length, 1);
    assert.equal(sent[0].kind, 'unhandledrejection');
    assert.equal(sent[0].release, 'a1');
    assert.deepEqual(sent[0].old_page, { by: 'import', file: '/assets/About-3f2a91.js', reloaded: false });
    assert.ok(schema(sent[0]), JSON.stringify(schema.errors));
    // Off by default: the host hears of it once, for its own banner, and the page stays.
    assert.deepEqual(told, [{ release: 'a1', file: '/assets/About-3f2a91.js', by: 'import', reloading: false, why: 'off' }]);
    assert.equal(win.reloads, 0);

    // Any other error is no old page and goes as ever.
    win.fire('error', { error: new TypeError('x is undefined') });
    assert.equal(sent.length, 2);
    assert.equal(sent[1].old_page, undefined);
});

test('Vite\'s own event names it; the import\'s rejection after it is the same failure, not sent again', () => {
    const { sent, win } = load();
    const error = chrome();
    const event = preloadEvent(error);

    win.fire('vite:preloadError', event);
    win.fire('unhandledrejection', { reason: error });

    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].old_page, { by: 'vite', file: '/assets/About-3f2a91.js', reloaded: false });
    assert.equal(event.defaultPrevented, false); // the reload is off: the app handles it as it always did

    // An error a lazy part's own code threw is no old page: Vite's event leaves it to the import's rejection.
    const thrown = new ReferenceError('chart is not defined');
    win.fire('vite:preloadError', preloadEvent(thrown));
    assert.equal(sent.length, 1);
    win.fire('unhandledrejection', { reason: thrown });
    assert.equal(sent.length, 2);
    assert.equal(sent[1].old_page, undefined);
});

test('with reloadOldPages the page reloads once, and never twice for the same release', () => {
    const storage = tabStorage();
    let clock = 1_000_000;
    const first = load({ win: page({ storage }), reloadOldPages: true, now: () => clock });
    const event = preloadEvent(chrome());

    first.win.fire('vite:preloadError', event);

    assert.equal(first.win.reloads, 1);
    assert.equal(event.defaultPrevented, true); // Vite needn't throw it at the app: the page is going
    assert.deepEqual(first.sent[0].old_page, { by: 'vite', file: '/assets/About-3f2a91.js', reloaded: true });
    assert.deepEqual(first.told, [{ release: 'a1', file: '/assets/About-3f2a91.js', by: 'vite', reloading: true, why: null }]);
    assert.deepEqual(JSON.parse(storage.items.get('mybeast.errors.reload')), { release: 'a1', at: 1_000_000 });

    // What the page says on its way out is no news.
    first.win.fire('unhandledrejection', { reason: new TypeError("Cannot read properties of undefined (reading 'default')") });
    first.reporter.captureMessage('leaving');
    assert.equal(first.sent.length, 1);

    // The reload came back with the same old page (a cached HTML): told, never reloaded again - even hours later.
    clock += 3 * 60 * 60 * 1000;
    const second = load({ win: page({ storage }), reloadOldPages: true, now: () => clock });
    second.win.fire('unhandledrejection', { reason: chrome() });

    assert.equal(second.win.reloads, 0);
    assert.deepEqual(second.sent[0].old_page, { by: 'import', file: '/assets/About-3f2a91.js', reloaded: false });
    assert.equal(second.told[0].why, 'again');
});

test('an onReported that fails holds back no reload', () => {
    const { sent, told, win } = load({ reloadOldPages: true, onReported: () => { throw new TypeError('banner is undefined'); } });

    win.fire('unhandledrejection', { reason: chrome() });

    assert.equal(sent.length, 1);
    assert.deepEqual(told.map((info) => info.reloading), [true]);
    assert.equal(win.reloads, 1);
});

test('a later release reloads once again, but never within a minute of the last reload', () => {
    const storage = tabStorage();
    let clock = 5_000_000;
    load({ win: page({ storage }), reloadOldPages: true, now: () => clock }).win.fire('unhandledrejection', { reason: chrome() });

    // B's own files are missing too (a broken deploy): a moment after the reload, B's page doesn't reload again.
    clock += 2000;
    const broken = load({ release: 'b2', win: page({ storage }), reloadOldPages: true, now: () => clock });
    broken.win.fire('unhandledrejection', { reason: chrome() });
    assert.equal(broken.win.reloads, 0);
    assert.equal(broken.told[0].why, 'again');

    // A day later the same tab, now on b2, meets the next deploy: once more.
    clock += 24 * 60 * 60 * 1000;
    const later = load({ release: 'b2', win: page({ storage }), reloadOldPages: true, now: () => clock });
    later.win.fire('unhandledrejection', { reason: chrome() });
    assert.equal(later.win.reloads, 1);
});

test('a page someone typed into is never reloaded: the host hears why, for its own banner', () => {
    const { win, sent, told } = load({ reloadOldPages: true });

    win.document.script({ tagName: 'INPUT' }); // a script filling a field is no person typing
    win.document.type({ tagName: 'DIV' }); // nor is typing outside a field
    win.document.type({ tagName: 'TEXTAREA' });
    win.fire('unhandledrejection', { reason: chrome() });

    assert.equal(win.reloads, 0);
    assert.equal(sent[0].old_page.reloaded, false);
    assert.deepEqual(told, [{ release: 'a1', file: '/assets/About-3f2a91.js', by: 'import', reloading: false, why: 'typed' }]);

    const editor = load({ reloadOldPages: true });
    editor.win.document.type({ tagName: 'DIV', isContentEditable: true });
    editor.win.fire('unhandledrejection', { reason: chrome() });
    assert.equal(editor.told[0].why, 'typed');
});

test('without sessionStorage nothing reloads: the guard is what keeps it from looping', () => {
    const refused = load({ win: page({ storage: tabStorage({ refuses: true }) }), reloadOldPages: true });
    refused.win.fire('unhandledrejection', { reason: chrome() });
    assert.equal(refused.win.reloads, 0);
    assert.equal(refused.told[0].why, 'storage');

    const none = page();
    delete none.sessionStorage;
    const missing = load({ win: none, reloadOldPages: true });
    missing.win.fire('unhandledrejection', { reason: chrome() });
    assert.equal(missing.win.reloads, 0);
    assert.equal(missing.told[0].why, 'storage');
});

test('offline is no old page: sent as the error it is, and never reloaded', () => {
    const { win, sent, told } = load({ win: page({ online: false }), reloadOldPages: true });

    win.fire('unhandledrejection', { reason: chrome() });

    assert.equal(sent.length, 1);
    assert.equal(sent[0].old_page, undefined);
    assert.equal(win.reloads, 0);
    assert.deepEqual(told, []);
});

test('a host that catches it itself and reports it by hand gets the same', () => {
    const { reporter, sent, win } = load({ reloadOldPages: true });
    const chunk = Object.assign(new Error('Loading chunk 7 failed.\n(error: https://app.example.com/static/js/7.js)'), { name: 'ChunkLoadError' });

    assert.ok(reporter.captureException(chunk));

    assert.deepEqual(sent[0].old_page, { by: 'webpack', file: '/static/js/7.js', reloaded: true });
    assert.equal(win.reloads, 1);
});

test('uninstall takes Vite\'s and the typing listeners back; with no client nothing happens', () => {
    const { win, reporter } = load();
    assert.ok(win.has('vite:preloadError'));
    reporter.uninstall();
    assert.equal(win.has('vite:preloadError'), false);

    const off = page();
    const reporterOff = createErrorReporter(null, { window: off, reloadOldPages: true });
    reporterOff.install();
    assert.equal(reporterOff.captureException(chrome()), null);
    assert.equal(off.reloads, 0);
});

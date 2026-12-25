import { test } from 'node:test';
import assert from 'node:assert/strict';
import Ajv from 'ajv';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { init } from '../src/client.js';
import { causesOf, createErrorReporter } from '../src/errors.js';
import { callHost, ownFramesOut } from '../src/instrument.js';
import { clientTokenFixture, readJson, root, schemaDir } from './fixtures.js';

const { token, public_key: key } = clientTokenFixture();
const schema = new Ajv({ allErrors: true, strict: false }).compile(readJson(join(schemaDir, 'browser-error.schema.json')));

/** A window with what the instruments touch: fetch, XMLHttpRequest, console, a document. */
function fakeWindow({ fetch } = {}) {
    const listeners = {};
    class XMLHttpRequest {
        static opened = [];
        open(method, url) {
            XMLHttpRequest.opened.push([method, url]);
            this.responseStatus = XMLHttpRequest.nextStatus ?? 200;
            this.listeners = {};
        }
        addEventListener(type, fn) {
            this.listeners[type] = fn;
        }
        send() {
            this.status = this.responseStatus;
            queueMicrotask(() => this.listeners.loadend?.());
            return 'sent';
        }
    }
    const logged = [];
    return {
        location: { pathname: '/orders', href: 'https://app.example.com/orders?q=Virtanen' },
        fetch: fetch ?? (async () => ({ status: 200 })),
        XMLHttpRequest,
        console: { error: (...args) => logged.push(['error', args]), warn: (...args) => logged.push(['warn', args]), log: () => {} },
        logged,
        addEventListener: (type, fn) => (listeners[type] = fn),
        fire: (type, event) => listeners[type](event),
        document: { addEventListener() {} },
    };
}

function setup({ win = fakeWindow(), clock = { t: Date.parse('2026-12-01T10:00:00Z') }, ...options } = {}) {
    const sent = [];
    const client = init({ url: 'https://rec.example.com/errors', key, env: 'production', release: 'r-9', token, token_url: '/mybeast/errors/token' });
    client.stop(); // its renewal timer would keep the test process alive
    const reporter = createErrorReporter(client, {
        window: win,
        now: () => clock.t,
        fetch: async (url, init) => sent.push({ url, init, body: JSON.parse(init.body) }),
        ...options,
    });
    reporter.install();
    return { sent, win, reporter, clock };
}

const crumbs = (sent) => sent[0].body.breadcrumbs;
const fits = (body) => assert.ok(schema(body), JSON.stringify(schema.errors));

test('a fetch is recorded when it ends: method, path with no query, status, time', async () => {
    const clock = { t: 1000 };
    const win = fakeWindow({ fetch: async () => ((clock.t += 40), { status: 404 }) });
    const { sent, reporter } = setup({ win, clock });

    await win.fetch('/api/orders?q=Aino%20Virtanen', { method: 'post', body: 'secret', headers: { Authorization: 'x' } });
    await win.fetch('https://cdn.example.org/a/b.json?token=abc');
    reporter.captureException(new Error('after calls'));

    assert.deepEqual(crumbs(sent).map((c) => [c.category, c.message, c.data]), [
        ['http', '/api/orders', { method: 'POST', status: 404, ms: 40 }],
        ['http', 'cdn.example.org/a/b.json', { method: 'GET', status: 404, ms: 40, host: 'cdn.example.org' }],
    ]);
    assert.ok(!JSON.stringify(sent[0].body.breadcrumbs).includes('secret'));
    fits(sent[0].body);
});

test('a fetch that never answered is status 0, and still rejects for the caller', async () => {
    const failure = new TypeError('Failed to fetch');
    const win = fakeWindow({ fetch: () => Promise.reject(failure) });
    const { sent, reporter } = setup({ win });

    await assert.rejects(win.fetch('/api/x'), (e) => e === failure);
    reporter.captureException(new Error('x'));

    assert.deepEqual(crumbs(sent)[0].data, { method: 'GET', status: 0, ms: 0 });
});

test('a failed fetch nobody awaited is still an unhandled rejection: looking at it does not handle it', () => {
    // In a process of its own: an unhandled rejection in this one is the test runner's to fail on.
    const script = `
        import { instrumentHttp } from ${JSON.stringify(pathToFileURL(join(root, 'src', 'instrument.js')).href)};
        const failure = new TypeError('Failed to fetch');
        const win = { fetch: () => Promise.reject(failure) };
        const steps = [];
        instrumentHttp(win, { record: (message, data) => steps.push([message, data.status]), own: () => false, base: () => 'https://app.example.com/', now: () => 0 });
        process.on('unhandledRejection', (reason) => { console.log(JSON.stringify({ unhandled: reason === failure, steps })); process.exit(0); });
        win.fetch('/api/track'); // fire and forget, as a page's beacon is
        setTimeout(() => { console.log(JSON.stringify({ unhandled: false, steps })); }, 200);
    `;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 15_000 });

    assert.deepEqual(JSON.parse(result.stdout.trim().split('\n')[0]), { unhandled: true, steps: [['/api/track', 0]] });
});

test("the SDK's own wrappers are named, and their frames stay out of what is sent: a failed fetch is the page's line", async () => {
    // As Chrome writes it, with the wrapper between the page and fetch; as Safari and Firefox write a frame.
    const chrome = 'TypeError: Failed to fetch\n    at mybeastFetch (https://app.example.com/assets/app.js:1:5120)\n    at async save (https://app.example.com/assets/app.js:1:880)\n    at HTMLButtonElement.<anonymous> (https://app.example.com/assets/app.js:1:990)';
    assert.equal(ownFramesOut(chrome), 'TypeError: Failed to fetch\n    at async save (https://app.example.com/assets/app.js:1:880)\n    at HTMLButtonElement.<anonymous> (https://app.example.com/assets/app.js:1:990)');
    assert.equal(ownFramesOut('mybeastFetch@https://app.example.com/a.js:1:5\nsave@https://app.example.com/a.js:1:9'), 'save@https://app.example.com/a.js:1:9');
    assert.equal(ownFramesOut('    at async mybeastFetch (a.js:1:5)\n    at mybeastXhrSend (a.js:2:1)\n    at mybeastConsole (a.js:3:1)\n    at mybeastXhrOpen (a.js:4:1)\n    at page (a.js:5:1)'), '    at page (a.js:5:1)');
    // A function of the page's own that only starts the same way is the page's.
    assert.equal(ownFramesOut('    at mybeastFetcher (a.js:1:1)\n    at fetch (a.js:2:1)'), '    at mybeastFetcher (a.js:1:1)\n    at fetch (a.js:2:1)');
    assert.equal(ownFramesOut(null), null);

    // The names are on the functions the page now calls, set as they run - a minifier does not reach them.
    const failure = new TypeError('Failed to fetch');
    failure.stack = chrome;
    const win = fakeWindow({ fetch: () => Promise.reject(failure) });
    const { sent, reporter } = setup({ win });
    assert.deepEqual([win.fetch.name, win.fetch.displayName, win.XMLHttpRequest.prototype.send.name, win.console.error.name], ['mybeastFetch', 'mybeastFetch', 'mybeastXhrSend', 'mybeastConsole']);

    await assert.rejects(win.fetch('/api/save'));
    reporter.captureException(new Error('Could not save', { cause: failure }));
    reporter.captureException(failure);

    assert.ok(!JSON.stringify(sent.map((report) => [report.body.stack, report.body.causes])).includes('mybeast'));
    assert.match(sent[0].body.causes[0].stack, /^TypeError: Failed to fetch\n    at async save /);
    assert.match(sent[1].body.stack, /^TypeError: Failed to fetch\n    at async save /);
});

test('wrapping fetch changes nothing for the page: same response, same throw, Request objects, this', async () => {
    const response = { status: 200 };
    const promise = Promise.resolve(response);
    const seen = [];
    const win = fakeWindow({
        fetch(...args) {
            seen.push([this, args]);
            if (args[0] === 'boom') throw new TypeError('bad url');
            return promise;
        },
    });
    const { sent, reporter } = setup({ win });
    const request = { url: 'https://app.example.com/api/save?x=1', method: 'PUT' };

    assert.equal(await win.fetch(request, { cache: 'no-store' }), response);
    assert.deepEqual(seen[0][1], [request, { cache: 'no-store' }]);
    assert.equal(seen[0][0], win);
    assert.throws(() => win.fetch('boom'), TypeError);
    reporter.captureException(new Error('x'));

    assert.deepEqual(crumbs(sent).map((c) => [c.message, c.data.method, c.data.status]), [['/api/save', 'PUT', 200], ['/boom', 'GET', 0]]);
});

test('install() twice wraps once; uninstall() puts the originals back', async () => {
    const win = fakeWindow();
    const originals = { fetch: win.fetch, open: win.XMLHttpRequest.prototype.open, send: win.XMLHttpRequest.prototype.send, error: win.console.error };
    const { sent, reporter } = setup({ win });
    const wrapped = win.fetch;

    reporter.install();
    assert.equal(win.fetch, wrapped);
    await win.fetch('/once');
    reporter.captureException(new Error('x'));
    assert.equal(crumbs(sent).length, 1);

    reporter.uninstall();
    assert.equal(win.fetch, originals.fetch);
    assert.equal(win.XMLHttpRequest.prototype.open, originals.open);
    assert.equal(win.XMLHttpRequest.prototype.send, originals.send);
    assert.equal(win.console.error, originals.error);
});

test("the SDK's own calls and the token address are not steps", async () => {
    const { sent, reporter, win } = setup();

    await win.fetch('https://rec.example.com/errors/v1/browser-errors?key=pk&t=jwt');
    await win.fetch('/mybeast/errors/token');
    await win.fetch('/mybeast/errors/tokens-list');
    reporter.captureException(new Error('x'));

    assert.deepEqual(crumbs(sent).map((c) => c.message), ['/mybeast/errors/tokens-list']);
});

// The list another My Beast SDK on the page writes its own addresses to (src/own.js). Its key and its shape are a
// contract between SDKs that do not import each other: written out here, never taken from src/.
const OWN_ADDRESSES = Symbol.for('mybeast.ownAddresses');
const UPLOADS = 'https://services.example.com/sessions/v1/parts'; // where @mybeast/sessions' recorder uploads to
const RECORDING = '0193a8f2-6c1e-7d3a-9b40-5e2f8c7d1a66';
const upload = (seq) => `${UPLOADS}/${RECORDING}?key=pk&t=jwt&doc=1&seq=${seq}&sent=1765180800000`;

test("a page that is also recorded keeps its own steps: the recorder's uploads are not steps", async () => {
    const lost = upload(49);
    const win = fakeWindow({ fetch: (url) => (url === lost ? Promise.reject(new TypeError('Failed to fetch')) : Promise.resolve({ status: 204 })) });
    const { sent, reporter } = setup({ win });
    win[OWN_ADDRESSES] = [UPLOADS]; // the recorder came after this SDK was installed: the list is read as each call ends

    await win.fetch('/api/orders', { method: 'POST' });
    reporter.addBreadcrumb('Opened the import wizard');
    // Four minutes of recording, a chunk every 5 seconds: more calls than the 30 steps hold.
    for (let seq = 0; seq < 48; seq++) await win.fetch(upload(seq), { method: 'POST', keepalive: true });
    const request = new win.XMLHttpRequest();
    request.open('POST', upload(48));
    request.send();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await assert.rejects(win.fetch(lost, { method: 'POST' })); // one that never answered is no step either
    reporter.captureException(new Error('x'));

    assert.deepEqual(crumbs(sent).map((c) => [c.category, c.message]), [['http', '/api/orders'], ['note', 'Opened the import wizard']]);
    assert.deepEqual(crumbs(sent)[0].data, { method: 'POST', status: 204, ms: 0 });
    fits(sent[0].body);
});

test("only the address and what is under it: the same origin's other paths, and the same path elsewhere, are the page's", async () => {
    const win = fakeWindow();
    win[OWN_ADDRESSES] = [UPLOADS]; // this time the recorder was there first
    const { sent, reporter } = setup({ win });

    await win.fetch(upload(0));
    await win.fetch(UPLOADS); // the address itself
    await win.fetch(`${UPLOADS}/?seq=1`);
    await win.fetch('https://services.example.com/sessions/v1/parts-list'); // only starts the same way
    await win.fetch('https://services.example.com/sessions/v1/other'); // the same service, another path
    await win.fetch('https://services.example.com/sessions/v1'); // above it
    await win.fetch(`https://services.example.com/sessions/v1/parts/../other/${RECORDING}`); // read as the browser resolves it
    await win.fetch(`https://services.example.com/status?from=${encodeURIComponent(UPLOADS)}`); // the address in a query is no address
    await win.fetch(`https://other.example.com/sessions/v1/parts/${RECORDING}`); // the same path, another origin
    await win.fetch(`https://services.example.com:8443/sessions/v1/parts/${RECORDING}`); // another port is another origin
    await win.fetch(`/sessions/v1/parts/${RECORDING}`); // and so is the page's own
    reporter.captureException(new Error('x'));

    assert.deepEqual(crumbs(sent).map((c) => c.message), [
        'services.example.com/sessions/v1/parts-list',
        'services.example.com/sessions/v1/other',
        'services.example.com/sessions/v1',
        `services.example.com/sessions/v1/other/${RECORDING}`,
        'services.example.com/status',
        `other.example.com/sessions/v1/parts/${RECORDING}`,
        `services.example.com:8443/sessions/v1/parts/${RECORDING}`,
        `/sessions/v1/parts/${RECORDING}`,
    ]);
});

test("a recorder that uploads to the page's own origin: its route is no step, the app's other calls are", async () => {
    const win = fakeWindow();
    const { sent, reporter } = setup({ win });
    win[OWN_ADDRESSES] = ['https://app.example.com/mybeast/sessions/v1/parts']; // the app receives its pages' recordings

    await win.fetch(`/mybeast/sessions/v1/parts/${RECORDING}?doc=1&seq=0`, { method: 'POST' });
    await win.fetch('/mybeast/sessions/v1/other');
    await win.fetch('/api/orders');
    reporter.captureException(new Error('x'));

    assert.deepEqual(crumbs(sent).map((c) => c.message), ['/mybeast/sessions/v1/other', '/api/orders']);
});

test('a list nobody can read takes no step away, and never throws into the page', async () => {
    const lists = [
        UPLOADS, // a string, not a list
        { 0: UPLOADS, length: 1 }, // nor is this
        [null, 42, {}, [UPLOADS], '', 'not an address', '/sessions/v1/parts', 'services.example.com/sessions/v1/parts', '//services.example.com/sessions/v1/parts', 'ftp://services.example.com/sessions/v1/parts', 'https://[bad'],
        [...Array.from({ length: 16 }, (_, i) => `https://sdk-${i}.example.com/own`), UPLOADS], // only the first 16 are read
        Object.defineProperty([], 'slice', { value: () => { throw new Error('not yours to read'); } }),
    ];
    const kept = [`services.example.com/sessions/v1/parts/${RECORDING}`, `/sessions/v1/parts/${RECORDING}`];

    for (const list of lists) {
        const win = fakeWindow();
        win[OWN_ADDRESSES] = list;
        const { sent, reporter } = setup({ win });

        await win.fetch(upload(0));
        await win.fetch(`/sessions/v1/parts/${RECORDING}`); // an address with no origin of its own is never the page's
        reporter.captureException(new Error('x'));

        assert.deepEqual(crumbs(sent).map((c) => c.message), kept, JSON.stringify(list));
    }

    const win = fakeWindow();
    Object.defineProperty(win, OWN_ADDRESSES, { get: () => { throw new Error('not yours to read'); } });
    const { sent, reporter } = setup({ win });
    assert.deepEqual(await win.fetch(upload(0)), { status: 200 });
    reporter.captureException(new Error('x'));
    assert.deepEqual(crumbs(sent).map((c) => c.message), kept.slice(0, 1));
});

test("ignoreCalls: addresses of the host's own are no steps - each one and what is under it, by origin and path", async () => {
    const { sent, reporter, win } = setup({
        ignoreCalls: ['/insights/token', 'https://stats.example.com/api/event/', '/poll?every=5', 'orders', '', '//cdn.example.com/lib', /api/, null, 42],
    });

    await win.fetch('/insights/token', { credentials: 'same-origin' }); // the recorder's token, from a route of the host's
    await win.fetch('https://app.example.com/insights/token?fresh=1'); // the same address, written in full
    await win.fetch('/insights/token/refresh'); // under it
    await win.fetch('https://stats.example.com/api/event', { method: 'POST' });
    await win.fetch('/poll/jobs/7?since=3');
    const request = new win.XMLHttpRequest();
    request.open('GET', '/poll');
    request.send();
    await new Promise((resolve) => setTimeout(resolve, 0));

    await win.fetch('/insights/tokens'); // only starts the same way
    await win.fetch('/insights'); // above it
    await win.fetch('https://other.example.com/insights/token'); // the same path, another origin
    await win.fetch('https://stats.example.com/api/events');
    await win.fetch('/orders/7'); // 'orders' and '' name no address - read against the page's, they would be this one
    await win.fetch('/api/orders'); // a pattern is no address either
    await win.fetch('https://cdn.example.com/lib');
    reporter.captureException(new Error('x'));

    assert.deepEqual(crumbs(sent).map((c) => c.message), [
        '/insights/tokens',
        '/insights',
        'other.example.com/insights/token',
        'stats.example.com/api/events',
        '/orders/7',
        '/api/orders',
        'cdn.example.com/lib',
    ]);
});

test("ignoreCalls beside the rest: the SDK's own calls and another SDK's stay out, an odd value changes nothing", async () => {
    const win = fakeWindow();
    win[OWN_ADDRESSES] = [UPLOADS];
    const { sent, reporter } = setup({ win, ignoreCalls: ['/insights/token'] });

    await win.fetch('/insights/token');
    await win.fetch(upload(0));
    await win.fetch('/mybeast/errors/token');
    await win.fetch('https://rec.example.com/errors/v1/browser-errors?key=pk');
    await win.fetch('/api/orders');
    reporter.captureException(new Error('x'));
    assert.deepEqual(crumbs(sent).map((c) => c.message), ['/api/orders']);

    for (const odd of [undefined, null, false, 7, {}, () => ['/api/orders'], /orders/]) {
        const other = setup({ ignoreCalls: odd });
        await other.win.fetch('/api/orders');
        other.reporter.captureException(new Error('x'));
        assert.deepEqual(crumbs(other.sent).map((c) => c.message), ['/api/orders'], String(odd));
    }
});

test('an XMLHttpRequest is recorded at its end; send() returns what it did', async () => {
    const win = fakeWindow();
    const { sent, reporter } = setup({ win });
    const request = new win.XMLHttpRequest();

    request.open('delete', '/api/items/4?force=1');
    assert.equal(request.send('body'), 'sent');
    await new Promise((resolve) => setTimeout(resolve, 0));
    win.XMLHttpRequest.nextStatus = 0; // never answered
    const lost = new win.XMLHttpRequest();
    lost.open('GET', 'https://other.example.net/x?y=1');
    lost.send();
    await new Promise((resolve) => setTimeout(resolve, 0));
    reporter.captureException(new Error('x'));

    assert.deepEqual(crumbs(sent).map((c) => [c.message, c.data.method, c.data.status]), [['/api/items/4', 'DELETE', 200], ['other.example.net/x', 'GET', 0]]);
});

test('console.error and console.warn become steps: strings joined, the rest by its type, cut to 300; the original still runs', () => {
    const win = fakeWindow();
    const { sent, reporter } = setup({ win });

    win.console.error('failed to save', 'order 12', { id: 1 }, new RangeError('too far'), null, 5);
    win.console.warn('x'.repeat(400));
    win.console.log('not recorded');
    reporter.captureException(new Error('x'));

    assert.deepEqual(win.logged[0], ['error', ['failed to save', 'order 12', { id: 1 }, new RangeError('too far'), null, 5]]);
    assert.equal(crumbs(sent)[0].message, 'failed to save order 12 [object] [RangeError: too far] [null] [number]');
    assert.deepEqual(crumbs(sent)[0].data, { level: 'error' });
    assert.equal(crumbs(sent)[1].message.length, 300);
    assert.equal(crumbs(sent).length, 2);
    fits(sent[0].body);
});

test('http: false and console: false leave the page alone', () => {
    const win = fakeWindow();
    const before = { fetch: win.fetch, error: win.console.error, open: win.XMLHttpRequest.prototype.open };

    setup({ win, http: false, console: false });

    assert.equal(win.fetch, before.fetch);
    assert.equal(win.console.error, before.error);
    assert.equal(win.XMLHttpRequest.prototype.open, before.open);
});

test('without a client nothing is wrapped', () => {
    const win = fakeWindow();
    const before = win.fetch;

    createErrorReporter(null, { window: win }).install();

    assert.equal(win.fetch, before);
});

test("addBreadcrumb is the page's own note; at most 30, oldest dropped; the older (category, message) still works", () => {
    const { sent, reporter } = setup();

    for (let i = 0; i < 35; i++) reporter.addBreadcrumb(`step ${i}`, { n: i, nested: { no: true }, text: 'y'.repeat(300) });
    reporter.addBreadcrumb('ui.click', 'Save');
    reporter.captureException(new Error('x'));

    const list = crumbs(sent);
    assert.equal(list.length, 30);
    assert.equal(list[0].message, 'step 6');
    assert.deepEqual(list[0].category, 'note');
    assert.deepEqual(Object.keys(list[0].data), ['n', 'text']);
    assert.equal(list[0].data.text.length, 100);
    assert.deepEqual(list.at(-1), { at: list.at(-1).at, category: 'ui.click', message: 'Save' });
    fits(sent[0].body);
});

test('the cause chain: up to 4 deep, a cycle ends it, a string is a Cause', () => {
    const root = new Error('root');
    let chain = root;
    for (let i = 0; i < 6; i++) chain = new Error(`wrap ${i}`, { cause: chain });
    assert.deepEqual(causesOf(chain).map((c) => c.message), ['wrap 4', 'wrap 3', 'wrap 2', 'wrap 1']);

    const a = new Error('a');
    const b = new Error('b', { cause: a });
    a.cause = b;
    assert.deepEqual(causesOf(a).map((c) => c.message), ['b']);

    assert.deepEqual(causesOf(new Error('x', { cause: 'plain words' })), [{ name: 'Cause', message: 'plain words', stack: null }]);
    assert.deepEqual(causesOf(new Error('x')), []);

    const { sent, reporter } = setup();
    reporter.captureException(new Error('outer', { cause: new TypeError('inner') }));
    assert.equal(sent[0].body.causes[0].name, 'TypeError');
    assert.match(sent[0].body.causes[0].stack, /TypeError: inner/);
    fits(sent[0].body);
});

test('captureMessage sends a message-kind report with level, tags and fingerprint', () => {
    const { sent, reporter } = setup({ tags: { region: 'eu' } });

    const reference = reporter.captureMessage('Import finished with gaps', { level: 'warning', tags: { job: 'import' }, fingerprint: ['import', 'gaps'] });

    assert.match(reference, /^[0-9A-F]{8}$/);
    const { body } = sent[0];
    assert.equal(body.kind, 'message');
    assert.equal(body.name, 'Message');
    assert.equal(body.level, 'warning');
    assert.equal(body.stack, null);
    assert.deepEqual(body.tags, { region: 'eu', job: 'import' });
    assert.deepEqual(body.fingerprint, ['import', 'gaps']);
    fits(body);
});

test('captureException takes level, tags, fingerprint; an unknown level is left off', () => {
    const { sent, reporter } = setup();

    reporter.captureException(new Error('a'), { level: 'fatal', fingerprint: 'one' });
    reporter.captureException(new Error('b'), { level: 'loud' });

    assert.equal(sent[0].body.level, 'fatal');
    assert.deepEqual(sent[0].body.fingerprint, ['one']);
    assert.ok(!('level' in sent[1].body));
    sent.forEach(({ body }) => fits(body));
});

test('tags: bad names and values are dropped silently, at most 20, setTag/setTags kept for every report', () => {
    const { sent, reporter } = setup({ tags: { Region: 'no', ok: 'yes', '1x': 1, obj: { a: 1 }, nan: NaN, long: 'z'.repeat(300), flag: false } });

    reporter.setTag('plan', 'pro');
    reporter.setTag('Bad Name', 'x');
    reporter.setTags({ seats: 4, nothing: null, fn: () => 1 });
    reporter.setTag('ok', null); // no value: gone
    reporter.captureException(new Error('first'), { tags: { call: 'only here', UPPER: 1 } });
    reporter.captureException(new Error('second'));

    assert.deepEqual(Object.keys(sent[0].body.tags), ['long', 'flag', 'plan', 'seats', 'call']);
    assert.equal(sent[0].body.tags.long.length, 200);
    assert.ok(!('call' in sent[1].body.tags));
    assert.equal(sent[1].body.tags.plan, 'pro');

    const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`t${i}`, i]));
    const other = setup({ tags: many });
    other.reporter.captureException(new Error('many'));
    assert.equal(Object.keys(other.sent[0].body.tags).length, 20);
    sent.forEach(({ body }) => fits(body));
    fits(other.sent[0].body);
});

test('the same error once in 5 minutes, any 10 reports in 5 minutes - a page left open keeps reporting', () => {
    const { sent, reporter, clock } = setup();
    const boom = () => new Error('same thing');
    const MIN = 60_000;

    reporter.captureException(boom());
    clock.t += 4 * MIN;
    reporter.captureException(boom());
    assert.equal(sent.length, 1);

    clock.t += 1.1 * MIN; // 5 minutes after the first one
    reporter.captureException(boom());
    assert.equal(sent.length, 2);

    // The cap: the first report has left the window, so 9 more fit beside the second; the rest are dropped...
    for (let i = 0; i < 15; i++) reporter.captureException(new Error(`burst ${i}`));
    assert.equal(sent.length, 11);

    // ...and the window moves on: 5 minutes later it reports again.
    clock.t += 5 * MIN;
    reporter.captureException(new Error('later'));
    assert.equal(sent.length, 12);
});

test('the same error is the same name, message and first stack line: another line is another error', () => {
    const { sent, reporter } = setup();
    const at = (line) => Object.assign(new Error('x'), { stack: `Error: x\n    at one (a.js:${line}:1)` });

    reporter.captureException(at(1));
    reporter.captureException(at(1));
    reporter.captureException(at(2));

    assert.equal(sent.length, 2);
});

test('maxReports is still the option for the cap', () => {
    const { sent, reporter } = setup({ maxReports: 2 });

    for (let i = 0; i < 5; i++) reporter.captureException(new Error(`n${i}`));

    assert.equal(sent.length, 2);
});

test("a fetch to another origin that never answered says its host: what tells another service's failure from the page's own", async () => {
    const failure = new TypeError('Failed to fetch');
    const win = fakeWindow({ fetch: () => Promise.reject(failure) });
    const { sent, reporter } = setup({ win });

    await assert.rejects(win.fetch('https://api.stripe.com/v1/payment_intents/pi_123/confirm?client_secret=x'), (e) => e === failure);
    await assert.rejects(win.fetch('/api/cart'), (e) => e === failure);
    await assert.rejects(win.fetch('http://192.168.1.10/status'), (e) => e === failure);
    reporter.captureException(failure);

    assert.deepEqual(crumbs(sent).map((c) => c.data.host), ['api.stripe.com', undefined, undefined]);
    fits(sent[0].body);
});

test('callHost: another origin\'s host alone, lower case and with no port; none for the page\'s own or an IP address', () => {
    assert.equal(callHost('https://API.Stripe.com:443/v1/x?y=1', 'https://app.example.com/'), 'api.stripe.com');
    assert.equal(callHost('https://api.example.org:8443/a', 'https://app.example.com/'), 'api.example.org');
    assert.equal(callHost('/a', 'https://app.example.com/'), null);
    assert.equal(callHost('https://app.example.com/a', 'https://app.example.com/z'), null);
    assert.equal(callHost('http://10.1.2.3/a', 'https://app.example.com/'), null);
    assert.equal(callHost('http://[::1]:8080/a', 'https://app.example.com/'), null);
    assert.equal(callHost('http://[bad', 'https://app.example.com/'), null);
    assert.equal(callHost('http://040-1234567/a', 'https://app.example.com/'), null);
    assert.equal(callHost('tel://0401234567', 'https://app.example.com/'), null);
    assert.equal(callHost('skype://anna.virtanen', 'https://app.example.com/'), null);
});

test('a call that goes nowhere - a canvas or a file as data:, a blob: - is its kind alone, by fetch and by XMLHttpRequest', async () => {
    const { sent, win, reporter } = setup();

    await win.fetch('data:text/csv;charset=utf-8,Anna%20Virtanen;0401234567');
    await win.fetch(new Request('data:image/png;base64,iVBORw0KGgoAnna'));
    const xhr = new win.XMLHttpRequest();
    xhr.open('GET', 'blob:https://app.example.com/0b1c2d3e-0000-4000-8000-000000000000');
    xhr.send();
    await new Promise((resolve) => setTimeout(resolve));
    reporter.captureException(new Error('after the calls'));

    assert.deepEqual(crumbs(sent).map((c) => [c.message, c.data.method, c.data.host]), [['data', 'GET', undefined], ['data', 'GET', undefined], ['blob', 'GET', undefined]]);
    assert.doesNotMatch(JSON.stringify(sent[0].body), /anna|401234567|iVBOR|0b1c2d3e/i);
    fits(sent[0].body);
});

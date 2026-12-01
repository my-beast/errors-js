import { test } from 'node:test';
import assert from 'node:assert/strict';
import Ajv from 'ajv';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { init } from '../src/client.js';
import { causesOf, createErrorReporter } from '../src/errors.js';
import { callTarget, ownFramesOut } from '../src/instrument.js';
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
        ['http', 'cdn.example.org/a/b.json', { method: 'GET', status: 404, ms: 40 }],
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

test('callTarget: the path on the page\'s origin, host and path elsewhere, never a query', () => {
    assert.equal(callTarget('/a/b?x=1#f', 'https://app.example.com/z'), '/a/b');
    assert.equal(callTarget('https://app.example.com/a?x=1', 'https://app.example.com/z'), '/a');
    assert.equal(callTarget('https://api.example.org:8443/a?x=1', 'https://app.example.com/z'), 'api.example.org:8443/a');
    assert.equal(callTarget('http://[bad', 'https://app.example.com'), '');
});

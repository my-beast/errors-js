import { test, mock } from 'node:test';
import { gunzipSync } from 'node:zlib';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { init } from '../src/node/index.js';
import { createSpool, MAX_FILES } from '../src/node/spool.js';
import { assertCheckin, assertEvent, fakeService, SECRET, tempDir, URL_OK } from './support.js';
import { readJson, root } from './fixtures.js';

const version = readJson(join(root, 'package.json')).version;
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

/** Waits (in real time, however the timers are mocked) until the check holds. */
async function until(check, ms = 2000) {
    const end = Date.now() + ms;
    while (!check()) {
        if (Date.now() > end) throw new Error('timed out waiting');
        await new Promise((resolve) => setImmediate(resolve));
    }
}

/** Until no flush holds the spool's lock. */
const idle = async (spool) => {
    await settle();
    await until(() => !existsSync(join(spool, '.flush.lock')));
};

const files = (dir) => (existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.json')).sort() : []);
const events = (dir) => files(dir).map((name) => readJson(join(dir, name)));

function setup(t, { service, ...options } = {}) {
    const dir = tempDir();
    const spool = join(dir, 'spool');
    const fetch = fakeService(service);
    const errors = init({ url: URL_OK, secret: SECRET, environment: 'production', spoolPath: spool, appRoot: dir, quiet: true, fetch, ...options });
    t.after(() => errors.close());

    return { errors, fetch, spool, dir };
}

/** A source file with a personal line, and an error whose stack points into it. */
function sourceFixture(dir, { lines = 20, at = 10 } = {}) {
    mkdirSync(join(dir, 'src'), { recursive: true });
    const body = Array.from({ length: lines }, (_, i) => (i + 1 === at ? "notify('aino@example.com', 'x'.repeat(300)); // " + 'y'.repeat(300) : `line ${i + 1}`));
    writeFileSync(join(dir, 'src', 'relay.js'), body.join('\n'));

    return (frames = 1) => Object.assign(new Error('relay failed'), { stack: `Error: relay failed\n${Array.from({ length: frames }, (_, i) => `    at send${i} (${join(dir, 'src', 'relay.js')}:${at}:5)`).join('\n')}` });
}

test('off: a missing or malformed url or secret makes a reporter that does nothing, says why once, and never throws', (t) => {
    const warn = mock.method(console, 'warn', () => {});
    t.after(() => warn.mock.restore());
    const bad = [
        undefined,
        null,
        {},
        { url: URL_OK },
        { secret: SECRET },
        { url: URL_OK, secret: 'sk_short.x' },
        { url: URL_OK, secret: 'pk_abcdefghij012345.' + 'x'.repeat(30) },
        { url: 'http://services.example.com/errors', secret: SECRET },
        { url: 'not a url', secret: SECRET },
    ];

    for (const options of bad) {
        const errors = init(options);
        assert.equal(errors.captureException(new Error('x')), null);
        assert.equal(errors.captureMessage('x'), null);
        errors.install();
        errors.addBreadcrumb('x');
        errors.setTag('a', 'b');
        errors.setTags({ a: 'b' });
        errors.close();
    }
    assert.equal(warn.mock.callCount(), bad.length);
    assert.match(warn.mock.calls[0].arguments[0], /^My Beast errors: off - /);
    assert.ok(warn.mock.calls.every((c) => !c.arguments[0].includes('S'.repeat(30))), 'the secret is never repeated');
});

test('off: quiet says nothing; and an off reporter flushes to 0', async () => {
    const warn = mock.method(console, 'warn', () => {});
    const errors = init({ quiet: true });
    const sayings = warn.mock.callCount();
    warn.mock.restore();

    assert.equal(sayings, 0);
    assert.equal(await errors.flush(), 0);
});

test('the environment is made one as the PHP SDK does', async (t) => {
    const a = setup(t, { environment: 'EU.prod' });
    const b = setup(t, { environment: undefined });
    a.errors.captureException(new Error('x'));
    b.errors.captureException(new Error('x'));

    assert.equal(events(a.spool)[0].environment, 'eu-prod');
    assert.equal(events(b.spool)[0].environment, 'production');
    await settle();
    assert.equal(a.fetch.checkins()[0].json.environment, 'eu-prod');
});

test('an event is in the spool the moment it is captured - before any await', (t) => {
    const { errors, spool } = setup(t);

    const reference = errors.captureException(new TypeError('relay down'));

    assert.match(reference, /^[0-9A-F]{8}$/);
    assert.equal(files(spool).length, 1);
    assert.ok(files(spool)[0].endsWith('.json'));
    assert.deepEqual(readdirSync(spool).filter((name) => name.endsWith('.tmp')), []);
    assert.equal(events(spool)[0].event_id.replace(/-/g, '').slice(-8).toUpperCase(), reference);
});

test('the event: contract fields, cause chain outermost first, frames newest first', (t) => {
    const { errors, spool } = setup(t);
    let error = new RangeError('bottom');
    for (let i = 0; i < 6; i++) error = new Error(`wrap ${i}`, { cause: error });

    errors.captureException(error, { level: 'warning' });

    const [event] = events(spool);
    assertEvent(event);
    assert.equal(event.platform, 'node');
    assert.equal(event.level, 'warning');
    assert.equal(event.exception_class, 'Error');
    assert.equal(event.message, 'wrap 5');
    assert.deepEqual(event.exceptions.map((e) => e.message), ['wrap 5', 'wrap 4', 'wrap 3', 'wrap 2', 'wrap 1']);
    assert.match(event.occurred_at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}\+00:00$/);
    assert.equal(event.exceptions[0].frames[0].function, 'TestContext.<anonymous>');
    assert.equal(event.internal, false);
    assert.deepEqual(event.context.runtime, { node: process.versions.node, os: process.platform, sapi: 'node' });
});

test('things that are not errors: a string, an object, a string cause', (t) => {
    const { errors, spool } = setup(t);

    errors.captureException('plain words');
    errors.captureException({ code: 7 });
    errors.captureException(new Error('outer', { cause: 'inner words' }));

    const list = events(spool);
    list.forEach(assertEvent);
    const byMessage = Object.fromEntries(list.map((e) => [e.message, e]));
    assert.equal(byMessage['plain words'].exception_class, 'Error');
    assert.deepEqual(byMessage['plain words'].exceptions[0].frames, []);
    assert.ok(byMessage['{"code":7}']);
    assert.deepEqual(byMessage.outer.exceptions.map((e) => [e.class, e.message]), [['Error', 'outer'], ['Cause', 'inner words']]);
});

test('a subclass of Error is named by its class', (t) => {
    const { errors, spool } = setup(t);
    class RelayError extends Error {}

    errors.captureException(new RelayError('x'));

    assert.equal(events(spool)[0].exception_class, 'RelayError');
});

test('in-app frames: relative to the root, source lines around them, scrubbed and cut; node_modules and node: are not in-app', (t) => {
    const { errors, spool, dir } = setup(t);
    const make = sourceFixture(dir);
    const error = make();
    error.stack += `\n    at ws (${join(dir, 'node_modules', 'ws', 'index.js')}:3:1)\n    at process.processTicksAndRejections (node:internal/process/task_queues:95:5)`;

    errors.captureException(error);

    const [event] = events(spool);
    assertEvent(event);
    const [app, vendor, internal] = event.exceptions[0].frames;
    assert.deepEqual([app.file, app.line, app.column, app.function, app.in_app], ['src/relay.js', 10, 5, 'send0', true]);
    assert.equal(app.context.start, 5);
    assert.deepEqual(app.context.pre, ['line 5', 'line 6', 'line 7', 'line 8', 'line 9']);
    assert.deepEqual(app.context.post, ['line 11', 'line 12', 'line 13', 'line 14', 'line 15']);
    assert.ok(app.context.line.startsWith("notify('[email]', "));
    assert.ok(app.context.line.length <= 200);
    assert.deepEqual([vendor.file, vendor.in_app, 'context' in vendor], ['node_modules/ws/index.js', false, false]);
    assert.deepEqual([internal.file, internal.in_app, 'context' in internal], ['node:internal/process/task_queues', false, false]);
});

test('source context: at most 25 frames carry it, a file over 1 MB and a missing one carry none, the first line starts at 1', (t) => {
    const { errors, spool, dir } = setup(t);
    const make = sourceFixture(dir);

    errors.captureException(make(40));
    mkdirSync(join(dir, 'big'));
    writeFileSync(join(dir, 'big', 'bundle.js'), 'a\n'.repeat(600_000));
    errors.captureException(Object.assign(new Error('big'), { stack: `Error: big\n    at f (${join(dir, 'big', 'bundle.js')}:3:1)\n    at g (${join(dir, 'gone.js')}:1:1)` }));
    writeFileSync(join(dir, 'short.js'), 'one\ntwo\nthree');
    errors.captureException(Object.assign(new Error('top'), { stack: `Error: top\n    at f (${join(dir, 'short.js')}:1:1)` }));

    const byMessage = Object.fromEntries(events(spool).map((e) => [e.message, e.exceptions[0].frames]));
    assert.equal(byMessage['relay failed'].filter((f) => f.context).length, 25);
    assert.equal(byMessage['relay failed'].length, 40);
    assert.deepEqual(byMessage.big.map((f) => [f.in_app, 'context' in f]), [[true, false], [true, false]]);
    assert.deepEqual(byMessage.top[0].context, { start: 1, pre: [], line: 'one', post: ['two', 'three'] });
});

test('the request: method, path and query KEYS only, the route as the transaction; subject, account, internal', (t) => {
    const { errors, spool } = setup(t);

    errors.captureException(new Error('x'), {
        request: { method: 'post', url: 'https://shop.example.com/search/aino@example.com?q=Virtanen&page=2', route: '/search/[who]' },
        subject: 'user:42',
        account: 'acme',
        internal: true,
    });

    const [event] = events(spool);
    assertEvent(event);
    assert.equal(event.request_method, 'POST');
    assert.equal(event.request_url, '/search/[email]?q=&page=');
    assert.equal(event.transaction, 'POST /search/[who]');
    assert.equal(event.context.request.route, '/search/[who]');
    assert.equal(event.context.tags.handled_by, 'request');
    assert.deepEqual([event.subject, event.account, event.internal], ['user:42', 'acme', true]);
    assert.ok(!JSON.stringify(event).includes('Virtanen'));
});

test('an explicit transaction wins; no request is no request', (t) => {
    const { errors, spool } = setup(t);

    errors.captureException(new Error('x'), { transaction: 'job:cleanup' });

    const [event] = events(spool);
    assert.equal(event.transaction, 'job:cleanup');
    assert.equal(event.request_url, null);
    assert.equal(event.context.tags.handled_by, 'process');
});

test('a subject or account that is no id is left off, with one warning each, the first time', (t) => {
    const warn = mock.method(console, 'warn', () => {});
    t.after(() => warn.mock.restore());
    const { errors, spool } = setup(t, { quiet: false });

    for (let i = 0; i < 3; i++) errors.captureException(new Error(`x${i}`), { subject: 'Aino Virtanen', account: 'a@b.com' });

    events(spool).forEach((event) => {
        assertEvent(event);
        assert.deepEqual([event.subject, event.account], [null, null]);
    });
    const said = warn.mock.calls.map((c) => c.arguments[0]);
    assert.equal(said.filter((text) => text.includes('subject')).length, 1);
    assert.equal(said.filter((text) => text.includes('account')).length, 1);
    assert.ok(said.every((text) => !text.includes('Virtanen')));
});

test('tags: the reporter\'s, setTag, the call\'s - validated; the SDK\'s own win; at most 20 of the host\'s', (t) => {
    const { errors, spool } = setup(t, { tags: { region: 'eu', Bad: 'x' } });

    errors.setTag('plan', 'pro');
    errors.setTags({ seats: 4, obj: {} });
    errors.captureException(new Error('x'), { tags: { call: true, runtime: 'mine', handled_by: 'mine' } });
    errors.captureException(new Error('y'), { tags: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`t${i}`, i])) });

    const [first, second] = events(spool).sort((a, b) => a.message.localeCompare(b.message));
    assert.deepEqual(first.context.tags, { region: 'eu', plan: 'pro', seats: 4, call: true, runtime: `node ${process.versions.node.split('.')[0]}`, handled_by: 'process' });
    assert.equal(Object.keys(second.context.tags).length, 22);
    assertEvent(first);
    assertEvent(second);
});

test('fingerprint, release and the host\'s contexts (scrubbed) ride along', (t) => {
    const { errors, spool } = setup(t, { release: 'r-9' });

    errors.captureException(new Error('x'), { fingerprint: ['relay', 'down'], contexts: { socket: { peer: 'aino@example.com', open: 3 }, nope: 'string' } });

    const [event] = events(spool);
    assertEvent(event);
    assert.deepEqual(event.fingerprint, ['relay', 'down']);
    assert.equal(event.release, 'r-9');
    assert.deepEqual(event.context.contexts.socket, { peer: '[email]', open: 3 });
});

test('the context stays under 64 KB: the host\'s additions go first', (t) => {
    const { errors, spool } = setup(t);

    errors.captureException(new Error('x'), { contexts: Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`c${i}`, { text: 'z'.repeat(999), more: 'w'.repeat(999) }])) });

    const [event] = events(spool);
    assert.ok(JSON.stringify(event.context).length <= 60_000);
    assertEvent(event);
});

test('breadcrumbs: the host\'s own, scrubbed, at most 30, only when there are any', (t) => {
    const { errors, spool } = setup(t);

    errors.captureException(new Error('none'));
    for (let i = 0; i < 35; i++) errors.addBreadcrumb(`step ${i} for aino@example.com`, { n: i, nested: { no: 1 }, who: 'a@b.com' });
    errors.captureException(new Error('some'));

    const [none, some] = events(spool).sort((a, b) => a.message.localeCompare(b.message));
    assert.ok(!('breadcrumbs' in none.context));
    assert.equal(some.context.breadcrumbs.length, 30);
    assert.equal(some.context.breadcrumbs[0].message, 'step 5 for [email]');
    assert.deepEqual(some.context.breadcrumbs[0].data, { n: 5, who: '[email]' });
    assert.equal(some.context.breadcrumbs[0].category, 'note');
    assertEvent(some);
});

test('messages are scrubbed; captureMessage names Message and starts its frames at the caller', (t) => {
    const { errors, spool } = setup(t);

    function thePlaceItWasSaid() {
        return errors.captureMessage('Card 4111 1111 1111 1111 for aino@example.com', { level: 'fatal', tags: { a: 'b' } });
    }
    thePlaceItWasSaid();

    const [event] = events(spool);
    assertEvent(event);
    assert.equal(event.exception_class, 'Message');
    assert.equal(event.message, 'Card [card] for [email]');
    assert.equal(event.level, 'fatal');
    assert.equal(event.exceptions[0].frames[0].function, 'thePlaceItWasSaid');
});

test('a bad level falls back to error', (t) => {
    const { errors, spool } = setup(t);

    errors.captureException(new Error('x'), { level: 'catastrophic' });

    assert.equal(events(spool)[0].level, 'error');
});

test('capturing never throws, whatever it is given', (t) => {
    const { errors } = setup(t);
    const hostile = { get message() { throw new Error('no'); }, get stack() { throw new Error('no'); } };

    assert.doesNotThrow(() => {
        errors.captureException(hostile);
        errors.captureException(undefined, { request: 5, tags: 5, contexts: 5 });
        errors.captureException(new Error('x'), { tags: null, fingerprint: 7 });
        errors.captureMessage(Symbol.iterator.description);
        errors.addBreadcrumb(undefined, 5);
    });
});

test('flush: posts the oldest as gzip with the bearer secret, deletes the files when the service answered 2xx', async (t) => {
    const { errors, fetch, spool } = setup(t);
    await settle();
    errors.captureException(new Error('one'));
    errors.captureException(new Error('two'));

    assert.equal(await errors.flush(), 2);

    const posts = fetch.errors();
    assert.equal(posts.length, 1);
    assert.equal(posts[0].url, `${URL_OK}/v1/errors`);
    assert.equal(posts[0].init.method, 'POST');
    assert.equal(posts[0].init.headers.Authorization, `Bearer ${SECRET}`);
    assert.equal(posts[0].init.headers['Content-Encoding'], 'gzip');
    assert.equal(posts[0].json.events.length, 2);
    posts[0].json.events.forEach(assertEvent);
    assert.ok(posts[0].init.signal instanceof AbortSignal);
    assert.deepEqual(files(spool), []);
});

test('the first failure stops a flush: the batches before it are gone, the rest wait, oldest sent first', async (t) => {
    const dir = tempDir();
    const spool = join(dir, 'spool');
    const writer = init({ url: URL_OK, secret: SECRET, spoolPath: spool, appRoot: dir, quiet: true, fetch: fakeService({ fail: true }) });
    for (let i = 0; i < 120; i++) writer.captureException(new Error(`e${String(i).padStart(3, '0')}`));
    writer.close();
    await idle(spool); // its own flush has failed and let go of the lock

    const healthy = fakeService();
    let posts = 0;
    // The second batch meets a service that answers 503.
    const fetch = async (url, init) => (url.endsWith('/v1/errors') && ++posts === 2 ? { status: 503, json: async () => ({}) } : healthy(url, init));
    const errors = init({ url: URL_OK, secret: SECRET, spoolPath: spool, appRoot: dir, quiet: true, fetch });
    t.after(() => errors.close());
    await until(() => posts >= 2);
    await settle();

    assert.equal(healthy.errors().length, 1);
    assert.deepEqual(healthy.errors()[0].json.events.map((e) => e.message).slice(0, 2), ['e000', 'e001']);
    assert.equal(files(spool).length, 70);
    assert.equal(events(spool)[0].message, 'e050');
    assert.equal(posts, 2, 'it stopped at the first failure');
});

test('flush counts: 120 events are 3 calls (50, 50, 20) and 120 sent', async (t) => {
    const dir = tempDir();
    const spool = join(dir, 'spool');
    const writer = init({ url: URL_OK, secret: SECRET, spoolPath: spool, appRoot: dir, quiet: true, fetch: async () => { throw new Error('offline'); } });
    for (let i = 0; i < 120; i++) writer.captureException(new Error(`e${i}`));
    writer.close();
    await idle(spool);
    assert.equal(files(spool).length, 120);

    const fetch = fakeService();
    const errors = init({ url: URL_OK, secret: SECRET, spoolPath: spool, appRoot: dir, quiet: true, fetch });
    t.after(() => errors.close());
    await until(() => files(spool).length === 0);

    assert.deepEqual(fetch.errors().map((c) => c.json.events.length), [50, 50, 20]);
    assert.equal(await errors.flush(), 0);
});

test('a failing service keeps every file; the next flush tries again; the spool of an earlier process goes out at init', async (t) => {
    const dir = tempDir();
    const spool = join(dir, 'spool');
    const down = init({ url: URL_OK, secret: SECRET, spoolPath: spool, appRoot: dir, quiet: true, fetch: fakeService({ fail: true }) });
    down.captureException(new Error('survives'));
    assert.equal(await down.flush(), 0);
    assert.equal(files(spool).length, 1);
    down.close();

    const up = fakeService({ status: 500 });
    const errors = init({ url: URL_OK, secret: SECRET, spoolPath: spool, appRoot: dir, quiet: true, fetch: up });
    t.after(() => errors.close());
    assert.equal(await errors.flush(), 0);
    assert.equal(files(spool).length, 1);

    const healthy = fakeService();
    const later = init({ url: URL_OK, secret: SECRET, spoolPath: spool, appRoot: dir, quiet: true, fetch: healthy });
    t.after(() => later.close());
    await until(() => files(spool).length === 0);
    assert.equal(healthy.errors()[0].json.events[0].message, 'survives');
});

test('what the service refused is not kept and not sent again, and is said', async (t) => {
    const warn = mock.method(console, 'warn', () => {});
    t.after(() => warn.mock.restore());
    const { errors, fetch, spool } = setup(t, { quiet: false, service: { answer: { refused: [{ event_id: 'abc', reason: 'too_old' }] } } });
    errors.captureException(new Error('old'));

    await errors.flush();
    await settle();

    assert.deepEqual(files(spool), []);
    assert.equal(fetch.errors().length, 1);
    assert.ok(warn.mock.calls.some((c) => /refused event abc: too_old/.test(c.arguments[0])));
});

test('a file that is not JSON is removed, not allowed to block the line', async (t) => {
    const { errors, fetch, spool } = setup(t);
    errors.captureException(new Error('good'));
    writeFileSync(join(spool, '00000000-0000-7000-8000-000000000000.json'), '{ not json');

    await errors.flush();
    await settle();

    assert.deepEqual(files(spool), []);
    assert.equal(fetch.errors()[0].json.events.length, 1);
});

test('one flush at a time: a lock held by another process stops it; a lock older than 2 minutes is stale', async (t) => {
    const clock = { t: Date.now() };
    const { errors, fetch, spool } = setup(t, { now: () => clock.t });
    await settle(); // the init-time flush has found nothing; the capture's own is a second away
    errors.captureException(new Error('x'));

    writeFileSync(join(spool, '.flush.lock'), JSON.stringify({ pid: 999999, at: clock.t - 30_000 }));
    assert.equal(await errors.flush(), 0);
    assert.equal(fetch.errors().length, 0);
    assert.equal(files(spool).length, 1);

    writeFileSync(join(spool, '.flush.lock'), JSON.stringify({ pid: 999999, at: clock.t - 121_000 }));
    assert.equal(await errors.flush(), 1);
    assert.equal(files(spool).length, 0);
    assert.ok(!existsSync(join(spool, '.flush.lock')), 'released after the flush');
});

test('two flushes at once in one process send each file once', async (t) => {
    const { errors, fetch } = setup(t);
    await settle();
    for (let i = 0; i < 3; i++) errors.captureException(new Error(`e${i}`));

    const [a, b] = await Promise.all([errors.flush(), errors.flush()]);

    assert.equal(a + b, 3);
    assert.equal(fetch.errors().reduce((n, c) => n + c.json.events.length, 0), 3);
});

test('the spool holds at most 5 000 files, then drops with one warning', () => {
    const dir = tempDir();
    const said = [];
    const spool = createSpool(join(dir, 's'), { maxFiles: 3, warn: (text) => said.push(text) });
    const event = (i) => ({ event_id: `00000000-0000-7000-8000-00000000000${i}` });

    assert.deepEqual([0, 1, 2, 3, 4].map((i) => spool.write(event(i))), [true, true, true, false, false]);
    assert.equal(said.length, 1);
    assert.match(said[0], /full/);
    assert.equal(MAX_FILES, 5000);
    assert.equal(spool.waiting(), 3);
});

test('timers: a capture is sent a second later as one batch; leftovers every minute; a check-in every hour', async (t) => {
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    t.after(() => mock.timers.reset());
    const { errors, fetch, spool } = setup(t);
    await until(() => fetch.checkins().length === 1);

    errors.captureException(new Error('a'));
    errors.captureException(new Error('b'));
    mock.timers.tick(999);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(fetch.errors().length, 0);

    mock.timers.tick(1);
    await until(() => fetch.errors().length === 1);
    assert.equal(fetch.errors()[0].json.events.length, 2);
    assert.deepEqual(files(spool), []);

    // A leftover (an earlier process's file) is found by the minute's pass.
    const event = { ...events(spool)[0], event_id: '01a232a6-1dd0-7af9-a550-f36b055e60c8' };
    writeFileSync(join(spool, `${event.event_id}.json`), JSON.stringify({ ...fetch.errors()[0].json.events[0], event_id: event.event_id }));
    mock.timers.tick(60_000);
    await until(() => fetch.errors().length === 2);

    mock.timers.tick(3_600_000);
    await until(() => fetch.checkins().length >= 2);
});

test('the check-in at init: sdk node, its version, what runs it - and no beat, a process may not live an hour', async (t) => {
    const dir = tempDir();
    mkdirSync(join(dir, 'node_modules', 'next'), { recursive: true });
    writeFileSync(join(dir, 'node_modules', 'next', 'package.json'), JSON.stringify({ name: 'next', version: '15.5.3' }));
    const { fetch } = setup(t, { appRoot: dir, release: 'r-9', environment: 'staging', server: 'web-2' });
    await until(() => fetch.checkins().length === 1);

    const [checkin] = fetch.checkins();
    assertCheckin(checkin.json);
    assert.equal(checkin.init.headers.Authorization, `Bearer ${SECRET}`);
    const [major, minor] = process.versions.node.split('.');
    assert.deepEqual(checkin.json, { environment: 'staging', sdk: 'node', sdk_version: version, release: 'r-9', runtime: `node ${major}.${minor} · next 15.5`, server: 'web-2', by: 'command' });
});

test('the hourly check-in is the beat: a server that stops sending it has gone quiet', async (t) => {
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    t.after(() => mock.timers.reset());
    const { fetch } = setup(t);
    await until(() => fetch.checkins().length === 1);
    mock.timers.tick(3_600_000);
    await until(() => fetch.checkins().length === 2);

    assertCheckin(fetch.checkins()[1].json);
    assert.deepEqual(fetch.checkins().map((c) => c.json.by), ['command', 'schedule']);
});

test('a batch the service will never take is halved, and an event refused alone is dropped: nothing blocks the line', async (t) => {
    const warn = mock.method(console, 'warn', () => {});
    t.after(() => warn.mock.restore());
    const dir = tempDir();
    const spool = join(dir, 'spool');
    // Too big together (413 for more than one event); the one that says "poison" is never taken (422), even alone.
    const posts = [];
    const fetch = async (url, init) => {
        if (!url.endsWith('/v1/errors')) return { status: 202, json: async () => ({ heard: true }) };
        const sent = JSON.parse(gunzipSync(init.body).toString('utf8')).events;
        posts.push(sent.map((event) => event.message));
        if (sent.length > 1) return { status: 413, json: async () => ({ message: 'Too many events in one upload.' }) };
        if (sent[0].message === 'poison') return { status: 422, json: async () => ({}) };

        return { status: 202, json: async () => ({ accepted: 1, duplicates: 0, refused: [] }) };
    };
    const errors = init({ url: URL_OK, secret: SECRET, spoolPath: spool, appRoot: dir, fetch });
    t.after(() => errors.close());

    for (const message of ['first', 'poison', 'third', 'fourth']) errors.captureException(new Error(message));
    // The flush of init may be the one that sends them: what counts is what went, in which pieces.
    await errors.flush();

    assert.deepEqual(posts, [['first', 'poison', 'third', 'fourth'], ['first', 'poison'], ['first'], ['poison'], ['third'], ['fourth']]);
    assert.equal(files(spool).length, 0);
    assert.equal(warn.mock.calls.filter((call) => String(call.arguments[0]).includes('will never take')).length, 1);
});

test('the check-in without Next.js says only node', async (t) => {
    const { fetch } = setup(t);
    await until(() => fetch.checkins().length === 1);

    assert.match(fetch.checkins()[0].json.runtime, /^node \d+\.\d+$/);
});

test('install() adds the process handlers once; close() takes them away', (t) => {
    const before = [process.listenerCount('uncaughtExceptionMonitor'), process.listenerCount('unhandledRejection')];
    const { errors } = setup(t);

    errors.install();
    errors.install();
    assert.equal(process.listenerCount('uncaughtExceptionMonitor'), before[0] + 1);
    assert.equal(process.listenerCount('unhandledRejection'), before[1] + 1);

    errors.close();
    assert.deepEqual([process.listenerCount('uncaughtExceptionMonitor'), process.listenerCount('unhandledRejection')], before);
});

test('the monitor captures an uncaught exception as fatal', (t) => {
    const { errors, spool } = setup(t);
    errors.install();

    process.emit('uncaughtExceptionMonitor', new Error('died'), 'uncaughtException');

    const [event] = events(spool);
    assertEvent(event);
    assert.equal(event.level, 'fatal');
    assert.equal(event.message, 'died');
    assert.equal(event.context.tags.handled_by, 'process');
});

test('a spool folder that cannot be made drops the event without throwing', (t) => {
    const dir = tempDir();
    writeFileSync(join(dir, 'file'), 'x');
    const errors = init({ url: URL_OK, secret: SECRET, spoolPath: join(dir, 'file', 'inside'), appRoot: dir, quiet: true, fetch: fakeService() });
    t.after(() => errors.close());

    assert.equal(errors.captureException(new Error('x')), null);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { init as initEdge } from '../src/next/edge.js';
import { requestErrorHandler } from '../src/next/handler.js';
import { init } from '../src/next/index.js';
import { assertEvent, fakeService, SECRET, tempDir, URL_OK } from './support.js';
import { readJson, root } from './fixtures.js';

const events = (dir) => readdirSync(dir).filter((n) => n.endsWith('.json')).map((n) => readJson(join(dir, n)));
const until = async (check, ms = 2000) => {
    const end = Date.now() + ms;
    while (!check()) {
        if (Date.now() > end) throw new Error('timed out waiting');
        await new Promise((resolve) => setImmediate(resolve));
    }
};

/** A reporter that records what the handler asks it to capture. */
const recorder = () => {
    const calls = [];
    return { calls, captureException: (error, options) => calls.push({ error, options }) };
};

test('onRequestError: the route pattern, the method, the path; router, route type, render source and digest as tags', () => {
    const errors = recorder();
    const error = Object.assign(new Error('render failed'), { digest: '2310987361' });

    requestErrorHandler(errors)(
        error,
        { path: '/orders/17?tab=lines', method: 'get', headers: {} },
        { routerKind: 'App Router', routePath: '/orders/[id]', routeType: 'render', renderSource: 'react-server-components', revalidateReason: undefined },
    );

    assert.deepEqual(errors.calls[0].options, {
        handledBy: 'request',
        tags: { router: 'app', route_type: 'render', render_source: 'react-server-components', digest: '2310987361' },
        transaction: 'GET /orders/[id]',
        request: { method: 'GET', url: '/orders/17?tab=lines', route: '/orders/[id]' },
    });
    assert.equal(errors.calls[0].error, error);
});

test('onRequestError: the pages router, a route handler, an action, a middleware; absent parts are absent', () => {
    const errors = recorder();
    const handle = requestErrorHandler(errors);

    handle(new Error('a'), { path: '/api/x', method: 'POST', headers: {} }, { routerKind: 'Pages Router', routePath: '/api/x', routeType: 'route' });
    handle(new Error('b'), { path: '/', method: 'POST', headers: {} }, { routerKind: 'App Router', routePath: '/', routeType: 'action' });
    handle(new Error('c'), { path: '/x', method: 'GET', headers: {} }, { routerKind: 'App Router', routePath: '/', routeType: 'middleware' });
    handle(new Error('d'), { path: '/x' }, {});

    assert.deepEqual(errors.calls.map((c) => c.options.tags), [
        { router: 'pages', route_type: 'route' },
        { router: 'app', route_type: 'action' },
        { router: 'app', route_type: 'middleware' },
        {},
    ]);
    assert.equal(errors.calls[3].options.transaction, undefined);
    assert.equal(errors.calls[3].options.request.route, undefined);
});

test('onRequestError never reads the headers, and never throws into Next', () => {
    const errors = recorder();
    const headers = new Proxy({}, { get() { throw new Error('headers were read'); }, ownKeys() { throw new Error('headers were read'); } });

    assert.doesNotThrow(() => requestErrorHandler(errors)(new Error('x'), { path: '/x', method: 'GET', headers }, { routerKind: 'App Router', routePath: '/x', routeType: 'render' }));
    assert.equal(errors.calls.length, 1);

    const failing = requestErrorHandler({ captureException() { throw new Error('boom'); } });
    assert.doesNotThrow(() => failing(new Error('x'), undefined, undefined));
    assert.doesNotThrow(() => requestErrorHandler(recorder())(null, null, null));
});

test('end to end: a request error becomes a spooled event whose route is the pattern and whose url has no values', (t) => {
    const dir = tempDir();
    const errors = init({ url: URL_OK, secret: SECRET, spoolPath: join(dir, 'spool'), appRoot: dir, quiet: true, fetch: fakeService() });
    t.after(() => errors.close());
    const session = 'c00k1e-v4lue-9f2e'; // the request's cookie: its value never leaves

    requestErrorHandler(errors)(
        Object.assign(new Error('boom for aino@example.com'), { digest: 'd1' }),
        { path: '/orders/17?email=a@b.com', method: 'POST', headers: { cookie: `session=${session}` } },
        { routerKind: 'App Router', routePath: '/orders/[id]', routeType: 'route' },
    );

    const [event] = events(join(dir, 'spool'));
    assertEvent(event);
    assert.equal(event.transaction, 'POST /orders/[id]');
    assert.equal(event.request_url, '/orders/17?email=');
    assert.equal(event.message, 'boom for [email]');
    assert.deepEqual(event.context.tags, { router: 'app', route_type: 'route', digest: 'd1', runtime: `node ${process.versions.node.split('.')[0]}`, handled_by: 'request' });
    // The value itself, not a word such as "secret": the event holds file paths, and a folder may be called anything.
    assert.ok(!JSON.stringify(event).includes(session), 'the cookie never leaves');
});

test('init from /next is the Node one - until NEXT_RUNTIME says edge', async (t) => {
    const dir = tempDir();
    const node = init({ url: URL_OK, secret: SECRET, spoolPath: join(dir, 'a'), appRoot: dir, quiet: true, fetch: fakeService() });
    t.after(() => node.close());
    assert.equal(typeof node.spoolPath, 'string');

    process.env.NEXT_RUNTIME = 'edge';
    t.after(() => delete process.env.NEXT_RUNTIME);
    const fetch = fakeService();
    const edge = init({ url: URL_OK, secret: SECRET, spoolPath: join(dir, 'b'), quiet: true, fetch });

    assert.equal(edge.spoolPath, undefined);
    edge.captureException(new Error('on the edge'));
    await edge.flush();
    assert.equal(existsSync(join(dir, 'b')), false, 'no spool on the edge');
    assert.equal(fetch.errors().length, 1);
});

test('the edge: each event is posted at once - gzip when the runtime can, the bearer secret, no check-in, no source lines', async () => {
    const fetch = fakeService();
    const errors = initEdge({ url: URL_OK, secret: SECRET, environment: 'EU.prod', release: 'r-1', quiet: true, fetch, tags: { region: 'eu' } });

    const reference = errors.captureException(new Error('failed for aino@example.com'), { request: { method: 'get', url: '/p?x=1', route: '/p' }, tags: { a: 'b' } });
    errors.captureMessage('said in words');
    assert.match(reference, /^[0-9A-F]{8}$/);
    assert.equal(await errors.flush(), 2);

    assert.equal(fetch.calls.length, 2);
    // Each is gzipped and posted on its own, so the shorter one may go first: find each by what it holds.
    const isMessage = (post) => post.json.events[0].exception_class === 'Message';
    const first = fetch.errors().find((post) => !isMessage(post));
    const second = fetch.errors().find(isMessage);
    assert.ok(first && second, 'one post for the exception, one for the message');
    assert.equal(first.url, `${URL_OK}/v1/errors`);
    assert.equal(first.init.headers.Authorization, `Bearer ${SECRET}`);
    assert.equal(first.init.headers['Content-Encoding'], 'gzip');
    assert.equal(first.init.keepalive, true);
    assert.equal(first.json.events.length, 1);
    const event = first.json.events[0];
    assertEvent(event);
    assert.equal(event.environment, 'eu-prod');
    assert.equal(event.message, 'failed for [email]');
    assert.equal(event.request_url, '/p?x=');
    assert.deepEqual(event.context.runtime, { sapi: 'edge' });
    assert.equal(event.context.tags.runtime, 'edge');
    assert.deepEqual(event.context.tags.region, 'eu');
    assert.ok(event.exceptions[0].frames.every((f) => !('context' in f)));
    assert.equal(second.json.events[0].exception_class, 'Message');
});

test('the edge without CompressionStream sends plain JSON, and a service that is away costs the host nothing', async () => {
    const original = globalThis.CompressionStream;
    globalThis.CompressionStream = undefined;
    try {
        const plain = fakeService();
        const errors = initEdge({ url: URL_OK, secret: SECRET, quiet: true, fetch: plain });
        errors.captureException(new Error('x'));
        await errors.flush();
        assert.equal(plain.errors()[0].init.headers['Content-Encoding'], undefined);

        const away = initEdge({ url: URL_OK, secret: SECRET, quiet: true, fetch: fakeService({ fail: true }) });
        assert.doesNotThrow(() => away.captureException(new Error('x')));
        assert.equal(await away.flush(), 0);
    } finally {
        globalThis.CompressionStream = original;
    }
});

test('the edge off: nothing configured does nothing', async () => {
    const errors = initEdge({ quiet: true });

    assert.equal(errors.captureException(new Error('x')), null);
    assert.equal(await errors.flush(), 0);
});

test("the edge entry reaches no node: module - not itself, not anything it imports", () => {
    const seen = new Set();
    const walk = (file) => {
        if (seen.has(file)) return;
        seen.add(file);
        const source = readFileSync(file, 'utf8');
        assert.doesNotMatch(source, /from\s+['"]node:|require\(\s*['"]node:|import\(\s*['"]node:/, `${file} imports a node: module`);
        for (const [, spec] of source.matchAll(/(?:from|import)\s+['"](\.[^'"]+)['"]/g)) walk(resolve(dirname(file), spec));
    };

    walk(join(root, 'src', 'next', 'edge.js'));

    assert.ok([...seen].some((f) => f.endsWith(join('node', 'capture.js'))));
    assert.ok(![...seen].some((f) => f.endsWith(join('node', 'index.js'))));
});

test("package.json hands the edge build its own entry, and names the types of each entry", () => {
    const { exports } = readJson(join(root, 'package.json'));

    assert.equal(exports['./next']['edge-light'], './src/next/edge.js');
    assert.equal(exports['./next'].default, './src/next/index.js');
    assert.equal(exports['./node'].default, './src/node/index.js');
    for (const key of ['.', './node', './next']) assert.ok(existsSync(join(root, exports[key].types)));
});

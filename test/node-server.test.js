import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { cleanServerName, serverName } from '../src/node/config.js';
import { init } from '../src/node/index.js';
import { init as initEdge } from '../src/next/edge.js';
import { assertCheckin, assertEvent, fakeService, SECRET, tempDir, URL_OK } from './support.js';

// Which server an error came from: the host's name for it, else the host name - and none from a person's own computer.

const linux = { platform: 'linux', hostname: () => 'ip-10-0-3-17' };

async function until(check, ms = 2000) {
    const end = Date.now() + ms;
    while (!check()) {
        if (Date.now() > end) throw new Error('timed out waiting');
        await new Promise((resolve) => setImmediate(resolve));
    }
}

function reporter(t, options) {
    const dir = tempDir();
    const fetch = fakeService();
    const errors = init({ url: URL_OK, secret: SECRET, environment: 'production', spoolPath: join(dir, 'spool'), appRoot: dir, quiet: true, fetch, ...options });
    t.after(() => errors.close());

    return { errors, fetch };
}

/** MYBEAST_ERRORS_SERVER as the test needs it, put back after. */
function withVariable(t, value) {
    const before = process.env.MYBEAST_ERRORS_SERVER;
    if (value === undefined) delete process.env.MYBEAST_ERRORS_SERVER;
    else process.env.MYBEAST_ERRORS_SERVER = value;
    t.after(() => (before === undefined ? delete process.env.MYBEAST_ERRORS_SERVER : (process.env.MYBEAST_ERRORS_SERVER = before)));
}

test('a name the host gives is sent as it is, from a laptop too; false sends none', () => {
    assert.equal(serverName('worker-3', 'production', linux), 'worker-3');
    assert.equal(serverName('worker-3', 'local', { platform: 'darwin', hostname: () => 'Janes-MacBook-Pro.local' }), 'worker-3');
    assert.equal(serverName(false, 'production', linux), null);
    // An environment variable's words, as Laravel's env() reads them.
    assert.equal(serverName('false', 'production', linux), null);
    assert.equal(serverName('(false)', 'production', linux), null);
});

test('without a name a server sends its host name; a person\'s own computer sends none', () => {
    assert.equal(serverName(undefined, 'production', linux), 'ip-10-0-3-17');
    for (const nothing of ['', 'true', 'null', '(empty)', true, null]) assert.equal(serverName(nothing, 'staging', linux), 'ip-10-0-3-17', String(nothing));

    // Its host name is often its owner's: "Janes-MacBook-Pro".
    assert.equal(serverName(undefined, 'production', { platform: 'darwin', hostname: () => 'Janes-MacBook-Pro.local' }), null);
    assert.equal(serverName(undefined, 'production', { platform: 'win32', hostname: () => 'DESKTOP-JANE' }), null);
    assert.equal(serverName(undefined, 'local', { platform: 'linux', hostname: () => 'jane-thinkpad' }), null);
    assert.equal(serverName(undefined, 'development', { platform: 'linux', hostname: () => 'jane-thinkpad' }), null);

    // The edge has no host name, and a broken one is none.
    assert.equal(serverName(undefined, 'production'), null);
    assert.equal(serverName(undefined, 'production', { platform: 'linux', hostname: () => { throw new Error('no'); } }), null);
});

test('a name is made to fit, as the PHP SDK makes it, or dropped', () => {
    assert.equal(cleanServerName('  Worker 3 '), 'Worker-3');
    assert.equal(cleanServerName('eu-west/web-2'), 'eu-west-web-2');
    assert.equal(cleanServerName('a'.repeat(80)).length, 64);
    assert.equal(cleanServerName(`${'a'.repeat(63)}-b`), 'a'.repeat(63), 'no dash left at the cut');
    assert.equal(cleanServerName('✓✓✓'), null);
    assert.equal(cleanServerName('...'), null);
});

test('an event and the check-in carry the server, and fit the contract', async (t) => {
    const { errors, fetch } = reporter(t, { server: 'web-2' });
    await until(() => fetch.checkins().length === 1);
    errors.captureException(new Error('The queue is full'));
    await until(() => fetch.errors().length === 1);

    const [event] = fetch.errors()[0].json.events;
    assertEvent(event);
    assert.equal(event.server, 'web-2');
    assertCheckin(fetch.checkins()[0].json);
    assert.equal(fetch.checkins()[0].json.server, 'web-2');
});

test('MYBEAST_ERRORS_SERVER names it when the option does not; the option wins, false sends none', async (t) => {
    withVariable(t, 'worker-3');
    const named = reporter(t, {});
    const option = reporter(t, { server: 'api-1' });
    const none = reporter(t, { server: false });
    for (const { errors } of [named, option, none]) errors.captureException(new Error('x'));
    await until(() => [named, option, none].every(({ fetch }) => fetch.errors().length === 1 && fetch.checkins().length === 1));

    assert.deepEqual([named, option, none].map(({ fetch }) => fetch.errors()[0].json.events[0].server), ['worker-3', 'api-1', null]);
    assert.equal('server' in none.fetch.checkins()[0].json, false, 'a check-in with no name leaves it out');
    none.fetch.errors()[0].json.events.forEach(assertEvent);
});

test('the edge names a server only when the host does', async (t) => {
    withVariable(t, undefined);
    const fetch = fakeService();
    const unnamed = initEdge({ url: URL_OK, secret: SECRET, quiet: true, fetch });
    unnamed.captureException(new Error('a'));
    await unnamed.flush();
    const named = initEdge({ url: URL_OK, secret: SECRET, quiet: true, fetch, server: 'edge-eu' });
    named.captureException(new Error('b'));
    await named.flush();

    assert.deepEqual(fetch.errors().map((post) => post.json.events[0].server), [null, 'edge-eu']);
    fetch.errors().forEach((post) => assertEvent(post.json.events[0]));
});

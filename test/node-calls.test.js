import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { init } from '../src/node/index.js';
import { assertEvent, fakeService, SECRET, tempDir, URL_OK } from './support.js';
import { readJson } from './fixtures.js';

// The process's own calls, once install() runs: steps with the host alone, and a failed fetch is its exception's
// `call` - what lets Errors tell another service's failure from the app's own. In a file of its own: it changes the
// process's global fetch.

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
/** A clock at 00:42 that moves on 42 ms each time it is read: every step's time holds "42", its duration may. */
const at42 = () => {
    let time = Date.parse('2026-12-10T00:42:00.000Z');
    return () => (time += 42);
};
const events = (spool) => (existsSync(spool) ? readdirSync(spool).filter((name) => name.endsWith('.json')).sort() : []).map((name) => readJson(join(spool, name)));

/** A process whose global fetch answers as Stripe, OpenAI and the service would. */
function world(t, options = {}) {
    const dir = tempDir();
    const spool = join(dir, 'spool');
    const service = fakeService();
    const refused = new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED 10.0.0.7:443'), { code: 'ECONNREFUSED' }) });
    const original = globalThis.fetch;
    const stub = async (url, init) => {
        const address = String(url);
        if (address.startsWith(URL_OK)) return service(url, init);
        if (address.includes('api.stripe.com')) throw refused;
        return { status: 503, json: async () => ({}) };
    };
    globalThis.fetch = stub;
    t.after(() => {
        globalThis.fetch = original;
    });
    const errors = init({ url: URL_OK, secret: SECRET, environment: 'production', spoolPath: spool, appRoot: dir, quiet: true, ...options });
    t.after(() => errors.close());

    return { errors, spool, service, stub, refused };
}

test('installed, a call is a step with the host alone; a failed one is its exception\'s call', async (t) => {
    // On a clock at 00:42, so the check of what leaks below meets "42" in every step's time, not only by luck.
    const { errors, spool, refused } = world(t, { now: at42() });
    errors.install();

    await globalThis.fetch('https://api.openai.com/v1/chat/completions?key=sk-secret', { method: 'post', body: '{"messages":"private"}' });
    await assert.rejects(globalThis.fetch(new URL('https://API.Stripe.com/v1/customers/cus_123?email=aino@example.com')), (e) => e === refused);
    await globalThis.fetch('http://10.0.0.7:8080/internal/users/42');
    errors.captureException(new Error('payment failed', { cause: refused }));

    const [event] = events(spool);
    assertEvent(event);
    assert.deepEqual(
        event.context.breadcrumbs.map((step) => [step.category, step.message, step.data.method, step.data.status, step.data.host]),
        [
            ['http', 'api.openai.com', 'POST', 503, 'api.openai.com'],
            ['http', 'api.stripe.com', 'GET', 0, 'api.stripe.com'],
            ['http', 'an address', 'GET', 503, undefined],
        ],
    );
    assert.ok(event.context.breadcrumbs.every((step) => Number.isInteger(step.data.ms) && step.data.ms >= 0));
    assert.ok(event.context.breadcrumbs.every((step) => /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(step.at)));
    assert.equal(event.exceptions[0].call, undefined, 'the app\'s own error made no call');
    assert.deepEqual(event.exceptions[1].call, { host: 'api.stripe.com' });
    // What this SDK adds - the steps and the calls - carries no path, query, body or IP address. (The error's own
    // words are the error's: undici's "connect ECONNREFUSED 10.0.0.7:443" reaches the service as it always has.)
    // Every field is read but the SDK's own clock, checked above as a time and a duration: a call of 42 ms, or a step
    // at 00:42, holds "42" and leaks nothing.
    const added = JSON.stringify([
        event.context.breadcrumbs.map(({ at, data: { ms, ...data }, ...step }) => ({ ...step, data })),
        event.exceptions.map((exception) => exception.call ?? null),
    ]);
    for (const secret of ['cus_123', 'aino', 'sk-secret', 'private', '10.0.0.7', '/v1/', 'internal', '42']) assert.ok(!added.includes(secret), secret);
});

test("this SDK's own calls are no step, and close() puts the process's fetch back", async (t) => {
    const { errors, spool, service, stub } = world(t);
    errors.install();
    assert.notEqual(globalThis.fetch, stub);

    errors.captureException(new Error('first'));
    await errors.flush();
    assert.ok(service.errors().length >= 1, 'sent through the global fetch');
    errors.captureException(new Error('second'));

    assert.deepEqual(events(spool).at(-1).context.breadcrumbs ?? [], []);
    errors.close();
    assert.equal(globalThis.fetch, stub);
});

test('http: false leaves the process\'s fetch alone', (t) => {
    const { errors, stub } = world(t, { http: false });
    errors.install();

    assert.equal(globalThis.fetch, stub);
});

test('what marks the fetch it wraps stays readable: a framework finds its own mark', async (t) => {
    const { errors, stub } = world(t);
    const mark = Symbol.for('next.patched-fetch');
    stub.__nextPatched = true;
    stub[mark] = 'next';
    errors.install();

    assert.notEqual(globalThis.fetch, stub);
    assert.equal(globalThis.fetch.__nextPatched, true);
    assert.equal(globalThis.fetch[mark], 'next');
    await settle();
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import Ajv from 'ajv';
import { join } from 'node:path';
import { init } from '../src/client.js';
import { componentOf } from '../src/component.js';
import { createErrorReporter } from '../src/errors.js';
import { clientTokenFixture, readJson, schemaDir } from './fixtures.js';

const { public_key: key } = clientTokenFixture();
const { examples: places } = readJson(join(schemaDir, 'fixtures/places.json'));
const schema = new Ajv({ allErrors: true, strict: false }).compile(readJson(join(schemaDir, 'browser-error.schema.json')));
const secret = `sk_${'live'}_${'4eC39HqLyjWDarjt'.repeat(2)}`;

/** The one report of a page whose app names its part so: what it says of it, and all that left. */
function told(currentPage) {
    const bodies = [];
    const listeners = {};
    const win = { location: { pathname: '/thanks/', href: 'https://shop.example.com/thanks/?q=Virtanen' }, addEventListener: (type, fn) => (listeners[type] = fn), document: { addEventListener: () => {} } };
    createErrorReporter(init({ url: 'https://rec.example.com', key, env: 'production' }), { window: win, http: false, console: false, currentPage, fetch: async (url, { body }) => bodies.push(body) }).install();
    listeners.unhandledrejection({ reason: new Error('x') });

    assert.equal(bodies.length, 1, 'The error is told, whatever the app says of its page.');
    const report = JSON.parse(bodies[0]);
    assert.ok(schema(report), JSON.stringify(schema.errors));

    return { component: report.component, body: bodies[0] };
}

test('what an app calls its part leaves as the contract\'s table has it', () => {
    assert.ok(places.length > 40);

    for (const { what, sent, kept } of places) {
        const { component, body } = told(() => sent);

        assert.equal(component, kept, what);
        assert.ok(!body.includes('Virtanen'), `${what}: ${body}`);
        // Read again - by the service, or by the server that passes it on - it is the same.
        if (kept !== null) assert.equal(componentOf(kept), kept, what);
    }
});

test('two routes are two names, though a part of them may be missing or they stand behind a hash', () => {
    for (const routes of [['/:lang?/orders', '/:lang?/cart', '/:lang?/account'], ['#/orders', '#/cart', '/#/account'], ['{lang?}/orders', '{lang?}/cart']]) {
        assert.deepEqual(routes.map((route) => told(() => route).component), routes);
    }
});

test('a name and a password before a domain stay on the page', () => {
    for (const address of ['https://maija:s3cret@staging.example.com/thanks/?q=Virtanen', '//maija:s3cret@staging.example.com/thanks/', 'maija:s3cret@staging.example.com/thanks/', 'https://maija@firma.example:s3cret@staging.example.com/thanks/']) {
        const { component, body } = told(() => address);

        assert.match(component, /^(?:https:)?(?:\/\/)?staging\.example\.com\/thanks\/$/);
        assert.doesNotMatch(body, /s3cret|maija/);
    }

    // Neither is there: a scope, a handle behind two slashes, an address that is no page's.
    for (const name of ['@acme/orders', '//@acme/orders', 'support@example.com']) assert.equal(told(() => name).component, name);
});

test('what is no name names nothing, and the error is told', () => {
    function Checkout({ items }) {
        return items.length > 0 ? 'sk' : null;
    }
    const circular = {};
    circular.self = circular;

    for (const value of [null, undefined, true, false, NaN, 10n, [], ['Checkout'], { name: 'checkout', path: '/checkout' }, Object.create(null), circular, Checkout, class Page {}, Symbol('x'), Promise.resolve('Checkout'), { toString: () => { throw new Error('no'); } }]) {
        assert.equal(told(() => value).component, null);
    }

    assert.equal(told(undefined).component, null);
    assert.equal(told(async () => 'Checkout').component, null);
    assert.equal(told(() => { throw new Error('No router yet'); }).component, null);
    // A number is a name, and an address may come as a URL.
    assert.equal(told(() => 0).component, '0');
    assert.equal(told(() => new URL('https://shop.example.com/search?q=Virtanen#maija')).component, 'https://shop.example.com/search');
});

// An error with no line of the app's own code is grouped by this name: what was sent before is sent again, letter by letter.
test('a name nothing was taken out of leaves as it came, an empty one too', () => {
    for (const name of ['', '  ', ' Checkout ', 'Pages/Checkout', '#/orders ', '\nCheckout']) assert.equal(told(() => name).component, name);

    assert.equal(told(() => ' ?q=Virtanen').component, null);
    assert.equal(told(() => 'Checkout ?q=Virtanen').component, 'Checkout');
});

test('a name fits the contract, and a key at the cut leaves nothing of itself', () => {
    assert.equal(told(() => 'n'.repeat(300)).component, 'n'.repeat(200));
    assert.equal(told(() => 'n'.repeat(100_000)).component.length, 200);
    assert.equal(told(() => `/reset/${secret}`).component, '/reset/[secret:stripe]');
    assert.doesNotMatch(told(() => `${'Checkout '.repeat(21)}${secret}`).component, /sk_live/);
    // Read in no time, whatever stands there.
    const started = Date.now();
    for (const text of ['('.repeat(100_000), '{'.repeat(100_000), '/a?/'.repeat(25_000), `${':a('.repeat(30_000)}?`, `//${'a@'.repeat(50_000)}`, '-eyJabcd'.repeat(12_500)]) componentOf(text);
    assert.ok(Date.now() - started < 1000);
});

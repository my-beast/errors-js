import { test } from 'node:test';
import assert from 'node:assert/strict';
import { init } from '../src/client.js';
import { createErrorReporter } from '../src/errors.js';
import { KEY_SHAPES, markKeys } from '../src/key-shapes.js';
import { scrubText, scrubUrl, scrubValue } from '../src/node/scrub.js';
import { clientTokenFixture, keyOf, secretsFixture } from './fixtures.js';

// The examples every scrubber of the family runs (schemas/v1/fixtures/secrets.json, the service's own copy): each key is
// put together here, from its parts, so no file holds one whole.
const fixture = secretsFixture();
const filled = (text, key) => text.replace('{key}', key);

test('the patterns are the fixture’s, word for word and in its order', () => {
    assert.deepEqual(Object.entries(KEY_SHAPES), Object.entries(fixture.patterns));
});

test('every example key becomes its kind’s marker, and nothing of it is left', () => {
    for (const example of fixture.examples) {
        const key = keyOf(example.key);
        const marked = filled(example.text, `[secret:${example.kind}]`);

        assert.equal(markKeys(filled(example.text, key)), marked, example.kind);
        assert.equal(scrubText(filled(example.text, key)), marked, example.kind);
        assert.ok(!scrubText(filled(example.text, key)).includes(key.slice(-8)), example.kind);
    }
});

test('what is not a key is never called one: a commit id stays [token]', () => {
    for (const example of fixture.not_secrets) {
        assert.ok(!scrubText(filled(example.text, keyOf(example.key))).includes('[secret:'), example.what);
    }

    const commit = keyOf(fixture.not_secrets[0].key);
    assert.equal(scrubText(`deployed ${commit} to production`), 'deployed [token] to production');
});

test('a key in an address’s path is named, its query values gone as ever', () => {
    for (const example of fixture.addresses) {
        assert.equal(scrubUrl(filled(example.url, keyOf(example.key))), example.path, example.kind);
    }
});

test('a key in a host’s fact or a tag is named too', () => {
    const aws = keyOf(fixture.examples.find((example) => example.kind === 'aws').key);

    assert.deepEqual(scrubValue({ aws: { key: aws, region: 'eu-north-1' } }), { aws: { key: '[secret:aws]', region: 'eu-north-1' } });
});

test('a key in JSON right behind an address with a query leaves no page: Chrome begins a stack with the message', () => {
    const { token, public_key: publicKey } = clientTokenFixture();
    const client = init({ url: 'https://rec.example.com', key: publicKey, env: 'production', release: 'r-9', token });

    for (const example of fixture.examples) {
        const key = keyOf(example.key);
        const words = `Not saved: ${JSON.stringify({ hook: 'https://shop.example.com/hook?store=7', key })}`;
        const sent = [];
        const reporter = createErrorReporter(client, { window: { location: { pathname: '/' } }, fetch: async (url, call) => sent.push(JSON.parse(call.body)) });

        reporter.captureException(new Error(words, { cause: new Error(words) }), { kind: 'react', componentStack: `\n    at Form (${words})` });

        const { message, stack, causes, component_stack: components } = sent[0];
        assert.ok(message.includes(`[secret:${example.kind}]`), example.kind);
        for (const text of [message, stack, causes[0].stack, components]) {
            assert.ok(!text.includes(JSON.stringify(key).slice(-20, -1)), example.kind);
        }
    }
});

test('a page sends no key: its message, stack, causes, steps and tags carry the markers', () => {
    const stripe = keyOf(fixture.examples.find((example) => example.kind === 'stripe').key);
    const github = keyOf(fixture.examples.find((example) => example.kind === 'github').key);
    const { token, public_key: publicKey } = clientTokenFixture();
    const sent = [];
    const listeners = {};
    const win = {
        location: { pathname: '/checkout', href: 'https://shop.example.com/checkout' },
        addEventListener: (type, fn) => (listeners[type] = fn),
        document: { addEventListener: () => {} },
    };
    const reporter = createErrorReporter(init({ url: 'https://rec.example.com', key: publicKey, env: 'production', token }), {
        window: win,
        fetch: async (url, request) => sent.push(JSON.parse(request.body)),
    });

    reporter.install();
    reporter.addBreadcrumb(`charging with ${stripe}`, { key: stripe });
    reporter.setTag('deploy', github);
    const error = new Error(`Invalid API Key provided: ${stripe}`, { cause: new Error(`clone with ${github} failed`) });
    error.stack = `Error: Invalid API Key provided: ${stripe}\n    at pay (https://shop.example.com/app.js:10:5)`;
    listeners.error({ error });
    reporter.uninstall();

    assert.equal(sent.length, 1);
    const [body] = sent;
    assert.equal(body.message, 'Invalid API Key provided: [secret:stripe]');
    assert.ok(body.stack.startsWith('Error: Invalid API Key provided: [secret:stripe]\n'));
    assert.equal(body.causes[0].message, 'clone with [secret:github] failed');
    assert.equal(body.breadcrumbs.at(-1).message, 'charging with [secret:stripe]');
    assert.deepEqual(body.breadcrumbs.at(-1).data, { key: '[secret:stripe]' });
    assert.equal(body.tags.deploy, '[secret:github]');
    const whole = JSON.stringify(body);
    assert.ok(!whole.includes(stripe.slice(-8)) && !whole.includes(github.slice(-8)));
});

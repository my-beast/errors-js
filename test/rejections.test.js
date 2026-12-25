import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import Ajv from 'ajv';
import { join } from 'node:path';
import { init } from '../src/client.js';
import { createErrorReporter } from '../src/errors.js';
import { clientTokenFixture, readJson, schemaDir } from './fixtures.js';

const { public_key: key } = clientTokenFixture();
const schema = new Ajv({ allErrors: true, strict: false }).compile(readJson(join(schemaDir, 'browser-error.schema.json')));
const secret = `sk_${'live'}_${'4eC39HqLyjWDarjt'.repeat(2)}`;

/** A page with the reporter on, its events fired by hand; what it sent, each held against the contract. */
function page(options = {}) {
    const sent = [];
    const listeners = {};
    const win = {
        location: { pathname: '/thanks/', href: 'https://shop.example.com/thanks/?q=Virtanen' },
        addEventListener: (type, fn) => (listeners[type] = fn),
        document: { addEventListener: () => {} },
    };
    const reporter = createErrorReporter(init({ url: 'https://rec.example.com', key, env: 'production' }), {
        window: win,
        http: false,
        console: false,
        fetch: async (url, { body }) => {
            sent.push(JSON.parse(body));
            assert.ok(schema(sent.at(-1)), JSON.stringify(schema.errors));
        },
        ...options,
    });
    reporter.install();

    return { sent, reporter, reject: (reason) => listeners.unhandledrejection({ reason }), error: (event) => listeners.error(event) };
}

const said = ({ reason_type, stack_from, react_outcome }) => [reason_type, stack_from, react_outcome];

test('the number 0, the text "0" and Error("0") are three reports, each saying what the promise was rejected with', () => {
    const { sent, reject } = page();

    reject(0);
    reject('0');
    reject(new Error('0'));

    assert.deepEqual(sent.map((body) => [body.kind, body.name, body.message]), Array(3).fill(['unhandledrejection', 'Error', '0']));
    assert.deepEqual(sent.map(said), [['number', 'capture', undefined], ['string', 'capture', undefined], ['error', 'reason', undefined]]);
    // The first two carry a stack this SDK made where it noticed them; the third its own.
    assert.match(sent[0].stack, /errors\.js/);
    assert.match(sent[2].stack.split('\n')[1], /rejections\.test\.js/);

    // Again within 5 minutes, each is a repeat of its own.
    reject(0);
    reject('0');
    assert.equal(sent.length, 3);
});

test('whatever a promise is rejected with is named by its kind, and its words are as they were', () => {
    class Virtanen {
        constructor() {
            this.code = 1;
        }
    }
    const noStack = new Error('Lost');
    noStack.stack = undefined;
    const cases = [
        [0, 'number', '0'],
        [-0, 'number', '0'],
        [12.5, 'number', '12.5'],
        // No number JSON has: until now each of the three read "null".
        [NaN, 'number', 'NaN'],
        [Infinity, 'number', 'Infinity'],
        [-Infinity, 'number', '-Infinity'],
        ['0', 'string', '0'],
        ['Failed to fetch', 'string', 'Failed to fetch'],
        ['', 'empty', 'Unknown error'],
        [' ', 'string', ' '],
        [null, 'null', 'null'],
        [undefined, 'undefined', 'undefined'],
        [true, 'boolean', 'true'],
        [false, 'boolean', 'false'],
        [10n, 'bigint', '10'],
        [Symbol('stop'), 'symbol', 'Symbol(stop)'],
        [{ code: 1 }, 'object', '{"code":1}'],
        [[1, 2], 'object', '[1,2]'],
        // A class's name is the app's, or a person's: not said.
        [new Virtanen(), 'object', '{"code":1}'],
        [() => 1, 'function', '() => 1'],
        // An Error of another frame is none of this page's.
        [vm.runInNewContext('new Error("0")'), 'object', '{}'],
    ];

    for (const [value, type, message] of cases) {
        const { sent, reject } = page();
        reject(value);

        assert.equal(sent.length, 1, type);
        assert.deepEqual([...said(sent[0]), sent[0].name, sent[0].message], [type, 'capture', undefined, 'Error', message]);
    }

    for (const [error, name, from] of [[new TypeError('x'), 'TypeError', 'reason'], [new DOMException('Aborted', 'AbortError'), 'AbortError', 'reason'], [noStack, 'Error', undefined]]) {
        const { sent, reject } = page();
        reject(error);

        assert.deepEqual([...said(sent[0]), sent[0].name], ['error', from, undefined, name]);
        assert.equal(sent[0].stack === null, from === undefined, 'Nothing is said of a stack that is not there.');
    }
});

test('what was reported or thrown says the same of itself, and an event without its error says no kind', () => {
    const { sent, reporter, error } = page();

    reporter.captureException('Import failed');
    reporter.captureException(new Error('Import failed at last'));
    reporter.captureMessage('Import finished with gaps');
    error({ error: 'thrown as a text' });
    error({ error: new RangeError('Out of range') });
    // A script of another origin, or `throw 0`: the browser hands over words alone.
    error({ error: null, message: 'Uncaught 0' });
    error({ error: 0, message: 'Uncaught 0 again' });
    error({ message: '' });

    assert.deepEqual(sent.map((body) => [body.kind, body.message, ...said(body)]), [
        ['manual', 'Import failed', 'string', 'capture', undefined],
        ['manual', 'Import failed at last', 'error', 'reason', undefined],
        ['message', 'Import finished with gaps', undefined, undefined, undefined],
        ['error', 'thrown as a text', 'string', 'capture', undefined],
        ['error', 'Out of range', 'error', 'reason', undefined],
        ['error', 'Uncaught 0', undefined, 'capture', undefined],
        ['error', 'Uncaught 0 again', undefined, 'capture', undefined],
    ]);
    assert.ok(!('reason_type' in sent[2]) && !('stack_from' in sent[2]));
    assert.ok(!('reason_type' in sent[5]));
});

test('what became of an error of React\'s is said when React says it, and never else', () => {
    const { sent, reporter } = page();
    const options = reporter.reactRootOptions();

    // A recoverable error is one React mended itself: it is not asked for.
    assert.deepEqual(Object.keys(options), ['onUncaughtError', 'onCaughtError']);
    options.onUncaughtError(new Error('Broke the app'), { componentStack: '\n    at Show' });
    options.onCaughtError(new Error('Broke a part'), { componentStack: '\n    at Show' });
    options.onCaughtError('0', {});
    // An error boundary of the app's own reports it by itself: what React made of it is not known here.
    reporter.captureException(new Error('Told by the app'), { kind: 'react', componentStack: '\n    at Show' });
    reporter.captureException(new Error('Told by the app too'), { kind: 'react', react_outcome: 'caught', outcome: 'caught' });

    assert.deepEqual(sent.map((body) => [body.kind, body.message, ...said(body)]), [
        ['react', 'Broke the app', 'error', 'reason', 'uncaught'],
        ['react', 'Broke a part', 'error', 'reason', 'caught'],
        ['react', '0', 'string', 'capture', 'caught'],
        ['react', 'Told by the app', 'error', 'reason', undefined],
        ['react', 'Told by the app too', 'error', 'reason', undefined],
    ]);
    assert.ok(!('react_outcome' in sent[3]));
});

test('nothing of a value is in what is said of it: a key, a name, an address', () => {
    const words = new Set(['string', 'object', 'symbol', 'capture', 'function']);
    const person = Object.assign(Object.create({ constructor: { name: 'Virtanen' } }), { name: 'Virtanen', reason_type: 'maija@example.com', stack: 'maija@example.com' });
    Object.defineProperty(person, Symbol.toStringTag, { value: 'maija@example.com' });

    for (const value of [`Paid with ${secret}`, { key: secret }, person, Symbol(secret), function Virtanen() {}]) {
        const { sent, reject } = page();
        reject(value);

        assert.ok(said(sent[0]).filter(Boolean).every((word) => words.has(word)), JSON.stringify(said(sent[0])));
        assert.ok(!JSON.stringify(sent[0]).includes(secret), 'A key leaves as its kind, in the message and in the stack made of it.');
    }

    const { sent, reject } = page();
    reject(`Paid with ${secret}`);
    assert.equal(sent[0].message, 'Paid with [secret:stripe]');
});

test('a service that does not know the new words is sent all it was sent before', () => {
    const { sent, reject } = page({ currentPage: () => 'Property/Show', release: 'r-9' });
    reject(new TypeError('Load failed'));

    const { reason_type, stack_from, ...before } = sent[0];
    assert.deepEqual([reason_type, stack_from], ['error', 'reason']);
    assert.deepEqual(Object.keys(before), ['event_id', 'name', 'message', 'kind', 'url', 'stack', 'component', 'component_stack', 'breadcrumbs', 'release', 'env']);
    assert.deepEqual([before.name, before.message, before.kind, before.url, before.component, before.release], ['TypeError', 'Load failed', 'unhandledrejection', '/thanks/', 'Property/Show', 'r-9']);
});

/** What a browser rejects with by itself where no script stands on the stack: the stack is the error's first line alone. */
const native = (Kind, message, stack = `${Kind.name}: ${message}`) => Object.assign(new Kind(message), { stack });

test('a stack that names no place is not called the error\'s own', () => {
    for (const error of [
        native(TypeError, 'Failed to fetch dynamically imported module: https://shop.example.com/assets/Orders-3fA9xQ1z.js'),
        native(SyntaxError, 'The string did not match the expected pattern.', 'json@[native code]'),
        // A word may end as a place does.
        native(Error, 'Timed out @ 10:30:45'),
        native(Error, 'Refused\n    at https://shop.example.com/pay:3:4'),
    ]) {
        const { sent, reject } = page();
        reject(error);

        assert.deepEqual(said(sent[0]), ['error', undefined, undefined], sent[0].stack);
        assert.equal(sent[0].stack, error.stack, 'The stack is sent as it is.');
    }

    // One place is enough, however the browser writes it.
    for (const stack of ['Error: x\n    at Array.map (<anonymous>)\n    at async save (https://shop.example.com/a.js:1:42)', 'Error: x\n    at https://shop.example.com/a.js:1:42', 'save@https://shop.example.com/a.js:1:42', '@https://shop.example.com/a.js:1:42\n[native code]']) {
        const { sent, reject } = page();
        reject(native(Error, 'x', stack));

        assert.deepEqual(said(sent[0]), ['error', 'reason', undefined], stack);
    }
});

test('an error a boundary caught, and none caught a minute later, is told as both; a report of the app\'s own of it is a repeat', () => {
    let time = Date.parse('2026-12-24T10:00:00Z');
    const { sent, reporter } = page({ now: () => time });
    const { onCaughtError, onUncaughtError } = reporter.reactRootOptions();
    const error = new Error('Cannot read the total');
    const info = { componentStack: '\n    at Receipt' };

    onCaughtError(error, info);
    onCaughtError(error, info);
    // The app's own boundary tells of the same failure, once React has.
    reporter.captureException(error, { kind: 'react', ...info });
    time += 60_000;
    onUncaughtError(error, info); // the whole app went from the screen
    onUncaughtError(error, info);
    onCaughtError(error, info);

    assert.deepEqual(sent.map((body) => [body.react_outcome, body.component_stack]), [['caught', '\n    at Receipt'], ['uncaught', '\n    at Receipt']]);

    // The other way about: what the app told of first is not told again when React does.
    const other = page();
    other.reporter.captureException(error, { kind: 'react', ...info });
    other.reporter.reactRootOptions().onCaughtError(error, info);
    other.reporter.reactRootOptions().onUncaughtError(error, info);
    assert.deepEqual(other.sent.map((body) => body.react_outcome), [undefined]);

    // Five minutes on, each is news again.
    time += 5 * 60_000;
    onCaughtError(error, info);
    assert.equal(sent.length, 3);
});

test('no text is cut through a letter: half of one is JSON that a service in PHP reads nothing of', () => {
    const bodies = [];
    const listeners = {};
    const win = { location: { pathname: '/', href: 'https://shop.example.com/' }, addEventListener: (type, fn) => (listeners[type] = fn), document: { addEventListener: () => {} } };
    const reporter = createErrorReporter(init({ url: 'https://rec.example.com', key, env: 'production' }), { window: win, http: false, console: false, currentPage: () => `${'n'.repeat(199)}😀`, tags: { feed: `${'t'.repeat(199)}😀` }, fetch: async (url, { body }) => bodies.push(body) });
    reporter.install();
    reporter.addBreadcrumb(`${'c'.repeat(199)}😀`, { step: `${'d'.repeat(99)}😀` });
    const cause = new Error(`a${'😀'.repeat(2500)}`);
    listeners.unhandledrejection({ reason: Object.assign(new Error(`a${'😀'.repeat(2500)}`, { cause }), { name: `${'N'.repeat(199)}😀` }) });
    // Halves of the app's own, whole ones beside them, and a text that only looks like one.
    listeners.unhandledrejection({ reason: 'One \ud83d, two \ude00\ud83d, whole 😀, and \\ud83d' });

    // Written out, a half is `\ud83d`; a backslash of the text's own is two.
    for (const body of bodies) assert.doesNotMatch(body.replace(/\\\\/g, ''), /\\u[dD][89a-fA-F]/);
    const [cut, own] = bodies.map((body) => JSON.parse(body));
    assert.deepEqual([cut.message.length, cut.name.length, cut.component.length, cut.tags.feed.length, cut.breadcrumbs[0].message.length, cut.breadcrumbs[0].data.step.length, cut.causes[0].message.length], [1999, 199, 199, 199, 199, 99, 1999]);
    assert.equal(cut.message, `a${'😀'.repeat(999)}`);
    assert.equal(own.message, 'One , two , whole 😀, and \\ud83d');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import Ajv from 'ajv';
import { join } from 'node:path';
import { browserReports, kindsOf, pageOf, placeOf, wordsOf } from '../src/browser-reports.js';
import { init } from '../src/client.js';
import { createErrorReporter } from '../src/errors.js';
import { wrapperFile } from '../src/instrument.js';
import { clientTokenFixture, keyOf, readJson, schemaDir, secretsFixture } from './fixtures.js';

const { token, public_key: key } = clientTokenFixture();
// The one format the two schemas name is not what these tests are about.
const ajv = new Ajv({ allErrors: true, strict: false, formats: { 'date-time': true } });
const schema = ajv.compile(readJson(join(schemaDir, 'browser-reports.schema.json')));
const relayed = ajv.compile(readJson(join(schemaDir, 'relayed-browser-reports.schema.json')));

const ORIGIN = 'https://app.example.com';
const PAGE = `${ORIGIN}/orders/77?q=Virtanen#pay`;

// What Chrome 158 really hands a page (a scratch page, 10.12.2026): the shapes below are its own.
const INLINE = { effectiveDirective: 'script-src-elem', blockedURL: 'inline', sourceFile: `${ORIGIN}/orders/77`, lineNumber: 3, columnNumber: 9, documentURL: PAGE, sample: '', disposition: 'enforce', originalPolicy: "script-src 'self'", referrer: '' };
const OTHER = { effectiveDirective: 'script-src-elem', blockedURL: 'https://cdn.example.net/widget.js?session=abc123', sourceFile: null, lineNumber: null, columnNumber: null, documentURL: PAGE, sample: '', disposition: 'enforce', originalPolicy: "script-src 'self'", referrer: '' };
const SYNC_XHR = {
    id: 'XMLHttpRequestSynchronousInNonWorkerOutsideBeforeUnload',
    message: "Synchronous `XMLHttpRequest` on the main thread is deprecated because of its detrimental effects to the end user's experience. For more help, check https://xhr.spec.whatwg.org/.",
    sourceFile: `${ORIGIN}/assets/app.js`,
    lineNumber: 16,
    columnNumber: 41,
    anticipatedRemoval: null,
};
const VIBRATE = {
    id: 'NavigatorVibrate',
    message: "Blocked call to navigator.vibrate because user hasn't tapped on the frame or any embedded frame yet: https://www.chromestatus.com/feature/5644273861001216.",
    sourceFile: `${ORIGIN}/assets/app.js`,
    lineNumber: 22,
    columnNumber: 61,
};

const report = (type, body, url = PAGE) => ({ type, url, body });
/** The document's event for the same violation an observer's report tells of. */
const eventOf = (body) => ({ effectiveDirective: body.effectiveDirective, violatedDirective: body.effectiveDirective, blockedURI: body.blockedURL, sourceFile: body.sourceFile ?? '', disposition: body.disposition, documentURI: body.documentURL, sample: '', lineNumber: body.lineNumber ?? 0 });

/** One page load: listeners kept and fired by hand, an observer the test feeds, timers the test runs. */
function page({ observer = true, href = PAGE } = {}) {
    const listeners = {};
    const docListeners = {};
    const add = (map) => (type, fn) => (map[type] = [...(map[type] ?? []), fn]);
    const remove = (map) => (type, fn) => (map[type] = (map[type] ?? []).filter((known) => known !== fn));
    const win = {
        observers: [],
        timers: [],
        location: { href, pathname: new URL(href).pathname },
        navigator: { onLine: true },
        addEventListener: add(listeners),
        removeEventListener: remove(listeners),
        fire: (type, event = {}) => (listeners[type] ?? []).forEach((fn) => fn({ type, ...event })),
        listens: (type) => (listeners[type] ?? []).length > 0,
        document: {
            visibilityState: 'visible',
            addEventListener: add(docListeners),
            removeEventListener: remove(docListeners),
            fire: (type, event = {}) => (docListeners[type] ?? []).forEach((fn) => fn({ type, ...event })),
            listens: (type) => (docListeners[type] ?? []).length > 0,
        },
        /** Runs the timer that waits, as its time comes; says how long it waited. */
        tick() {
            const next = win.timers.find((timer) => !timer.done);
            if (!next) return null;
            next.done = true;
            next.fn();

            return next.ms;
        },
        waiting: () => win.timers.filter((timer) => !timer.done).length,
    };

    if (observer) {
        win.ReportingObserver = class {
            constructor(callback, options) {
                this.callback = callback;
                this.options = options;
                this.observing = false;
                win.observers.push(this);
            }

            observe() {
                this.observing = true;
            }

            disconnect() {
                this.observing = false;
            }
        };
    }

    /** The browser hands the observer reports. */
    win.hand = (...reports) => win.observers.filter((one) => one.observing).forEach((one) => one.callback(reports, one));

    return win;
}

function load({ win = page(), config = {}, ...options } = {}) {
    const sent = [];
    const client = init({ url: 'https://errors.example.com/errors', key, env: 'production', release: 'r-12', token, ...config });
    const reporter = createErrorReporter(client, {
        window: win,
        fetch: async (url, init) => sent.push({ url, init, body: JSON.parse(init.body) }),
        http: false,
        console: false,
        setTimeout: (fn, ms) => win.timers.push({ fn, ms, done: false }),
        clearTimeout: (id) => {
            if (win.timers[id - 1]) win.timers[id - 1].done = true;
        },
        ...options,
    });
    reporter.install();

    return { win, sent, reporter, client };
}

const entries = (sent) => sent.flatMap((post) => post.body.reports);

test('an address leaves as its origin, its scheme or the browser\'s own word', () => {
    assert.equal(placeOf('https://cdn.example.net/widget.js?session=abc123#x', ORIGIN), 'https://cdn.example.net');
    assert.equal(placeOf('HTTPS://CDN.Example.NET:443/a', ORIGIN), 'https://cdn.example.net');
    assert.equal(placeOf('http://127.0.0.1:8283/other.js?session=abc123', ORIGIN), 'http://127.0.0.1:8283');
    assert.equal(placeOf('http://[::1]:8080/x', ORIGIN), 'http://[::1]:8080');
    assert.equal(placeOf('wss://live.example.net/socket?token=1', ORIGIN), 'wss://live.example.net');
    assert.equal(placeOf('https://user:secret@cdn.example.net/a', ORIGIN), 'https://cdn.example.net');
    // The page's own origin is `self`, whatever the path.
    assert.equal(placeOf(`${ORIGIN}/assets/app.js?v=3`, ORIGIN), 'self');
    assert.equal(placeOf(`${ORIGIN}/orders/77`, ORIGIN), 'self');
    // What has no address: the browser's word.
    for (const word of ['inline', 'eval', 'wasm-eval', 'trusted-types-policy', 'trusted-types-sink', 'self']) assert.equal(placeOf(word, ORIGIN), word);
    assert.equal(placeOf('INLINE', ORIGIN), 'inline');
    // Chrome names a scheme alone; WebKit gives the whole address. Both leave as the scheme.
    assert.equal(placeOf('data', ORIGIN), 'data:');
    assert.equal(placeOf('data:image/gif;base64,R0lGODlhAQABAAAAACw=', ORIGIN), 'data:');
    assert.equal(placeOf('blob:https://app.example.com/0b1c2d3e', ORIGIN), 'blob:');
    assert.equal(placeOf('chrome-extension', ORIGIN), 'chrome-extension:');
    assert.equal(placeOf('chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/inject.js', ORIGIN), 'chrome-extension:');
    assert.equal(placeOf('moz-extension://0f1e2d3c-aaaa-bbbb-cccc-000000000000/x.js', ORIGIN), 'moz-extension:');
    // Nothing readable: nothing.
    for (const nothing of [null, undefined, '', '   ', 42, 'not an address', '//cdn.example.net/x', 'https://']) assert.equal(placeOf(nothing, ORIGIN), null);
});

test('a document leaves as its path, an id in it as a star', () => {
    assert.equal(pageOf(PAGE), '/orders/*');
    assert.equal(pageOf('https://app.example.com/'), '/');
    assert.equal(pageOf('https://app.example.com/pricing?plan=team#faq'), '/pricing');
    assert.equal(pageOf('/accounts/0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b/invoices/2026-0042', ORIGIN), '/accounts/*/invoices/2026-0042');
    assert.equal(pageOf('/files/01JEXAMPLEULID000000000000', ORIGIN), '/files/*');
    assert.equal(pageOf('/commits/9f8e7d6c5b4a', ORIGIN), '/commits/*');
    assert.equal(pageOf('/reset/Zm9vYmFyMTIzNDU2Nzg5MGFiY2RlZg', ORIGIN), '/reset/*');
    assert.equal(pageOf('/people/anna%40example.com/edit', ORIGIN), '/people/*/edit');
    // Words stay: a slug, a short hash of letters alone, a year in a name.
    assert.equal(pageOf('/blog/how-we-ship/deadbeef', ORIGIN), '/blog/how-we-ship/deadbeef');
    assert.equal(pageOf('/docs/v2/getting-started', ORIGIN), '/docs/v2/getting-started');
    // A key in a path is an id too. The example is put together here: no file holds it whole.
    const aws = keyOf(secretsFixture().examples.find((example) => example.kind === 'aws').key);
    assert.equal(pageOf(`/keys/${aws}/rotate`, ORIGIN), '/keys/*/rotate');
    // Never longer than the contract takes, and always a path.
    assert.equal(pageOf(`/${'a'.repeat(400)}`, ORIGIN).length, 200);
    assert.equal(pageOf('http://[bad', 'also bad'), '/');
    assert.match(pageOf(PAGE), /^\/[^?#]*$/);
});

test('the browser\'s words keep their documentation and lose every other path and query', () => {
    assert.equal(wordsOf(SYNC_XHR.message), SYNC_XHR.message);
    assert.equal(wordsOf(VIBRATE.message), VIBRATE.message);
    assert.equal(
        wordsOf('A parser-blocking, cross site script, https://ads.example.net/t/777/tag.js?uid=anna&k=1, is invoked via document.write. See https://www.chromestatus.com/feature/5718547946799104?x=1 for more.'),
        'A parser-blocking, cross site script, https://ads.example.net/…, is invoked via document.write. See https://www.chromestatus.com/feature/5718547946799104 for more.',
    );
    assert.equal(wordsOf('Loaded from https://cdn.example.net and from https://cdn.example.net/ (twice).'), 'Loaded from https://cdn.example.net and from https://cdn.example.net/ (twice).');
    assert.equal(wordsOf('An image, data:image/png;base64,iVBORw0KGgo=, was resized.'), 'An image, data:…, was resized.');
    assert.equal(wordsOf('  Two\n lines\tand   spaces '), 'Two lines and spaces');
    assert.equal(wordsOf('x'.repeat(900)).length, 500);
    assert.equal(wordsOf(null), '');
    // Said again of what was cut already: the same words.
    const cut = wordsOf('See https://ads.example.net/t/777/tag.js?uid=anna.');
    assert.equal(wordsOf(cut), cut);
});

test('which kinds the host asked for', () => {
    assert.deepEqual(kindsOf(true), ['policy', 'deprecation', 'intervention']);
    assert.deepEqual(kindsOf(['intervention', 'policy', 'crash']), ['policy', 'intervention']);
    for (const none of [false, undefined, null, 'policy', 1, {}, []]) assert.deepEqual(kindsOf(none), []);
});

test('off unless asked: nothing listens, no observer is made and nothing is sent', () => {
    const { win, sent } = load();

    assert.equal(win.document.listens('securitypolicyviolation'), false);
    assert.equal(win.listens('pagehide'), false);
    assert.equal(win.observers.length, 0);

    win.document.fire('securitypolicyviolation', eventOf(OTHER));
    win.hand(report('csp-violation', INLINE), report('deprecation', SYNC_XHR));
    win.fire('pagehide');
    while (win.tick() !== null);

    assert.deepEqual(sent, []);
    assert.equal(win.timers.length, 0);
});

test('what Chrome hands the observer goes out as one post of numbers, two seconds later', () => {
    const { win, sent } = load({ browserReports: true });

    assert.deepEqual(win.observers[0].options, { types: ['csp-violation', 'deprecation', 'intervention'], buffered: true });
    win.hand(report('csp-violation', INLINE), report('csp-violation', OTHER), report('deprecation', SYNC_XHR), report('intervention', VIBRATE));
    assert.deepEqual(sent, []);
    assert.equal(win.tick(), 2000);

    assert.equal(sent.length, 1);
    const { url, init, body } = sent[0];
    assert.match(url, /^https:\/\/errors\.example\.com\/errors\/v1\/browser-reports\?key=pk_[a-z0-9]{24}&t=/);
    assert.deepEqual([init.method, init.keepalive, init.credentials, init.headers['Content-Type']], ['POST', true, 'omit', 'text/plain;charset=UTF-8']);
    assert.ok(schema(body), JSON.stringify(schema.errors));
    assert.match(body.id, /^[0-9a-f-]{36}$/);
    assert.deepEqual({ ...body, id: null }, {
        id: null,
        release: 'r-12',
        env: 'production',
        page: '/orders/*',
        reports: [
            { kind: 'policy', name: 'script-src-elem', blocked: 'inline', source: 'self', count: 1 },
            { kind: 'policy', name: 'script-src-elem', blocked: 'https://cdn.example.net', source: null, count: 1 },
            { kind: 'deprecation', name: SYNC_XHR.id, words: SYNC_XHR.message, source: 'self', removal: null, count: 1 },
            { kind: 'intervention', name: VIBRATE.id, words: VIBRATE.message, source: 'self', count: 1 },
        ],
    });

    // Nothing of what the browser said beyond that: no query, no sample, no policy, no line.
    const text = JSON.stringify(body);
    for (const never of ['Virtanen', 'session=abc123', 'widget.js', "script-src 'self'", 'lineNumber', '"sample"', 'referrer', '/orders/77']) assert.equal(text.includes(never), false, never);

    // And a host that passes it on wraps it as it came.
    assert.ok(relayed({ posts: [{ post: body, received_at: '2026-12-10T10:21:00.000+00:00', environment: 'production' }] }), JSON.stringify(relayed.errors));
    assert.equal(relayed({ posts: [{ post: { ...body, id: undefined }, received_at: '2026-12-10T10:21:00.000+00:00', environment: 'production' }] }), false);
});

test('a violation the event and the observer both tell of is counted once', () => {
    const { win, sent } = load({ browserReports: true });
    const late = { ...OTHER, blockedURL: 'https://cdn.example.net/late.js?user=anna', sourceFile: `${ORIGIN}/assets/app.js`, lineNumber: 20 };

    // Before the SDK ran: the observer alone knows (buffered). After: both tell, the event first.
    win.hand(report('csp-violation', OTHER));
    win.document.fire('securitypolicyviolation', eventOf(late));
    win.hand(report('csp-violation', late));
    win.document.fire('securitypolicyviolation', eventOf(late));
    win.hand(report('csp-violation', late));
    win.tick();

    assert.deepEqual(entries(sent), [
        { kind: 'policy', name: 'script-src-elem', blocked: 'https://cdn.example.net', source: null, count: 1 },
        { kind: 'policy', name: 'script-src-elem', blocked: 'https://cdn.example.net', source: 'self', count: 2 },
    ]);
});

test('a post that left between the event and the observer\'s report is not followed by a second count', () => {
    const { win, sent } = load({ browserReports: true });

    win.document.fire('securitypolicyviolation', eventOf(OTHER));
    win.tick();
    win.hand(report('csp-violation', OTHER));
    win.fire('pagehide');

    assert.deepEqual(entries(sent).map((entry) => entry.count), [1]);
});

test('a browser with no observer is heard by the document\'s event alone', () => {
    const { win, sent } = load({ win: page({ observer: false }), browserReports: true });

    assert.equal(win.document.listens('securitypolicyviolation'), true);
    // WebKit gives an extension's whole address; a report-only policy says so.
    win.document.fire('securitypolicyviolation', { ...eventOf(OTHER), blockedURI: 'safari-web-extension://0f1e2d3c/inject.js', sourceFile: `${ORIGIN}/assets/app.js` });
    win.document.fire('securitypolicyviolation', { ...eventOf(INLINE), disposition: 'report' });
    win.document.fire('securitypolicyviolation', { ...eventOf(INLINE), disposition: 'report' });
    win.tick();

    assert.deepEqual(entries(sent), [
        { kind: 'policy', name: 'script-src-elem', blocked: 'safari-web-extension:', source: 'self', count: 1 },
        { kind: 'policy', name: 'script-src-elem', blocked: 'inline', source: 'self', report_only: true, count: 2 },
    ]);
    assert.ok(schema(sent[0].body), JSON.stringify(schema.errors));
});

test('what an extension\'s script in the page did names the extension as its source', () => {
    const { win, sent } = load({ browserReports: true });

    // Chromium 153 with a real extension (10.12.2026): the source is the scheme alone.
    win.hand(report('csp-violation', { ...OTHER, blockedURL: 'https://tracker.example.org/from-main.js', sourceFile: 'chrome-extension', lineNumber: 2 }), report('csp-violation', { ...INLINE, sourceFile: 'chrome-extension' }));
    win.tick();

    assert.deepEqual(entries(sent), [
        { kind: 'policy', name: 'script-src-elem', blocked: 'https://tracker.example.org', source: 'chrome-extension:', count: 1 },
        { kind: 'policy', name: 'script-src-elem', blocked: 'inline', source: 'chrome-extension:', count: 1 },
    ]);
    assert.ok(schema(sent[0].body), JSON.stringify(schema.errors));
});

test('repeats are folded, a later post holds only what came since, and the posts go ever further apart', () => {
    const { win, sent } = load({ browserReports: true });

    for (let i = 0; i < 40; i++) win.hand(report('deprecation', SYNC_XHR));
    assert.equal(win.waiting(), 1);
    assert.equal(win.tick(), 2000);
    assert.deepEqual(entries(sent).map((entry) => entry.count), [40]);

    // Nothing new: no timer, no post.
    assert.equal(win.waiting(), 0);

    win.hand(report('deprecation', SYNC_XHR), report('deprecation', SYNC_XHR), report('intervention', VIBRATE));
    assert.equal(win.tick(), 30000);
    assert.deepEqual(sent[1].body.reports.map((entry) => [entry.kind, entry.count]), [['deprecation', 2], ['intervention', 1]]);
    assert.notEqual(sent[1].body.id, sent[0].body.id);

    const waits = [];
    for (let i = 0; i < 6; i++) {
        win.hand(report('intervention', VIBRATE));
        waits.push(win.tick());
    }
    assert.deepEqual(waits, [60000, 120000, 300000, 600000, 600000, 600000]);
});

test('a page open all day posts so many times by its timer, and once more as it is left', () => {
    const { win, sent } = load({ browserReports: true });

    for (let i = 0; i < 40; i++) {
        win.hand(report('intervention', VIBRATE));
        win.tick();
    }
    assert.equal(sent.length, 30);
    assert.equal(win.waiting(), 0);

    win.fire('pagehide');
    assert.equal(sent.length, 31);
    assert.equal(entries(sent).reduce((sum, entry) => sum + entry.count, 0), 40);
});

test('what waits goes as the page is left or put away, and not when it only comes back', () => {
    const { win, sent } = load({ browserReports: true });

    win.hand(report('csp-violation', INLINE));
    win.document.visibilityState = 'visible';
    win.document.fire('visibilitychange');
    assert.equal(sent.length, 0);

    win.document.visibilityState = 'hidden';
    win.document.fire('visibilitychange');
    assert.equal(sent.length, 1);
    // The timer that waited is taken back: the same numbers never go twice.
    assert.equal(win.waiting(), 0);

    win.hand(report('csp-violation', INLINE));
    win.fire('pagehide');
    assert.deepEqual(entries(sent).map((entry) => entry.count), [1, 1]);
});

test('each page of an app that changes its address without loading gets a post of its own', () => {
    const { win, sent } = load({ browserReports: true });

    win.hand(report('csp-violation', INLINE));
    win.hand(report('csp-violation', { ...INLINE, documentURL: `${ORIGIN}/orders/78/items?tab=2` }, `${ORIGIN}/orders/78/items?tab=2`));
    win.hand(report('csp-violation', { ...INLINE, documentURL: `${ORIGIN}/settings` }));
    win.hand(report('deprecation', SYNC_XHR, `${ORIGIN}/settings#team`));
    win.tick();

    assert.deepEqual(sent.map((post) => [post.body.page, post.body.reports.map((entry) => entry.count)]), [['/orders/*', [1]], ['/orders/*/items', [1]], ['/settings', [1, 1]]]);
    sent.forEach((post) => assert.ok(schema(post.body), JSON.stringify(schema.errors)));
});

test('the SDK\'s own blocked call is not reported: posting it would only be blocked again', () => {
    const { win, sent } = load({ browserReports: true });

    win.hand(report('csp-violation', { ...OTHER, effectiveDirective: 'connect-src', blockedURL: 'https://errors.example.com/errors/v1/browser-reports?key=pk&t=x' }));
    win.document.fire('securitypolicyviolation', eventOf({ ...OTHER, effectiveDirective: 'connect-src', blockedURL: 'https://errors.example.com/errors/v1/browser-errors' }));
    assert.equal(win.waiting(), 0);

    // Another address of the same host is the page's own business.
    win.hand(report('csp-violation', { ...OTHER, effectiveDirective: 'connect-src', blockedURL: 'https://errors.example.com/status' }));
    win.tick();
    assert.deepEqual(entries(sent), [{ kind: 'policy', name: 'connect-src', blocked: 'https://errors.example.com', source: null, count: 1 }]);
});

test('a call that crosses the SDK\'s own fetch or XMLHttpRequest wrapper has no caller the browser can name', () => {
    // The file the wrappers are in, as an engine prints it in a stack: here this package's own source.
    const own = wrapperFile();
    assert.match(own, /^file:\/\/.*\/src\/instrument\.js$/);

    // Chrome 158, the lab's page (10.12.2026): a synchronous request made by the page's code is reported with the
    // wrapper's file as its source, since the wrapper is what called the browser. With the calls wrapped (`http`,
    // on unless switched off) that file says nothing about whose code it was, so nothing is said.
    const { win, sent } = load({ browserReports: true, http: true });
    win.hand(
        report('deprecation', { ...SYNC_XHR, sourceFile: own, lineNumber: 162 }),
        report('csp-violation', { ...OTHER, effectiveDirective: 'connect-src', blockedURL: 'https://api.example.org/v1/orders?id=7', sourceFile: own, lineNumber: 101 }),
        // What does not go through a wrapper keeps the browser's word: an image the same file asked for, a call of another file.
        report('csp-violation', { ...OTHER, effectiveDirective: 'img-src', blockedURL: 'https://images.example.net/a.png', sourceFile: own }),
        report('csp-violation', { ...OTHER, effectiveDirective: 'connect-src', blockedURL: 'https://api.example.org/v1/orders', sourceFile: 'https://widgets.example.org/w.js' }),
        report('intervention', { ...VIBRATE, sourceFile: own }),
    );
    win.tick();

    assert.deepEqual(entries(sent), [
        { kind: 'deprecation', name: SYNC_XHR.id, words: SYNC_XHR.message, source: null, removal: null, count: 1 },
        { kind: 'policy', name: 'connect-src', blocked: 'https://api.example.org', source: null, count: 1 },
        { kind: 'policy', name: 'img-src', blocked: 'https://images.example.net', source: 'file:', count: 1 },
        { kind: 'policy', name: 'connect-src', blocked: 'https://api.example.org', source: 'https://widgets.example.org', count: 1 },
        { kind: 'intervention', name: VIBRATE.id, words: VIBRATE.message, source: 'file:', count: 1 },
    ]);
    assert.ok(schema(sent[0].body), JSON.stringify(schema.errors));

    // With the calls left alone (`http: false`) the browser names the caller itself, and its word stands.
    const plain = load({ browserReports: true, http: false });
    plain.win.hand(report('deprecation', { ...SYNC_XHR, sourceFile: own }));
    plain.win.tick();
    assert.deepEqual(entries(plain.sent), [{ kind: 'deprecation', name: SYNC_XHR.id, words: SYNC_XHR.message, source: 'file:', removal: null, count: 1 }]);
});

test('a list of kinds takes only those', () => {
    const { win, sent } = load({ browserReports: ['deprecation'] });

    assert.equal(win.document.listens('securitypolicyviolation'), false);
    assert.deepEqual(win.observers[0].options.types, ['deprecation']);
    // A browser that hands over more than was asked for is not believed.
    win.hand(report('csp-violation', INLINE), report('intervention', VIBRATE), report('deprecation', { ...SYNC_XHR, anticipatedRemoval: new Date('2027-03-01T00:00:00Z') }));
    win.tick();

    assert.deepEqual(entries(sent), [{ kind: 'deprecation', name: SYNC_XHR.id, words: SYNC_XHR.message, source: 'self', removal: '2027-03-01', count: 1 }]);
    assert.ok(schema(sent[0].body), JSON.stringify(schema.errors));
});

test('the host\'s server can ask for it, and the page\'s own option has the last word', () => {
    const asked = load({ config: { browser_reports: true } });
    assert.equal(asked.client.browserReports, true);
    assert.equal(asked.win.observers.length, 1);

    const refused = load({ config: { browser_reports: true }, browserReports: false });
    assert.equal(refused.win.observers.length, 0);
    assert.equal(refused.win.document.listens('securitypolicyviolation'), false);

    // Anything but true in the config is no.
    for (const no of [undefined, 'true', 1, null]) assert.equal(load({ config: { browser_reports: no } }).win.observers.length, 0);
});

test('one post holds fifty kinds of report, the rest follow, and a page load keeps two hundred', () => {
    const { win, sent } = load({ browserReports: true });

    for (let i = 0; i < 230; i++) win.hand(report('csp-violation', { ...OTHER, blockedURL: `https://cdn-${i}.example.net/x.js` }));
    while (win.tick() !== null);

    assert.deepEqual(sent.map((post) => post.body.reports.length), [50, 50, 50, 50]);
    sent.forEach((post) => assert.ok(schema(post.body), JSON.stringify(schema.errors)));
    assert.equal(new Set(entries(sent).map((entry) => entry.blocked)).size, 200);
});

test('what reads as nothing is dropped, and nothing here ever throws', () => {
    const { win, sent } = load({ browserReports: true });

    win.hand(
        null,
        {},
        report('crash', { reason: 'oom' }),
        report('csp-violation', null),
        report('csp-violation', { ...INLINE, effectiveDirective: 'Not A Directive' }),
        report('deprecation', { id: 'has spaces', message: 'x' }),
        report('deprecation', { id: 'NoWords', message: '   ' }),
        report('intervention', { id: 'Fine', message: 'Kept.', sourceFile: 'http://[bad' }),
        report('csp-violation', { ...INLINE, blockedURL: 'not an address at all' }, 'http://[bad'),
    );
    win.document.fire('securitypolicyviolation', null);
    win.tick();

    assert.deepEqual(sent.map((post) => [post.body.page, post.body.reports]), [
        ['/orders/*', [{ kind: 'intervention', name: 'Fine', words: 'Kept.', source: null, count: 1 }, { kind: 'policy', name: 'script-src-elem', blocked: 'unknown', source: 'self', count: 1 }]],
    ]);
    sent.forEach((post) => assert.ok(schema(post.body), JSON.stringify(schema.errors)));

    // A fetch that throws, or fails, is nobody's error.
    for (const send of [() => { throw new Error('offline'); }, async () => { throw new Error('offline'); }]) {
        const lone = page();
        const broken = browserReports({ win: lone, client: init({ url: 'https://errors.example.com', key, token }), wanted: true, send, setTimeout: () => 1, clearTimeout: () => {} });
        broken.listen();
        lone.hand(report('csp-violation', INLINE));
        assert.doesNotThrow(() => broken.flush());
    }
});

test('uninstall takes the listeners, the observer and the timer back', () => {
    const { win, sent, reporter } = load({ browserReports: true });

    win.hand(report('csp-violation', INLINE));
    reporter.uninstall();

    assert.equal(win.document.listens('securitypolicyviolation'), false);
    assert.equal(win.document.listens('visibilitychange'), false);
    assert.equal(win.listens('pagehide'), false);
    assert.equal(win.observers[0].observing, false);
    assert.equal(win.waiting(), 0);
    assert.deepEqual(sent, []);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callTarget, linkTarget, pathOnly, placesOnly } from '../src/address.js';

const PAGE = 'https://app.example.com/customers/7?q=Virtanen';

/** What stands behind the colon is somebody's, or the content itself: [address, the kind that may leave]. */
const NO_PAGE = [
    ['mailto:anna.virtanen@example.com', 'mailto:'],
    ['mailto:anna.virtanen@example.com?subject=Your%20lease&body=Dear%20Anna', 'mailto:'],
    ['MAILTO:anna.virtanen@example.com', 'mailto:'],
    ['  mailto:anna.virtanen@example.com', 'mailto:'],
    ['mai\nlto:anna.virtanen@example.com', 'mailto:'],
    ['mailto:/anna.virtanen@example.com', 'mailto:'],
    ['mailto://anna.virtanen@example.com/anna', 'mailto:'],
    ['tel:+358401234567', 'tel:'],
    ['tel:040-123 4567', 'tel:'],
    ['tel://0401234567', 'tel:'],
    ['tel:/0401234567', 'tel:'],
    ['sms:+358401234567?body=Hello%20Anna', 'sms:'],
    ['sms:/open?addresses=+358401234567', 'sms:'],
    ['skype:anna.virtanen?call', 'skype:'],
    ['whatsapp://send?phone=358401234567&text=Hello', 'whatsapp:'],
    ['intent://send/358401234567#Intent;scheme=smsto;end', 'intent:'],
    ['geo:60.1699,24.9384', 'geo:'],
    ['data:text/csv;charset=utf-8,Anna%20Virtanen,0401234567', 'data:'],
    ['data:/anna.virtanen,0401234567', 'data:'],
    ['blob:https://app.example.com/0b1c2d3e-0000-4000-8000-000000000000', 'blob:'],
    ['javascript:openCustomer("anna.virtanen")', 'javascript:'],
    ['file:///Users/anna.virtanen/lease.pdf', 'file:'],
];

test('an address that is no page leaves as its kind alone, whichever way it goes out', () => {
    for (const [address, kind] of NO_PAGE) {
        assert.equal(pathOnly(address, PAGE), kind, address);
        assert.equal(linkTarget(address, PAGE), kind, address);
        assert.equal(callTarget(address, PAGE), kind.slice(0, -1), address);
    }
});

test('a link: the path on the page\'s own origin, another origin\'s host alone, never a query or a fragment', () => {
    assert.equal(linkTarget('/tenants/5?q=Aino#notes', PAGE), '/tenants/5');
    assert.equal(linkTarget('https://app.example.com/tenants/5?q=Aino', PAGE), '/tenants/5');
    assert.equal(linkTarget('edit', PAGE), '/customers/edit');
    assert.equal(linkTarget('#notes', PAGE), '/customers/7');
    assert.equal(linkTarget('', PAGE), '/customers/7');

    // A number or a name is a path as well, on the sites that people write to each other on.
    assert.equal(linkTarget('https://wa.me/358401234567?text=Hello', PAGE), 'wa.me');
    assert.equal(linkTarget('//t.me/anna_virtanen', PAGE), 't.me');
    assert.equal(linkTarget('https://anna:secret@Admin.example.com:8443/orders/5', PAGE), 'admin.example.com');
    assert.equal(linkTarget('http://app.example.com/tenants/5', PAGE), 'app.example.com');
    assert.equal(linkTarget('http://[bad', PAGE), '');
});

test('a link whose host is a number or an IP address leaves as its kind: an editor puts http:// before anything', () => {
    for (const address of ['http://040-1234567', 'http://+358401234567', '//+358401234567', 'http://0401234567', 'http://401234567/', 'http://192.168.1.10:8080/orders/5', 'http://[fe80::1]/a']) {
        assert.equal(linkTarget(address, 'http://app.example.com/customers/7'), 'http:', address);
    }
});

test('a number or an address with a word before it is no host either, and a host with a number in it stays one', () => {
    for (const address of ['http://tel.040-1234567', 'http://puh040-1234567', 'http://puh.+358401234567', 'http://010190-123A', 'http://FI2112345600000785', 'http://anna.virtanen(at)example.com']) {
        assert.equal(linkTarget(address, PAGE), 'http:', address);
    }

    for (const host of ['wa.me', 'postgres', 'localhost', '360.cn', '1password.com', '10-1-2-3.example.com', 'shop-2026-12-25.example.app', 'my_shop.example.com', 'xn--80ak6aa92e.com', 'example.xn--p1ai']) {
        assert.equal(linkTarget(`https://${host}/a?b=1`, PAGE), host);
    }

    assert.equal(linkTarget('https://example.com./a', PAGE), 'example.com');
});

test('an app that is no website keeps its own paths: Capacitor, Electron, a file', () => {
    assert.equal(linkTarget('/orders/5?q=Aino', 'capacitor://localhost/orders'), '/orders/5');
    assert.equal(linkTarget('https://example.com/a/b', 'capacitor://localhost/orders'), 'example.com');
    assert.equal(linkTarget('tel:0401234567', 'capacitor://localhost/orders'), 'tel:');
    assert.equal(pathOnly('app://bundle/orders/5#x', 'app://bundle/index.html'), '/orders/5');
    assert.equal(callTarget('/api/orders?x=1', 'capacitor://localhost/orders'), '/api/orders');
    assert.equal(callTarget('https://api.example.com/v1/orders?x=1', 'capacitor://localhost/orders'), 'api.example.com/v1/orders');
    assert.equal(linkTarget('orders.html', 'file:///srv/kiosk/index.html'), '/srv/kiosk/orders.html');
});

test('a page with no address of its own (about:blank, srcdoc) still names a link and a call', () => {
    for (const base of ['about:blank', 'about:srcdoc']) {
        assert.equal(linkTarget('mailto:anna.virtanen@example.com', base), 'mailto:');
        assert.equal(linkTarget('https://example.com/a', base), 'example.com');
        assert.equal(linkTarget('/a', base), '');
        assert.equal(callTarget('https://api.example.com/v1/x?y=1', base), 'api.example.com/v1/x');
        assert.equal(pathOnly('about:srcdoc', base), 'about:');
    }
});

test('callTarget: the path on the page\'s own origin, host and path elsewhere, never a query', () => {
    assert.equal(callTarget('/a/b?x=1#f', PAGE), '/a/b');
    assert.equal(callTarget('https://app.example.com/a?x=1', PAGE), '/a');
    assert.equal(callTarget('https://api.example.org:8443/a?x=1', PAGE), 'api.example.org:8443/a');
    assert.equal(callTarget('http://[bad', PAGE), '');
});

test('pathOnly with no base keeps the paths of the packed app it runs in, and of no other', (t) => {
    globalThis.location = { protocol: 'capacitor:' };
    t.after(() => delete globalThis.location);

    assert.equal(pathOnly('capacitor://localhost/orders/5?q=Aino'), '/orders/5');
    assert.equal(pathOnly('orders/5'), '/orders/5');
    assert.equal(pathOnly('app://bundle/orders/5'), 'app:');
    assert.equal(pathOnly('tel:/0401234567'), 'tel:');
});

test('pathOnly: a page\'s path, as before', () => {
    assert.equal(pathOnly('/orders/5?q=Aino#x', PAGE), '/orders/5');
    assert.equal(pathOnly('https://other.example.com/orders/5?q=Aino', PAGE), '/orders/5');
    assert.equal(pathOnly('/orders/5'), '/orders/5');
    assert.equal(pathOnly('http://[bad', PAGE), '');
});

/** [a line as a browser writes it, the same line as it leaves]. */
const PLACES = [
    ['    at save (https://app.example.com/reset?token=s3cr3t&to=anna@example.com:22:11)', '    at save (https://app.example.com/reset:22:11)'],
    ['    at https://app.example.com/reset?token=s3cr3t#step:2:22:11', '    at https://app.example.com/reset:22:11'],
    ['    at async load (http://localhost:5173/src/main.js?t=1766650000:12:5)', '    at async load (http://localhost:5173/src/main.js:12:5)'],
    ['    at eval (eval at run (https://app.example.com/a?q=Virtanen:3:9), <anonymous>:1:1)', '    at eval (eval at run (https://app.example.com/a:3:9), <anonymous>:1:1)'],
    ['    at f (https://app.example.com/a?at=(12:30):1:2,3:4:22:11)', '    at f (https://app.example.com/a:22:11)'],
    ['save@https://app.example.com/reset?token=s3cr3t:22:11', 'save@https://app.example.com/reset:22:11'],
    ['anonymous@https://app.example.com/a?q=Virtanen line 22 > Function:3:9', 'anonymous@https://app.example.com/a line 22 > Function:3:9'],
    ['inner@https://app.example.com/a?call=tel:0401234567 line 22 > eval line 1 > eval:3:9', 'inner@https://app.example.com/a line 22 > eval line 1 > eval:3:9'],
    ['    at deep (https://app.example.com/a.wasm?v=2:wasm-function[17]:0x2a)', '    at deep (https://app.example.com/a.wasm:wasm-function[17]:0x2a)'],
    ['deep@https://app.example.com/a.wasm?v=2:wasm-function[17]:0x2a', 'deep@https://app.example.com/a.wasm:wasm-function[17]:0x2a'],
    ['go@capacitor://localhost/index.html?q=Virtanen:22:11', 'go@capacitor://localhost/index.html:22:11'],
];

test('a place in a stack keeps its script, line and column, and loses its query and fragment', () => {
    for (const [line, left] of PLACES) assert.equal(placesOnly(line), left);
    assert.equal(placesOnly(PLACES.map(([line]) => line).join('\n')), PLACES.map(([, left]) => left).join('\n'));

    const plain = ['TypeError: x is not a function', '    at t (https://app.example.com/build/app/(shop)/page-1a2b.js:1:20481)', '    at new Promise (<anonymous>)', '    at async Promise.all (index 0)', 'map@[native code]', 'render@webpack-internal:///./src/a.js:12:5', ''].join('\n');
    assert.equal(placesOnly(plain), plain);
});

test('a stack that begins with a long message costs its length', () => {
    const item = '{"url":"https://api.example.com/v1/orders","next":"https://api.example.com/v1?page=2"}';
    const message = Array.from({ length: 12000 }, () => item).join(',');
    const started = performance.now();

    assert.ok(placesOnly(`Error: ${message}\n    at f (https://app.example.com/a?q=1:22:11)`).endsWith('\n    at f (https://app.example.com/a:22:11)'));
    placesOnly(`Error: ${message.replaceAll('?', '')}://`);
    assert.ok(performance.now() - started < 1500);
});

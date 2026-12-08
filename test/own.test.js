// src/own.js alone: the list another My Beast SDK writes, and how an address is compared. What the reporter makes of
// it - which calls become steps - is in browser.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanAddresses, isAmong, saidOwn } from '../src/own.js';

// The contract's key, written out: @mybeast/sessions knows it by the same words, not by an import.
const OWN_ADDRESSES = Symbol.for('mybeast.ownAddresses');
const PAGE = 'https://app.example.com/orders?q=Virtanen';

test('saidOwn: the absolute http(s) addresses among the first 16 entries; anything else is no address', () => {
    const said = (list) => saidOwn({ [OWN_ADDRESSES]: list });

    assert.deepEqual(said(['https://a.example.com/v1/parts', 'http://localhost:8024/sessions/v1/parts', 'HTTPS://B.example.com']), [
        'https://a.example.com/v1/parts',
        'http://localhost:8024/sessions/v1/parts',
        'HTTPS://B.example.com',
    ]);
    assert.deepEqual(said([null, undefined, 7, true, {}, ['https://a.example.com'], '', '/v1/parts', 'a.example.com/v1', '//a.example.com/v1', 'ftp://a.example.com/v1', 'javascript:void(0)']), []);
    assert.deepEqual(said([...Array.from({ length: 20 }, (_, i) => `https://sdk-${i}.example.com`)]).length, 16);
    assert.deepEqual(said([...Array.from({ length: 16 }, () => null), 'https://late.example.com']), [], 'the 17th entry is not read, whatever stood before it');

    for (const none of [undefined, null, 'https://a.example.com', { length: 1, 0: 'https://a.example.com' }, new Set(['https://a.example.com']), 5]) assert.deepEqual(said(none), []);
    assert.deepEqual(saidOwn(undefined), [], 'no window (a server)');
    assert.deepEqual(saidOwn({}), [], 'no other SDK on the page');
    assert.deepEqual(saidOwn(new Proxy({}, { get: () => { throw new Error('not yours to read'); } })), []);
});

test('saidOwn leaves the list as it was: it is the other SDKs\' to write', () => {
    const list = ['https://a.example.com/v1/parts', 42];
    const win = { [OWN_ADDRESSES]: list };

    saidOwn(win);

    assert.equal(win[OWN_ADDRESSES], list);
    assert.deepEqual(list, ['https://a.example.com/v1/parts', 42]);
});

test('isAmong: an address is itself and every path under it, by origin and path - never a substring, never a query', () => {
    const among = (url, addresses = ['https://rec.example.com/sessions/v1/parts']) => isAmong(url, PAGE, addresses);

    for (const own of [
        'https://rec.example.com/sessions/v1/parts',
        'https://rec.example.com/sessions/v1/parts/',
        'https://rec.example.com/sessions/v1/parts/0193a8f2?key=pk&t=jwt',
        'https://rec.example.com/sessions/v1/parts/a/b#c',
        'https://REC.example.com:443/sessions/v1/parts/x', // the same origin, as a browser reads it
        'https://user@rec.example.com/sessions/v1/parts/x',
    ]) assert.equal(among(own), true, own);

    for (const pages of [
        'https://rec.example.com/sessions/v1/parts-list',
        'https://rec.example.com/sessions/v1/partsx/1',
        'https://rec.example.com/sessions/v1',
        'https://rec.example.com/sessions/v1/Parts/x', // a path is read to the letter
        'https://rec.example.com/x/sessions/v1/parts/1',
        'https://rec.example.com/sessions/v1/parts/../other',
        'https://rec.example.com/?to=https://rec.example.com/sessions/v1/parts/1',
        'https://rec.example.com.evil.example/sessions/v1/parts/1',
        'https://evil.example/https://rec.example.com/sessions/v1/parts/1',
        'http://rec.example.com/sessions/v1/parts/1',
        'https://rec.example.com:8443/sessions/v1/parts/1',
        '/sessions/v1/parts/1',
        'data:text/plain,https://rec.example.com/sessions/v1/parts/1',
        'http://[bad',
        '',
    ]) assert.equal(among(pages), false, pages);
});

test('isAmong: a bare origin is everything there; a trailing slash, a query or a fragment in the address changes nothing', () => {
    assert.equal(isAmong('https://rec.example.com/anything/at/all?x=1', PAGE, ['https://rec.example.com']), true);
    assert.equal(isAmong('https://rec.example.com/', PAGE, ['https://rec.example.com/']), true);
    assert.equal(isAmong('https://other.example.com/', PAGE, ['https://rec.example.com']), false);

    for (const address of ['https://rec.example.com/v1/parts/', 'https://rec.example.com/v1/parts///', 'https://rec.example.com/v1/parts?key=pk', 'https://rec.example.com/v1/parts#top']) {
        assert.equal(isAmong('https://rec.example.com/v1/parts/1', PAGE, [address]), true, address);
        assert.equal(isAmong('https://rec.example.com/v1/parts-list', PAGE, [address]), false, address);
    }
});

test("cleanAddresses: the host's ignoreCalls as kept - full addresses and paths on the page's own origin, at most 50", () => {
    assert.deepEqual(cleanAddresses(['/insights/token', 'https://stats.example.com/api/event', 'http://localhost:8000/poll', '/']), [
        '/insights/token',
        'https://stats.example.com/api/event',
        'http://localhost:8000/poll',
        '/',
    ]);
    assert.deepEqual(cleanAddresses('/insights/token'), ['/insights/token'], 'one address, said without a list');
    assert.deepEqual(cleanAddresses(['', ' ', 'insights/token', './token', '?fresh=1', '#top', '//cdn.example.com/x', '/\\cdn.example.com/x', 'stats.example.com/api', 'ftp://x.example.com/y', 'javascript:void(0)', /token/, null, undefined, 7, {}, ['/x']]), []);
    for (const none of [undefined, null, false, 7, {}, () => ['/x'], new Set(['/x'])]) assert.deepEqual(cleanAddresses(none), []);
    assert.equal(cleanAddresses(Array.from({ length: 60 }, (_, i) => `/poll/${i}`)).length, 50);
});

test("isAmong with the host's addresses: a path is on the page's own origin, wherever the page is", () => {
    const among = (url, page = PAGE) => isAmong(url, page, cleanAddresses(['/insights/token', '/poll?every=5', 'https://stats.example.com/api/event/']));

    for (const ignored of ['/insights/token', '/insights/token?fresh=1', 'https://app.example.com/insights/token/refresh', '/poll', '/poll/jobs/7', 'https://stats.example.com/api/event', 'token']) {
        assert.equal(among(ignored, 'https://app.example.com/insights/?tab=1'), true, ignored);
    }
    for (const pages of ['/insights/tokens', '/insights', '/x/insights/token', 'https://stats.example.com/insights/token', 'https://stats.example.com/api/events', 'https://app.example.com.evil.example/insights/token', '/polls']) {
        assert.equal(among(pages), false, pages);
    }
    assert.equal(isAmong('https://app.example.com/anything', PAGE, cleanAddresses(['/'])), true, "'/' is every call to the page's own origin");
    assert.equal(isAmong('https://cdn.example.com/anything', PAGE, cleanAddresses(['/'])), false);
    assert.equal(isAmong('/insights/token', undefined, cleanAddresses(['/insights/token'])), false, 'no page to read a path against: the call is kept');
    assert.equal(isAmong('https://app.example.com/insights/token', undefined, cleanAddresses(['/insights/token'])), false, 'nor to read the address against');
});

test('isAmong: no addresses, an address nobody can read, a page with no address - the call is the page\'s, and nothing throws', () => {
    assert.equal(isAmong('https://rec.example.com/v1/parts/1', PAGE, []), false);
    assert.equal(isAmong('https://rec.example.com/v1/parts/1', PAGE, ['https://[bad', 'https://rec.example.com/v1/parts']), true, 'the readable one still counts');
    assert.equal(isAmong('https://rec.example.com/v1/parts/1', undefined, ['https://rec.example.com/v1/parts']), true, 'a full address needs no page');
    assert.equal(isAmong('/v1/parts/1', undefined, ['https://rec.example.com/v1/parts']), false);
    assert.equal(isAmong({ toString() { throw new Error('odd'); } }, PAGE, ['https://rec.example.com']), false);
});

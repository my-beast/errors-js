import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scrubText, scrubUrl, scrubValue } from '../src/node/scrub.js';

test('e-mail addresses become [email]', () => {
    assert.equal(scrubText('failed for aino.virtanen+x@example.co.uk today'), 'failed for [email] today');
});

test('sk_ keys no shape names and long tokens become [token]; a key of a known shape is named; a Bearer header keeps its word', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.c2lnbmF0dXJl';
    assert.equal(scrubText(`token ${jwt} rejected`), 'token [secret:jwt] rejected');
    assert.equal(scrubText('key sk_abcdefghij012345.AbCdEfGhIjKlMnOpQrStUv_-x here'), 'key [token] here');
    // Put together at run time: a secret scanner reads the literal as a real Stripe key.
    assert.equal(scrubText(['sk', 'live', '4eC39HqLyjWDarjtT1zdp7dc'].join('_')), '[secret:stripe]');
    assert.equal(scrubText(['sk', 'test', '4eC39HqLyjWDarjtT1zdp7dc'].join('_')), '[token]');
    assert.equal(scrubText('Authorization: Bearer abc.def-ghi_jkl=='), 'Authorization: Bearer [token]');
    assert.equal(scrubText(`Bearer ${jwt}`), 'Bearer [secret:jwt]');

    assert.equal(scrubText(`hash ${'a1'.repeat(25)} end`), 'hash [token] end');
    assert.equal(scrubText('short_snake_case_name stays'), 'short_snake_case_name stays');
});

test('IBANs become [iban], with or without spaces', () => {
    assert.equal(scrubText('pay FI21 1234 5600 0007 85 now'), 'pay [iban] now');
    assert.equal(scrubText('GB82WEST12345698765432'), '[iban]');
});

test('a Finnish identity code becomes [hetu]', () => {
    assert.equal(scrubText('user 131052-308T asked'), 'user [hetu] asked');
});

test('phone numbers become [phone]; a plain number survives', () => {
    assert.equal(scrubText('call +358 40 123 4567 or 040-1234567'), 'call [phone] or [phone]');
    assert.equal(scrubText('allocated 134217728 bytes'), 'allocated 134217728 bytes');
});

test('card-like digit runs become [card] only when they pass Luhn', () => {
    assert.equal(scrubText('card 4111 1111 1111 1111 declined'), 'card [card] declined');
    assert.equal(scrubText('card 4111-1111-1111-1111'), 'card [card]');
    assert.equal(scrubText('5500005555555559'), '[card]');
    assert.equal(scrubText('378282246310005'), '[card]'); // 15 digits: the shortest card there is to find
    // A time in milliseconds is 13 digits, and one in ten of them passes Luhn: none is a card, whatever its sum.
    assert.equal(scrubText('at 1700000000001 ms'), 'at 1700000000001 ms');
    assert.equal(scrubText('expires 1764583200001'), 'expires 1764583200001');
    assert.equal(scrubText('order 4111 1111 1111 1112'), 'order 4111 1111 1111 1112');
});

test('text is cut to the limit with an ellipsis, and rescrubbed after the cut', () => {
    assert.equal(scrubText('x'.repeat(30), 10), `${'x'.repeat(9)}…`);
    assert.equal(scrubText(undefined), '');
});

test('a url keeps its path and the query KEYS, never a value', () => {
    assert.equal(scrubUrl('/search?q=Aino+Virtanen&page=2'), '/search?q=&page=');
    assert.equal(scrubUrl('https://shop.example.com/orders/17?token=abc#frag'), '/orders/17?token=');
    assert.equal(scrubUrl('/a?x[]=1&x[]=2&y=3'), '/a?x=&y=');
    assert.equal(scrubUrl('/plain'), '/plain');
    assert.equal(scrubUrl(''), null);
    assert.equal(scrubUrl(undefined), null);
});

test('a url path scrubs its personal segments; ids stay readable', () => {
    assert.equal(scrubUrl('/reset-password/9f8e7d6c5b4a39281706f5e4d3c2b1a0'), '/reset-password/[token]');
    assert.equal(scrubUrl('/users/aino@example.com/edit'), '/users/[email]/edit');
    assert.equal(scrubUrl('/orders/0191d3a4-7b2c-7d11-9a35-8f0c2b1e4a77'), '/orders/0191d3a4-7b2c-7d11-9a35-8f0c2b1e4a77');
    assert.equal(scrubUrl('/orders/01ARZ3NDEKTSV4RRFFQ69G5FAV'), '/orders/01ARZ3NDEKTSV4RRFFQ69G5FAV');
});

test('host facts are scrubbed through, walked a few levels, and cleaned of what is not data', () => {
    const out = scrubValue({ who: 'a@b.com', n: 3, ok: true, nested: { deep: { deeper: { deepest: { gone: 1 } } } }, list: ['x@y.org', 2], f() {}, u: undefined, big: 5n, bad: NaN });

    assert.deepEqual(out, { who: '[email]', n: 3, ok: true, nested: { deep: { deeper: { deepest: '[…]' } } }, list: ['[email]', 2], big: '5', bad: null });
});

test('a uuid stays whole, though its digits look like a phone number or an IBAN; what is not an id still goes', () => {
    // A 0 and seven digits, as 1 random uuid in 430 begins: they read as a phone number.
    assert.equal(scrubText('Job 09615846-f2c2-49c4-9357-3dafe5f4bcee failed'), 'Job 09615846-f2c2-49c4-9357-3dafe5f4bcee failed');
    // Two capitals, two digits and eight more at the end of an upper-case one: they read as an IBAN.
    assert.equal(scrubText('Device 1B4E28BA-2FA1-11D2-883F-AB12CDEF3456 left'), 'Device 1B4E28BA-2FA1-11D2-883F-AB12CDEF3456 left');
    assert.equal(scrubText('Call 040-1234567 about 09615846-f2c2-49c4-9357-3dafe5f4bcee'), 'Call [phone] about 09615846-f2c2-49c4-9357-3dafe5f4bcee');
    assert.equal(scrubText('Sent to 09615846-f2c2-49c4-9357-3dafe5f4bcee@example.com'), 'Sent to [email]');
    assert.equal(scrubText('Authorization: Bearer 09615846-f2c2-49c4-9357-3dafe5f4bcee'), 'Authorization: Bearer [token]');
    assert.equal(scrubUrl('/files/job:09615846-f2c2-49c4-9357-3dafe5f4bcee'), '/files/job:09615846-f2c2-49c4-9357-3dafe5f4bcee');
    assert.deepEqual(scrubValue({ job: '09615846-f2c2-49c4-9357-3dafe5f4bcee' }), { job: '09615846-f2c2-49c4-9357-3dafe5f4bcee' });
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { init as initEdge } from '../src/next/edge.js';
import { postEvents } from '../src/node/transport.js';
import { bodyOf } from '../src/transport.js';
import { SECRET, URL_OK } from './support.js';

test('a body is its JSON, without half a letter in a value or a name', () => {
    assert.equal(bodyOf({ a: 'Cut \ud83d', b: '\ude00 first', c: ['\ud83d\ud83d\ude00'], '\ud83dname': 1 }), '{"a":"Cut ","b":" first","c":["😀"],"name":1}');

    for (const value of [{ a: 'whole 😀 "quoted" \\ud83d \n\t \u0007 \u2028', b: null, c: [1, true, { d: 'ä' }] }, 'text', 0, null, []]) assert.equal(bodyOf(value), JSON.stringify(value));
});

// A server's events go a batch at a time, and one half letter in one of them cost them all.
test('a server\'s batch is one a service reads, with a text of one of its events cut through an emoji', async () => {
    const posts = [];
    const fetch = async (url, init) => {
        posts.push(init.headers['Content-Encoding'] === 'gzip' ? gunzipSync(init.body).toString('utf8') : String(init.body));

        return { status: 202, json: async () => ({}) };
    };

    await postEvents({ url: URL_OK, secret: SECRET, events: [{ message: 'Cut \ud83d' }, { message: 'whole 😀' }], fetch });
    assert.deepEqual(posts, ['{"events":[{"message":"Cut "},{"message":"whole 😀"}]}']);

    const edge = initEdge({ url: URL_OK, secret: SECRET, quiet: true, fetch });
    // Cut to 2000, an "…" the last of them: between the two halves of the emoji.
    edge.captureException(new Error(`${'so '.repeat(666)}😀 and more`));
    await edge.flush();
    assert.doesNotMatch(posts[1], /\\ud8/);
    assert.equal(JSON.parse(posts[1]).events[0].message, `${'so '.repeat(666)}…`);
});

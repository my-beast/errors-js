import { test } from 'node:test';
import assert from 'node:assert/strict';
import { locate, normalizeFile, parseFrame, parseStack } from '../src/node/stack.js';
import { referenceFor, uuid7 } from '../src/node/uuid.js';

test('frames: named, anonymous, async, new, aliased', () => {
    assert.deepEqual(parseFrame('    at handle (/app/src/server.js:12:7)'), { function: 'handle', file: '/app/src/server.js', line: 12, column: 7 });
    assert.deepEqual(parseFrame('    at /app/src/server.js:3:1'), { function: null, file: '/app/src/server.js', line: 3, column: 1 });
    assert.equal(parseFrame('    at async Promise.all (index 0)').function, 'Promise.all');
    assert.deepEqual(parseFrame('    at async run (/app/a.js:1:2)'), { function: 'run', file: '/app/a.js', line: 1, column: 2 });
    assert.equal(parseFrame('    at new Relay (/app/a.js:1:2)').function, 'new Relay');
    assert.equal(parseFrame('    at Object.<anonymous> (/app/a.js:1:2)').function, 'Object.<anonymous>');
    assert.equal(parseFrame('    at Foo.bar [as baz] (/app/a.js:1:2)').function, 'Foo.bar [as baz]');
    assert.equal(parseFrame('Error: not a frame'), null);
});

test('frames: file:// URLs and Windows paths', () => {
    assert.equal(parseFrame('    at f (file:///app/my%20dir/x.mjs:4:5)').file, '/app/my dir/x.mjs');
    assert.equal(parseFrame('    at file:///C:/app/x.mjs:4:5').file, 'C:/app/x.mjs');
    assert.deepEqual(parseFrame('    at g (C:\\app\\src\\x.js:10:20)'), { function: 'g', file: 'C:/app/src/x.js', line: 10, column: 20 });
    assert.equal(normalizeFile('D:\\a\\b.js'), 'D:/a/b.js');
});

test('frames: node internals, anonymous and eval locations', () => {
    assert.deepEqual(parseFrame('    at process.processTicksAndRejections (node:internal/process/task_queues:95:5)'), {
        function: 'process.processTicksAndRejections',
        file: 'node:internal/process/task_queues',
        line: 95,
        column: 5,
    });
    assert.deepEqual(parseFrame('    at Array.map (<anonymous>)'), { function: 'Array.map', file: '<anonymous>', line: 0, column: 0 });
    assert.deepEqual(parseFrame('    at eval (eval at run (/app/a.js:1:1), <anonymous>:3:4)'), { function: 'eval', file: '<anonymous>', line: 3, column: 4 });
});

test('a stack is its frames, newest first, the header skipped - even one that spans lines', () => {
    const frames = parseStack('Error: first\nsecond line of message\n    at a (/x/a.js:1:1)\n    at b (/x/b.js:2:2)');

    assert.deepEqual(frames.map((f) => f.function), ['a', 'b']);
    assert.deepEqual(parseStack(undefined), []);
    assert.equal(parseStack(Array.from({ length: 200 }, () => '    at f (/x.js:1:1)').join('\n')).length, 80);
});

test('locate: in-app is under the root and not in node_modules; the file is relative to the root', () => {
    assert.deepEqual(locate('/app/src/server.js', '/app'), { file: 'src/server.js', in_app: true, path: '/app/src/server.js' });
    assert.equal(locate('/app/node_modules/ws/lib/x.js', '/app').in_app, false);
    assert.equal(locate('/app/node_modules/ws/lib/x.js', '/app').file, 'node_modules/ws/lib/x.js');
    assert.deepEqual(locate('/usr/lib/other.js', '/app'), { file: '/usr/lib/other.js', in_app: false, path: '/usr/lib/other.js' });
    assert.equal(locate('/application/x.js', '/app').in_app, false); // a sibling that starts the same
    assert.deepEqual(locate('node:internal/modules/run_main', '/app'), { file: 'node:internal/modules/run_main', in_app: false, path: null });
    assert.equal(locate('C:/app/src/x.js', 'C:/app').file, 'src/x.js');
    assert.equal(locate('/app/src/x.js', null).in_app, false);
});

test("locate: Next's webpack-internal frames carry the app's own file name", () => {
    assert.deepEqual(locate('webpack-internal:///(rsc)/./app/page.tsx', '/app'), { file: 'app/page.tsx', in_app: true, path: null });
    assert.equal(locate('webpack-internal:///(rsc)/./node_modules/next/dist/x.js', '/app').in_app, false);
});

test('uuid7: version 7, variant 10, the time in the first 48 bits, ordered by time', () => {
    const at = Date.parse('2026-12-01T10:00:00Z');
    const a = uuid7(at);
    const b = uuid7(at + 1);

    assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(Number.parseInt(a.replace(/-/g, '').slice(0, 12), 16), at);
    assert.ok(a < b);
    assert.notEqual(uuid7(at), uuid7(at));
    assert.match(referenceFor(a), /^[0-9A-F]{8}$/);

    // A burst inside one millisecond keeps its order.
    const burst = Array.from({ length: 500 }, () => uuid7(at + 5));
    assert.deepEqual(burst, [...burst].sort());
});

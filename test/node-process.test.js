// What happens to a real process: these run a tiny child that throws, because only a process that ends can show that
// the event was in the spool before it did, and that the SDK changed nothing about how it ended.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readJson, root } from './fixtures.js';
import { assertEvent, SECRET, tempDir, URL_OK } from './support.js';

const entry = pathToFileURL(join(root, 'src', 'node', 'index.js')).href;

/** Runs `body` in a child that has `errors` (installed unless `install: false`) and a spool; returns what it left. */
function run(body, { install = true, args = [] } = {}) {
    const dir = tempDir();
    const spool = join(dir, 'spool');
    const script = `
        import { init } from ${JSON.stringify(entry)};
        const errors = init({ url: ${JSON.stringify(URL_OK)}, secret: ${JSON.stringify(SECRET)}, spoolPath: ${JSON.stringify(spool)}, appRoot: ${JSON.stringify(dir)}, quiet: true,
            fetch: async () => { throw new Error('offline'); } });
        ${install ? 'errors.install();' : ''}
        ${body}
    `;
    const started = Date.now();
    const result = spawnSync(process.execPath, [...args, '--input-type=module', '-e', script], { encoding: 'utf8', timeout: 15_000 });
    let names = [];
    try {
        names = readdirSync(spool).filter((n) => n.endsWith('.json')).sort();
    } catch {
        /* nothing was ever spooled */
    }
    const events = names.map((n) => readJson(join(spool, n)));

    return { ...result, events, ms: Date.now() - started };
}

test('an uncaught exception: the event is in the spool, level fatal, and the process ends as it always did', () => {
    const run1 = run("setTimeout(() => { throw new TypeError('relay crashed'); }, 5); setTimeout(() => {}, 5000);");

    assert.equal(run1.status, 1);
    assert.match(run1.stderr, /TypeError: relay crashed/);
    assert.equal(run1.events.length, 1);
    assertEvent(run1.events[0]);
    assert.equal(run1.events[0].level, 'fatal');
    assert.equal(run1.events[0].message, 'relay crashed');
    assert.equal(run1.events[0].context.tags.handled_by, 'process');
});

test("the host's own uncaughtException handler still decides: with one, the process lives on", () => {
    const result = run("process.on('uncaughtException', () => console.log('handled by the host')); setTimeout(() => { throw new Error('x'); }, 5);");

    assert.equal(result.status, 0);
    assert.match(result.stdout, /handled by the host/);
    assert.equal(result.events.length, 1);
    assert.equal(result.events[0].level, 'fatal');
});

test('an unhandled rejection: captured as error, and - ours the only listener - the process still ends as Node would have', () => {
    const result = run("Promise.reject(new RangeError('lost promise')); setTimeout(() => {}, 5000);");

    assert.equal(result.status, 1);
    assert.match(result.stderr, /RangeError: lost promise/);
    assert.equal(result.events.length, 1, 'the re-thrown error is not captured twice');
    assert.equal(result.events[0].level, 'error');
    assert.equal(result.events[0].exception_class, 'RangeError');
});

test('an unhandled rejection with a string reason ends the process too', () => {
    const result = run("Promise.reject('just words'); setTimeout(() => {}, 5000);");

    assert.equal(result.status, 1);
    assert.equal(result.events.length, 1);
    assert.equal(result.events[0].message, 'just words');
});

test("an unhandled rejection with a listener of the host's: nothing is re-thrown, the host decided", () => {
    const result = run("process.on('unhandledRejection', () => console.log('host knows')); Promise.reject(new Error('x')); setTimeout(() => console.log('still here'), 30);");

    assert.equal(result.status, 0);
    assert.match(result.stdout, /host knows/);
    assert.match(result.stdout, /still here/);
    assert.equal(result.events.length, 1);
    assert.equal(result.events[0].level, 'error');
});

test('with --unhandled-rejections=warn Node would not have ended: neither do we', () => {
    const result = run("Promise.reject(new Error('x')); setTimeout(() => console.log('still here'), 30);", { args: ['--unhandled-rejections=warn'] });

    assert.equal(result.status, 0);
    assert.match(result.stdout, /still here/);
    assert.equal(result.events.length, 1);
});

test('install() twice: one event, not two', () => {
    const result = run("errors.install(); setTimeout(() => { throw new Error('once'); }, 5); setTimeout(() => {}, 5000);");

    assert.equal(result.events.length, 1);
});

test('never keeps a process alive: with an event waiting to be sent, a script that is done ends at once, the event still in the spool', () => {
    const result = run("errors.captureException(new Error('left behind'));", { install: false });

    assert.equal(result.status, 0);
    assert.ok(result.ms < 900, `ended in ${result.ms} ms, before the 1 s timer`);
    assert.equal(result.events.length, 1);
});

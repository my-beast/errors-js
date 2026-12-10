// @mybeast/errors/node - the reporter of a Node process: a websocket relay, a worker, a Next.js server.
//
// The spool first. A captured event is written to a file at once, synchronously, and only then sent - so one captured as
// the process dies is still there for the next start. It is sent a moment after the capture (a burst goes as one
// batch), every minute for what is left, and at start for what an earlier process left. Every call has a 3 second
// timeout and every timer is unref()ed: the SDK never keeps a process alive, and never throws into it.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { instrumentHttp } from '../instrument.js';
import { createCapture } from './capture.js';
import { offReporter, resolveConfig, sayOff, serverName } from './config.js';
import { createSourceReader } from './source.js';
import { createSpool } from './spool.js';
import { postCheckin, postEvents } from './transport.js';

const SEND_AFTER_MS = 1000;
const LEFTOVERS_EVERY_MS = 60_000;
const CHECKIN_EVERY_MS = 60 * 60 * 1000;
const MAX_BATCHES = 20;
const BATCH = 50;

/** The answers that say "never, as it is": a bad request, a body too large, one it cannot read. */
const NEVER_TAKEN = new Set([400, 413, 422]);

const NOTHING = Symbol('nothing');

/** The version of this package, or null. */
function sdkVersion() {
    try {
        return JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version ?? null;
    } catch {
        return null;
    }
}

/** "node 22.3", and " · next 15.5" when the app has Next.js: what runs it, in words; at most 64 characters. */
function runtimeLabel(appRoot) {
    const [major, minor] = process.versions.node.split('.');
    let label = `node ${major}.${minor}`;

    try {
        const next = createRequire(join(appRoot, 'package.json'))('next/package.json').version;
        if (typeof next === 'string') label += ` · next ${next.split('.').slice(0, 2).join('.')}`;
    } catch {
        /* no Next.js here */
    }

    return label.slice(0, 64);
}

/** The folder of a reporter's spool: named after a hash of the url and the secret's public part, so two projects never share one. */
export function defaultSpoolPath(url, secret) {
    const hash = createHash('sha256').update(`${url}\n${secret.split('.')[0]}`).digest('hex').slice(0, 16);

    return join(tmpdir(), `mybeast-errors-${hash}`);
}

/** What `--unhandled-rejections=` says (Node's own default is `throw`). */
function rejectionMode() {
    const found = /--unhandled-rejections=(\S+)/.exec(`${process.execArgv.join(' ')} ${process.env.NODE_OPTIONS ?? ''}`);

    return found ? found[1] : 'throw';
}

/**
 * @param {object} options see types/node.d.ts
 * @returns the reporter - or one that does nothing when the url or the secret is missing or malformed. Never throws.
 */
/** An address's origin, or null when it is none. */
function originOf(url) {
    try {
        return new URL(String(url)).origin;
    } catch {
        return null;
    }
}

export function init(options = {}) {
    try {
        const config = resolveConfig(options);
        if (!config.on) {
            sayOff(config);
            return offReporter();
        }

        return createReporter(config, options);
    } catch {
        return offReporter();
    }
}

function createReporter(config, options) {
    const now = options.now ?? (() => Date.now());
    const send = options.fetch ?? ((...args) => globalThis.fetch(...args));
    const warn = config.quiet ? () => {} : (text) => console.warn(text);
    const appRoot = options.appRoot ?? process.cwd();
    const spoolPath = options.spoolPath ?? defaultSpoolPath(config.url, config.secret);
    const spool = createSpool(spoolPath, { now, warn });
    const runtime = runtimeLabel(appRoot);
    // Which server this is: the host's name for it, else the host name - none on a person's own computer (config.js).
    const server = serverName(options.server ?? process.env.MYBEAST_ERRORS_SERVER, config.environment, { platform: process.platform, hostname });
    const capture = createCapture(
        {
            environment: config.environment,
            release: config.release,
            server,
            tags: options.tags,
            appRoot,
            runtime: { node: process.versions.node, os: process.platform, sapi: 'node' },
            runtimeTag: `node ${process.versions.node.split('.')[0]}`,
        },
        { now, readSource: createSourceReader(), warn },
    );

    let capturing = false;
    let closed = false;
    let tail = Promise.resolve(0);
    let queued = 0;
    let debounce = null;
    let installed = false;
    let restoreHttp = null;
    let rethrowing = NOTHING;
    const timers = [];
    const said = new Set();

    const sayOnce = (text) => {
        if (said.has(text)) return;
        said.add(text);
        warn(`My Beast errors: ${text}`);
    };

    /** The event into the spool, synchronously; then, soon, to the service. @returns {string|null} the reference */
    function record(what, opts) {
        if (capturing) return null; // an error while capturing is not ours to report
        capturing = true;

        try {
            const event = capture.build(what, opts ?? {});
            if (!spool.write(event)) return null;
            scheduleFlush();

            return capture.referenceFor(event.event_id);
        } catch {
            return null;
        } finally {
            capturing = false;
        }
    }

    function scheduleFlush() {
        if (closed || debounce) return;
        debounce = setTimeout(() => {
            debounce = null;
            flushIfIdle();
        }, SEND_AFTER_MS);
        debounce.unref?.();
    }

    async function drain() {
        const unlock = spool.lock();
        if (!unlock) return 0; // another process is sending

        let sent = 0;
        let size = BATCH;
        try {
            for (let batch = 0; batch < MAX_BATCHES; batch++) {
                const files = spool.oldest(size);
                if (files.length === 0) break;

                let answer;
                try {
                    answer = await postEvents({ url: config.url, secret: config.secret, events: files.map((f) => f.event), fetch: send });
                } catch (error) {
                    // A body the service will never take as it is (too big, not what it reads): half of it may be
                    // taken; an event that is refused alone is dropped - kept, it would hold up every one after it.
                    if (NEVER_TAKEN.has(error?.status)) {
                        if (files.length > 1) {
                            size = Math.max(1, Math.floor(files.length / 2));
                            continue;
                        }
                        spool.remove([files[0].file]);
                        sayOnce(`an event the service will never take was dropped (${error.message})`);
                        continue;
                    }

                    // Away, or refusing for now: the files wait for the next try; the first failure ends this one.
                    sayOnce(`events wait in the spool (${error?.cause?.code ?? error?.message ?? error?.name ?? 'failed'})`);
                    break;
                }

                spool.remove(files.map((f) => f.file)); // answered 2xx: whatever it refused is never sent again
                sent += files.length;
                for (const refused of Array.isArray(answer.refused) ? answer.refused : []) {
                    warn(`My Beast errors: the service refused event ${refused?.event_id}: ${refused?.reason}`);
                }
            }
        } finally {
            unlock();
        }

        return sent;
    }

    /**
     * Sends what waits now, oldest first, 50 a call. One at a time: a flush asked for while another runs waits for it, and
     * then looks again - so what was captured meanwhile is in it. @returns {Promise<number>} how many went
     */
    function flush() {
        queued += 1;
        const run = tail
            .then(drain)
            .catch(() => 0)
            .finally(() => {
                queued -= 1;
            });
        tail = run;

        return run;
    }

    /** For the timers: not while a flush is on its way already. */
    const flushIfIdle = () => (queued === 0 ? flush() : undefined);

    // What made the check-in tells Errors what to expect next (the contract's `by`): the hourly one is a beat - a
    // server that stops sending it has gone quiet -, the one at start is not: a process that lives a minute (a build,
    // a script) promises no next hour.
    async function checkin(by) {
        try {
            await postCheckin({
                url: config.url,
                secret: config.secret,
                fetch: send,
                checkin: { environment: config.environment, sdk: 'node', sdk_version: sdkVersion(), release: config.release, runtime, ...(server ? { server } : {}), by },
            });
        } catch {
            /* the next hour's beat tells; a check-in is no reason to speak */
        }
    }

    function onUncaught(error) {
        // The re-thrown rejection below is the same error: it was captured already.
        if (rethrowing !== NOTHING && Object.is(error, rethrowing)) {
            rethrowing = NOTHING;
            return;
        }
        record({ error }, { level: 'fatal' });
    }

    // Adding a listener for 'unhandledRejection' changes Node's default, which is to end the process (mode `throw`: the
    // rejection becomes an uncaught exception). To keep the host's behaviour: when ours is the only listener and Node's
    // mode is the default one, throw the reason again on the next turn - the process ends (or the host's own
    // 'uncaughtException' handler runs) exactly as without us. Another listener means the host decided what happens.
    function onRejection(reason) {
        record({ error: reason }, { level: 'error' });

        if (process.listenerCount('unhandledRejection') === 1 && rejectionMode() === 'throw') {
            rethrowing = reason;
            setImmediate(() => {
                throw reason;
            });
        }
    }

    function install() {
        if (installed || closed) return;
        installed = true;
        // The monitor sees an uncaught exception and changes nothing: Node does what it would have, and by then the event is in the spool.
        process.on('uncaughtExceptionMonitor', onUncaught);
        process.on('unhandledRejection', onRejection);
        // The process's calls as steps (`http: false` keeps them out): what tells another service's failure - a
        // timeout, a refused connection, a 5xx from Stripe or OpenAI - from the app's own. Not this SDK's own calls.
        if (options.http !== false) {
            const service = originOf(config.url);
            restoreHttp = instrumentHttp(globalThis, {
                record: (_message, data) => capture.addCall(data),
                own: (url) => service !== null && originOf(url) === service,
                // No page here: every call is to another origin.
                base: () => 'http://mybeast.invalid',
                now,
            });
        }
    }

    function captureException(error, opts) {
        return record({ error }, opts);
    }

    function captureMessage(text, opts) {
        // The caller's frames, not ours: V8 leaves out everything above and including this function.
        const holder = {};
        Error.captureStackTrace?.(holder, captureMessage);

        return record({ text: String(text ?? ''), stack: holder.stack }, opts);
    }

    function close() {
        closed = true;
        if (debounce) clearTimeout(debounce);
        debounce = null;
        timers.forEach((timer) => clearInterval(timer));
        timers.length = 0;
        if (installed) {
            process.off('uncaughtExceptionMonitor', onUncaught);
            process.off('unhandledRejection', onRejection);
            restoreHttp?.();
            restoreHttp = null;
            installed = false;
        }
    }

    for (const [task, every] of [[flushIfIdle, LEFTOVERS_EVERY_MS], [() => checkin('schedule'), CHECKIN_EVERY_MS]]) {
        const timer = setInterval(task, every);
        timer.unref?.();
        timers.push(timer);
    }

    // At start: say we are here, and send what an earlier process left behind.
    checkin('command');
    flush();

    return {
        on: true,
        spoolPath,
        install,
        captureException,
        captureMessage,
        addBreadcrumb: capture.addBreadcrumb,
        setTag: capture.setTag,
        setTags: capture.setTags,
        flush,
        close,
    };
}

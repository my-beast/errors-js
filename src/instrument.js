// The steps before an error that the page does by itself: its calls (fetch and XMLHttpRequest) and what it writes to
// console.error and console.warn. Each wrapper only watches: the original runs first and what it gives - a value, a
// throw, a promise's response or its reason - goes back as it was, and a failure of our own bookkeeping is swallowed
// (`done` never throws). Each returns a function
// that puts the original back (the reporter's uninstall(), for tests); a function already wrapped is never wrapped
// again (install() twice, or two reporters on one page: the first one records).
//
// Privacy, fail closed: a call is its method, its path with no query (another origin: its host and the path), its status
// and how long it took - never a body, a header or a query value. Another origin's call also carries its host alone
// (`data.host`, never an IP address), which is how Errors tells another service's failure from the page's own. A
// console line is cut to 300 characters; only strings are written out, everything else by its type.

import { noteCall } from './calls.js';

const WRAPPED = Symbol.for('mybeast.errors.wrapped');
const XHR = Symbol('mybeast.errors.xhr');

const CONSOLE_MAX = 300;

/** How a call is named: its path on the page's own origin, `host/path` on another; never a query. */
export function callTarget(url, base = 'http://localhost') {
    try {
        const target = new URL(url, base);
        return target.origin === new URL(base).origin ? target.pathname : `${target.host}${target.pathname}`;
    } catch {
        return '';
    }
}

/** The host of a call to another origin, alone - no port, never an IP address -; null for the page's own. */
export function callHost(url, base = 'http://localhost') {
    try {
        const target = new URL(url, base);
        if (target.origin === new URL(base).origin) return null;
        const host = target.hostname.toLowerCase().replace(/\.$/, '');

        return host === '' || host.startsWith('[') || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ? null : host;
    } catch {
        return null;
    }
}

// A wrapper stands between the page and what it called, so its own frame is in every stack that crosses it: the
// first frame of each "Failed to fetch" would be this file, and every failed request of an app one and the same
// place. So each wrapper has a name nothing else has - set as it runs, where no minifier reaches it; V8 prints a
// function's `name` in a stack, JavaScriptCore its `displayName` - and the reporter leaves the frames so named out of
// what it sends (ownFramesOut). Where an engine prints neither (Firefox, in a minified build), the frame stays.
const OWN_FRAME = /^\s*(?:at\s+(?:async\s+)?)?mybeast(?:Fetch|XhrOpen|XhrSend|Console)(?:\s|@|$)/;

/** A stack without this SDK's own wrappers' frames; anything that is no string as it came. */
export function ownFramesOut(stack) {
    if (typeof stack !== 'string' || !stack.includes('mybeast')) return stack;

    return stack
        .split('\n')
        .filter((line) => !OWN_FRAME.test(line))
        .join('\n');
}

// The same frame is what a browser names when a call that crosses a wrapper makes it report something by itself - a
// connection its policy blocked, a deprecated way of calling: the file it gives as the place of the code is this
// one, whoever called. So what counts those reports (browser-reports.js) asks which file that is.
const FRAME_FILE = /([a-z][a-z0-9+.-]*:\/\/[^\s()]+?):\d+(?::\d+)?\)?$/i;

/** The address of the file these wrappers are in, as this engine prints it in a stack; null where it prints none. */
export function wrapperFile() {
    try {
        for (const line of String(new Error().stack ?? '').split('\n')) {
            const found = line.trim().match(FRAME_FILE);
            if (found) return found[1];
        }
    } catch {
        /* an engine with no stack */
    }

    return null;
}

function mark(wrapper, alias) {
    wrapper[WRAPPED] = true;
    try {
        Object.defineProperty(wrapper, 'name', { value: alias, configurable: true });
        Object.defineProperty(wrapper, 'displayName', { value: alias, configurable: true });
    } catch {
        /* a name that cannot be set is only a name */
    }
    return wrapper;
}

/**
 * @param {{fetch?: Function, XMLHttpRequest?: Function}} win
 * @param {{record: (message: string, data: object) => void, own: (url: string) => boolean, base: () => string, now: () => number}} hooks
 * @returns {() => void} restores the originals
 */
export function instrumentHttp(win, { record, own, base, now }) {
    const restores = [];

    // `failed`: what a fetch was rejected with, noted beside the host it went to (calls.js).
    function done(url, method, started, status, failed = undefined) {
        try {
            if (own(url)) return;
            const host = callHost(url, base());
            record(callTarget(url, base()), { method, status, ms: Math.max(0, Math.round(now() - started)), ...(host ? { host } : {}) });
            if (failed !== undefined && host) noteCall(failed, host);
        } catch {
            /* bookkeeping never reaches the page */
        }
    }

    const original = win.fetch;
    if (typeof original === 'function' && !original[WRAPPED]) {
        const wrapped = mark(function (input, init) {
            const started = now();
            let url = '';
            let method = 'GET';
            try {
                // A Request carries its own url and method; the second argument overrides the method.
                url = typeof input === 'string' ? input : (input?.url ?? String(input));
                const requested = input && typeof input === 'object' ? input.method : undefined;
                method = String(init?.method ?? requested ?? 'GET').toUpperCase();
            } catch {
                /* an odd argument: the real fetch will say what is wrong with it */
            }

            let result;
            try {
                result = original.apply(this, arguments);
            } catch (error) {
                done(url, method, started, 0, error);
                throw error;
            }

            // The caller gets a promise that settles as the original does - the same response, the same reason
            // thrown on. Not the original with a branch of ours beside it: any `then` on a promise marks it handled,
            // so a failed fetch nobody awaited would stop being an unhandled rejection - the page's own error, and
            // one this SDK reports, gone because we looked.
            if (result && typeof result.then === 'function') {
                return result.then(
                    (response) => {
                        done(url, method, started, Number(response?.status) || 0);
                        return response;
                    },
                    (reason) => {
                        done(url, method, started, 0, reason);
                        throw reason;
                    },
                );
            }

            return result;
        }, 'mybeastFetch');

        // What the fetch it stands for carries stays readable on it: a framework that marked the one it patched
        // (Next.js) still finds its mark, and does not patch it again.
        for (const key of Reflect.ownKeys(original)) {
            if (key === 'name' || key === 'length' || key === 'prototype' || key === 'displayName' || key === WRAPPED) continue;
            try {
                Object.defineProperty(wrapped, key, Object.getOwnPropertyDescriptor(original, key));
            } catch {
                /* one that cannot be copied stays the original's */
            }
        }

        win.fetch = wrapped;
        restores.push(() => {
            if (win.fetch === wrapped) win.fetch = original;
        });
    }

    const proto = win.XMLHttpRequest?.prototype;
    if (proto && typeof proto.open === 'function' && typeof proto.send === 'function' && !proto.open[WRAPPED]) {
        const open = proto.open;
        const send = proto.send;

        const wrappedOpen = mark(function (method, url) {
            try {
                this[XHR] = { method: String(method).toUpperCase(), url: String(url) };
            } catch {
                /* see above */
            }
            return open.apply(this, arguments);
        }, 'mybeastXhrOpen');

        const wrappedSend = mark(function () {
            const meta = this[XHR];
            if (meta) {
                try {
                    const started = now();
                    // loadend comes after load, error, abort and timeout alike; status is 0 when nothing answered.
                    this.addEventListener('loadend', () => done(meta.url, meta.method, started, Number(this.status) || 0), { once: true });
                } catch {
                    /* see above */
                }
            }
            return send.apply(this, arguments);
        }, 'mybeastXhrSend');

        proto.open = wrappedOpen;
        proto.send = wrappedSend;
        restores.push(() => {
            if (proto.open === wrappedOpen) proto.open = open;
            if (proto.send === wrappedSend) proto.send = send;
        });
    }

    return () => restores.forEach((restore) => restore());
}

/** One console argument as breadcrumb text: a string as it is, an Error by its message, anything else by its type. */
function consoleWord(value) {
    if (typeof value === 'string') return value;
    if (value instanceof Error) return `[${value.name || 'Error'}: ${value.message}]`;
    if (value === null) return '[null]';
    if (Array.isArray(value)) return '[array]';
    return `[${typeof value}]`;
}

/**
 * @param {{console?: Console}} win
 * @param {(level: string, text: string) => void} record
 * @returns {() => void} restores the originals
 */
export function instrumentConsole(win, record) {
    const target = win.console;
    const restores = [];

    for (const level of ['error', 'warn']) {
        const original = target?.[level];
        if (typeof original !== 'function' || original[WRAPPED]) continue;

        const wrapped = mark(function () {
            try {
                record(level, Array.from(arguments, consoleWord).join(' ').slice(0, CONSOLE_MAX));
            } catch {
                /* see above */
            }
            return original.apply(this, arguments);
        }, 'mybeastConsole');

        target[level] = wrapped;
        restores.push(() => {
            if (target[level] === wrapped) target[level] = original;
        });
    }

    return () => restores.forEach((restore) => restore());
}

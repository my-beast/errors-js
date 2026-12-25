// The browser's own reports: what no try/catch sees. A script, a style or an image the page's content security policy
// blocked; an API the browser says it will remove (a deprecation); something the browser refused to do (an
// intervention). Counted in the page and sent as numbers - POST /v1/browser-reports, the request an error is -, so the
// service keeps how often each happened, on how many pages and since which release. Never an event, never an issue.
//
// Off unless the host asks (`browserReports`): with it off nothing here listens and nothing is sent.
//
// Two ways a browser tells a page, and both are heard:
// - a ReportingObserver (Chrome, Edge) hands over every report of the document, also the ones from before this code
//   ran - an inline script the policy blocked while the page was still being read;
// - the document's `securitypolicyviolation` event (every browser), from the moment this listens.
// A violation both tell of is counted once: for each kind of report the page keeps how many each way gave, and sends
// the larger number.
//
// Privacy, fail closed - what leaves the page is only:
// - a blocked address as its origin (`https://cdn.example.com`), `self` for the page's own, a scheme alone for what is
//   no web address (`data:`, `chrome-extension:`), or the browser's word (`inline`, `eval`);
// - where the code that did it is, the same way: `self`, another origin, a scheme, or nothing - and nothing when the
//   call crossed this SDK's own fetch or XMLHttpRequest wrapper: the browser then names the wrapper's file, whoever
//   called (a connection the policy blocked, a deprecation or an intervention of those two);
// - the document as its path, an id in it as `*` (`/orders/*`);
// - a deprecation's or an intervention's id and words, an address in the words cut to its origin (a browser's or a
//   standard's own documentation keeps its path) and a key as its kind's marker (key-shapes.js).
// Never a query string, a script sample, a referrer, the policy's text, a line or a column.
//
// Repeats are folded: one post holds each kind of report once, with how many times. The first post goes two seconds
// after the first report, later ones ever further apart, the last as the page is left.

import { markKeys } from './key-shapes.js';
import { bodyOf, simplePost } from './transport.js';

const KINDS = ['policy', 'deprecation', 'intervention'];
// What a ReportingObserver calls them.
const TYPES = { policy: 'csp-violation', deprecation: 'deprecation', intervention: 'intervention' };

// The browser's words for what was blocked and has no address.
const WORDS = new Set(['inline', 'eval', 'wasm-eval', 'trusted-types-policy', 'trusted-types-sink', 'self']);
const WEB = new Set(['http:', 'https:', 'ws:', 'wss:']);
const SCHEME_ALONE = /^[a-z][a-z0-9+.-]{0,31}$/;
const SCHEME = /^[a-z][a-z0-9+.-]{0,31}:$/;
const ORIGIN = /^(https?|wss?):\/\/(\[[0-9a-f:.]{2,45}\]|[a-z0-9._-]{1,253})(:[0-9]{1,5})?$/;
const DIRECTIVE = /^[a-z][a-z0-9-]{1,63}$/;
const BROWSER_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const HEX = /^[0-9a-f]{8,}$/i;
const TOKEN = /^[A-Za-z0-9_\-.=~]{20,}$/;

// An address in the browser's words: anything with a scheme and "//", and what a data: or blob: address holds.
const ADDRESS = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>`]+|\b(?:data|blob):[^\s"'<>`]+/gi;
// Whose pages a browser's words point to, to read more: these keep their path. Each a host and what is under it.
const DOCUMENTATION = [
    'chromestatus.com',
    'developer.chrome.com',
    'developers.google.com',
    'web.dev',
    'goo.gle',
    'g.co',
    'crbug.com',
    'chromium.org',
    'w3.org',
    'whatwg.org',
    'developer.mozilla.org',
    'webkit.org',
    'github.com',
];

const MAX_PAGE = 200;
const MAX_WORDS = 500;
const MAX_COUNT = 100000; // the contract's
const MAX_ENTRIES = 50; // the contract's: kinds of report in one post
const MAX_KINDS = 200; // kinds of report one page load keeps; what comes after is not counted
const MAX_POSTS = 30; // posts one page load sends by its timer; the one as the page is left is beside them
// How long after a report the next post goes: soon at first, then ever further apart.
const WAITS = [2000, 30000, 60000, 120000, 300000, 600000];
// What a call through the SDK's own wrappers (instrument.js) can make a browser report: a blocked connection, and
// what it says of the two wrapped ways of calling.
const WRAPPED_DIRECTIVE = 'connect-src';
const WRAPPED_ID = /xmlhttprequest|fetch/i;

/**
 * Where an address is, never more than its origin: `self` for the page's own origin, another origin, a scheme alone
 * for what is no web address, or the browser's own word. Null when it names nothing that can be read.
 *
 * @param {unknown} address what the browser gave: an address, a scheme ("data"), a word ("inline")
 * @param {string|null} [origin] the page's own origin
 * @returns {string|null}
 */
export function placeOf(address, origin = null) {
    if (typeof address !== 'string') return null;

    const value = address.trim();
    if (value === '') return null;

    const word = value.toLowerCase();
    if (WORDS.has(word)) return word;
    // Chrome names a scheme alone, with no colon: "data", "blob", "chrome-extension".
    if (SCHEME_ALONE.test(word)) return `${word}:`;

    let url;
    try {
        url = new URL(value);
    } catch {
        return null;
    }

    const scheme = url.protocol.toLowerCase();
    if (!WEB.has(scheme)) return SCHEME.test(scheme) ? scheme : null;

    const place = `${scheme}//${url.host.toLowerCase()}`;
    if (origin !== null && place === origin) return 'self';

    return ORIGIN.test(place) ? place : null;
}

/** A part of a path that names one thing among many: digits, a UUID, a ULID, a hash, a token, an e-mail address, a key. */
function isId(part) {
    let plain = part;
    try {
        plain = decodeURIComponent(part);
    } catch {
        /* as it stands */
    }

    return (
        /^\d+$/.test(plain) ||
        UUID.test(plain) ||
        ULID.test(plain) ||
        (HEX.test(plain) && /\d/.test(plain)) ||
        (TOKEN.test(plain) && /[A-Za-z]/.test(plain) && /\d/.test(plain)) ||
        plain.includes('@') ||
        markKeys(plain) !== plain
    );
}

/**
 * A document as its path: no origin, no query, no fragment, an id in it as `*`.
 *
 * @param {unknown} address
 * @param {string} [base] the page's own address
 * @returns {string}
 */
export function pageOf(address, base = 'http://localhost') {
    let path;
    try {
        path = new URL(String(address ?? ''), base).pathname;
    } catch {
        return '/';
    }

    const page = path
        .split('/')
        .map((part) => (part !== '' && isId(part) ? '*' : part))
        .join('/')
        .slice(0, MAX_PAGE);

    return page.startsWith('/') ? page : '/';
}

function cutAddress(found) {
    const tail = found.match(/[)\].,;:'"!?]+$/)?.[0] ?? '';
    const address = tail === '' ? found : found.slice(0, -tail.length);

    let url;
    try {
        url = new URL(address);
    } catch {
        return `[address]${tail}`;
    }

    const scheme = url.protocol.toLowerCase();
    if (!WEB.has(scheme)) return `${scheme}…${tail}`;

    const origin = `${scheme}//${url.host.toLowerCase()}`;
    const host = url.hostname.toLowerCase();
    if (DOCUMENTATION.some((known) => host === known || host.endsWith(`.${known}`))) return `${origin}${url.pathname}${tail}`;

    const more = url.pathname !== '/' || url.search !== '' || url.hash !== '';

    return `${origin}${more ? '/…' : address.endsWith('/') ? '/' : ''}${tail}`;
}

/**
 * The browser's words as they leave the page: a key as its kind's marker, an address cut to its origin (documentation
 * keeps its path), never a query; one line, at most 500 characters.
 *
 * @param {unknown} text
 * @returns {string}
 */
export function wordsOf(text) {
    return markKeys(String(text ?? ''))
        .replace(ADDRESS, cutAddress)
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MAX_WORDS);
}

/** "2027-03-01" from what the browser gives as the day it expects to remove an API: a Date, or its words. */
function dayOf(value) {
    if (value === null || value === undefined || value === '') return null;
    try {
        const date = value instanceof Date ? value : new Date(value);

        return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : null;
    } catch {
        return null;
    }
}

/** Which kinds the host asked for: `true` is all three; a list names them; anything else is none. */
export function kindsOf(wanted) {
    if (wanted === true) return [...KINDS];
    if (!Array.isArray(wanted)) return [];

    return KINDS.filter((kind) => wanted.includes(kind));
}

/**
 * What a page does with the browser's own reports: counts them, and posts the numbers.
 *
 * @param {{
 *   win?: Window, client: ReturnType<import('./client.js').init>, send: typeof fetch, now?: () => number,
 *   release?: string|null, wanted?: boolean|string[], wrapperFile?: string|null,
 *   setTimeout?: (fn: () => void, ms: number) => unknown, clearTimeout?: (id: unknown) => void,
 * }} options `wrapperFile`: the file the SDK's fetch and XMLHttpRequest wrappers are in while they are installed
 */
export function browserReports({ win, client, send, release = null, wanted = false, wrapperFile = null, setTimeout: later, clearTimeout: cancel }) {
    const kinds = kindsOf(wanted);
    const wait = later ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
    const stop = cancel ?? ((id) => globalThis.clearTimeout(id));
    /** page => (what it is => its entry) */
    const pages = new Map();
    let held = 0; // kinds of report kept in this page load
    let posts = 0; // posts the timer sent
    let planned = false;
    let timer;

    const base = () => win?.location?.href ?? 'http://localhost';
    const own = () => {
        try {
            return new URL(base()).origin;
        } catch {
            return null;
        }
    };
    /**
     * Where the code that did it is. A call that crossed one of the SDK's own wrappers is made, to the browser, by
     * the wrapper: its file is then no word on whose code it was, and none is sent.
     */
    const sourceOf = (file, crossesWrapper) => (crossesWrapper && wrapperFile !== null && file === wrapperFile ? null : placeOf(file, own()));

    /** One report, by one of the two ways (`by`): counted under what it is, on its page. */
    function count(by, document, what) {
        const page = pageOf(document ?? base(), base());
        const key = JSON.stringify([what.kind, what.name, what.blocked ?? what.words, what.source, what.report_only === true]);
        let entries = pages.get(page);
        let entry = entries?.get(key);

        if (!entry) {
            if (held >= MAX_KINDS) return;
            held++;
            entry = { what, event: 0, observer: 0, sent: 0 };
            if (!entries) pages.set(page, (entries = new Map()));
            entries.set(key, entry);
        }

        entry[by]++;
        if (what.removal && !entry.what.removal) entry.what.removal = what.removal;
        plan();
    }

    /** A policy violation, as the event or the observer's report gives it (the two name the same things). */
    function violation(by, { directive, blocked, source, disposition, document }) {
        if (!kinds.includes('policy')) return;

        const name = String(directive ?? '').toLowerCase();
        if (!DIRECTIVE.test(name)) return;
        // The SDK's own call, blocked by the policy: posting that would only be blocked again, and again.
        if (typeof blocked === 'string' && /^[a-z][a-z0-9+.-]*:\/\//i.test(blocked) && client.isOwn(blocked, base())) return;

        count(by, document, {
            kind: 'policy',
            name,
            blocked: placeOf(blocked, own()) ?? 'unknown',
            source: sourceOf(source, name === WRAPPED_DIRECTIVE),
            ...(disposition === 'report' ? { report_only: true } : {}),
        });
    }

    /** A deprecation or an intervention: the browser's id and words. */
    function notice(kind, document, body) {
        if (!kinds.includes(kind)) return;

        const name = String(body?.id ?? '');
        const words = wordsOf(body?.message);
        if (!BROWSER_ID.test(name) || words === '') return;

        count('observer', document, {
            kind,
            name,
            words,
            source: sourceOf(body?.sourceFile, WRAPPED_ID.test(name)),
            ...(kind === 'deprecation' ? { removal: dayOf(body?.anticipatedRemoval) } : {}),
        });
    }

    const onViolation = (event) => {
        try {
            violation('event', {
                directive: event?.effectiveDirective || event?.violatedDirective,
                blocked: event?.blockedURI,
                source: event?.sourceFile,
                disposition: event?.disposition,
                document: event?.documentURI,
            });
        } catch {
            /* counting must never become the error */
        }
    };

    const onReports = (reports) => {
        for (const report of reports ?? []) {
            try {
                const body = report?.body;
                if (report?.type === TYPES.policy) {
                    violation('observer', {
                        directive: body?.effectiveDirective,
                        blocked: body?.blockedURL,
                        source: body?.sourceFile,
                        disposition: body?.disposition,
                        document: body?.documentURL ?? report?.url,
                    });
                } else if (report?.type === TYPES.deprecation) notice('deprecation', report?.url, body);
                else if (report?.type === TYPES.intervention) notice('intervention', report?.url, body);
            } catch {
                /* see above */
            }
        }
    };

    /** How many of an entry are not sent yet: of the two ways, the one that saw more. */
    const due = (entry) => Math.max(entry.event, entry.observer) - entry.sent;

    /** Posts what is not sent yet, a post a page. */
    function flush() {
        for (const [page, entries] of pages) {
            const reports = [];

            for (const entry of entries.values()) {
                if (reports.length >= MAX_ENTRIES) break; // the rest go with the next post
                const times = Math.min(MAX_COUNT, due(entry));
                if (times < 1) continue;
                entry.sent += times;
                reports.push({ ...entry.what, count: times });
            }

            if (reports.length === 0) continue;

            const id = globalThis.crypto?.randomUUID?.() ?? null;
            const body = { ...(id ? { id } : {}), release, env: client.env, page, reports };

            try {
                Promise.resolve(send(client.ingestUrl('/v1/browser-reports'), simplePost(bodyOf(body), { keepalive: true }))).catch(() => {});
            } catch {
                /* fire and forget */
            }
        }
    }

    const waits = () => [...pages.values()].some((entries) => [...entries.values()].some((entry) => due(entry) > 0));

    /** A post is planned once something waits: by the timer, at most so many a page load. */
    function plan() {
        if (planned || posts >= MAX_POSTS) return;

        planned = true;
        timer = wait(() => {
            planned = false;
            posts++;
            flush();
            if (waits()) plan(); // more kinds than one post holds
        }, WAITS[Math.min(posts, WAITS.length - 1)]);
    }

    function unplan() {
        if (planned) stop(timer);
        planned = false;
    }

    /** The page is left, or put away: what waits goes now - a later timer may never fire. */
    const onLeave = (event) => {
        if (event?.type === 'visibilitychange' && win?.document?.visibilityState !== 'hidden') return;
        unplan();
        flush();
    };

    return {
        /** Starts listening when the host asked for it. Returns the undo. */
        listen() {
            if (kinds.length === 0 || !client || !win) return () => {};

            const doc = win.document;
            let observer = null;

            if (kinds.includes('policy')) doc?.addEventListener?.('securitypolicyviolation', onViolation);

            try {
                if (typeof win.ReportingObserver === 'function') {
                    observer = new win.ReportingObserver(onReports, { types: kinds.map((kind) => TYPES[kind]), buffered: true });
                    observer.observe();
                }
            } catch {
                observer = null; // a browser that has the name and not the thing
            }

            win.addEventListener?.('pagehide', onLeave);
            doc?.addEventListener?.('visibilitychange', onLeave);

            return () => {
                doc?.removeEventListener?.('securitypolicyviolation', onViolation);
                win.removeEventListener?.('pagehide', onLeave);
                doc?.removeEventListener?.('visibilitychange', onLeave);
                try {
                    observer?.disconnect?.();
                } catch {
                    /* gone already */
                }
                unplan();
            };
        },

        /** Posts what waits, now. For a host that knows the page is about to go, and for tests. */
        flush() {
            unplan();
            flush();
        },
    };
}

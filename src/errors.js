// Browser errors: uncaught errors, unhandled rejections and React's own,
// sent to the service as they happen - POST /v1/browser-errors, a CORS-simple request that rides keepalive, so a
// report survives the page crashing or unloading. Fire and forget: it never throws and never retries.
//
// What it sends besides the error: the steps before it (clicks, page changes, the page's own calls, what it wrote to
// console.error and console.warn, its own notes), the error's `cause` chain, the host's tags and level and fingerprint.
// A call of this SDK's own, or of another My Beast SDK on the page, is not the page's and is no step; nor is one to
// an address the host names in `ignoreCalls` (own.js).
//
// A page left open for a day keeps reporting: the same error is sent at most once in 5 minutes, and at most
// `maxReports` (10) reports go in any 5 minutes - both are about time, not about the page load.
//
// Privacy, fail closed: breadcrumbs carry paths (never queries) and pressed controls' labels; a label leaves starred
// unless the host gives `maskLabel` (keeping its own UI words readable and starring everything else, say), and inside
// `privateSelector` it always leaves starred - an aria-label built from a person's name is that person's. A call is
// recorded by method, path, status and time - never a body, a header or a query value. A key in any text it sends - the
// message, a stack, a cause, a step, a tag - leaves as its kind's marker (key-shapes.js: `[secret:stripe]`), so the
// page's own key is named to its team and never sent; the service scrubs the rest on arrival.
//
// A promise is rejected with any value there is, and of one that is no Error an Error is made here, with a stack of
// this SDK's own: 0, "0" and Error("0") would read the same. So a report says beside it what kind of value it was
// (`reason_type`, a word and never the value) and whose the stack is (`stack_from`).
//
// A page still on an old release that can't load a file of its own code is told once a page load, as an old page
// (oldpage.js), and with `reloadOldPages` reloads once.
//
// With `browserReports` the page also counts what the browser reports by itself - what its content security policy
// blocked, deprecations, interventions - and posts the numbers (browser-reports.js). Off unless asked.

import { linkTarget, pathOnly, placesOnly } from './address.js';
import { browserReports } from './browser-reports.js';
import { componentOf } from './component.js';
import { instrumentConsole, instrumentHttp, ownFramesOut, wrapperFile } from './instrument.js';
import { markKeys } from './key-shapes.js';
import { oldPageOf, oldPages } from './oldpage.js';
import { cleanAddresses, isAmong, saidOwn } from './own.js';
import { cleanFingerprint, cleanTags, levelOr, mergeTags, tagValue } from './tags.js';
import { bodyOf, simplePost } from './transport.js';

const MAX_BREADCRUMBS = 30; // the contract's limit
const MAX_CAUSES = 4;
const WINDOW_MS = 5 * 60 * 1000;
const MAX_DATA = 6;

// Noise that is not the host's to fix: extensions, cross-origin scripts, a benign Chrome layout warning.
const IGNORED = [/ResizeObserver loop/i, /^Script error\.?$/i, /chrome-extension:|moz-extension:|safari-extension:/i];

/** Every letter and digit as a star: the shape stays, the words go. */
export const star = (text) => String(text).replace(/[\p{L}\p{N}]/gu, '*');

/** "7F3A9C21" - what a person quotes; the service's reference for the same event. */
export const referenceFor = (eventId) => eventId.replace(/-/g, '').slice(-8).toUpperCase();

/** What the page was given, by its kind: a word of the contract, never the value, a class's name or a key of it. */
function reasonType(value) {
    if (value instanceof Error) return 'error';
    if (value === null) return 'null';
    return value === '' ? 'empty' : typeof value;
}

function toError(value) {
    if (value instanceof Error) return value;
    // NaN and the infinities are numbers JSON has no word for: it calls them null.
    if (typeof value === 'string' || typeof value === 'number') return new Error(String(value));
    try {
        return new Error(JSON.stringify(value)?.slice(0, 500) ?? String(value));
    } catch {
        return new Error(String(value));
    }
}

function uuid() {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
    return null; // the service mints one
}

/** What a thrown value says, as a cause: an error as it is, a string or anything else as a `Cause`. */
function causeOf(value) {
    if (value instanceof Error) {
        return {
            name: String(value.name || 'Error').slice(0, 200),
            message: markKeys(String(value.message ?? '')).slice(0, 2000),
            stack: value.stack ? placesOnly(markKeys(ownFramesOut(String(value.stack)))).slice(0, 20000) : null,
        };
    }

    return { name: 'Cause', message: markKeys(toError(value).message).slice(0, 2000), stack: null };
}

/** The `cause` chain of an error, nearest first, up to 4 deep; a cycle ends it. */
export function causesOf(error) {
    const causes = [];
    const seen = new Set([error]);

    for (let current = error?.cause; current !== undefined && current !== null && causes.length < MAX_CAUSES; current = current?.cause) {
        if (seen.has(current)) break;
        seen.add(current);
        causes.push(causeOf(current));
        if (typeof current !== 'object') break; // a string has no cause of its own
    }

    return causes;
}

/** The first frame of a stack: the line Chrome prints before it ("TypeError: msg") is not one. */
function firstFrame(stack, message) {
    const head = String(message).split('\n')[0];
    const line = String(stack ?? '')
        .split('\n')
        .map((l) => l.trim())
        .find((l) => l !== '' && !(head !== '' && l.includes(head)));

    return line ?? '';
}

/**
 * Whether a stack names a place. What a browser rejects with by itself - a part of the page that didn't load, the
 * clipboard, AbortSignal.timeout() - has a stack of its words alone. Chrome prints the words first, and they may end as a
 * place does.
 */
function namesAPlace(stack, message) {
    const at = stack.indexOf(message);
    const words = at >= 0 && /^(?:[^\n@]*: )?$/.test(stack.slice(0, at)) ? at + message.length : 0;

    return /(?:^\s*at\s|@).*:\d+:\d+\)?\s*$/m.test(stack.slice(words));
}

/** Keeps a breadcrumb's `data` to what the contract takes: at most 6 entries of string, number, boolean or null. */
function cleanData(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return undefined;

    const out = {};
    for (const key of Object.keys(data)) {
        if (Object.keys(out).length >= MAX_DATA) break;
        const value = data[key];
        if (typeof value === 'string') out[key] = markKeys(value).slice(0, 100);
        else if (typeof value === 'boolean' || value === null || (typeof value === 'number' && Number.isFinite(value))) out[key] = value;
    }

    return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * @param {ReturnType<import('./client.js').init>} client
 * @param {{
 *   window?: Window, fetch?: typeof fetch,
 *   release?: string|null, maxReports?: number, ignore?: RegExp[], privateSelector?: string,
 *   http?: boolean, ignoreCalls?: string[], console?: boolean, tags?: object, now?: () => number,
 *   currentPage?: () => (string|null), currentRecording?: () => ({id: string, startedAt: number}|null),
 *   maskLabel?: (label: string, element: Element) => string, onReported?: (detail: object) => void,
 *   reloadOldPages?: boolean, onOldPage?: (info: object) => void,
 *   browserReports?: boolean|Array<'policy'|'deprecation'|'intervention'>,
 * }} options
 */
export function createErrorReporter(client, options = {}) {
    const win = options.window ?? globalThis.window;
    const send = options.fetch ?? ((...args) => globalThis.fetch(...args));
    const now = options.now ?? (() => Date.now());
    const maxReports = options.maxReports ?? 10;
    const ignore = [...IGNORED, ...(options.ignore ?? [])];
    const privateSelector = options.privateSelector ?? '[data-mybeast-private]';
    const ignoredCalls = cleanAddresses(options.ignoreCalls);
    const breadcrumbs = [];
    let tags = cleanTags(options.tags);
    const lastSent = new Map(); // the same error -> when it was last sent
    let stamps = []; // when each report in the last 5 minutes was sent
    let lastReference = null;
    let restore = null;
    const old = oldPages({
        win,
        now,
        release: options.release ?? client?.release ?? null,
        reload: options.reloadOldPages === true,
        onOldPage: options.onOldPage,
    });
    // What the browser reports by itself, as numbers: only when the host asks (its own option, else the server's word).
    const reports = browserReports({
        win,
        client,
        send,
        release: options.release ?? client?.release ?? null,
        wanted: options.browserReports ?? client?.browserReports ?? false,
        // While the page's calls are wrapped, the browser names the wrapper's file for what such a call makes it report.
        wrapperFile: options.http !== false ? wrapperFile() : null,
        setTimeout: options.setTimeout,
        clearTimeout: options.clearTimeout,
    });

    function crumb(category, message, data = undefined, max = 200) {
        const entry = { at: new Date(now()).toISOString().slice(11, 23), category, message: markKeys(message).slice(0, max) };
        const clean = cleanData(data);
        if (clean) entry.data = clean;
        breadcrumbs.push(entry);
        if (breadcrumbs.length > MAX_BREADCRUMBS) breadcrumbs.shift();
    }

    /**
     * The page's own note. (message, data?) - the older (category, message) still works: a string second argument is
     * the message, the first its category.
     */
    function addBreadcrumb(message, data) {
        try {
            if (typeof data === 'string') crumb(String(message).slice(0, 30), data);
            else crumb('note', message, data);
        } catch {
            /* a note must never become the error */
        }
    }

    /**
     * True when this error may go out now - and records that it does: the same one once in 5 minutes, any 10 in 5 minutes.
     * An error React could not catch is no repeat of the one a boundary caught a minute before: this time the app is
     * gone. A report that doesn't say what became of it is a repeat of either.
     */
    function admit(key, outcome) {
        const at = now();
        for (const [known, when] of lastSent) if (at - when >= WINDOW_MS) lastSent.delete(known);
        stamps = stamps.filter((when) => at - when < WINDOW_MS);

        const repeats = (outcome ? ['', outcome] : ['', 'caught', 'uncaught']).some((told) => lastSent.has(`${told}\n${key}`));
        if (repeats || stamps.length >= maxReports) return false;

        lastSent.set(`${outcome ?? ''}\n${key}`, at);
        stamps.push(at);
        return true;
    }

    /** What the host calls the part of it that is on screen (component.js). One that cannot say now says nothing, and the error is told. */
    function onScreen() {
        try {
            return componentOf(options.currentPage?.());
        } catch {
            return null;
        }
    }

    /** @mybeast/sessions' recording. One that fails names none, and the error is told. */
    function recordingNow() {
        try {
            return options.currentRecording?.() ?? null;
        } catch {
            return null;
        }
    }

    /** @returns {string|null} the report's reference, or null when it was not sent */
    function report({ name, message, stack, kind, causes, componentStack, level, callTags, fingerprint, oldPage, reason, stackFrom, outcome }) {
        // Where the page's own code stood, not where this SDK watched it from.
        stack = ownFramesOut(stack);
        if (!client || ignore.some((re) => re.test(message) || re.test(stack ?? ''))) return null;
        if (!admit(`${reason ?? ''}\n${name}\n${message}\n${firstFrame(stack, message)}`, outcome)) return null;

        const eventId = uuid();
        const recording = recordingNow();
        const merged = mergeTags(tags, callTags);
        const body = {
            ...(eventId ? { event_id: eventId } : {}),
            name: name.slice(0, 200),
            message: markKeys(message).slice(0, 2000),
            kind,
            ...(levelOr(level, null) ? { level } : {}),
            url: win?.location?.pathname ?? '/',
            stack: stack ? placesOnly(markKeys(stack)).slice(0, 20000) : null,
            ...(causes?.length ? { causes } : {}),
            component: onScreen(),
            component_stack: componentStack ? placesOnly(markKeys(componentStack)).slice(0, 5000) : null,
            ...(reason ? { reason_type: reason } : {}),
            ...(stack && stackFrom && namesAPlace(stack, message) ? { stack_from: stackFrom } : {}),
            ...(outcome ? { react_outcome: outcome } : {}),
            breadcrumbs: [...breadcrumbs],
            ...(Object.keys(merged).length > 0 ? { tags: merged } : {}),
            ...(fingerprint ? { fingerprint } : {}),
            ...(oldPage ? { old_page: oldPage } : {}),
            release: options.release ?? client.release ?? null,
            env: client.env,
            ...(recording
                ? { recording_id: recording.id, recording_at_ms: Math.max(0, Math.round(now() - recording.startedAt)) }
                : {}),
        };

        send(client.ingestUrl('/v1/browser-errors'), simplePost(bodyOf(body), { keepalive: true })).catch(() => {});

        lastReference = eventId ? referenceFor(eventId) : null;
        try {
            options.onReported?.({ name: body.name, message: body.message, reference: lastReference });
        } catch {
            /* the report is out: its reference is given all the same */
        }

        return lastReference;
    }

    /**
     * @param {unknown} value
     * @param {{kind?: string, componentStack?: string|null, level?: string, tags?: object, fingerprint?: string[]}} [opts]
     * @returns {string|null} the report's reference, or null when it was not sent (ignored, a repeat, over the cap)
     */
    function captureException(value, opts = {}) {
        return capture(value, opts);
    }

    /**
     * What this SDK knows of it besides the value, which no caller of captureException() says.
     *
     * `by`: the old page's sign when the caller knows it (Vite's own event), else what the error says. `made`: the
     * Error was made here of the browser's words, so what was thrown is not known. `outcome`: what React told became of it.
     */
    function capture(value, { kind = 'manual', componentStack = null, level, tags: callTags, fingerprint } = {}, { by = null, made = false, outcome = null } = {}) {
        try {
            if (old.leaving()) return null; // the page reloads: what it says on its way out is no news
            const error = toError(value);
            const page = client ? old.check(error, by) : null;
            if (page?.skip) return null; // its old files were told of once already

            const reference = report({
                name: String(error.name || 'Error'),
                message: String(error.message || 'Unknown error'),
                stack: String(error.stack || ''),
                kind,
                causes: causesOf(error),
                componentStack,
                level,
                callTags,
                fingerprint: cleanFingerprint(fingerprint),
                oldPage: page?.page,
                reason: made ? null : reasonType(value),
                stackFrom: value === error && !made ? 'reason' : 'capture',
                outcome,
            });
            page?.then();

            return reference;
        } catch {
            return null; // Reporting must never become the error.
        }
    }

    /** Something the page says in words: no error object, no stack. */
    function captureMessage(text, { level, tags: callTags, fingerprint } = {}) {
        try {
            if (old.leaving()) return null;

            return report({
                name: 'Message',
                message: String(text ?? '') || 'Empty message',
                stack: null,
                kind: 'message',
                level,
                callTags,
                fingerprint: cleanFingerprint(fingerprint),
            });
        } catch {
            return null;
        }
    }

    function setTag(name, value) {
        try {
            if (value === undefined || value === null) {
                delete tags[name]; // no value: the tag goes
                return;
            }
            const clean = tagValue(value);
            // Through cleanTags, so a name or a count that does not fit is dropped like anywhere else.
            if (clean !== undefined) tags = cleanTags({ ...tags, [name]: clean });
        } catch {
            /* see above */
        }
    }

    const setTags = (values) => Object.entries(values ?? {}).forEach(([name, value]) => setTag(name, value));

    /** A pressed control's words. Where `maskLabel` fails or gives no text they leave starred, and the page hears nothing of it. */
    function label(element) {
        const text = element.getAttribute('aria-label') || element.textContent?.trim().slice(0, 40) || element.tagName.toLowerCase();
        if (element.closest(privateSelector)) return star(text);
        try {
            const kept = options.maskLabel?.(text, element);
            if (typeof kept === 'string') return kept;
        } catch {
            /* starred, below */
        }
        return star(text);
    }

    /** Listens on the window: call once, before the app renders. A second call does nothing. */
    function install() {
        if (!win || !client || restore) return;

        const onError = (event) => {
            // A failed <img>/<script> load fires here too, without an error object.
            if (event.error) captureException(event.error, { kind: 'error' });
            else if (event.message) capture(new Error(event.message), { kind: 'error' }, { made: true });
        };
        const onRejection = (event) => captureException(event.reason, { kind: 'unhandledrejection' });
        // Vite's preload helper: a part of the page that didn't load. An error the part's own code threw comes here
        // too, and again as the import's rejection - that one goes the usual way.
        const onPreload = (event) => {
            if (!oldPageOf(event?.payload, win.location?.href)) return;
            capture(event.payload, { kind: 'error' }, { by: 'vite' });
            if (old.leaving()) event.preventDefault?.(); // the page reloads: Vite needn't throw it at the app
        };
        const onPop = () => crumb('navigation', win.location.pathname);
        const onClick = (event) => {
            const target = event.target;
            const element = target && typeof target.closest === 'function' ? target.closest('button, a, [role="button"]') : null;
            if (!element) return;
            if (element.tagName === 'A') {
                crumb('ui.click', `link → ${linkTarget(element.getAttribute('href') || '', win.location.href)}`);
                return;
            }
            crumb('ui.click', label(element));
        };

        win.addEventListener('error', onError);
        win.addEventListener('unhandledrejection', onRejection);
        win.addEventListener('vite:preloadError', onPreload);
        win.addEventListener('popstate', onPop);
        win.document?.addEventListener('click', onClick, true);

        const undo = [old.listen()];
        undo.push(reports.listen());
        if (options.http !== false) {
            undo.push(
                instrumentHttp(win, {
                    record: (message, data) => crumb('http', message, data),
                    // Not the page's doing: this SDK's own calls, the ones the host names, and another My Beast SDK's
                    // on the page (own.js) - read as each call ends, so it does not matter which of the two was
                    // loaded first.
                    own: (url) => {
                        const base = win.location?.href;

                        return client.isOwn(url, base) || isAmong(url, base, ignoredCalls) || isAmong(url, base, saidOwn(win));
                    },
                    base: () => win.location?.href ?? 'http://localhost',
                    now,
                }),
            );
        }
        if (options.console !== false) undo.push(instrumentConsole(win, (level, text) => crumb('console', text, { level }, 300)));

        restore = () => {
            win.removeEventListener?.('error', onError);
            win.removeEventListener?.('unhandledrejection', onRejection);
            win.removeEventListener?.('vite:preloadError', onPreload);
            win.removeEventListener?.('popstate', onPop);
            win.document?.removeEventListener?.('click', onClick, true);
            undo.forEach((fn) => fn());
        };
    }

    /** Takes back what install() put on the window - the listeners, fetch, XMLHttpRequest and console. For tests. */
    function uninstall() {
        restore?.();
        restore = null;
    }

    return {
        install,
        uninstall,
        captureException,
        captureMessage,
        setTag,
        setTags,
        addBreadcrumb,
        /** A page change the router made (history.pushState fires no event): its path only. */
        navigated: (url) => crumb('navigation', pathOnly(url, win?.location?.href)),
        lastReference: () => lastReference,
        /** React 19 root options: errors React caught (boundaries) and ones it could not (the app unmounts). */
        reactRootOptions: ({ onUncaught } = {}) => ({
            onUncaughtError(error, info) {
                capture(error, { kind: 'react', componentStack: info?.componentStack }, { outcome: 'uncaught' });
                onUncaught?.(error, info);
            },
            onCaughtError(error, info) {
                capture(error, { kind: 'react', componentStack: info?.componentStack }, { outcome: 'caught' });
            },
        }),
    };
}

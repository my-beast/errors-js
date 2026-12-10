// Makes the event (schemas/v1/error-event.schema.json) of an error or a message: the exception and its `cause` chain
// as frames, the request as a path and query keys, the host's tags and facts - all scrubbed before they are anything
// else. It writes and sends nothing: the Node reporter spools the event, the edge one posts it.
//
// Nothing here is the host's secret: arguments are never in a stack, a query's values never leave, a `subject` or an
// `account` that is not an id (a name, an e-mail) is left off. No `node:` import - the edge entry uses this file too.

import { callOf } from '../calls.js';
import { scrubText, scrubUrl, scrubValue } from './scrub.js';
import { locate, parseStack, rootOf } from './stack.js';
import { referenceFor, uuid7 } from './uuid.js';
import { cleanFingerprint, cleanTags, levelOr, mergeTags, tagValue } from '../tags.js';

const MAX_CHAIN = 5;
const MAX_CONTEXT_FRAMES = 25;
const MAX_BREADCRUMBS = 30;
const MAX_CONTEXT_JSON = 60_000; // the contract's context is at most 64 KB as JSON
const ID = /^[A-Za-z0-9._:-]{1,64}$/;

const isError = (value) => value instanceof Error || (value && typeof value === 'object' && typeof value.message === 'string' && typeof value.stack === 'string');

/** The class a report names: the error's name; for a plain `Error` made by a subclass, the subclass's. */
function classOf(error) {
    const name = typeof error.name === 'string' && error.name !== '' ? error.name : 'Error';
    const constructorName = error.constructor?.name;

    return (name === 'Error' && typeof constructorName === 'string' && constructorName !== '' && constructorName !== 'Object' ? constructorName : name).slice(0, 255);
}

/** A thrown value that is no error, as text: a string as it is, anything else as JSON. */
function textOf(value) {
    if (typeof value === 'string') return value;
    try {
        return JSON.stringify(value)?.slice(0, 500) ?? String(value);
    } catch {
        return String(value);
    }
}

/**
 * @param {{environment: string, release?: string|null, server?: string|null, tags?: object, appRoot?: string|null, runtime: {node?: string, os?: string, sapi: string}, runtimeTag: string}} config
 * @param {{now?: () => number, readSource?: ((path: string, line: number) => object|null)|null, warn?: (text: string) => void}} [deps]
 */
export function createCapture(config, deps = {}) {
    const now = deps.now ?? (() => Date.now());
    const warn = deps.warn ?? (() => {});
    const root = rootOf(config.appRoot);
    const breadcrumbs = [];
    let tags = cleanTags(config.tags);
    const warned = new Set();

    /** An id the service takes, or null - and one word about it, the first time. */
    function id(value, what) {
        if (value === undefined || value === null || value === '') return null;
        if (typeof value === 'string' && ID.test(value)) return value;
        if (typeof value === 'number' && Number.isSafeInteger(value) && ID.test(String(value))) return String(value);

        if (!warned.has(what)) {
            warned.add(what);
            warn(`My Beast errors: the ${what} is left off - it must be 1-64 of letters, digits and . _ : - (an id, never a name or an e-mail)`);
        }
        return null;
    }

    function frames(stack) {
        let withContext = 0;

        return parseStack(stack).map((parsed) => {
            const where = locate(parsed.file, root);
            const frame = { file: where.file, line: parsed.line, ...(parsed.column > 0 ? { column: parsed.column } : {}), function: parsed.function, in_app: where.in_app };

            if (where.in_app && where.path && deps.readSource && withContext < MAX_CONTEXT_FRAMES) {
                const context = deps.readSource(where.path, parsed.line);
                if (context) {
                    frame.context = context;
                    withContext++;
                }
            }

            return frame;
        });
    }

    /** The error and its causes, outermost first, up to 5. */
    function exceptions(value, topClass = 'Error') {
        const chain = [];
        const seen = new Set();

        for (let current = value; chain.length < MAX_CHAIN; ) {
            const first = chain.length === 0;
            if (isError(current)) {
                const host = callOf(current);
                // The call it failed, when this SDK saw it go: its host alone (calls.js).
                chain.push({ class: classOf(current), message: scrubText(current.message, 2000), frames: frames(current.stack), ...(host ? { call: { host } } : {}) });
            } else {
                chain.push({ class: first ? topClass : 'Cause', message: scrubText(textOf(current), 2000), frames: [] });
            }

            seen.add(current);
            const next = current !== null && typeof current === 'object' ? current.cause : undefined;
            if (next === undefined || next === null || seen.has(next)) break;
            current = next;
        }

        return chain;
    }

    /** The context the contract holds at most 64 KB of: what the host added goes first when it does not fit. */
    function fit(context) {
        for (const drop of ['contexts', 'breadcrumbs', 'request']) {
            if (JSON.stringify(context).length <= MAX_CONTEXT_JSON) break;
            delete context[drop];
        }
        return context;
    }

    /**
     * @param {{error?: unknown, text?: string, stack?: string}} what an error, or a message with the stack of its call
     * @param {{level?: string, tags?: object, fingerprint?: unknown, transaction?: string, request?: {method?: string, url?: string, route?: string}, subject?: unknown, account?: unknown, internal?: boolean, contexts?: object, handledBy?: string}} [opts]
     */
    function build(what, opts = {}) {
        const isMessage = 'text' in what;
        const chain = isMessage
            ? [{ class: 'Message', message: scrubText(what.text || 'Empty message', 2000), frames: frames(what.stack) }]
            : exceptions(what.error);
        if (chain[0].message === '') chain[0].message = 'Unknown error';

        const request = opts.request && typeof opts.request === 'object' ? opts.request : null;
        const method = typeof request?.method === 'string' && request.method !== '' ? request.method.toUpperCase().slice(0, 10) : null;
        const route = typeof request?.route === 'string' && request.route !== '' ? scrubText(request.route, 255) : null;
        const transaction = typeof opts.transaction === 'string' && opts.transaction !== '' ? scrubText(opts.transaction, 255) : route ? `${method ?? ''} ${route}`.trim().slice(0, 255) : null;
        const ownTags = { runtime: config.runtimeTag, handled_by: opts.handledBy === 'request' || request ? 'request' : 'process' };
        const contexts = opts.contexts && typeof opts.contexts === 'object' && !Array.isArray(opts.contexts) ? scrubValue(opts.contexts) : null;
        const at = now();
        const fingerprint = cleanFingerprint(opts.fingerprint);

        const event = {
            event_id: uuid7(at),
            occurred_at: new Date(at).toISOString().replace('Z', '+00:00'),
            platform: 'node',
            level: levelOr(opts.level, 'error'),
            exception_class: chain[0].class,
            message: chain[0].message,
            exceptions: chain,
            transaction,
            request_method: method,
            request_url: scrubUrl(request?.url),
            subject: id(opts.subject, 'subject'),
            account: id(opts.account, 'account'),
            internal: opts.internal === true,
            environment: config.environment,
            release: config.release ?? null,
            server: config.server ?? null,
            ...(fingerprint ? { fingerprint } : {}),
            context: fit({
                runtime: config.runtime,
                tags: { ...mergeTags(tags, opts.tags, 20), ...ownTags },
                ...(route ? { request: { route } } : {}),
                ...(contexts && Object.keys(contexts).length > 0 ? { contexts } : {}),
                ...(breadcrumbs.length > 0 ? { breadcrumbs: [...breadcrumbs] } : {}),
            }),
        };

        return event;
    }

    /** The host's own step; kept (30, oldest dropped) and sent with the next event. */
    function addBreadcrumb(message, data) {
        try {
            const entry = { at: new Date(now()).toISOString(), category: 'note', message: scrubText(message, 200) };
            const clean = {};
            if (data && typeof data === 'object' && !Array.isArray(data)) {
                for (const key of Object.keys(data)) {
                    if (Object.keys(clean).length >= 6) break;
                    const value = scrubValue(data[key]);
                    if (value !== undefined && (typeof value !== 'object' || value === null)) clean[key.slice(0, 64)] = typeof value === 'string' ? value.slice(0, 100) : value;
                }
            }
            if (Object.keys(clean).length > 0) entry.data = clean;
            breadcrumbs.push(entry);
            if (breadcrumbs.length > MAX_BREADCRUMBS) breadcrumbs.shift();
        } catch {
            /* a note must never become the error */
        }
    }

    /**
     * A call the process made (the reporter's fetch, when installed): its method, status and time, and the host alone
     * as its words - a path may hold ids. Kept with the host's own steps, oldest dropped.
     */
    function addCall(data) {
        try {
            const host = typeof data?.host === 'string' && data.host !== '' ? data.host.slice(0, 100) : null;
            const entry = {
                at: new Date(now()).toISOString(),
                category: 'http',
                message: host ?? 'an address',
                data: { method: String(data?.method ?? 'GET').slice(0, 10), status: Number(data?.status) || 0, ms: Number(data?.ms) || 0, ...(host ? { host } : {}) },
            };
            breadcrumbs.push(entry);
            if (breadcrumbs.length > MAX_BREADCRUMBS) breadcrumbs.shift();
        } catch {
            /* see above */
        }
    }

    function setTag(name, value) {
        try {
            if (value === undefined || value === null) delete tags[name];
            else if (tagValue(value) !== undefined) tags = cleanTags({ ...tags, [name]: value });
        } catch {
            /* see above */
        }
    }

    return {
        build,
        addBreadcrumb,
        addCall,
        setTag,
        setTags: (values) => Object.entries(values ?? {}).forEach(([name, value]) => setTag(name, value)),
        referenceFor,
    };
}

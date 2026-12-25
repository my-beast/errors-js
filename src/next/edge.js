// The reporter of Next.js's edge runtime (middleware, edge routes). There is no file system and no process to keep
// timers in, so there is no spool: each event is posted at once with `fetch`, and nothing is awaited - the call
// returns before the post has ended. No source lines either; the request's isolate may end soon, so an event sent
// from a request that ends the moment it has answered may not arrive (`await errors.flush()` waits for the posts, for
// a host that has `event.waitUntil`). It is gzipped when the runtime has CompressionStream, and sent as it is otherwise.
//
// It imports no `node:` module - that is the point of this file being apart from ../node/index.js - and the package's
// `exports` give it to the edge build (`edge-light`). No check-in: an isolate comes and goes, so its beat means nothing.

import { createCapture } from '../node/capture.js';
import { offReporter, resolveConfig, sayOff, serverName } from '../node/config.js';
import { bodyOf } from '../transport.js';
import { requestErrorHandler } from './handler.js';

const TIMEOUT_MS = 3000;

async function body(events) {
    const json = bodyOf({ events });
    if (typeof CompressionStream !== 'function') return { body: json, encoding: null };

    const stream = new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'));

    return { body: new Uint8Array(await new Response(stream).arrayBuffer()), encoding: 'gzip' };
}

/** @param {object} options see types/node.d.ts - `spoolPath`, `appRoot` mean nothing here */
export function init(options = {}) {
    try {
        const config = resolveConfig(options);
        if (!config.on) {
            sayOff(config);
            return offReporter();
        }

        const now = options.now ?? (() => Date.now());
        const send = options.fetch ?? ((...args) => globalThis.fetch(...args));
        const warn = config.quiet ? () => {} : (text) => console.warn(text);
        const capture = createCapture(
            {
                environment: config.environment,
                release: config.release,
                // No host name here: an isolate is no server. A name the host gives (MYBEAST_ERRORS_SERVER) is its own.
                server: serverName(options.server ?? globalThis.process?.env?.MYBEAST_ERRORS_SERVER, config.environment),
                tags: options.tags,
                appRoot: null,
                runtime: { sapi: 'edge' },
                runtimeTag: 'edge',
            },
            { now, warn },
        );
        const pending = new Set();

        async function post(event) {
            const { body: payload, encoding } = await body([event]);
            const response = await send(`${config.url}/v1/errors`, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${config.secret}`,
                    Accept: 'application/json',
                    'Content-Type': 'application/json',
                    ...(encoding ? { 'Content-Encoding': encoding } : {}),
                },
                body: payload,
                keepalive: true,
                signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(TIMEOUT_MS) : undefined,
            });

            return response.status >= 200 && response.status < 300;
        }

        function record(what, opts) {
            try {
                const event = capture.build(what, opts ?? {});
                const sending = post(event).catch(() => false);
                pending.add(sending);
                sending.finally(() => pending.delete(sending));

                return capture.referenceFor(event.event_id);
            } catch {
                return null;
            }
        }

        function captureMessage(text, opts) {
            const holder = {};
            Error.captureStackTrace?.(holder, captureMessage);

            return record({ text: String(text ?? ''), stack: holder.stack }, opts);
        }

        return {
            on: true,
            /** Nothing to listen to here: Next's `onRequestError` is the way in. */
            install() {},
            captureException: (error, opts) => record({ error }, opts),
            captureMessage,
            addBreadcrumb: capture.addBreadcrumb,
            setTag: capture.setTag,
            setTags: capture.setTags,
            /** Waits for the posts on their way; how many arrived. */
            flush: async () => (await Promise.all([...pending])).filter(Boolean).length,
            close() {},
        };
    } catch {
        return offReporter();
    }
}

export { requestErrorHandler };

// Types of @mybeast/errors/node. Written so they need no @types/node: what a Node process offers is described here by shape.

import type { Level, Tags } from './index.js';

/** What `fetch` is asked to do and what comes back: the part of the standard that this SDK uses. */
export type ServerFetch = (
    url: string,
    init: { method: string; headers: Record<string, string>; body: string | Uint8Array; signal?: unknown; keepalive?: boolean },
) => Promise<{ status: number; json(): Promise<any> }>;

export interface NodeInitOptions {
    /** The service: `https://services.my-beast.com/errors`. http only on this machine (localhost). */
    url: string | undefined;
    /** A server secret: `sk_<16>.<secret>`. */
    secret: string | undefined;
    /** Made `^[a-z0-9_-]{1,32}$` as the PHP SDK does ("EU.prod" is "eu-prod"). Default `production`. */
    environment?: string;
    release?: string | null;
    /**
     * Which server, pod or container this is (`worker-3`), so an issue can say "only on worker-3"; `false` sends none.
     * Default: MYBEAST_ERRORS_SERVER, else the host name - none in the `local` or `development` environment or on macOS
     * or Windows, where a host name is often its owner's. Made 1-64 of letters, digits and . _ : -. None on the edge
     * unless named.
     */
    server?: string | false;
    /** Kept for every event; `setTag` changes them later. */
    tags?: Tags;
    /** Where events wait to be sent. Default: a folder under the OS's temp folder named after a hash of the url and the secret's public part. */
    spoolPath?: string;
    /** The app's root: frames under it (and not in node_modules) are in-app, and their file names are relative to it. Default `process.cwd()`. */
    appRoot?: string;
    /** No word on console.warn at all (the one that says the SDK is off included). */
    quiet?: boolean;
    /**
     * Once `install()` runs, the process's own fetch calls are steps before an error: the method, the host alone (never
     * a path, a query, a body or an IP address), the status and the time - what tells another service's failure from
     * the app's own. This SDK's own calls are left out. Default true.
     */
    http?: boolean;
    /** For tests. Default: the global `fetch`. */
    fetch?: ServerFetch;
    /** The clock in milliseconds (for tests). Default `Date.now`. */
    now?: () => number;
}

export interface ServerCaptureOptions {
    /** `fatal` for what ended the process, `error` otherwise. */
    level?: Level;
    tags?: Tags;
    /** The host's own grouping, instead of the service's: at most 10 strings. */
    fingerprint?: string[];
    /** The route, job or command that was running: "POST /orders/[id]", "job:cleanup". */
    transaction?: string;
    /** `url` may hold a query: only its keys leave. `route` is the pattern, never the path with the ids in it. */
    request?: { method?: string; url?: string; route?: string };
    /** The person's id (`^[A-Za-z0-9._:-]{1,64}$`) - never a name or an e-mail; one that does not fit is left off. */
    subject?: string | number;
    account?: string | number;
    /** Staff, demo or test: never counted or alerted about. */
    internal?: boolean;
    /** The host's own facts about the moment, by name. Scrubbed as text is. */
    contexts?: Record<string, Record<string, unknown>>;
    /** Default: `request` when `request` is given, else `process`. */
    handledBy?: 'process' | 'request';
}

export interface ServerReporter {
    /** Process-level capture: uncaught exceptions (level `fatal`) and unhandled rejections (level `error`). Once; a second call does nothing. */
    install(): void;
    /** The event's reference ("7F3A9C21"), or null when it was not kept. The event is on disk before this returns. */
    captureException(error: unknown, options?: ServerCaptureOptions): string | null;
    captureMessage(text: string, options?: Omit<ServerCaptureOptions, 'handledBy'>): string | null;
    /** A step before the next events (category `note`); at most 30 are kept. */
    addBreadcrumb(message: string, data?: Record<string, string | number | boolean | null>): void;
    setTag(name: string, value: string | number | boolean | null | undefined): void;
    setTags(tags: Record<string, string | number | boolean | null | undefined>): void;
    /** Sends what waits now, 50 a call, oldest first; stops at the first failure. How many this call sent. */
    flush(): Promise<number>;
    /** Stops the timers and takes the process handlers away (tests, a clean shutdown). */
    close(): void;
}

/** A reporter - one whose every method does nothing when the url or the secret is missing or malformed. Never throws. */
export function init(options?: Partial<NodeInitOptions>): ServerReporter;

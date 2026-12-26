// Types of @mybeast/errors. The code is plain ES modules (src/); this file only describes it.

/** What the host's server hands the page: mybeast/errors-laravel's Errors::clientConfig() or guestConfig(). */
export interface ErrorsConfig {
    url: string;
    key: string;
    env?: string;
    release?: string | null;
    token?: string | null;
    /** A path on the page's own origin that answers `{ token }`, or 204 when nobody is signed in. */
    token_url?: string | null;
    /** The host's server asks the page to count what the browser reports by itself (`browserReports`). Default false. */
    browser_reports?: boolean;
}

export interface InitOptions {
    /** A fresh token, or null once nobody is signed in. Default: the config's `token_url`. */
    getToken?: () => Promise<string | null>;
    fetch?: typeof fetch;
    setTimeout?: (callback: () => void, ms: number) => unknown;
    clearTimeout?: (id: unknown) => void;
    document?: Document;
    now?: () => number;
}

export interface ErrorsClient {
    url: string;
    key: string;
    env: string;
    release: string | null;
    token: string | null;
    subject: string | null;
    tokenUrl: string | null;
    ingestUrl(path: string): string;
    /** Is this address the SDK's own - the service, or the host's token address? Such calls are no step before an error. */
    isOwn(url: string, base?: string): boolean;
    /** A token for another project is ignored. */
    setToken(token: string): void;
    /** Asks for a fresh token now (once at a time); never throws. */
    renew(): Promise<void>;
    stop(): void;
    /** What the config's `browser_reports` said: the reporter's `browserReports` when the page gives none. */
    browserReports: boolean;
}

/** The client, or null when anything in the config is malformed: the page goes on without it. */
export function init(config: ErrorsConfig | null | undefined, options?: InitOptions): ErrorsClient | null;

export interface ReportedDetail {
    name: string;
    message: string;
    /** "7F3A9C21": what a person quotes. Null when the browser cannot make an id. */
    reference: string | null;
}

/** How serious: `error` unless said. */
export type Level = 'warning' | 'error' | 'fatal';

/** The host's own facts to tell events apart by. Names `^[a-z][a-z0-9_.-]{0,31}$`, values up to 200 characters, at most 20; a bad one is dropped silently. */
export type Tags = Record<string, string | number | boolean>;

export interface ErrorReporterOptions {
    window?: Window;
    fetch?: typeof fetch;
    release?: string | null;
    /** At most this many reports in any 5 minutes (the same error: once in 5 minutes). Default 10. */
    maxReports?: number;
    /**
     * Steps before an error: the page's own fetch and XMLHttpRequest calls (method, path, status, time - never a body or a query; another origin's host
     * alone besides, which tells another service's failure from the page's own). Default true.
     * This SDK's own calls are left out, and so are the ones another My Beast SDK on the page makes by itself (@mybeast/sessions' uploads).
     */
    http?: boolean;
    /**
     * Calls of your own that are no step, by address: a path on the page's own origin (`/sessions/token`) or a full address
     * (`https://stats.example.com/api/event`). Each stands for itself and every path under it, compared by origin and path -
     * no pattern, no substring, and a query does not count. At most 50 are kept; anything else is dropped silently.
     */
    ignoreCalls?: string[];
    /** Steps before an error: what the page writes with console.error and console.warn, cut to 300 characters. Default true. */
    console?: boolean;
    /** Kept for every report; `setTag` changes them later. */
    tags?: Tags;
    /** The clock in milliseconds (for tests). Default `Date.now`. */
    now?: () => number;
    /** Messages or stacks to drop, besides the known noise. */
    ignore?: RegExp[];
    /** Labels inside are always starred. Default `[data-mybeast-private]`. */
    privateSelector?: string;
    /**
     * What is on screen: a component ('Invoices/Show'), a route or its pattern ('/:lang?/orders', '#/orders'), up to 200
     * characters. Of an address its query, its fragment and a name before its domain stay on the page.
     */
    currentPage?: () => string | null;
    /** @mybeast/sessions' current recording, when the page uses both. */
    currentRecording?: () => { id: string; startedAt: number } | null;
    /** Which pressed labels may stay readable. Default: every one starred, and so is one it throws on or gives no text for. */
    maskLabel?: (label: string, element: Element) => string;
    onReported?: (detail: ReportedDetail) => void;
    /**
     * A page still on an old release that can't load a file of its own code (a deploy removed it) reloads itself, once:
     * never twice for the same release in a tab, never twice within a minute, never without sessionStorage, and never
     * once someone has typed into the page. Default false.
     */
    reloadOldPages?: boolean;
    /** Called once a page load when the page can't load a file of its own code: show your own "A new version is out" there. */
    onOldPage?: (page: OldPage) => void;
    /**
     * Counts what the browser reports by itself and posts the numbers - never an event, never an issue, never against the month:
     * what the page's content security policy blocked (`policy`), APIs the browser will remove (`deprecation`), what it refused
     * to do (`intervention`). `true` is all three; a list names them. What leaves the page: a directive and the blocked
     * address's origin, the browser's id and words, the page's path with its ids starred - never a query string, a script
     * sample, a line or a column. Default: the config's `browser_reports`, else false - and with it off nothing listens.
     */
    browserReports?: boolean | BrowserReportKind[];
    /** The timers the posts of `browserReports` wait on (for tests). Default: the page's own. */
    setTimeout?: (callback: () => void, ms: number) => unknown;
    clearTimeout?: (id: unknown) => void;
}

/** A kind of report a browser makes by itself. */
export type BrowserReportKind = 'policy' | 'deprecation' | 'intervention';

/** A page that couldn't load a file of its own code, most often one still on a release a deploy removed the files of. */
export interface OldPage {
    /** The page's release. */
    release: string | null;
    /** The file it couldn't load: a path on the page's own origin, else the whole address. Null when the browser didn't say. */
    file: string | null;
    by: 'vite' | 'webpack' | 'import' | 'css' | 'turbopack';
    /** True when the page reloads now. */
    reloading: boolean;
    /** Why it doesn't: the reload is off, someone typed into the page, it reloaded for this release (or a minute ago) already, or the tab keeps no sessionStorage. */
    why: 'off' | 'typed' | 'again' | 'storage' | null;
}

export type ErrorKind = 'manual' | 'error' | 'unhandledrejection' | 'react' | 'message';

export interface ReactErrorInfo {
    componentStack?: string | null;
}

export interface CaptureOptions {
    level?: Level;
    /** For this report only, beside the reporter's. */
    tags?: Tags;
    /** The page's own grouping, instead of the service's: at most 10 strings of up to 200 characters. */
    fingerprint?: string[];
}

export interface ErrorReporter {
    /** Listens on the window and records the page's calls and console: call once, before the app renders. A second call does nothing. */
    install(): void;
    /** Takes back what `install` put on the window: listeners, fetch, XMLHttpRequest, console. For tests. */
    uninstall(): void;
    /**
     * The report's reference, or null when it was not sent (ignored, a repeat within 5 minutes, over the cap). Any value: the report says what kind it
     * was (`number`, `string`, `undefined`, …) and whether its stack is the value's own.
     */
    captureException(value: unknown, options?: CaptureOptions & { kind?: ErrorKind; componentStack?: string | null }): string | null;
    /** Something the page says in words, with no error object. */
    captureMessage(text: string, options?: CaptureOptions): string | null;
    /** Kept for every later report; a null or undefined value takes the tag away. */
    setTag(name: string, value: string | number | boolean | null | undefined): void;
    setTags(tags: Record<string, string | number | boolean | null | undefined>): void;
    /** The page's own note, a step before an error (category `note`); `data`: at most 6 entries of string, number, boolean or null. At most 30 steps are kept, oldest dropped. */
    addBreadcrumb(message: string, data?: Record<string, string | number | boolean | null>): void;
    /** @deprecated The older form: the first argument is the category. */
    addBreadcrumb(category: string, message: string): void;
    /** A page change the router made (history.pushState fires no event): its path only. */
    navigated(url: string): void;
    lastReference(): string | null;
    /** React 19's createRoot options: errors React caught, and ones it could not. The report says which. */
    reactRootOptions(options?: { onUncaught?: (error: unknown, info: ReactErrorInfo) => void }): {
        onUncaughtError(error: unknown, info: ReactErrorInfo): void;
        onCaughtError(error: unknown, info: ReactErrorInfo): void;
    };
}

export function createErrorReporter(client: ErrorsClient | null, options?: ErrorReporterOptions): ErrorReporter;

/** Every letter and digit as a star: the shape stays, the words go. */
export function star(text: unknown): string;
/** The path of a URL, without its query or fragment; of one that is no page's (`mailto:`, `tel:`, `data:`) the kind alone. */
export function pathOnly(url: string, base?: string): string;
/** "7F3A9C21": the service's reference for an event id. */
export function referenceFor(eventId: string): string;

/** The claims of a token, or null when it is not a readable JWT. Nothing is verified. */
export function readClaims(token: unknown): Record<string, unknown> | null;
/** Seconds until the token runs out (negative once it has), or null for an unreadable token. */
export function secondsLeft(token: string, nowMs?: number): number | null;

/** The address of an ingest path (`/v1/…`) with the public key and, when there is one, the token. */
export function ingestUrl(base: string, path: string, credentials: { key: string; token?: string | null }): string;
/** The fetch options of a CORS-simple POST: no custom header, a safelisted content type. */
export function simplePost(body: string, options?: { keepalive?: boolean }): RequestInit;

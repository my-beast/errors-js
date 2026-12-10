// Old pages: a page opened before a deploy keeps running the release it was opened on. When it then loads a part of
// the app it hasn't loaded yet - a lazy route, a component, its styles - and the deploy removed that release's files,
// the load fails. All a page can know of it is that it couldn't load a file of its own code; the service, which knows
// the releases, tells an old page from a broken deploy.
//
// The reload (off by default: `reloadOldPages`) is guarded per tab in sessionStorage, so it can never loop: never
// twice for the same release, never twice within a minute, never without sessionStorage. A page a person has typed
// into is never reloaded: what they typed would be lost. Offline is no old page: a reload would show the browser's
// own offline page.

const KEY = 'mybeast.errors.reload';
const AGAIN_MS = 60 * 1000;
const MAX_FILE = 500;

// How a failed load of the page's own code reads. The address, where the words give one, is the first group.
const SAYS = [
    // Chrome, Edge: "Failed to fetch dynamically imported module: https://app.example.com/assets/About-3f2a.js"
    [/Failed to fetch dynamically imported module:?\s*(\S+)?/i, 'import'],
    // Firefox: "error loading dynamically imported module: https://app.example.com/assets/About-3f2a.js"
    [/error loading dynamically imported module:?\s*(\S+)?/i, 'import'],
    // Safari: "Importing a module script failed." - no address.
    [/Importing a module script failed/i, 'import'],
    // Vite, for a part's stylesheet: "Unable to preload CSS for /assets/About-3f2a.css"
    [/Unable to preload CSS for\s+(\S+)/i, 'css'],
    // webpack's CSS chunks (mini-css-extract-plugin): "Loading CSS chunk 12 failed.\n(error: https://…/12.css)"
    [/Loading CSS chunk \S+ failed\.?\s*\((?:[a-z]+):\s*([^)\s]+)\)/i, 'css'],
    [/Loading CSS chunk \S+ failed/i, 'css'],
];

/** The file, as the page knows it: a path on the page's own origin, else the whole address; never a query. */
function fileOf(address, base) {
    if (typeof address !== 'string' || address === '') return null;
    try {
        const url = new URL(address.replace(/[)\].,;:'"]+$/, ''), base);
        const own = new URL(base).origin === url.origin;

        return (own ? url.pathname : url.origin + url.pathname).slice(0, MAX_FILE);
    } catch {
        return null;
    }
}

function said(value, base) {
    const name = String(value?.name ?? '');
    const message = String(value?.message ?? '');

    // webpack and Turbopack (Next.js) name theirs. Turbopack: "Failed to load chunk /_next/static/chunks/a1b2.js from
    // module 7"; webpack: "Loading chunk 12 failed.\n(missing: https://…/12.js)", the file in `request`.
    if (name === 'ChunkLoadError' || /^Loading chunk \S+ failed/i.test(message)) {
        const turbopack = message.match(/^Failed to load chunk\s+(\S+)/i);
        if (turbopack) return { by: 'turbopack', file: fileOf(turbopack[1], base) };

        return { by: 'webpack', file: fileOf(typeof value?.request === 'string' ? value.request : message.match(/\((?:[a-z]+):\s*([^)\s]+)\)/i)?.[1], base) };
    }
    if (value?.code === 'CSS_CHUNK_LOAD_FAILED') return { by: 'css', file: fileOf(value.request, base) };

    for (const [words, by] of SAYS) {
        const found = message.match(words);
        if (found) return { by, file: fileOf(found[1], base) };
    }

    return null;
}

/**
 * Whether a thrown value is a failed load of the page's own code: `{by, file}`, or null. A router that wraps the
 * failure in an error of its own is looked through, one `cause` deep.
 *
 * @param {unknown} value
 * @param {string} [base] the page's address, to tell its own origin
 * @returns {{by: 'vite'|'webpack'|'import'|'css'|'turbopack', file: string|null}|null}
 */
export function oldPageOf(value, base = 'http://localhost') {
    if (value === null || typeof value !== 'object') return null;

    return said(value, base) ?? (value.cause && typeof value.cause === 'object' ? said(value.cause, base) : null);
}

function storageOf(win) {
    try {
        const storage = win?.sessionStorage;
        if (!storage) return null;
        storage.getItem(KEY); // a browser that refuses storage throws here, not when it is first read later

        return storage;
    } catch {
        return null;
    }
}

function lastReload(storage) {
    try {
        const last = JSON.parse(storage.getItem(KEY) ?? 'null');

        return last && typeof last === 'object' && Number.isFinite(last.at) ? last : null;
    } catch {
        return null;
    }
}

const isField = (target) => ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName) || target?.isContentEditable === true;

/**
 * What a page does about being an old page: tells once a page load, and reloads once when the host asks for it.
 *
 * @param {{win?: Window, now: () => number, release: string|null, reload?: boolean, onOldPage?: (info: object) => void}} options
 */
export function oldPages({ win, now, release, reload = false, onOldPage }) {
    let told = false; // one old page a page load: a second failure is the same fact
    let leaving = false; // a reload started: nothing more is sent from this page
    let typed = false; // a person typed or chose something here

    /** Whether to reload now - and, when it does, the tab remembers it. */
    function decide() {
        if (!reload) return { reloading: false, why: 'off' };
        if (typed) return { reloading: false, why: 'typed' };

        const storage = storageOf(win);
        if (!storage) return { reloading: false, why: 'storage' };

        const last = lastReload(storage);
        if (last && (last.release === release || now() - last.at < AGAIN_MS)) return { reloading: false, why: 'again' };

        try {
            storage.setItem(KEY, JSON.stringify({ release, at: now() }));
        } catch {
            return { reloading: false, why: 'storage' };
        }

        return { reloading: true, why: null };
    }

    return {
        /** Listens for a person typing, so a form being filled is never reloaded. Returns the undo. */
        listen() {
            const onInput = (event) => {
                if (event?.isTrusted !== false && isField(event?.target)) typed = true;
            };
            win?.document?.addEventListener?.('input', onInput, true);

            return () => win?.document?.removeEventListener?.('input', onInput, true);
        },

        leaving: () => leaving,

        /**
         * Looks at an error before it is reported: null when it is no old page (it goes as ever), `{skip: true}` when
         * the page told of its old files already, else what the report carries and what to do once it is sent.
         */
        check(error, by = null) {
            if (win?.navigator?.onLine === false) return null;

            const found = oldPageOf(error, win?.location?.href);
            if (!found) return null;
            if (told) return { skip: true };
            told = true;

            const { reloading, why } = decide();
            if (reloading) leaving = true;
            const page = { by: by ?? found.by, file: found.file, reloaded: reloading };

            return {
                skip: false,
                page,
                reloading,
                /** After the report went out: the host hears of it, then the page reloads. */
                then() {
                    try {
                        onOldPage?.({ release, file: page.file, by: page.by, reloading, why });
                    } catch {
                        /* the host's banner must never stop the reload */
                    }
                    if (reloading) win?.location?.reload?.();
                },
            };
        },
    };
}

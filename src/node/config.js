// What init() is given, checked. Anything malformed switches the SDK off - init still returns a reporter, every method
// of which does nothing - and says so once on console.warn (unless `quiet`): an SDK must never break the host it
// watches, and a host that is misconfigured should learn it from one line, not from silence.
//
// No `node:` import - the edge entry of the Next.js build uses this file too.

const SECRET = /^sk_[a-z0-9]{16}\.[A-Za-z0-9_-]{20,}$/;

/** An environment as the contract takes it (`^[a-z0-9_-]{1,32}$`), made one as the PHP SDK does: "EU.prod" is "eu-prod". */
export function environmentName(name) {
    const clean = String(name ?? '')
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 32);

    return clean === '' ? 'production' : clean;
}

const SERVER = /^[A-Za-z0-9._:-]{1,64}$/;

/** The environments of a person's own computer: there a host name is often its owner's, so none is sent by itself. */
const PERSONAL_ENVIRONMENTS = new Set(['local', 'development']);

/** The systems that are a person's own computer far more often than a server (`process.platform`). */
const PERSONAL_SYSTEMS = new Set(['darwin', 'win32']);

/** A server's name as the contract takes it (1-64 of letters, digits and . _ : -), made one as the PHP SDK does - or null. */
export function cleanServerName(name) {
    const clean = String(name)
        .trim()
        .replace(/[^A-Za-z0-9._:-]+/g, '-')
        .replace(/^[-.]+|[-.]+$/g, '')
        .slice(0, 64)
        .replace(/[-.]+$/, '');

    return SERVER.test(clean) ? clean : null;
}

/**
 * Which server this is (the contract's `server`): the name the host gives (`worker-3`), `false` for none; else the
 * host name - but none on a person's own computer (the `local` or `development` environment, macOS, Windows), unless
 * the host names one. An environment variable's words are read as Laravel's `env()` reads them: "false" is false,
 * "true", "null" and "empty" name nothing.
 *
 * @param {string|boolean|null|undefined} setting `options.server`, else MYBEAST_ERRORS_SERVER
 * @param {string} environment the environment as it is sent
 * @param {{platform?: string, hostname?: (() => string)|null}} [machine] what the runtime says of itself; nothing on the edge
 * @returns {string|null}
 */
export function serverName(setting, environment, machine = {}) {
    const word = typeof setting === 'string' ? setting.trim().toLowerCase().replace(/^\((.*)\)$/, '$1') : null;
    if (setting === false || word === 'false') return null;
    if (typeof setting === 'string' && !['', 'true', 'null', 'empty'].includes(word)) return cleanServerName(setting);
    if (PERSONAL_ENVIRONMENTS.has(environment) || PERSONAL_SYSTEMS.has(machine.platform)) return null;

    try {
        const host = typeof machine.hostname === 'function' ? machine.hostname() : null;

        return typeof host === 'string' && host !== '' ? cleanServerName(host) : null;
    } catch {
        return null;
    }
}

/** The service's address without a trailing slash, or null when it is not one this SDK sends to (https; http only on this machine). */
function serviceUrl(value) {
    try {
        const url = new URL(value);
        const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]' || url.hostname.endsWith('.localhost') || url.hostname.endsWith('.test');
        if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return null;

        return url.origin + url.pathname.replace(/\/+$/, '');
    } catch {
        return null;
    }
}

/**
 * @returns {{on: true, url: string, secret: string, environment: string, release: string|null, quiet: boolean} | {on: false, reason: string, quiet: boolean}}
 */
export function resolveConfig(options) {
    const quiet = options?.quiet === true;
    if (!options || typeof options !== 'object') return { on: false, reason: 'no options given', quiet };

    if (typeof options.url !== 'string' || options.url === '') return { on: false, reason: 'no url (MYBEAST_ERRORS_URL?)', quiet };
    const url = serviceUrl(options.url);
    if (!url) return { on: false, reason: 'the url is not an https address', quiet };

    if (typeof options.secret !== 'string' || options.secret === '') return { on: false, reason: 'no secret (MYBEAST_ERRORS_SECRET?)', quiet };
    // Never repeat the secret itself: it is a secret.
    if (!SECRET.test(options.secret)) return { on: false, reason: 'the secret is not a server secret (sk_<16>.<secret>)', quiet };

    return {
        on: true,
        url,
        secret: options.secret,
        environment: environmentName(options.environment),
        release: typeof options.release === 'string' && options.release !== '' ? options.release.slice(0, 64) : null,
        quiet,
    };
}

/** What init() returns when the SDK is off: the whole surface, doing nothing. */
export function offReporter() {
    return {
        on: false,
        install() {},
        captureException: () => null,
        captureMessage: () => null,
        addBreadcrumb() {},
        setTag() {},
        setTags() {},
        flush: async () => 0,
        close() {},
    };
}

/** The one line a switched-off SDK says. */
export function sayOff(config, warn = (...args) => console.warn(...args)) {
    if (!config.quiet) warn(`My Beast errors: off - ${config.reason}`);
}

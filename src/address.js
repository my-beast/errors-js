// What of an address may leave the page: never its query or its fragment, in a stack neither, and of one that is no web
// page's - `mailto:`, `tel:`, `sms:`, `data:`, `blob:`, `javascript:` - its kind alone. A URL calls what follows the
// colon there its "path" too, and it is the e-mail address, the number or the whole content.

const WEB = new Set(['http:', 'https:']);

/**
 * Both addresses read, and whether the first has a path at all: the web's do, and those of an app packed under a scheme
 * of its own (`capacitor:`, `app:`), which the base says or, where nobody gave one, the page that runs this.
 */
function read(address, base) {
    const own = new URL(base);
    const url = new URL(address, own);
    const packed = url.protocol === own.protocol || url.protocol === globalThis.location?.protocol;

    return { url, own, page: WEB.has(url.protocol) || (packed && url.pathname.startsWith('/')) };
}

/** The page's own origin. Not by `origin` itself: that of `capacitor:` or `app:` reads "null", whatever the host. */
const isOwn = (url, own) => url.protocol === own.protocol && url.host === own.host;

/**
 * The host of a web address where it is a name, lower case and with no port; else null: an IP address, or what somebody
 * typed and an editor put `http://` before (`http://040-1234567`, `http://tel.040-1234567`). Its last part tells them
 * apart: a name's has a letter in it and never a long number.
 */
export function hostName(url) {
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    const last = host.slice(host.lastIndexOf('.') + 1);
    const isName = /^[a-z\d._-]+$/.test(host) && /[a-z]/.test(last) && !/\d[\d-]{5,}/.test(last);

    return WEB.has(url.protocol) && isName ? host : null;
}

/** The path of a URL, without its query (search terms can be names) or fragment; the kind alone where it has none. */
export function pathOnly(address, base = 'http://localhost') {
    try {
        const { url, page } = read(address, base);

        return page ? url.pathname : url.protocol;
    } catch {
        return '';
    }
}

/**
 * Where a pressed link leads: the path on the page's own origin; of another its host alone, for a path there can be a
 * number (`https://wa.me/358…`) or a name; else the kind (`tel:`). No port: the service reads `host:8443` as an address
 * and keeps `/` of it.
 */
export function linkTarget(address, base = 'http://localhost') {
    try {
        const { url, own, page } = read(address, base);
        if (!page) return url.protocol;

        return isOwn(url, own) ? url.pathname : (hostName(url) ?? url.protocol);
    } catch {
        return '';
    }
}

/**
 * How a call is named: its path on the page's own origin, `host/path` on another; never a query. One that goes nowhere
 * (`data:`, `blob:`) is its kind without the colon: the service reads the name as an address, and `data:` as `/`.
 */
export function callTarget(address, base = 'http://localhost') {
    try {
        const { url, own, page } = read(address, base);
        if (!page) return url.protocol.slice(0, -1);

        return isOwn(url, own) ? url.pathname : `${url.host}${url.pathname}`;
    } catch {
        return '';
    }
}

/** Where a place in a stack ends: its line and column, or WebAssembly's function and offset, and what closes it. */
const PLACE_END = /(?:(?::\d+){1,2}|:wasm-function\[\d+\]:0x[\da-f]+)\)*,?$/;

/**
 * A stack in which no address has a query or a fragment: a script that stands in the page itself is named by the page's
 * whole address, `https://app.example.com/reset?token=…:22:11`. Word by word and not by one expression: Chrome begins a
 * stack with the error's message, and that can be a megabyte of JSON. Mark the keys in it first (markKeys): the cut can
 * take the word a private key begins with, and nothing would know the rest for one.
 */
export function placesOnly(stack) {
    if (!stack.includes('://')) return stack;

    return stack
        .split(/(\s+)/)
        .map((word, at, words) => {
            const host = word.indexOf('://');
            const rest = host < 0 ? -1 : word.slice(host).search(/[?#]/);
            if (rest < 0) return word;

            // Firefox writes an eval's place behind the address (`… line 22 > eval:3:9`): what ends the address is no place.
            const end = words[at + 2] === 'line' ? null : PLACE_END.exec(word);

            return word.slice(0, host + rest) + (end?.[0] ?? '');
        })
        .join('');
}

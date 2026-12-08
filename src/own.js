// Whose call is it? The reporter leaves out of the steps before an error the calls that are not the page's doing.
// This SDK's own are client.js's (isOwn). Here: another My Beast SDK's on the same page - the session recorder
// uploads a chunk every 5 seconds, and the 30 steps would soon hold little else.
//
// The SDKs do not import each other, and either may load first, or alone. So one that makes calls by itself says where
// to, on the window, under a key both know, and one that watches the page's calls reads it as each call ends:
//
//     window[Symbol.for('mybeast.ownAddresses')]   an array of strings
//
// - A string is an absolute http(s) address - origin and path, no query - and stands for itself and every path under
//   it: `https://sessions.example.com/v1/parts` is every upload of the recorder's, and nothing else there.
// - An SDK adds its own and never takes another's away. At most 16 are read.
// - Anything else in the list is skipped: a later version may say more than addresses.
//
// An address is compared by its origin and its path, as isOwn compares the service's: never a substring
// (`/v1/parts-list` is the page's), never the same path on another origin, and a query does not count. Nothing here
// throws, and the list can only take steps away: nothing of it is ever sent.

const KEY = Symbol.for('mybeast.ownAddresses');
const MAX_SAID = 16;
const ABSOLUTE = /^https?:\/\//i;

/** The addresses the My Beast SDKs on this window say they call by themselves; nothing it cannot read. */
export function saidOwn(win) {
    try {
        const list = win?.[KEY];
        if (!Array.isArray(list)) return [];

        return list.slice(0, MAX_SAID).filter((address) => typeof address === 'string' && ABSOLUTE.test(address));
    } catch {
        return [];
    }
}

/** Is `url` one of these addresses, or a path under one? `base` is the page's own address. */
export function isAmong(url, base, addresses) {
    if (addresses.length === 0) return false;

    try {
        const target = new URL(url, base);

        // A call with no origin of its own (data:, blob: of a sandbox) is nobody's address.
        return target.origin !== 'null' && addresses.some((address) => isUnder(target, address, base));
    } catch {
        return false;
    }
}

function isUnder(target, address, base) {
    try {
        const own = new URL(address, base);
        const path = own.pathname.replace(/\/+$/, '');

        return own.origin === target.origin && (target.pathname === path || target.pathname.startsWith(`${path}/`));
    } catch {
        return false; // an address nobody can read names no call
    }
}

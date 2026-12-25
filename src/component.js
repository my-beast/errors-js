// What a host calls the part of itself that is on screen (`currentPage`), as a report says it (`component`): a name - a
// component's, a route's, a route's pattern. Hosts also name it by the page's address, and what somebody typed there -
// a query, a fragment, a name and a password before the domain - stays on the page. A `?` that is a pattern's own is no
// query's, and a route behind a `#` is a route: they are all that tells one part from another, and an error with no
// line of the host's own code is grouped by it. The rule and its examples: schemas/v1/fixtures/places.json, which the
// service and the PHP SDK keep to as well.

import { markKeys } from './key-shapes.js';

const MAX = 200; // the contract's limit
const LONGEST = 2000; // no name is longer, and nothing below reads more

// A parameter that may be missing, however its router writes one - {id?}, {id:int?}, :lang?, :lang(en|fi)?, (en|fi)? -,
// with the next part of the path or nothing behind it; and a part that may be missing before a parameter (/files?/:id).
// Any other `?` begins a query, to the end. No lookbehind: a browser before Safari 16.4 refuses one.
const QUERY =
    /((?:\{(?:[^{}=&\s]|\{[^{}=&\s]*\})*\}|:[a-z_]\w*(?:\((?:[^()=&\s]|\([^()=&\s]*\))*\))?|\((?:[^()=&\s]|\([^()=&\s]*\))*\))(?:\?(?=[/.\-?:{(]|$))?|\?(?=\/(?:[^?=&\s]*\/)?[:{*]))|\?[^]*$/gi;

const unasked = (text) => text.replace(QUERY, '$1');

/**
 * @param {unknown} value what the host's currentPage() gave
 * @returns {string|null} the name; an empty one as it came, since a host that names nothing by it goes on doing so; null
 *   for what is no name - a route's object, a function, a promise - and where nothing but what was typed was given
 */
export function componentOf(value) {
    // As the report's JSON had it: a URL is its address there, a function nothing at all.
    const given = JSON.parse(JSON.stringify(value) ?? 'null');
    if (typeof given !== 'string' && typeof given !== 'number') return null;

    const name = String(given).slice(0, LONGEST);
    const [, place, behind = ''] = name.match(/^([^#]*)#?([^]*)$/);
    const route = unasked(behind).match(/^!?\/[^#&=]*/)?.[0];
    const address = unasked(place)
        .replace(/^((?:[a-z][a-z0-9+.-]*:)?\/\/)[^/]+@/i, '$1')
        .replace(/^[^/\s]+@(?=[^/\s]+\.[^/\s]+\/)/, '');
    const kept = markKeys(route ? `${address}#${route}` : address);

    // Untouched it leaves as it came, blanks and all: it is what an issue of before was grouped by.
    return kept === name ? kept.slice(0, MAX) : kept.trim().slice(0, MAX) || null;
}

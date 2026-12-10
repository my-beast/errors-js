// Takes personal data out of everything a server report carries, before it leaves the process. A port of the rules
// that matter of the PHP SDK's Capture/Scrubber.php (mybeast/errors-laravel), with the same replacements - [email],
// [iban], [hetu], Bearer [token], [token], [phone] - so both SDKs read alike. The service runs its own patterns again
// on arrival. Before any of them a key comes out named by its kind (../key-shapes.js: `[secret:stripe]`), as in every
// scrubber of the family. Beyond the PHP ones: `sk_`/`pk_` keys no shape names (a test key, a publishable one) are
// caught however short (the long-token rule wants 40 characters), and a run of 15 to 19 digits that passes the Luhn
// check is a card ([card]). Not 13: a time in milliseconds is 13 digits, and one in ten of those passes the check - an
// error's message would lose its times.
//
// A UUID is an id, nobody's: none of these rules takes a part of one, though its digits may look like a phone number.
//
// No `node:` import: the edge entry of the Next.js build uses this file too.

import { markKeys } from '../key-shapes.js';

/** Luhn's check: does this digit string look like a card number? */
function luhn(digits) {
    let sum = 0;
    for (let i = 0; i < digits.length; i++) {
        let digit = digits.charCodeAt(digits.length - 1 - i) - 48;
        if (i % 2 === 1) {
            digit *= 2;
            if (digit > 9) digit -= 9;
        }
        sum += digit;
    }
    return sum % 10 === 0;
}

const card = (match) => {
    const digits = match.replace(/[ -]/g, '');
    return digits.length >= 15 && digits.length <= 19 && luhn(digits) ? '[card]' : match;
};

// Order matters: e-mails first - they hold dots and digits the later rules would chew up.
const PATTERNS = [
    [/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]'],
    // `sk_` and `pk_` keys the shapes leave: a test key, a publishable one, one cut short.
    [/\b(?:sk|pk)_(?:live_|test_)?[A-Za-z0-9]{12,}(?:\.[A-Za-z0-9_-]{16,})?/g, '[token]'],
    // IBAN, with or without grouping spaces.
    [/\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){2,7}(?:\s?[A-Z0-9]{1,4})?\b/g, '[iban]'],
    // Finnish personal identity code (henkilötunnus), incl. the 2023 separators.
    [/\b\d{6}[-+A-FU-Y]\d{3}[0-9A-Y]\b/g, '[hetu]'],
    [/(?<![\d-])\d(?:[ -]?\d){14,18}(?![\d-])/g, card],
    // Bearer / API tokens and long secrets.
    [/\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [token]'],
    [/\b[A-Za-z0-9]{40,}\b/g, '[token]'],
    // Phone numbers: +358 40 123 4567, 040-1234567. A leading + or 0 is required, so "134217728 bytes" survives.
    [/(?<![\w+])(?:\+\d{1,3}[\s-]?\d{1,3}|0\d{1,3})[\s-]?\d{3}[\s-]?\d{3,4}(?!\w)/g, '[phone]'],
];

// A UUID anywhere in a text.
const UUIDS = /(?<![0-9a-f])[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![0-9a-f])/gi;

/**
 * One rule applied, but a match wholly inside a UUID stays: a random uuid whose first group is a 0 and seven digits
 * (1 in 430) read as a phone number. A match that only begins or ends in one - an e-mail made of a uuid, a bearer
 * token - still goes.
 */
function sparingIds(text, pattern, replacement) {
    const ids = [...text.matchAll(UUIDS)].map((id) => [id.index, id.index + id[0].length]);
    if (ids.length === 0) return text.replace(pattern, replacement);

    return text.replace(pattern, (found, ...rest) => {
        // After the groups: where the match begins.
        const at = rest.find((arg) => typeof arg === 'number');
        if (ids.some(([start, end]) => at >= start && at + found.length <= end)) return found;

        return typeof replacement === 'function' ? replacement(found, ...rest) : replacement;
    });
}

function patterns(text) {
    return PATTERNS.reduce((out, [pattern, replacement]) => sparingIds(out, pattern, replacement), markKeys(text));
}

/** Scrubbed text, cut to `max` characters (with an ellipsis). */
export function scrubText(text, max = 2000) {
    const scrubbed = patterns(String(text ?? ''));

    // Again after the cut: truncating can leave the start of a value at the end.
    return patterns(scrubbed.length > max ? `${scrubbed.slice(0, max - 1)}…` : scrubbed);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * A path's segments, each scrubbed: an e-mail, a phone number or an identity code by the patterns, a long random one
 * (a reset or verification token: 20+ letters and digits, not a UUID or a ULID - ids stay readable) as [token].
 * "/reset-password/9f8e…c1" becomes "/reset-password/[token]".
 */
function scrubPath(path) {
    return path
        .split('/')
        .map((segment) => {
            let plain;
            try {
                plain = decodeURIComponent(segment);
            } catch {
                plain = segment;
            }
            if (plain === '' || UUID.test(plain) || ULID.test(plain)) return segment;
            // A key in a path - a bot's token in Telegram's addresses - is named, not only hidden.
            const marked = markKeys(plain);
            if (marked !== plain) return marked;
            if (/^[A-Za-z0-9_\-.=]{20,}$/.test(plain) && /[A-Za-z]/.test(plain) && /\d/.test(plain)) return '[token]';

            const scrubbed = patterns(plain);

            return scrubbed === plain ? segment : scrubbed;
        })
        .join('/');
}

/** Path plus query KEYS - "/search?q=&page=", the path's personal parts out. Values never leave the request. */
export function scrubUrl(url) {
    if (typeof url !== 'string' || url === '') return null;

    let parsed;
    try {
        parsed = new URL(url, 'http://localhost');
    } catch {
        return '/';
    }

    const path = scrubPath(parsed.pathname);
    const keys = [...new Set([...parsed.searchParams.keys()].map((key) => key.replace(/\[.*$/, '')))].filter((key) => key !== '');
    const out = keys.length > 0 ? `${path}?${keys.map((key) => `${scrubText(key, 100)}=`).join('&')}` : path;

    return out.slice(0, 2000);
}

/**
 * Anything a host hands over as a fact (context, a breadcrumb's data) made safe: strings scrubbed and cut, numbers and
 * booleans kept, arrays and objects walked a few levels, the rest (functions, symbols, undefined) left out.
 */
export function scrubValue(value, depth = 0) {
    if (typeof value === 'string') return scrubText(value, 1000);
    if (typeof value === 'boolean' || value === null) return value;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'bigint') return String(value);
    if (value instanceof Error) return scrubText(`${value.name}: ${value.message}`, 1000);
    if (depth >= 4 || typeof value !== 'object') return typeof value === 'object' ? '[…]' : undefined;

    if (Array.isArray(value)) return value.slice(0, 50).map((item) => scrubValue(item, depth + 1) ?? null);

    const out = {};
    for (const key of Object.keys(value).slice(0, 50)) {
        const clean = scrubValue(value[key], depth + 1);
        if (clean !== undefined) out[scrubText(key, 100)] = clean;
    }
    return out;
}

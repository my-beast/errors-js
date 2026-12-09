// Tags: the host's own facts to tell events apart by (`region: eu`, `plan: pro`). The contract's rules
// (schemas/v1/browser-error.schema.json): a name `^[a-z][a-z0-9_.-]{0,31}$`, a value of string, number or boolean up to
// 200 characters, at most 20 of them. A bad one is dropped without a word: a tag must never become the error. Shared
// by the browser reporter and the server one, so both read alike. A key in a value leaves as its kind's marker
// (key-shapes.js).

import { markKeys } from './key-shapes.js';

const NAME = /^[a-z][a-z0-9_.-]{0,31}$/;
export const MAX_TAGS = 20;
const MAX_VALUE = 200;

/** The value as a tag keeps it, or undefined when it cannot be one. */
export function tagValue(value) {
    if (typeof value === 'string') return markKeys(value).slice(0, MAX_VALUE);
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return value; // NaN and Infinity are null in JSON
    return undefined;
}

/**
 * The valid tags of an object, in its order, at most `max`. Anything else - a bad name, a value that is an object,
 * a null - is left out.
 * @param {unknown} tags
 * @returns {Record<string, string|number|boolean>}
 */
export function cleanTags(tags, max = MAX_TAGS) {
    const out = {};
    if (!tags || typeof tags !== 'object' || Array.isArray(tags)) return out;

    for (const name of Object.keys(tags)) {
        if (Object.keys(out).length >= max) break;
        if (!NAME.test(name)) continue;
        const value = tagValue(tags[name]);
        if (value !== undefined) out[name] = value;
    }

    return out;
}

/**
 * The tags the reporter holds merged with one call's: the call wins; at most `max` altogether (the reporter's first).
 * @returns {Record<string, string|number|boolean>}
 */
export function mergeTags(held, call, max = MAX_TAGS) {
    const merged = { ...held, ...cleanTags(call, max) };

    return Object.fromEntries(Object.entries(merged).slice(0, max));
}

/** A fingerprint as the contract takes it: at most 10 strings of up to 200 characters, or undefined. */
export function cleanFingerprint(value) {
    const list = typeof value === 'string' ? [value] : Array.isArray(value) ? value : [];
    const parts = list
        .filter((part) => typeof part === 'string' || (typeof part === 'number' && Number.isFinite(part)))
        .slice(0, 10)
        .map((part) => String(part).slice(0, 200));

    return parts.length > 0 ? parts : undefined;
}

export const LEVELS = ['warning', 'error', 'fatal'];
/** A level the contract knows, or the fallback. */
export const levelOr = (level, fallback) => (LEVELS.includes(level) ? level : fallback);

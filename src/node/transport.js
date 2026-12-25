// How a server reaches the service: POST <url>/v1/errors with `Authorization: Bearer <server secret>`, the body
// {"events": [...]} gzipped (`Content-Encoding: gzip`), at most 100 events a call; POST <url>/v1/checkins with a JSON
// body. Every call has a 3 second timeout: the SDK must never hold the host for long.

import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { bodyOf } from '../transport.js';

const gzipped = promisify(gzip);
export const TIMEOUT_MS = 3000;

const headers = (secret, extra = {}) => ({ Authorization: `Bearer ${secret}`, Accept: 'application/json', ...extra });

/**
 * Sends events. Resolves to the service's answer - {accepted, duplicates, refused} - when it answered 2xx; throws
 * (with a short reason, never the secret) when it did not, or could not be reached.
 * @returns {Promise<{accepted?: number, duplicates?: number, refused?: Array<{event_id: string, reason: string}>}>}
 */
export async function postEvents({ url, secret, events, fetch = globalThis.fetch }) {
    const body = await gzipped(Buffer.from(bodyOf({ events })));
    const response = await fetch(`${url}/v1/errors`, {
        method: 'POST',
        headers: headers(secret, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' }),
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    // The status rides on the error: the reporter tells a batch that will never be taken (400, 413, 422) from a
    // service that is away or refuses for now.
    if (!(response.status >= 200 && response.status < 300)) throw Object.assign(new Error(`the service answered ${response.status}`), { status: response.status });

    return (await response.json().catch(() => ({}))) ?? {};
}

/** A check-in: "this process can reach the service". Resolves to whether it was heard. */
export async function postCheckin({ url, secret, checkin, fetch = globalThis.fetch }) {
    const response = await fetch(`${url}/v1/checkins`, {
        method: 'POST',
        headers: headers(secret, { 'Content-Type': 'application/json' }),
        body: JSON.stringify(checkin),
        signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    return response.status >= 200 && response.status < 300;
}

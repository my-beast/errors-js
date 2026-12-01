// A UUID v7: 48 bits of Unix time in milliseconds, then random bits. crypto.randomUUID() is v4, and the service orders
// by id - so ids made here sort by when the event happened, and the spool's oldest file is the first by name. Within one
// millisecond the 12 bits after the version count up (RFC 9562's first method), so a burst keeps its order too.

let lastMs = -1;
let counter = 0;

/** @param {number} [ms] the time to put in it (default: now) */
export function uuid7(ms = Date.now()) {
    const bytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(bytes);

    // Big-endian milliseconds in the first 6 bytes (a double holds 48 bits exactly; no bit operators: they are 32-bit).
    ms = Math.max(0, Math.floor(ms));
    let rest = ms;
    for (let i = 5; i >= 0; i--) {
        bytes[i] = rest % 256;
        rest = Math.floor(rest / 256);
    }

    // The same millisecond again: the next number. A new one: a random start in the lower half, room to count up.
    counter = ms === lastMs && counter < 0xfff ? counter + 1 : ((bytes[6] << 8) | bytes[7]) & 0x7ff;
    lastMs = ms;
    bytes[6] = 0x70 | (counter >> 8); // version 7, then the top 4 bits of the counter
    bytes[7] = counter & 0xff;
    bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant 10

    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** "7F3A9C21": what a person quotes; the last 8 hex of the id, as the other SDKs. */
export const referenceFor = (eventId) => eventId.replace(/-/g, '').slice(-8).toUpperCase();

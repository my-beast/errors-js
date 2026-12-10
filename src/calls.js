// What this SDK saw of a call that failed: the error a fetch was rejected with, and the host it went to - kept beside
// the error, never on it (the page's and the process's own objects are not ours to change), and only while the error
// lives. The Node reporter puts it on that exception as its `call` (schemas/v1/error-event.schema.json): which call
// failed, exactly, where the steps before it are every request's at once.

const calls = new WeakMap();

/** Notes that `error` is what a call to `host` failed with. Never throws. */
export function noteCall(error, host) {
    try {
        if (typeof host === 'string' && host !== '' && error !== null && (typeof error === 'object' || typeof error === 'function')) calls.set(error, host);
    } catch {
        /* bookkeeping never reaches the host */
    }
}

/** The host a call that failed with `error` went to, or null. */
export function callOf(error) {
    try {
        return error !== null && (typeof error === 'object' || typeof error === 'function') ? (calls.get(error) ?? null) : null;
    } catch {
        return null;
    }
}

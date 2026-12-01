// A V8 stack as frames: newest first, each marked in-app or not. The text V8 writes is
//     at fn (file:line:col)   at file:line:col   at async fn (…)   at new Foo (…)   at Obj.method [as alias] (…)
// with `file` a path, a `file://` URL, a Windows path, `node:internal/…` or `<anonymous>`. Arguments are never in it.
//
// No `node:` import - the edge entry of the Next.js build uses this file too - so paths are handled as text, with
// `/` for both kinds of separator.

const MAX_FRAMES = 80;

/** A file location as an absolute path with `/` separators: a file:// URL decoded, a Windows path's `\` turned. */
export function normalizeFile(file) {
    let out = file;

    if (out.startsWith('file://')) {
        out = out.slice(7);
        try {
            out = decodeURIComponent(out);
        } catch {
            /* keep it as written */
        }
        // file:///C:/app/x.js -> C:/app/x.js (a path with a drive has no leading slash)
        if (/^\/[A-Za-z]:\//.test(out)) out = out.slice(1);
    }

    return out.replace(/\\/g, '/');
}

/** `eval at f (file:1:1), <anonymous>:3:4` is the last part: where the eval'd code ran. */
function evalLocation(location) {
    return location.startsWith('eval at ') ? location.slice(location.lastIndexOf(', ') + 2) : location;
}

/**
 * One line of a V8 stack, or null when it is not a frame.
 * @returns {{function: string|null, file: string, line: number, column: number}|null}
 */
export function parseFrame(text) {
    const match = /^\s*at (.*)$/.exec(text);
    if (!match) return null;

    const rest = match[1].trim().replace(/^async /, '');
    let fn = null;
    let location = rest;

    // "fn (location)" - the first " (" splits it; the location may hold parentheses of its own (an eval).
    const open = rest.indexOf(' (');
    if (open > 0 && rest.endsWith(')')) {
        fn = rest.slice(0, open);
        location = rest.slice(open + 2, -1);
    }

    location = evalLocation(location);

    const at = /^(.*?):(\d+):(\d+)$/.exec(location) ?? /^(.*?):(\d+)()$/.exec(location);
    const file = at ? at[1] : location;

    return {
        function: fn ? fn.slice(0, 255) : null,
        file: normalizeFile(file),
        line: at ? Number(at[2]) : 0,
        column: at && at[3] !== '' ? Number(at[3]) : 0,
    };
}

/** Frames of a stack text, newest first (V8 prints them that way); lines that are not frames - the header - are skipped. */
export function parseStack(stack) {
    const frames = [];

    for (const line of String(stack ?? '').split('\n')) {
        const frame = parseFrame(line);
        if (frame) frames.push(frame);
        if (frames.length >= MAX_FRAMES) break;
    }

    return frames;
}

/**
 * Where a frame's file is, in the app's terms.
 * @param {string} file as parseFrame gives it
 * @param {string|null} root the app's root, with `/` separators and no trailing one (null: unknown)
 * @returns {{file: string, in_app: boolean, path: string|null}} `path`: an absolute path to read source from, or null
 */
export function locate(file, root) {
    // webpack-internal:///(rsc)/./app/page.tsx - what Next.js prints in development: the app's own file name inside.
    const pack = /^webpack-internal:\/\/\/(?:\([^)]*\)\/)?\.\/(.*)$/.exec(file);
    if (pack) return { file: pack[1], in_app: !pack[1].includes('node_modules/'), path: null };

    const absolute = file.startsWith('/') || /^[A-Za-z]:\//.test(file);
    if (!absolute) return { file, in_app: false, path: null }; // node:internal/…, <anonymous>, a bare name

    const inRoot = root !== null && root !== '' && file.startsWith(`${root}/`);
    const relative = inRoot ? file.slice(root.length + 1) : file;

    return {
        file: relative.slice(0, 500),
        in_app: inRoot && !`/${relative}`.includes('/node_modules/'),
        path: file,
    };
}

/** The app's root as text: forward slashes, no trailing one. */
export const rootOf = (dir) => (dir ? normalizeFile(String(dir)).replace(/\/+$/, '') : null);

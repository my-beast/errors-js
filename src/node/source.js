// The source lines around an in-app frame, read from disk: what makes a report debuggable without opening the editor.
// 5 lines before and after, each scrubbed (code can hold a literal e-mail or a personal id: a fixture, a test) and
// cut to 200 characters; a file over 1 MB is skipped (a bundle: its lines are not a person's to read); each file is
// read once and kept. A file that cannot be read is no context, never an error.

import { readFileSync, statSync } from 'node:fs';
import { scrubText } from './scrub.js';

const MAX_FILE_BYTES = 1024 * 1024;
const MAX_CACHED_FILES = 200;
const LINE_MAX = 200;

/** @param {number} [lines] how many lines on each side */
export function createSourceReader(lines = 5) {
    /** @type {Map<string, string[]|null>} */
    const files = new Map();

    function read(path) {
        if (files.has(path)) return files.get(path);

        let content = null;
        try {
            if (statSync(path).size <= MAX_FILE_BYTES) content = readFileSync(path, 'utf8').split(/\r?\n/);
        } catch {
            /* gone, or not ours to read */
        }

        if (files.size >= MAX_CACHED_FILES) files.clear(); // a long-lived process meets many files: do not keep them all
        files.set(path, content);

        return content;
    }

    /** @returns {{start: number, pre: string[], line: string, post: string[]}|null} */
    return function context(path, line) {
        if (!Number.isInteger(line) || line < 1) return null;

        const all = read(path);
        if (!all || line > all.length) return null;

        const start = Math.max(0, line - 1 - lines);
        const cut = (text) => scrubText(text, LINE_MAX);

        return {
            start: start + 1,
            pre: all.slice(start, line - 1).map(cut),
            line: cut(all[line - 1]),
            post: all.slice(line, line + lines).map(cut),
        };
    };
}

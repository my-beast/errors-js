// The outbox: every captured event is written here first - one JSON file each, to a temp name and then renamed, so a
// reader never sees half of one - and sent from here. An event captured as the process dies is still here for the next
// start; while the service is away the files wait; a cap (5 000) keeps a crash loop from filling the disk.
//
// A flush locks the folder (a lock file holding the pid and a time; one older than 2 minutes is a dead process's) so two
// processes sharing it - a restarting server and the one it replaces - never send the same files twice.
//
// A container's own disk goes with the container: where the spool must survive a redeploy, give `spoolPath` a mounted
// volume.

import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const MAX_FILES = 5000;
const LOCK = '.flush.lock';
const LOCK_STALE_MS = 2 * 60 * 1000;
const COUNT_EVERY_MS = 5000;

/**
 * @param {string} directory
 * @param {{now?: () => number, warn?: (text: string) => void, maxFiles?: number}} [deps]
 */
export function createSpool(directory, { now = () => Date.now(), warn = () => {}, maxFiles = MAX_FILES } = {}) {
    let known = null; // how many files, as of `countedAt`: counting 5 000 names on every event would be its own cost
    let countedAt = 0;
    let full = false;

    const names = () => {
        try {
            return readdirSync(directory).filter((name) => name.endsWith('.json')).sort();
        } catch {
            return [];
        }
    };

    function count() {
        if (known === null || now() - countedAt > COUNT_EVERY_MS) {
            known = names().length;
            countedAt = now();
        }
        return known;
    }

    return {
        directory,

        /** Writes one event; false when it could not be kept (the folder is full, or not writable). Never throws. */
        write(event) {
            try {
                mkdirSync(directory, { recursive: true, mode: 0o750 });

                if (count() >= maxFiles) {
                    if (!full) warn(`My Beast errors: the spool holds ${maxFiles} events and is full - new ones are dropped until it is sent`);
                    full = true;
                    return false;
                }
                full = false;

                const file = join(directory, `${event.event_id}.json`);
                writeFileSync(`${file}.tmp`, JSON.stringify(event), { mode: 0o640 });
                renameSync(`${file}.tmp`, file);
                known += 1;

                return true;
            } catch {
                return false;
            }
        },

        /** How many events wait. */
        waiting: () => names().length,

        /**
         * The oldest events: [{file, event}]. A file that is not JSON is removed - it would block the line forever.
         */
        oldest(limit = 50) {
            const out = [];

            for (const name of names()) {
                if (out.length >= limit) break;
                const file = join(directory, name);
                try {
                    out.push({ file, event: JSON.parse(readFileSync(file, 'utf8')) });
                } catch {
                    rmSync(file, { force: true });
                }
            }

            return out;
        },

        remove(files) {
            for (const file of files) rmSync(file, { force: true });
            known = null;
        },

        /** Takes the folder's lock; null when another process holds it (or the folder is not writable). */
        lock() {
            const path = join(directory, LOCK);

            for (let attempt = 0; attempt < 2; attempt++) {
                try {
                    mkdirSync(directory, { recursive: true, mode: 0o750 });
                    const fd = openSync(path, 'wx');
                    writeFileSync(fd, JSON.stringify({ pid: process.pid, at: now() }));
                    closeSync(fd);

                    return () => {
                        try {
                            const mine = JSON.parse(readFileSync(path, 'utf8'));
                            if (mine.pid === process.pid) unlinkSync(path);
                        } catch {
                            /* gone already */
                        }
                    };
                } catch (error) {
                    if (error?.code !== 'EEXIST') return null;

                    let at;
                    try {
                        at = JSON.parse(readFileSync(path, 'utf8')).at;
                    } catch {
                        /* just made and not yet written, or damaged: its own time tells how old it is */
                    }
                    if (typeof at !== 'number') {
                        try {
                            at = statSync(path).mtimeMs;
                        } catch {
                            at = 0;
                        }
                    }
                    if (now() - at <= LOCK_STALE_MS) return null;

                    rmSync(path, { force: true }); // a dead process's: take it over, once
                }
            }

            return null;
        },
    };
}

import Ajv from 'ajv';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { readJson, schemaDir } from './fixtures.js';

const compile = (name) => new Ajv({ allErrors: true, strict: false }).compile(readJson(join(schemaDir, name)));
const eventSchema = compile('error-event.schema.json');
const checkinSchema = compile('checkin.schema.json');

/** The event fits the contract (required fields, patterns, limits). */
export function assertEvent(event) {
    assert.ok(eventSchema(event), JSON.stringify(eventSchema.errors));
    assert.match(event.event_id, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
}

export function assertCheckin(checkin) {
    assert.ok(checkinSchema(checkin), JSON.stringify(checkinSchema.errors));
}

export const SECRET = `sk_abcdefghij012345.${'S'.repeat(30)}`;
export const URL_OK = 'https://services.example.com/errors';

export const tempDir = () => mkdtempSync(join(tmpdir(), 'mybeast-errors-test-'));

/** A fetch that records what it is given and answers as the service would; calls: [{url, init, json}] with the gzip undone. */
export function fakeService({ status = 202, answer = {}, fail = false } = {}) {
    const calls = [];
    const fetch = async (url, init) => {
        const raw = init.body;
        const text = init.headers['Content-Encoding'] === 'gzip' ? gunzipSync(raw).toString('utf8') : String(raw);
        calls.push({ url, init, json: JSON.parse(text) });
        if (fail) throw new TypeError('fetch failed');
        const events = calls.at(-1).json.events?.length ?? 0;

        return { status, json: async () => ({ accepted: events, duplicates: 0, refused: [], ...answer }) };
    };
    fetch.calls = calls;
    fetch.errors = () => calls.filter((c) => c.url.endsWith('/v1/errors'));
    fetch.checkins = () => calls.filter((c) => c.url.endsWith('/v1/checkins'));

    return fetch;
}

// The shapes of keys an app should never let into an error: a provider's (Stripe's live keys, AWS access keys, GitHub,
// Slack, Anthropic, OpenAI, Google, Telegram, Paddle), a private key block, a JWT, and My Beast's own. The page's
// reporter (errors.js) and the server's scrubber (node/scrub.js) run these before anything else and put
// `[secret:<kind>]` where one stood, so the key never leaves the app and the service can still say which one to
// rotate, and where it was. The service and the PHP SDK hold the same patterns, word for word:
// schemas/v1/fixtures/secrets.json has them and the examples, and a test fails when this copy differs. `[token]` stays
// what it was - privacy, no evidence of a key: a commit id is 40 letters and digits too.
//
// Portable on purpose: no lookbehind (a browser before Safari 16.4 refuses one), no flags but `g`, case as written. No
// `node:` import: the page's bundle and the edge entry of the Next.js build use this file too.

/** The kind => its pattern, in the order they run: a private key block first, it holds anything. */
export const KEY_SHAPES = {
    'private-key': String.raw`-----BEGIN[ A-Z0-9]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END[ A-Z0-9]*PRIVATE KEY(?: BLOCK)?-----|$)`,
    stripe: String.raw`\b[rs]k_live_[0-9A-Za-z]{20,}`,
    aws: String.raw`\b(?:AKIA|ASIA)[0-9A-Z]{16}\b`,
    github: String.raw`\b(?:gh[pousr]_[0-9A-Za-z]{36,}|github_pat_[0-9A-Za-z_]{40,})`,
    'slack-webhook': String.raw`\bhooks\.slack\.com/services/[0-9A-Za-z]+/[0-9A-Za-z]+/[0-9A-Za-z]+`,
    slack: String.raw`\b(?:xox[abposr]|xapp)-[0-9A-Za-z-]{10,}`,
    anthropic: String.raw`\bsk-ant-[a-z]+[0-9]{2}-[0-9A-Za-z_-]{20,}`,
    openai: String.raw`\bsk-(?:proj|svcacct|admin)-[0-9A-Za-z_-]{20,}|\bsk-[0-9A-Za-z]{20}T3BlbkFJ[0-9A-Za-z]{20}\b`,
    google: String.raw`\bAIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])`,
    jwt: String.raw`\beyJ[0-9A-Za-z_-]{4,}\.eyJ[0-9A-Za-z_-]{4,}\.[0-9A-Za-z_-]*`,
    telegram: String.raw`\b(?:bot)?[0-9]{8,10}:[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])`,
    paddle: String.raw`\bpdl_(?:live_apikey|ntfset)_[0-9A-Za-z_]{20,}`,
    'mybeast-server': String.raw`\bsk_[a-z0-9]{16}\.[0-9A-Za-z_-]{43}(?![0-9A-Za-z_-])`,
    'mybeast-agent': String.raw`\bak_[a-z0-9]{16}\.[0-9A-Za-z_-]{43}(?![0-9A-Za-z_-])`,
    'mybeast-token': String.raw`\bst_[a-z0-9]{16}\.[0-9A-Za-z_-]{43}(?![0-9A-Za-z_-])`,
    'mybeast-signing': String.raw`\bsig_[a-z0-9]{16}\.[0-9A-Za-z_-]{43}(?![0-9A-Za-z_-])`,
    'mybeast-webhook': String.raw`\bwhsec_[a-z0-9]{16}\.[0-9A-Za-z_-]{43}(?![0-9A-Za-z_-])`,
    'mybeast-job': String.raw`\bjk_[a-z0-9]{16}\.[0-9A-Za-z_-]{43}(?![0-9A-Za-z_-])`,
    'mybeast-mail': String.raw`\bmb_live_[0-9A-Za-z]{40}(?![0-9A-Za-z])`,
    'mybeast-read': String.raw`\brk_[a-z0-9]{16}\.[0-9A-Za-z_-]{43}(?![0-9A-Za-z_-])`,
};

const MARKS = Object.entries(KEY_SHAPES).map(([kind, source]) => [new RegExp(source, 'g'), `[secret:${kind}]`]);

/** The text with every key in it replaced by its kind's marker. */
export function markKeys(text) {
    return MARKS.reduce((out, [pattern, marker]) => out.replace(pattern, marker), String(text ?? ''));
}

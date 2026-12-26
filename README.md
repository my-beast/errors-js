# @mybeast/errors

The JavaScript SDK of **Errors** (services.my-beast.com/errors). In the browser: uncaught errors, unhandled
rejections and React's own, with the steps before them - clicks, page changes, the page's own calls, what it wrote to
the console. On a server: a Node process (`@mybeast/errors/node`) and a Next.js app (`@mybeast/errors/next`). It is
plain ES modules, with no framework, no dependency and no build step of its own. The browser's imports are bare names,
so a page needs a bundler (Vite, as a Laravel app has) or an import map.
Session recording is a separate product: `@mybeast/sessions`.

## Install

```bash
npm install @mybeast/errors
```

Its types are in the package (`types/index.d.ts`). The config comes from your server: mybeast/errors-laravel.

## Use

The least that works, with mybeast/errors-laravel's config in a Blade layout (`window.myBeast.errors`, its README's
"The browser's config"):

```js
import { init, createErrorReporter } from '@mybeast/errors';

createErrorReporter(init(window.myBeast?.errors)).install();   // before the app renders; no config: it does nothing
```

**List the page's origin.** A browser sends only from an origin the project lists, as the address bar shows it
(`https://app.example.com`, and `http://localhost:8000` for your own machine): the project's Settings → Browser
origins, in Errors or in Sessions - it is one list for the project. From any other origin the browser gets no answer
and nothing arrives.

With every option:

```js
import { init, createErrorReporter } from '@mybeast/errors';

// `config` is what your server made: mybeast/errors-laravel's Errors::clientConfig() (or guestConfig()).
const client = init(config); // null when anything is malformed: the page goes on without it

const errors = createErrorReporter(client, {
    currentPage: () => currentComponentName,          // what is on screen: a component, a route or its pattern (below)
    maskLabel: (text, element) => keepOurWords(text), // which button labels may stay readable; default: all starred
    privateSelector: '[data-mybeast-private]',        // labels inside are always starred
    currentRecording: () => null,                     // @mybeast/sessions' current recording, when you use both
    onReported: ({ reference }) => {},                // e.g. show the reference on a crash screen
    http: true,                                       // steps: the page's own fetch / XMLHttpRequest calls (false turns it off)
    ignoreCalls: ['/sessions/token'],                 // calls of your own that are no steps, by address (a token route, a poll)
    console: true,                                    // steps: console.error and console.warn (false turns it off)
    tags: { region: 'eu' },                           // facts to tell events apart by, on every report
    maxReports: 10,                                   // at most this many reports in any 5 minutes
    reloadOldPages: false,                            // a page still on a removed release reloads itself once (below)
    onOldPage: ({ reloading }) => {},                 // e.g. your own "A new version is out" when it doesn't
    browserReports: false,                            // counts what the browser reports by itself (below)
});
errors.install();                                     // once, before the app renders

// React 19: createRoot(el, errors.reactRootOptions({ onUncaught: () => showCrashScreen() }))
// A router's page change (pushState fires no event): errors.navigated(url)
// After a new page's props: client.setToken(newToken)
```

### What the page records, and what you add

Besides the error, a report carries the steps before it (at most 30, oldest dropped) and, when the error has them, its
causes:

- **`ui.click`, `navigation`** - a pressed control's label (starred, see below), where a pressed link leads (its path;
  another origin: its host alone; `mailto:` or `tel:`: that word alone) and the page's changes: the path only.
- **`http`** - every `fetch` and `XMLHttpRequest` the page makes, noted when it ends: the path with no query (another
  origin: its host and path; a `data:` or `blob:` address: that word alone), and `{method, status, ms}` - status `0`
  when nothing answered -, with another origin's host alone as `host` (never an IP address): how Errors tells a call to
  Stripe that never answered from your page's own failure. Never a body, a header or a query value. Left out: the SDK's
  own calls and the token address, the calls another My Beast SDK on the page makes by itself (`@mybeast/sessions`'
  uploads) and the addresses you name in `ignoreCalls` - see below. The wrapping changes nothing for the page: same
  promise, same errors, and a second `install()` does not wrap twice. `http: false` turns it off.
- **`console`** - what the page writes with `console.error` and `console.warn`: strings joined, anything else by its type
  (`[object]`, `[Error: message]`), cut to 300 characters. The console still prints it. `console: false` turns it off.
- **`note`** - your own: `errors.addBreadcrumb('Opened the import wizard', { step: 2 })`. `data` keeps at most 6
  entries of string, number, boolean or null.
- **The cause chain** - `error.cause`, up to 4 deep, each with its name, message and stack. A cycle ends it, and a
  cause that is no error (a string) is a `Cause`.
- **What kind of value it was** - a promise can be rejected with anything. Of a value that is no `Error` the SDK makes
  one (`Error: 0`), with a stack of where it noticed it, not of where it broke. So the report names the kind - `error`,
  `string`, `empty`, `number`, `bigint`, `boolean`, `null`, `undefined`, `object`, `function`, `symbol` - and says
  whose the stack is. A word, never the value. Reject with an `Error`, and the stack is where it broke.
- **What became of it in React** - through `reactRootOptions()`: whether an error boundary caught the error.
- **What was on screen** - the page's path, and what your `currentPage()` calls it: a component, a route or its pattern.
  Errors tells your pages apart by it, and groups by it an error with no line of your own code in its stack. Of an
  address its query, its fragment and a name and a password before the domain stay on the page: they are what somebody
  typed. A pattern's own `?` and a route behind a `#` are a part of the name (`/:lang?/orders`, `#/orders`).

From code:

```js
errors.captureException(error, { level: 'warning', tags: { job: 'import' }, fingerprint: ['import', 'failed'] });
errors.captureMessage('Import finished with gaps', { level: 'warning' });   // something said in words: no stack
errors.setTag('plan', 'pro');                       // kept for every later report; a null value takes it away
errors.setTags({ region: 'eu', seats: 4 });
```

`level` is `warning`, `error` (the default) or `fatal`. A `fingerprint` is your own grouping, instead of the service's.
**Tags** are facts about the page (`region: eu`), never about a person - who it was comes from the token. A name is
`^[a-z][a-z0-9_.-]{0,31}$`, a value a string, number or boolean of up to 200 characters, and at most 20 are kept: one
that does not fit is dropped without a word, never thrown.

`errors.uninstall()` takes back what `install()` put on the window (listeners, `fetch`, `XMLHttpRequest`, `console`),
for tests.

**A page that is also recorded keeps its steps.** `@mybeast/sessions` uploads a chunk every 5 seconds. As steps, those
would push the page's own clicks and calls out of the 30 within minutes, so they are no steps: the recorder says where
it uploads to, this SDK reads that as each call ends, and you set nothing - whichever of the two loads first. It takes
`@mybeast/sessions` 0.1.3 or newer.

**Calls of your own that are no steps** go in `ignoreCalls`: the route your recorder's token comes from, a poll, a
beacon. An address is a path on the page's own origin (`/sessions/token`) or a full one
(`https://stats.example.com/api/event`), and it stands for itself and every path under it: `/sessions/token` is also
`/sessions/token/refresh`, never `/sessions/tokens`. It is compared by origin and path - no pattern, no substring, and
a query does not count. At most 50 are kept, and anything that is no such address is dropped without a word.

**A page left open stays someone's.** A token lives 30 minutes (`token_ttl`). Two minutes before it runs out, and when
the tab comes back into view, the client asks for a fresh one: from `token_url` in the config (mybeast/errors-laravel
adds `GET /mybeast/errors/token`, where the person's own session decides who), or from your own
`init(config, { getToken: async () => token })`. Nobody signed in any more (204, or `null`): the page goes on as a
guest. The token address must be a path on the page's own origin, because the session cookie goes with it.

**What leaves the page:**
- **Fail closed:** a pressed control's label leaves starred unless `maskLabel` keeps it, and so it does where
  `maskLabel` fails. A link on the page's own origin leaves its path, never the query; one to another origin that host
  alone, never a number, an IP address or a port (the path of `https://wa.me/358…` is somebody's number); any other link
  its kind alone: `mailto:`, `tel:`, never the address or the number. The address of a script in a stack leaves without
  a query or a fragment: a script that stands in the page itself is named by the page's own.
- **Who it was** comes from the token only. A token for another project is ignored, and the page reports as a guest.
- **Requests** are CORS-simple: a `text/plain` body, with the public key and the token in the query. They ride
  `fetch(…, { keepalive: true })`, so a report survives the page crashing or unloading. A preflighted request would not.
- **A page left open keeps reporting, and a crash loop stays quiet:** the same error (kind of value, name, message,
  first stack line) is sent at most once in 5 minutes, and at most 10 reports (`maxReports`) go in any 5 minutes. Known noise
  (extensions, `ResizeObserver`) is dropped.
- **The steps** are paths, methods, statuses and times - see above. Console lines are text the page wrote itself, so keep
  a person's name out of what you log; the service scrubs e-mail addresses, tokens and the like again on arrival.
- **A key** of a kind My Beast knows (Stripe, AWS, GitHub, Slack, OpenAI, Anthropic, Google, Telegram, Paddle, a
  private key, a JWT, My Beast's own) leaves the page as its kind, `[secret:stripe]`: in the message, the stack, the
  steps and the tags. The issue says which key to rotate and where it was.

### Pages still on an old release

A page opened before a deploy keeps the release it was opened on. When it then loads a part of the app it hasn't
loaded yet - a lazy route, a component, its styles - and the deploy removed that release's files, the load fails. The
SDK knows such a failure, whatever the bundler and the browser call it: Vite's `vite:preloadError`, webpack's and
Turbopack's `ChunkLoadError`, a stylesheet that didn't load, and the browsers' own words for a module they couldn't
import. It says so once a page load (`old_page` in the report, with the page's `release`), and Errors puts every such
page of a release a deploy replaced into one issue, which tells nobody and resolves itself once they stop. Set
`release` - the same name your server reports - or Errors can't tell an old page from a broken deploy.

- `reloadOldPages: true` reloads such a page once, so the person gets the new release instead of an error. The tab
  remembers it in `sessionStorage`: never twice for the same release, never twice within a minute, and never without
  `sessionStorage` - a page served old again after its reload stays put. A page someone has typed into is never
  reloaded: what they typed would be lost. Offline is no old page.
- `onOldPage({ release, file, by, reloading, why })` is called once a page load either way: show your own "A new
  version is out - reload" where it doesn't reload (`why`: `off`, `typed`, `again`, `storage`).
- Fewer such pages: keep the last release's files for a while after a deploy - Vite's and webpack's file names carry
  a hash, so a new build copied beside the old one never meets it (a CDN that keeps old files does the same) - and
  tell Errors when a release goes live, so it knows the old pages from the first minute. With Next.js, set
  `deploymentId` (or `NEXT_DEPLOYMENT_ID`): it then loads a page on the old deployment anew instead of navigating
  inside it.

### What the browser reports by itself

A browser tells a page things no `try`/`catch` sees: a script, a style or an image your content security policy
blocked; an API it will remove (a deprecation); something it refused to do (an intervention). With
`browserReports: true` the page counts them and posts the numbers. Errors keeps them as numbers on a page of their
own, "Browser reports" - how often, on how many pages, since which release - never as events or issues, and never
against your month's events. Off unless you ask: with it off nothing listens and nothing is sent.

```js
createErrorReporter(client, { browserReports: true });                    // all three
createErrorReporter(client, { browserReports: ['policy', 'deprecation'] }); // or only some
```

With mybeast/errors-laravel, `MYBEAST_ERRORS_BROWSER_REPORTS=true` on the server asks for it in the config the page
gets (`browser_reports`), and the page's own option, when you give one, has the last word.

- **What leaves the page**: for a policy violation the directive as the browser names it (`script-src-elem`), what was
  blocked - never more than its origin: `self`, `https://cdn.example.com`, a scheme alone (`data:`), or the browser's
  word (`inline`, `eval`) - and where the code that asked for it is, the same way. For a deprecation or an
  intervention the browser's id and words; an address in the words is cut to its origin, and a page of a browser's or
  a standard's own documentation keeps its path. The document goes as its path, an id in it as `*` (`/orders/*`),
  with the page's `release`.
- **Never**: a query string, a script sample, the policy's text, a referrer, a line or a column, anything of the
  person.
- **Also what happened before the SDK ran.** Chrome and Edge hand over every report of the page, so an inline
  script blocked while the page was still loading is counted though your bundle loads last. Other browsers tell only
  of policy violations, and only from the moment the SDK listens: load it early if those matter to you.
- **Folded in the page**: a post holds each kind of report once, with how many times. The first goes two seconds
  after the first report, later ones ever further apart, the last as the page is left.
- **Extensions**: what a browser extension put into the page arrives too and is told by its scheme
  (`chrome-extension:`); Errors' built-in filter "Browser extensions" keeps it out unless you switch that off.
- **Whose code it was** is the browser's word, and one case has none: this SDK wraps `fetch` and `XMLHttpRequest`
  (`http`, on unless you switch it off), so for a connection your policy blocked, and for a deprecation or an
  intervention of those two, the browser names the wrapper's file whoever called. That file is then sent as nothing,
  and Errors says the browser didn't say.
- Your policy needs nothing new: no `report-uri`, no `report-to`. If it sets `connect-src`, it already allows the
  address the SDK sends errors to, and these go to the same one.

## On a server (Node)

For a Node 20+ process that is not a PHP app: a websocket relay, a worker, a Next.js server. No dependency: it uses
the global `fetch` and Node's own `zlib`, `fs`, `os`, `path` and `crypto`.

```js
import { init } from '@mybeast/errors/node';

const errors = init({
    url: process.env.MYBEAST_ERRORS_URL,          // https://services.my-beast.com/errors
    secret: process.env.MYBEAST_ERRORS_SECRET,    // sk_….… - a server secret, never the browser's public key
    environment: 'production',                    // made one as the PHP SDK does: "EU.prod" is "eu-prod"
    release: process.env.RELEASE ?? null,
    server: undefined,                            // default: MYBEAST_ERRORS_SERVER, else the host name; none on a laptop (below)
    spoolPath: undefined,                         // default: a folder under os.tmpdir(), named after a hash of the url and the key's public part
    tags: { region: 'eu' },
});
errors.install();                                 // uncaught exceptions and unhandled rejections

errors.captureException(error, {
    level: 'error', tags: { room: 'lobby' }, fingerprint: ['relay', 'down'],
    transaction: 'POST /orders/[id]', request: { method: 'POST', url: req.url, route: '/orders/[id]' },
    subject: 'user:42', account: 'acme', internal: false, contexts: { socket: { open: 3 } },
});
errors.captureMessage('Queue is behind', { level: 'warning' });
errors.addBreadcrumb('connected', { peer: 'eu-1' });   // a step before the next events; at most 30
await errors.flush();                                  // send what waits now (how many this call sent)
errors.close();                                        // stop the timers and the process handlers
```

`init` never throws. With the url or the secret missing or malformed it returns a reporter whose every method does
nothing, and says so once on `console.warn` (`quiet: true` says nothing). Messages never repeat the secret.

**The spool comes first.** Every captured event is written at once, synchronously, to a file in the spool folder (one JSON
file each, written to a temporary name and renamed), and only then sent. So an event captured as the process dies is still
there for the next start, which sends it. The folder holds at most 5 000 events, then new ones are dropped with one
warning. `flush()` reads the oldest files, 50 to a call, posts them gzipped, deletes a batch's files only when the
service answered 2xx and stops at the first failure; a lock file keeps two processes that share the folder from
sending the same files. An event the service refuses is said once and never sent again.

**A container's own disk goes with the container.** The default spool is under the temp folder: if the container
is replaced, whatever had not been sent is gone. Where that matters, give `spoolPath` a folder on a mounted volume.

**When it sends:** about a second after a capture (a burst goes as one batch), every minute for what is left, and at
`init` for what an earlier process left. Every call has a 3 second timeout, every timer is `unref()`ed: the SDK never
keeps a process alive and never throws into it. While the service is away the files wait. A batch it answers it will
never take (too large, or not what it reads) is sent again in halves, and an event refused even alone is dropped with
one warning - kept, it would hold up every event after it.

**`install()`** listens to the process, and changes nothing about how it ends:
- an uncaught exception is captured through `uncaughtExceptionMonitor` (level `fatal`). The monitor does not change
  what Node does next, and the event is in the spool before the process exits.
- an unhandled rejection is captured with level `error`. Adding an `unhandledRejection` listener changes Node's
  default - which is to end the process - so when ours is the only listener (and `--unhandled-rejections` is not set to
  something else), the reason is thrown again on the next turn: the process ends, or your own `uncaughtException`
  handler runs, exactly as it would have without the SDK. If you have a listener of your own, nothing is thrown again:
  you decided.
- the process's own `fetch` calls become steps (`http`): the method, the host alone - never a path, a query, a body,
  a header or an IP address -, the status (`0` when nothing answered) and the time. A `fetch` that failed puts the
  host it went to on its error too, so Errors can tell Stripe or OpenAI not answering from your app's own bug. The SDK's
  own calls are left out, the wrapping changes nothing for the caller (same promise, same errors), and `close()` puts
  the process's `fetch` back. `http: false` leaves `fetch` alone.

**A check-in** goes at `init` and every hour while the process lives (`sdk: node`, the version, `node 22.3`, and
` · next 15.5` where the app has Next.js), so an environment with no errors can be told from one that cannot send.
The hourly one is a beat: once Errors has had one, it expects the next, and tells your team when a server goes quiet.
The one at `init` promises nothing, so a process that lives a minute (a build, a script) raises no alarm when it ends.

**Which server** every event and check-in came from (`server`), so an issue can show its split by server and say
"Only on worker-3" when one server has nearly all of it while the others did the same work: the `server` option
(`worker-3`), else `MYBEAST_ERRORS_SERVER`, else the host name; `false` sends none. At most 64 of letters, digits and
`. _ : -`, anything else becomes `-`. A person's own computer sends none by itself - the `local` or `development`
environment, macOS, Windows -: its host name is often its owner's ("Janes-MacBook-Pro"). A container is named by its
id, a new one with each deploy: the issue's page shows the five biggest and "and N more" and compares only servers
of the same release. A name that stays with the replica reads better: Kubernetes needs nothing (a pod's host name is
its name), Docker Swarm takes `MYBEAST_ERRORS_SERVER: "{{.Service.Name}}-{{.Task.Slot}}"`, Compose with one container
a service `MYBEAST_ERRORS_SERVER: api`. On the edge (Next.js's middleware) there is no host name: only a name you give.

**What leaves the server:**
- **Ids only** for people: `subject` and `account` are sent only when they fit `^[A-Za-z0-9._:-]{1,64}$` - an id, never a
  name or an e-mail. One that does not is left off, with one warning.
- **Paths without values:** `request.url` leaves as the path and the query's keys (`/search?q=&page=`); a reset or
  verification token in a path becomes `[token]`. Use `route` for the pattern (`/orders/[id]`). Headers, cookies and
  bodies are never read.
- **Scrubbed text:** messages, source lines, breadcrumbs and the strings in `contexts` have e-mail addresses
  (`[email]`), a key of a kind My Beast knows as its kind (`[secret:stripe]`, `[secret:jwt]`: before anything else),
  other `sk_` keys, bearer tokens and long secrets (`[token]`), IBANs (`[iban]`), phone numbers
  (`[phone]`), Finnish identity codes (`[hetu]`) and card numbers (`[card]`: 15 to 19 digits that pass Luhn's check)
  replaced - the same words as the PHP SDK's. A UUID stays whole, though its digits may look like a phone number. The
  service scrubs again on arrival.
- **Source lines**, 5 before and after each in-app frame, read from disk (at most 25 frames, files over 1 MB skipped,
  each line cut to 200 characters). A frame is in-app when it is under `appRoot` (default `process.cwd()`) and not
  under `node_modules`. No argument of any call is ever in a stack.

Breadcrumbs and tags belong to the reporter, not to a request: a process serving many requests at once shares them. Pass
what belongs to one request - `tags`, `request`, `subject` - to the call that captures it.

## Next.js

For a Next.js 15 app, in `instrumentation.ts`:

```ts
import { init, requestErrorHandler } from '@mybeast/errors/next';

const errors = init({
    url: process.env.MYBEAST_ERRORS_URL,
    secret: process.env.MYBEAST_ERRORS_SECRET,
    environment: 'production',
    release: process.env.RELEASE,
});

export async function register() {
    errors.install();
}

export const onRequestError = requestErrorHandler(errors);
```

`onRequestError` captures each error Next.js catches in a render, a route handler, a server action or a middleware, with
the transaction `<METHOD> <route pattern>` (`GET /orders/[id]`, never the path with its ids), the method and the path,
and the tags `router` (`app` or `pages`), `route_type` (`render`, `route`, `action`, `middleware`), `render_source` when
Next gives it, and `digest`. Next shows the same digest to the browser, so the browser's report and this one can be
matched. The handler never reads cookies or any other header.

In Next's **edge runtime** (`NEXT_RUNTIME=edge`) there is no file system: `init` sends each event at once with `fetch`
(gzipped where the runtime has `CompressionStream`), keeps no spool, reads no source lines, sends no check-in and awaits
nothing. An edge request that ends the moment it has answered may not get its report out; `await errors.flush()` waits for
the posts where you can hold the request open. The package's `exports` hand the edge build a file that imports no
`node:` module (the conditions `edge-light` and `worker`), so the Node reporter never enters it.

If your build still complains of a `node:` module in the edge bundle, load the server's reporter the way Next's own
guide loads Node-only code, and report requests' errors from it:

```ts
let errors: { captureException(error: unknown, options?: object): unknown } | undefined;

export async function register() {
    if (process.env.NEXT_RUNTIME === 'nodejs') {
        const { init } = await import('@mybeast/errors/node');
        const reporter = init({ url: process.env.MYBEAST_ERRORS_URL, secret: process.env.MYBEAST_ERRORS_SECRET, environment: 'production' });
        reporter.install();
        errors = reporter;
    }
}

export async function onRequestError(error: unknown, request: { path: string; method: string }, context: { routePath?: string }) {
    errors?.captureException(error, { handledBy: 'request', request: { method: request.method, url: request.path, route: context.routePath } });
}
```

## Working on this SDK

For whoever changes the SDK, in its repository: the npm package holds only `src/`, `schemas/` and `types/`, and the
demo uses My Beast's own local checkout. The browser is `src/*.js`, the server `src/node/`, Next.js `src/next/`.

### Try it against a local Errors

In My Beast's own checkout, where Errors runs at http://localhost:8024/errors:
1. `php -S 127.0.0.1:8005` in this folder
2. List `http://localhost:8005` as an origin of the project.
3. Open `examples/demo.html?key=<public key>`.

### The list the SDKs share

`window[Symbol.for('mybeast.ownAddresses')]` is an array of strings: the addresses the My Beast SDKs on a page call by
themselves. `@mybeast/sessions` adds where its recorder uploads to (`{url}/v1/parts`), and this SDK reads it:
`src/own.js` has the rules. Neither SDK imports the other, so the key and the shape are a contract - change them in
both. `@mybeast/sessions`' tests run the two together when both repositories sit side by side.

### Tests

```bash
npm install && npm test && npm run test:types   # node --test (the server tests run small child processes), then tsc on test-d/; schemas/ must equal services/schemas/errors (when services/ is there)
```

### Releasing

Set `version` in `package.json`, add it to `CHANGELOG.md`, then tag it: `git tag v0.2.0 && git push --tags`. The
Publish workflow checks that the tag is the version, runs the tests and stages it on npm through npm's trusted
publishing (no token stored anywhere). It goes live when a maintainer approves it with the npm organisation's
two-factor code: the package's Staged Packages tab on npmjs.com, or `npm stage approve <id>`. The first version went by
hand (`npm publish --access public`); then the package's settings on npmjs.com named this repository's `publish.yml`
as its trusted publisher, allowed to stage only.

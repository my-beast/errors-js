# Payload contract

Every payload a host and the Errors module of services exchange has a JSON Schema here, by version (`v1/`). The
module (`services/schemas/errors`) is the source; each SDK keeps a copy under its own `schemas/` and a test fails when
the copy differs from this one (when services/ is there). Change a schema only together with the module and both
SDKs. Paths are below `MYBEAST_ERRORS_URL` (`…/errors`).

| File | What |
|---|---|
| `v1/client-token.schema.json` | The claims of a client token (the browser's proof of who and what) |
| `v1/client-token-header.schema.json` | Its JWT header: HS256, `kid` = the signing key's public id |
| `v1/fixtures/client-token.json` | One token, fixed: the PHP SDK must mint it byte for byte, the service accept it, the JS SDK read it |
| `v1/error-event.schema.json` | One error from a server SDK (`POST /v1/errors`, batches of up to 100, gzip) |
| `v1/browser-error.schema.json` | One error from a page (`POST /v1/browser-errors?key=…&t=…`, text/plain) |
| `v1/fixtures/places.json` | What a page calls its part (`component`), and what of it leaves the page and is kept: the browser's SDK and the service give the same answers |
| `v1/relayed-browser-errors.schema.json` | Pages' errors the host received itself and passes on (`POST /v1/relayed/browser-errors`, batches of up to 100, gzip) |
| `v1/transaction.schema.json` | One measured request or job, when the host turned performance on (`POST /v1/transactions`, batches of up to 100, gzip) |
| `v1/checkin.schema.json` | A host saying it can reach the service (`POST /v1/checkins`): its scheduler's hourly beat, or - `by` - the end of a request, a job or a command on a host with no scheduler |
| `v1/task-report.schema.json` | What a host's scheduler ran, and what its schedule holds (`POST /v1/tasks`, up to 200 runs, gzip) |
| `v1/job-recoveries.schema.json` | Queued jobs that failed a try and worked on a later one (`POST /v1/jobs`, up to 200 notes, gzip): never counted against the month; a failed try's own event says how it ended (`context.job.ended`, `retry_in`) |
| `v1/job-retries.schema.json` | Failed jobs `queue:retry` put back on the queue, how the run of each ended (worked, or in the failed jobs again), and the ones the host's failed jobs hold no more (`POST /v1/job-retries`, up to 200 notes, gzip): never counted against the month; "Failed jobs put back on the queue", below |
| `v1/counts.schema.json` | Exact counts of what a host served and ran, minute by minute: requests by route pattern and status, queued jobs' attempts by class (`POST /v1/counts`, a minute of a server a batch, up to 5,000 entries, gzip) |
| `v1/tag-counts.schema.json` | The same requests and job attempts by the values of the tags an app compares (`POST /v1/tag-counts`, a minute of a server a batch, up to 5,000 entries, gzip): what an issue's failing events are held against |
| `v1/browser-reports.schema.json` | What a browser reported by itself, counted in the page: what its content security policy blocked, deprecations, interventions (`POST /v1/browser-reports?key=…&t=…`, text/plain, up to 50 kinds a post) |
| `v1/relayed-browser-reports.schema.json` | Those posts, received by the host itself and passed on (`POST /v1/relayed/browser-reports`, batches of up to 100, gzip) |
| `v1/deprecations.schema.json` | What PHP, a framework and a host's packages say is deprecated, counted by place, minute by minute (`POST /v1/deprecations`, a minute of a server a batch, up to 500 places, gzip): only when the host's config turned it on |
| `v1/account-worth.schema.json` | What the accounts an environment's errors hit pay the host a month, for the ones the service asks about (`POST /v1/accounts`, up to 200 accounts, gzip): only from a host that set it up, never counted against the month |
| `v1/webhook.schema.json` | What the service asks a host to do (`issue.notify`), and how it is signed |
| `v1/release.schema.json` | A release went live in an environment, and the packages its lock files name (`POST /api/v1/releases`) |

A batch (`POST /v1/errors`, `/v1/transactions`) is answered 202 `{"accepted", "duplicates", "filtered", "refused":
[{"event_id" | "id", "reason"}]}`: a refused one never fits and is not sent again; `filtered` counts the events that met
a filter the project set at the door (its Errors settings) and were dropped - not stored, not counted against the
month, nothing for the SDK to do. Past the project's monthly limit (its package's
`events_per_month`, `transactions_per_month`) the rest of the month's are refused as `monthly-limit` until the 1st (UTC):
the SDK drops them and says so once a month. A page's error past it is answered 202 and dropped.

Recordings are sessions.my-beast.com's (its own `schemas/`).

## A page on an old release

A page opened before a deploy runs the release it was opened on; when it then loads a part of the app it hasn't loaded
yet and the deploy removed that release's files, the load fails. The page's report says so with `old_page` (`by`,
`file`, `reloaded`), once a page load; its `release` is the page's own.

- When another release began in that environment (a deploy said it went live, else it was first heard) before the
  report, the page was an old one: every such report of the release goes to one issue, "Pages still on release … after a
  deploy" (the fingerprint `mybeast|old-page|<release>`), with the tag `reloaded: yes|no`. It is never a regression of
  another issue, tells nobody it opened unless the project's Errors settings say so, and resolves itself an hour after
  its last report.
- With no newer release, or no release, the report goes where its error always went, `old_page` kept beside it: the
  release itself may lack the file.
- A project's own rule that drops "ChunkLoadError" meets the report as the page sent it, first.

## What a page was given

A promise can be rejected with any value there is, and an app can report any. Of one that is no Error the SDK makes an
Error, with a stack of its own: the number 0, the text "0" and `Error("0")` all arrive as `Error: 0`. A page's report
says beside it what it was given (`v1/browser-error.schema.json`):

- `reason_type`: the value's kind - `error`, `string`, `empty`, `number`, `bigint`, `boolean`, `null`, `undefined`,
  `object`, `function`, `symbol`. A word alone: never the value, a class's name or a key of an object.
- `stack_from`: `reason` for the value's own stack, `capture` for one the SDK made where it noticed the error. Such
  frames are no place of the error: an issue's page says so, and names none of them as where it broke, as an issue's
  place or as a file it is found by.
- `react_outcome`: what React told became of its error, `caught` by an error boundary or `uncaught`.

All three may be left out or null. A report without them is an older SDK's: the pages say "Not recorded" and guess
nothing. A word the service doesn't know reads the same. No report is refused, dropped, grouped or counted another way
for any of them: an event lands in the issue it would have landed in.

A page's domain is never the report's own word. It is the origin the door let the page in by, or the one its host
passes on, and is kept as the tag `origin`; of `url` the path is kept, with the keys of its query and no value.

## Which server

An error event, a check-in and a task report name the server they come from by one name (`server`; a task report's
`host`): what `MYBEAST_ERRORS_SERVER` says (`worker-3`), else the host's name - and nothing on a person's own
computer (the `local` or `development` environment, macOS, Windows), whose name is often its owner's. A name is 1-64
of letters, digits and `. _ : -`. The service keeps it on the event, and which servers it heard in each hour - from
all three, with what each was seen doing (requests, queued jobs) and at which release -, so an issue's page can say
how its events split over the servers and whether one alone has them while the others did the same work.

## A page's errors, received by the host

A host may receive its pages' errors at its own address, write them down there first, and pass them on
(mybeast/errors-laravel's receive route; `../../../RECEIVER.md`). Its server then sends them here:

`POST /v1/relayed/browser-errors`, with the server secret, `{"reports": [...]}`, gzip when it says so.

- Each report is the page's own body with what the host knows about it: `received_at`, the `environment`, the
  page's `agent` and `origin`, and who it was (`subject`, `account`, `internal`), which the host read from the page's
  client token. The server secret vouches for all of it, as it does for an event on `/v1/errors`.
- It goes the way a page's own report goes: the stack is mapped with the release's source maps, the platform is the
  browser, the fingerprint is the same. So one error is one issue whichever door it came by.
- The event's time is `received_at`. Ahead of the service's clock it is placed at now. Older than the project keeps
  events, the report is refused.
- A report needs an `event_id`: the host gives it one when the page sent none. Sent again, it is a duplicate.
- `person: "withheld"` says the host knows who it was and keeps that at home. Such a report names no subject and no
  account (one that does is refused), and Errors' pages say people aren't counted for it. A server's own event on
  `/v1/errors` says the same with the tag `person: "withheld"` (`context.tags`), as mybeast/errors-laravel does
  under `MYBEAST_ERRORS_SENDS=no_person` for an error that had a person.
- The `origin` is kept as a tag and not checked against the project's list: the host checked it against its own.
- Nothing is read from the request itself: no address, no `User-Agent`, no `Origin`.
- It meets the project's filters as a page's own report does - an extension's code, a script a browser adds, a robot,
  a rule of the project's own - by what the host passed on. A host that cuts the `agent` down to the browser and the
  system leaves a robot's name out, so a robot's report is not known for one here.
- Answered as a batch, 202 `{"accepted", "duplicates", "filtered", "refused": [{"event_id", "reason"}]}`: here a
  host hears `monthly-limit`, which a page never does.
- A batch of these is not a sign of life of the server: only `/v1/errors` and `/v1/checkins` are.

## Another service's failure

Errors tells another service's failure from the app's own: a timeout, a failed connection, a 5xx or a 429 from a
service the app calls is that service's side; a 4xx stays the app's - it is the service's answer to what the app
asked. It reads, outermost exception first:

- the exception's class - Laravel's `ConnectionException`, Guzzle's, Symfony's, those of Stripe's, AWS's, OpenAI's,
  Anthropic's and Resend's SDKs - and, in a vendor's namespace, whose it is;
- the host its message names, never the path or the query;
- its `call` (`{host, status}`), which mybeast/errors-laravel reads off the exception's own request and response;
- the last outgoing step before it: a server's `call` step (`METHOD host/path`, `data.status`), a page's or a Node
  process's `http` step - with `data.host` for another origin's, which @mybeast/errors sends.

A host of the app's own site (its project's origins) or of its own network (`localhost`, `.internal`, a private
address) is never another service, and an IP address is never kept. Grouping does not change: whose side it failed on
is the event's and its issue's, not the fingerprint's.

## A Livewire update

Every Livewire page posts to one route, so an event's route doesn't say what ran. An event of such an update says what
it was for in `context.livewire`, which mybeast/errors-laravel reads from the request's body:

- `component` and `method`: the first component of the request and the first thing asked of it - a method it calls,
  else `set <property>` for a field that changed, `null` for neither. `more`: how many components came with it.
- `components`, only where the request asked for more than one thing - a method, and a field sent along with it, are
  two -: up to five components `{name, actions, more}`, each with up to five different actions of its first fifty; its
  `more` counts the others and those with no name to give. Livewire's own calls that run nothing (`$commit`, which its
  version 4 sends beside a field that changes at once, `$set`, `$sync`, `$refresh`) are left out where anything else
  was asked.
- Livewire takes a request's components in turn, sets the fields of each and then calls its methods, and nothing says
  which of it broke. So where there was more than one thing an issue's page lists them and blames none, and
  `transaction` is the route's name - or `livewire <component>`, when every component of it was that one, and
  `livewire <component>::<action>`, when each of them was asked that one thing. Of a request with one component the
  error's own calls say which half it came out of (`HandleComponents->updateProperties`, `->callMethods`): then only
  that half is here.
- An event without `components` is read by the other three: with `more` above 0 its `method` isn't said to be what ran.
  Nor is it where the event's frames say that a field was being set: mybeast/errors-laravel 0.2 named the method and
  sent no word of the fields.
- Names from the app's code and counts, never a value: a component is letters, digits and `. _ : \ / -`, at most 150;
  an action at most 80. A step of a property's path that may be a key of the page's data is `*` (`set rows.*.name`),
  in every field that names an action: these, `transaction`, its tag, the step before the error and a measured
  request's name. `v1/fixtures/livewire-actions.json` holds the examples, and both suites give its answers; the service
  reads a key out of what an older package sent by the same rule.
- Whatever else a sender puts there is dropped, and what isn't of this shape reads as not recorded. No event is
  refused, grouped or counted another way for it.

The tag `livewire` is the first component's name, in a batch too: what its exact counts are kept by (below). It says
which update an event was in, not what failed.

## Exact counts

`POST /v1/counts`, with the server secret, `{"id", "environment", "counts": [...]}`, gzip when it says so
(`v1/counts.schema.json`). mybeast/errors-laravel sums them in the process and sends a minute of a server a batch,
from its minutely flush.

- An entry is a minute (UTC), a release, a kind (`request`, `job`), a name and a status, and how many. A request's
  name is its route's pattern as the SDK says a request elsewhere - `"POST /orders"`, `"GET /posts/{post}"`, a Livewire
  call `"LIVEWIRE admin.orders-table"` -, never a path with its ids; `null` for the requests no route answered, in one
  bucket, with no path. A job's name is its class. A request's status is each 4xx by itself and `1xx`, `2xx`, `3xx`,
  `5xx` as classes; a job's attempt is `processed` or `failed`, and one that put the job back on the queue neither: it
  is not counted.
- Kept by environment, release, name, status and hour, as long as the project keeps events. Never counted against the
  month, and not a sign of life: only `/v1/errors` and `/v1/checkins` are.
- A batch's `id` taken before: every entry is a duplicate. The SDK makes it from the minute and what it holds, so a
  minute sent twice counts once.
- A project holds so many names and statuses (`errors.counts.max_keys`, 2,000 a project): an entry for one more is
  refused as `no-room`, the rest are kept. Older than 7 days, or than the project keeps events: `too-old`. Ahead of
  the service's clock: placed at now.
- Answered 202 `{"accepted", "duplicates", "refused": [{"name", "reason"}]}`; a refused entry never fits and is not
  sent again.

## Counts by tag

`POST /v1/tag-counts`, with the server secret, `{"id", "environment", "counts": [...]}`, gzip when it says so
(`v1/tag-counts.schema.json`). An app names the tags worth comparing in the SDK's config
(`MYBEAST_ERRORS_COMPARE=plan,locale`, up to 5, none by default); mybeast/errors-laravel then counts each request and
each queued job's attempt once under each of them, beside the exact counts and by their path. An app that names none
sends nothing here.

- An entry is a minute (UTC), a kind (`request`, `job`), a name as in the exact counts, a tag, and how many - by the
  tag's `value` as it stood when the work ended, by `null` for a tag that was not set, or by `null` and `dropped`:
  the rule that keeps a value from being counted under itself.
- The rules, the same in the SDK and here (`v1/fixtures/tag-values.json` holds their examples and every suite gives
  its answers): `email` (an e-mail's shape, or the scrubber's `[email]`), `key` (a key's shape, `[secret:…]`,
  `[token]`), `id` (a UUID, a ULID, 16 or more hex characters, 5 or more digits in a row, 20 or more letters and
  digits holding both, `[id]`, `[n]`), `scrubbed` (any other marker a scrubber left), `long` (over 64 characters, or
  more than one line), and `cap`: of a tag the SDK keeps the 50 most counted values of a minute apart, and the rest
  are one bucket. The service applies the rules again to what arrives, so a value it would drop is never kept
  whoever sent it, and it reads an event's own tag by the same rules: the two shares on an issue's page are of the
  same thing.
- Kept by environment, name, tag, value and hour (`error_tag_values`, `error_tag_counts`), as long as the project
  keeps events and 30 days at most. Never counted against the month, and not a sign of life.
- A project and environment hold so many compared tags (`errors.compared.max_tags`, 10) and so many values a tag
  (`errors.compared.max_values`, 50): an entry of one more tag is refused as `no-room`; one more value is counted in
  the tag's `cap` bucket, never refused. A name the exact counts have no room for (`errors.counts.max_keys`):
  `no-room`. Older than 7 days, or than the project keeps events: `too-old`. Ahead of the service's clock: placed at
  now.
- A batch's `id` taken before: every entry is a duplicate.
- Answered 202 `{"accepted", "duplicates", "refused": [{"name", "tag", "reason"}]}`; a refused entry never fits and is
  not sent again. A service without this door answers 404: the SDK drops what it had and says so once a day.
- An erasure (`DELETE /api/v1/subjects/{subject}`, `/accounts/{account}`, below) forgets a compared value that is
  exactly that id, in every environment of the project: what was counted under it moves to the tag's `cap` bucket,
  so every share is still of the same traffic, and `erased` counts each value that went. A tag that names a person is
  no tag to compare: an id shaped like a word (`acme`) is counted as it is, and kept as long as the counts.

## Deprecations, counted by place

`POST /v1/deprecations`, with the server secret, `{"id", "environment", "release", "minute", "places": [...],
"dropped"}`, gzip when it says so (`v1/deprecations.schema.json`). mybeast/errors-laravel hears them through Laravel's
own hand-off to its "deprecations" log channel - it sets no error handler and touches no channel -, counts them in the
process and sends a minute of a server a batch, from its minutely flush. Off until the host's config turns it on
(`MYBEAST_ERRORS_DEPRECATIONS=true`).

- A place is a level (`php`: PHP's own, `E_DEPRECATED`; `user`: raised by code, `E_USER_DEPRECATED`), who deprecates
  (`by`: `"php"`, a Composer package, `"app"`, or null), the message with its values taken out, a file from the app's
  root and a line, and whose code that line is (`owner`: `"app"` or the package under `vendor/`). For a library's
  deprecation the line is the one that called the deprecated function - what a team has to change -, not the
  library's own `trigger_error()`. A Blade view is named by its source, with line 0.
- Counted, never kept one by one: a place has a count a day, the hours of the day it was raised in, when it was first
  and last seen and in which releases. Kept for 30 days after it was last seen. Never an error event, never counted
  against the month, no alert, and not a sign of life: only `/v1/errors` and `/v1/checkins` are.
- A batch with no places says the host is listening, on which release: the SDK sends one an hour while nothing is
  raised, and at once after a new release. A place reads as gone since a release only when a newer release was heard
  after the place was last seen and it has been silent for longer than it ever was before.
- A batch's `id` taken before: every place is a duplicate. The SDK makes it from the minute and what it holds.
- A project holds so many places (`errors.deprecations.max_places`, 1,000 a project): one more is refused as
  `no-room`, the rest are kept. A `minute` older than 7 days: every place `too-old`. Ahead of the service's clock:
  placed at now.
- `dropped` counts what was raised past the room for distinct places - a process's (200 between two writes), a
  batch's (500): the page says the list may be longer than it shows.
- Answered 202 `{"accepted", "duplicates", "refused": [{"file", "line", "reason"}]}`; a refused place never fits and
  is not sent again.

## What an account pays

`POST /v1/accounts`, with the server secret, `{"environment", "accounts": [...]}`, gzip when it says so
(`v1/account-worth.schema.json`). Only a host that set it up sends it: mybeast/errors-laravel once the app gave it a
resolver (`Errors::accountWorthUsing`), from its scheduler every ten minutes, and only while it sends everything
(`sends: full`). An amount is the host's business data: it is never on an event, never sent from a page, and a
project that sends none sees the pages it saw before.

- **Pulled, not pushed.** The answer names the accounts the service wants: the ones this environment's errors hit in
  the last 30 days (or as long as the project keeps events, when that is shorter), customers only, that have no
  worth yet or whose worth was not heard for a day - at most 200, the latest seen first, `more` when others wait. An
  empty `accounts` is how a host asks. So the host never sends its customer list: only the accounts its errors
  already named.
- An entry is the account's id and what it pays a month: `amount` in the currency's minor units, `currency` (ISO
  4217), and optionally its `plan` and a `label` - the account's name, for the host's own team. A yearly price is its
  twelfth. `amount: 0` is an account that pays nothing: known. `{"account", "known": false}` is one the host does not
  know: what was kept of it is emptied and it is asked about again in a day.
- **Not known is never 0.** An issue's pages say how many of the accounts it hit are not known, and add up only the
  ones that are. Amounts in two currencies are never added up or converted: each currency has its own sum.
- Kept by project, environment and account, one current value each (no history). A worth not heard for 3 days is
  stale and the pages say since when; one not heard for 30 days is deleted. `DELETE /api/v1/accounts/{account}`
  deletes it in every environment, with the account's events.
- A `label` is shown on the service's own pages only: never in its API or MCP answers (they give numbers), an alert,
  a notice or a webhook. An e-mail address in it does not arrive: the SDK scrubs it as any text, and the door does
  again.
- Never counted against the month, and not a sign of life: only `/v1/errors` and `/v1/checkins` are.
- Answered 202 `{"accepted", "unknown", "refused": [{"account", "reason"}], "wanted": [...], "more"}`. A refused
  entry does not fit (an amount with no currency, a currency that is no three letters) and is not sent again as it
  is: its account is kept as not known. A service from before this door answers 404: the SDK says so once a day and
  sends nothing more until then.

## The host's server API

With the server secret (`Authorization: Bearer sk_….…`). An id is 1-64 of `A-Z a-z 0-9 . _ : -` (any other: 404, and the
SDK answers 0 without asking); erasing again answers 0. An erasure's audit row never keeps the id it erased.

| Call | What | Answer |
|---|---|---|
| `POST /api/v1/releases` `{version, environment, packages?}` | A release is live in an environment. It sends nothing to anyone: an "it's fixed" that waits for another build is then offered to a person on the issue's page; with `packages`, what it runs (`v1/release.schema.json`, below) | 200 `{"version", "environment", "notified": 0, "packages"?}` (`notified` is kept for older clients, always 0) |
| `PUT /api/v1/releases/{version}/files/{sourcemap\|font}/{name}?asset={path}` | A release's source map (or font), the raw bytes; `asset`, where a source map's file is on the site (below) | 201 `{"name", "size", "sha256"}` |
| `DELETE /api/v1/subjects/{subject}` | Every error event of the person (the identity's subject), their notices, and their entries in webhook deliveries | 200 `{"erased": n}` |
| `DELETE /api/v1/accounts/{account}` | Every error event of the account (the identity's account), whoever it happened to, and its people in webhook deliveries | 200 `{"erased": n}` |

### A source map's path

A frame is shown with the app's code only from a map known to be its own file's: of its project, of its release, and
of the place the file has on the site. `asset` says that place, with `.map` after the file's name. Its last part is the
`{name}` of the call. It is one of:

- the file's path on the site: `…/files/sourcemap/app.js.map?asset=/build/js/app.js.map` for
  `https://app.example/build/js/app.js`. An app served below a path says that path too: `/shop/build/js/app.js.map`.
- its whole address, where its files come from a host of their own: `asset=https://cdn.example.com/build/js/app.js.map`.
  Kept is `//cdn.example.com/build/js/app.js.map`: no scheme, the host in lower case, no port that is the scheme's own.

The answer's `name` says what the map was kept by. A path that cannot be kept - a `..` part, another last part than
`{name}`, over 200 characters - is no error, and neither is none at all, as an SDK from before 23.12.2026 sends: the map
is then kept by its file name alone, `app.js.map`. `{name}` is the file's own, whatever a bundler writes, encoded as any
part of an address: `%5Bid%5D-0123456789abcdef.js.map`. Refused with 422 is a name that does not end in `.js.map`, one
of dots alone, and one with a character nobody sees.

Whose map is whose goes by the file's name:

| The file | Its map |
|---|---|
| Its name carries a hash of its content: `app-3fA9xQ1z.js`, `main-0123456789abcdef.js`, `/_next/static/chunks/3f8h0tzbfnhwk.js` | The one kept by its path or its whole address, whatever host it came from. Without one: the map of that file name, when all the release has of it are the same bytes, and one of them was kept without a folder or in one named as the folder the file is in |
| Its name ends in a hyphen and eight characters that may be a hash or a word: `app-dlauqk2u.js` | The same, but any but the one kept by its whole address only for a file from a host of the project's: the page's own, or one of its browser origins |
| Its name carries none: `main.js`, `main-checkout.js`, `app.20261223.js` | The one kept by its whole address, or the one kept by its path when the file came from a host of the project's. No other |

A hash of a whole build (webpack's `[fullhash]`) stands in the name of each of its files and tells none of them from
another: such a name counts as one without a hash. Where the release has a map of the file's name and this table gives
none, the frame reads "source map unclear" and says why, and shows the browser's own place without code. A release with
more than 5,000 maps gives a frame only the map kept by its file's own path or address.

**One release name, one build.** Another map sent under a name the release has already takes the earlier one's place,
and the release remembers it. Which of the two builds a browser ran is not known any more, so a file whose name carries
no certain hash reads "source map unclear" from then on - and so does a file with one, where its map was kept by its
file name alone. Give each build a release name of its own. The same bytes sent again are the same map: nothing is
replaced.

What none of this can tell, and such a frame shows the code of the map that is there:

- two builds, or two apps of one project, that share a release name and a path, while only one of them sent its map
  with that path - or both did, and only one of them its whole address, which is taken first;
- a hash of a whole build, or eight characters that are a word, while the release has one content alone under that name;
- a browser that still runs an older `main.js` from its cache.

A hash of its own content in each file's name rules all of them out.

Grouping does not change with any of it: an issue's key is filled from a map only for a file named with a hyphen and
eight characters before `.js`, as before, and from the map of that file name the release was sent last, whatever its
path. Every other map is for showing the source.

`mybeast:errors-release` (Laravel) sends `asset` for each map it finds: the map's path below the app's `public/`, else
below the folder it walks; `--sourcemaps-at` says where on the site that folder is. No command uploads a Next.js build's
maps yet: its deploy sends each with this call, 120 calls a minute at most.

## Which run an error is of

A queue worker and a scheduler run one thing after another in one process. A failed job's error is reported after the
job's last event, a worker runs into errors of its own between two jobs, and an app may report an exception long after
it kept it. So an event says whose run it is of, and what it doesn't know it says too. mybeast/errors-laravel does so
since 24.12.2026; until then an event carried whichever job had started last.

- `context.job.execution`: the id of this one run of the job, a UUID made as it starts. The next try is another run,
  and so is the same job delivered twice; `uuid` is the job's, one for all of them. Only an event with it is said to be
  of that run.
- `execution: null`: the job ran when the error was reported, and the error isn't known to be of it - the app caught it
  in another job, or before the worker began. It comes with the job's name, queue, try and uuid, and nobody's `subject`.
- No `execution` at all: an SDK from before it. The job is the one the error was reported with, and no more is said.
- `context.job.logs`: whose log lines `request_id` opens. `own`: this run's. `queued-by`: those of what queued the job -
  a request, a command, another job - and of every job that queued. Left out where that isn't known.
- `context.worker` `{last_job}`: the queue worker's own error, between two jobs: it asked whether to restart, or went
  for the next one. There is no `context.job`, and nobody's `subject`. `last_job` is the class of the job it ran
  before - it need not have to do with the error - or null.
- `context.task` `{key, name, cron}`: the scheduled task it happened in. `key` is the one its runs go under
  (`v1/task-report.schema.json`). `name` comes from the app's code alone - a queued job's class, where a closure is
  written, a command's first word -, never what the app calls the task: that came with its runs. A command of the
  schedule runs in a process of its own, which doesn't know that a schedule started it: its errors name no task.
- An event of an older SDK whose stack shows the worker's loop, and no job being run, was made between two jobs. The
  service reads it so: the job it names becomes `context.worker.last_job` (with `settled: true`), and the SDK's own tags
  of that job go. Its steps and the app's own tags and facts stay, and may be of that job.

Every one of them may be missing, and none of them is a reason to refuse an event, or to group it another way.

## A job that died

A queued job whose process ended while it ran - killed by the kernel or its container past its memory, by its worker
past `--timeout`, by a stop that didn't wait, or by `exit()` in its code - raises no error. mybeast/errors-laravel
leaves a mark while each job runs, and a mark whose process is gone is reported once, at the next worker's start or
by `mybeast:errors-flush`, as an event on `/v1/errors`:

- `exception_class` and its one exception's `class` are `JobDied`, a word the contract keeps for it (as `Message` is
  a report in words); no frames; `level` `fatal`; `transaction` `job <class>`; `fingerprint` `["died", <class>]`, so
  a job's deaths are one issue, whatever ended them. The same death has the same `event_id`: reported again, it is a
  duplicate.
- `message`: "Died while running App\Jobs\ImportFeed (try 2): the process was killed and raised no error. It ran at
  least 41 s and held 512 MB at its last step". Its issue's title is the job's alone: "Died while running
  App\Jobs\ImportFeed".
- `context.job` as any of the job's errors carries it (`name`, `queue`, `connection`, `attempt`, `max_tries`), and
  `died_before`: how many of its earlier tries this server saw die. The job's other errors carry `died_before` too -
  Laravel's `MaxAttemptsExceededException` above all, how a job that kept dying ends.
- `context.died`, what the mark knew: `how` (`killed`, `timed_out`, `exited`, `fatal`, `stopped`), `ran_seconds`,
  `started_at`, `last_seen_at`, `memory_start_mb`, `memory_mb` (at its last step), `peak_mb`, `memory_limit_mb`
  (PHP's; none: no limit), `container_memory_mb`, `worker_memory_mb` (the worker's `--memory`), `timeout`,
  `retry_after`, `stopping` (the signal its worker was told to stop by), `pid`, `found_by` (`worker`, `flush`). Any
  of them may be missing. Never the machine's name: the mark keeps it, for telling its own server's marks from
  another's. `context.breadcrumbs`: the job's last steps the mark kept, up to 20.
- `server`, as on any event ("Which server"): the server the job ran on, by the name its errors carry, written into
  the mark when the job started - never the name of whoever found the mark. None from a person's own computer.
- A project takes them once its admin turns on "Jobs that died" in its Errors settings. Until then each is dropped at
  the door and counted in `filtered`, as a filter's drop is.

## A release's packages

A release names a commit; after a deploy the cause of a new error is as often a package that changed with it. So the
step that says a release is live may send what it runs (`v1/release.schema.json`): mybeast/errors-laravel's
`php artisan mybeast:errors-release` reads `composer.lock` (and `composer.json`, for what the app asks for itself) and
the front end's `package-lock.json`, `pnpm-lock.yaml` or `yarn.lock`; `mybeast-errors release` (cli) does the same for
any app, a Node one first.

- **Names and versions only**: never a lock file's addresses (a private registry's, a git remote's with its token),
  hashes or anything else in it. A branch is its name and the start of its commit (`dev-main a1b2c3d`); an npm
  package from git is `git a1b2c3d`.
- **What runs in production**, and a front end whole: Composer's development packages only when asked, while a
  Laravel app's front-end lock is sent whole - its build bundles what its devDependencies name -, each development
  package marked and the lists that hold them named (`dev`). `mybeast-errors release` sends a Node app's development
  packages only when asked (`--dev`). Two releases are compared on what both lists hold, so a release sent with them
  and one without still compare.
- **Bounded**: 5,000 packages and a 1 MB body. A host with more keeps the ones the app asks for itself first, then by
  ecosystem and name, as many as fit, and says `cut`; a cut list tells versions that changed and never a package
  added or removed.
  Over the bounds, or a list the rules refuse: 413 or 422 `{"message", "field": "packages"}`, and nothing is marked -
  the SDK says the release is live again without the list, so a deploy never stops for it.
- **Kept once**: the first list a release sends in an environment stays its list there; the same list again (a
  release that changed no package) is kept once for the project. A release that never sent one is as before.
- **Compared once**, when its list first comes: with the release live just before it in the same environment. That
  release sent no list, or there was none: nothing is compared, and nothing is said on an issue's page. Each package
  that changed is `added`, `removed`, `up` or `down` (by its ecosystem's rules: Composer's, semver's; `major`,
  `minor` or `patch` by the first number that moved), or `other` (a branch, two copies where there was one).
- **The answer** adds `packages`: `count` (packages kept for the release here), `first` (false: a list was kept
  before, as on a deploy of the same release again), `before` (the release live before it, or null), `compared`, `cut`
  and the counts.
- **Where it shows**: an issue first seen in a release that changed packages says so among its facts, the packages
  its stack goes through first ("guzzlehttp/guzzle 7.9.2 → 7.10.0 is in this stack"), then the major steps; the same
  in the tools' issue (`packages`, and its text). The releases list has a column of them, and each release a page of
  its changes.

## Failed jobs put back on the queue

A job that failed for good sits in the host's failed jobs until someone runs `queue:retry`. Errors knows which jobs
failed for good with which issue (the events of their tries, `context.job`), so once the issue is fixed it can say
which to retry - and the host does the retrying. Nothing here lets the service start one.

- **The read**: `GET /api/v1/issues/{issue}/jobs` with the server secret (or an agent key), `?after=&limit=&gone=`.
  `{"issue": {id, status, environment, title, url}, "failed_jobs": {total, waiting, gone, retried, worked,
  failed_again, unheard, state, advice, command, words} | null, "jobs": [{uuid, name, failed_at, try, max_tries,
  release, gone}], "next"}`: the jobs left to retry by their uuid, the first heard of first, 200 a call unless `limit`
  says (500 at most), `next` the `after` of the following call. `gone=1` lists the ones a host said its failed jobs
  hold no more as well. `failed_jobs.advice` follows the issue: `fix-first` (open or ignored), `resolved`,
  `unconfirmed` (resolved, its fix not confirmed by the counts yet), `confirmed`.
- **The retry** is the host's: `php artisan mybeast:errors-retry <issue>` (mybeast/errors-laravel) reads that list,
  keeps the jobs its failed jobs still hold and hands them to Laravel's own `queue:retry`.
- **The mark**: when `queue:retry` puts a job back - by that command, by hand or from a deploy script: Laravel's
  `JobRetryRequested` - the SDK writes `mybeast_retried` into the job's payload - the moment, in milliseconds on the
  host's clock. A host that set `MYBEAST_ERRORS_JOBS_EVERY_RETRY=false` marks only that command's retries. A retried job
  keeps its uuid, so this number is what tells one run of it from the next. A job that carries one keeps it when it is
  put back unmarked later, so that run still says how it ended.
- **The notes** (`POST /v1/job-retries`, `v1/job-retries.schema.json`): `queued` when it was put back - written once
  Laravel's push of it has not thrown -, `worked` when that run ended well (at any try: Laravel says nothing of a job
  that simply works), `failed` when that run ended in the failed jobs again (the queue's own word, so also where no
  error was reported: a timeout, a job failed by hand), `gone` when the host looked for a job and its failed jobs
  held it no more. The events of the tries that fail in that run carry the number as `context.job.retried`: they say
  which issue it failed again with.
- Put together by `uuid` and that number alone, whatever order they come in; a note of an older retry than the one
  known changes nothing. A note about a job the service never heard failing in that environment is dropped
  (`unknown`). `gone` counts only while it is later than the job's last failure, and is forgotten when the job is
  put back or runs after it.
- **Where a job that failed again waits**: with the issue it failed again with; where the run told no error at all,
  with every issue it failed with before.

## What a browser reports by itself

A browser tells a page what no try/catch sees: a script, a style or an image its content security policy blocked, an
API the browser will remove (a deprecation), something it refused to do (an intervention). A page whose SDK is told to
(`browserReports`, off unless asked) counts them and posts the numbers - `POST /v1/browser-reports?key=…&t=…`
(`v1/browser-reports.schema.json`), the request a page's error is: text/plain, the public key, the token when there is
one, from an origin the project lists. A host that receives its pages' errors itself receives these too and passes
them on, as they came, with the server secret: `POST /v1/relayed/browser-reports`
(`v1/relayed-browser-reports.schema.json`).

- **Numbers, never events.** Nothing here is an event or an issue, and nothing is counted against the month. Kept by
  environment, release and hour for as long as the project keeps events.
- **A post is one page's.** `page` is the document's path - never its origin or its query, an id in it as `*` - and
  each entry of `reports` is one kind of report with how many times since the page's last post. A page sends a post
  once, and the service keeps no id of it; a host that passes posts on may send one again after a failure, so there
  a post's `id` taken before is counted once (a page whose browser makes no ids sends none, and its host gives it
  one).
- **A policy violation** is the directive as the browser names it (`script-src-elem`) and what was blocked, never more
  than its origin: `self`, `https://cdn.example.com`, a scheme alone (`data:`, `chrome-extension:`), or the browser's
  word for what has no address (`inline`, `eval`). `report_only` says the policy only reports.
- **A deprecation or an intervention** is the browser's own id and words; an address in the words is cut to its
  origin, but a page of a browser's or a standard's documentation keeps its path. A deprecation may say when the
  browser expects to remove it (`removal`).
- **`source`** is where the code that did it is, never more than its origin: `self` (the page or its own script),
  another site's origin, a scheme alone, or null when the browser names none. With what was blocked it tells a policy
  that blocks the app's own asset from something a browser extension or other software put into the page. Null too
  when the browser could only name the SDK itself: a call that crosses the SDK's wrapper of `fetch` or
  `XMLHttpRequest` is, to the browser, the wrapper's - so for a connection the policy blocked, and for a deprecation
  or an intervention of those two, the wrapper's file is sent as no source.
- **Never sent**: a query string, a script sample, a referrer, the policy's own text, a line or a column, a user
  agent, anything of the person. The service reads the token for the environment alone.
- **An extension's** - the blocked address or the source is an extension's scheme - is dropped while the project's
  built-in filter "Browser extensions" is on (it is, unless the project switched it off), and counted for the day
  in a number of its own, beside the errors that filter drops.
- A project holds so many kinds of report (`errors.browser_reports.max_keys`, 500), so many pages for each
  (`max_pages`, 200) and so many rows of numbers an hour (`max_rows_per_hour`, 2,000: a kind, a release and a source
  each): one more is not kept, the rest are, and the rows there are go on growing. A passed-on post received more
  than 7 days ago is refused as `too-old`; one ahead of the service's clock is placed at now.
- A page is answered 202 with no body, whatever was kept; a host 202 `{"accepted", "duplicates", "refused": [{"id",
  "reason"}]}`. What does not read as the schema is answered 400, a body over 64 KiB 413, an origin or a key the
  project does not list 403 - and nothing of it is kept. The page's door has a cap of its own, a minute an address
  and a minute a key (429 past it), apart from the one its errors have.

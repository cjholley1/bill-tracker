# 💸 Bill Tracker

Personal household bill tracking and financial health PWA. Successor to the
"Old Stale Bill Tracker" spreadsheet (2018–2025) and the Streamlit
BillTracker-Cloud (2025–2026), keeping what worked and killing what didn't.

**Stack:** React + Vite + Tailwind, Firebase (Firestore + Auth), deployed to
GitHub Pages by GitHub Actions. Installable as a phone app (PWA), works
offline, instant writes — no cold starts, no sheet rewrites.

## Design principles
- **Templates, not rows.** ~50 recurring bills are defined once; each month's
  instances materialize automatically. Zero-maintenance by design.
- **`nextDue` is the source of truth**, frequency only suggests how far to
  advance it. Record a payment and the schedule steps forward on its own — the
  spreadsheet's fill-forward habit, in code.
- **History is sacred.** Template edits propagate only to unpaid current/future
  months. 2018+ history stays exactly as it happened.
- **Legibility over cleverness.** Every figure on screen traces to a formula you
  can read, and every input that drives it is visible in the UI. Where something
  can't be computed the app says so — it never substitutes a zero.

## Views
| Tab | What it does |
|---|---|
| 📋 Month | Landing page. Sequential (with the red TODAY line) or Grouped, balances, alerts |
| 🧮 Plan | Envelope allocation of the after-bills remainder (%, $/mo, $/wk) |
| 🎯 Projections | Savings missions, what you must save each month, and whether they land |
| 📈 Trends | Balances, net cash flow, rental P&L, category averages, year-over-year |
| ⚙️ More | Yearly matrix, bill manager, subscription audit, property KPIs, settings |

Colour language, everywhere: 🔴 overdue · 🟠 due soon · 🔵 autopay debiting ·
🟢 paid/received · ⚪ upcoming.

### Export everything (More)
One file, `bill-tracker-export-<date>.json`, with every template, instance, property and
mission, and the three settings documents the app uses (`plan`, `prefs`, `categories`;
one that does not exist is left out, not invented). Each collection is a list of
`{ id, data }` sorted by id with the keys sorted, the same shape as the importer's
backup copy. The header says what the file is (format and version), when it was taken,
the build, how many documents each collection holds, whether the data matched the server
at the app's last contact with it or is only the phone's own copy (a connection that has
dropped silently since is not noticed at once), and whether any change was still waiting
to reach the server. Values plain JSON cannot hold are saved as something close
and listed in the file.

The export has its own listeners, which run only while More is open and are dropped when
you leave it; nothing else in the app changes. Opening More starts them, and the first tap
waits (up to 15 seconds) until the whole ledger has arrived rather than use part of it.

It is made from what the phone already holds: it reads nothing from the server and
writes nothing, so it works with no signal. With no signal and nothing stored on the
phone it refuses rather than write a file of nothing.

Two taps on every platform. The first (Export everything) makes the file and shows what is
in it and any warnings; nothing has left the app. The second (Save the file) hands the
finished file to the phone from inside the tap, which is the one thing every browser allows:
- **Android and computers:** a download link; the file goes to Downloads. (Chrome's share
  sheet refuses .json files, so there is no share path here.)
- **iPhone, installed app:** the share sheet. A download link is unreliable in an installed
  iPhone app, and the share sheet opens only for a fresh tap, which is why the file is
  built before the second tap.

The screen says what the phone reported and never that a file is saved unless the phone
took it: a download is "asked to download" (the phone does not say when it finishes),
a completed share is "reported as shared", a cancelled or refused one says nothing was saved.

## Setup
See [FIREBASE_SETUP.md](./FIREBASE_SETUP.md). Seed data (personal, gitignored)
goes in `seed/` and is uploaded once, into an empty project, with
`npm run import`. That command is a first-time setup tool: it counts every
collection the app keeps (templates, instances, properties, missions, settings)
and refuses to write anything if any of them has a document, or cannot be read.
`npm run import -- --force` overrides the refusal, but only at a terminal, only
after you type the confirmation phrase it shows (which includes the number of
rows it would overwrite), and it overwrites live rows with the spreadsheet's
version, so paid ticks, notes and typed amounts are lost and deleted rows come
back. Before the first forced write it saves every collection to
`live/backups/<date>-before-import/` (each document as its id and its data) and
writes nothing if that copy cannot be made faithfully: a value plain JSON would
change (a Timestamp, a GeoPoint, a reference, bytes, NaN) stops the import
with a message naming the collection and field (a stored -0 is the one
exception: it is saved as 0, which the app treats as the same figure). If an import stops part-way it
ends by printing how many documents were written to each collection and where
the copy is.

**There is no restore tool.** The copy is a safety net to put things back from
by hand or with help, not an undo button. A full restore means putting back
every saved document (over the live one with the same id) and deleting the
documents the import added that were not in the copy.

Every script that signs in (`import`, `export`, `categories`, `tools/repair_plan.mjs`)
takes only the email from the environment
(`IMPORT_EMAIL=you@example.com npm run export`) and asks for the password at a
hidden prompt. `IMPORT_PASSWORD` is no longer read; if it is set, the script says
so. If a terminal is ever left not showing what you type (the process was
killed while the prompt was open), type `stty sane` and press Enter.

## What is public and what is private
This repo is public and holds code only. Everything about the household lives
in the Firestore database, behind the login and the security rules:

| Private thing | Where it lives |
|---|---|
| Bills, amounts, balances, history | `templates`, `instances` collections |
| Properties (lender, rate, value) | `properties` collection |
| Your own category groups: names, icons, which are rentals | `settings/categories` document |
| Who may sign in | Firestore rules in the Firebase console (`firestore.rules` here is a template) |

The code names only generic categories (Bill, Subscription, Credit Card and so
on). To set your own groups, put them in `private/categories.json` (gitignored):

```json
{ "groups": [ { "name": "Elm Street", "emoji": "🏡", "rental": true },
              { "name": "Home",       "emoji": "🏠", "rental": false } ] }
```

then run `npm run categories` to preview and `npm run categories -- --apply`
to write them. File order is screen order. A property that is not listed still
gets a group, with a default icon and its own "Rental property" toggle.

Each export replaces the snapshot in `live/` but first moves the old one to
`live/previous/<date>/`, so the last good snapshot is never lost; older ones are
not deleted automatically. `live/expectations.json` is never touched. The export never stops because of an odd value: a value plain JSON cannot hold
(a Timestamp, NaN, ...) is saved as the nearest plain value, the snapshot is
still written, and the last thing printed lists each document and field with
what it was saved as; the exit code is then 3 (0 means everything was saved
exactly, 1 means it failed and saved nothing). The snapshot files keep the shape
the tests read, in which a document with its own field called `id` would be
recorded under the wrong id; that is listed in the same warning. (The import
does the opposite on purpose: it will not overwrite anything unless its copy is
exact.) After an exit code of 3 the command runner adds a failure line of its
own below the warning; the snapshot was still saved. The export is a snapshot
for the tests, not a full backup: it holds templates, instances, properties and
the plan and preferences settings, and leaves out missions and any other
settings document.

`seed/`, `live/` and `private/` are gitignored. Never put a real name, address,
employer or amount in a tracked file, a test or a comment.

## Development
```bash
npm install
npm run dev      # local dev server
npm run build    # production build to dist/
npm test         # unit tests (vitest)
IMPORT_EMAIL=you@example.com npm run export   # READ-ONLY snapshot of live Firestore -> live/ (gitignored); asks for the password
```

`src/lib/projections.js` holds all forecasting maths as pure functions — data
in, numbers out, no storage and no side effects — and is covered by
`projections.test.js`. Tests that need real figures read the gitignored `live/`
snapshot, and the figures they expect from `live/expectations.json` beside it;
they skip themselves when either is missing, so no personal amounts enter the
repo. Shape of that file:

```json
{ "burn": { "income": 0, "bills": 0, "balanceStart": 0, "balanceEnd": 0,
            "untracked": 0, "rate18": 0, "rate6": 0, "rate12": 0 },
  "episodicKeyPattern": "key-one|key-two",
  "rentals": { "<group name>": { "rent": 0, "value": 0, "let": 0 } },
  "naiveGapMin": 0 }
```

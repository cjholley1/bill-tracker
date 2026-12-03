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

## Setup
See [FIREBASE_SETUP.md](./FIREBASE_SETUP.md). Seed data (personal, gitignored)
goes in `seed/` and is uploaded with `npm run import`.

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

`seed/`, `live/` and `private/` are gitignored. Never put a real name, address,
employer or amount in a tracked file, a test or a comment.

## Development
```bash
npm install
npm run dev      # local dev server
npm run build    # production build to dist/
npm test         # unit tests (vitest)
npm run export   # READ-ONLY snapshot of live Firestore -> live/ (gitignored)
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

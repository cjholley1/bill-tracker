# Firebase setup (one time, ~5 minutes)

The app needs a free Firebase project for its database and login. Nothing here
requires a credit card — the free "Spark" plan covers this app hundreds of
times over.

## 1. Create the project
1. Go to https://console.firebase.google.com and sign in with your Google account.
2. **Create a project** → name it `bill-tracker` → you can turn OFF Google
   Analytics → Create.

## 2. Turn on email/password login
1. In the left sidebar: **Build → Authentication → Get started**.
2. Choose **Email/Password** → enable the first toggle → Save.
3. Go to the **Users** tab → **Add user** → enter your email + a password.
   Add a second user for anyone else in the household the same way.

## 3. Create the database
1. Sidebar: **Build → Firestore Database → Create database**.
2. Pick the default location (us-central or similar) → **Start in production
   mode** → Create.
3. Open the **Rules** tab, replace everything with the contents of
   [`firestore.rules`](./firestore.rules) from this repo, replace the placeholder with the real sign-in addresses
   (one per line), and **Publish**. The real addresses stay in the console; do
   not commit them. These rules are what keep the data private to
   the two of you.

   The rules also hold the **write pass**: the database takes a save only from
   a copy of the app new enough to send the pass with it, so a phone or
   computer that still holds an old build cannot write from its old offline
   copy (the comment in `firestore.rules` and `src/lib/writePass.js` say how).
   Publish these rules only once the build that sends the pass is live. To
   retire a later build the same way, raise `WRITE_GEN` in the app and the
   floor in the rules together: release the app first, publish the rules
   after. Any tool that writes to the database must send the pass too.

## 4. Get the web app config
1. Click the ⚙️ gear (top left) → **Project settings**.
2. Scroll to **Your apps** → click the `</>` (web) icon → nickname `bill-tracker`
   → Register (skip hosting).
3. Copy the `firebaseConfig = { ... }` values it shows into
   [`src/firebaseConfig.js`](./src/firebaseConfig.js) in this repo.

## 5. Import your data
From the repo folder, with the seed files present in `seed/`:

```bash
IMPORT_EMAIL=you@example.com npm run import
```

It asks for your password at a hidden prompt. It is for a brand-new, empty
project only: if the project already holds data it stops and writes nothing, and
`npm run import -- --force` overrides that only at a terminal after you type a confirmation phrase, overwriting live rows with the spreadsheet's version (a copy is saved to `live/backups/` first, to put things back by hand; there is no restore tool).

## 6. Deploy
Commit and push. GitHub Actions builds and publishes the app to GitHub Pages
automatically. First time only: repo **Settings → Pages → Source → GitHub
Actions**.

## 7. Install on your phone
Open the app URL in Chrome/Safari on your phone → browser menu → **Add to Home
Screen**. It installs like a native app.

# Judgement

The card game **Judgement** in two modes:

- **Play online** (`online.html`): create a room, share the 4-letter code or link, and everyone plays from their own phone. The app deals, enforces follow-suit, works out who wins each hand, and keeps score.
- **Offline scorekeeper** (`score.html`): for a real deck at one table. One phone records calls, hands won and totals, and it works without internet.

You can install either one on a phone as an app (see the last section).

## Rules used
- 52 cards are split evenly and leftovers are set aside. Round 1 deals the most cards possible, then one fewer each round down to 1.
- Trump rotates ♠ Spades → ♥ Hearts → ♦ Diamonds → ♣ Clubs.
- Everyone draws a card and the lowest deals first. Ace is high, and ties redraw. The deal moves clockwise each round.
- Calls go clockwise from the dealer's left. The dealer calls last and can't make the total of all calls equal the cards in hand.
- The player left of the dealer leads the first hand, and whoever wins a hand leads the next. Any card can be led.
- You must follow the led suit if you can. Otherwise you can discard or cut with trump. The highest trump wins; with no trump played, the highest card of the led suit wins.
- Make your call exactly to score 10 + your call. Miss and you score 0.
- If an online player disconnects, the game waits for them. The host can call or play for them (lowest legal card), and they can rejoin with the same link.

## Setting up online mode (one time, about 5 minutes, free)
Online rooms use a free Firebase project (Google).

1. Go to https://console.firebase.google.com and click **Create a project** (name it e.g. `judgement`). You can turn Google Analytics off.
2. **Build → Authentication → Get started → Sign-in method → Anonymous → Enable → Save.** Players don't need accounts; this just gives each phone an ID.
3. **Build → Realtime Database → Create database.** Pick a location near you and choose **Start in locked mode**.
4. In the database's **Rules** tab, replace everything with the contents of [`database.rules.json`](database.rules.json) and click **Publish**.
5. **Project settings (⚙) → General → Your apps → Web (`</>`)**. Register an app called `judgement` (you don't need Hosting). Copy the `firebaseConfig` object it shows.
6. Paste that object into [`js/firebase-config.js`](js/firebase-config.js), replacing `export const firebaseConfig = null;`. Make sure it includes `databaseURL`; if it's missing, copy the URL from the Realtime Database page.
7. **Authentication → Settings → Authorized domains → Add domain:** add `rish-25ag.github.io`.

The config values aren't secret. They only identify the project, and the security rules control access:
- Each player can read only their own cards.
- The host can see a player's cards only while that player is offline, so the host can play for them.

Rooms expire after 24 hours and are cleaned up automatically the next time someone creates a room.

> Fair-play note: there is no game server, so the phones apply the moves themselves. The rules stop players from seeing each other's cards, but someone who edits the code could still cheat. That's fine for friends, but this isn't meant for games played for money.

## Publishing the website (GitHub Pages)
1. **Settings → General → Danger Zone → Change visibility → Public** (Pages on a private repo needs a paid plan).
2. **Settings → Pages → Deploy from a branch → `main` / `(root)` → Save.**
3. After a minute or two the site is live at `https://rish-25ag.github.io/judgement/`.

## Install on a phone
- **Android (Chrome):** open the site, then tap ⋮ → *Install app* (or *Add to Home screen*).
- **iPhone (Safari):** open the site, then tap Share → *Add to Home Screen*.

## Files
| File | What it is |
|---|---|
| `index.html` | Home page: choose online or offline |
| `online.html`, `js/online.js` | Online game: rooms, lobby, table, cards, sync |
| `js/game.js` | Game rules: deck, dealing, follow-suit, who wins each hand, scoring |
| `js/firebase-config.js` | Your Firebase config goes here |
| `database.rules.json` | Security rules to paste into Firebase |
| `score.html` | Offline scorekeeper |
| `manifest.webmanifest`, `sw.js`, `icons/` | Lets phones install it as an app and use it offline |
| `firebase.json` | Only for local testing with the Firebase emulator |

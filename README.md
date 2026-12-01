# Judgement Scorekeeper

A scorekeeper for the card game **Judgement**, for when you play with a real deck. It works as a website, and you can also install it on a phone as an app that works offline.

## Features
- Players sit around a card table on screen, with the dealer chip and that round's trump card.
- Calls are entered on a number pad. The dealer can't make the total equal the cards in hand.
- Tap a player's tile to give them each hand. Each tile shows whether the player has made their call.
- After every round you get a results screen, live standings and a score pad.
- At the end, a winner podium.
- Your game is saved in the browser, so a refresh won't lose it.

## Rules used
- 52 cards are split evenly and leftovers sit out. Round 1 deals the most cards possible, then one fewer each round down to 1.
- Trump rotates Spades, Hearts, Diamonds, Clubs.
- The deal moves one seat clockwise each round.
- Make your call exactly to score 10 + your call. Miss and you score 0.

## Install on a phone
- **Android (Chrome):** open the site, then tap ⋮ → *Install app* (or *Add to Home screen*).
- **iPhone (Safari):** open the site, then tap Share → *Add to Home Screen*.

## Files
- `index.html`: the whole app
- `manifest.webmanifest` and `icons/`: what the phone needs to install it as an app
- `sw.js`: service worker that lets it work offline

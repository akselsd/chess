# Opening Trainer

A mobile-friendly, static web app for drilling chess openings with spaced repetition.
Currently covers the **Caro-Kann** (as Black) and the **Vienna Game** (as White).

- **Flash-card training** – every position where you have a repertoire move is a card. Learn a line move by move, then cards come back on an SM-2 style schedule.
- **Explanations, not just moves** – each move has a "why", a hint that doesn't give the move away, and a "what now?" plan at the end of each line.
- **Useful feedback on wrong moves** – common mistakes have hand-written explanations; every other legal move has a pre-computed Stockfish verdict and the engine's reply, shown as an arrow.
- **My games** – enter a Lichess username and the app compares your recent games with the repertoire, in the browser: where *you* leave book (drillable), and which opponent moves the repertoire doesn't cover yet.

No backend and no accounts. Progress, the username you type and the game summary are kept in `localStorage` on your device only.

## Hosting on GitHub Pages

There is no build step for the site itself. In the repository settings choose
**Pages → Build and deployment → Deploy from a branch**, pick the branch and `/ (root)`.

## Run locally

```sh
python3 -m http.server 8000   # then open http://localhost:8000
```

## Editing the repertoire

The content lives in `repertoire/*.mjs` (format documented at the top of `caro-kann.mjs`).
After editing, regenerate `data/repertoire.json`:

```sh
npm install
npm run build          # validates every move and scores all alternatives with Stockfish (slow the first time; results are cached)
npm run build:quick    # validation only, keeps existing engine data
npm run explore -- "e4 c6 d4 d5 e5 Bf5" 20 5   # engine's top moves after a sequence
```

The build fails on illegal moves or on two different answers for the same position, and
warns when a repertoire move is more than 0.4 pawns worse than the engine's first choice.

## About the content

The commentary was written for this project and checked against Stockfish; it is not taken
from a book or course. Treat it as a club-level guide to the ideas.

## Licences

The board is [chessground](https://github.com/lichess-org/chessground) (GPL-3.0-or-later), which makes the app as a whole GPL-3.0.
Move generation is [chess.js](https://github.com/jhlywa/chess.js) (BSD-2-Clause). Both are vendored in `vendor/`.

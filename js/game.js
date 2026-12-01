// Pure Judgement rules: no DOM, no Firebase. Cards are strings like "AS" (ace of spades), "TD" (ten of diamonds).
export const SUITS = {
  S: { s: '♠', n: 'Spades', r: 0 },
  H: { s: '♥', n: 'Hearts', r: 1 },
  D: { s: '♦', n: 'Diamonds', r: 1 },
  C: { s: '♣', n: 'Clubs', r: 0 },
};
export const TRUMPS = ['S', 'H', 'D', 'C']; // trump order, repeats every 4 rounds
const RANKS = '23456789TJQKA'; // ace high everywhere

export const suitOf = c => c[1];
export const rankOf = c => RANKS.indexOf(c[0]) + 2;
export const face = c => (c[0] === 'T' ? '10' : c[0]);
export const cardName = c => face(c) + SUITS[suitOf(c)].s;

export const newDeck = () => TRUMPS.flatMap(s => [...RANKS].map(r => r + s));

export function shuffle(a) {
  const out = a.slice();
  const rnd = new Uint32Array(out.length);
  crypto.getRandomValues(rnd);
  for (let i = out.length - 1; i > 0; i--) {
    const j = rnd[i] % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export const maxCards = n => Math.floor(52 / n);
export const roundInfo = (i, n, dealer0) => ({
  cards: maxCards(n) - i,
  trump: TRUMPS[i % 4],
  dealer: (dealer0 + i) % n,
});
export const score = (bid, won) => (bid === won ? 10 + bid : 0);

// The dealer calls last and may not make the calls add up to the cards in hand.
export function forbiddenCall(seat, bids, cards, dealer) {
  if (seat !== dealer) return -1;
  if (bids.some((b, i) => i !== seat && b < 0)) return -1;
  const f = cards - bids.reduce((a, b, i) => (i === seat ? a : a + b), 0);
  return f >= 0 && f <= cards ? f : -1;
}

// Must follow the led suit if possible; otherwise anything (discard or cut with trump).
export function legalCards(hand, trick) {
  if (!trick.length) return hand.slice();
  const led = suitOf(trick[0].c);
  const follow = hand.filter(c => suitOf(c) === led);
  return follow.length ? follow : hand.slice();
}

// Highest trump wins; if no trump, highest card of the led suit. Returns index into plays.
export function trickWinner(plays, trump) {
  const led = suitOf(plays[0].c);
  let best = 0;
  for (let i = 1; i < plays.length; i++) {
    const a = plays[best].c, b = plays[i].c;
    const aT = suitOf(a) === trump, bT = suitOf(b) === trump;
    if (bT && !aT) best = i;
    else if (bT === aT && suitOf(b) === suitOf(a) && rankOf(b) > rankOf(a)) best = i;
    else if (!aT && !bT && suitOf(a) !== led && suitOf(b) === led) best = i;
  }
  return best;
}

// Sort a hand: trump first, then alternate colours, high to low.
export function sortHand(hand, trump) {
  const rest = TRUMPS.filter(s => s !== trump);
  const red = s => SUITS[s].r;
  // pick an order of the other three suits that alternates colour where possible
  rest.sort((a, b) => (red(a) === red(trump)) - (red(b) === red(trump)));
  const order = [trump, ...rest];
  if (order.length === 4 && red(order[1]) === red(order[2])) [order[2], order[3]] = [order[3], order[2]];
  return hand.slice().sort((a, b) => order.indexOf(suitOf(a)) - order.indexOf(suitOf(b)) || rankOf(b) - rankOf(a));
}

// Each seat draws a card; lowest rank deals. Players tied for lowest redraw (shown separately) until one is lowest.
export function drawForDealer(n) {
  const deck = shuffle(newDeck());
  const cards = deck.splice(0, n);
  const low0 = Math.min(...cards.map(rankOf));
  let tied = cards.map((c, i) => i).filter(i => rankOf(cards[i]) === low0);
  const redraw = {};
  while (tied.length > 1 && deck.length >= tied.length) {
    tied.forEach(i => { redraw[i] = deck.shift(); });
    const low = Math.min(...tied.map(i => rankOf(redraw[i])));
    tied = tied.filter(i => rankOf(redraw[i]) === low);
  }
  return { cards, dealer: tied[0], redraw };
}

// Deal `cards` cards to each of n seats; leftovers are set aside.
export function deal(n, cards) {
  const deck = shuffle(newDeck());
  return Array.from({ length: n }, (_, s) => deck.slice(s * cards, s * cards + cards));
}

// Used when the host plays for a disconnected player.
export function autoCall(hand, trump, forbidden, cards) {
  let est = hand.filter(c => rankOf(c) === 14 || (suitOf(c) === trump && rankOf(c) >= 11)).length;
  est = Math.min(est, cards);
  if (est === forbidden) est = est > 0 ? est - 1 : est + 1;
  return est;
}
export function autoPlay(hand, trick, trump) {
  const legal = legalCards(hand, trick);
  const plain = legal.filter(c => suitOf(c) !== trump);
  const pool = plain.length ? plain : legal;
  return pool.reduce((a, b) => (rankOf(b) < rankOf(a) ? b : a));
}

// ---- state transitions on the shared game object (run inside a database transaction) ----
const arr = x => (Array.isArray(x) ? x : x ? Object.values(x) : []);
export function normalize(g) {
  if (!g) return g;
  g.trick = arr(g.trick);
  g.played = arr(g.played);
  g.history = arr(g.history).map(h => ({ b: arr(h.b), w: arr(h.w) }));
  for (const k of ['seats', 'names', 'bids', 'won', 'draw']) if (g[k]) g[k] = arr(g[k]);
  return g;
}

export function startRound(g, round) {
  const inf = roundInfo(round, g.n, g.dealer0);
  Object.assign(g, {
    round, cards: inf.cards, trump: inf.trump, dealer: inf.dealer, phase: 'bid',
    turn: (inf.dealer + 1) % g.n, bids: Array(g.n).fill(-1), won: Array(g.n).fill(0),
    trick: [], played: [], trickNo: 0, last: null,
  });
  return g;
}

export function applyCall(g, seat, v) {
  if (g.phase !== 'bid' || g.turn !== seat) return null;
  if (!(v >= 0 && v <= g.cards) || v === forbiddenCall(seat, g.bids, g.cards, g.dealer)) return null;
  g.bids[seat] = v;
  if (seat === g.dealer) { g.phase = 'play'; g.turn = (g.dealer + 1) % g.n; }
  else g.turn = (seat + 1) % g.n;
  return g;
}

export function applyPlay(g, seat, card) {
  if (g.phase !== 'play' || g.turn !== seat || g.played.includes(card)) return null;
  g.trick.push({ s: seat, c: card });
  g.played.push(card);
  if (g.trick.length < g.n) { g.turn = (seat + 1) % g.n; return g; }
  const w = g.trick[trickWinner(g.trick, g.trump)].s;
  g.won[w]++;
  g.last = { p: g.trick, w, k: g.trickNo };
  g.trick = [];
  g.trickNo++;
  g.turn = w; // winner leads the next hand
  if (g.trickNo === g.cards) {
    g.history.push({ b: g.bids.slice(), w: g.won.slice() });
    g.phase = g.history.length >= maxCards(g.n) ? 'over' : 'roundEnd';
  }
  return g;
}

export const totals = g => g.seats.map((_, p) => g.history.reduce((a, r) => a + score(r.b[p], r.w[p]), 0));

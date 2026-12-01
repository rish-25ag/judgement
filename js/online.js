import { firebaseConfig } from './firebase-config.js';
import * as G from './game.js';

const FB = 'https://www.gstatic.com/firebasejs/10.12.2/';
const EMU = new URLSearchParams(location.search).has('emu');
const COLORS = ['#d9534f', '#3b82c4', '#d9921c', '#8a62cf', '#23966b', '#cf5b93', '#2aa3b3', '#9a6b3e', '#6c8a26', '#c4502f', '#4f63c4', '#a8448f'];
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const DAY = 864e5;

const $ = id => document.getElementById(id);
const app = $('app'), pillEl = $('pill'), menuEl = $('menu'), tabsEl = $('tabs');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = { get: k => { try { return localStorage.getItem(k) } catch (e) { return null } }, set: (k, v) => { try { localStorage.setItem(k, v) } catch (e) { } } };
const pl = (k, w) => k + ' ' + w + (k === 1 ? '' : 's');
const ini = s => { const w = String(s || '?').trim().split(/\s+/).filter(Boolean); return (w.length > 1 ? w[0][0] + w[1][0] : (w[0] || '?').slice(0, 2)).toUpperCase() };

let F = null;            // firebase functions + db handles
let uid = null;
let unsub = [];          // active listeners
const S = { view: 'boot', code: null, meta: null, players: {}, game: null, hand: null, tab: 'table', menu: false, rules: false, sel: null, err: '', busy: false, copied: false, lastK: null, lastUntil: 0, connected: true, armed: null };

/* ---------------- firebase ---------------- */
async function boot() {
  if (!firebaseConfig && !EMU) { S.view = 'setup'; return render() }
  try {
    const [A, Au, D] = await Promise.all([import(FB + 'firebase-app.js'), import(FB + 'firebase-auth.js'), import(FB + 'firebase-database.js')]);
    const cfg = EMU ? { apiKey: 'demo-key', projectId: 'demo-judgement', authDomain: 'demo-judgement.firebaseapp.com', databaseURL: 'https://demo-judgement-default-rtdb.firebaseio.com' } : firebaseConfig;
    const fapp = A.initializeApp(cfg);
    const auth = Au.getAuth(fapp), db = D.getDatabase(fapp);
    if (EMU) { Au.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true }); D.connectDatabaseEmulator(db, '127.0.0.1', 9000) }
    F = { ...D, db, r: p => D.ref(db, p) };
    const cred = auth.currentUser || (await new Promise(res => { const off = Au.onAuthStateChanged(auth, u => { off(); res(u) }) })) || (await Au.signInAnonymously(auth)).user;
    uid = cred.uid;
  } catch (e) {
    S.view = 'error'; S.err = 'Could not connect to the game server. Check your internet connection and reload.'; console.error(e); return render();
  }
  F.onValue(F.r('.info/connected'), s => { S.connected = !!s.val(); if (S.code && S.connected) markOnline(); if (S.view === 'room') render() });
  route();
}
const roomPath = (p = '') => `rooms/${S.code}${p ? '/' + p : ''}`;
function hashCode() { const m = location.hash.match(/room=([A-Za-z0-9]{4})/); return m ? m[1].toUpperCase() : null }
function route() {
  const code = hashCode();
  const name = store.get('jdg-name');
  if (code && name && code !== S.code) return joinRoom(code, name);
  if (!code && S.code) leaveListeners();
  S.view = 'home'; render();
}
addEventListener('hashchange', () => { if (F) route() });

async function cleanupExpired() {
  try {
    const idx = (await F.get(F.r('roomIndex'))).val() || {};
    const now = Date.now();
    for (const [c, exp] of Object.entries(idx)) if (exp < now - 6e4) {
      await F.remove(F.r('rooms/' + c)).catch(() => { });
      await F.remove(F.r('roomIndex/' + c)).catch(() => { });
    }
  } catch (e) { }
}

async function createRoom(name) {
  S.busy = true; S.err = ''; render();
  await cleanupExpired();
  for (let t = 0; t < 8; t++) {
    const rnd = new Uint32Array(4); crypto.getRandomValues(rnd);
    const code = [...rnd].map(x => CODE_CHARS[x % CODE_CHARS.length]).join('');
    const exp = Date.now() + DAY;
    const res = await F.runTransaction(F.r('roomIndex/' + code), cur => (cur === null ? exp : undefined)).catch(() => null);
    if (!res || !res.committed) continue;
    await F.set(F.r(`rooms/${code}/meta`), { host: uid, created: F.serverTimestamp(), expires: exp });
    await F.set(F.r(`rooms/${code}/players/${uid}`), { name, joined: F.serverTimestamp(), online: true });
    S.busy = false;
    location.hash = 'room=' + code; // route() joins
    return;
  }
  S.busy = false; S.err = 'Could not create a room. Try again.'; render();
}

async function joinRoom(code, name) {
  S.busy = true; S.err = ''; S.view = 'home'; render();
  leaveListeners();
  try {
    const meta = (await F.get(F.r(`rooms/${code}/meta`))).val();
    if (!meta || meta.expires < Date.now()) throw new Error('nf');
    const me = (await F.get(F.r(`rooms/${code}/players/${uid}`))).val();
    if (me) await F.update(F.r(`rooms/${code}/players/${uid}`), { name, online: true });
    else await F.set(F.r(`rooms/${code}/players/${uid}`), { name, joined: F.serverTimestamp(), online: true });
  } catch (e) {
    S.busy = false; S.err = e.message === 'nf' ? `Room ${code} doesn't exist or has expired.` : 'Could not join that room.';
    history.replaceState(null, '', location.pathname + location.search); S.view = 'home'; return render();
  }
  S.code = code; S.busy = false; S.view = 'room'; S.tab = 'table';
  store.set('jdg-last-room', code);
  markOnline();
  const on = (p, fn) => unsub.push(F.onValue(F.r(roomPath(p)), s => { fn(s.val()); render() }, () => { }));
  on('meta', v => { S.meta = v; if (!v) { S.err = 'This room was closed.'; leaveListeners(); history.replaceState(null, '', location.pathname + location.search); S.view = 'home' } });
  on('players', v => { S.players = v || {}; if (S.code && S.meta && !S.players[uid]) { S.err = 'You were removed from the room.'; leaveListeners(); history.replaceState(null, '', location.pathname + location.search); S.view = 'home' } });
  on('game', v => onGame(v));
  on('hands/' + uid, v => { S.hand = v });
}
function markOnline() {
  if (!S.code) return;
  const r = F.r(roomPath('players/' + uid + '/online'));
  F.onDisconnect(r).set(false).catch(() => { });
  F.get(F.r(roomPath('players/' + uid))).then(s => { if (s.exists()) F.set(r, true).catch(() => { }) }).catch(() => { });
}
function leaveListeners() { unsub.forEach(f => f()); unsub = []; S.code = null; S.meta = null; S.players = {}; S.game = null; S.hand = null; S.sel = null }

let prevTurnMine = false;
function onGame(v) {
  const g = G.normalize(v);
  if (!g || !g.last) S.lastK = null;
  else if (g.last.k !== S.lastK) {
    if (S.game) { S.lastUntil = Date.now() + 2200; setTimeout(render, 2300) } // show the finished hand briefly
    S.lastK = g.last.k;
  }
  S.game = g;
  const mine = !!g && mySeat() === g.turn && (g.phase === 'bid' || g.phase === 'play');
  if (mine && !prevTurnMine) { try { navigator.vibrate && navigator.vibrate(60) } catch (e) { } }
  prevTurnMine = mine;
  document.title = mine ? '● Your turn · Judgement' : 'Judgement Online';
  if (!g || g.phase !== 'play') S.sel = null;
}

/* ---------------- derived ---------------- */
const isHost = () => S.meta && S.meta.host === uid;
const mySeat = () => (S.game ? S.game.seats.indexOf(uid) : -1);
const online = u => !!(S.players[u] && S.players[u].online);
const myHand = () => {
  const g = S.game;
  if (!g || !S.hand || S.hand.r !== g.round || mySeat() < 0) return null;
  const cards = Array.isArray(S.hand.c) ? S.hand.c : Object.values(S.hand.c || {});
  return G.sortHand(cards.filter(c => !g.played.includes(c)), g.trump);
};
function agent() { // who deals: the host if connected, otherwise the first connected seated player
  if (S.meta && online(S.meta.host)) return S.meta.host;
  return S.game ? S.game.seats.find(online) : null;
}
const seatName = s => S.game.names[s];
const playersSorted = () => Object.entries(S.players).sort((a, b) => (a[1].joined || 0) - (b[1].joined || 0));

/* ---------------- actions ---------------- */
async function tx(fn) {
  S.busy = true;
  try {
    const res = await F.runTransaction(F.r(roomPath('game')), cur => { if (!cur) return cur; const g = G.normalize(cur); return fn(g) || undefined });
    if (!res.committed) S.err = 'That move was no longer valid.';
    return res.committed;
  } catch (e) { S.err = 'Connection problem: move not sent.'; return false }
  finally { S.busy = false; render() }
}
async function startGame() {
  const list = playersSorted().filter(([u, p]) => p.online).slice(0, 12);
  if (list.length < 2) return;
  const d = G.drawForDealer(list.length);
  const g = { n: list.length, seats: list.map(x => x[0]), names: list.map(x => x[1].name), dealer0: d.dealer, draw: d.cards, redraw: Object.entries(d.redraw).map(([s, c]) => ({ s: +s, c })), phase: 'draw', round: -1, history: [], started: Date.now() };
  await F.set(F.r(roomPath('game')), g);
}
async function dealNext() {
  const g = S.game; if (!g || !(g.phase === 'draw' || g.phase === 'roundEnd')) return;
  const round = g.phase === 'draw' ? 0 : g.round + 1;
  const inf = G.roundInfo(round, g.n, g.dealer0);
  const hands = G.deal(g.n, inf.cards);
  S.busy = true; render();
  const upd = {}; g.seats.forEach((u, s) => { upd[`hands/${u}`] = { r: round, c: hands[s] } });
  try { await F.update(F.r(roomPath()), upd) } catch (e) { S.busy = false; S.err = 'Could not deal. Try again.'; return render() }
  await tx(x => (x.phase === 'draw' || x.phase === 'roundEnd') && (x.round ?? -1) === round - 1 ? G.startRound(x, round) : null);
}
const callBid = v => tx(g => G.applyCall(g, mySeat(), v));
async function playCard(c) {
  const h = myHand(), g = S.game;
  if (!h || !G.legalCards(h, g.trick).includes(c)) return;
  S.sel = null;
  await tx(x => G.applyPlay(x, mySeat(), c));
}
async function actFor(seat) { // host plays for an offline player
  const g = S.game, u = g.seats[seat];
  let hand;
  try { const v = (await F.get(F.r(roomPath('hands/' + u)))).val(); hand = (Array.isArray(v.c) ? v.c : Object.values(v.c)).filter(c => !g.played.includes(c)) }
  catch (e) { S.err = `Can't see ${seatName(seat)}'s cards while they're connected.`; return render() }
  if (g.phase === 'bid') { const f = G.forbiddenCall(seat, g.bids, g.cards, g.dealer); const v = G.autoCall(hand, g.trump, f, g.cards); await tx(x => G.applyCall(x, seat, v)) }
  else { const c = G.autoPlay(hand, g.trick, g.trump); await tx(x => G.applyPlay(x, seat, c)) }
}
async function toLobby() { await F.remove(F.r(roomPath('game'))); await F.remove(F.r(roomPath('hands'))).catch(() => { }) }
async function leaveRoom() {
  const g = S.game, code = S.code;
  if (!g || mySeat() < 0) await F.remove(F.r(`rooms/${code}/players/${uid}`)).catch(() => { });
  else await F.set(F.r(`rooms/${code}/players/${uid}/online`), false).catch(() => { });
  leaveListeners(); history.replaceState(null, '', location.pathname + location.search); S.view = 'home'; render();
}
function inviteLink() { return location.origin + location.pathname + '#room=' + S.code }
async function share() {
  const url = inviteLink();
  try { if (navigator.share) { await navigator.share({ title: 'Judgement', text: `Join my Judgement game: room ${S.code}`, url }); return } } catch (e) { if (e.name === 'AbortError') return }
  try { await navigator.clipboard.writeText(url); S.copied = true; render(); setTimeout(() => { S.copied = false; render() }, 2000) } catch (e) { S.err = 'Copy the link shown below.'; render() }
}
function arm(id, fn) { if (S.armed === id) { S.armed = null; fn(); return } S.armed = id; render(); setTimeout(() => { if (S.armed === id) { S.armed = null; render() } }, 3500) }

/* ---------------- views ---------------- */
const sym = t => `<span class="${G.SUITS[t].r ? 'red' : ''}">${G.SUITS[t].s}</span>`;
const avatar = (i, name, extra = '', chip = false, off = false) => `<span class="av ${extra} ${off ? 'off' : ''}" style="--c:${COLORS[i % COLORS.length]}">${esc(ini(name))}${chip ? '<i class="dchip">D</i>' : ''}</span>`;
const cardFace = (c, cls = '', attrs = '') => { const s = G.SUITS[G.suitOf(c)]; return `<span class="cd ${s.r ? 'red' : ''} ${cls}" ${attrs}><b>${G.face(c)}<br>${s.s}</b><i>${s.s}</i></span>` };

function vSetup() {
  return `<div class="paper narrow"><h2 class="big-t">Online mode needs setting up</h2>
  <p>To play online, this site needs a free Firebase project for its rooms. The repo's README has the 5-minute steps: create the project, turn on Anonymous sign-in and the Realtime Database, paste the rules, then paste your config into <code>js/firebase-config.js</code>.</p>
  <div class="act"><a class="btn primary" href="score.html">Use the offline scorekeeper</a><a class="btn sec" href="./">Home</a></div></div>`;
}
function vHome() {
  const code = hashCode() || '';
  const name = store.get('jdg-name') || '';
  return `<div class="home"><div class="hero"><div class="fan" aria-hidden="true">${['AS', 'KH', 'QC', 'JD'].map((c, i) => cardFace(c, '', `style="--r:${(i - 1.5) * 12}deg"`)).join('')}</div>
  <h2 class="big-t">Play Judgement online</h2><p class="lede">Make a room, share the code, and everyone plays from their own phone. The app deals, checks follow-suit and keeps score.</p></div>
  <div class="paper narrow"><form id="homeForm" autocomplete="off">
  <label class="fl" for="nm">Your name</label><input id="nm" class="inp" maxlength="16" required value="${esc(name)}" placeholder="e.g. Asha">
  ${code ? `<p class="note">Joining room <b>${esc(code)}</b></p><div class="act"><button class="primary" data-a="join" ${S.busy ? 'disabled' : ''}>Join room ${esc(code)}</button></div>` : `
  <div class="act"><button class="primary" data-a="create" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Working…' : 'Create a room'}</button></div>
  <div class="or"><span>or join a friend's room</span></div>
  <div class="joinrow"><input id="code" class="inp code" maxlength="4" placeholder="CODE" aria-label="Room code" autocapitalize="characters"><button class="sec" data-a="join" ${S.busy ? 'disabled' : ''}>Join</button></div>`}
  ${S.err ? `<p class="note warn">${esc(S.err)}</p>` : ''}</form></div>
  <p class="foot"><a href="score.html">Playing with a real deck at one table? Use the offline scorekeeper.</a></p></div>`;
}

function tableHTML() {
  const g = S.game;
  const seats = g ? g.seats.map((u, s) => ({ u, s, name: g.names[s] })) : playersSorted().map(([u, p], s) => ({ u, s, name: p.name }));
  const N = seats.length || 1;
  const pos = (s, rx, ry) => { const me = g ? Math.max(0, mySeat()) : 0; const a = Math.PI / 2 + ((s - me + N) % N) * 2 * Math.PI / N; return [50 + rx * Math.cos(a), 50 + ry * Math.sin(a)] };
  const showLast = g && g.phase !== 'bid' && !g.trick.length && g.last && Date.now() < S.lastUntil;
  const tot = g ? G.totals(g) : [];
  const st = seats.map(({ u, s, name }) => {
    const [x, y] = pos(s, 44, 42);
    let badge = '', cls = '';
    if (!g) badge = u === (S.meta && S.meta.host) ? '<span class="sb">Host</span>' : '';
    else if (g.phase === 'draw') { const rd = (g.redraw || []).find(r => r.s === s); badge = `<span class="sb">${G.cardName(g.draw[s])}${rd ? ' → ' + G.cardName(rd.c) : ''}</span>`; if (s === g.dealer0) cls = 'ok' }
    else if (g.phase === 'bid') badge = `<span class="sb ${g.bids[s] < 0 ? 'e' : ''}">${g.bids[s] < 0 ? '–' : 'Call ' + g.bids[s]}</span>`;
    else if (g.phase === 'play') { const left = g.cards - g.trickNo, b = g.bids[s], w = g.won[s]; badge = `<span class="sb">${w} / ${b}</span>`; cls = w > b || b - w > left ? 'bad' : w === b && !left ? 'ok' : '' }
    else if (g.phase === 'roundEnd') { const h = g.history[g.history.length - 1], sc = G.score(h.b[s], h.w[s]); badge = `<span class="sb">${sc ? '+' + sc : '0'}</span>`; cls = sc ? 'ok' : 'bad' }
    else if (g.phase === 'over') badge = `<span class="sb">${tot[s]}</span>`;
    if (g && (g.phase === 'bid' || g.phase === 'play') && g.turn === s && !showLast) cls += ' on';
    if (showLast && g.last.w === s) cls += ' took';
    const off = !online(u);
    return `<div class="seat ${cls}" style="left:${x.toFixed(2)}%;top:${y.toFixed(2)}%">${avatar(s, name, '', g && g.phase !== 'draw' && g.dealer === s && g.phase !== 'over', off)}<span class="sn">${u === uid ? 'You' : esc(name)}</span>${badge}${off ? '<span class="offl">offline</span>' : ''}</div>`;
  }).join('');
  let mid = '', trick = '';
  if (!g) mid = `<div class="ctxt"><div class="t1">${pl(seats.length, 'player')}</div><div class="t2">Seated in joining order</div></div>`;
  else if (g.phase === 'draw') mid = `<div class="ctxt"><div class="t1">Lowest card deals</div><div class="t2">${esc(seatName(g.dealer0))} drew lowest</div></div>`;
  else if (g.phase === 'over') mid = `<div class="ctxt"><div class="t1">Final scores</div></div>`;
  else {
    const t = G.SUITS[g.trump];
    mid = `<div class="trumpc ${t.r ? 'red' : ''}" title="${t.n} are trump"><b>${t.s}</b><small>trump</small></div>`;
    const plays = showLast ? g.last.p : g.trick;
    trick = plays.map((p, k) => { const [x, y] = pos(p.s, 24, 21); return cardFace(p.c, `tc ${showLast && p.s === g.last.w ? 'win' : ''} ${!showLast && k === plays.length - 1 ? 'new' : ''}`, `style="left:${x.toFixed(2)}%;top:${y.toFixed(2)}%;z-index:${3 + k}"`) }).join('');
  }
  if (showLast) mid = `<div class="cap">${esc(seatName(g.last.w))}<br>takes it</div>`;
  return `<div class="tbl ${N > 8 ? 'many' : ''}"><div class="felt"></div><div class="ctr">${mid}</div>${trick}${st}</div>`;
}

function handHTML(active) {
  const h = myHand(), g = S.game;
  if (mySeat() < 0) return `<p class="note">You're watching this game.</p>`;
  if (!h) return `<p class="note">Dealing your cards…</p>`;
  if (!h.length) return '';
  const legal = active ? new Set(G.legalCards(h, g.trick)) : null;
  return `<div class="hand" id="hand" data-n="${h.length}">${h.map(c => {
    const ok = !legal || legal.has(c);
    return `<button class="cdb ${S.sel === c ? 'sel' : ''} ${legal && !ok ? 'dim' : ''}" data-a="card" data-c="${c}" ${!active || !ok ? 'disabled' : ''} aria-label="${G.cardName(c)}">${cardFace(c)}</button>`;
  }).join('')}</div>`;
}

function panel() {
  const g = S.game, me = mySeat(), busy = S.busy ? 'disabled' : '';
  const ag = agent(), agName = ag ? (S.players[ag] || {}).name : 'someone';
  const dealBtn = label => ag === uid ? `<div class="act"><button class="primary" data-a="deal" ${busy}>${label}</button></div>` : `<p class="note">Waiting for ${esc(agName)} to deal.</p>`;
  if (g.phase === 'draw') {
    const red = (g.redraw || []).length ? ' after a tie-break redraw' : '';
    return `<div class="paper"><h2>${esc(seatName(g.dealer0))} deals first</h2><p class="note">Everyone drew a card; ${esc(seatName(g.dealer0))} had the lowest${red}. ${G.maxCards(g.n)} rounds, ${G.maxCards(g.n)} cards down to 1.</p>${dealBtn('Deal round 1')}</div>`;
  }
  if (g.phase === 'roundEnd' || g.phase === 'over') return g.phase === 'over' ? vOver() : vSummary(dealBtn);
  const t = g.turn, mine = t === me, who = esc(seatName(t)), off = !online(g.seats[t]);
  const hostFix = isHost() && off && !mine ? `<button class="sec" data-a="actFor" data-s="${t}" ${busy}>${g.phase === 'bid' ? 'Call' : 'Play'} for ${who}</button>` : '';
  let head, body = '';
  if (g.phase === 'bid') {
    const tot = g.bids.reduce((a, b) => a + (b > 0 ? b : 0), 0);
    if (mine) {
      const f = G.forbiddenCall(me, g.bids, g.cards, g.dealer);
      head = `<div class="ph"><h2>Your call</h2><span class="tally">called so far <b>${tot}</b> of ${g.cards}${f >= 0 ? ` · <span class="red">you can't call ${f}</span>` : ''}</span></div>`;
      body = `<div class="pad">${Array.from({ length: g.cards + 1 }, (_, v) => `<button data-a="bid" data-v="${v}" class="${v === f ? 'no' : ''}" ${v === f || S.busy ? 'disabled' : ''}>${v}</button>`).join('')}</div>`;
    } else head = `<div class="ph"><h2>${off ? `${who} is offline` : `${who} is calling…`}</h2><span class="tally">called so far <b>${tot}</b> of ${g.cards}</span></div>${hostFix ? `<div class="act">${hostFix}</div>` : ''}`;
    return `<div class="paper">${head}${body}<div class="handwrap"><div class="hl">Your cards</div>${handHTML(false)}</div></div>`;
  }
  // play
  const led = g.trick.length ? G.suitOf(g.trick[0].c) : null;
  if (mine) head = `<div class="ph"><h2>Your turn</h2><span class="tally">hand ${g.trickNo + 1} of ${g.cards}${led ? ` · ${G.SUITS[led].n} led ${sym(led)}` : ' · you lead'}</span></div>`;
  else head = `<div class="ph"><h2>${off ? `${who} is offline` : `${who} is playing…`}</h2><span class="tally">hand ${g.trickNo + 1} of ${g.cards}</span></div>${hostFix ? `<div class="act" style="margin:0 0 10px">${hostFix}</div>` : ''}`;
  const playBtn = mine ? `<div class="act"><button class="primary" data-a="playSel" ${S.sel && !S.busy ? '' : 'disabled'}>${S.sel ? 'Play ' + G.cardName(S.sel) : 'Tap a card, then tap again to play'}</button></div>` : '';
  return `<div class="paper">${head}<div class="handwrap">${handHTML(mine)}</div>${playBtn}</div>`;
}

function vSummary(dealBtn) {
  const g = S.game, h = g.history[g.history.length - 1], t = G.totals(g), o = Array.from({ length: g.n }, (_, k) => (g.dealer + 1 + k) % g.n);
  const ix = [...g.seats.keys()].sort((a, b) => t[b] - t[a]), gap = t[ix[0]] - t[ix[1]];
  const nx = G.roundInfo(g.round + 1, g.n, g.dealer0);
  return `<div class="paper"><div class="ph"><h2>Round ${g.round + 1} results</h2><span class="tally">${h.b.filter((b, p) => b === h.w[p]).length} of ${g.n} made their call</span></div>
  <div class="res">${o.map(p => { const s = G.score(h.b[p], h.w[p]); return `<div class="rr ${s ? 'ok' : 'bad'}">${avatar(p, seatName(p), 'sm')}<div><b>${esc(seatName(p))}</b><div class="x">Called ${h.b[p]}, won ${h.w[p]}</div></div><span class="d">${s ? '+' + s : '0'}</span></div>` }).join('')}</div>
  <p class="headline">${gap === 0 ? `${esc(seatName(ix[0]))} and ${esc(seatName(ix[1]))} are tied on ${t[ix[0]]}.` : `${esc(seatName(ix[0]))} leads with ${t[ix[0]]}, ${gap} ahead of ${esc(seatName(ix[1]))}.`}</p>
  ${dealBtn(`Deal round ${g.round + 2}: ${pl(nx.cards, 'card')}, ${G.SUITS[nx.trump].s} trump`)}</div>`;
}

function vOver() {
  const g = S.game, t = G.totals(g), ix = [...g.seats.keys()].sort((a, b) => t[b] - t[a]), top = t[ix[0]], w = ix.filter(p => t[p] === top);
  const pod = [ix[1], ix[0], ix[2]].map((p, k) => p === undefined ? '' : `<div class="pod p${[2, 1, 3][k]}">${avatar(p, seatName(p))}<span class="n">${esc(seatName(p))}</span><div class="blk">${[2, 1, 3][k]}<small>${t[p]} pts</small></div></div>`).join('');
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const conf = Array.from({ length: 24 }, () => { const s = G.TRUMPS[Math.floor(rnd() * 4)]; return `<span style="left:${(rnd() * 100).toFixed(1)}%;color:${G.SUITS[s].r ? '#e8435a' : '#e6b84a'};animation-duration:${(4 + rnd() * 4).toFixed(1)}s;animation-delay:-${(rnd() * 6).toFixed(1)}s">${G.SUITS[s].s}</span>` }).join('');
  return `<div class="paper win"><div class="conf" aria-hidden="true">${conf}</div><div class="tally">Game over after ${g.history.length} rounds</div>
  <h2 class="big-t" style="margin-top:6px">${w.map(p => esc(seatName(p))).join(' & ')} ${w.length > 1 ? 'tie for the win' : 'wins'}</h2><div class="tally">with <b>${top}</b> points</div>
  <div class="podium">${pod}</div>${isHost() ? `<div class="act" style="justify-content:center"><button class="primary" data-a="again" style="flex:0 1 320px">Play again in this room</button></div>` : `<p class="note">The host can start another game in this room.</p>`}</div>`;
}

function vStand() {
  const g = S.game, t = G.totals(g), mx = Math.max(...t, 1), top = Math.max(...t), last = g.history[g.history.length - 1];
  const ix = [...g.seats.keys()].sort((a, b) => t[b] - t[a]);
  return `<div class="paper"><div class="ph"><h2>Standings</h2><span class="tally">after ${pl(g.history.length, 'round')}</span></div><div class="stand">${ix.map(p => {
    const rk = t.filter(v => v > t[p]).length + 1, d = last ? G.score(last.b[p], last.w[p]) : null;
    return `<div class="sr ${t[p] === top && top > 0 ? 'lead' : ''}"><span class="medal ${rk < 4 && t[p] > 0 ? 'm' + rk : ''}">${rk}</span>${avatar(p, seatName(p))}<span class="n">${esc(seatName(p))}</span><span class="tr"><i style="width:${Math.max(2, t[p] / mx * 100)}%"></i></span><span class="pt">${t[p]}${d !== null ? `<small class="${d ? '' : 'z'}">+${d}</small>` : ''}</span></div>`;
  }).join('')}</div></div>`;
}
function vPad() {
  const g = S.game, t = G.totals(g), top = Math.max(...t), L = p => (t[p] === top && top > 0 ? 'lead' : '');
  const body = g.history.map((r, i) => { const f = G.roundInfo(i, g.n, g.dealer0); return `<tr><td>${f.cards} ${sym(f.trump)}</td>${g.seats.map((_, p) => { const s = G.score(r.b[p], r.w[p]); return `<td class="${s ? 'hit' : 'miss'} ${L(p)}"><span class="s">${s}</span><span class="bw">${r.b[p]}/${r.w[p]}</span></td>` }).join('')}</tr>` }).join('');
  const live = g.phase === 'bid' || g.phase === 'play' ? `<tr class="live"><td>${g.cards} ${sym(g.trump)}</td>${g.seats.map((_, p) => `<td><span class="s">…</span><span class="bw">${g.bids[p] < 0 ? '–' : g.bids[p]}/${g.phase === 'play' ? g.won[p] : '–'}</span></td>`).join('')}</tr>` : '';
  return `<div class="paper"><div class="ph"><h2>Score pad</h2><span class="tally">call / won under each score</span></div><div class="scroll"><table><thead><tr><th>Round</th>${g.names.map((nm, p) => `<th class="${L(p)}">${esc(nm)}</th>`).join('')}</tr></thead>
  <tbody>${body || live ? body + live : `<tr><td colspan="${g.n + 1}" class="emptyrow">Scores appear after round 1.</td></tr>`}</tbody><tfoot><tr><td>Total</td>${t.map((v, p) => `<td class="${L(p)}">${v}</td>`).join('')}</tr></tfoot></table></div></div>`;
}

function vLobby() {
  const list = playersSorted(), host = isHost(), n = list.filter(([, p]) => p.online).length, m = G.maxCards(Math.max(n, 2));
  const hostName = (S.players[S.meta?.host] || {}).name || 'the host';
  return `<div class="cols lobby"><div class="mainc"><div class="paper"><div class="tally">Room code</div>
    <div class="codecards" aria-label="Room code ${esc(S.code)}">${[...S.code].map((ch, i) => `<span style="--r:${(i - 1.5) * 4}deg">${esc(ch)}</span>`).join('')}</div>
    <div class="act"><button class="primary" data-a="share">${S.copied ? 'Link copied' : 'Invite: share link'}</button></div>
    <p class="note linkline">${esc(inviteLink())}</p></div>${tableHTML()}</div>
  <div class="side"><div class="paper"><div class="ph"><h2>Players</h2><span class="tally">${pl(n, 'player')} here · up to 12</span></div>
    <div class="plist">${list.map(([u, p], i) => `<div class="pr">${avatar(i, p.name, 'sm', false, !p.online)}<span class="n">${esc(p.name)}${u === uid ? ' (you)' : ''}${u === S.meta?.host ? '<span class="tag">Host</span>' : ''}</span><span class="dot ${p.online ? 'on' : ''}">${p.online ? 'here' : 'away'}</span>${host && u !== uid ? `<button class="x" data-a="kick" data-u="${esc(u)}" aria-label="Remove ${esc(p.name)}">×</button>` : ''}</div>`).join('')}</div>
    ${host ? `<p class="note">${n >= 2 ? `${m} rounds: ${m} cards each down to 1. Seats go in joining order.` : 'Waiting for at least one more player to join.'}</p><div class="act"><button class="primary" data-a="start" ${n >= 2 && !S.busy ? '' : 'disabled'}>Start game</button></div>` : `<p class="note">Waiting for ${esc(hostName)} to start the game.</p>`}
    <div class="act"><button class="sec" data-a="leave">Leave room</button></div></div></div></div>`;
}

function rulesHTML() {
  return `<div class="paper rules"><div class="ph"><h2>Rules in this app</h2><button class="sec" data-a="rules">Close</button></div><ul>
  <li>52 cards split evenly, leftovers set aside. Round 1 deals the most cards possible, then one fewer each round down to 1.</li>
  <li>Trump rotates ♠ Spades, ♥ Hearts, ♦ Diamonds, ♣ Clubs.</li>
  <li>Everyone draws a card; lowest deals first (ace is high, ties redraw). The deal moves clockwise each round.</li>
  <li>Calls go clockwise from the dealer's left; the dealer calls last and can't make the calls add up to the cards in hand.</li>
  <li>The player left of the dealer leads the first hand; whoever wins a hand leads the next. Any card can be led.</li>
  <li>Follow the led suit if you can; otherwise discard or cut with trump. Highest trump wins, else the highest card of the led suit.</li>
  <li>Make your call exactly to score 10 + your call. Miss and score 0.</li>
  <li>If someone drops out, the game waits for them; the host can play for them meanwhile.</li></ul></div>`;
}

function render() {
  const g = S.game;
  // header pill + menu
  if (S.view === 'room' && S.code) {
    pillEl.hidden = false;
    pillEl.innerHTML = `<span>Room ${esc(S.code)}</span>${g && g.phase !== 'draw' && g.trump ? `<span>·</span><span>R${g.round + 1}/${G.maxCards(g.n)}</span><span>·</span><span>${g.cards}</span><span class="sym" style="color:${G.SUITS[g.trump].r ? '#ff8a9c' : 'inherit'}">${G.SUITS[g.trump].s}</span>` : ''}${S.connected ? '' : '<span class="warnd">offline</span>'}`;
    menuEl.innerHTML = `<button class="mbtn" data-a="menu" aria-label="Menu" aria-expanded="${S.menu}"><span></span></button>${S.menu ? `<div class="mlist"><button data-a="rules">Rules</button><button data-a="share">Share invite link</button>${isHost() && g ? `<button data-a="endGame" class="${S.armed === 'end' ? 'arm' : ''}">${S.armed === 'end' ? 'Tap again to end the game' : 'End game, back to lobby'}</button>` : ''}<button data-a="leave">Leave room</button></div>` : ''}`;
  } else { pillEl.hidden = true; menuEl.innerHTML = '' }
  let html;
  if (S.view === 'boot') html = `<p class="lede">Connecting…</p>`;
  else if (S.view === 'setup') html = vSetup();
  else if (S.view === 'error') html = `<div class="paper narrow"><h2>Can't connect</h2><p>${esc(S.err)}</p><div class="act"><a class="btn sec" href="score.html">Offline scorekeeper</a></div></div>`;
  else if (S.view === 'home') html = vHome();
  else if (!S.meta) html = `<p class="lede">Joining room…</p>`;
  else if (!g) html = vLobby();
  else if (g.phase === 'over') html = `${panel()}<div class="cols" style="margin-top:20px"><div class="mainc">${vStand()}</div><div class="side">${vPad()}</div></div>`;
  else html = `<div class="cols" data-tab="${S.tab}"><div class="mainc">${tableHTML()}${panel()}</div><div class="side">${vStand()}${vPad()}</div></div>`;
  const err = S.err && S.view === 'room' ? `<p class="toast" role="status">${esc(S.err)}</p>` : '';
  const full = (S.rules ? rulesHTML() : '') + err + html;
  if (full !== lastHTML) { lastHTML = full; app.innerHTML = full; layoutHand() }
  else if (!$('hand') || !$('hand').querySelector('.hrow')) layoutHand();
  if (err) setTimeout(() => { if (S.err) { S.err = ''; render() } }, 3000);
  const tabs = S.view === 'room' && g && g.phase !== 'over';
  document.body.classList.toggle('hasTabs', !!tabs); tabsEl.hidden = !tabs;
  if (tabs) {
    const t = G.totals(g), top = Math.max(...t);
    tabsEl.innerHTML = `<button data-a="tab" data-t="table" class="${S.tab === 'table' ? 'on' : ''}">Table<small>${g.turn === mySeat() && (g.phase === 'bid' || g.phase === 'play') ? 'Your turn' : g.phase === 'roundEnd' ? 'Round results' : 'Game'}</small></button><button data-a="tab" data-t="scores" class="${S.tab === 'scores' ? 'on' : ''}">Scores<small>${top > 0 ? esc(g.names[t.indexOf(top)]) + ' leads, ' + top : 'No scores yet'}</small></button>`;
  }
}
let lastHTML = '';

// Overlap the hand so it fits its width; two rows when there are many cards.
function layoutHand() {
  const h = $('hand'); if (!h) return;
  const cards = [...h.querySelectorAll('.cdb')], n = cards.length, W = h.clientWidth - 4, cw = cards[0] ? cards[0].querySelector('.cd').offsetWidth : 60;
  if (!n || W <= 0) return;
  const fits = m => m * (cw + 6) - 6 <= W, slice = m => (m > 1 ? (W - cw) / (m - 1) : cw);
  const rows = fits(n) || slice(n) >= 30 ? [cards] : [cards.slice(0, Math.ceil(n / 2)), cards.slice(Math.ceil(n / 2))];
  h.innerHTML = '';
  for (const row of rows) {
    const r = document.createElement('div'); r.className = 'hrow';
    const m = row.length, step = fits(m) ? cw + 6 : slice(m);
    row.forEach((c, i) => { c.style.marginLeft = i ? (step - cw) + 'px' : '0'; r.appendChild(c) });
    h.appendChild(r);
  }
}
let lastW = innerWidth;
addEventListener('resize', () => { if (innerWidth !== lastW) { lastW = innerWidth; layoutHand() } });

/* ---------------- events ---------------- */
document.addEventListener('submit', e => e.preventDefault());
document.addEventListener('input', e => { if (e.target.id === 'code') e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') });
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-a]');
  if (!b) { if (S.menu && !e.target.closest('#menu')) { S.menu = false; render() } return }
  const a = b.dataset.a;
  if (a !== 'menu' && a !== 'endGame') S.menu = false;
  if (a === 'menu') { S.menu = !S.menu; return render() }
  if (a === 'rules') { S.rules = !S.rules; scrollTo(0, 0); return render() }
  if (a === 'tab') { S.tab = b.dataset.t; scrollTo(0, 0); return render() }
  if (a === 'create' || a === 'join') {
    e.preventDefault();
    const name = ($('nm').value || '').trim().slice(0, 16);
    if (!name) { S.err = 'Enter your name first.'; $('nm').focus(); return render() }
    store.set('jdg-name', name);
    if (a === 'create') return createRoom(name);
    const code = (hashCode() || ($('code') ? $('code').value : '')).toUpperCase();
    if (!/^[A-Z0-9]{4}$/.test(code)) { S.err = 'Room codes are 4 letters or numbers.'; return render() }
    if (hashCode() === code) return joinRoom(code, name);
    location.hash = 'room=' + code; return;
  }
  if (a === 'share') return share();
  if (a === 'leave') return leaveRoom();
  if (a === 'kick') { await F.remove(F.r(roomPath('players/' + b.dataset.u))).catch(() => { }); return }
  if (a === 'start') { S.busy = true; render(); await startGame().catch(() => { S.err = 'Could not start the game.' }); S.busy = false; return render() }
  if (a === 'deal') return dealNext();
  if (a === 'bid') return callBid(+b.dataset.v);
  if (a === 'card') { const c = b.dataset.c; if (S.sel === c) return playCard(c); S.sel = c; return render() }
  if (a === 'playSel') return S.sel && playCard(S.sel);
  if (a === 'actFor') return actFor(+b.dataset.s);
  if (a === 'endGame') return arm('end', () => { S.menu = false; toLobby() });
  if (a === 'again') return toLobby();
});

boot();

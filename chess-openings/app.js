(function () {
'use strict';
const $ = s => document.querySelector(s);
const GL = { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞', P: '♟\uFE0E' };

let store = { lines: {}, puzzles: {}, user: '', custom: [] };
try { store = Object.assign(store, JSON.parse(localStorage.getItem('chessOpen') || '{}')); } catch (e) {}
let CUSTOM = Array.isArray(store.custom) ? store.custom : [];
const allPuzzles = () => CUSTOM.concat(PUZZLES);
const save = () => { try { localStorage.setItem('chessOpen', JSON.stringify(store)); } catch (e) {} };

const UI = { op: 'italian', line: 'all', color: 'w', learn: true, pop: 'all', pid: PUZZLES[0].id };
let mode = 'train', G = null, T = null, P = null, timer = null;
const A = { result: null, ply: 0, running: false, cancelled: false, engine: null };
const PR = { result: null, running: false, cancelled: false, engine: null };

/* ---------- efekty: dźwięk i konfetti ---------- */
let muted = false, ac = null;
function tone(f, d, type, vol, delay) {
  try {
    ac = ac || new (window.AudioContext || window.webkitAudioContext)();
    const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + (delay || 0);
    o.type = type || 'sine'; o.frequency.setValueAtTime(f, t);
    g.gain.setValueAtTime(vol || .12, t); g.gain.exponentialRampToValueAtTime(.0001, t + d);
    o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + d);
  } catch (e) {}
}
function sfx(k) {
  if (muted) return;
  if (k === 'move') { tone(300, .08, 'triangle', .14); tone(180, .1, 'sine', .1, .02); }
  else if (k === 'capture') { tone(220, .12, 'square', .1); tone(110, .16, 'triangle', .14, .02); }
  else if (k === 'error') { tone(150, .22, 'sawtooth', .09); }
  else if (k === 'win') [523, 659, 784, 1047].forEach((f, i) => tone(f, .25, 'triangle', .12, i * .11));
}
function confetti() {
  const cv = $('#fx'), cx = cv.getContext('2d');
  cv.width = innerWidth; cv.height = innerHeight;
  const cols = ['#e0b04a', '#f4d27a', '#4fd08a', '#6ea8ff', '#ff5d62', '#fff'];
  const ps = Array.from({ length: 140 }, () => ({
    x: innerWidth / 2 + (Math.random() - .5) * 200, y: innerHeight * .55,
    vx: (Math.random() - .5) * 14, vy: -Math.random() * 15 - 4, s: 4 + Math.random() * 6,
    r: Math.random() * 6, vr: (Math.random() - .5) * .4, c: cols[Math.floor(Math.random() * cols.length)]
  }));
  let f = 0;
  (function step() {
    cx.clearRect(0, 0, cv.width, cv.height);
    for (const p of ps) {
      p.vy += .35; p.x += p.vx; p.y += p.vy; p.r += p.vr; p.vx *= .99;
      cx.save(); cx.translate(p.x, p.y); cx.rotate(p.r); cx.fillStyle = p.c;
      cx.globalAlpha = Math.max(0, 1 - f / 140); cx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); cx.restore();
    }
    if (++f < 140) requestAnimationFrame(step); else cx.clearRect(0, 0, cv.width, cv.height);
  })();
}

/* ---------- gra / plansza ---------- */
function newGame(orient, userColor, handler) {
  clearTimeout(timer);
  G = { s: Chess.fromFEN(Chess.START), hist: [], last: null, sel: null, orient, userColor, handler, locked: false, hint: null, bad: null };
}
function play(m) {
  const san = Chess.san(G.s, m);
  sfx(G.s.b[m.t] || m.k === 'ep' ? 'capture' : 'move');
  G.anim = true;
  G.hist.push({ san, s: G.s });
  G.s = Chess.make(G.s, m);
  G.last = m; G.hint = null;
}
function setMsg(html, cls) { const e = $('#message'); e.className = 'msg ' + (cls || 'info'); e.innerHTML = html; }

function render() {
  if (!G) return;
  const s = G.s, b = s.b;
  let targets = {};
  if (G.sel !== null) for (const m of Chess.legal(s)) if (m.f === G.sel) targets[m.t] = true;
  const kingSq = Chess.inCheck(s) ? b.indexOf(s.turn === 'w' ? 'K' : 'k') : -1;
  let h = '';
  for (let k = 0; k < 64; k++) {
    const sq = G.orient === 'w' ? k : 63 - k, r = sq >> 3, c = sq & 7, p = b[sq];
    let cls = 'sq ' + ((r + c) % 2 === 0 ? 'l' : 'd');
    if (G.last && (sq === G.last.f || sq === G.last.t)) cls += ' last';
    if (sq === G.sel) cls += ' sel';
    if (G.hint && G.hint.includes(sq)) cls += ' hint';
    if (sq === G.bad) cls += ' bad';
    if (sq === kingSq) cls += ' check';
    h += '<div class="' + cls + '" data-sq="' + sq + '">';
    if (k % 8 === 0) h += '<span class="coord r">' + (8 - r) + '</span>';
    if (k >= 56) h += '<span class="coord f">' + 'abcdefgh'[c] + '</span>';
    if (p) {
      let ex = '', st = '';
      if (G.anim && G.last && sq === G.last.t) {
        const fk = G.orient === 'w' ? G.last.f : 63 - G.last.f;
        ex = ' slide'; st = ' style="--dx:' + ((fk & 7) - (k & 7)) + ';--dy:' + ((fk >> 3) - (k >> 3)) + '"';
      }
      h += '<span class="pc ' + (Chess.isW(p) ? 'w' : 'b') + ex + '"' + st + '>' + GL[p.toUpperCase()] + '</span>';
    }
    if (targets[sq]) h += p ? '<span class="ring"></span>' : '<span class="dot"></span>';
    h += '</div>';
  }
  $('#board').innerHTML = h;
  G.anim = false;
  renderMoves();
  let pr = 0;
  if (mode === 'train' && T) pr = T.done ? 1 : T.ply / Math.max(...T.cands.map(c => c.mv.length));
  else if (mode === 'puzzle' && P) pr = P.solved ? 1 : P.idx / P.p.solution.split(' ').length;
  $('#progress').hidden = (mode === 'free' || mode === 'analyze');
  $('#progress i').style.width = Math.round(pr * 100) + '%';
  if (mode === 'analyze' && A.result) renderAnalyzeBoardOverlays();
  else { $('#arrows').innerHTML = ''; $('#badge-layer').innerHTML = ''; }
}

function renderMoves() {
  if (mode === 'analyze' && A.result) {
    let h = '';
    A.result.plies.forEach((p, i) => {
      if (i % 2 === 0) h += '<span class="n">' + (i / 2 + 1) + '.</span> ';
      const clsInfo = AnalysisCore.CLASSES[p.cls];
      const showDot = ['brilliant', 'great', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder'].includes(p.cls);
      const dot = showDot ? '<span class="mv-dot" style="background:' + clsInfo.color + '">' + clsInfo.sym + '</span>' : '';
      h += '<span class="mv' + (A.ply === i + 1 ? ' cur' : '') + '" data-ply="' + (i + 1) + '">' + p.san + dot + '</span> ';
    });
    $('#moves').innerHTML = h || '<span class="n">— brak ruchów —</span>';
    const curEl = $('#moves .cur');
    if (curEl) curEl.scrollIntoView({ block: 'nearest' });
    $('#opname').textContent = '';
    return;
  }
  let h = '';
  G.hist.forEach((x, i) => {
    if (i % 2 === 0) h += '<span class="n">' + (i / 2 + 1) + '.</span> ';
    h += '<span' + (i === G.hist.length - 1 ? ' class="cur"' : '') + '>' + x.san + '</span> ';
  });
  $('#moves').innerHTML = h || '<span class="n">— brak ruchów —</span>';
  $('#opname').textContent = mode === 'free' ? detectOpening() : '';
}

function detectOpening() {
  const sans = G.hist.map(x => x.san.replace(/[+#]/g, ''));
  if (!sans.length) return '';
  let best = 0, bl = null, exact = [];
  for (const l of LINES) {
    const mv = l.moves.split(' ').map(x => x.replace(/[+#]/g, ''));
    let k = 0;
    while (k < sans.length && k < mv.length && mv[k] === sans[k]) k++;
    if (k === sans.length) exact.push(l);
    if (k > best) { best = k; bl = l; }
  }
  if (exact.length) return '📖 ' + exact.slice(0, 2).map(l => OPENINGS[l.op].name + ': ' + l.name).join(' | ');
  if (bl) return '⚠ Poza teorią po ' + best + '. półruchu (najbliżej: ' + bl.name + ')';
  return '⚠ Poza teorią';
}

function flashBad(sq) {
  sfx('error');
  G.bad = sq; render();
  const b = $('#board'); b.classList.remove('shake'); void b.offsetWidth; b.classList.add('shake');
  const g = G;
  setTimeout(() => { if (G === g) { G.bad = null; render(); } }, 450);
}

function onSq(sq) {
  if (!G || G.locked || G.over) return;
  const turn = G.s.turn;
  if (G.userColor && G.userColor !== turn) return;
  const p = G.s.b[sq];
  if (G.sel !== null && G.sel !== sq) {
    const m = Chess.legal(G.s).find(x => x.f === G.sel && x.t === sq && (!x.p || x.p === 'q'));
    if (m) { attempt(m); return; }
  }
  G.sel = (p && Chess.isW(p) === (turn === 'w') && G.sel !== sq) ? sq : null;
  render();
}

function attempt(m) {
  const san = Chess.san(G.s, m);
  G.sel = null;
  const res = G.handler(san, m);
  if (res === false) { flashBad(m.t); return; }
  play(m); render();
  if (typeof res === 'function') res();
  else if (mode === 'free') freeStatus();
}

function later(fn, ms) { const g = G; timer = setTimeout(() => { if (G === g) fn(); }, ms); }

/* ---------- tryb: trening debiutów ---------- */
const forcedColor = op => op === 'sicilian' ? 'b' : null;
function startTrainer() {
  UI.color = forcedColor(UI.op) || UI.color;
  const pool = UI.line === 'all' ? LINES.filter(l => l.op === UI.op) : [LINES.find(l => l.id === UI.line)];
  T = { cands: pool.map(l => ({ l, mv: l.moves.split(' ') })), ply: 0, mistakes: 0, hints: 0, done: false, color: UI.color, learn: UI.learn, single: UI.line !== 'all' };
  newGame(UI.color, UI.color, trainerHandler);
  render(); renderPanel();
  let intro = 'Grasz ' + (UI.color === 'w' ? '<b>białymi</b>' : '<b>czarnymi</b>') + '. ';
  if (T.single && T.learn) intro += '<br><b>' + pool[0].name + '</b><br><small>' + pool[0].desc + '</small>';
  else intro += 'Zagraj ruch teoretyczny' + (UI.line === 'all' ? ' – przeciwnik wybierze losowy wariant.' : '.');
  if (UI.color === 'b') { setMsg(intro + '<br>Przeciwnik zaczyna…', 'info'); G.locked = true; later(computerMove, 600); }
  else setMsg(intro, 'info');
}
function trainerHandler(san) {
  if (T.done) return false;
  const ok = T.cands.filter(c => c.mv[T.ply] === san);
  if (!ok.length) {
    T.mistakes++;
    let t = '✗ To nie jest ruch teoretyczny w wybranym wariancie.';
    if (T.learn) {
      const exp = [...new Set(T.cands.filter(c => c.mv.length > T.ply).map(c => c.mv[T.ply]))];
      t += ' Oczekiwany ruch: <b>' + exp.join(' lub ') + '</b>.';
    } else t += ' Spróbuj ponownie (użyj podpowiedzi, jeśli utkniesz).';
    setMsg(t, 'bad');
    return false;
  }
  T.cands = ok; T.ply++;
  return () => {
    if (!T.cands.some(c => c.mv.length > T.ply)) return finishTrainer();
    G.locked = true; setMsg('Przeciwnik myśli…', 'info');
    later(computerMove, 550);
  };
}
function computerMove() {
  const opts = T.cands.filter(c => c.mv.length > T.ply);
  if (!opts.length) return finishTrainer();
  const san = opts[Math.floor(Math.random() * opts.length)].mv[T.ply];
  const m = Chess.parse(G.s, san);
  T.cands = T.cands.filter(c => c.mv[T.ply] === san); T.ply++;
  play(m); G.locked = false; render();
  if (!T.cands.some(c => c.mv.length > T.ply)) return finishTrainer();
  setMsg('Przeciwnik zagrał <b>' + san + '</b>. Twój ruch.', 'info');
}
function finishTrainer() {
  T.done = true; G.over = true; G.locked = false;
  const l = T.cands[0].l, rec = store.lines[l.id] || (store.lines[l.id] = { done: 0, perfect: 0 });
  rec.done++;
  const perfect = T.mistakes === 0 && T.hints === 0;
  if (perfect) rec.perfect++;
  save();
  sfx('win'); confetti();
  setMsg('🎉 <b>Wariant ukończony:</b> ' + l.name + '<br>Błędy: ' + T.mistakes + ', podpowiedzi: ' + T.hints +
    (perfect ? ' – <b>bezbłędnie!</b>' : '') + '<br><small>' + l.desc + '</small>', 'good');
  renderPanel();
}
function trainerHint() {
  if (!T || T.done || G.locked || G.s.turn !== T.color) return;
  const c = T.cands.find(x => x.mv.length > T.ply);
  if (!c) return;
  const m = Chess.parse(G.s, c.mv[T.ply]);
  T.hints++;
  G.hint = T.learn ? [m.f, m.t] : [m.f];
  render();
  setMsg(T.learn ? '💡 Podpowiedź: <b>' + c.mv[T.ply] + '</b>' : '💡 Podpowiedź: ruszaj podświetloną figurą.', 'info');
}

/* ---------- tryb: puzzle ---------- */
function startPuzzle(p) {
  P = { p, idx: 0, mistakes: 0, solved: false };
  UI.pid = p.id;
  newGame('w', 'w', puzzleHandler);
  if (p.fen) G.s = Chess.fromFEN(p.fen);
  else for (const san of p.setup.split(' ')) play(Chess.parse(G.s, san));
  G.last = G.hist.length ? lastMoveOf() : null;
  G.userColor = G.s.turn; G.orient = G.s.turn; G.sel = null;
  render(); renderPanel();
  setMsg('<b>' + esc(p.title) + '</b><br>' + esc(p.prompt), 'info');
}
function lastMoveOf() { const L = G.hist[G.hist.length - 1]; return Chess.parse(L.s, L.san); }
const clean = x => x.replace(/[+#]/g, '');
function puzzleHandler(san) {
  if (P.solved) return false;
  const sol = P.p.solution.split(' '), exp = sol[P.idx];
  if (clean(san) !== clean(exp) && !san.endsWith('#')) {
    P.mistakes++;
    if (P.p.badSan && clean(san) === clean(P.p.badSan)) setMsg('✗ To dokładnie ten ruch zagrałeś w partii – i to był błąd. Znajdź lepszy!', 'bad');
    else setMsg('✗ To nie to. Spróbuj jeszcze raz (💡 podpowiedź dostępna).', 'bad');
    return false;
  }
  P.idx++;
  return () => {
    if (P.idx >= sol.length || san.endsWith('#')) return solvePuzzle();
    G.locked = true; setMsg('✓ Dobrze! Przeciwnik odpowiada…', 'good');
    later(() => {
      const m = Chess.parse(G.s, sol[P.idx]);
      play(m); P.idx++; G.locked = false; render();
      if (P.idx >= sol.length) return solvePuzzle();
      setMsg('✓ Przeciwnik zagrał <b>' + sol[P.idx - 1] + '</b>. Znajdź kolejny ruch.', 'info');
    }, 600);
  };
}
function solvePuzzle() {
  P.solved = true; G.over = true;
  store.puzzles[P.p.id] = true; save();
  sfx('win'); confetti();
  setMsg('🎉 <b>Rozwiązane!</b><br>' + P.p.explain, 'good');
  renderPanel();
}
function puzzleHint() {
  if (!P || P.solved || G.locked) return;
  const exp = P.p.solution.split(' ')[P.idx];
  const m = Chess.parse(G.s, exp);
  G.hint = [m.f]; render();
  setMsg('💡 ' + P.p.hint, 'info');
}

/* ---------- tryb: wolna gra ---------- */
function startFree() {
  newGame('w', null, () => true);
  render(); renderPanel();
  setMsg('Graj obiema stronami. Poniżej zapisu pojawi się nazwa rozpoznanego debiutu.', 'info');
}
function freeStatus() {
  const st = Chess.status(G.s);
  if (st.mate) { G.over = true; sfx('win'); confetti(); setMsg('♚ Mat! Wygrywają ' + (G.s.turn === 'w' ? 'czarne' : 'białe') + '.', 'good'); }
  else if (st.stalemate) { G.over = true; setMsg('Pat – remis.', 'info'); }
  else setMsg(st.check ? 'Szach!' : 'Ruch: ' + (G.s.turn === 'w' ? 'białe' : 'czarne'), 'info');
}

/* ---------- tryb: analiza partii z Chess.com ---------- */
function esc(s) {
  return String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function showAnalyzeLanding() {
  $('#analyze-landing').hidden = false;
  $('#left').hidden = true;
  $('#right').hidden = true;
  document.body.classList.remove('has-eval');
  $('#anFileWarn').hidden = location.protocol !== 'file:';
  if (!$('#anUser').value && store.user) $('#anUser').value = store.user;
  setTimeout(() => $('#anInput').focus(), 30);
}

function showAnalyzeBoard() {
  $('#analyze-landing').hidden = true;
  $('#left').hidden = false;
  $('#right').hidden = false;
  document.body.classList.add('has-eval');
  $('#eval-bar').hidden = false;
  const orient = (store.user && A.result.headers.Black && A.result.headers.Black.toLowerCase() === store.user.toLowerCase()) ? 'b' : 'w';
  newGame(orient, null, () => false);
  G.over = true;
  renderPanel();
  goToPly(A.result.plies.length, true);
}

function setAnalyzeProg(text, pct) {
  $('#anProgBox').hidden = false;
  $('#anProgText').textContent = text;
  $('#anProgPct').textContent = Math.round(pct) + '%';
  $('#anProgFill').style.width = Math.round(pct) + '%';
}

function setAnalyzeBusy(busy) {
  A.running = busy;
  $('#btnRunAnalyze').disabled = busy;
  $('#btnCancelAnalyze').hidden = !busy;
}

async function runAnalysis() {
  if (A.running) return;
  const raw = $('#anInput').value.trim();
  const user = $('#anUser').value.trim();
  const ms = +$('#anDepth').value || 200;
  $('#anErr').hidden = true;
  if (!raw) { $('#anErr').textContent = 'Wklej link do partii z chess.com lub tekst PGN.'; $('#anErr').hidden = false; return; }
  if (location.protocol === 'file:') {
    $('#anErr').innerHTML = 'Silnik Stockfish wymaga serwera HTTP. Uruchom grę klikając <b>start.bat</b> w folderze gry (otworzy <code>http://localhost:8765/</code>).';
    $('#anErr').hidden = false;
    return;
  }
  if (user) { store.user = user; save(); }
  A.cancelled = false;
  setAnalyzeBusy(true);
  try {
    let pgn = raw;
    const link = AnalysisCore.parseLink(raw);
    if (link && !AnalysisCore.looksLikePGN(raw)) {
      if (link.username && !user) $('#anUser').value = link.username;
      setAnalyzeProg('Łączę z Chess.com…', 3);
      pgn = await AnalysisCore.fetchGame(link, user, msg => setAnalyzeProg(msg, 6));
    }
    if (A.cancelled) throw new Error('Analiza przerwana.');
    setAnalyzeProg('Wczytuję ruchy partii…', 9);
    const game = AnalysisCore.parsePGN(pgn);
    setAnalyzeProg('Uruchamiam Stockfish 19…', 12);
    const sf = new AnalysisCore.SF('sf/stockfish-19-lite-single.js');
    A.engine = sf;
    await sf.init();
    const res = await AnalysisCore.analyzeGame(game, {
      engine: sf,
      ms,
      cancelled: () => A.cancelled,
      onProgress: (pct, _tot, stage) => setAnalyzeProg((stage || 'Analiza pozycji') + '…', 12 + 0.88 * pct)
    });
    sf.stop();
    A.engine = null;
    A.result = res;
    setAnalyzeBusy(false);
    $('#anProgBox').hidden = true;
    showAnalyzeBoard();
  } catch (e) {
    if (A.engine) { A.engine.stop(); A.engine = null; }
    setAnalyzeBusy(false);
    $('#anProgBox').hidden = true;
    $('#anErr').textContent = e && e.message ? e.message : 'Nieznany błąd podczas analizy.';
    $('#anErr').hidden = false;
  }
}

function sqCenter(sq, orient) {
  const r = sq >> 3, c = sq & 7;
  const vr = orient === 'w' ? r : 7 - r;
  const vc = orient === 'w' ? c : 7 - c;
  return { x: vc * 100 + 50, y: vr * 100 + 50, vr, vc };
}

function renderAnalyzeBoardOverlays() {
  const res = A.result, idx = A.ply;
  // Eval bar
  const wPct = res.winWhite[idx];
  const txt = res.evalText[idx];
  const bar = $('#eval-bar'), fill = $('#eval-fill'), val = $('#eval-val');
  bar.classList.toggle('flip', G.orient === 'b');
  fill.style.height = Math.max(4, Math.min(96, wPct)).toFixed(1) + '%';
  val.textContent = txt;
  val.classList.toggle('dark', wPct < 50);

  // Strzałka najlepszego ruchu i odznaka klasyfikacji
  const svg = $('#arrows'), bl = $('#badge-layer');
  if (idx === 0) { svg.innerHTML = ''; bl.innerHTML = ''; return; }
  const p = res.plies[idx - 1];
  const cInfo = AnalysisCore.CLASSES[p.cls];
  const dst = sqCenter(p.m.t, G.orient);
  const leftPct = Math.min(98, (dst.vc + 1) * 12.5 - 0.8);
  const topPct = Math.max(1.5, dst.vr * 12.5 + 0.8);
  bl.innerHTML = '<div class="mv-badge" style="left:' + leftPct + '%;top:' + topPct + '%;transform:translate(-100%,0);background:' + cInfo.color + '">' + esc(cInfo.sym) + '</div>';

  if (p.bestUci && p.bestUci !== p.uci && p.loss > 0.5 && !['best', 'book', 'brilliant', 'great', 'forced'].includes(p.cls)) {
    const fSq = Chess.sqIdx(p.bestUci.slice(0, 2));
    const tSq = Chess.sqIdx(p.bestUci.slice(2, 4));
    const a = sqCenter(fSq, G.orient), b = sqCenter(tSq, G.orient);
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len;
    const x1 = a.x + ux * 16, y1 = a.y + uy * 16;
    const x2 = b.x - ux * 24, y2 = b.y - uy * 24;
    svg.innerHTML =
      '<defs><marker id="ah" markerWidth="4.5" markerHeight="4.5" refX="2.5" refY="2.25" orient="auto">' +
      '<polygon points="0 0, 4.5 2.25, 0 4.5" fill="rgba(127,184,58,.92)"/></marker></defs>' +
      '<line x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '" stroke="rgba(127,184,58,.86)" stroke-width="16" stroke-linecap="round" marker-end="url(#ah)"/>';
  } else {
    svg.innerHTML = '';
  }
}

function renderEvalChart() {
  const svg = $('#eval-chart');
  if (!svg || !A.result) return;
  const ww = A.result.winWhite, n = ww.length - 1;
  const W = 400, H = 96;
  const pts = ww.map((v, i) => (n ? (i / n) * W : 0).toFixed(1) + ',' + ((1 - v / 100) * H).toFixed(1));
  const area = '0,' + H + ' ' + pts.join(' ') + ' ' + W + ',' + H;
  const curX = n ? (A.ply / n) * W : 0;
  let dots = '';
  A.result.plies.forEach((p, i) => {
    if (p.cls === 'blunder' || p.cls === 'mistake' || p.cls === 'miss' || p.cls === 'brilliant') {
      const x = ((i + 1) / n) * W, y = (1 - ww[i + 1] / 100) * H;
      dots += '<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="3.4" fill="' + AnalysisCore.CLASSES[p.cls].color + '"/>';
    }
  });
  svg.innerHTML =
    '<rect width="400" height="96" fill="#23201d"/>' +
    '<polygon points="' + area + '" fill="rgba(243,237,226,.85)"/>' +
    '<line x1="0" y1="48" x2="400" y2="48" stroke="rgba(224,176,74,.45)" stroke-dasharray="4 4"/>' +
    dots +
    '<line x1="' + curX.toFixed(1) + '" y1="0" x2="' + curX.toFixed(1) + '" y2="96" stroke="#e0b04a" stroke-width="2"/>';
}

function goToPly(idx, silent) {
  if (!A.result || !G) return;
  const n = A.result.plies.length;
  A.ply = Math.max(0, Math.min(n, idx));
  if (A.ply === 0) {
    G.s = Chess.fromFEN(Chess.START);
    G.last = null;
  } else {
    const P = A.result.plies[A.ply - 1];
    G.s = P.sAfter;
    G.last = P.m;
    if (!silent) { G.anim = true; sfx(P.captured ? 'capture' : 'move'); }
  }
  G.sel = null;
  render();
  renderEvalChart();
  $('#btnFirst').disabled = A.ply === 0;
  $('#btnPrev').disabled = A.ply === 0;
  $('#btnNextMv').disabled = A.ply === n;
  $('#btnLast').disabled = A.ply === n;

  if (A.ply === 0) {
    const h = A.result.headers;
    setMsg('<b>Pozycja początkowa</b> · ' + esc(h.White || 'Białe') + ' vs ' + esc(h.Black || 'Czarne') +
      ' · Dokładność: Białe <b>' + A.result.accuracy.w.toFixed(1) + '%</b>, Czarne <b>' + A.result.accuracy.b.toFixed(1) + '%</b>', 'info');
  } else {
    const P = A.result.plies[A.ply - 1];
    const ci = AnalysisCore.CLASSES[P.cls];
    const mvNum = Math.floor((A.ply - 1) / 2) + 1 + (P.color === 'w' ? '.' : '...');
    const clsKind = ['blunder', 'mistake', 'miss', 'inaccuracy'].includes(P.cls) ? 'bad' : ['brilliant', 'great', 'best'].includes(P.cls) ? 'good' : 'info';
    let html = '<span class="an-cls-pill" style="background:' + ci.color + '">' + esc(ci.sym) + '</span> ' +
      '<b>' + mvNum + ' ' + esc(P.san) + '</b> — ' + P.comment;
    if (P.pvSan && P.pvSan.length > 1 && !['best', 'book', 'brilliant', 'great', 'forced'].includes(P.cls)) {
      html += '<div class="an-pv">Linia silnika: ' + esc(P.pvSan.join(' ')) + '</div>';
    }
    setMsg(html, clsKind);
  }
}

/* ---------- profil gracza ---------- */
function showProfileLanding() {
  $('#profile-view').hidden = true;
  $('#profile-landing').hidden = false;
  $('#prFileWarn').hidden = location.protocol !== 'file:';
  if (!$('#prInput').value && store.user) $('#prInput').value = store.user;
  setTimeout(() => $('#prInput').focus(), 30);
}
function setPrProg(text, pct) {
  $('#prProgBox').hidden = false;
  $('#prProgText').textContent = text;
  $('#prProgPct').textContent = Math.round(pct) + '%';
  $('#prProgFill').style.width = Math.round(pct) + '%';
}
function setPrBusy(b) {
  PR.running = b;
  $('#btnRunProfile').disabled = b;
  $('#btnCancelProfile').hidden = !b;
}
function prError(msg, openFallback) {
  $('#prProgBox').hidden = true;
  $('#prErr').textContent = msg;
  $('#prErr').hidden = false;
  if (openFallback) $('#prFallback').open = true;
}

async function runProfile() {
  if (PR.running) return;
  const raw = $('#prInput').value.trim(), pasted = $('#prGames').value.trim();
  const count = +$('#prCount').value || 20, ms = +$('#prSpeed').value || 150;
  $('#prErr').hidden = true;
  if (location.protocol === 'file:') { prError('Silnik Stockfish wymaga serwera HTTP. Uruchom grę przez start.bat (http://localhost:8765/).'); return; }
  const user = ProfileCore.parseProfileInput(raw);
  if (!user && !pasted) { prError('Wklej link do profilu (np. https://www.chess.com/member/Hikaru) lub sam nick.'); return; }
  if (raw && !user) { prError('Nie rozpoznano linku do profilu ani nicku. Użyj postaci https://www.chess.com/member/nick.'); return; }
  PR.cancelled = false;
  setPrBusy(true);
  let fetchPhase = true, missingLinks = 0;
  try {
    let items = [];
    if (pasted) {
      const { pgns, links } = ProfileCore.splitInput(pasted);
      items = pgns.map(p => ({ pgn: p }));
      if (links.length) {
        setPrProg('Pobieram partie z podanych linków…', 3);
        const r = await ProfileCore.resolveLinks(links.slice(0, count), user, msg => setPrProg(msg, 5));
        items = items.concat(r.found);
        missingLinks = r.missing;
      }
      if (!items.length) throw new Error('Nie znaleziono żadnych partii z podanych linków / PGN-ów.');
      items = items.slice(0, count);
    } else {
      setPrProg('Sprawdzam profil ' + user + '…', 2);
      await ProfileCore.fetchPlayer(user);
      items = await ProfileCore.fetchRecentGames(user, count, msg => setPrProg(msg, 6));
    }
    fetchPhase = false;
    if (PR.cancelled) throw new Error('Analiza przerwana.');
    setPrProg('Uruchamiam Stockfish 19…', 8);
    const sf = new AnalysisCore.SF('sf/stockfish-19-lite-single.js');
    PR.engine = sf;
    await sf.init();
    const res = await ProfileCore.analyzeProfile(items, user, {
      engine: sf, ms, count, cancelled: () => PR.cancelled,
      onProgress: (i, tot, pct) => setPrProg('Analiza partii ' + Math.min(i + 1, tot) + ' / ' + tot + '…', 8 + 92 * (i + pct / 100) / tot)
    });
    if (missingLinks > 0) res.skipped.unshift(missingLinks + ' linków nie znaleziono w archiwach gracza');
    sf.stop(); PR.engine = null;
    PR.result = res;
    store.user = res.user;
    const ids = new Set(res.puzzles.map(p => p.id));
    CUSTOM = res.puzzles.concat(CUSTOM.filter(p => !ids.has(p.id))).slice(0, 40);
    store.custom = CUSTOM;
    save();
    setPrBusy(false);
    $('#prProgBox').hidden = true;
    showProfileView();
  } catch (e) {
    if (PR.engine) { PR.engine.stop(); PR.engine = null; }
    setPrBusy(false);
    prError(e && e.message ? e.message : 'Nieznany błąd podczas analizy profilu.', fetchPhase);
  }
}

function showProfileView() {
  const R = PR.result, r = R.report;
  $('#profile-landing').hidden = true;
  const v = $('#profile-view');
  v.hidden = false;
  const pct = x => x === null || x === undefined ? '—' : Math.round(x) + '%';
  const li = (cls, x) => '<div class="pr-li ' + cls + '"><div><b>' + esc(x.t) + '</b><span>' + esc(x.d) + '</span></div></div>';
  const phaseNames = { opening: 'Otwarcie', middlegame: 'Gra środkowa', endgame: 'Końcówka' };
  const phaseBars = Object.keys(phaseNames).map(k =>
    '<div class="pr-bar"><span>' + phaseNames[k] + '</span><i><em style="width:' + (r.phaseAcc[k] || 0) + '%"></em></i><b>' + pct(r.phaseAcc[k]) + '</b></div>').join('');
  const tot = Math.max(1, r.seriousTotal);
  const typeBars = [['hang', 'Podstawiony materiał'], ['tactic', 'Pominięta taktyka'], ['positional', 'Decyzje pozycyjne']].map(([k, n]) =>
    '<div class="pr-bar"><span>' + n + '</span><i><em class="red" style="width:' + Math.round(r.types[k] / tot * 100) + '%"></em></i><b>' + r.types[k] + '</b></div>').join('');
  const opRows = r.openings.slice(0, 6).map(o =>
    '<tr><td>' + esc(o.name) + '</td><td>' + o.n + '</td><td>' + Math.round(o.pts / o.n * 100) + '%</td><td>' + pct(o.acc.length ? o.acc.reduce((a, b) => a + b, 0) / o.acc.length : null) + '</td></tr>').join('');
  const gRows = R.games.map((g, i) => {
    const oc = g.outcome === 'win' ? ['w', 'Wygrana'] : g.outcome === 'loss' ? ['l', 'Porażka'] : ['d', 'Remis'];
    const st = r.perGame[i];
    return '<tr><td>' + (i + 1) + '</td><td>' + esc(g.date) + '</td><td><span class="chip ' + oc[0] + '">' + oc[1] + '</span></td><td>' + (g.color === 'w' ? '♔ białe' : '♚ czarne') + '</td><td>' +
      esc(g.opp || '?') + (g.oppElo ? ' <small>(' + esc(g.oppElo) + ')</small>' : '') + '</td><td>' + pct(st.acc) + '</td><td>' + esc(g.res.opening ? g.res.opening.name : '—') + '</td><td><button class="btn sm" data-open="' + i + '">Analiza ▸</button></td></tr>';
  }).join('');
  const pz = R.puzzles.map(p =>
    '<div class="pr-pz"><b>' + esc(p.title) + '</b><span class="tag">' + esc(p.level) + '</span><small>' + esc(p.prompt) + '</small><button class="btn sm primary" data-pz="' + esc(p.id) + '">Rozwiąż puzzle ▸</button></div>').join('');
  v.innerHTML =
    '<div class="pr-head"><h2>👤 ' + esc(R.user) + '</h2><div class="pr-chips">' +
      '<span class="chip w">' + r.record.win + ' wygranych</span><span class="chip d">' + r.record.draw + ' remisów</span><span class="chip l">' + r.record.loss + ' porażek</span>' +
      '<button class="btn sm" id="btnPrNew">🔄 Nowa analiza profilu</button></div></div>' +
    '<div class="pr-card"><h3>Słowna analiza</h3><div class="pr-summary">' + esc(r.summary) + '</div></div>' +
    '<div class="pr-cols"><div class="pr-card"><h3>💪 Mocne strony</h3>' + r.strengths.map(x => li('s', x)).join('') + '</div>' +
    '<div class="pr-card"><h3>🎯 Słabe strony</h3>' + r.weaknesses.map(x => li('b', x)).join('') + '</div></div>' +
    '<div class="pr-card"><h3>Co robić dalej</h3><ul class="pr-recs">' + r.recs.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul></div>' +
    '<div class="pr-card"><h3>Statystyki</h3><div class="pr-stats">' +
      '<div class="pr-stat"><small>Średnia dokładność</small><b>' + r.acc.toFixed(1) + '%</b></div>' +
      '<div class="pr-stat"><small>Białe / czarne</small><b>' + pct(r.accW) + ' / ' + pct(r.accB) + '</b></div>' +
      '<div class="pr-stat"><small>Wielkie błędy / 100 ruchów</small><b>' + r.per100.blunder.toFixed(1) + '</b></div>' +
      '<div class="pr-stat"><small>Błędy / 100 ruchów</small><b>' + r.per100.mistake.toFixed(1) + '</b></div>' +
      '<div class="pr-stat"><small>Przeoczenia / 100 ruchów</small><b>' + r.per100.miss.toFixed(1) + '</b></div>' +
      '<div class="pr-stat"><small>Niedokładności / 100 ruchów</small><b>' + r.per100.inaccuracy.toFixed(1) + '</b></div></div>' +
      '<div class="pr-cols" style="margin-top:14px"><div><h3>Dokładność wg fazy partii</h3><div class="pr-bars">' + phaseBars + '</div></div>' +
      '<div><h3>Rodzaje poważnych błędów</h3><div class="pr-bars">' + typeBars + '</div></div></div></div>' +
    '<div class="pr-card"><h3>Debiuty</h3><div class="table-wrap"><table class="pr-table op-tbl"><tr><th>Debiut</th><th>Partie</th><th>Wynik</th><th>Dokł. w otwarciu</th></tr>' + opRows + '</table></div></div>' +
    '<div class="pr-card"><h3>🧩 Sugerowane puzzle z Twoich błędów (' + R.puzzles.length + ')</h3>' +
      (R.puzzles.length ? '<div class="pr-puzzles">' + pz + '</div><div class="row"><button class="btn primary" id="btnPrAllPuzzles">Otwórz wszystkie w zakładce Puzzle ▸</button></div>' : '<div class="desc">Nie znaleziono wystarczająco wyraźnych błędów do utworzenia puzzli – świetnie!</div>') + '</div>' +
    '<div class="pr-card"><h3>Przeanalizowane partie (' + R.games.length + ')</h3>' + (R.skipped.length ? '<div class="desc">Pominięto: ' + esc(R.skipped.join('; ')) + '</div>' : '') +
      '<div class="table-wrap"><table class="pr-table games-tbl"><tr><th>#</th><th>Data</th><th>Wynik</th><th>Kolor</th><th>Przeciwnik</th><th>Dokł.</th><th>Debiut</th><th></th></tr>' + gRows + '</table></div></div>';
}

/* ---------- panel boczny ---------- */
function seg(id, opts, val) {
  return '<div class="seg" id="' + id + '">' + opts.map(o => '<button data-v="' + o[0] + '"' + (o[0] === val ? ' class="on"' : '') + '>' + o[1] + '</button>').join('') + '</div>';
}
function renderPanel() {
  const el = $('#panel');
  if (mode === 'train') {
    const lines = LINES.filter(l => l.op === UI.op);
    const done = lines.filter(l => store.lines[l.id]).length;
    el.innerHTML =
      '<label>Debiut</label>' + seg('segOp', Object.keys(OPENINGS).map(k => [k, OPENINGS[k].icon + ' ' + OPENINGS[k].name]), UI.op) +
      '<label>Wariant</label><select id="selLine"><option value="all">🎲 Wszystkie warianty (losowo)</option>' +
      lines.map(l => '<option value="' + l.id + '"' + (UI.line === l.id ? ' selected' : '') + '>' + (store.lines[l.id] ? '✓ ' : '') + l.name + '</option>').join('') + '</select>' +
      (forcedColor(UI.op) ? '<label>Twój kolor</label><div class="desc">♚ W obronie sycylijskiej grasz czarnymi.</div>' : '<label>Twój kolor</label>' + seg('segColor', [['w', '♔ Białe'], ['b', '♚ Czarne']], UI.color)) +
      '<label>Tryb</label>' + seg('segMode', [['learn', 'Nauka (z podpowiedziami)'], ['test', 'Test']], UI.learn ? 'learn' : 'test') +
      '<div class="row"><button class="btn primary" id="btnStart">▶ Start</button></div>' +
      '<div class="stat">Opanowane warianty: ' + done + '/' + lines.length + (T && T.done ? ' · ostatnio: ' + T.cands[0].l.name : '') + '</div>';
    $('#segOp').onclick = e => { const v = e.target.dataset.v; if (v) { UI.op = v; UI.line = 'all'; startTrainer(); } };
    $('#selLine').onchange = e => { UI.line = e.target.value; startTrainer(); };
    if ($('#segColor')) $('#segColor').onclick = e => { const v = e.target.dataset.v; if (v) { UI.color = v; startTrainer(); } };
    $('#segMode').onclick = e => { const v = e.target.dataset.v; if (v) { UI.learn = v === 'learn'; startTrainer(); } };
    $('#btnStart').onclick = startTrainer;
  } else if (mode === 'puzzle') {
    const list = allPuzzles().filter(p => UI.pop === 'all' || p.op === UI.pop);
    const solved = allPuzzles().filter(p => store.puzzles[p.id]).length;
    el.innerHTML =
      '<label>Filtr</label>' + seg('segPop', [['all', 'Wszystkie'], ['italian', 'Gra włoska'], ['sicilian', 'Sycylijska']].concat(CUSTOM.length ? [['custom', 'Z moich partii']] : []), UI.pop) +
      '<div class="plist">' + list.map(p => '<div class="pitem' + (P && P.p.id === p.id ? ' on' : '') + '" data-id="' + esc(p.id) + '"><span>' + (store.puzzles[p.id] ? '✓ ' : '') + esc(p.title) + '</span><span class="tag ' + (store.puzzles[p.id] ? 'ok' : '') + '">' + esc(p.level) + '</span></div>').join('') + '</div>' +
      '<div class="row"><button class="btn primary" id="btnNext">Następne puzzle ▶</button></div>' +
      '<div class="stat">Rozwiązane: ' + solved + '/' + allPuzzles().length + '</div>';
    $('#segPop').onclick = e => { const v = e.target.dataset.v; if (v) { UI.pop = v; renderPanel(); } };
    el.querySelectorAll('.pitem').forEach(d => d.onclick = () => startPuzzle(allPuzzles().find(p => p.id === d.dataset.id)));
    $('#btnNext').onclick = () => {
      const pool = allPuzzles().filter(p => UI.pop === 'all' || p.op === UI.pop);
      const unsolved = pool.filter(p => !store.puzzles[p.id] && (!P || p.id !== P.p.id));
      const src = unsolved.length ? unsolved : pool;
      startPuzzle(src[Math.floor(Math.random() * src.length)]);
    };
  } else if (mode === 'analyze' && A.result) {
    const r = A.result, h = r.headers;
    const rows = Object.entries(AnalysisCore.CLASSES).filter(([k]) => k !== 'forced' || r.counts.w[k] || r.counts.b[k]).map(([k, c]) => {
      const cw = r.counts.w[k] || 0, cb = r.counts.b[k] || 0;
      return '<div class="an-row"><span class="cnt">' + cw + '</span><span class="lbl"><span class="an-cls-pill" style="background:' + c.color + '">' + esc(c.sym) + '</span>' + esc(c.name) + '</span><span class="cnt">' + cb + '</span></div>';
    }).join('');
    const ph = r.phaseSummary;
    const fmtPh = v => v === null ? '—' : v.toFixed(0) + '%';
    const phasesHtml = ph ?
      '<div class="an-phases">' +
        '<div><span>' + fmtPh(ph.w.opening) + '</span><small>Otwarcie</small><span>' + fmtPh(ph.b.opening) + '</span></div>' +
        '<div><span>' + fmtPh(ph.w.middlegame) + '</span><small>Środkowa</small><span>' + fmtPh(ph.b.middlegame) + '</span></div>' +
        '<div><span>' + fmtPh(ph.w.endgame) + '</span><small>Końcówka</small><span>' + fmtPh(ph.b.endgame) + '</span></div>' +
      '</div>' : '';
    el.innerHTML =
      '<div class="an-players">' +
        '<div class="an-pl"><span>♔</span><span class="nm">' + esc(h.White || 'Białe') + '</span>' + (h.WhiteElo ? '<span class="an-elo">(' + esc(h.WhiteElo) + ')</span>' : '') + '</div>' +
        '<span class="an-res">' + esc(h.Result || '*') + '</span>' +
        '<div class="an-pl"><span>♚</span><span class="nm">' + esc(h.Black || 'Czarne') + '</span>' + (h.BlackElo ? '<span class="an-elo">(' + esc(h.BlackElo) + ')</span>' : '') + '</div>' +
      '</div>' +
      (r.opening ? '<div class="an-op">📖 ' + esc(r.opening.op + ': ' + r.opening.name) + '</div>' : '') +
      '<div class="an-acc">' +
        '<div class="acc-box w"><small>Dokładność białych</small><b>' + r.accuracy.w.toFixed(1) + '%</b></div>' +
        '<div class="acc-box b"><small>Dokładność czarnych</small><b>' + r.accuracy.b.toFixed(1) + '%</b></div>' +
      '</div>' +
      phasesHtml +
      '<svg id="eval-chart" viewBox="0 0 400 96" preserveAspectRatio="none"></svg>' +
      '<div class="an-table">' + rows + '</div>';
    renderEvalChart();
    $('#eval-chart').onclick = e => {
      const rect = e.currentTarget.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / (rect.width || 1)));
      goToPly(Math.round(ratio * r.plies.length));
    };
  } else {
    el.innerHTML = '<div class="desc">Wolna plansza do eksperymentów: graj obiema stronami, cofaj ruchy i obserwuj, czy trzymasz się teorii gry włoskiej i obrony sycylijskiej.</div>';
  }
}

/* ---------- start ---------- */
function setMode(m) {
  mode = m; clearTimeout(timer);
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === m));
  const isAn = m === 'analyze', isPr = m === 'profile';
  $('#profile-landing').hidden = true; $('#profile-view').hidden = true;
  ['#btnFirst', '#btnPrev', '#btnNextMv', '#btnLast', '#btnNextErr', '#btnNewAnalyze'].forEach(id => $(id).hidden = !isAn);
  $('#btnUndo').hidden = m !== 'free';
  $('#btnHint').hidden = (m === 'free' || isAn || isPr);
  $('#btnRestart').hidden = isAn || isPr;
  if (isPr) {
    $('#analyze-landing').hidden = true; $('#left').hidden = true; $('#right').hidden = true;
    $('#eval-bar').hidden = true; document.body.classList.remove('has-eval');
    if (PR.result) showProfileView(); else showProfileLanding();
    return;
  }
  if (isAn) {
    if (A.result) showAnalyzeBoard();
    else showAnalyzeLanding();
    return;
  }
  $('#analyze-landing').hidden = true;
  $('#left').hidden = false;
  $('#right').hidden = false;
  $('#eval-bar').hidden = true;
  document.body.classList.remove('has-eval');
  if (m === 'train') startTrainer();
  else if (m === 'puzzle') startPuzzle(P ? P.p : (allPuzzles().find(p => p.id === UI.pid) || PUZZLES[0]));
  else startFree();
}

$('#tabs').onclick = e => { if (e.target.dataset.tab) setMode(e.target.dataset.tab); };
$('#board').onclick = e => { const d = e.target.closest('.sq'); if (d) onSq(+d.dataset.sq); };
$('#moves').onclick = e => {
  if (mode !== 'analyze' || !A.result) return;
  const mv = e.target.closest('[data-ply]');
  if (mv) goToPly(+mv.dataset.ply);
};
$('#btnSound').onclick = () => { muted = !muted; $('#btnSound').textContent = muted ? '🔇 Dźwięk' : '🔊 Dźwięk'; };
$('#btnFlip').onclick = () => { G.orient = G.orient === 'w' ? 'b' : 'w'; render(); };
$('#btnUndo').onclick = () => {
  if (!G.hist.length) return;
  G.s = G.hist.pop().s; G.last = null; G.over = false; G.sel = null; render(); freeStatus();
};
$('#btnHint').onclick = () => mode === 'train' ? trainerHint() : puzzleHint();
$('#btnRestart').onclick = () => mode === 'train' ? startTrainer() : mode === 'puzzle' ? startPuzzle(P.p) : startFree();

/* Profil gracza: zdarzenia */
$('#btnRunProfile').onclick = runProfile;
$('#prInput').addEventListener('keydown', e => { if (e.key === 'Enter') runProfile(); });
$('#btnCancelProfile').onclick = () => { PR.cancelled = true; if (PR.engine) { PR.engine.stop(); PR.engine = null; } };
$('#profile-view').onclick = e => {
  const open = e.target.closest('[data-open]');
  if (open && PR.result) { A.result = PR.result.games[+open.dataset.open].res; A.ply = 0; setMode('analyze'); return; }
  const pz = e.target.closest('[data-pz]');
  if (pz) { const p = CUSTOM.find(x => x.id === pz.dataset.pz); if (p) { UI.pop = 'custom'; P = { p, idx: 0, mistakes: 0, solved: false }; UI.pid = p.id; setMode('puzzle'); } return; }
  if (e.target.closest('#btnPrAllPuzzles')) { UI.pop = 'custom'; P = CUSTOM.length ? { p: CUSTOM[0], idx: 0, mistakes: 0, solved: false } : null; if (P) UI.pid = P.p.id; setMode('puzzle'); return; }
  if (e.target.closest('#btnPrNew')) { PR.result = null; showProfileLanding(); }
};

/* Analiza: zdarzenia */
$('#btnRunAnalyze').onclick = runAnalysis;
$('#btnCancelAnalyze').onclick = () => { A.cancelled = true; if (A.engine) { A.engine.stop(); A.engine = null; } };
$('#btnNewAnalyze').onclick = () => { A.result = null; showAnalyzeLanding(); };
$('#btnFirst').onclick = () => goToPly(0);
$('#btnPrev').onclick = () => goToPly(A.ply - 1);
$('#btnNextMv').onclick = () => goToPly(A.ply + 1);
$('#btnLast').onclick = () => A.result && goToPly(A.result.plies.length);
$('#btnNextErr').onclick = () => {
  if (!A.result) return;
  const bad = new Set(['inaccuracy', 'mistake', 'miss', 'blunder']);
  const idx = A.result.plies.findIndex((p, i) => i + 1 > A.ply && bad.has(p.cls));
  const hit = idx >= 0 ? idx + 1 : A.result.plies.findIndex(p => bad.has(p.cls)) + 1;
  if (hit > 0) goToPly(hit);
  else setMsg('Brak niedokładności ani błędów w tej partii!', 'good');
};
document.querySelectorAll('[data-sample]').forEach(btn => {
  btn.onclick = () => {
    $('#anInput').value = AnalysisCore.SAMPLES[btn.dataset.sample];
    runAnalysis();
  };
});
document.addEventListener('keydown', e => {
  if (mode !== 'analyze' || !A.result || $('#left').hidden) return;
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
  if (e.key === 'ArrowLeft') { e.preventDefault(); goToPly(A.ply - 1); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); goToPly(A.ply + 1); }
  else if (e.key === 'Home') { e.preventDefault(); goToPly(0); }
  else if (e.key === 'End') { e.preventDefault(); goToPly(A.result.plies.length); }
});

setMode(location.hash === '#analyze' ? 'analyze' : location.hash === '#profile' ? 'profile' : 'train');
})();

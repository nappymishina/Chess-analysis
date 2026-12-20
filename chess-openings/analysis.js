'use strict';
/* Model analizy partii wzorowany na Chess.com Game Review (Expected Points / Classification V2 + CAPS2) oraz Stockfish 19 WASM. */
const AnalysisCore = (() => {
  const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  const clean = s => s.replace(/[+#!?]/g, '');

  const CLASSES = {
    brilliant:  { name: 'Genialny',      sym: '!!', color: '#26c2a3' },
    great:      { name: 'Świetny',       sym: '!',  color: '#5c8bb0' },
    best:       { name: 'Najlepszy',     sym: '★',  color: '#81b64c' },
    excellent:  { name: 'Doskonały',     sym: '✓',  color: '#96bc4b' },
    good:       { name: 'Dobry',         sym: '✓',  color: '#96af8b' },
    book:       { name: 'Teoria',        sym: '📖', color: '#a88865' },
    inaccuracy: { name: 'Niedokładność', sym: '?!', color: '#f7c631' },
    mistake:    { name: 'Błąd',          sym: '?',  color: '#e58f2a' },
    miss:       { name: 'Przeoczenie',   sym: '✕',  color: '#ff7769' },
    blunder:    { name: 'Wielki błąd',   sym: '??', color: '#ca3431' },
    forced:     { name: 'Wymuszony',     sym: '□',  color: '#7b8491' }
  };

  /* Dodatkowe popularne linie debiutowe (poza bazą Gra włoska / Sycylijska), żeby rozpoznawać teorię w partiach z Chess.com */
  const EXTRA_BOOK = [
    ['Partia hiszpańska', 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O'],
    ['Obrona rosyjska', 'e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4 d4 d5 Bd3'],
    ['Partia szkocka', 'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Bc5 Be3 Qf6'],
    ['Gambit hetmański', 'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nbd2'],
    ['Gambit hetmański przyjęty', 'd4 d5 c4 dxc4 Nf3 Nf6 e3 e6 Bxc4 c5 O-O'],
    ['Obrona słowiańska', 'd4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5'],
    ['Obrona królewsko-indyjska', 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5'],
    ['Obrona Nimzo-Indian', 'd4 Nf6 c4 e6 Nc3 Bb4 e3 O-O Bd3 d5'],
    ['System londyński', 'd4 d5 Bf4 Nf6 e3 c5 c3 Nc6 Nd2'],
    ['Obrona francuska', 'e4 e6 d4 d5 Nc3 Bb4 e5 c5 a3 Bxc3+ bxc3'],
    ['Obrona Caro-Kann', 'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6'],
    ['Obrona Pirca / Nowoczesna', 'e4 d6 d4 Nf6 Nc3 g6 Nf3 Bg7'],
    ['Obrona skandynawska', 'e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6'],
    ['Partia angielska', 'c4 e5 Nc3 Nf6 Nf3 Nc6 g3 d5 cxd5 Nxd5'],
    ['Atak Nimzowitscha–Larsena', 'b3 d5 Bb2 Nf6 e3 e6 Nf3 Be7']
  ].map(([name, mv]) => ({ l: { op: 'other', name }, mv: mv.split(' ') }));

  const SAMPLES = {
    italian: `[Event "Przykład: Gra włoska"]
[Site "Chess.com"]
[White "Gracz_Białe"]
[Black "Gracz_Czarne"]
[WhiteElo "1420"]
[BlackElo "1395"]
[Result "1-0"]
[ECO "C50"]

1. e4 e5 2. Nf3 d6 3. Bc4 Bg4 4. Nc3 g6 5. Nxe5 Bxd1 6. Bxf7+ Ke7 7. Nd5# 1-0`,
    sicilian: `[Event "Przykład: Obrona sycylijska"]
[Site "Chess.com"]
[White "Atak_Angielski"]
[Black "Najdorf_PL"]
[WhiteElo "1780"]
[BlackElo "1810"]
[Result "0-1"]
[ECO "B90"]

1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. Be3 e5 7. Nb3 Be6 8. f3 Be7 9. Qd2 O-O 10. O-O-O Nbd7 11. g4 b5 12. g5 b4 13. Ne2 Ne8 14. f4 a5 15. f5 a4 16. fxe6 axb3 17. exf7+ Rxf7 18. cxb3 Rxa2 0-1`
  };

  /* ---------- link / PGN ---------- */
  function looksLikePGN(t) { return /\[\s*(Event|White|Site)\s+"/.test(t) || /(^|\s)1\.\s*[a-hNBRQKO]/.test(t); }

  function parseLink(text) {
    const t = text.trim();
    const m = t.match(/chess\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:analysis\/)?(?:(live|daily)\/(?:game\/)?|(?:game\/(?:(live|daily)\/)?))([a-z0-9-]+)/i);
    if (!m) return null;
    const u = t.match(/[?&]username=([^&#\s]+)/i);
    return { type: (m[1] || m[2] || 'live').toLowerCase(), id: m[3], username: u ? decodeURIComponent(u[1]) : '' };
  }

  async function getJSON(url) {
    let r;
    try { r = await fetch(url); }
    catch (e) { throw new Error('Nie udało się połączyć z api.chess.com (brak internetu lub blokada przeglądarki). Wklej PGN partii zamiast linku.'); }
    if (r.status === 404) throw new Error('Nie znaleziono użytkownika lub danych (HTTP 404). Sprawdź pisownię nicku.');
    if (r.status === 429) throw new Error('Zbyt wiele zapytań do api.chess.com (HTTP 429). Odczekaj kilkanaście sekund albo wklej PGN.');
    if (!r.ok) throw new Error('api.chess.com zwróciło błąd HTTP ' + r.status + '. Wklej PGN partii zamiast linku.');
    return r.json();
  }

  async function fetchGame(link, username, onProgress) {
    const user = (username || link.username || '').trim();
    if (!user) throw new Error('Publiczne API chess.com wymaga nicku jednego z graczy tej partii – wpisz go poniżej (albo wklej PGN).');
    const u = encodeURIComponent(user.toLowerCase());
    if (onProgress) onProgress('Pobieram listę archiwów gracza ' + user + '…');
    const arch = (await getJSON('https://api.chess.com/pub/player/' + u + '/games/archives')).archives || [];
    for (let i = arch.length - 1, tried = 0; i >= 0 && tried < 72; i--, tried++) {
      const label = arch[i].split('/').slice(-2).join('-');
      if (onProgress) onProgress('Szukam partii #' + link.id + ' w archiwum ' + label + '…');
      const data = await getJSON(arch[i]);
      const g = (data.games || []).find(x =>
        (x.url && x.url.replace(/\/+$/, '').split('?')[0].split('/').pop() === link.id) ||
        (x.pgn && x.pgn.includes(link.id))
      );
      if (g && g.pgn) return g.pgn;
    }
    throw new Error('Nie znaleziono partii #' + link.id + ' w archiwach gracza ' + user + '. Sprawdź nick albo wklej PGN.');
  }

  function parsePGN(text) {
    const headers = {};
    const lines = text.replace(/\r/g, '').split('\n');
    const body = [];
    for (const ln of lines) {
      const h = ln.match(/^\s*\[(\w+)\s+"((?:[^"\\]|\\.)*)"\]\s*$/);
      if (h) headers[h[1]] = h[2];
      else body.push(ln);
    }
    if (headers.Variant && !/^(standard|chess)$/i.test(headers.Variant)) throw new Error('Warianty szachów (' + headers.Variant + ') nie są obsługiwane.');
    if (headers.SetUp === '1' || (headers.FEN && headers.FEN.split(' ')[0] !== Chess.START.split(' ')[0]))
      throw new Error('Partie z pozycji niestandardowej (FEN / Chess960) nie są obsługiwane.');
    let mt = body.join('\n').replace(/\{[^}]*\}/g, ' ').replace(/;[^\n]*/g, ' ');
    let prev;
    do { prev = mt; mt = mt.replace(/\([^()]*\)/g, ' '); } while (mt !== prev);
    mt = mt.replace(/\$\d+/g, ' ').replace(/1-0|0-1|1\/2-1\/2|\*/g, ' ')
      .replace(/\d+\s*\.(\s*\.\.)?/g, ' ').replace(/0-0-0/g, 'O-O-O').replace(/0-0/g, 'O-O').replace(/e\.p\./g, '');
    const toks = mt.split(/\s+/).filter(Boolean).map(t => t.replace(/^([a-h](?:x[a-h])?[18])([QRBN])([+#!?]*)$/, '$1=$2$3'));
    let s = Chess.fromFEN(Chess.START);
    const plies = [];
    for (let i = 0; i < toks.length; i++) {
      const m = Chess.parse(s, toks[i]);
      if (!m) throw new Error('Nie rozumiem ruchu „' + toks[i] + '” (półruch ' + (i + 1) + '). Czy to na pewno standardowa partia szachowa?');
      const san = Chess.san(s, m), next = Chess.make(s, m);
      plies.push({
        san, uci: Chess.uci(m), m, color: s.turn, sBefore: s, sAfter: next,
        captured: !!(s.b[m.t] || m.k === 'ep'), legalCount: Chess.legal(s).length
      });
      s = next;
    }
    if (!plies.length) throw new Error('Nie znaleziono żadnych ruchów w PGN.');
    // Zegar (Chess.com): [%clk h:mm:ss.s] po każdym ruchu
    const clks = [...body.join('\n').matchAll(/\[%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)\]/g)].map(m => +m[1] * 3600 + +m[2] * 60 + +m[3]);
    if (clks.length === plies.length) plies.forEach((p, i) => { p.clk = clks[i]; });
    const tc = (headers.TimeControl || '').match(/^(\d+)(?:\+(\d+))?$/);
    const timeBase = tc ? +tc[1] : null;
    return { headers, plies, finalState: s, timeBase };
  }

  /* ---------- silnik Stockfish (Web Worker, UCI) ---------- */
  class SF {
    constructor(url) {
      this.w = new Worker(url); this.ls = []; this.mpv = 1;
      this.w.onmessage = e => { const l = typeof e.data === 'string' ? e.data : (e.data && e.data.data); this.ls.slice().forEach(f => f(l)); };
    }
    send(c) { this.w.postMessage(c); }
    wait(re, ms) {
      return new Promise((res, rej) => {
        const t = ms ? setTimeout(() => { this.ls = this.ls.filter(x => x !== f); rej(new Error('Silnik Stockfish nie odpowiada.')); }, ms) : null;
        const f = l => { if (typeof l === 'string' && re.test(l)) { clearTimeout(t); this.ls = this.ls.filter(x => x !== f); res(l); } };
        this.ls.push(f);
      });
    }
    async init() {
      this.send('uci'); await this.wait(/^uciok/, 25000);
      this.send('setoption name MultiPV value 1'); this.send('setoption name Hash value 32');
      this.send('isready'); await this.wait(/^readyok/, 25000);
      this.send('ucinewgame');
    }
    async setMultiPV(n) {
      if (this.mpv === n) return;
      this.mpv = n;
      this.send('setoption name MultiPV value ' + n);
      this.send('isready'); await this.wait(/^readyok/, 10000);
    }
    evaluate(fen, ms) {
      return new Promise(resolve => {
        const lines = {};
        const f = l => {
          if (typeof l !== 'string') return;
          if (l.startsWith('info') && l.includes(' pv ') && !/\b(upperbound|lowerbound)\b/.test(l)) {
            const sc = l.match(/score (cp|mate) (-?\d+)/);
            if (!sc) return;
            const k = +((l.match(/multipv (\d+)/) || [0, 1])[1]);
            const depth = +((l.match(/depth (\d+)/) || [0, 0])[1]);
            lines[k] = { [sc[1]]: +sc[2], pv: l.split(' pv ')[1].trim().split(/\s+/), depth };
          } else if (l.startsWith('bestmove')) {
            this.ls = this.ls.filter(x => x !== f);
            const rawBest = l.split(' ')[1];
            const best = rawBest && rawBest !== '(none)' ? rawBest : null;
            const arr = [];
            for (let k = 1; k <= this.mpv; k++) if (lines[k]) arr.push(lines[k]);
            resolve({ lines: arr, best });
          }
        };
        this.ls.push(f);
        this.send('position fen ' + fen); this.send('go movetime ' + ms);
      });
    }
    stop() { try { this.w.terminate(); } catch (e) {} }
  }

  /* ---------- Expected Points (Model V2 Chess.com) i CAPS2 ---------- */
  function slopeForElo(elo) {
    const e = Math.max(600, Math.min(2800, +elo || 1500));
    return 0.0025 + (e - 600) * (0.0043 - 0.0025) / 2200;
  }
  function expectedPoints(sc, elo) {
    if (!sc) return 0.5;
    if (sc.mate !== undefined) return sc.mate > 0 ? 1 : 0;
    const k = slopeForElo(elo);
    const c = Math.max(-1200, Math.min(1200, sc.cp));
    return 1 / (1 + Math.exp(-k * c));
  }
  const winPct = sc => expectedPoints(sc, 1500) * 100;

  function invertScore(sc) {
    if (!sc) return { cp: 0 };
    if (sc.mate !== undefined) return { mate: sc.mate === 0 ? 0 : -sc.mate };
    return { cp: -sc.cp };
  }
  function fmtEval(sc, turn) {
    if (!sc) return '0.0';
    const sg = turn === 'w' ? 1 : -1;
    if (sc.mate !== undefined) {
      if (sc.mate === 0) return turn === 'w' ? '0-1' : '1-0';
      const v = sc.mate * sg; return (v > 0 ? '#' : '-#') + Math.abs(sc.mate);
    }
    const v = sc.cp * sg / 100; return (v > 0 ? '+' : '') + v.toFixed(1);
  }
  function net(s, color) {
    let t = 0;
    for (const p of s.b) if (p) t += (Chess.isW(p) === (color === 'w') ? 1 : -1) * VAL[p.toLowerCase()];
    return t;
  }
  function nonKingMaterial(s) {
    let t = 0;
    for (const p of s.b) if (p) t += VAL[p.toLowerCase()];
    return t;
  }
  function phaseOf(s, plyIdx) {
    if (nonKingMaterial(s) <= 24) return 'endgame';
    if (plyIdx < 16 && nonKingMaterial(s) >= 58) return 'opening';
    return 'middlegame';
  }

  /* Krzywa punktacji ruchu CAPS2 oparta na stracie Expected Points (0.00 - 1.00) */
  const capsMoveScore = epLoss => Math.max(0, Math.min(100, 102 * Math.exp(-7.5 * epLoss) - 2));

  function calcCAPS2(items) {
    if (!items.length) return 100;
    let wSum = 0, aSum = 0, hSum = 0;
    for (const x of items) {
      wSum += x.w;
      aSum += x.w * x.acc;
      hSum += x.w / Math.max(4, x.acc);
    }
    return 0.65 * (aSum / wSum) + 0.35 * (wSum / hSum);
  }

  function terminalEval(s) {
    const st = Chess.status(s);
    if (st.mate) return { lines: [{ mate: 0 }], best: null, terminal: true };
    if (st.stalemate) return { lines: [{ cp: 0 }], best: null, terminal: true };
    return null;
  }

  function pvToSan(s, ucis, maxLen) {
    const out = [];
    let cur = s;
    for (let i = 0; i < (ucis || []).length && i < (maxLen || 4); i++) {
      const m = Chess.legal(cur).find(x => Chess.uci(x) === ucis[i]);
      if (!m) break;
      out.push(Chess.san(cur, m));
      cur = Chess.make(cur, m);
    }
    return out;
  }

  function fallbackOpening(headers, sansClean) {
    if (headers.ECOUrl) {
      const slug = headers.ECOUrl.replace(/\/+$/, '').split('/').pop().replace(/-/g, ' ');
      if (slug) return { op: headers.ECO || 'Debiut', name: slug };
    }
    if (headers.Opening) return { op: headers.ECO || 'Debiut', name: headers.Opening };
    const s = sansClean.join(' ');
    if (s.startsWith('e4 e5 Nf3 Nc6 Bc4')) return { op: 'Gra włoska', name: 'Wariant poboczny' };
    if (s.startsWith('e4 c5')) return { op: 'Obrona sycylijska', name: 'Wariant poboczny' };
    return null;
  }

  /* Chess.com Brilliant (!!): rzeczywiste, poprawne poświęcenie materiału w pozycji, która nie jest jeszcze całkowicie wygrana. */
  function isBrilliant(P, e0, e1, avgElo) {
    if (P.legalCount < 3 || !e1.lines[0]) return false;
    const bestEP = expectedPoints(e0.lines[0], avgElo);
    const playedEP = 1 - expectedPoints(e1.lines[0], avgElo);
    const epLoss = P.uci === e0.best ? 0 : Math.max(0, bestEP - playedEP);
    const tol = avgElo < 1400 ? 0.02 : 0.008;
    if (epLoss > tol || bestEP >= 0.85 || playedEP < 0.45) return false;
    if (e0.second && bestEP - expectedPoints(e0.second, avgElo) < 0.04) return false;
    const pv = e1.lines[0].pv || [];
    const r1 = pv[0] && Chess.legal(P.sAfter).find(x => Chess.uci(x) === pv[0]);
    if (!r1) return false;
    const s2 = Chess.make(P.sAfter, r1);
    const matBefore = net(P.sBefore, P.color);
    if (matBefore - net(s2, P.color) < 2) return false;
    if (e1.lines[0].mate !== undefined && e1.lines[0].mate < 0) return true;
    const r2 = pv[1] && Chess.legal(s2).find(x => Chess.uci(x) === pv[1]);
    if (!r2) return false;
    const s3 = Chess.make(s2, r2);
    return matBefore - net(s3, P.color) >= 2;
  }

  async function analyzeGame(game, opt) {
    const n = game.plies.length;
    const ev = new Array(n + 1).fill(null);
    const wElo = +game.headers.WhiteElo || 1500;
    const bElo = +game.headers.BlackElo || 1500;
    const avgElo = (wElo + bElo) / 2;

    // Przebieg 1 (MultiPV 1): ocena wszystkich pozycji od końca dla czystego hash table
    await opt.engine.setMultiPV(1);
    for (let i = n; i >= 0; i--) {
      if (opt.cancelled && opt.cancelled()) throw new Error('Analiza przerwana.');
      const s = i < n ? game.plies[i].sBefore : game.finalState;
      const term = terminalEval(s);
      if (term) { ev[i] = term; continue; }
      if (i < n && game.plies[i].legalCount === 1 && ev[i + 1]) {
        const only = Chess.legal(s)[0];
        ev[i] = { lines: [invertScore(ev[i + 1].lines[0])], best: Chess.uci(only), forced: true };
      } else {
        ev[i] = await opt.engine.evaluate(Chess.toFEN(s), opt.ms);
      }
      if (opt.onProgress) opt.onProgress(Math.round(80 * (n + 1 - i) / (n + 1)), 100, 'Analiza pozycji (' + (n + 1 - i) + '/' + (n + 1) + ')');
    }

    // Rozpoznawanie linii teoretycznych (Gra włoska, Sycylijska + główne debiuty Chess.com)
    const sansClean = game.plies.map(p => clean(p.san));
    let bookAlive = true, opening = null;
    const bookNames = new Array(n).fill(null);
    const lineMoves = LINES.map(l => ({ l, mv: l.moves.split(' ').map(clean), primary: true })).concat(EXTRA_BOOK);
    for (let i = 0; i < n && bookAlive; i++) {
      const e0 = ev[i], e1 = ev[i + 1];
      const ep0 = expectedPoints(e0.lines[0], avgElo), ep1 = 1 - expectedPoints(e1.lines[0], avgElo);
      const epLoss = game.plies[i].uci === e0.best ? 0 : Math.max(0, ep0 - ep1);
      const hit = lineMoves.filter(x => x.mv.length > i && x.mv.slice(0, i + 1).every((m, k) => m === sansClean[k]));
      if (hit.length && i < 30 && epLoss <= 0.05) {
        bookNames[i] = hit[0].l.name;
        const sameOp = hit.every(x => x.l.op === hit[0].l.op && (x.l.op !== 'other' || x.l.name === hit[0].l.name));
        if (sameOp) {
          opening = hit[0].primary
            ? { name: hit[0].l.name, op: OPENINGS[hit[0].l.op].name }
            : { name: hit[0].l.name, op: game.headers.ECO || 'Debiut' };
        }
      } else bookAlive = false;
    }

    // Przebieg 2 (MultiPV 2): weryfikacja jedynych ruchów (Świetny !) oraz poświęceń (Genialny !!)
    const candIdx = [];
    for (let i = 0; i < n; i++) {
      const P = game.plies[i], e0 = ev[i], e1 = ev[i + 1];
      const bestEP = expectedPoints(e0.lines[0], avgElo), playedEP = 1 - expectedPoints(e1.lines[0], avgElo);
      const isBest = P.uci === e0.best;
      const epLoss = isBest ? 0 : Math.max(0, bestEP - playedEP);
      if (!bookNames[i] && P.legalCount >= 3 && !e0.terminal && (isBest || epLoss <= 0.02) && bestEP > 0.15 && bestEP < 0.94) {
        candIdx.push(i);
      }
    }
    if (candIdx.length && !opt.fast) {
      await opt.engine.setMultiPV(2);
      const mpvMs = Math.max(120, Math.min(220, opt.ms));
      for (let k = 0; k < candIdx.length; k++) {
        if (opt.cancelled && opt.cancelled()) throw new Error('Analiza przerwana.');
        const i = candIdx[k];
        const res2 = await opt.engine.evaluate(Chess.toFEN(game.plies[i].sBefore), mpvMs);
        if (res2.lines.length >= 2 && res2.best === ev[i].best) ev[i].second = res2.lines[1];
        if (opt.onProgress) opt.onProgress(80 + Math.round(20 * (k + 1) / candIdx.length), 100, 'Weryfikacja kluczowych ruchów (' + (k + 1) + '/' + candIdx.length + ')');
      }
      await opt.engine.setMultiPV(1);
    }

    const winWhite = ev.map((e, i) => {
      const s = i < n ? game.plies[i].sBefore : game.finalState, w = winPct(e.lines[0]);
      return s.turn === 'w' ? w : 100 - w;
    });

    const accs = { w: [], b: [] };
    const phaseAcc = { w: { opening: [], middlegame: [], endgame: [] }, b: { opening: [], middlegame: [], endgame: [] } };
    const counts = { w: {}, b: {} };
    for (const k of Object.keys(CLASSES)) { counts.w[k] = 0; counts.b[k] = 0; }

    game.plies.forEach((P, i) => {
      const e0 = ev[i], e1 = ev[i + 1], best = e0.lines[0];
      const playerElo = P.color === 'w' ? wElo : bElo;
      const bestEP = expectedPoints(best, playerElo);
      const playedEP = 1 - expectedPoints(e1.lines[0], playerElo);
      const isBest = P.uci === e0.best;
      const epLoss = isBest ? 0 : Math.max(0, bestEP - playedEP);
      const loss = epLoss * 100;

      // Oficjalne progi Expected Points Model (Classification V2)
      let cls;
      if (P.legalCount === 1) cls = 'forced';
      else if (isBest || epLoss <= 0.003) cls = 'best';
      else if (epLoss <= 0.02) cls = 'excellent';
      else if (epLoss <= 0.05) cls = 'good';
      else if (epLoss <= 0.10) cls = 'inaccuracy';
      else if (epLoss <= 0.20) cls = 'mistake';
      else cls = 'blunder';

      const missedMate = best.mate !== undefined && best.mate > 0 && best.mate <= 4 &&
        !(e1.lines[0].mate !== undefined && e1.lines[0].mate <= 0);
      if (missedMate && playedEP < 0.85 && P.legalCount > 1) cls = 'blunder';
      else if (missedMate && playedEP < 0.96 && P.legalCount > 1 && !['mistake', 'blunder'].includes(cls)) cls = 'mistake';

      // Przeoczenie (Miss ✕): przeciwnik właśnie popełnił błąd/wielki błąd, a gracz nie wykorzystał okazji
      const prev = i > 0 ? game.plies[i - 1] : null;
      const oppBlundered = prev && (prev.epLoss >= 0.10 || ['mistake', 'blunder', 'miss'].includes(prev.cls));
      if (P.legalCount > 1 && oppBlundered && (epLoss >= 0.10 || missedMate) && playedEP >= 0.44) {
        cls = 'miss';
      }

      const bookName = bookNames[i];
      const recapture = i > 0 && P.captured && game.plies[i - 1].captured &&
        (game.plies[i - 1].m.t === P.m.t || VAL[P.sBefore.b[P.m.t]?.toLowerCase() || 'p'] >= 5);
      const freeHeavy = i > 0 && P.captured && VAL[P.sBefore.b[P.m.t]?.toLowerCase() || 'p'] >= 5 && game.plies[i - 1].epLoss >= 0.15;

      // Świetny (!): jedyny dobry ruch w ostrej pozycji albo dokładne ukaranie błędu rywala
      if (P.legalCount >= 3 && (isBest || epLoss <= 0.003) && !recapture && !freeHeavy && e0.second) {
        const secondEP = expectedPoints(e0.second, playerElo);
        if ((bestEP < 0.92 || secondEP < 0.56) && bestEP - secondEP >= 0.15) cls = 'great';
      }
      if (!recapture && isBrilliant(P, e0, e1, playerElo)) cls = 'brilliant';
      if (bookName && P.legalCount > 1) cls = 'book';

      let bestSan = null;
      if (e0.best) { const bm = Chess.legal(P.sBefore).find(x => Chess.uci(x) === e0.best); if (bm) bestSan = Chess.san(P.sBefore, bm); }
      const pvSan = pvToSan(P.sBefore, best.pv, 5);
      let matLossReply = 0;
      if (e1.best) {
        const rep = Chess.legal(P.sAfter).find(x => Chess.uci(x) === e1.best);
        if (rep) matLossReply = net(P.sAfter, P.color) - net(Chess.make(P.sAfter, rep), P.color);
      }

      const before = fmtEval(best, P.sBefore.turn), after = fmtEval(e1.lines[0], P.sAfter.turn);
      let comment;
      const nm = CLASSES[cls].name;
      if (cls === 'forced') comment = '<b>Wymuszony ruch</b> – jedyne legalne posunięcie w tej pozycji.';
      else if (cls === 'book') comment = 'Ruch teoretyczny – <b>' + bookName + '</b>.';
      else if (cls === 'brilliant') comment = '<b>Genialny!</b> Poświęcenie materiału utrzymujące silną pozycję.';
      else if (cls === 'great') comment = oppBlundered ? '<b>Świetny ruch!</b> Jedyna odpowiedź karząca błąd przeciwnika.' : '<b>Świetny ruch</b> – jedyna droga utrzymująca przewagę.';
      else if (cls === 'best') comment = '<b>Najlepszy ruch</b> według silnika (' + after + ').';
      else if (cls === 'excellent' || cls === 'good') comment = '<b>' + nm + ' ruch.</b>' + (bestSan ? ' Najwyżej oceniane było <b>' + bestSan + '</b>.' : '');
      else if (cls === 'miss') comment = '<b>Przeoczenie.</b> ' + (missedMate ? 'Nie wykorzystano mata w ' + best.mate + '. ' : 'Przeciwnik dał szansę, ale została niewykorzystana. ') +
        (bestSan ? 'Wygrywało / dawało przewagę <b>' + bestSan + '</b>. ' : '') + 'Ocena: ' + before + ' → ' + after + '.';
      else comment = '<b>' + nm + '.</b> ' + (missedMate ? 'Przegapiono mata w ' + best.mate + '. ' : '') +
        (bestSan ? 'Lepsze było <b>' + bestSan + '</b>. ' : '') + 'Ocena: ' + before + ' → ' + after + '.';

      const phase = phaseOf(P.sBefore, i);
      if (P.legalCount > 1) {
        const effLoss = bookName ? 0 : (missedMate ? Math.max(epLoss, playedEP < 0.85 ? 0.28 : 0.15) : epLoss);
        const swing = Math.abs(winWhite[i + 1] - winWhite[i]);
        const w = bookName ? 0.40 : (bestEP >= 0.95 || bestEP <= 0.05) ? 0.35 : (effLoss >= 0.10 || swing >= 12 ? 1.45 : 1.0);
        const entry = { acc: capsMoveScore(effLoss), w };
        accs[P.color].push(entry);
        phaseAcc[P.color][phase].push(entry);
      }
      counts[P.color][cls]++;
      Object.assign(P, {
        cls, loss, epLoss, bestUci: e0.best, bestSan, pvSan, before, after, comment, matLossReply,
        bestMate: best.mate, missedMate,
        bestWin: bestEP * 100, playedWin: playedEP * 100, phase,
        fenAfter: Chess.toFEN(P.sAfter), winWhiteAfter: winWhite[i + 1]
      });
    });

    if (!opening) opening = fallbackOpening(game.headers, sansClean);
    const phaseSummary = {
      w: { opening: phaseAcc.w.opening.length ? calcCAPS2(phaseAcc.w.opening) : null, middlegame: phaseAcc.w.middlegame.length ? calcCAPS2(phaseAcc.w.middlegame) : null, endgame: phaseAcc.w.endgame.length ? calcCAPS2(phaseAcc.w.endgame) : null },
      b: { opening: phaseAcc.b.opening.length ? calcCAPS2(phaseAcc.b.opening) : null, middlegame: phaseAcc.b.middlegame.length ? calcCAPS2(phaseAcc.b.middlegame) : null, endgame: phaseAcc.b.endgame.length ? calcCAPS2(phaseAcc.b.endgame) : null }
    };
    return {
      headers: game.headers, plies: game.plies, winWhite,
      evalText: ev.map((e, i) => fmtEval(e.lines[0], (i < n ? game.plies[i].sBefore : game.finalState).turn)),
      accuracy: { w: calcCAPS2(accs.w), b: calcCAPS2(accs.b) }, phaseSummary, counts, opening, timeBase: game.timeBase
    };
  }

  return { CLASSES, SAMPLES, parseLink, looksLikePGN, fetchGame, getJSON, parsePGN, SF, analyzeGame, fmtEval };
})();

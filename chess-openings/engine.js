'use strict';
/* Minimalny silnik szachowy: legalne ruchy, roszady, bicie w przelocie, promocja, SAN. */
const Chess = (() => {
  const FILES = 'abcdefgh';
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const KN = [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
  const KG = [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]];
  const DG = [[-1,-1],[-1,1],[1,-1],[1,1]];
  const OR = [[-1,0],[1,0],[0,-1],[0,1]];
  const isW = p => p < 'a';
  const inb = (r, c) => r >= 0 && r < 8 && c >= 0 && c < 8;
  const sqName = i => FILES[i & 7] + (8 - (i >> 3));
  const sqIdx = n => (8 - +n[1]) * 8 + FILES.indexOf(n[0]);

  function fromFEN(fen) {
    const [pl, t, c, e, h, f] = fen.split(' ');
    const b = [];
    for (const ch of pl) {
      if (ch === '/') continue;
      if (ch >= '1' && ch <= '8') for (let i = 0; i < +ch; i++) b.push(null);
      else b.push(ch);
    }
    return { b, turn: t, c: c === '-' ? '' : c, ep: e === '-' ? -1 : sqIdx(e), half: +h || 0, full: +f || 1 };
  }

  function attacked(b, sq, byW) {
    const r = sq >> 3, c = sq & 7;
    const P = byW ? 'P' : 'p', N = byW ? 'N' : 'n', K = byW ? 'K' : 'k';
    const B = byW ? 'B' : 'b', R = byW ? 'R' : 'r', Q = byW ? 'Q' : 'q';
    const pr = byW ? r + 1 : r - 1;
    for (const dc of [-1, 1]) if (inb(pr, c + dc) && b[pr * 8 + c + dc] === P) return true;
    for (const [dr, dc] of KN) if (inb(r + dr, c + dc) && b[(r + dr) * 8 + c + dc] === N) return true;
    for (const [dr, dc] of KG) if (inb(r + dr, c + dc) && b[(r + dr) * 8 + c + dc] === K) return true;
    for (const [dr, dc] of DG) {
      let rr = r + dr, cc = c + dc;
      while (inb(rr, cc)) {
        const p = b[rr * 8 + cc];
        if (p) { if (p === B || p === Q) return true; break; }
        rr += dr; cc += dc;
      }
    }
    for (const [dr, dc] of OR) {
      let rr = r + dr, cc = c + dc;
      while (inb(rr, cc)) {
        const p = b[rr * 8 + cc];
        if (p) { if (p === R || p === Q) return true; break; }
        rr += dr; cc += dc;
      }
    }
    return false;
  }

  function pseudo(s) {
    const out = [], b = s.b, w = s.turn === 'w';
    const add = (f, t, k, p) => out.push({ f, t, k, p });
    for (let i = 0; i < 64; i++) {
      const p = b[i];
      if (!p || isW(p) !== w) continue;
      const T = p.toUpperCase(), r = i >> 3, c = i & 7;
      if (T === 'P') {
        const dir = w ? -1 : 1, start = w ? 6 : 1, last = w ? 0 : 7;
        const push = (t, k) => {
          if ((t >> 3) === last) for (const q of 'qrbn') add(i, t, k, q);
          else add(i, t, k);
        };
        const r1 = r + dir;
        if (inb(r1, c) && !b[r1 * 8 + c]) {
          push(r1 * 8 + c);
          if (r === start && !b[(r + 2 * dir) * 8 + c]) add(i, (r + 2 * dir) * 8 + c, 'dp');
        }
        for (const dc of [-1, 1]) {
          if (!inb(r1, c + dc)) continue;
          const t = r1 * 8 + c + dc, tp = b[t];
          if (tp && isW(tp) !== w) push(t);
          else if (!tp && t === s.ep) add(i, t, 'ep');
        }
      } else if (T === 'N' || T === 'K') {
        for (const [dr, dc] of (T === 'N' ? KN : KG)) {
          if (!inb(r + dr, c + dc)) continue;
          const t = (r + dr) * 8 + c + dc, tp = b[t];
          if (!tp || isW(tp) !== w) add(i, t);
        }
        if (T === 'K') {
          const base = w ? 60 : 4, rk = w ? 'R' : 'r';
          if (i === base && !attacked(b, base, !w)) {
            if (s.c.includes(w ? 'K' : 'k') && !b[base + 1] && !b[base + 2] && b[base + 3] === rk &&
                !attacked(b, base + 1, !w) && !attacked(b, base + 2, !w)) add(i, base + 2, 'cs');
            if (s.c.includes(w ? 'Q' : 'q') && !b[base - 1] && !b[base - 2] && !b[base - 3] && b[base - 4] === rk &&
                !attacked(b, base - 1, !w) && !attacked(b, base - 2, !w)) add(i, base - 2, 'cl');
          }
        }
      } else {
        const dirs = T === 'B' ? DG : T === 'R' ? OR : DG.concat(OR);
        for (const [dr, dc] of dirs) {
          let rr = r + dr, cc = c + dc;
          while (inb(rr, cc)) {
            const t = rr * 8 + cc, tp = b[t];
            if (!tp) add(i, t);
            else { if (isW(tp) !== w) add(i, t); break; }
            rr += dr; cc += dc;
          }
        }
      }
    }
    return out;
  }

  function make(s, m) {
    const b = s.b.slice(), p = b[m.f], w = isW(p);
    let cap = b[m.t];
    b[m.t] = p; b[m.f] = null;
    let ep = -1;
    if (m.k === 'ep') { b[m.t + (w ? 8 : -8)] = null; cap = 'x'; }
    if (p === 'P' || p === 'p') {
      if (m.k === 'dp') ep = (m.f + m.t) / 2;
      if (m.p) b[m.t] = w ? m.p.toUpperCase() : m.p;
    }
    if (m.k === 'cs') { b[m.t - 1] = b[m.t + 1]; b[m.t + 1] = null; }
    if (m.k === 'cl') { b[m.t + 1] = b[m.t - 2]; b[m.t - 2] = null; }
    let c = s.c;
    const strip = x => { c = c.split('').filter(ch => !x.includes(ch)).join(''); };
    if (p === 'K') strip('KQ');
    if (p === 'k') strip('kq');
    const rights = { 63: 'K', 56: 'Q', 7: 'k', 0: 'q' };
    if (rights[m.f]) strip(rights[m.f]);
    if (rights[m.t]) strip(rights[m.t]);
    return { b, turn: w ? 'b' : 'w', c, ep, half: (cap || p === 'P' || p === 'p') ? 0 : s.half + 1, full: s.full + (w ? 0 : 1) };
  }

  const inCheck = s => {
    const w = s.turn === 'w';
    return attacked(s.b, s.b.indexOf(w ? 'K' : 'k'), !w);
  };

  function legal(s) {
    const w = s.turn === 'w';
    return pseudo(s).filter(m => {
      const n = make(s, m);
      return !attacked(n.b, n.b.indexOf(w ? 'K' : 'k'), !w);
    });
  }

  function san(s, m, L) {
    L = L || legal(s);
    const p = s.b[m.f], T = p.toUpperCase();
    let out;
    if (m.k === 'cs') out = 'O-O';
    else if (m.k === 'cl') out = 'O-O-O';
    else {
      const cap = s.b[m.t] || m.k === 'ep';
      if (T === 'P') out = (cap ? FILES[m.f & 7] + 'x' : '') + sqName(m.t) + (m.p ? '=' + m.p.toUpperCase() : '');
      else {
        out = T;
        const others = L.filter(o => !(o.f === m.f && o.p === m.p) && s.b[o.f] === p && o.t === m.t);
        if (others.length) {
          const sameFile = others.some(o => (o.f & 7) === (m.f & 7));
          const sameRank = others.some(o => (o.f >> 3) === (m.f >> 3));
          if (!sameFile) out += FILES[m.f & 7];
          else if (!sameRank) out += 8 - (m.f >> 3);
          else out += sqName(m.f);
        }
        out += (cap ? 'x' : '') + sqName(m.t);
      }
    }
    const n = make(s, m);
    if (inCheck(n)) out += legal(n).length ? '+' : '#';
    return out;
  }

  function parse(s, text) {
    const want = text.replace(/[+#!?]/g, '');
    const L = legal(s);
    for (const m of L) if (san(s, m, L).replace(/[+#]/g, '') === want) return m;
    return null;
  }

  function status(s) {
    const n = legal(s).length, chk = inCheck(s);
    return { check: chk, mate: chk && n === 0, stalemate: !chk && n === 0 };
  }

  function perft(s, d) {
    if (d === 0) return 1;
    let n = 0;
    for (const m of legal(s)) n += d === 1 ? 1 : perft(make(s, m), d - 1);
    return n;
  }

  function toFEN(s) {
    let out = '';
    for (let r = 0; r < 8; r++) {
      let e = 0;
      for (let c = 0; c < 8; c++) {
        const p = s.b[r * 8 + c];
        if (!p) e++; else { if (e) { out += e; e = 0; } out += p; }
      }
      if (e) out += e;
      if (r < 7) out += '/';
    }
    return out + ' ' + s.turn + ' ' + (s.c || '-') + ' ' + (s.ep >= 0 ? sqName(s.ep) : '-') + ' ' + s.half + ' ' + s.full;
  }
  const uci = m => sqName(m.f) + sqName(m.t) + (m.p || '');

  return { toFEN, uci, START, fromFEN, legal, make, san, parse, status, inCheck, perft, sqName, sqIdx, isW };
})();

'use strict';
/* Analiza profilu gracza Chess.com: pobranie ostatnich partii -> analiza Stockfish -> raport słowny + puzzle z błędów. */
const ProfileCore = (() => {
  const SERIOUS = ['blunder', 'mistake', 'miss'];
  const ERRORS = ['blunder', 'mistake', 'miss', 'inaccuracy'];
  const PIECE_PL = { N: 'skoczkiem', B: 'gońcem', R: 'wieżą', Q: 'hetmanem', K: 'królem' };
  const PHASE_PL = { opening: 'otwarciu', middlegame: 'grze środkowej', endgame: 'końcówce' };
  const PHASE_NOM = { opening: 'otwarcie', middlegame: 'gra środkowa', endgame: 'końcówka' };
  const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
  const f0 = v => Math.round(v);
  const f1 = v => (Math.round(v * 10) / 10).toFixed(1);

  /* ---------- wejście: link profilu / nick / lista partii ---------- */
  function parseProfileInput(text) {
    const t = (text || '').trim();
    const m = t.match(/chess\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?member\/([A-Za-z0-9_-]+)/i);
    if (m) return m[1];
    if (/^[A-Za-z0-9_-]{3,25}$/.test(t)) return t;
    return null;
  }

  function splitInput(text) {
    const parts = (text || '').split(/(?=\[Event\s+")/);
    const pgns = [], linkText = [];
    for (const p of parts) {
      if (/^\[Event\s+"/.test(p) && /\n\s*1\.\s*\S/.test(p)) pgns.push(p.trim());
      else linkText.push(p);
    }
    const links = (linkText.join('\n').match(/https?:\/\/[^\s"'<>]*chess\.com\/[^\s"'<>]+/gi) || [])
      .map(u => AnalysisCore.parseLink(u)).filter(Boolean);
    const seen = new Set();
    return { pgns, links: links.filter(l => !seen.has(l.id) && seen.add(l.id)) };
  }

  function inferUser(pgnList) {
    const cnt = {};
    for (const pgn of pgnList) {
      for (const k of ['White', 'Black']) {
        const m = pgn.match(new RegExp('\\[' + k + '\\s+"([^"]+)"\\]'));
        if (m) cnt[m[1]] = (cnt[m[1]] || 0) + 1;
      }
    }
    const best = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0];
    return best && best[1] >= Math.max(2, pgnList.length * 0.6) ? best[0] : null;
  }

  /* ---------- pobieranie z publicznego API ---------- */
  async function fetchPlayer(user) {
    return AnalysisCore.getJSON('https://api.chess.com/pub/player/' + encodeURIComponent(user.toLowerCase()));
  }

  async function fetchRecentGames(user, count, onProgress) {
    const u = encodeURIComponent(user.toLowerCase());
    if (onProgress) onProgress('Pobieram listę archiwów gracza ' + user + '…');
    const arch = (await AnalysisCore.getJSON('https://api.chess.com/pub/player/' + u + '/games/archives')).archives || [];
    if (!arch.length) throw new Error('Gracz ' + user + ' nie ma żadnych partii w archiwum.');
    const out = [];
    const wantFetch = count + 10;
    for (let i = arch.length - 1, tried = 0; i >= 0 && out.length < wantFetch && tried < 12; i--, tried++) {
      if (onProgress) onProgress('Pobieram partie z archiwum ' + arch[i].split('/').slice(-2).join('-') + '…');
      const data = await AnalysisCore.getJSON(arch[i]);
      const gs = (data.games || []).filter(g => g.pgn && (!g.rules || g.rules === 'chess'));
      for (let k = gs.length - 1; k >= 0 && out.length < wantFetch; k--) out.push({ pgn: gs[k].pgn, url: gs[k].url });
    }
    if (!out.length) throw new Error('Nie znaleziono standardowych partii szachowych tego gracza.');
    return out;
  }

  async function resolveLinks(links, user, onProgress) {
    const uName = (user || (links.find(l => l.username) || {}).username || '').trim();
    if (!uName) throw new Error('Do pobrania partii z linków potrzebny jest nick gracza (wpisz go powyżej) – albo wklej tutaj zapisy PGN.');
    const u = encodeURIComponent(uName.toLowerCase());
    const arch = (await AnalysisCore.getJSON('https://api.chess.com/pub/player/' + u + '/games/archives')).archives || [];
    const want = new Map(links.map(l => [l.id, null]));
    for (let i = arch.length - 1, tried = 0; i >= 0 && tried < 72 && [...want.values()].some(v => v === null); i--, tried++) {
      if (onProgress) onProgress('Szukam partii w archiwum ' + arch[i].split('/').slice(-2).join('-') + '…');
      const data = await AnalysisCore.getJSON(arch[i]);
      for (const g of data.games || []) {
        const id = g.url && g.url.replace(/\/+$/, '').split('?')[0].split('/').pop();
        if (want.has(id) && g.pgn && want.get(id) === null) want.set(id, { pgn: g.pgn, url: g.url });
      }
    }
    const found = links.map(l => want.get(l.id)).filter(Boolean);
    return { found, missing: links.length - found.length };
  }

  /* ---------- analiza partii gracza ---------- */
  const outcomeOf = (result, color) => {
    if (result === '1/2-1/2') return 'draw';
    if (result === '1-0') return color === 'w' ? 'win' : 'loss';
    if (result === '0-1') return color === 'b' ? 'win' : 'loss';
    return 'unknown';
  };

  async function analyzeProfile(items, user, opt) {
    const games = [], skipped = [];
    const targetCount = opt.count || items.length;
    let u = user;
    if (!u) u = inferUser(items.map(x => x.pgn));
    if (!u) throw new Error('Nie udało się ustalić, którym graczem jesteś – wpisz nick w polu powyżej.');
    for (let i = 0; i < items.length && games.length < targetCount; i++) {
      if (opt.cancelled && opt.cancelled()) throw new Error('Analiza przerwana.');
      let game;
      try { game = AnalysisCore.parsePGN(items[i].pgn); }
      catch (e) { skipped.push((i + 1) + ': ' + e.message); continue; }
      const h = game.headers;
      let color = null;
      if ((h.White || '').toLowerCase() === u.toLowerCase()) color = 'w';
      else if ((h.Black || '').toLowerCase() === u.toLowerCase()) color = 'b';
      if (!color) { skipped.push((i + 1) + ': w tej partii nie gra ' + u); continue; }
      if (game.plies.length < 8) { skipped.push((i + 1) + ': partia zbyt krótka (' + game.plies.length + ' półruchów)'); continue; }
      const estTotal = Math.min(targetCount, items.length);
      const res = await AnalysisCore.analyzeGame(game, {
        engine: opt.engine, ms: opt.ms, fast: true, cancelled: opt.cancelled,
        onProgress: (pct) => opt.onProgress && opt.onProgress(games.length, estTotal, pct)
      });
      const pid = (items[i].url || '').replace(/\/+$/, '').split('/').pop() || ('g' + i + '-' + Date.now());
      games.push({
        id: pid, url: items[i].url || '', res, color, user: u,
        opp: color === 'w' ? h.Black : h.White, oppElo: color === 'w' ? h.BlackElo : h.WhiteElo,
        myElo: color === 'w' ? h.WhiteElo : h.BlackElo,
        outcome: outcomeOf(h.Result, color), date: h.Date || '', tc: h.TimeControl || ''
      });
      if (opt.onProgress) opt.onProgress(games.length, estTotal, 0);
    }
    if (!games.length) throw new Error('Żadna z partii nie nadawała się do analizy.' + (skipped.length ? ' (' + skipped[0] + ')' : ''));
    return { user: u, games, skipped, report: buildReport(u, games), puzzles: buildPuzzles(u, games) };
  }

  /* ---------- statystyki i raport słowny ---------- */
  function gameStats(g) {
    const c = g.color, res = g.res;
    const mine = res.plies.filter(p => p.color === c);
    const played = mine.filter(p => p.cls !== 'forced');
    const real = played.filter(p => p.cls !== 'book');
    const cnt = k => mine.filter(p => p.cls === k).length;
    const base = res.timeBase, thr = base && base >= 60 ? Math.max(10, base * 0.1) : null;
    const inTT = p => thr !== null && p.clk !== undefined && p.clk < thr;
    const errs = mine.filter(p => ERRORS.includes(p.cls));
    const serious = mine.filter(p => SERIOUS.includes(p.cls));
    // najwyższa i najniższa szansa gracza w trakcie partii
    const myWin = res.winWhite.map(w => c === 'w' ? w : 100 - w);
    return {
      mine, played, real, errs, serious, inTT,
      acc: res.accuracy[c], blunders: cnt('blunder'), mistakes: cnt('mistake'), inaccuracies: cnt('inaccuracy'),
      misses: cnt('miss'), brilliant: cnt('brilliant'), great: cnt('great'), book: cnt('book'),
      maxWin: Math.max(...myWin), minWin: Math.min(...myWin),
      thrown: mine.filter(p => p.bestWin >= 65 && p.playedWin < 45 && p.cls !== 'book').length,
      ttMoves: mine.filter(inTT).length, ttErrs: errs.filter(inTT).length,
      phase: res.phaseSummary[c], opening: res.opening
    };
  }

  function openingLabel(g, st) {
    if (st.opening && st.opening.name) return st.opening.name;
    const u = g.res.headers.ECOUrl;
    if (u) return u.replace(/\/+$/, '').split('/').pop().replace(/-/g, ' ').replace(/\s+\d+\..*$/, '');
    return 'Nieokreślony debiut';
  }

  function buildReport(user, games) {
    const n = games.length;
    const S = games.map(g => ({ g, st: gameStats(g) }));
    const sum = k => S.reduce((a, x) => a + x.st[k], 0);
    const realMoves = S.reduce((a, x) => a + x.st.real.length, 0) || 1;
    const per100 = v => v / realMoves * 100;
    const rec = { win: 0, draw: 0, loss: 0 };
    games.forEach(g => { if (rec[g.outcome] !== undefined) rec[g.outcome]++; });
    const acc = avg(S.map(x => x.st.acc));
    const accW = avg(S.filter(x => x.g.color === 'w').map(x => x.st.acc));
    const accB = avg(S.filter(x => x.g.color === 'b').map(x => x.st.acc));
    const nW = S.filter(x => x.g.color === 'w').length, nB = n - nW;

    // fazy
    const phaseAcc = {}, phaseErr = {};
    for (const ph of ['opening', 'middlegame', 'endgame']) {
      phaseAcc[ph] = avg(S.map(x => x.st.phase[ph]).filter(v => v !== null && v !== undefined));
      const mv = S.reduce((a, x) => a + x.st.real.filter(p => p.phase === ph).length, 0);
      const er = S.reduce((a, x) => a + x.st.mine.filter(p => p.phase === ph && SERIOUS.includes(p.cls)).length, 0);
      phaseErr[ph] = mv >= 15 ? er / mv * 100 : null;
    }

    // typy błędów (tylko poważne: błąd / wielki błąd / przeoczenie)
    const types = { hang: 0, tactic: 0, positional: 0 };
    S.forEach(x => x.st.serious.forEach(p => {
      if (p.matLossReply >= 2 && p.cls !== 'miss') types.hang++;
      else if (p.bestSan && /[x+#]/.test(p.bestSan)) types.tactic++;
      else types.positional++;
    }));
    const seriousTotal = types.hang + types.tactic + types.positional;

    // debiuty
    const ops = {};
    S.forEach(x => {
      const key = openingLabel(x.g, x.st) + ' (' + (x.g.color === 'w' ? 'białe' : 'czarne') + ')';
      const o = ops[key] || (ops[key] = { name: key, n: 0, pts: 0, acc: [], book: [] });
      o.n++; o.pts += x.g.outcome === 'win' ? 1 : x.g.outcome === 'draw' ? 0.5 : 0;
      if (x.st.phase.opening !== null && x.st.phase.opening !== undefined) o.acc.push(x.st.phase.opening);
      o.book.push(x.st.book);
    });
    const openings = Object.values(ops).sort((a, b) => b.n - a.n);

    // konwersja przewag / powroty
    const hadWin = S.filter(x => x.st.maxWin >= 80);
    const converted = hadWin.filter(x => x.g.outcome === 'win').length;
    const hadLost = S.filter(x => x.st.minWin <= 20);
    const comebacks = hadLost.filter(x => x.g.outcome === 'win' || x.g.outcome === 'draw').length;
    const thrown = sum('thrown');

    // zegar
    const ttMoves = sum('ttMoves'), ttErrs = sum('ttErrs');
    const errTotal = S.reduce((a, x) => a + x.st.errs.length, 0);
    const hasClock = S.some(x => x.g.res.plies.some(p => p.clk !== undefined));
    const earlyLosses = S.filter(x => x.g.outcome === 'loss' && x.g.res.plies.length <= 40).length;
    const avgBook = avg(S.map(x => x.st.book)) || 0;

    const strengths = [], weaknesses = [];
    const addS = (sev, t, d) => strengths.push({ sev, t, d });
    const addW = (sev, t, d) => weaknesses.push({ sev, t, d });
    const bl = per100(sum('blunders')), mi = per100(sum('mistakes')), ms = per100(sum('misses')), ia = per100(sum('inaccuracies'));

    // --- mocne strony ---
    if (acc >= 85) addS(9, 'Bardzo wysoka dokładność', 'Średnia dokładność ' + f1(acc) + '% – grasz bardzo czysto i rzadko oddajesz przewagę.');
    else if (acc >= 75) addS(6, 'Solidna dokładność', 'Średnia dokładność ' + f1(acc) + '% w ' + n + ' partiach – większość ruchów jest bliska najlepszym.');
    if (bl <= 0.8 && realMoves >= 80) addS(8, 'Rzadkie wielkie błędy', 'Tylko ' + f1(bl) + ' wielkiego błędu na 100 ruchów – dobrze pilnujesz bezpieczeństwa swoich figur.');
    const phs = Object.entries(phaseAcc).filter(([, v]) => v !== null).sort((a, b) => b[1] - a[1]);
    if (phs.length >= 2 && phs[0][1] >= 75 && phs[0][1] - phs[phs.length - 1][1] >= 6)
      addS(7, 'Najmocniejsza faza: ' + PHASE_NOM[phs[0][0]], 'W ' + PHASE_PL[phs[0][0]] + ' osiągasz ' + f0(phs[0][1]) + '% dokładności (najsłabsza faza: ' + f0(phs[phs.length - 1][1]) + '%).');
    openings.filter(o => o.n >= 2 && o.pts / o.n >= 0.66).slice(0, 2).forEach(o =>
      addS(6, 'Dobre wyniki: ' + o.name, 'Wynik ' + f0(o.pts / o.n * 100) + '% w ' + o.n + ' partiach' + (o.acc.length ? ', dokładność w otwarciu ' + f0(avg(o.acc)) + '%' : '') + '.'));
    if (hadWin.length >= 3 && converted / hadWin.length >= 0.8) addS(7, 'Skuteczna konwersja przewagi', 'Wygrałeś ' + converted + ' z ' + hadWin.length + ' partii, w których miałeś wyraźnie wygraną pozycję.');
    if (comebacks >= 1) addS(5, 'Walka do końca', 'W ' + comebacks + ' z ' + hadLost.length + ' partii z przegraną pozycją uratowałeś pół punktu lub całość.');
    if (avgBook >= 7) addS(4, 'Dobra znajomość teorii', 'Średnio ' + f1(avgBook) + ' ruchów z książki debiutowej na partię.');
    const bg = sum('brilliant') + sum('great');
    if (bg >= 1) addS(4, 'Mocne, kluczowe ruchy', 'Zagrałeś ' + sum('brilliant') + ' genialnych i ' + sum('great') + ' świetnych ruchów.');
    if (accW !== null && accB !== null && nW >= 2 && nB >= 2 && Math.abs(accW - accB) >= 8) {
      const hi = accW > accB ? 'białymi' : 'czarnymi';
      addS(4, 'Lepsza gra ' + hi, 'Dokładność ' + hi + ' jest wyższa (' + f0(Math.max(accW, accB)) + '% vs ' + f0(Math.min(accW, accB)) + '%).');
    }
    if (hasClock && ttMoves >= 5 && ttErrs / Math.max(1, ttMoves) <= 0.08) addS(4, 'Spokój w niedoczasie', 'Nawet z mało czasu na zegarze popełniasz niewiele błędów.');

    // --- słabe strony ---
    if (bl >= 2.5) addW(10, 'Częste wielkie błędy', 'Aż ' + f1(bl) + ' wielkiego błędu na 100 ruchów (' + sum('blunders') + ' w ' + n + ' partiach) – to one najczęściej decydują o wyniku.');
    else if (bl >= 1.5) addW(7, 'Zdarzają się wielkie błędy', f1(bl) + ' wielkiego błędu na 100 ruchów (' + sum('blunders') + ' łącznie).');
    if (mi >= 3) addW(7, 'Dużo zwykłych błędów', f1(mi) + ' błędu na 100 ruchów – pozycja często pogarsza się o ok. 10–20% szans.');
    if (ms >= 0.8 || sum('misses') >= Math.max(2, n * 0.4)) addW(8, 'Przeoczone okazje', sum('misses') + ' razy nie wykorzystałeś błędu przeciwnika – po jego pomyłce graj uważniej i szukaj wymuszających ruchów (szachy, bicia, groźby).');
    if (seriousTotal >= 4 && types.hang / seriousTotal >= 0.35) addW(9, 'Podstawianie materiału', types.hang + ' z ' + seriousTotal + ' poważnych błędów to ruchy, po których przeciwnik od razu zyskuje figurę lub pionki.');
    if (seriousTotal >= 4 && types.tactic / seriousTotal >= 0.35) addW(8, 'Niewidziana taktyka', types.tactic + ' z ' + seriousTotal + ' poważnych błędów to pominięte bicia, szachy lub mat, które dawały przewagę.');
    if (phs.length >= 2) {
      const worst = phs[phs.length - 1];
      if (worst[1] < 70 || (phs[0][1] - worst[1] >= 10 && worst[1] < 80))
        addW(8, 'Najsłabsza faza: ' + PHASE_NOM[worst[0]], 'Dokładność w ' + PHASE_PL[worst[0]] + ' wynosi tylko ' + f0(worst[1]) + '%' + (phaseErr[worst[0]] !== null ? ' (' + f1(phaseErr[worst[0]]) + ' poważnych błędów na 100 ruchów)' : '') + '.');
    }
    if (hadWin.length >= 3 && converted / hadWin.length <= 0.6) addW(9, 'Słaba konwersja przewagi', 'Z ' + hadWin.length + ' partii z wygraną pozycją wygrałeś tylko ' + converted + ' – trenuj wygrywanie z przewagą (wymiany, bezpieczeństwo króla).');
    if (thrown >= Math.max(3, n * 0.6)) addW(6, 'Marnowanie przewagi', thrown + ' razy z korzystnej pozycji (65%+) zagrałeś ruch pogarszający ją poniżej 45%.');
    if (hasClock && errTotal >= 4 && ttErrs / errTotal >= 0.35) addW(7, 'Błędy w niedoczasie', ttErrs + ' z ' + errTotal + ' wszystkich błędów popełniłeś mając mniej niż 10% czasu na zegarze – rozdzielaj czas równiej.');
    openings.filter(o => o.n >= 2 && o.pts / o.n <= 0.34).slice(0, 2).forEach(o =>
      addW(6, 'Słabe wyniki: ' + o.name, 'Tylko ' + f0(o.pts / o.n * 100) + '% punktów w ' + o.n + ' partiach' + (o.acc.length ? ' (dokładność w otwarciu ' + f0(avg(o.acc)) + '%)' : '') + ' – przeanalizuj ten wariant.'));
    if (earlyLosses >= 2) addW(7, 'Szybkie porażki', earlyLosses + ' partie przegrałeś w ciągu 20 ruchów – debiut / wczesna taktyka wymaga szlifu.');
    if (accW !== null && accB !== null && nW >= 2 && nB >= 2 && Math.abs(accW - accB) >= 8) {
      const lo = accW < accB ? 'białymi' : 'czarnymi';
      addW(4, 'Słabsza gra ' + lo, 'Dokładność ' + lo + ' to tylko ' + f0(Math.min(accW, accB)) + '% (vs ' + f0(Math.max(accW, accB)) + '%).');
    }
    if (acc < 65) addW(8, 'Niska ogólna dokładność', 'Średnio ' + f1(acc) + '% – pracuj nad sprawdzaniem każdej figury przeciwnika przed ruchem.');
    if (!weaknesses.length) addW(1, 'Brak wyraźnych słabości', 'W tej próbce nie widać powtarzalnego problemu. Najczęstszy rodzaj błędów: ' +
      (types.hang >= types.tactic && types.hang >= types.positional ? 'podstawianie materiału' : types.tactic >= types.positional ? 'pominięta taktyka' : 'decyzje pozycyjne') + '.');
    if (!strengths.length) addS(1, 'Podstawy do rozwoju', 'W tej próbce nie wyróżnia się jeszcze jedna dominująca mocna strona – skup się na eliminowaniu wielkich błędów, a wyniki szybko pójdą w górę.');

    strengths.sort((a, b) => b.sev - a.sev); weaknesses.sort((a, b) => b.sev - a.sev);

    // rekomendacje
    const recs = [];
    const wk = weaknesses.map(w => w.t).join('|');
    if (/Podstawianie|wielkie błędy|Częste/.test(wk)) recs.push('Przed każdym ruchem zadaj sobie pytanie: „co atakuje przeciwnik po moim ruchu?” – sprawdź szachy, bicia i niebronione figury.');
    if (/Niewidziana taktyka|Przeoczone/.test(wk)) recs.push('Rozwiązuj codziennie 10–15 zadań taktycznych (widły, związania, ataki odkryte); skorzystaj z puzzli wygenerowanych poniżej.');
    if (/niedoczasie/.test(wk)) recs.push('Ustaw sobie limit czasu na ruch w debiucie i grze środkowej, aby nie wchodzić w końcówkę z kilkunastoma sekundami.');
    if (/Najsłabsza faza: końcówka/.test(wk)) recs.push('Przećwicz podstawowe końcówki (wieżowe, pionkowe, regułę kwadratu i opozycję).');
    if (/Najsłabsza faza: otwarcie|Słabe wyniki|Szybkie porażki/.test(wk)) recs.push('Wróć do zakładki „Trening debiutów” i przećwicz warianty, w których tracisz punkty.');
    if (/konwersja|Marnowanie/.test(wk)) recs.push('Gdy masz przewagę, upraszczaj pozycję: wymieniaj figury, zabezpiecz króla i unikaj zbędnego ryzyka.');
    if (!recs.length) recs.push('Kontynuuj regularną grę i analizuj własne partie – szczególnie te przegrane lub z największymi wahnięciami oceny.');

    // podsumowanie słowne
    let summary = 'Przeanalizowano ' + n + ' ostatnich partii gracza ' + user + ' (' + rec.win + ' wygranych, ' + rec.draw + ' remisów, ' + rec.loss + ' porażek). ' +
      'Średnia dokładność wynosi ' + f1(acc) + '%' + (accW !== null && accB !== null ? ' (białe ' + f0(accW) + '%, czarne ' + f0(accB) + '%)' : '') + '. ';
    if (phs.length >= 2) summary += 'Najlepiej radzisz sobie w ' + PHASE_PL[phs[0][0]] + ' (' + f0(phs[0][1]) + '%), najsłabiej w ' + PHASE_PL[phs[phs.length - 1][0]] + ' (' + f0(phs[phs.length - 1][1]) + '%). ';
    summary += 'Na 100 ruchów przypada ' + f1(bl) + ' wielkiego błędu, ' + f1(mi) + ' błędu i ' + f1(ia) + ' niedokładności. ';
    if (seriousTotal >= 3) summary += 'Poważne błędy to głównie ' + (types.hang >= types.tactic && types.hang >= types.positional ? 'podstawianie materiału' : types.tactic >= types.positional ? 'niewidziana taktyka' : 'decyzje pozycyjne') + '. ';
    if (n < 8) summary += '(Uwaga: próbka jest mała, wnioski mogą być niepewne.) ';

    return {
      n, record: rec, acc, accW, accB, phaseAcc, phaseErr, per100: { blunder: bl, mistake: mi, miss: ms, inaccuracy: ia },
      types, seriousTotal, openings, strengths: strengths.slice(0, 6), weaknesses: weaknesses.slice(0, 6), recs, summary,
      perGame: S.map(x => ({ id: x.g.id, acc: x.st.acc }))
    };
  }

  /* ---------- puzzle z własnych błędów ---------- */
  function buildPuzzles(user, games, limit) {
    limit = limit || 12;
    const cands = [];
    games.forEach(g => {
      g.res.plies.forEach((p, i) => {
        if (p.color !== g.color || i < 6 || p.legalCount < 3) return;
        if (!SERIOUS.includes(p.cls) || !p.bestSan || !p.bestUci || p.bestUci === p.uci) return;
        if (p.bestWin < 45 && !(p.bestMate > 0)) return;     // pozycja już przegrana – słaby materiał treningowy
        const tactic = /[x+#]/.test(p.bestSan);
        cands.push({ g, p, i, score: p.epLoss * (tactic ? 1.25 : 1) + (p.bestMate > 0 ? 0.15 : 0) });
      });
    });
    cands.sort((a, b) => b.score - a.score);
    const out = [], perGame = {}, seen = new Set();
    for (const c of cands) {
      const fen = Chess.toFEN(c.p.sBefore);
      const key = fen.split(' ').slice(0, 4).join(' ');
      if (seen.has(key) || (perGame[c.g.id] || 0) >= 2) continue;
      seen.add(key); perGame[c.g.id] = (perGame[c.g.id] || 0) + 1;
      const p = c.p, mvNo = Math.floor(c.i / 2) + 1;
      const kind = p.matLossReply >= 2 && p.cls !== 'miss' ? 'Podstawiony materiał' : /[x+#]/.test(p.bestSan) ? 'Przeoczona taktyka' : p.cls === 'miss' ? 'Niewykorzystana szansa' : 'Błąd pozycyjny';
      const solLen = p.bestMate > 0 && p.bestMate <= 3 ? Math.min(2 * p.bestMate - 1, p.pvSan.length) : 1;
      const solution = p.pvSan.slice(0, solLen % 2 === 0 ? solLen - 1 : solLen);
      if (!solution.length) continue;
      const letter = /^[NBRQK]/.test(p.bestSan) ? p.bestSan[0] : null;
      out.push({
        id: 'cp-' + c.g.id + '-' + c.i, op: 'custom', level: kind, custom: true,
        title: 'Partia z ' + (c.g.opp || 'rywalem') + ' – ruch ' + mvNo + (p.color === 'w' ? '.' : '...'),
        fen: fen, badSan: p.san,
        prompt: 'Grasz ' + (p.color === 'w' ? 'białymi' : 'czarnymi') + '. W partii zagrałeś ' + p.san + ' (' + AnalysisCore.CLASSES[p.cls].name.toLowerCase() + '). Znajdź lepszy ruch!',
        solution: solution.join(' '),
        hint: letter ? 'Poszukaj ruchu ' + PIECE_PL[letter] + '.' : (/x/.test(p.bestSan) ? 'Szukaj bicia pionkiem lub ruchu pionkiem.' : 'Rozważ ruch pionkiem.'),
        explain: 'Silnik wskazywał <b>' + p.bestSan + '</b>. Twój ruch ' + p.san + ' zmienił ocenę z ' + p.before + ' na ' + p.after + '. (' + kind + ')'
      });
      if (out.length >= limit) break;
    }
    return out;
  }

  return { parseProfileInput, splitInput, inferUser, fetchPlayer, fetchRecentGames, resolveLinks, analyzeProfile, buildReport, buildPuzzles };
})();

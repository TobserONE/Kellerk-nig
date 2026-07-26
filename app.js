/* Kellerkönig – Tischtennis-Auswertung für den privaten Kreis */
(function () {
  'use strict';

  var LS_CONFIG = 'kellerkoenig-config';
  var LS_CACHE = 'kellerkoenig-cache';
  var LS_DEMO = 'kellerkoenig-demo';
  var LS_DEMODATA = 'kellerkoenig-demodata';
  var LS_SETTINGS = 'kellerkoenig-settings';

  var ELO_START = 1000;
  var ELO_K = 24;
  var MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni',
                'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
  var WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  var SERIES = ['--s1', '--s2', '--s3', '--s4', '--s5', '--s6', '--s7', '--s8'];

  var state = {
    config: readJson(LS_CONFIG) || { url: '', token: '' },
    settings: Object.assign({ autoRefresh: true, points: true, me: '' }, readJson(LS_SETTINGS) || {}),
    demo: localStorage.getItem(LS_DEMO) === '1',
    data: { players: [], rounds: [], matches: [] },
    view: 'spielen',
    newRound: { datum: '', teilnehmer: [], modus: '1' },
    rank: { range: 'alle', onlyActive: '1', sort: 'elo', dir: -1 },
    duel: { range: 'alle', pair: null },
    stat: { range: 'alle' },
    rounds: { year: '', player: '' },
    openRoundId: null,
    dlgMatchId: null,
    charts: {},
    timer: null
  };

  // ---------- Utilities ----------

  function readJson(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; }
  }
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(t._timer);
    t._timer = setTimeout(function () { t.hidden = true; }, 3000);
  }
  function uid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }
  function pad2(n) { return (Number(n) < 10 ? '0' : '') + Number(n); }
  function todayIso() {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function fmtDate(iso) {
    var p = String(iso).split('-');
    return p[2] + '.' + p[1] + '.' + p[0];
  }
  function fmtDateLong(iso) {
    var d = new Date(iso + 'T12:00:00');
    if (isNaN(d.getTime())) return fmtDate(iso);
    return WEEKDAYS[d.getDay()] + ', ' + fmtDate(iso);
  }
  function monthKey(iso) { return String(iso).slice(0, 7); }
  function monthLabel(key) {
    var p = key.split('-');
    return MONTHS[Number(p[1]) - 1] + ' ' + p[0];
  }
  function pct(x) { return (x * 100).toFixed(0) + ' %'; }
  function pct1(x) { return (x * 100).toFixed(1).replace('.', ',') + ' %'; }
  function num1(x) { return x.toFixed(1).replace('.', ','); }
  function signed(n) { return (n > 0 ? '+' : '') + n; }
  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }
  function saveSettings() { localStorage.setItem(LS_SETTINGS, JSON.stringify(state.settings)); }
  function byName(a, b) { return a.localeCompare(b, 'de'); }

  // ---------- API ----------

  function setSync(txt) { $('syncStatus').textContent = txt; }

  function apiGet() {
    var url = state.config.url + '?token=' + encodeURIComponent(state.config.token) + '&t=' + Date.now();
    return fetch(url).then(function (r) { return r.json(); });
  }
  function apiPost(body) {
    body.token = state.config.token;
    // String-Body ohne Content-Type-Header → kein CORS-Preflight (wie FinOne/Latschding)
    return fetch(state.config.url, { method: 'POST', body: JSON.stringify(body) })
      .then(function (r) { return r.json(); });
  }

  function applyData(data) {
    data.players = data.players || [];
    data.rounds = data.rounds || [];
    data.matches = data.matches || [];
    data.rounds.sort(function (a, b) {
      return a.datum < b.datum ? -1 : a.datum > b.datum ? 1 : (a.nr - b.nr);
    });
    state.data = data;
    if (!state.demo) localStorage.setItem(LS_CACHE, JSON.stringify(data));
    renderAll();
  }

  function loadRemote(showMsg) {
    if (state.demo) { renderAll(); return Promise.resolve(); }
    if (!state.config.url || !state.config.token) {
      setSync('⚙️ nicht verbunden');
      renderAll();
      return Promise.resolve();
    }
    setSync('⏳ lädt…');
    return apiGet().then(function (res) {
      if (!res.ok) throw new Error(res.error || 'Fehler');
      applyData(res.data);
      setSync('🟢 verbunden');
      if (showMsg) toast('Verbunden – ' + res.data.matches.length + ' Partien geladen');
    }).catch(function (err) {
      setSync('🔴 offline (Cache)');
      if (showMsg) toast('Fehler: ' + err.message);
      renderAll();
    });
  }

  /** Aktion ausführen: im Demo-Modus lokal, sonst via Apps Script. */
  function runAction(body) {
    if (state.demo) {
      try { demoAction(body); } catch (e) { toast('Fehler: ' + e.message); return Promise.reject(e); }
      localStorage.setItem(LS_DEMODATA, JSON.stringify(state.data));
      applyData(state.data);
      return Promise.resolve({ ok: true });
    }
    if (!state.config.url) {
      toast('Bitte erst unter Setup verbinden oder Demo-Modus starten');
      return Promise.reject(new Error('nicht verbunden'));
    }
    setSync('⏳ speichert…');
    return apiPost(body).then(function (res) {
      if (!res.ok) throw new Error(res.error || 'Fehler');
      applyData(res.data);
      setSync('🟢 verbunden');
      return res;
    }).catch(function (err) {
      setSync('🔴 Fehler');
      toast('Fehler: ' + err.message);
      throw err;
    });
  }

  function startAutoRefresh() {
    clearInterval(state.timer);
    if (!state.settings.autoRefresh) return;
    state.timer = setInterval(function () {
      if (document.hidden || state.demo || !state.config.url) return;
      if ($('dlgResult').hidden === false) return; // nicht mitten in der Eingabe dazwischenfunken
      apiGet().then(function (res) {
        if (res.ok) { applyData(res.data); setSync('🟢 verbunden'); }
      }).catch(function () { setSync('🔴 offline (Cache)'); });
    }, 20000);
  }

  // ---------- Datenzugriff / Ableitungen ----------

  function playerNames() { return state.data.players.map(function (p) { return p.name; }); }
  function activePlayers() {
    return state.data.players.filter(function (p) { return p.aktiv; }).map(function (p) { return p.name; });
  }
  function roundById(id) {
    for (var i = 0; i < state.data.rounds.length; i++) {
      if (state.data.rounds[i].id === id) return state.data.rounds[i];
    }
    return null;
  }
  function matchById(id) {
    for (var i = 0; i < state.data.matches.length; i++) {
      if (state.data.matches[i].id === id) return state.data.matches[i];
    }
    return null;
  }
  function matchesOfRound(id) {
    return state.data.matches.filter(function (m) { return m.roundId === id; })
      .sort(function (a, b) { return a.nr - b.nr; });
  }
  function isDone(m) { return !!m.sieger; }
  function loserOf(m) { return m.sieger === m.a ? m.b : m.a; }

  /** Alle abgeschlossenen Partien in Spielreihenfolge. */
  function chronoMatches() {
    var order = {};
    state.data.rounds.forEach(function (r, i) { order[r.id] = i; });
    return state.data.matches.filter(isDone).sort(function (a, b) {
      var oa = order[a.roundId], ob = order[b.roundId];
      if (oa === undefined) oa = 9999;
      if (ob === undefined) ob = 9999;
      return oa !== ob ? oa - ob : a.nr - b.nr;
    });
  }

  function years() {
    var set = {};
    state.data.rounds.forEach(function (r) { set[String(r.datum).slice(0, 4)] = true; });
    return Object.keys(set).sort().reverse();
  }

  /** Filter-Werte: 'alle' | '2026' | 'letzte5' (Begegnungen) */
  function rangeOptions() {
    var out = [{ v: 'alle', t: 'Alle Zeiten' }, { v: 'letzte5', t: 'Letzte 5 Begegnungen' }];
    years().forEach(function (y) { out.push({ v: y, t: 'Jahr ' + y }); });
    return out;
  }
  function fillRangeSelect(el, val) {
    el.innerHTML = rangeOptions().map(function (o) {
      return '<option value="' + o.v + '"' + (o.v === val ? ' selected' : '') + '>' + esc(o.t) + '</option>';
    }).join('');
  }
  function rangeLabel(val) {
    var o = rangeOptions().filter(function (x) { return x.v === val; })[0];
    return o ? o.t : 'Alle Zeiten';
  }

  /** Abgeschlossene Partien im gewählten Zeitraum, chronologisch. */
  function matchesInRange(range) {
    var all = chronoMatches();
    if (range === 'alle' || !range) return all;
    if (range === 'letzte5') {
      var ids = state.data.rounds.slice(-5).map(function (r) { return r.id; });
      return all.filter(function (m) { return ids.indexOf(m.roundId) >= 0; });
    }
    return all.filter(function (m) { return String(m.datum).slice(0, 4) === range; });
  }

  // ---------- Elo ----------

  function computeElo(matches) {
    var r = {}, peak = {}, hist = [], lastRound = null, snap = null;
    function get(n) { if (r[n] === undefined) { r[n] = ELO_START; peak[n] = ELO_START; } return r[n]; }
    matches.forEach(function (m) {
      // Schnappschuss je Begegnung für den Verlaufs-Chart
      if (m.roundId !== lastRound) {
        if (snap) hist.push(snap);
        lastRound = m.roundId;
        snap = { roundId: m.roundId, ratings: {} };
      }
      var ra = get(m.a), rb = get(m.b);
      var ea = 1 / (1 + Math.pow(10, (rb - ra) / 400));
      var sa = m.sieger === m.a ? 1 : 0;
      r[m.a] = ra + ELO_K * (sa - ea);
      r[m.b] = rb + ELO_K * ((1 - sa) - (1 - ea));
      peak[m.a] = Math.max(peak[m.a], r[m.a]);
      peak[m.b] = Math.max(peak[m.b], r[m.b]);
      snap.ratings = Object.assign({}, r);
    });
    if (snap) hist.push(snap);
    return { ratings: r, peak: peak, history: hist };
  }

  function winProb(ra, rb) { return 1 / (1 + Math.pow(10, (rb - ra) / 400)); }

  // ---------- Statistik-Engine ----------

  function setInfo(pa, pb) {
    var hi = Math.max(pa, pb), lo = Math.min(pa, pb);
    return { hi: hi, lo: lo, deuce: lo >= 10 && hi >= 12, bagel: lo === 0 };
  }

  function emptyStat(name) {
    return {
      name: name, sp: 0, s: 0, n: 0, sg: 0, sv: 0, pg: 0, pv: 0, saetzeGespielt: 0,
      dec: 0, decW: 0, comeback: 0, blown: 0,
      deuceP: 0, deuceW: 0, bagelFor: 0, bagelAgainst: 0,
      setW: [0, 0, 0], setP: [0, 0, 0],
      results: [], rounds: {}, abendsiege: 0,
      first: '', last: '', best: 0, worst: 0, cur: 0
    };
  }

  /** Kernauswertung über eine chronologische Partienliste. */
  function buildStats(matches) {
    var st = {};
    function get(n) { if (!st[n]) st[n] = emptyStat(n); return st[n]; }

    matches.forEach(function (m) {
      var A = get(m.a), B = get(m.b);
      var aWin = m.sieger === m.a;
      [A, B].forEach(function (p) {
        p.sp++;
        p.rounds[m.roundId] = true;
        if (!p.first) p.first = m.datum;
        p.last = m.datum;
      });
      A.s += aWin ? 1 : 0; A.n += aWin ? 0 : 1;
      B.s += aWin ? 0 : 1; B.n += aWin ? 1 : 0;
      A.sg += m.sa; A.sv += m.sb;
      B.sg += m.sb; B.sv += m.sa;
      A.results.push(aWin ? 'w' : 'l');
      B.results.push(aWin ? 'l' : 'w');

      m.sets.forEach(function (s, i) {
        var pa = s[0], pb = s[1], inf = setInfo(pa, pb);
        A.pg += pa; A.pv += pb; A.saetzeGespielt++;
        B.pg += pb; B.pv += pa; B.saetzeGespielt++;
        if (i < 3) {
          A.setP[i]++; B.setP[i]++;
          if (pa > pb) A.setW[i]++; else B.setW[i]++;
        }
        if (inf.deuce) {
          A.deuceP++; B.deuceP++;
          if (pa > pb) A.deuceW++; else B.deuceW++;
        }
        if (inf.bagel) {
          if (pa > pb) { A.bagelFor++; B.bagelAgainst++; }
          else { B.bagelFor++; A.bagelAgainst++; }
        }
      });

      if (m.sets.length === 3) {
        A.dec++; B.dec++;
        if (aWin) A.decW++; else B.decW++;
        var set1A = m.sets[0][0] > m.sets[0][1];
        // Comeback = Satz 1 verloren und Partie trotzdem gewonnen
        if (aWin && !set1A) A.comeback++;
        if (!aWin && set1A) B.comeback++;
        if (aWin && set1A) B.blown++;
        if (!aWin && !set1A) A.blown++;
      }
    });

    // Serien (aus der chronologischen Ergebnisliste)
    Object.keys(st).forEach(function (n) {
      var p = st[n], run = 0, runL = 0;
      p.results.forEach(function (r) {
        if (r === 'w') { run++; runL = 0; } else { runL++; run = 0; }
        p.best = Math.max(p.best, run);
        p.worst = Math.max(p.worst, runL);
      });
      // aktuelle Serie: positiv = Siege, negativ = Niederlagen
      var cur = 0;
      for (var i = p.results.length - 1; i >= 0; i--) {
        if (i === p.results.length - 1) cur = p.results[i] === 'w' ? 1 : -1;
        else if (p.results[i] === p.results[p.results.length - 1]) cur += (cur > 0 ? 1 : -1);
        else break;
      }
      p.cur = cur;
      p.quote = p.sp ? p.s / p.sp : 0;
      p.satzquote = (p.sg + p.sv) ? p.sg / (p.sg + p.sv) : 0;
      p.punktquote = (p.pg + p.pv) ? p.pg / (p.pg + p.pv) : 0;
      p.ppsFor = p.saetzeGespielt ? p.pg / p.saetzeGespielt : 0;
      p.ppsAgainst = p.saetzeGespielt ? p.pv / p.saetzeGespielt : 0;
      p.begegnungen = Object.keys(p.rounds).length;
      p.form = p.results.slice(-5);
    });

    // Abendsiege
    var byRound = {};
    matches.forEach(function (m) { (byRound[m.roundId] = byRound[m.roundId] || []).push(m); });
    Object.keys(byRound).forEach(function (rid) {
      var tab = roundTable(byRound[rid]);
      if (tab.length >= 2 && byRound[rid].length >= 2) {
        var top = tab[0];
        var tie = tab.length > 1 && tab[1].s === top.s && tab[1].sdiff === top.sdiff && tab[1].pdiff === top.pdiff;
        if (!tie && st[top.name]) st[top.name].abendsiege++;
      }
    });

    return st;
  }

  /** Tagestabelle einer Begegnung (nur abgeschlossene Partien). */
  function roundTable(matches) {
    var t = {};
    function get(n) {
      if (!t[n]) t[n] = { name: n, sp: 0, s: 0, n: 0, sg: 0, sv: 0, pg: 0, pv: 0 };
      return t[n];
    }
    matches.forEach(function (m) {
      if (!isDone(m)) return;
      var A = get(m.a), B = get(m.b);
      A.sp++; B.sp++;
      if (m.sieger === m.a) { A.s++; B.n++; } else { B.s++; A.n++; }
      A.sg += m.sa; A.sv += m.sb;
      B.sg += m.sb; B.sv += m.sa;
      m.sets.forEach(function (s) { A.pg += s[0]; A.pv += s[1]; B.pg += s[1]; B.pv += s[0]; });
    });
    return Object.keys(t).map(function (n) {
      var r = t[n];
      r.sdiff = r.sg - r.sv;
      r.pdiff = r.pg - r.pv;
      return r;
    }).sort(function (a, b) {
      return b.s - a.s || b.sdiff - a.sdiff || b.pdiff - a.pdiff || byName(a.name, b.name);
    });
  }

  /** Direkte Duelle: h2h[a][b] = {s, n, sg, sv, pg, pv, matches:[]} */
  function buildH2H(matches) {
    var h = {};
    function cell(a, b) {
      if (!h[a]) h[a] = {};
      if (!h[a][b]) h[a][b] = { s: 0, n: 0, sg: 0, sv: 0, pg: 0, pv: 0, matches: [] };
      return h[a][b];
    }
    matches.forEach(function (m) {
      var ab = cell(m.a, m.b), ba = cell(m.b, m.a);
      if (m.sieger === m.a) { ab.s++; ba.n++; } else { ba.s++; ab.n++; }
      ab.sg += m.sa; ab.sv += m.sb; ba.sg += m.sb; ba.sv += m.sa;
      m.sets.forEach(function (s) {
        ab.pg += s[0]; ab.pv += s[1]; ba.pg += s[1]; ba.pv += s[0];
      });
      ab.matches.push(m); ba.matches.push(m);
    });
    return h;
  }

  // ---------- Rendern: Rahmen ----------

  function renderAll() {
    renderSpielen();
    renderRunden();
    renderRangliste();
    renderDuelle();
    renderStatistik();
    renderSetup();
    if (state.openRoundId) renderRoundDialogBody();
  }

  function switchView(v) {
    state.view = v;
    Array.prototype.forEach.call(document.querySelectorAll('.view'), function (el) {
      el.classList.toggle('active', el.id === 'view-' + v);
    });
    Array.prototype.forEach.call(document.querySelectorAll('#tabbar button'), function (b) {
      b.classList.toggle('active', b.dataset.view === v);
    });
    window.scrollTo(0, 0);
  }

  // ---------- Ansicht: Spielen ----------

  function renderSpielen() {
    var box = $('activeRound');
    var rounds = state.data.rounds;
    if (!rounds.length) {
      box.innerHTML = '<div class="card"><div class="empty">Noch keine Begegnung.<br>' +
        'Unten Spieler auswählen und loslegen.</div></div>';
    } else {
      var r = rounds[rounds.length - 1];
      box.innerHTML = '<div class="card">' + roundDetailHtml(r, true) + '</div>';
    }
    renderNewRoundForm();
  }

  function roundDetailHtml(r, withActions) {
    var ms = matchesOfRound(r.id);
    var done = ms.filter(isDone).length;
    var tab = roundTable(ms);
    var h = '';
    h += '<h2>' + esc(fmtDateLong(r.datum)) + (r.nr > 1 ? ' · Begegnung ' + r.nr : '') +
         '<span class="h2sub">' + ms.length + ' Partien</span></h2>';
    if (r.notiz) h += '<p class="chart-note" style="margin-bottom:8px">' + esc(r.notiz) + '</p>';

    h += '<div class="progress-line"><div class="progress"><div class="fill" style="width:' +
         (ms.length ? Math.round(done / ms.length * 100) : 0) + '%"></div></div>' +
         '<span class="plabel">' + done + '/' + ms.length + '</span></div>';

    if (done) {
      h += '<div class="table-scroll"><table>' +
        '<tr><th>Tagestabelle</th><th>Sp</th><th>S</th><th>N</th><th>Sätze</th><th>Bälle</th></tr>';
      tab.forEach(function (p, i) {
        h += '<tr' + (state.settings.me === p.name ? ' class="me"' : '') + '><td>' +
          (i === 0 && done === ms.length ? '🥇 ' : '') + esc(p.name) + '</td>' +
          '<td>' + p.sp + '</td><td>' + p.s + '</td><td>' + p.n + '</td>' +
          '<td>' + p.sg + ':' + p.sv + '</td><td class="dim">' + p.pg + ':' + p.pv + '</td></tr>';
      });
      h += '</table></div>';
    }

    h += '<div style="margin-top:10px">';
    ms.forEach(function (m) { h += matchRowHtml(m); });
    h += '</div>';

    if (withActions) {
      h += '<div class="form-actions" style="margin-top:12px">' +
        '<button class="btn small" data-act="openround" data-round="' + esc(r.id) + '">' +
        'Details &amp; Extra-Partie</button></div>';
    }
    return h;
  }

  function matchRowHtml(m) {
    var done = isDone(m);
    var sets = m.sets.map(function (s) { return s[0] + ':' + s[1]; }).join(' · ');
    var aWin = m.sieger === m.a;
    return '<div class="match' + (done ? '' : ' open') + '" data-match="' + esc(m.id) + '">' +
      '<span class="mnum">' + (m.nr || '') + '</span>' +
      '<span class="mnames"><span>' +
        (done && aWin ? '<b>' + esc(m.a) + '</b>' : esc(m.a)) + ' <span class="dim">vs.</span> ' +
        (done && !aWin ? '<b>' + esc(m.b) + '</b>' : esc(m.b)) + '</span>' +
      (sets ? '<div class="msets">' + sets + '</div>' : '') + '</span>' +
      '<span class="mres">' + (done ? m.sa + ':' + m.sb : 'eintragen') + '</span>' +
      '</div>';
  }

  function renderNewRoundForm() {
    if (!$('nrDatum').value) $('nrDatum').value = state.newRound.datum || todayIso();
    var act = activePlayers();
    // Vorauswahl beim ersten Rendern: niemand
    state.newRound.teilnehmer = state.newRound.teilnehmer.filter(function (n) {
      return act.indexOf(n) >= 0;
    });
    $('nrPlayers').innerHTML = act.length
      ? act.map(function (n) {
          var on = state.newRound.teilnehmer.indexOf(n) >= 0;
          return '<button type="button" class="chip' + (on ? ' on' : '') + '" data-player="' + esc(n) + '">' +
            esc(n) + '</button>';
        }).join('')
      : '<span class="hint">Noch keine Spieler – unten anlegen oder unter Setup.</span>';

    var n = state.newRound.teilnehmer.length;
    var mult = Number($('nrModus').value) || 1;
    var partien = n >= 2 ? n * (n - 1) / 2 * mult : 0;
    $('nrPreview').textContent = n < 2
      ? 'Mindestens 2 Spieler auswählen.'
      : n + ' Spieler → ' + partien + ' Partien (jeder gegen jeden' + (mult > 1 ? ', 2 Durchgänge' : '') +
        '), Best-of-3.';
    $('btnStartRound').disabled = n < 2;
  }

  /** Spielplan nach dem Rotationsverfahren – möglichst selten zweimal hintereinander derselbe Spieler. */
  function roundRobinPairs(names) {
    var arr = names.slice();
    if (arr.length % 2 === 1) arr.push(null);
    var n = arr.length, half = n / 2;
    var fixed = arr[0], rest = arr.slice(1);
    var out = [];
    for (var r = 0; r < n - 1; r++) {
      var cur = [fixed].concat(rest);
      for (var i = 0; i < half; i++) {
        var a = cur[i], b = cur[n - 1 - i];
        if (a && b) out.push(r % 2 ? [b, a] : [a, b]);
      }
      rest.unshift(rest.pop());
    }
    return out;
  }

  function startRound() {
    var datum = $('nrDatum').value || todayIso();
    var teil = state.newRound.teilnehmer.slice();
    if (teil.length < 2) return;
    var mult = Number($('nrModus').value) || 1;
    var pairs = roundRobinPairs(teil);
    if (mult > 1) {
      pairs = pairs.concat(roundRobinPairs(teil).map(function (p) { return [p[1], p[0]]; }));
    }
    var nr = state.data.rounds.filter(function (r) { return r.datum === datum; }).length + 1;
    var roundId = uid();
    var matches = pairs.map(function (p, i) {
      return { id: uid(), a: p[0], b: p[1], nr: i + 1 };
    });
    runAction({
      action: 'saveRound',
      round: { id: roundId, datum: datum, nr: nr, teilnehmer: teil, notiz: $('nrNotiz').value.trim() },
      matches: matches
    }).then(function () {
      state.newRound.teilnehmer = [];
      $('nrNotiz').value = '';
      toast(matches.length + ' Partien angesetzt – viel Spaß!');
      renderAll();
    }).catch(function () {});
  }

  // ---------- Ansicht: Runden ----------

  function renderRunden() {
    var ys = years();
    var sel = $('roundsYear');
    sel.innerHTML = '<option value="">Alle Jahre</option>' + ys.map(function (y) {
      return '<option value="' + y + '"' + (state.rounds.year === y ? ' selected' : '') + '>' + y + '</option>';
    }).join('');
    var psel = $('roundsPlayer');
    psel.innerHTML = '<option value="">Alle Spieler</option>' + playerNames().sort(byName).map(function (n) {
      return '<option value="' + esc(n) + '"' + (state.rounds.player === n ? ' selected' : '') + '>' + esc(n) + '</option>';
    }).join('');

    var list = state.data.rounds.slice().reverse().filter(function (r) {
      if (state.rounds.year && String(r.datum).slice(0, 4) !== state.rounds.year) return false;
      if (state.rounds.player && r.teilnehmer.indexOf(state.rounds.player) < 0) return false;
      return true;
    });

    var box = $('roundsList');
    if (!list.length) {
      box.innerHTML = '<div class="card"><div class="empty">Keine Begegnungen gefunden.</div></div>';
      return;
    }
    var h = '', lastMonth = '';
    list.forEach(function (r) {
      var mk = monthKey(r.datum);
      if (mk !== lastMonth) {
        if (lastMonth) h += '</div>';
        h += '<div class="list-month">' + esc(monthLabel(mk)) + '</div><div class="card">';
        lastMonth = mk;
      }
      var ms = matchesOfRound(r.id);
      var done = ms.filter(isDone).length;
      var tab = roundTable(ms);
      var winner = done === ms.length && ms.length && tab.length ? tab[0].name : '';
      h += '<div class="round-head" data-round="' + esc(r.id) + '">' +
        '<div><div class="rtitle">' + esc(fmtDateLong(r.datum)) + (r.nr > 1 ? ' · Nr. ' + r.nr : '') + '</div>' +
        '<div class="rsub">' + r.teilnehmer.length + ' Spieler · ' + done + '/' + ms.length + ' Partien' +
        (r.notiz ? ' · ' + esc(r.notiz) : '') + '</div></div>' +
        '<div class="rwin">' + (winner ? '🥇 ' + esc(winner) : (done < ms.length ? '<span class="dim">offen</span>' : '')) + '</div>' +
        '</div>';
    });
    if (lastMonth) h += '</div>';
    box.innerHTML = h;
  }

  // ---------- Ansicht: Rangliste ----------

  function renderRangliste() {
    fillRangeSelect($('rankRange'), state.rank.range);
    var matches = matchesInRange(state.rank.range);
    var st = buildStats(matches);
    var elo = computeElo(matches);
    $('rankSubtitle').textContent = rangeLabel(state.rank.range) + ' · ' + matches.length + ' Partien';

    var rows = Object.keys(st).map(function (n) {
      var p = st[n];
      p.elo = Math.round(elo.ratings[n] || ELO_START);
      p.sdiff = p.sg - p.sv;
      return p;
    });
    if (state.rank.onlyActive) {
      var act = activePlayers();
      rows = rows.filter(function (p) { return act.indexOf(p.name) >= 0; });
    }
    var key = state.rank.sort, dir = state.rank.dir;
    rows.sort(function (a, b) {
      var va = key === 'name' ? a.name : a[key], vb = key === 'name' ? b.name : b[key];
      if (key === 'name') return byName(a.name, b.name) * dir;
      return (va - vb) * dir || byName(a.name, b.name);
    });

    var cols = [
      { k: 'name', t: 'Spieler' }, { k: 'sp', t: 'Sp' }, { k: 's', t: 'S' }, { k: 'n', t: 'N' },
      { k: 'quote', t: 'Quote' }, { k: 'sdiff', t: 'Sätze' }, { k: 'punktquote', t: 'Bälle' },
      { k: 'elo', t: 'Elo' }
    ];
    var h = '<tr>' + cols.map(function (c) {
      return '<th class="sortable' + (state.rank.sort === c.k ? ' sorted' : '') + '" data-sort="' + c.k + '">' +
        c.t + (state.rank.sort === c.k ? (dir < 0 ? ' ▾' : ' ▴') : '') + '</th>';
    }).join('') + '<th>Form</th></tr>';

    if (!rows.length) {
      h += '<tr><td colspan="9" class="dim">Noch keine Partien.</td></tr>';
    }
    rows.forEach(function (p, i) {
      h += '<tr' + (state.settings.me === p.name ? ' class="me"' : '') + '>' +
        '<td>' + (i === 0 && state.rank.sort === 'elo' && dir < 0 ? '👑 ' : '') + esc(p.name) + '</td>' +
        '<td>' + p.sp + '</td><td>' + p.s + '</td><td>' + p.n + '</td>' +
        '<td>' + pct(p.quote) + '</td>' +
        '<td>' + p.sg + ':' + p.sv + ' <span class="dim">' + signed(p.sdiff) + '</span></td>' +
        '<td>' + pct1(p.punktquote) + '</td>' +
        '<td><b>' + p.elo + '</b></td>' +
        '<td>' + formDots(p.form) + '</td></tr>';
    });
    $('rankTable').innerHTML = h;

    drawEloChart(elo, st);
  }

  function formDots(form) {
    if (!form || !form.length) return '<span class="dim">–</span>';
    // Farbe allein trägt die Information nicht – der Titel nennt die Ergebnisse im Klartext
    var txt = form.map(function (r) { return r === 'w' ? 'Sieg' : 'Niederlage'; }).join(', ');
    return '<span class="form-dots" title="Letzte Partien: ' + txt + '">' + form.map(function (r) {
      return '<i class="' + r + '"></i>';
    }).join('') + '</span>';
  }

  function drawEloChart(elo, st) {
    var canvas = $('eloChart');
    if (state.charts.elo) { state.charts.elo.destroy(); state.charts.elo = null; }
    var hist = elo.history;
    if (!hist.length) { canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height); return; }

    // Höchstens 8 Spieler zeichnen (feste Farbslots, nie zyklisch weiterdrehen)
    var order = playerNames().filter(function (n) { return st[n]; });
    var top = order.slice().sort(function (a, b) { return st[b].sp - st[a].sp; }).slice(0, 8);
    var draw = order.filter(function (n) { return top.indexOf(n) >= 0; });

    var labels = hist.map(function (hp) {
      var r = roundById(hp.roundId);
      return r ? fmtDate(r.datum).slice(0, 6) : '';
    });
    var datasets = draw.map(function (n, i) {
      var last = null;
      var data = hist.map(function (hp) {
        if (hp.ratings[n] === undefined) return last === null ? null : last;
        last = Math.round(hp.ratings[n]);
        return last;
      });
      return {
        label: n, data: data, borderColor: cssVar(SERIES[i % SERIES.length]),
        backgroundColor: cssVar(SERIES[i % SERIES.length]),
        borderWidth: 2, pointRadius: hist.length > 25 ? 0 : 3, pointHoverRadius: 5,
        tension: 0.2, spanGaps: true
      };
    });

    state.charts.elo = new Chart(canvas.getContext('2d'), {
      type: 'line',
      data: { labels: labels, datasets: datasets },
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { labels: { color: cssVar('--text-secondary'), boxWidth: 12, font: { size: 11 } } },
          tooltip: { callbacks: {} }
        },
        scales: {
          x: { grid: { color: cssVar('--grid') }, ticks: { color: cssVar('--muted'), maxTicksLimit: 10, font: { size: 10 } } },
          y: { grid: { color: cssVar('--grid') }, ticks: { color: cssVar('--muted'), font: { size: 10 } } }
        }
      }
    });
  }

  // ---------- Ansicht: Duelle ----------

  function renderDuelle() {
    fillRangeSelect($('duelRange'), state.duel.range);
    var matches = matchesInRange(state.duel.range);
    var h2h = buildH2H(matches);
    var st = buildStats(matches);
    var names = playerNames().filter(function (n) { return st[n]; }).sort(byName);

    if (!names.length) {
      $('h2hTable').innerHTML = '<tr><td class="dim">Noch keine Partien.</td></tr>';
      $('favFoe').innerHTML = '<div class="empty">Noch keine Duelle.</div>';
      $('duelDetailCard').hidden = true;
      return;
    }

    var h = '<tr><th></th>' + names.map(function (n) {
      return '<th>' + esc(shortName(n, names)) + '</th>';
    }).join('') + '<th>Σ</th></tr>';
    names.forEach(function (a) {
      h += '<tr><td>' + esc(a) + '</td>';
      names.forEach(function (b) {
        if (a === b) { h += '<td class="self">–</td>'; return; }
        var c = h2h[a] && h2h[a][b];
        if (!c) { h += '<td class="dim">·</td>'; return; }
        var share = (c.s + c.n) ? c.s / (c.s + c.n) : 0.5;
        h += '<td class="cell" data-a="' + esc(a) + '" data-b="' + esc(b) + '" style="background:' +
          tint(share) + '">' + c.s + ':' + c.n + '</td>';
      });
      var tot = names.reduce(function (acc, b) {
        var c = h2h[a] && h2h[a][b];
        return c ? [acc[0] + c.s, acc[1] + c.n] : acc;
      }, [0, 0]);
      h += '<td class="dim">' + tot[0] + ':' + tot[1] + '</td></tr>';
    });
    $('h2hTable').innerHTML = h;

    // Lieblings-/Angstgegner
    var fh = '<div class="table-scroll"><table>' +
      '<tr><th>Spieler</th><th>Lieblingsgegner</th><th>Angstgegner</th></tr>';
    var any = false;
    names.forEach(function (a) {
      var best = null, worst = null;
      names.forEach(function (b) {
        var c = h2h[a] && h2h[a][b];
        if (!c || (c.s + c.n) < 3) return;
        var q = c.s / (c.s + c.n);
        if (!best || q > best.q) best = { n: b, q: q, c: c };
        if (!worst || q < worst.q) worst = { n: b, q: q, c: c };
      });
      if (!best && !worst) return;
      any = true;
      fh += '<tr' + (state.settings.me === a ? ' class="me"' : '') + '><td>' + esc(a) + '</td>' +
        '<td class="pos">' + (best ? esc(best.n) + ' <span class="dim">' + best.c.s + ':' + best.c.n + '</span>' : '–') + '</td>' +
        '<td class="neg">' + (worst && worst !== best ? esc(worst.n) + ' <span class="dim">' + worst.c.s + ':' + worst.c.n + '</span>' : '–') + '</td></tr>';
    });
    fh += '</table></div>';
    $('favFoe').innerHTML = any ? fh : '<div class="empty">Noch zu wenig gemeinsame Partien (ab 3).</div>';

    if (state.duel.pair) renderDuelDetail(h2h, matches);
    else $('duelDetailCard').hidden = true;
  }

  function shortName(n, all) {
    var s = n.slice(0, 3);
    var clash = all.filter(function (x) { return x !== n && x.slice(0, 3) === s; }).length;
    return clash ? n.slice(0, 5) : s;
  }

  function tint(share) {
    // Diverging blau ↔ rot mit neutraler Mitte (Polarität: dominiert / dominiert nicht)
    var d = share - 0.5;
    if (Math.abs(d) < 0.02) return 'transparent';
    var a = Math.min(0.30, Math.abs(d) * 0.55);
    return d > 0 ? 'rgba(42,120,214,' + a.toFixed(2) + ')' : 'rgba(208,59,59,' + a.toFixed(2) + ')';
  }

  function renderDuelDetail(h2h, matches) {
    var a = state.duel.pair[0], b = state.duel.pair[1];
    var c = h2h[a] && h2h[a][b];
    var card = $('duelDetailCard');
    if (!c) { card.hidden = true; return; }
    card.hidden = false;
    $('duelDetailTitle').textContent = a + ' vs. ' + b;

    var elo = computeElo(matchesInRange(state.duel.range));
    var ra = elo.ratings[a] || ELO_START, rb = elo.ratings[b] || ELO_START;
    var p = winProb(ra, rb);

    var h = '<div class="kpi-grid">' +
      kpi(c.s + ':' + c.n, 'Partien') +
      kpi(c.sg + ':' + c.sv, 'Sätze') +
      kpi(c.pg + ':' + c.pv, 'Bälle') +
      kpi(pct(p) + ' : ' + pct(1 - p), 'Elo-Prognose') +
      '</div>';

    var list = c.matches.slice().reverse().slice(0, 12);
    h += '<div style="margin-top:6px">';
    list.forEach(function (m) {
      var fromA = m.a === a;
      var sa = fromA ? m.sa : m.sb, sb = fromA ? m.sb : m.sa;
      var sets = m.sets.map(function (s) {
        return fromA ? s[0] + ':' + s[1] : s[1] + ':' + s[0];
      }).join(' · ');
      h += '<div class="match" data-match="' + esc(m.id) + '">' +
        '<span class="mnames"><span>' + esc(fmtDate(m.datum)) + '</span>' +
        '<div class="msets">' + sets + '</div></span>' +
        '<span class="mres" style="color:' + (sa > sb ? 'var(--good)' : 'var(--bad)') + '">' +
        sa + ':' + sb + '</span></div>';
    });
    h += '</div>';
    $('duelDetail').innerHTML = h;
  }

  function kpi(v, l) {
    return '<div class="kpi"><div class="kv">' + esc(v) + '</div><div class="kl">' + esc(l) + '</div></div>';
  }

  // ---------- Ansicht: Statistik ----------

  function renderStatistik() {
    fillRangeSelect($('statRange'), state.stat.range);
    var matches = matchesInRange(state.stat.range);
    var st = buildStats(matches);
    var elo = computeElo(matches);
    var names = Object.keys(st).sort(byName);

    renderAwards(matches, st, elo, names);
    renderRecords(matches, st, elo);
    renderNerves(st, names);
    drawPointsChart(st, names);
    renderSetPhase(st, names);
    renderActivity(st, names);
  }

  function renderAwards(matches, st, elo, names) {
    var box = $('awards');
    if (!matches.length) { box.innerHTML = '<div class="empty">Noch keine Partien.</div>'; return; }
    var out = [];

    function push(emoji, title, who, desc) {
      if (who) out.push({ e: emoji, t: title, w: who, d: desc });
    }
    function best(filter, cmp, fmt) {
      var cands = names.map(function (n) { return st[n]; }).filter(filter);
      if (!cands.length) return null;
      cands.sort(cmp);
      var top = cands[0];
      return { name: top.name, text: fmt(top), val: top };
    }

    var eloTop = names.map(function (n) { return { n: n, v: elo.ratings[n] || ELO_START, sp: st[n].sp }; })
      .filter(function (x) { return x.sp >= 3; })
      .sort(function (a, b) { return b.v - a.v; })[0];
    if (eloTop) push('👑', 'Elo-König', eloTop.n, Math.round(eloTop.v) + ' Punkte');

    var ab = best(function (p) { return p.abendsiege > 0; },
      function (a, b) { return b.abendsiege - a.abendsiege; },
      function (p) { return p.abendsiege + '× Tagessieger'; });
    if (ab) push('🥇', 'Abendkaiser', ab.name, ab.text);

    var streak = best(function (p) { return p.best >= 3; },
      function (a, b) { return b.best - a.best; },
      function (p) { return p.best + ' Siege in Folge'; });
    if (streak) push('🔥', 'Serientäter', streak.name, streak.text);

    var krimi = best(function (p) { return p.dec >= 3; },
      function (a, b) { return b.dec - a.dec; },
      function (p) { return p.dec + ' Partien über die volle Distanz'; });
    if (krimi) push('🎢', 'Krimi-König', krimi.name, krimi.text);

    var come = best(function (p) { return p.comeback > 0; },
      function (a, b) { return b.comeback - a.comeback; },
      function (p) { return p.comeback + '× nach 0:1 gedreht'; });
    if (come) push('💪', 'Comeback-König', come.name, come.text);

    var iron = best(function (p) { return p.sp >= 5; },
      function (a, b) { return b.sp - a.sp; },
      function (p) { return p.sp + ' Partien in ' + p.begegnungen + ' Begegnungen'; });
    if (iron) push('🧊', 'Der Eiserne', iron.name, iron.text);

    var maschine = best(function (p) { return p.sp >= 5; },
      function (a, b) { return b.ppsFor - a.ppsFor; },
      function (p) { return num1(p.ppsFor) + ' Bälle je Satz'; });
    if (maschine) push('🎯', 'Punktemaschine', maschine.name, maschine.text);

    var bollwerk = best(function (p) { return p.sp >= 5; },
      function (a, b) { return a.ppsAgainst - b.ppsAgainst; },
      function (p) { return 'nur ' + num1(p.ppsAgainst) + ' Bälle je Satz zugelassen'; });
    if (bollwerk) push('🧱', 'Bollwerk', bollwerk.name, bollwerk.text);

    var nerven = best(function (p) { return p.dec >= 3; },
      function (a, b) { return (b.decW / b.dec) - (a.decW / a.dec) || b.dec - a.dec; },
      function (p) { return p.decW + ':' + (p.dec - p.decW) + ' im Entscheidungssatz'; });
    if (nerven) push('🧠', 'Eiskalt', nerven.name, nerven.text);

    var pech = best(function (p) { return (p.dec - p.decW) >= 2; },
      function (a, b) { return (b.dec - b.decW) - (a.dec - a.decW); },
      function (p) { return (p.dec - p.decW) + '× im dritten Satz verloren'; });
    if (pech) push('😬', 'Pechvogel', pech.name, pech.text);

    var bagel = best(function (p) { return p.bagelFor > 0; },
      function (a, b) { return b.bagelFor - a.bagelFor; },
      function (p) { return p.bagelFor + '× einen Satz zu null gewonnen'; });
    if (bagel) push('🍩', 'Bagel-Bäcker', bagel.name, bagel.text);

    var deuce = best(function (p) { return p.deuceP >= 3; },
      function (a, b) { return (b.deuceW / b.deuceP) - (a.deuceW / a.deuceP) || b.deuceP - a.deuceP; },
      function (p) { return p.deuceW + ':' + (p.deuceP - p.deuceW) + ' in der Verlängerung'; });
    if (deuce) push('🩺', 'Herzschlag-Spezialist', deuce.name, deuce.text);

    box.innerHTML = out.map(function (a) {
      return '<div class="award"><div class="aemoji">' + a.e + '</div><div>' +
        '<div class="atitle">' + a.t + '</div>' +
        '<div class="awho">' + esc(a.w) + '</div>' +
        '<div class="adesc">' + esc(a.d) + '</div></div></div>';
    }).join('') || '<div class="empty">Noch zu wenig Daten für Auszeichnungen.</div>';
  }

  function renderRecords(matches, st, elo) {
    var box = $('records');
    if (!matches.length) { box.innerHTML = '<div class="empty">Noch keine Partien.</div>'; return; }
    var out = [];

    function rec(v, label, sub) { out.push({ v: v, l: label, t: sub }); }
    function total(m) {
      return m.sets.reduce(function (acc, s) { return [acc[0] + s[0], acc[1] + s[1]]; }, [0, 0]);
    }

    // Höchster Sieg (größte Balldifferenz)
    var hi = null, close = null, longSet = null;
    matches.forEach(function (m) {
      var t = total(m);
      var diff = Math.abs(t[0] - t[1]);
      if (!hi || diff > hi.d) hi = { m: m, d: diff, t: t };
      if (m.sets.length === 3 && (!close || diff < close.d)) close = { m: m, d: diff, t: t };
      m.sets.forEach(function (s) {
        var sum = s[0] + s[1];
        if (!longSet || sum > longSet.sum) longSet = { m: m, s: s, sum: sum };
      });
    });
    if (hi) {
      var w = hi.m.sieger, l = loserOf(hi.m);
      var wp = hi.m.sieger === hi.m.a ? hi.t[0] : hi.t[1];
      var lp = hi.m.sieger === hi.m.a ? hi.t[1] : hi.t[0];
      rec(wp + ':' + lp, 'Deutlichster Sieg', w + ' vs. ' + l + ' (' + fmtDate(hi.m.datum) + ')');
    }
    if (close) {
      rec('±' + close.d + ' Bälle', 'Knappste Partie',
        close.m.a + ' vs. ' + close.m.b + ' · ' + close.t[0] + ':' + close.t[1] +
        ' (' + fmtDate(close.m.datum) + ')');
    }
    if (longSet) {
      rec(longSet.s[0] + ':' + longSet.s[1], 'Längster Satz',
        longSet.m.a + ' vs. ' + longSet.m.b + ' (' + fmtDate(longSet.m.datum) + ')');
    }

    // Überraschung: Sieg gegen den (zum Zeitpunkt) stärksten Gegner
    var surprise = null;
    var r = {};
    matches.forEach(function (m) {
      if (r[m.a] === undefined) r[m.a] = ELO_START;
      if (r[m.b] === undefined) r[m.b] = ELO_START;
      var ra = r[m.a], rb = r[m.b];
      var gap = m.sieger === m.a ? rb - ra : ra - rb;
      if (gap > 0 && (!surprise || gap > surprise.gap)) {
        surprise = { m: m, gap: gap };
      }
      var ea = 1 / (1 + Math.pow(10, (rb - ra) / 400));
      var sa = m.sieger === m.a ? 1 : 0;
      r[m.a] = ra + ELO_K * (sa - ea);
      r[m.b] = rb + ELO_K * ((1 - sa) - (1 - ea));
    });
    if (surprise) {
      rec('+' + Math.round(surprise.gap), 'Größte Überraschung',
        surprise.m.sieger + ' schlägt ' + loserOf(surprise.m) + ' (' + fmtDate(surprise.m.datum) + ')');
    }

    var peakName = Object.keys(elo.peak).sort(function (a, b) { return elo.peak[b] - elo.peak[a]; })[0];
    if (peakName) rec(String(Math.round(elo.peak[peakName])), 'Höchste Elo-Zahl', peakName);

    var streak = Object.keys(st).map(function (n) { return st[n]; })
      .sort(function (a, b) { return b.best - a.best; })[0];
    if (streak && streak.best > 1) rec(streak.best + '×', 'Längste Siegesserie', streak.name);

    var bigRound = null;
    state.data.rounds.forEach(function (rd) {
      var ms = matchesOfRound(rd.id).filter(isDone);
      if (!bigRound || ms.length > bigRound.n) bigRound = { r: rd, n: ms.length };
    });
    if (bigRound && bigRound.n) {
      rec(String(bigRound.n), 'Meiste Partien an einem Abend', fmtDate(bigRound.r.datum));
    }

    var threeSet = matches.filter(function (m) { return m.sets.length === 3; }).length;
    rec(pct(threeSet / matches.length), 'Krimi-Quote', threeSet + ' von ' + matches.length + ' über 3 Sätze');

    box.innerHTML = out.map(function (o) {
      return '<div class="record"><div class="rv">' + esc(o.v) + '</div>' +
        '<div class="rl">' + esc(o.l) + '</div>' +
        '<div class="rt">' + esc(o.t) + '</div></div>';
    }).join('');
  }

  function renderNerves(st, names) {
    var h = '<tr><th>Spieler</th><th>3. Satz</th><th>Quote</th><th>Verlängerung</th>' +
      '<th>Comebacks</th><th>verspielt</th><th>Serie</th></tr>';
    if (!names.length) h += '<tr><td colspan="7" class="dim">Noch keine Partien.</td></tr>';
    names.map(function (n) { return st[n]; })
      .sort(function (a, b) { return (b.dec ? b.decW / b.dec : -1) - (a.dec ? a.decW / a.dec : -1) || b.dec - a.dec; })
      .forEach(function (p) {
        h += '<tr' + (state.settings.me === p.name ? ' class="me"' : '') + '><td>' + esc(p.name) + '</td>' +
          '<td>' + p.decW + ':' + (p.dec - p.decW) + '</td>' +
          '<td>' + (p.dec ? pct(p.decW / p.dec) : '<span class="dim">–</span>') + '</td>' +
          '<td>' + (p.deuceP ? p.deuceW + ':' + (p.deuceP - p.deuceW) : '<span class="dim">–</span>') + '</td>' +
          '<td class="' + (p.comeback ? 'pos' : '') + '">' + p.comeback + '</td>' +
          '<td class="' + (p.blown ? 'neg' : '') + '">' + p.blown + '</td>' +
          '<td>' + (p.cur > 0 ? '<span class="pos">' + p.cur + ' S</span>' :
                    p.cur < 0 ? '<span class="neg">' + (-p.cur) + ' N</span>' : '–') + '</td></tr>';
      });
    $('nervesTable').innerHTML = h;
  }

  function drawPointsChart(st, names) {
    var canvas = $('pointsChart');
    if (state.charts.points) { state.charts.points.destroy(); state.charts.points = null; }
    var rows = names.map(function (n) { return st[n]; })
      .filter(function (p) { return p.saetzeGespielt > 0; })
      .sort(function (a, b) { return b.ppsFor - a.ppsFor; });
    if (!rows.length) { canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height); return; }

    state.charts.points = new Chart(canvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels: rows.map(function (p) { return p.name; }),
        datasets: [
          {
            label: 'Ø erzielt', data: rows.map(function (p) { return Number(p.ppsFor.toFixed(2)); }),
            backgroundColor: cssVar('--s1'), borderRadius: 4, borderSkipped: false
          },
          {
            label: 'Ø zugelassen', data: rows.map(function (p) { return Number(p.ppsAgainst.toFixed(2)); }),
            backgroundColor: cssVar('--s2'), borderRadius: 4, borderSkipped: false
          }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        barPercentage: 0.92, categoryPercentage: 0.78,
        plugins: {
          legend: { labels: { color: cssVar('--text-secondary'), boxWidth: 12, font: { size: 11 } } }
        },
        scales: {
          x: { grid: { display: false }, ticks: { color: cssVar('--muted'), font: { size: 10 } } },
          y: { grid: { color: cssVar('--grid') }, ticks: { color: cssVar('--muted'), font: { size: 10 } } }
        }
      }
    });
  }

  function renderSetPhase(st, names) {
    var h = '<tr><th>Spieler</th><th>1. Satz</th><th>2. Satz</th><th>3. Satz</th><th>Typ</th></tr>';
    if (!names.length) h += '<tr><td colspan="5" class="dim">Noch keine Partien.</td></tr>';
    names.map(function (n) { return st[n]; })
      .sort(function (a, b) { return b.sp - a.sp; })
      .forEach(function (p) {
        function q(i) { return p.setP[i] ? pct(p.setW[i] / p.setP[i]) : '–'; }
        var q1 = p.setP[0] ? p.setW[0] / p.setP[0] : null;
        var q3 = p.setP[2] ? p.setW[2] / p.setP[2] : null;
        var typ = '–';
        if (q1 !== null && q3 !== null && p.setP[2] >= 2) {
          if (q3 - q1 > 0.12) typ = 'Finisher';
          else if (q1 - q3 > 0.12) typ = 'Blitzstarter';
          else typ = 'konstant';
        }
        h += '<tr' + (state.settings.me === p.name ? ' class="me"' : '') + '><td>' + esc(p.name) + '</td>' +
          '<td>' + q(0) + '</td><td>' + q(1) + '</td><td>' + q(2) + '</td>' +
          '<td class="dim">' + typ + '</td></tr>';
      });
    $('setPhaseTable').innerHTML = h;
  }

  function renderActivity(st, names) {
    var h = '<tr><th>Spieler</th><th>Begegnungen</th><th>Partien</th><th>Sätze</th><th>Erste</th><th>Letzte</th></tr>';
    if (!names.length) h += '<tr><td colspan="6" class="dim">Noch keine Partien.</td></tr>';
    names.map(function (n) { return st[n]; })
      .sort(function (a, b) { return b.sp - a.sp; })
      .forEach(function (p) {
        h += '<tr' + (state.settings.me === p.name ? ' class="me"' : '') + '><td>' + esc(p.name) + '</td>' +
          '<td>' + p.begegnungen + '</td><td>' + p.sp + '</td><td>' + p.saetzeGespielt + '</td>' +
          '<td class="dim">' + (p.first ? fmtDate(p.first) : '–') + '</td>' +
          '<td class="dim">' + (p.last ? fmtDate(p.last) : '–') + '</td></tr>';
      });
    $('activityTable').innerHTML = h;
  }

  // ---------- Ansicht: Setup ----------

  function renderSetup() {
    $('cfgUrl').value = state.config.url || '';
    $('cfgToken').value = state.config.token || '';
    $('cfgAutoRefresh').checked = !!state.settings.autoRefresh;
    $('cfgPoints').checked = !!state.settings.points;
    $('btnDemoEnd').hidden = !state.demo;

    var box = $('playerList');
    if (!state.data.players.length) {
      box.innerHTML = '<div class="empty">Noch keine Spieler.</div>';
      return;
    }
    box.innerHTML = state.data.players.slice().sort(function (a, b) {
      return (a.aktiv === b.aktiv) ? byName(a.name, b.name) : (a.aktiv ? -1 : 1);
    }).map(function (p) {
      return '<div class="player-row">' +
        '<span class="pname' + (p.aktiv ? '' : ' off') + '">' + esc(p.name) + '</span>' +
        '<button class="btn small" data-pact="rename" data-name="' + esc(p.name) + '">Umbenennen</button>' +
        '<button class="btn small" data-pact="toggle" data-name="' + esc(p.name) + '">' +
          (p.aktiv ? 'Inaktiv' : 'Aktiv') + '</button>' +
        '</div>';
    }).join('') +
    '<label style="margin-top:12px">Ich bin' +
      '<select id="cfgMe"><option value="">– niemand –</option>' +
      state.data.players.map(function (p) {
        return '<option value="' + esc(p.name) + '"' + (state.settings.me === p.name ? ' selected' : '') +
          '>' + esc(p.name) + '</option>';
      }).join('') + '</select></label>' +
    '<p class="chart-note">Die eigene Zeile wird in allen Tabellen hervorgehoben.</p>';
  }

  // ---------- Ergebnis-Dialog ----------

  function openResultDialog(id) {
    var m = matchById(id);
    if (!m) return;
    state.dlgMatchId = id;
    $('dlgTitle').textContent = m.a + '  vs.  ' + m.b;

    var elo = computeElo(chronoMatches());
    var ra = elo.ratings[m.a] || ELO_START, rb = elo.ratings[m.b] || ELO_START;
    var p = winProb(ra, rb);
    $('dlgSub').textContent = fmtDate(m.datum) + ' · Partie ' + (m.nr || '?') +
      ' · Elo-Prognose ' + pct(p) + ' : ' + pct(1 - p);

    $('dlgNameA').textContent = m.a;
    $('dlgNameB').textContent = m.b;
    $('dlgDelete').hidden = false;

    if (state.settings.points) {
      $('dlgPoints').hidden = false;
      $('dlgQuick').hidden = true;
      var h = '';
      for (var i = 0; i < 3; i++) {
        var s = m.sets[i] || ['', ''];
        h += '<div class="score-row" data-set="' + i + '">' +
          '<input type="number" inputmode="numeric" min="0" max="99" data-side="a" value="' + (s[0] === '' ? '' : s[0]) + '">' +
          '<span class="snum">' + (i + 1) + (i === 2 ? '. (falls nötig)' : '.') + '</span>' +
          '<input type="number" inputmode="numeric" min="0" max="99" data-side="b" value="' + (s[1] === '' ? '' : s[1]) + '">' +
          '</div>';
      }
      $('dlgSets').innerHTML = h;
      validateDialog();
    } else {
      $('dlgPoints').hidden = true;
      $('dlgQuick').hidden = false;
      var cur = isDone(m) ? m.sa + ':' + m.sb : '';
      $('dlgQuick').innerHTML = ['2:0', '2:1', '1:2', '0:2'].map(function (r) {
        return '<button data-quick="' + r + '" class="' + (r === cur ? 'on' : '') + '">' +
          esc(m.a) + ' ' + r + ' ' + esc(m.b) + '</button>';
      }).join('');
      $('dlgMsg').textContent = '';
      $('dlgMsg').className = 'dlg-msg';
    }

    $('dlgResult').hidden = false;
    var first = $('dlgSets').querySelector('input');
    if (first && state.settings.points) setTimeout(function () { first.focus(); first.select(); }, 50);
  }

  function closeDialog() {
    $('dlgResult').hidden = true;
    state.dlgMatchId = null;
  }

  function readDialogSets() {
    var sets = [];
    Array.prototype.forEach.call($('dlgSets').querySelectorAll('.score-row'), function (row) {
      var a = row.querySelector('[data-side=a]').value.trim();
      var b = row.querySelector('[data-side=b]').value.trim();
      if (a === '' && b === '') { sets.push(null); return; }
      sets.push([Number(a || 0), Number(b || 0)]);
    });
    return sets;
  }

  /** Prüft die Eingabe, färbt die Zeilen und gibt die bereinigten Sätze zurück (oder null). */
  function validateDialog() {
    var raw = readDialogSets();
    var msg = $('dlgMsg');
    var sets = [], err = '', warn = '';
    var sa = 0, sb = 0, decidedAt = -1;

    for (var i = 0; i < raw.length; i++) {
      var row = $('dlgSets').querySelectorAll('.score-row')[i];
      row.classList.remove('won-a', 'won-b');
      if (!raw[i]) continue;
      if (sets.length !== i && !err) err = 'Satz ' + (i + 1) + ': davor fehlt ein Ergebnis.';
      var pa = raw[i][0], pb = raw[i][1];
      if (pa === pb) { if (!err) err = 'Satz ' + (i + 1) + ' kann nicht unentschieden enden.'; continue; }
      if (decidedAt >= 0 && !err) err = 'Die Partie war nach Satz ' + (decidedAt + 1) + ' schon entschieden.';
      row.classList.add(pa > pb ? 'won-a' : 'won-b');
      if (pa > pb) sa++; else sb++;
      var hi = Math.max(pa, pb), lo = Math.min(pa, pb);
      if (hi < 11 || (hi - lo < 2)) {
        warn = 'Satz ' + (i + 1) + ' (' + pa + ':' + pb + ') ist ungewöhnlich – gespeichert wird er trotzdem.';
      }
      sets.push([pa, pb]);
      if (decidedAt < 0 && (sa >= 2 || sb >= 2)) decidedAt = i;
    }

    var done = sa >= 2 || sb >= 2;
    if (err) {
      msg.textContent = err; msg.className = 'dlg-msg err';
      $('dlgSave').disabled = true;
      return null;
    }
    if (!sets.length) {
      msg.textContent = 'Noch kein Ergebnis eingetragen.'; msg.className = 'dlg-msg';
      $('dlgSave').disabled = true;
      return null;
    }
    if (!done) {
      msg.textContent = 'Stand ' + sa + ':' + sb + ' – es fehlt noch ein Satz.';
      msg.className = 'dlg-msg warn';
      $('dlgSave').disabled = true;
      return null;
    }
    var m = matchById(state.dlgMatchId);
    var winner = sa > sb ? m.a : m.b;
    msg.textContent = warn || (winner + ' gewinnt ' + Math.max(sa, sb) + ':' + Math.min(sa, sb) + '.');
    msg.className = 'dlg-msg ' + (warn ? 'warn' : 'ok');
    $('dlgSave').disabled = false;
    return sets;
  }

  function saveDialog() {
    var sets = state.settings.points ? validateDialog() : state._quickSets;
    if (!sets || !sets.length) return;
    var id = state.dlgMatchId;
    closeDialog();
    runAction({ action: 'saveMatch', id: id, sets: sets })
      .then(function () { toast('Ergebnis gespeichert'); })
      .catch(function () {});
  }

  // ---------- Runden-Dialog ----------

  function openRoundDialog(id) {
    state.openRoundId = id;
    renderRoundDialogBody();
    $('dlgRound').hidden = false;
  }
  function closeRoundDialog() {
    state.openRoundId = null;
    $('dlgRound').hidden = true;
  }
  function renderRoundDialogBody() {
    var r = roundById(state.openRoundId);
    if (!r) { closeRoundDialog(); return; }
    var ms = matchesOfRound(r.id);
    $('dlgRoundTitle').textContent = fmtDateLong(r.datum) + (r.nr > 1 ? ' · Nr. ' + r.nr : '');
    $('dlgRoundSub').textContent = r.teilnehmer.join(', ') + (r.notiz ? ' · ' + r.notiz : '');

    var h = '';
    var tab = roundTable(ms);
    if (tab.length) {
      h += '<div class="table-scroll"><table><tr><th>Tagestabelle</th><th>Sp</th><th>S</th><th>N</th>' +
        '<th>Sätze</th><th>Bälle</th></tr>';
      tab.forEach(function (p, i) {
        h += '<tr><td>' + (i === 0 ? '🥇 ' : '') + esc(p.name) + '</td><td>' + p.sp + '</td>' +
          '<td>' + p.s + '</td><td>' + p.n + '</td><td>' + p.sg + ':' + p.sv + '</td>' +
          '<td class="dim">' + p.pg + ':' + p.pv + '</td></tr>';
      });
      h += '</table></div>';
    }

    // Kreuztabelle der Begegnung
    if (r.teilnehmer.length > 2) {
      var h2h = buildH2H(ms.filter(isDone));
      var names = r.teilnehmer.slice();
      h += '<h2 style="margin-top:14px">Kreuztabelle</h2><div class="table-scroll"><table class="matrix"><tr><th></th>' +
        names.map(function (n) { return '<th>' + esc(shortName(n, names)) + '</th>'; }).join('') + '</tr>';
      names.forEach(function (a) {
        h += '<tr><td>' + esc(a) + '</td>';
        names.forEach(function (b) {
          if (a === b) { h += '<td class="self">–</td>'; return; }
          var c = h2h[a] && h2h[a][b];
          h += '<td>' + (c ? c.sg + ':' + c.sv : '<span class="dim">·</span>') + '</td>';
        });
        h += '</tr>';
      });
      h += '</table></div><p class="chart-note">Sätze aus Sicht der Zeile.</p>';
    }

    h += '<h2 style="margin-top:14px">Partien</h2>';
    ms.forEach(function (m) { h += matchRowHtml(m); });

    // Extra-Partie (Revanche) innerhalb der Begegnung
    var opts = r.teilnehmer.map(function (n) { return '<option>' + esc(n) + '</option>'; }).join('');
    h += '<h2 style="margin-top:14px">Extra-Partie</h2>' +
      '<div class="inline-add">' +
      '<select id="exA">' + opts + '</select>' +
      '<select id="exB">' + opts + '</select>' +
      '<button class="btn" data-act="extra" data-round="' + esc(r.id) + '">Ansetzen</button>' +
      '</div>';

    h += '<div class="form-actions" style="margin-top:14px">' +
      '<button class="btn small danger" data-act="delround" data-round="' + esc(r.id) + '">Begegnung löschen</button>' +
      '</div>';

    $('dlgRoundBody').innerHTML = h;
    if (r.teilnehmer.length > 1) $('exB').selectedIndex = 1;
  }

  function addExtraMatch(roundId) {
    var r = roundById(roundId);
    if (!r || !$('exA')) return;
    var a = $('exA').value, b = $('exB').value;
    if (a === b) { toast('Zwei verschiedene Spieler wählen'); return; }
    var maxNr = matchesOfRound(roundId).reduce(function (x, m) { return Math.max(x, m.nr || 0); }, 0);
    runAction({ action: 'addMatch', match: { id: uid(), roundId: roundId, a: a, b: b, nr: maxNr + 1 } })
      .then(function () { toast('Extra-Partie angesetzt'); })
      .catch(function () {});
  }

  // ---------- Demo-Modus ----------

  function demoAction(body) {
    var d = state.data;
    switch (body.action) {
      case 'addPlayer':
        if (d.players.some(function (p) { return p.name.toLowerCase() === String(body.name).toLowerCase(); })) {
          throw new Error('Spieler gibt es schon');
        }
        d.players.push({ name: body.name, aktiv: true });
        break;
      case 'renamePlayer':
        d.players.forEach(function (p) { if (p.name === body.von) p.name = body.nach; });
        d.rounds.forEach(function (r) {
          r.teilnehmer = r.teilnehmer.map(function (t) { return t === body.von ? body.nach : t; });
        });
        d.matches.forEach(function (m) {
          if (m.a === body.von) m.a = body.nach;
          if (m.b === body.von) m.b = body.nach;
          if (m.sieger === body.von) m.sieger = body.nach;
        });
        break;
      case 'setActive':
        d.players.forEach(function (p) { if (p.name === body.name) p.aktiv = !!body.aktiv; });
        break;
      case 'deletePlayer':
        d.players = d.players.filter(function (p) { return p.name !== body.name; });
        break;
      case 'saveRound':
        var ex = d.rounds.filter(function (r) { return r.id === body.round.id; })[0];
        if (ex) Object.assign(ex, body.round);
        else d.rounds.push(Object.assign({}, body.round));
        body.matches.forEach(function (m) {
          if (d.matches.some(function (x) { return x.id === m.id; })) return;
          d.matches.push({
            id: m.id, roundId: body.round.id, datum: body.round.datum, nr: m.nr,
            a: m.a, b: m.b, sets: [], sa: 0, sb: 0, sieger: ''
          });
        });
        break;
      case 'addMatch':
        var rr = d.rounds.filter(function (r) { return r.id === body.match.roundId; })[0];
        d.matches.push({
          id: body.match.id, roundId: body.match.roundId, datum: rr ? rr.datum : todayIso(),
          nr: body.match.nr, a: body.match.a, b: body.match.b, sets: [], sa: 0, sb: 0, sieger: ''
        });
        break;
      case 'saveMatch':
        d.matches.forEach(function (m) {
          if (m.id !== body.id) return;
          m.sets = body.sets || [];
          var sa = 0, sb = 0;
          m.sets.forEach(function (s) { if (s[0] > s[1]) sa++; else sb++; });
          m.sa = sa; m.sb = sb;
          m.sieger = (sa >= 2 || sb >= 2) ? (sa > sb ? m.a : m.b) : '';
        });
        break;
      case 'deleteMatch':
        d.matches = d.matches.filter(function (m) { return m.id !== body.id; });
        break;
      case 'deleteRound':
        d.matches = d.matches.filter(function (m) { return m.roundId !== body.id; });
        d.rounds = d.rounds.filter(function (r) { return r.id !== body.id; });
        break;
    }
  }

  function makeDemoData() {
    var strength = { Tobias: 0.78, Markus: 0.62, Anna: 0.70, Jonas: 0.44, Lena: 0.55, Kai: 0.5 };
    var names = Object.keys(strength);
    var d = {
      players: names.map(function (n) { return { name: n, aktiv: true }; }),
      rounds: [], matches: []
    };
    var day = new Date();
    day.setDate(day.getDate() - 150);

    function simSet(sa, sb) {
      var p = Math.max(0.15, Math.min(0.85, 0.5 + (sa - sb) * 1.1));
      var aWins = Math.random() < p;
      var loser = Math.floor(Math.random() * 8) + 2;
      if (Math.random() < 0.14) { // Verlängerung
        var w = 12 + Math.floor(Math.random() * 4);
        return aWins ? [w, w - 2] : [w - 2, w];
      }
      return aWins ? [11, loser] : [loser, 11];
    }

    for (var r = 0; r < 14; r++) {
      day.setDate(day.getDate() + 7 + Math.floor(Math.random() * 5));
      var iso = day.getFullYear() + '-' + pad2(day.getMonth() + 1) + '-' + pad2(day.getDate());
      var pool = names.slice().sort(function () { return Math.random() - 0.5; });
      var teil = pool.slice(0, 2 + Math.floor(Math.random() * 4));
      if (teil.length < 2) teil = pool.slice(0, 2);
      var rid = uid();
      d.rounds.push({ id: rid, datum: iso, nr: 1, teilnehmer: teil, notiz: '' });
      var pairs = roundRobinPairs(teil);
      pairs.forEach(function (pr, i) {
        var sets = [], sa = 0, sb = 0;
        while (sa < 2 && sb < 2) {
          var s = simSet(strength[pr[0]], strength[pr[1]]);
          sets.push(s);
          if (s[0] > s[1]) sa++; else sb++;
        }
        d.matches.push({
          id: uid(), roundId: rid, datum: iso, nr: i + 1, a: pr[0], b: pr[1],
          sets: sets, sa: sa, sb: sb, sieger: sa > sb ? pr[0] : pr[1]
        });
      });
    }
    // letzte Begegnung teilweise offen lassen
    var last = d.rounds[d.rounds.length - 1];
    d.matches.filter(function (m) { return m.roundId === last.id; }).slice(-2).forEach(function (m) {
      m.sets = []; m.sa = 0; m.sb = 0; m.sieger = '';
    });
    return d;
  }

  function startDemo() {
    state.demo = true;
    localStorage.setItem(LS_DEMO, '1');
    var d = readJson(LS_DEMODATA);
    if (!d || !d.players || !d.players.length) {
      d = makeDemoData();
      localStorage.setItem(LS_DEMODATA, JSON.stringify(d));
    }
    setSync('🧪 Demo');
    applyData(d);
    toast('Demo-Modus – Beispieldaten geladen');
  }

  function endDemo() {
    state.demo = false;
    localStorage.removeItem(LS_DEMO);
    localStorage.removeItem(LS_DEMODATA);
    state.data = { players: [], rounds: [], matches: [] };
    loadRemote(false);
    toast('Demo beendet');
  }

  // ---------- Events ----------

  function wire() {
    $('tabbar').addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (b) switchView(b.dataset.view);
    });

    // --- Spielen
    $('nrPlayers').addEventListener('click', function (e) {
      var b = e.target.closest('[data-player]');
      if (!b) return;
      var n = b.dataset.player;
      var i = state.newRound.teilnehmer.indexOf(n);
      if (i >= 0) state.newRound.teilnehmer.splice(i, 1);
      else state.newRound.teilnehmer.push(n);
      renderNewRoundForm();
    });
    $('nrModus').addEventListener('change', renderNewRoundForm);
    $('btnStartRound').addEventListener('click', startRound);
    $('btnAddPlayerQuick').addEventListener('click', function () {
      var n = $('nrNewPlayer').value.trim();
      if (!n) return;
      runAction({ action: 'addPlayer', name: n }).then(function () {
        $('nrNewPlayer').value = '';
        state.newRound.teilnehmer.push(n);
        renderNewRoundForm();
      }).catch(function () {});
    });

    // Klicks auf Partien / Runden (überall per Delegation)
    document.addEventListener('click', function (e) {
      var act = e.target.closest('[data-act]');
      if (act) {
        var a = act.dataset.act;
        if (a === 'extra') { addExtraMatch(act.dataset.round); return; }
        if (a === 'openround') { openRoundDialog(act.dataset.round); return; }
        if (a === 'delround') {
          if (window.confirm('Diese Begegnung samt allen Partien löschen?')) {
            var rid = act.dataset.round;
            closeRoundDialog();
            runAction({ action: 'deleteRound', id: rid }).then(function () { toast('Begegnung gelöscht'); });
          }
          return;
        }
      }
      var mEl = e.target.closest('[data-match]');
      if (mEl) { openResultDialog(mEl.dataset.match); return; }
      var rEl = e.target.closest('.round-head[data-round]');
      if (rEl) { openRoundDialog(rEl.dataset.round); return; }
      var cell = e.target.closest('td.cell[data-a]');
      if (cell) {
        state.duel.pair = [cell.dataset.a, cell.dataset.b];
        renderDuelle();
        $('duelDetailCard').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        return;
      }
      var sortTh = e.target.closest('th[data-sort]');
      if (sortTh) {
        var k = sortTh.dataset.sort;
        if (state.rank.sort === k) state.rank.dir *= -1;
        else { state.rank.sort = k; state.rank.dir = k === 'name' ? 1 : -1; }
        renderRangliste();
        return;
      }
    });

    // --- Runden-Filter
    $('roundsYear').addEventListener('change', function () { state.rounds.year = this.value; renderRunden(); });
    $('roundsPlayer').addEventListener('change', function () { state.rounds.player = this.value; renderRunden(); });

    // --- Rangliste
    $('rankRange').addEventListener('change', function () { state.rank.range = this.value; renderRangliste(); });
    $('rankOnlyActive').addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b) return;
      state.rank.onlyActive = b.dataset.val;
      Array.prototype.forEach.call(this.querySelectorAll('button'), function (x) {
        x.classList.toggle('active', x === b);
      });
      renderRangliste();
    });

    // --- Duelle / Statistik
    $('duelRange').addEventListener('change', function () {
      state.duel.range = this.value; state.duel.pair = null; renderDuelle();
    });
    $('statRange').addEventListener('change', function () { state.stat.range = this.value; renderStatistik(); });

    // --- Ergebnis-Dialog
    $('dlgClose').addEventListener('click', closeDialog);
    $('dlgResult').addEventListener('click', function (e) { if (e.target === this) closeDialog(); });
    $('dlgSets').addEventListener('input', validateDialog);
    $('dlgSets').addEventListener('focusin', function (e) {
      if (e.target.tagName === 'INPUT') e.target.select();
    });
    $('dlgQuick').addEventListener('click', function (e) {
      var b = e.target.closest('[data-quick]');
      if (!b) return;
      var p = b.dataset.quick.split(':').map(Number);
      // Ohne Ballpunkte: Marker-Sätze 2:1 statt echter Punkte. Bewusst kein 11:x –
      // so sieht man in Sheet und Statistik sofort, dass hier keine Bälle erfasst wurden
      // (und Verlängerungs-/Zu-Null-Zähler springen nicht fälschlich an).
      var sets;
      if (p[0] === 2 && p[1] === 0) sets = [[2, 1], [2, 1]];
      else if (p[0] === 0 && p[1] === 2) sets = [[1, 2], [1, 2]];
      else if (p[0] === 2) sets = [[2, 1], [1, 2], [2, 1]];
      else sets = [[2, 1], [1, 2], [1, 2]];
      state._quickSets = sets;
      Array.prototype.forEach.call(this.querySelectorAll('button'), function (x) {
        x.classList.toggle('on', x === b);
      });
      $('dlgSave').disabled = false;
    });
    $('dlgSave').addEventListener('click', saveDialog);
    $('dlgReset').addEventListener('click', function () {
      var id = state.dlgMatchId;
      closeDialog();
      runAction({ action: 'saveMatch', id: id, sets: [] }).then(function () { toast('Ergebnis zurückgesetzt'); });
    });
    $('dlgDelete').addEventListener('click', function () {
      if (!window.confirm('Diese Partie ganz aus dem Spielplan löschen?')) return;
      var id = state.dlgMatchId;
      closeDialog();
      runAction({ action: 'deleteMatch', id: id }).then(function () { toast('Partie gelöscht'); });
    });

    // --- Runden-Dialog
    $('dlgRoundClose').addEventListener('click', closeRoundDialog);
    $('dlgRound').addEventListener('click', function (e) { if (e.target === this) closeRoundDialog(); });

    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (!$('dlgResult').hidden) closeDialog();
      else if (!$('dlgRound').hidden) closeRoundDialog();
    });

    // --- Setup
    $('btnConnect').addEventListener('click', function () {
      state.config.url = $('cfgUrl').value.trim();
      state.config.token = $('cfgToken').value.trim();
      localStorage.setItem(LS_CONFIG, JSON.stringify(state.config));
      if (state.demo) {
        state.demo = false;
        localStorage.removeItem(LS_DEMO);
      }
      $('connectMsg').textContent = 'Verbinde…';
      loadRemote(true).then(function () {
        $('connectMsg').textContent = state.data.matches.length
          ? 'Verbunden. ' + state.data.matches.length + ' Partien im Sheet.'
          : 'Verbunden. Noch keine Daten – Spieler anlegen und loslegen.';
      });
    });
    $('btnReload').addEventListener('click', function () { loadRemote(true); });
    $('cfgAutoRefresh').addEventListener('change', function () {
      state.settings.autoRefresh = this.checked;
      saveSettings();
      startAutoRefresh();
    });
    $('cfgPoints').addEventListener('change', function () {
      state.settings.points = this.checked;
      saveSettings();
    });
    $('btnAddPlayer').addEventListener('click', function () {
      var n = $('newPlayer').value.trim();
      if (!n) return;
      runAction({ action: 'addPlayer', name: n }).then(function () {
        $('newPlayer').value = '';
        toast('Spieler angelegt');
      }).catch(function () {});
    });
    $('playerList').addEventListener('click', function (e) {
      var b = e.target.closest('[data-pact]');
      if (!b) return;
      var name = b.dataset.name;
      if (b.dataset.pact === 'rename') {
        var neu = window.prompt('Neuer Name für ' + name + ':', name);
        if (!neu || neu.trim() === name) return;
        runAction({ action: 'renamePlayer', von: name, nach: neu.trim() })
          .then(function () {
            if (state.settings.me === name) { state.settings.me = neu.trim(); saveSettings(); }
            toast('Umbenannt – Historie wurde mitgezogen');
          }).catch(function () {});
      } else {
        var p = state.data.players.filter(function (x) { return x.name === name; })[0];
        runAction({ action: 'setActive', name: name, aktiv: !p.aktiv }).catch(function () {});
      }
    });
    $('playerList').addEventListener('change', function (e) {
      if (e.target.id !== 'cfgMe') return;
      state.settings.me = e.target.value;
      saveSettings();
      renderAll();
    });
    $('btnDemo').addEventListener('click', startDemo);
    $('btnDemoEnd').addEventListener('click', endDemo);

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && !state.demo && state.config.url) loadRemote(false);
    });
  }

  // ---------- Start ----------

  function init() {
    wire();
    $('nrDatum').value = todayIso();
    if (state.demo) {
      var d = readJson(LS_DEMODATA);
      if (!d || !d.players || !d.players.length) {
        d = makeDemoData();
        localStorage.setItem(LS_DEMODATA, JSON.stringify(d));
      }
      state.data = d;
      setSync('🧪 Demo');
      renderAll();
    } else {
      var cache = readJson(LS_CACHE);
      if (cache && cache.players) { state.data = cache; setSync('… Cache'); }
      renderAll();
      loadRemote(false);
    }
    startAutoRefresh();
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

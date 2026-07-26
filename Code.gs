/**
 * Kellerkönig – Google Apps Script Backend
 *
 * Einrichtung:
 * 1. Google Sheet erstellen (z. B. "Kellerkönig") – leer lassen
 * 2. Erweiterungen → Apps Script → diesen Code komplett einfügen
 * 3. TOKEN unten ändern (beliebige geheime Zeichenkette)
 * 4. Bereitstellen → Neue Bereitstellung → Typ "Web-App"
 *    - Ausführen als: Ich
 *    - Zugriff: Jeder
 * 5. Web-App-URL kopieren und zusammen mit dem Token in der App
 *    unter "Setup" eintragen. Dieselbe URL + Token bekommen alle Mitspieler.
 *
 * WICHTIG: Nach Code-Änderungen immer eine NEUE Bereitstellung anlegen
 * (bzw. neue Version) – sonst läuft der alte Code weiter.
 *
 * Nebenläufigkeit: alle Schreibvorgänge laufen unter LockService, und jede
 * Partie/Begegnung bringt ihre ID vom Client mit. Doppelt abgeschickte
 * Anlagen (wackliges Handynetz) erzeugen deshalb keine Doppel-Einträge.
 */

var TOKEN = 'HIER-EIGENES-GEHEIMES-TOKEN-EINTRAGEN';

var SHEET_SPIELER = 'Spieler';
var SHEET_BEGEGNUNGEN = 'Begegnungen';
var SHEET_PARTIEN = 'Partien';

var COLS_PARTIE = 15; // ID, BegegnungID, Datum, Nr, SpielerA, SpielerB, S1A..S3B, SaetzeA, SaetzeB, Sieger

function doGet(e) {
  try {
    if (!e.parameter || e.parameter.token !== TOKEN) {
      return json({ ok: false, error: 'Ungültiges Token' });
    }
    ensureSetup();
    return json({ ok: true, data: getAll() });
  } catch (err) {
    return json({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  try {
    var body = JSON.parse(e.postData.contents);
    if (body.token !== TOKEN) {
      return json({ ok: false, error: 'Ungültiges Token' });
    }
    ensureSetup();
    var lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      switch (body.action) {
        case 'addPlayer':    addPlayer(body.name); break;
        case 'renamePlayer': renamePlayer(body.von, body.nach); break;
        case 'setActive':    setActive(body.name, body.aktiv); break;
        case 'deletePlayer': deletePlayer(body.name); break;
        case 'saveRound':    saveRound(body.round, body.matches); break;
        case 'addMatch':     addMatch(body.match); break;
        case 'saveMatch':    saveMatch(body.id, body.sets); break;
        case 'deleteMatch':  deleteMatch(body.id); break;
        case 'deleteRound':  deleteRound(body.id); break;
        default: return json({ ok: false, error: 'Unbekannte Aktion: ' + body.action });
      }
    } finally {
      lock.releaseLock();
    }
    return json({ ok: true, data: getAll() });
  } catch (err) {
    return json({ ok: false, error: String(err) });
  }
}

// ---------- Spieler ----------

function addPlayer(name) {
  name = String(name || '').trim();
  if (!name) throw new Error('Name fehlt');
  var sh = sheet(SHEET_SPIELER);
  var rows = sh.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    if (norm(rows[i][0]) === norm(name)) throw new Error('Spieler "' + name + '" gibt es schon');
  }
  sh.appendRow([name, 'ja', nowIso()]);
}

/** Umbenennen inkl. Historie: Spieler-, Begegnungs- und Partienzeilen werden mitgezogen. */
function renamePlayer(von, nach) {
  von = String(von || '').trim();
  nach = String(nach || '').trim();
  if (!von || !nach) throw new Error('Name fehlt');
  if (norm(von) === norm(nach)) return;

  var psh = sheet(SHEET_SPIELER);
  var prows = psh.getDataRange().getValues();
  var found = 0;
  for (var i = 1; i < prows.length; i++) {
    if (norm(prows[i][0]) === norm(nach)) throw new Error('Name "' + nach + '" ist schon vergeben');
    if (norm(prows[i][0]) === norm(von)) found = i + 1;
  }
  if (!found) throw new Error('Spieler nicht gefunden');
  psh.getRange(found, 1).setValue(nach);

  // Begegnungen: Teilnehmerliste
  var bsh = sheet(SHEET_BEGEGNUNGEN);
  var brows = bsh.getDataRange().getValues();
  for (var b = 1; b < brows.length; b++) {
    var parts = splitList(brows[b][3]);
    var changed = false;
    for (var k = 0; k < parts.length; k++) {
      if (norm(parts[k]) === norm(von)) { parts[k] = nach; changed = true; }
    }
    if (changed) bsh.getRange(b + 1, 4).setValue(parts.join(', '));
  }

  // Partien: SpielerA (5), SpielerB (6), Sieger (15)
  var msh = sheet(SHEET_PARTIEN);
  var mrows = msh.getDataRange().getValues();
  for (var m = 1; m < mrows.length; m++) {
    if (norm(mrows[m][4]) === norm(von)) msh.getRange(m + 1, 5).setValue(nach);
    if (norm(mrows[m][5]) === norm(von)) msh.getRange(m + 1, 6).setValue(nach);
    if (norm(mrows[m][14]) === norm(von)) msh.getRange(m + 1, 15).setValue(nach);
  }
}

function setActive(name, aktiv) {
  var sh = sheet(SHEET_SPIELER);
  var row = findRow(sh, 1, name);
  if (!row) throw new Error('Spieler nicht gefunden');
  sh.getRange(row, 2).setValue(aktiv ? 'ja' : 'nein');
}

function deletePlayer(name) {
  var msh = sheet(SHEET_PARTIEN);
  var mrows = msh.getDataRange().getValues();
  for (var i = 1; i < mrows.length; i++) {
    if (norm(mrows[i][4]) === norm(name) || norm(mrows[i][5]) === norm(name)) {
      throw new Error('Spieler hat schon Partien – bitte nur auf "inaktiv" setzen');
    }
  }
  var sh = sheet(SHEET_SPIELER);
  var row = findRow(sh, 1, name);
  if (!row) throw new Error('Spieler nicht gefunden');
  sh.deleteRow(row);
}

// ---------- Begegnungen & Partien ----------

/**
 * round:   { id, datum:'YYYY-MM-DD', nr, teilnehmer:[Namen], notiz }
 * matches: [ { id, a, b, nr } ]  – Paarungen ohne Ergebnis
 * Idempotent: vorhandene IDs werden übersprungen bzw. aktualisiert.
 */
function saveRound(round, matches) {
  if (!round || !round.id) throw new Error('Begegnung fehlt');
  round.datum = normDate(round.datum);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(round.datum)) throw new Error('Ungültiges Datum: ' + round.datum);
  var teil = (round.teilnehmer || []).map(function (t) { return String(t).trim(); })
    .filter(function (t) { return t; });
  if (teil.length < 2) throw new Error('Mindestens 2 Spieler nötig');

  var bsh = sheet(SHEET_BEGEGNUNGEN);
  var brow = findRow(bsh, 1, round.id);
  var vals = [String(round.id), round.datum, Number(round.nr) || 1,
              teil.join(', '), String(round.notiz || ''), nowIso()];
  if (brow) {
    vals[5] = bsh.getRange(brow, 6).getValue() || nowIso();
    bsh.getRange(brow, 1, 1, 6).setValues([vals]);
  } else {
    bsh.appendRow(vals);
  }

  var msh = sheet(SHEET_PARTIEN);
  var have = {};
  var mrows = msh.getDataRange().getValues();
  for (var i = 1; i < mrows.length; i++) have[String(mrows[i][0])] = true;

  var add = [];
  (matches || []).forEach(function (m) {
    if (!m || !m.id || have[String(m.id)]) return;
    have[String(m.id)] = true;
    add.push(matchRow(m.id, round.id, round.datum, m.nr, m.a, m.b, []));
  });
  if (add.length) {
    msh.getRange(msh.getLastRow() + 1, 1, add.length, COLS_PARTIE).setValues(add);
  }
}

/** match: { id, roundId, a, b, nr } – Extra-Partie (Revanche) in bestehender Begegnung */
function addMatch(m) {
  if (!m || !m.id) throw new Error('Partie fehlt');
  var msh = sheet(SHEET_PARTIEN);
  if (findRow(msh, 1, m.id)) return; // schon da – doppelt abgeschickt
  var bsh = sheet(SHEET_BEGEGNUNGEN);
  var brow = findRow(bsh, 1, m.roundId);
  if (!brow) throw new Error('Begegnung nicht gefunden');
  var datum = normDate(bsh.getRange(brow, 2).getValue());
  msh.appendRow(matchRow(m.id, m.roundId, datum, m.nr, m.a, m.b, []));
}

/** sets: [[pa,pb], …] – leeres Array setzt die Partie zurück */
function saveMatch(id, sets) {
  var msh = sheet(SHEET_PARTIEN);
  var row = findRow(msh, 1, id);
  if (!row) throw new Error('Partie nicht gefunden');
  sets = cleanSets(sets);
  var cur = msh.getRange(row, 1, 1, COLS_PARTIE).getValues()[0];
  msh.getRange(row, 1, 1, COLS_PARTIE)
    .setValues([matchRow(cur[0], cur[1], normDate(cur[2]), cur[3], cur[4], cur[5], sets)]);
}

function deleteMatch(id) {
  var msh = sheet(SHEET_PARTIEN);
  var row = findRow(msh, 1, id);
  if (!row) throw new Error('Partie nicht gefunden');
  msh.deleteRow(row);
}

function deleteRound(id) {
  var msh = sheet(SHEET_PARTIEN);
  var rows = msh.getDataRange().getValues();
  for (var i = rows.length - 1; i >= 1; i--) {
    if (String(rows[i][1]) === String(id)) msh.deleteRow(i + 1);
  }
  var bsh = sheet(SHEET_BEGEGNUNGEN);
  var brow = findRow(bsh, 1, id);
  if (brow) bsh.deleteRow(brow);
}

// ---------- Lesen ----------

function getAll() {
  var players = sheet(SHEET_SPIELER).getDataRange().getValues().slice(1)
    .filter(function (r) { return String(r[0]).trim() !== ''; })
    .map(function (r) {
      return { name: String(r[0]).trim(), aktiv: String(r[1]).toLowerCase() !== 'nein' };
    });

  var rounds = sheet(SHEET_BEGEGNUNGEN).getDataRange().getValues().slice(1)
    .filter(function (r) { return String(r[0]).trim() !== ''; })
    .map(function (r) {
      return {
        id: String(r[0]),
        datum: normDate(r[1]),
        nr: Number(r[2]) || 1,
        teilnehmer: splitList(r[3]),
        notiz: String(r[4] == null ? '' : r[4])
      };
    });

  var matches = sheet(SHEET_PARTIEN).getDataRange().getValues().slice(1)
    .filter(function (r) { return String(r[0]).trim() !== '' && String(r[4]).trim() !== ''; })
    .map(function (r) {
      var sets = [];
      for (var s = 0; s < 3; s++) {
        var pa = r[6 + s * 2], pb = r[7 + s * 2];
        if ((pa === '' || pa == null) && (pb === '' || pb == null)) continue;
        pa = Number(pa) || 0; pb = Number(pb) || 0;
        if (pa === 0 && pb === 0) continue;
        sets.push([pa, pb]);
      }
      var res = calcResult(sets);
      return {
        id: String(r[0]),
        roundId: String(r[1]),
        datum: normDate(r[2]),
        nr: Number(r[3]) || 0,
        a: String(r[4]).trim(),
        b: String(r[5]).trim(),
        sets: sets,
        sa: res.sa,
        sb: res.sb,
        // Sieger immer aus den Sätzen abgeleitet – so stimmt es auch bei
        // von Hand ins Sheet getippten Zeilen.
        sieger: res.done ? (res.sa > res.sb ? String(r[4]).trim() : String(r[5]).trim()) : ''
      };
    });

  return { players: players, rounds: rounds, matches: matches };
}

// ---------- Hilfsfunktionen ----------

function calcResult(sets) {
  var sa = 0, sb = 0;
  for (var i = 0; i < sets.length; i++) {
    var pa = Number(sets[i][0]) || 0, pb = Number(sets[i][1]) || 0;
    if (pa === pb) continue;
    if (pa > pb) sa++; else sb++;
  }
  return { sa: sa, sb: sb, done: sa >= 2 || sb >= 2 };
}

function cleanSets(sets) {
  var out = [];
  (sets || []).forEach(function (s) {
    if (!s) return;
    var pa = Number(s[0]) || 0, pb = Number(s[1]) || 0;
    if (pa < 0 || pb < 0) throw new Error('Negative Punkte');
    if (pa === 0 && pb === 0) return;
    if (pa === pb) throw new Error('Ein Satz kann nicht unentschieden enden');
    out.push([pa, pb]);
  });
  if (out.length > 3) throw new Error('Mehr als 3 Sätze (Best-of-3)');
  var sa = 0, sb = 0, cut = -1;
  for (var i = 0; i < out.length; i++) {
    if (out[i][0] > out[i][1]) sa++; else sb++;
    if (cut < 0 && (sa >= 2 || sb >= 2)) cut = i;
  }
  if (cut >= 0 && cut < out.length - 1) throw new Error('Sätze nach der Entscheidung eingetragen');
  return out;
}

function matchRow(id, roundId, datum, nr, a, b, sets) {
  var row = [String(id), String(roundId), String(datum), Number(nr) || 0,
             String(a).trim(), String(b).trim()];
  for (var s = 0; s < 3; s++) {
    if (sets[s]) { row.push(Number(sets[s][0]), Number(sets[s][1])); }
    else { row.push('', ''); }
  }
  var res = calcResult(sets);
  row.push(sets.length ? res.sa : '', sets.length ? res.sb : '');
  row.push(res.done ? (res.sa > res.sb ? String(a).trim() : String(b).trim()) : '');
  return row;
}

function findRow(sh, col, value) {
  var rows = sh.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    if (norm(rows[i][col - 1]) === norm(value)) return i + 1;
  }
  return 0;
}

function splitList(v) {
  return String(v == null ? '' : v).split(',')
    .map(function (s) { return s.trim(); })
    .filter(function (s) { return s; });
}

function norm(v) { return String(v == null ? '' : v).trim().toLowerCase(); }

function nowIso() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm');
}

/** Beliebige Datumszelle/-eingabe → 'YYYY-MM-DD'. Duck-Typing statt instanceof,
 *  weil instanceof Date bei Werten aus getValues() im V8-Kontext fehlschlagen kann. */
function normDate(v) {
  if (v && typeof v.getTime === 'function' && !isNaN(v.getTime())) {
    return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }
  var s = String(v == null ? '' : v).trim();
  var m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return m[1] + '-' + m[2] + '-' + m[3];
  m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  var d = new Date(s);
  if (!isNaN(d.getTime())) {
    return Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }
  return s;
}

function ensureSetup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  if (!ss.getSheetByName(SHEET_SPIELER)) {
    var psh = ss.insertSheet(SHEET_SPIELER);
    psh.appendRow(['Name', 'Aktiv', 'Angelegt']);
    psh.setFrozenRows(1);
  }

  if (!ss.getSheetByName(SHEET_BEGEGNUNGEN)) {
    var bsh = ss.insertSheet(SHEET_BEGEGNUNGEN);
    bsh.appendRow(['ID', 'Datum', 'Nr', 'Teilnehmer', 'Notiz', 'Angelegt']);
    bsh.setFrozenRows(1);
    bsh.getRange('A:B').setNumberFormat('@');
  }

  if (!ss.getSheetByName(SHEET_PARTIEN)) {
    var msh = ss.insertSheet(SHEET_PARTIEN);
    msh.appendRow(['ID', 'BegegnungID', 'Datum', 'Nr', 'SpielerA', 'SpielerB',
                   'S1A', 'S1B', 'S2A', 'S2B', 'S3A', 'S3B',
                   'SaetzeA', 'SaetzeB', 'Sieger']);
    msh.setFrozenRows(1);
    msh.getRange('A:C').setNumberFormat('@');
  }
}

function sheet(name) {
  return SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

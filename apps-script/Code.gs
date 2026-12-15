/**
 * The Bureau · Photos des bureaux — service d'envoi vers Google Drive
 * ---------------------------------------------------------------------------
 * Reçoit les photos de l'application photos.thebureau.paris et les range dans :
 *   HOSPITALITY › ADMIN › Photos des bureaux › TB IV › D104 › D104_A1_allumee.jpg
 * Tient un index (Google Sheet « Index photos des bureaux ») avec une colonne
 * « Validée » : seules les photos validées pourront être publiées plus tard sur
 * Team Lounge et Broker Lounge.
 *
 * Sécurité : chaque requête porte le jeton Google (ID token) du concierge connecté.
 * Le script vérifie qu'il est émis pour notre application (CLIENT_ID) et pour un
 * compte @thebureau.paris. Aucun autre accès n'est possible.
 *
 * Installation : voir apps-script/INSTALLATION.md
 */

var ROOT_FOLDER_ID = '1m8pbnGzUApWMHasWVW_XoOAhUoIeiw6U'; // Photos des bureaux
var DOMAIN = 'thebureau.paris';
var SITE_LABELS = { I: 'TB I', II: 'TB II', III: 'TB III', IV: 'TB IV' };
var ANGLES = ['A1', 'A2', 'A3', 'L'];
var LIGHTS = ['allumee', 'eteinte'];
var INDEX_NAME = 'Index photos des bureaux';
var HEADERS = ['Site', 'Bureau', 'Angle', 'Lumière', 'Fichier', 'Lien', 'ID fichier', 'Date', 'Auteur', 'Validée', 'Notes', 'Statut', 'Motif du refus', 'Photo principale', 'Revue par'];
/* Colonnes (1 = A) */
var C_FILE = 5, C_ID = 7, C_OK = 10, C_STATUT = 12, C_MOTIF = 13, C_MAIN = 14, C_BY = 15;
/* Administrateurs (validation) : propriété du script ADMINS (adresses séparées par des virgules), sinon Thomas */
var DEFAULT_ADMINS = 'thomas.bougeard@thebureau.paris';

/* ----------------------------------------------------------------------- */

function doGet(e) {
  try {
    var p = (e && e.parameter) || {};
    if (p.action === 'ping') return json_({ ok: true, service: 'photos', version: 5 });
    /* Diagnostic sans secret : indique seulement si CLIENT_ID est renseigné et s'il correspond à l'application */
    if (p.action === 'diag') { var cid = clientId_(); return json_({ ok: true, version: 2, clientIdSet: !!cid, clientIdMatches: !!cid && cid === String(p.cid || '').trim(), indexSet: !!PropertiesService.getScriptProperties().getProperty('INDEX_ID') }); }
    var user = verify_(p.idToken);
    if (p.action === 'status') return json_({ ok: true, user: user.email, admin: isAdmin_(user), refs: status_() });
    if (p.action === 'image') return json_({ ok: true, data: image_(String(p.id || '')) });
    if (p.action === 'thumbs') return json_({ ok: true, thumbs: thumbs_(String(p.ref || '')) });
    return json_({ ok: false, error: 'action inconnue' });
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err), auth: !!err.auth });
  }
}

function doPost(e) {
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var user = verify_(body.idToken);
    if (body.action === 'upload') return json_(upload_(body, user));
    if (body.action === 'review') { mustAdmin_(user); return json_(review_(body.items || [], user)); }
    if (body.action === 'main') { mustAdmin_(user); return json_(setMain_(String(body.ref || ''), String(body.key || ''))); }
    return json_({ ok: false, error: 'action inconnue' });
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err), auth: !!err.auth });
  }
}

/* ----------------------------------------------------------------------- */

function upload_(b, user) {
  var site = String(b.site || ''), ref = String(b.ref || '').trim();
  var angle = String(b.angle || ''), light = String(b.light || 'allumee');
  if (!SITE_LABELS[site]) throw new Error('site invalide');
  if (!/^[0-9A-Za-zÀ-ÿ ._\-]{1,40}$/.test(ref)) throw new Error('référence invalide');
  if (ANGLES.indexOf(angle) < 0) throw new Error('angle invalide');
  if (LIGHTS.indexOf(light) < 0) throw new Error('lumière invalide');
  var data = String(b.data || '').replace(/^data:image\/jpeg;base64,/, '');
  if (!data || data.length > 15 * 1024 * 1024) throw new Error('image absente ou trop lourde');

  var bytes = Utilities.base64Decode(data);
  var stamp = Utilities.formatDate(new Date(), 'Europe/Paris', 'yyyyMMdd-HHmmss');
  var name = angle === 'L' ? (ref + '_libre_' + stamp + '.jpg') : (ref + '_' + angle + '_' + light + '.jpg');
  var blob = Utilities.newBlob(bytes, 'image/jpeg', name);

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var folder = sub_(sub_(DriveApp.getFolderById(ROOT_FOLDER_ID), SITE_LABELS[site]), ref);
    /* Une nouvelle prise remplace l'ancienne (l'ancienne part à la corbeille du Drive) */
    if (angle !== 'L') { var old = folder.getFilesByName(name); while (old.hasNext()) old.next().setTrashed(true); }
    var file = folder.createFile(blob);
    file.setDescription('Photo ' + ref + ' · ' + angle + ' · ' + light + ' · par ' + user.email);

    var sh = index_();
    var now = Utilities.formatDate(new Date(), 'Europe/Paris', 'dd/MM/yyyy HH:mm');
    var at = angle === 'L' ? -1 : findRow_(sh, ref, angle, light);
    var keepMain = at > 0 ? sh.getRange(at, C_MAIN).getValue() === true : false;
    var row = [SITE_LABELS[site], ref, angle, light === 'eteinte' ? 'éteinte' : 'allumée', name, file.getUrl(), file.getId(), now, user.email, false, '', 'à valider', '', keepMain, ''];
    if (at > 0) { sh.getRange(at, 1, 1, row.length).setValues([row]); }
    else { sh.appendRow(row); at = sh.getLastRow(); }
    sh.getRange(at, C_MAIN).insertCheckboxes(); sh.getRange(at, C_MAIN).setValue(keepMain);
    sh.getRange(at, 10).insertCheckboxes(); /* Validée : décochée à chaque nouvelle prise */
    sh.getRange(at, 10).setValue(false);
  } finally { lock.releaseLock(); }

  return { ok: true, id: file.getId(), url: file.getUrl(), name: name };
}

/* Vignettes d'un bureau (aperçus dans l'application) : { A1_allumee: 'data:image/png;base64,…' } */
function thumbs_(ref) {
  var sh = index_(), n = sh.getLastRow(), out = {};
  if (n < 2 || !ref) return out;
  sh.getRange(2, 1, n - 1, HEADERS.length).getValues().forEach(function (r) {
    if (String(r[1]) !== ref || !r[6]) return;
    var key = r[2] === 'L' ? ('L_' + r[4]) : (r[2] + '_' + (r[3] === 'éteinte' ? 'eteinte' : 'allumee'));
    try { out[key] = thumbOf_(String(r[6])); } catch (e) {}
  });
  return out;
}

/* Vignette d'une photo. Une photo « redressée » sur le Drive garde souvent ses pixels couchés avec une simple
   étiquette EXIF d'orientation, que la vignette Drive ne suit pas toujours : dans ce cas on renvoie l'image
   d'origine, que le navigateur affiche à l'endroit puis réduit lui-même. */
function thumbOf_(id) {
  var f = DriveApp.getFileById(id), ck = 'or_' + id + '_' + f.getLastUpdated().getTime(), cache = CacheService.getScriptCache();
  var o = cache.get(ck), blob = null;
  if (o === null) { blob = f.getBlob(); o = String(exifOrientation_(blob.getBytes())); cache.put(ck, o, 21600); }
  if (+o > 1) { blob = blob || f.getBlob(); return 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes()); }
  var t = f.getThumbnail(); return t ? 'data:' + t.getContentType() + ';base64,' + Utilities.base64Encode(t.getBytes()) : null;
}
/* Lit l'orientation EXIF (balise 0x0112) d'un JPEG ; 1 si absente */
function exifOrientation_(b) {
  var u = function (i) { return b[i] & 255; };
  if (b.length < 4 || u(0) !== 0xFF || u(1) !== 0xD8) return 1;
  var p = 2;
  while (p + 4 < b.length && p < 131072) {
    if (u(p) !== 0xFF) return 1;
    var m = u(p + 1), len = (u(p + 2) << 8) | u(p + 3);
    if (m === 0xDA || m === 0xD9) return 1;
    if (m === 0xE1 && u(p + 4) === 0x45 && u(p + 5) === 0x78 && u(p + 6) === 0x69 && u(p + 7) === 0x66) {
      var t = p + 10, le = u(t) === 0x49;
      var r16 = function (i) { return le ? (u(i) | (u(i + 1) << 8)) : ((u(i) << 8) | u(i + 1)); };
      var r32 = function (i) { return le ? (u(i) | (u(i + 1) << 8) | (u(i + 2) << 16) | (u(i + 3) << 24)) : ((u(i) << 24) | (u(i + 1) << 16) | (u(i + 2) << 8) | u(i + 3)); };
      var ifd = t + r32(t + 4), n = r16(ifd);
      for (var k = 0; k < n; k++) { var e = ifd + 2 + k * 12; if (r16(e) === 0x0112) return r16(e + 8) || 1; }
      return 1;
    }
    p += 2 + len;
  }
  return 1;
}

/* État par bureau : { D104: { A1_allumee: {t, by, id}, ... } } */
function status_() {
  var sh = index_(), n = sh.getLastRow();
  var out = {};
  if (n < 2) return out;
  var v = sh.getRange(2, 1, n - 1, HEADERS.length).getValues();
  v.forEach(function (r) {
    var ref = r[1], angle = r[2], light = r[3] === 'éteinte' ? 'eteinte' : 'allumee';
    if (!ref) return;
    out[ref] = out[ref] || {};
    var key = angle === 'L' ? ('L_' + r[4]) : (angle + '_' + light);
    out[ref][key] = { t: String(r[7]), by: String(r[8]), id: String(r[6]), st: stateOf_(r), why: String(r[C_MOTIF - 1] || ''), main: r[C_MAIN - 1] === true };
  });
  return out;
}

function stateOf_(r) {
  if (r[C_OK - 1] === true) return 'ok';
  return String(r[C_STATUT - 1] || '') === 'refusée' ? 'ko' : 'pending';
}
function keyOf_(r) { return r[2] === 'L' ? ('L_' + r[4]) : (r[2] + '_' + (r[3] === 'éteinte' ? 'eteinte' : 'allumee')); }
function rowsOf_(sh, ref) {
  var n = sh.getLastRow(), out = [];
  if (n < 2) return out;
  sh.getRange(2, 1, n - 1, HEADERS.length).getValues().forEach(function (r, i) { if (String(r[1]) === ref) out.push({ at: i + 2, r: r, key: keyOf_(r) }); });
  return out;
}

/* Validation : items = [{ ref, key, decision: 'ok' | 'ko' | 'reset', why }] */
function review_(items, user) {
  var sh = index_(), done = 0, now = Utilities.formatDate(new Date(), 'Europe/Paris', 'dd/MM/yyyy HH:mm');
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    items.slice(0, 200).forEach(function (it) {
      rowsOf_(sh, String(it.ref || '')).forEach(function (x) {
        if (x.key !== String(it.key || '')) return;
        var d = String(it.decision || '');
        var ok = d === 'ok', statut = d === 'ok' ? 'validée' : (d === 'ko' ? 'refusée' : 'à valider');
        sh.getRange(x.at, C_OK).setValue(ok);
        sh.getRange(x.at, C_STATUT, 1, 2).setValues([[statut, d === 'ko' ? String(it.why || '').slice(0, 120) : '']]);
        sh.getRange(x.at, C_BY).setValue(d === 'reset' ? '' : (user.email + ' · ' + now));
        done++;
      });
    });
  } finally { lock.releaseLock(); }
  return { ok: true, updated: done };
}

/* Photo principale d'un bureau (vignette sur Team Lounge / Broker Lounge) */
function setMain_(ref, key) {
  var sh = index_(), found = false;
  rowsOf_(sh, ref).forEach(function (x) { var m = x.key === key; if (m) found = true; sh.getRange(x.at, C_MAIN).insertCheckboxes(); sh.getRange(x.at, C_MAIN).setValue(m); });
  if (!found) throw new Error('photo introuvable');
  return { ok: true };
}

/* Image en grand (affichage plein écran) : uniquement un fichier présent dans l'index */
function image_(id) {
  var sh = index_(), n = sh.getLastRow();
  if (!id || n < 2) throw new Error('photo introuvable');
  var ids = sh.getRange(2, C_ID, n - 1, 1).getValues().map(function (r) { return String(r[0]); });
  if (ids.indexOf(id) < 0) throw new Error('photo introuvable');
  var b = DriveApp.getFileById(id).getBlob();
  return 'data:' + b.getContentType() + ';base64,' + Utilities.base64Encode(b.getBytes());
}

function admins_() { return String(PropertiesService.getScriptProperties().getProperty('ADMINS') || DEFAULT_ADMINS).toLowerCase().split(/[,;\s]+/).filter(String); }
function isAdmin_(user) { return admins_().indexOf(String(user.email || '').toLowerCase()) >= 0; }
function mustAdmin_(user) { if (!isAdmin_(user)) { var e = new Error('réservé à l\'administrateur'); throw e; } }

/* ----------------------------------------------------------------------- */

function verify_(idToken) {
  function deny(msg) { var e = new Error(msg); e.auth = true; throw e; }
  if (!idToken) deny('connexion requise');
  var cache = CacheService.getScriptCache();
  var hit = cache.get('tok_' + idToken.slice(-40));
  if (hit) return JSON.parse(hit);
  var res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken), { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) deny('session expirée');
  var t = JSON.parse(res.getContentText());
  var clientId = clientId_();
  if (!clientId || t.aud !== clientId) deny('application non reconnue');
  if (t.hd !== DOMAIN || String(t.email_verified) !== 'true') deny('compte @' + DOMAIN + ' requis');
  if (Number(t.exp) * 1000 < Date.now()) deny('session expirée');
  var user = { email: t.email, name: t.name || t.email };
  cache.put('tok_' + idToken.slice(-40), JSON.stringify(user), 600);
  return user;
}

function clientId_() {
  return String(PropertiesService.getScriptProperties().getProperty('CLIENT_ID') || '').trim().replace(/^["']|["']$/g, '').trim();
}

function index_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('INDEX_ID');
  if (id) {
    try {
      var s0 = SpreadsheetApp.openById(id).getSheets()[0];
      if (s0.getLastColumn() < HEADERS.length) s0.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold').setBackground('#1E4035').setFontColor('#F5EFE5');
      return s0;
    } catch (e) { /* recréé ci-dessous */ }
  }
  var ss = SpreadsheetApp.create(INDEX_NAME);
  DriveApp.getFileById(ss.getId()).moveTo(DriveApp.getFolderById(ROOT_FOLDER_ID));
  var sh = ss.getSheets()[0];
  sh.setName('Photos');
  sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold').setBackground('#1E4035').setFontColor('#F5EFE5');
  sh.setFrozenRows(1);
  props.setProperty('INDEX_ID', ss.getId());
  return sh;
}

function findRow_(sh, ref, angle, light) {
  var n = sh.getLastRow(); if (n < 2) return -1;
  var v = sh.getRange(2, 2, n - 1, 3).getValues();
  var l = light === 'eteinte' ? 'éteinte' : 'allumée';
  for (var i = 0; i < v.length; i++) if (String(v[i][0]) === ref && v[i][1] === angle && v[i][2] === l) return i + 2;
  return -1;
}

function sub_(parent, name) {
  var it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* À lancer une fois à la main depuis l'éditeur : autorise l'accès au Drive et crée l'index. */
function installer() {
  DriveApp.getFolderById(ROOT_FOLDER_ID).getName();
  var sh = index_();
  Logger.log('Index prêt : ' + sh.getParent().getUrl());
  Logger.log('CLIENT_ID configuré : ' + (PropertiesService.getScriptProperties().getProperty('CLIENT_ID') ? 'oui' : 'NON (voir INSTALLATION.md, étape 3)'));
}

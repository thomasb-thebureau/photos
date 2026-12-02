/* The Bureau · Photos des bureaux — application concierges
   Liste des bureaux (data.json de Team Lounge) → prise de vue guidée par angle → envoi au Drive (Apps Script). */
(function () {
  'use strict';
  var C = window.PHOTOS_CONFIG || {};
  var DEMO = !C.SCRIPT_URL || !C.GOOGLE_CLIENT_ID || /[?&]demo\b/.test(location.search);

  var SITES = [{ id: 'I', lbl: 'TB I' }, { id: 'II', lbl: 'TB II' }, { id: 'III', lbl: 'TB III' }, { id: 'IV', lbl: 'TB IV' }];
  var ANGLES = {
    A1: { tab: 'A1 · Porte', name: 'Depuis la porte', hint: "Angle 1 · depuis la porte : vue d'ensemble du bureau. Téléphone à l'horizontale, à hauteur d'yeux." },
    A2: { tab: 'A2 · Contrechamp', name: 'Contrechamp', hint: "Angle 2 · contrechamp : dos à la fenêtre, vers la porte. Téléphone à l'horizontale, à hauteur d'yeux." },
    A3: { tab: 'A3 · Fenêtre', name: 'Vue fenêtre', hint: "Angle 3 · vue fenêtre : depuis un poste, montrez la vue et la lumière naturelle." },
    L:  { tab: '+ Libre', name: 'Photo libre', hint: "Photo libre : un détail utile (rangement, vue extérieure, équipement…)." }
  };
  /* Emplacements affichés pour chaque bureau, dans l'ordre de la tournée */
  var SLOTS = [
    { a: 'A1', l: 'allumee', req: true },
    { a: 'A1', l: 'eteinte', req: true, ghostOf: 'A1_allumee' },
    { a: 'A2', l: 'allumee', req: true },
    { a: 'A3', l: 'allumee', req: false }
  ];
  var REQUIRED = ['A1_allumee', 'A1_eteinte', 'A2_allumee'];

  var S = {
    token: null, user: null, offices: [], status: {}, thumbs: {}, jobs: {}, _thumbReq: {},
    site: null, showOcc: false, q: '', ref: null,
    cam: { angle: 'A1', light: 'allumee', stream: null, shot: null }
  };
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function toast(msg) { var t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(t._h); t._h = setTimeout(function () { t.classList.remove('on'); }, 2600); }
  function show(id) { ['vLogin', 'vList', 'vOffice', 'vCam'].forEach(function (v) { $(v).classList.toggle('on', v === id); }); window.scrollTo(0, 0); }
  function key(a, l) { return a + '_' + l; }
  function floorLbl(e) { e = Number(e) || 0; return e === 0 ? 'Rez-de-chaussée' : (e === 1 ? '1er étage' : e + 'e étage'); }
  function natural(a, b) { return String(a).localeCompare(String(b), 'fr', { numeric: true }); }

  /* ====================== Connexion ====================== */
  function b64urlJson(part) { var s = part.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return JSON.parse(decodeURIComponent(escape(atob(s)))); }
  function setToken(tok) {
    var p = b64urlJson(tok.split('.')[1]);
    if (p.hd !== C.DOMAIN) { loginError('Utilisez votre compte @' + C.DOMAIN + '.'); return false; }
    S.token = tok; S.user = { email: p.email, name: p.given_name || p.name || p.email, exp: p.exp * 1000 };
    try { localStorage.setItem('tb_ph_tok', tok); } catch (e) {}
    return true;
  }
  function loginError(msg) { var e = $('loginErr'); e.textContent = msg; e.style.display = msg ? 'block' : 'none'; }
  /* noAuto : après un refus du serveur, pas de reconnexion automatique (sinon boucle connexion / refus) */
  function logout(msg, noAuto) {
    S.token = null; S.user = null;
    try { localStorage.removeItem('tb_ph_tok'); } catch (e) {}
    if (window.google && google.accounts && google.accounts.id) google.accounts.id.disableAutoSelect();
    show('vLogin'); loginError(msg || '');
    initGoogle(noAuto);
  }
  var _gInit = false;
  function initGoogle(noAuto) {
    if (DEMO) return;
    function go() {
      if (!_gInit) {
        google.accounts.id.initialize({ client_id: C.GOOGLE_CLIENT_ID, hd: C.DOMAIN, auto_select: true, ux_mode: 'popup', itp_support: true,
          callback: function (r) { loginError(''); if (!(r && r.credential && setToken(r.credential))) return; if (S._started) { $('reauth').classList.remove('on'); retryAuthJobs(); toast('Reconnecté · envoi des photos en attente'); } else start(); } });
        _gInit = true;
      }
      $('gBtn').innerHTML = '';
      google.accounts.id.renderButton($('gBtn'), { theme: 'outline', size: 'large', shape: 'rectangular', text: 'signin_with', locale: 'fr', width: 300 });
      if (!noAuto) google.accounts.id.prompt();
    }
    if (window.google && google.accounts && google.accounts.id) return go();
    var s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true; s.onload = go;
    s.onerror = function () { loginError('Impossible de charger la connexion Google. Vérifiez le réseau.'); };
    document.head.appendChild(s);
  }

  /* ====================== API (Apps Script) ====================== */
  function api(method, payload) {
    if (DEMO) return new Promise(function (res) { setTimeout(function () { res(method === 'status' ? { ok: true, refs: S.status } : (method === 'thumbs' ? { ok: true, thumbs: {} } : { ok: true, id: 'demo' })); }, 500); });
    var p = (method === 'status' || method === 'thumbs')
      ? fetch(C.SCRIPT_URL + '?action=' + method + '&idToken=' + encodeURIComponent(S.token) + (payload && payload.ref ? '&ref=' + encodeURIComponent(payload.ref) : ''))
      : fetch(C.SCRIPT_URL, { method: 'POST', body: JSON.stringify(Object.assign({ action: 'upload', idToken: S.token }, payload)) });
    return p.then(function (r) { return r.json(); }).then(function (j) {
      if (!j.ok && j.auth) {
        if (S._started && !/non reconnue|requis/.test(j.error || '')) { var e = new Error('connexion expirée'); e.auth = true; reauth(); throw e; }
        logout(authMsg(j.error), true); throw new Error(j.error);
      }
      if (!j.ok) throw new Error(j.error || 'Erreur');
      return j;
    });
  }

  /* Jeton expiré en cours de tournée : bandeau de reconnexion, les photos restent en attente puis repartent seules */
  function reauth() {
    if (DEMO || $('reauth').classList.contains('on')) return;
    $('reauth').classList.add('on');
    if (window.google && google.accounts && google.accounts.id) {
      $('reauthBtn').innerHTML = '';
      google.accounts.id.renderButton($('reauthBtn'), { theme: 'filled_black', size: 'medium', text: 'continue_with', locale: 'fr' });
      google.accounts.id.prompt();
    }
  }
  function retryAuthJobs() { Object.keys(S.jobs).forEach(function (id) { var j = S.jobs[id]; if (j.st === 'ko' && j.auth) upload(j.b, j.a, j.l, j.k, j.data); }); }
  function authMsg(err) {
    var e = String(err || '');
    if (/application non reconnue/.test(e)) return "Connexion refusée par le serveur : le script ne reconnaît pas l'application. Vérifiez la propriété CLIENT_ID du script Google (Paramètres du projet › Propriétés du script), puis redéployez une nouvelle version.";
    if (/requis/.test(e)) return 'Connexion refusée : utilisez un compte @' + C.DOMAIN + '.';
    if (/expir/.test(e)) return 'Connexion refusée : jeton Google refusé ou expiré. Réessayez ; si cela persiste, signalez « jeton refusé ».';
    return 'Connexion refusée par le serveur : ' + e;
  }

  /* ====================== Données ====================== */
  function loadOffices() {
    return fetch(C.DATA_URL, { cache: 'no-cache' }).then(function (r) { return r.json(); }).then(function (d) {
      S.offices = (Array.isArray(d) ? d : []).filter(function (b) { return b && b.ref && b.site; });
    });
  }
  function loadStatus() { return api('status').then(function (j) { S.status = j.refs || {}; }); }
  function st(ref) { return S.status[ref] || {}; }
  function has(ref, k) { return !!st(ref)[k] || !!(S.thumbs[ref] && S.thumbs[ref][k]); }
  function isDone(ref) { return REQUIRED.every(function (k) { return has(ref, k); }); }
  function vacant(b) { return b.dispo !== 'occupied'; }

  /* ====================== Liste ====================== */
  function renderList() {
    var vac = S.offices.filter(vacant);
    var done = vac.filter(function (b) { return isDone(b.ref); }).length;
    $('listTitle').innerHTML = (vac.length - done) + ' bureau' + (vac.length - done > 1 ? 'x' : '') + ' <b>à photographier</b>';
    var pct = vac.length ? Math.round(done / vac.length * 100) : 0;
    $('progBar').style.width = pct + '%';
    $('progTxt').textContent = done + ' sur ' + vac.length + ' terminé' + (done > 1 ? 's' : '') + ' · ' + pct + ' %';
    if (!S.site) S.site = 'I';
    $('sites').innerHTML = SITES.map(function (s) {
      var n = S.offices.filter(function (b) { return b.site === s.id && (S.showOcc || vacant(b)); }).length;
      return '<button class="site' + (S.site === s.id ? ' on' : '') + '" data-site="' + s.id + '">' + s.lbl + '<small>' + n + '</small></button>';
    }).join('');
    var q = S.q.trim().toLowerCase();
    var list = S.offices.filter(function (b) {
      if (!S.showOcc && !vacant(b)) return false;
      return q ? String(b.ref).toLowerCase().indexOf(q) >= 0 : b.site === S.site;
    }).sort(function (a, b) { return (a.site === b.site ? 0 : natural(a.site, b.site)) || (a.etage - b.etage) || natural(a.ref, b.ref); });
    var html = '', lastFloor = null;
    list.forEach(function (b) {
      var fk = b.site + '|' + b.etage;
      if (fk !== lastFloor) { lastFloor = fk; html += '<div class="fl">' + (q ? (b.label || '') + ' · ' : '') + floorLbl(b.etage) + (q ? '' : ' · ' + esc(b.adresse || '')) + '</div>'; }
      var a1 = (has(b.ref, 'A1_allumee') ? 1 : 0) + (has(b.ref, 'A1_eteinte') ? 1 : 0);
      var miss = [];
      if (!has(b.ref, 'A1_allumee')) miss.push('A1 allumée');
      if (!has(b.ref, 'A1_eteinte')) miss.push('A1 éteinte');
      if (!has(b.ref, 'A2_allumee')) miss.push('A2');
      var done = !miss.length;
      var sub = !vacant(b) ? 'Occupé' : (done ? ('Terminé' + (has(b.ref, 'A3_allumee') ? '' : ' · A3 conseillé')) : (miss.length === 3 ? 'À photographier' : 'Manque : ' + miss.join(', ')));
      html += '<button class="off' + (done ? ' done' : '') + (vacant(b) ? '' : ' occ') + '" data-ref="' + esc(b.ref) + '"><span class="ref">' + esc(b.ref) + '</span>'
        + '<div class="oi"><b>' + (b.cap ? b.cap + ' poste' + (b.cap > 1 ? 's' : '') : '') + (b.surface ? ' · ' + String(b.surface).replace('.', ',') + ' m²' : '') + '</b><div>' + esc(sub) + '</div></div>'
        + '<div class="ang"><span class="' + (a1 === 2 ? 'ok' : (a1 ? 'half' : '')) + '">A1 ☀☾</span><span class="' + (has(b.ref, 'A2_allumee') ? 'ok' : '') + '">A2</span><span class="' + (has(b.ref, 'A3_allumee') ? 'ok' : '') + '">A3</span></div></button>';
    });
    $('offices').innerHTML = html || '<div class="empty">Aucun bureau' + (q ? ' pour « ' + esc(S.q) + ' »' : '') + '.</div>';
    $('occTog').classList.toggle('on', S.showOcc);
  }

  /* ====================== Bureau ====================== */
  function office(ref) { return S.offices.find(function (b) { return b.ref === ref; }); }
  function openOffice(ref) {
    S.ref = ref; renderOffice(); show('vOffice');
    idbForRef(ref).then(function (m) {
      S.thumbs[ref] = Object.assign({}, m, S.thumbs[ref] || {});
      if (S.ref === ref) renderOffice();
      var miss = Object.keys(st(ref)).filter(function (k) { return !(S.thumbs[ref] || {})[k]; });
      if (!miss.length || DEMO || S._thumbReq[ref]) return;
      S._thumbReq[ref] = true;
      api('thumbs', { ref: ref }).then(function (j) {
        Object.keys(j.thumbs || {}).forEach(function (k) { S.thumbs[ref] = S.thumbs[ref] || {}; if (!S.thumbs[ref][k]) { S.thumbs[ref][k] = j.thumbs[k]; idbSet(ref + '|' + k, j.thumbs[k]); } });
        if (S.ref === ref) renderOffice();
      }).catch(function () { S._thumbReq[ref] = false; });
    });
  }
  function thumbSrc(ref, k) { return (S.thumbs[ref] && S.thumbs[ref][k]) || null; }

  /* ---- Aperçus conservés sur le téléphone (IndexedDB) ---- */
  var _db = null;
  function db() {
    if (_db) return _db;
    _db = new Promise(function (res) {
      try { var r = indexedDB.open('tb-photos', 1);
        r.onupgradeneeded = function () { r.result.createObjectStore('thumbs'); };
        r.onsuccess = function () { res(r.result); }; r.onerror = function () { res(null); };
      } catch (e) { res(null); }
    });
    return _db;
  }
  function idbDel(k) { return db().then(function (d) { if (!d) return; try { d.transaction('thumbs', 'readwrite').objectStore('thumbs').delete(k); } catch (e) {} }); }
  function idbSet(k, v) { return db().then(function (d) { if (!d) return; try { d.transaction('thumbs', 'readwrite').objectStore('thumbs').put(v, k); } catch (e) {} }); }
  function idbForRef(ref) {
    return db().then(function (d) {
      if (!d) return {};
      return new Promise(function (res) {
        var out = {}, req;
        try { req = d.transaction('thumbs').objectStore('thumbs').openCursor(IDBKeyRange.bound(ref + '|', ref + '|\uffff')); } catch (e) { return res(out); }
        req.onsuccess = function () { var c = req.result; if (c) { out[String(c.key).slice(ref.length + 1)] = c.value; c.continue(); } else res(out); };
        req.onerror = function () { res(out); };
      });
    });
  }
  /* Aperçu réduit (900 px) : léger à garder et suffisant pour le cadrage en transparence */
  function shrink(dataUrl) {
    return new Promise(function (res) {
      var im = new Image(); im.onload = function () {
        var k = Math.min(1, 900 / Math.max(im.width, im.height)), c = document.createElement('canvas');
        c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); res(c.toDataURL('image/jpeg', 0.72));
      }; im.onerror = function () { res(dataUrl); }; im.src = dataUrl;
    });
  }
  function renderOffice() {
    var b = office(S.ref); if (!b) return show('vList');
    $('offEye').innerHTML = esc(b.ref) + ' · ' + esc(b.label || '') + ' · ' + floorLbl(b.etage);
    $('offTitle').innerHTML = isDone(b.ref) ? 'Photos <b>prêtes</b>' : 'Photos <b>à prendre</b>';
    var extra = [];
    ['A2', 'A3'].forEach(function (a) { if (has(b.ref, key(a, 'eteinte'))) extra.push({ a: a, l: 'eteinte', req: false }); });
    var slots = SLOTS.concat(extra);
    var html = slots.map(function (s) {
      var k = key(s.a, s.l), src = thumbSrc(b.ref, k), ok = has(b.ref, k), job = S.jobs[b.ref + '|' + k];
      var state = jobState(job);
      return '<button class="shot" data-a="' + s.a + '" data-l="' + s.l + '" data-k="' + k + '"' + (job && job.st === 'ko' ? ' data-retry="1"' : '') + '>'
        + '<div class="th' + (src ? ' has' : '') + '">' + (src ? '<img src="' + esc(src) + '" alt="" data-zoom="1">' + (ok ? '<span class="ck">✓</span>' : '') : '+') + '</div>'
        + '<div class="sn">' + s.a + ' · ' + ANGLES[s.a].name + '<span class="req' + (s.req ? '' : ' opt') + '">' + (s.req ? 'Requis' : (s.a === 'A3' ? 'Conseillé' : 'Option')) + '</span>'
        + '<small>' + (s.l === 'eteinte' ? '☾ Lumière éteinte' : '☀ Lumière allumée') + '</small>' + state + '</div>'
        + '<span class="act">' + (ok ? 'Refaire' : 'Prendre') + '</span></button>';
    }).join('');
    var lk = {}; Object.keys(st(b.ref)).concat(Object.keys(S.thumbs[b.ref] || {})).forEach(function (k) { if (k.indexOf('L_') === 0) lk[k] = 1; });
    Object.keys(lk).sort().forEach(function (k, i) {
      var src = thumbSrc(b.ref, k), job = S.jobs[b.ref + '|' + k];
      html += '<button class="shot" data-a="L" data-l="allumee" data-k="' + esc(k) + '"' + (job && job.st === 'ko' ? ' data-retry="1"' : '') + '>'
        + '<div class="th' + (src ? ' has' : '') + '">' + (src ? '<img src="' + esc(src) + '" alt="" data-zoom="1"><span class="ck">✓</span>' : '✓') + '</div>'
        + '<div class="sn">Photo libre ' + (i + 1) + '<span class="req opt">Option</span><small>Détail, rangement, vue…</small>' + jobState(job) + '</div>'
        + '<span class="act">' + (job && job.st === 'ko' ? 'Réessayer' : '') + '</span></button>';
    });
    html += '<button class="shot" data-a="L" data-l="allumee" data-new="1"><div class="th">+</div><div class="sn">Ajouter une photo libre<span class="req opt">Option</span><small>Détail, rangement, vue extérieure…</small></div><span class="act">Ajouter</span></button>';
    $('shots').innerHTML = html;
    var sent = Object.keys(S.jobs).filter(function (j) { return j.indexOf(b.ref + '|') === 0 && S.jobs[j].st === 'ok'; }).length;
    $('offState').innerHTML = sent ? '<div class="okbox"><b>✓ Envoyée' + (sent > 1 ? 's' : '') + ' dans le Drive</b><small>Photos des bureaux › ' + esc(siteLbl(b.site)) + ' › ' + esc(b.ref) + ' · ' + sent + ' photo' + (sent > 1 ? 's' : '') + (DEMO ? ' (démonstration)' : '') + '</small></div>' : '';
    var nx = nextOffice(b);
    $('nextBtn').style.display = nx ? '' : 'none';
    if (nx) { $('nextBtn').textContent = 'Bureau suivant : ' + nx.ref + ' →'; $('nextBtn').dataset.ref = nx.ref; }
  }
  function jobState(job) {
    if (!job) return '';
    var t = job.st === 'up' ? 'Envoi en cours…' : (job.st === 'ok' ? '✓ Envoyée au Drive' : (job.auth ? '⏸ En attente de reconnexion' : '⚠ Échec de l\'envoi · toucher pour réessayer'));
    return '<div class="state ' + job.st + '">' + t + '</div>';
  }
  function siteLbl(id) { var s = SITES.find(function (x) { return x.id === id; }); return s ? s.lbl : id; }
  function nextOffice(b) {
    var l = S.offices.filter(function (x) { return vacant(x) && x.site === b.site; }).sort(function (x, y) { return (x.etage - y.etage) || natural(x.ref, y.ref); });
    var i = l.findIndex(function (x) { return x.ref === b.ref; });
    for (var j = 1; j <= l.length; j++) { var c = l[(i + j) % l.length]; if (c.ref !== b.ref && !isDone(c.ref)) return c; }
    return null;
  }

  /* ====================== Caméra ====================== */
  function openCam(a, l) {
    S.cam.angle = a; S.cam.light = l || 'allumee';
    var b = office(S.ref);
    $('camTitle').textContent = b.ref + ' · ' + siteLbl(b.site) + ' · ' + (b.etage ? b.etage + (b.etage === 1 ? 'er' : 'e') : 'RDC');
    show('vCam'); $('cPrev').style.display = 'none';
    renderCam(); startStream();
  }
  function renderCam() {
    var ref = S.ref, a = S.cam.angle, l = S.cam.light;
    $('angBar').innerHTML = Object.keys(ANGLES).map(function (k) {
      var ok = k === 'L' ? false : (k === 'A1' ? (has(ref, 'A1_allumee') && has(ref, 'A1_eteinte')) : has(ref, key(k, 'allumee')));
      return '<button data-a="' + k + '" class="' + (k === a ? 'on' : '') + (ok ? ' ok' : '') + '">' + ANGLES[k].tab + (ok ? ' ✓' : '') + '</button>';
    }).join('');
    [].forEach.call($('lightSeg').children, function (btn) { btn.classList.toggle('on', btn.dataset.l === l); });
    $('lightSeg').style.display = a === 'L' ? 'none' : '';
    $('camHint').textContent = ANGLES[a].hint + (l === 'eteinte' ? ' Calez la photo sur le contour de la photo lumière allumée.' : '');
    var g = $('ghost'), gs = (l === 'eteinte' && a !== 'L') ? thumbSrc(ref, key(a, 'allumee')) : null;
    if (gs) { g.src = gs; g.style.display = ''; } else { g.removeAttribute('src'); g.style.display = 'none'; }
    var last = thumbSrc(ref, key(a, l));
    $('camThumb').innerHTML = last ? '<img src="' + esc(last) + '" alt="">' : '';
  }
  function startStream() {
    $('camErr').style.display = 'none';
    if (S.cam.stream) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return camFail('Caméra non disponible dans ce navigateur.');
    navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1440 } } })
      .then(function (s) { S.cam.stream = s; var v = $('video'); v.srcObject = s; v.play().catch(function () {}); watchOrientation(); })
      .catch(function () { camFail('Accès à la caméra refusé ou impossible. Vous pouvez utiliser l\'appareil photo du téléphone.'); });
  }
  function camFail(msg) { $('camErrTxt').textContent = msg; $('camErr').style.display = 'flex'; }
  function stopStream() { if (S.cam.stream) { S.cam.stream.getTracks().forEach(function (t) { t.stop(); }); S.cam.stream = null; } }
  function watchOrientation() {
    var v = $('video');
    function chk() { if (!S.cam.stream) return; $('rotHint').style.display = (v.videoHeight > v.videoWidth) ? 'block' : 'none'; setTimeout(chk, 700); }
    chk();
  }
  /* Réduit à 2000 px max et encode en JPEG (≈ 300–600 Ko) */
  function toJpeg(src, w, h) {
    var max = 2000, k = Math.min(1, max / Math.max(w, h));
    var c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  }
  function capture() {
    var v = $('video');
    if (!S.cam.stream || !v.videoWidth) { $('fileIn').click(); return; }
    preview(toJpeg(v, v.videoWidth, v.videoHeight));
  }
  function fromFile(f) {
    if (!f) return;
    var done = function (img, w, h) { preview(toJpeg(img, w, h)); };
    if (window.createImageBitmap) createImageBitmap(f, { imageOrientation: 'from-image' }).then(function (bm) { done(bm, bm.width, bm.height); }).catch(fallback);
    else fallback();
    function fallback() { var u = URL.createObjectURL(f), im = new Image(); im.onload = function () { done(im, im.naturalWidth, im.naturalHeight); URL.revokeObjectURL(u); }; im.src = u; }
  }
  function preview(dataUrl) { S.cam.shot = dataUrl; $('cPrevImg').src = dataUrl; $('cPrev').style.display = 'flex'; }
  function keep() {
    var ref = S.ref, a = S.cam.angle, l = S.cam.light, data = S.cam.shot, b = office(ref);
    var k = a === 'L' ? ('L_' + Date.now()) : key(a, l);
    S.thumbs[ref] = S.thumbs[ref] || {}; S.thumbs[ref][k] = data;
    shrink(data).then(function (sm) { if (S.thumbs[ref][k] === data) S.thumbs[ref][k] = sm; idbSet(ref + '|' + k, sm); });
    upload(b, a, l, k, data);
    $('cPrev').style.display = 'none';
    /* Enchaîne sur la prise suivante manquante, sinon retour au bureau */
    var nxt = SLOTS.find(function (s) { return !has(ref, key(s.a, s.l)); });
    if (a !== 'L' && nxt) { S.cam.angle = nxt.a; S.cam.light = nxt.l; renderCam(); toast('Photo gardée · ' + nxt.a + ' ' + (nxt.l === 'eteinte' ? 'éteinte' : 'allumée') + ' ensuite'); }
    else { closeCam(); toast(a === 'L' ? 'Photo libre ajoutée' : 'Toutes les prises sont faites pour ' + ref); }
  }
  function upload(b, a, l, k, data) {
    var id = b.ref + '|' + k, job = S.jobs[id] = { st: 'up', b: b, a: a, l: l, k: k, data: data };
    refreshViews();
    if (!DEMO && S.user && S.user.exp - Date.now() < 60 * 1000) { job.st = 'ko'; job.auth = true; refreshViews(); reauth(); return; }
    api('upload', { site: b.site, ref: b.ref, angle: a, light: l, data: data }).then(function (j) {
      job.st = 'ok'; job.auth = false; S.status[b.ref] = S.status[b.ref] || {};
      var fk = k;
      if (a === 'L' && j.name) {  /* clé définitive = nom du fichier (identique après rechargement) */
        fk = 'L_' + j.name;
        if (S.thumbs[b.ref] && S.thumbs[b.ref][k]) { S.thumbs[b.ref][fk] = S.thumbs[b.ref][k]; delete S.thumbs[b.ref][k]; idbDel(b.ref + '|' + k); idbSet(b.ref + '|' + fk, S.thumbs[b.ref][fk]); }
        delete S.jobs[id]; job.k = fk; S.jobs[b.ref + '|' + fk] = job;
      }
      S.status[b.ref][fk] = { id: j.id, t: new Date().toLocaleString('fr-FR'), by: S.user ? S.user.email : '' };
      refreshViews();
    }).catch(function (e) { job.st = 'ko'; job.err = e.message; job.auth = !!e.auth; refreshViews(); if (!e.auth) toast('Échec de l\'envoi de ' + b.ref + ' · ' + a + ' : ' + e.message); });
  }
  function retry(ref, k) { var job = S.jobs[ref + '|' + k]; if (job) upload(job.b, job.a, job.l, job.k, job.data); }
  function refreshViews() { if ($('vOffice').classList.contains('on')) renderOffice(); if ($('vList').classList.contains('on')) renderList(); if ($('vCam').classList.contains('on')) renderCam(); }
  function closeCam() { stopStream(); renderOffice(); show('vOffice'); }

  function zoom(src) { $('zoomImg').src = src; $('zoom').classList.add('on'); }
  $('zoom').addEventListener('click', function () { $('zoom').classList.remove('on'); });

  /* ====================== Événements ====================== */
  $('sites').addEventListener('click', function (e) { var t = e.target.closest('[data-site]'); if (!t) return; S.site = t.dataset.site; S.q = ''; $('search').value = ''; renderList(); });
  $('search').addEventListener('input', function () { S.q = this.value; renderList(); });
  $('occTog').addEventListener('click', function () { S.showOcc = !S.showOcc; renderList(); });
  $('offices').addEventListener('click', function (e) { var t = e.target.closest('[data-ref]'); if (t) openOffice(t.dataset.ref); });
  $('backBtn').addEventListener('click', function () { renderList(); show('vList'); });
  $('listBtn').addEventListener('click', function () { renderList(); show('vList'); });
  $('nextBtn').addEventListener('click', function () { openOffice(this.dataset.ref); });
  $('shots').addEventListener('click', function (e) { var z = e.target.closest('[data-zoom]'); if (z) { e.stopPropagation(); return zoom(z.src); } var t = e.target.closest('.shot'); if (!t) return; if (t.dataset.retry) return retry(S.ref, t.dataset.k); if (t.dataset.a === 'L' && !t.dataset.new) return; openCam(t.dataset.a, t.dataset.l); });
  $('angBar').addEventListener('click', function (e) { var t = e.target.closest('[data-a]'); if (!t) return; S.cam.angle = t.dataset.a; if (t.dataset.a === 'L') S.cam.light = 'allumee'; renderCam(); });
  $('lightSeg').addEventListener('click', function (e) { var t = e.target.closest('[data-l]'); if (!t) return; S.cam.light = t.dataset.l; renderCam(); });
  $('shutBtn').addEventListener('click', capture);
  $('altBtn').addEventListener('click', function () { $('fileIn').click(); });
  $('fileBtn').addEventListener('click', function () { $('fileIn').click(); });
  $('fileIn').addEventListener('change', function () { fromFile(this.files && this.files[0]); this.value = ''; });
  $('redoBtn').addEventListener('click', function () { $('cPrev').style.display = 'none'; S.cam.shot = null; });
  $('keepBtn').addEventListener('click', keep);
  $('camClose').addEventListener('click', closeCam);
  [$('whoBtn'), $('whoBtn2')].forEach(function (w) { w.addEventListener('click', function () { if (DEMO) return; if (confirm('Se déconnecter ?')) logout(''); }); });
  window.addEventListener('beforeunload', function (e) { if (Object.keys(S.jobs).some(function (j) { return S.jobs[j].st === 'up'; })) { e.preventDefault(); e.returnValue = ''; } });
  document.addEventListener('visibilitychange', function () { if (document.hidden && $('vCam').classList.contains('on')) stopStream(); else if (!document.hidden && $('vCam').classList.contains('on')) startStream(); });

  /* ====================== Démarrage ====================== */
  function start() {
    S._started = true;
    var who = DEMO ? 'Démonstration' : ('Photos · ' + (S.user.name || '').split(' ')[0]);
    $('whoBtn').textContent = who; $('whoBtn2').textContent = who;
    show('vList'); $('listTitle').textContent = 'Chargement…';
    Promise.all([loadOffices(), loadStatus().catch(function (e) { if (!S.token && !DEMO) throw e; $('listErr').textContent = 'Avancement indisponible : ' + e.message; $('listErr').style.display = 'block'; })])
      .then(renderList)
      .catch(function (e) { $('listErr').textContent = 'Chargement impossible : ' + e.message; $('listErr').style.display = 'block'; });
  }
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(function () {});
  if (DEMO) { $('demoBar').style.display = ''; S.user = { name: 'Démonstration', email: '' }; start(); return; }
  var saved = null; try { saved = localStorage.getItem('tb_ph_tok'); } catch (e) {}
  if (saved) { try { var p = b64urlJson(saved.split('.')[1]); if (p.exp * 1000 - Date.now() > 5 * 60 * 1000 && setToken(saved)) { start(); return; } } catch (e) {} }
  show('vLogin'); initGoogle();
})();

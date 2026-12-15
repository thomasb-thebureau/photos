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
    { a: 'A1', l: 'allumee', req: true }, { a: 'A1', l: 'eteinte', req: true },
    { a: 'A2', l: 'allumee', req: true }, { a: 'A2', l: 'eteinte', req: true },
    { a: 'A3', l: 'allumee', req: true }, { a: 'A3', l: 'eteinte', req: true }
  ];
  var REQUIRED = SLOTS.map(function (x) { return x.a + '_' + x.l; });
  var SHORT = { A1_allumee: 'A1 ☀', A1_eteinte: 'A1 ☾', A2_allumee: 'A2 ☀', A2_eteinte: 'A2 ☾', A3_allumee: 'A3 ☀', A3_eteinte: 'A3 ☾' };
  function angChips(ref) {
    return ['A1', 'A2', 'A3'].map(function (a) {
      var n = (has(ref, a + '_allumee') ? 1 : 0) + (has(ref, a + '_eteinte') ? 1 : 0);
      return '<span class="' + (n === 2 ? 'ok' : (n ? 'half' : '')) + '">' + a + ' ☀☾</span>';
    }).join('');
  }

  var S = {
    token: null, user: null, offices: [], status: {}, thumbs: {}, jobs: {}, _thumbReq: {},
    site: null, showOcc: false, q: '', ref: null,
    cam: { angle: 'A1', light: 'allumee', stream: null, shot: null }
  };
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function toast(msg) { var t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(t._h); t._h = setTimeout(function () { t.classList.remove('on'); }, 2600); }
  function show(id) { ['vLogin', 'vList', 'vOffice', 'vCam', 'vUpload', 'vAdmin', 'vDash'].forEach(function (v) { $(v).classList.toggle('on', v === id); }); window.scrollTo(0, 0); if (typeof deskSync === 'function') deskSync(); }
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
      : (method === 'image' ? fetch(C.SCRIPT_URL + '?action=image&idToken=' + encodeURIComponent(S.token) + '&id=' + encodeURIComponent(payload.id))
      : fetch(C.SCRIPT_URL, { method: 'POST', body: JSON.stringify(Object.assign({ action: method, idToken: S.token }, payload)) }));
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
  function loadStatus() { return api('status').then(function (j) { S.status = j.refs || {}; S.admin = !!j.admin || DEMO; }); }
  function st(ref) { return S.status[ref] || {}; }
  /* Une photo refusée compte comme « à reprendre » ; sans trace côté serveur, l'aperçu local fait foi (envoi en cours) */
  function has(ref, k) { var r = st(ref)[k]; return r ? r.st !== 'ko' : !!(S.thumbs[ref] && S.thumbs[ref][k]); }
  function refused(ref) { var s0 = st(ref); return Object.keys(s0).filter(function (k) { return s0[k].st === 'ko'; }); }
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
      var miss = REQUIRED.filter(function (k) { return !has(b.ref, k); }).map(function (k) { return SHORT[k]; });
      var done = !miss.length;
      var ko = refused(b.ref).map(function (k) { return keyLabel(k).replace(' · Depuis la porte', '').replace(' · Contrechamp', '').replace(' · Vue fenêtre', '') + (st(b.ref)[k].why ? ' (' + st(b.ref)[k].why + ')' : ''); });
      var sub = ko.length ? '↻ À reprendre : ' + ko.join(', ') : !vacant(b) ? 'Occupé' : (done ? 'Terminé' : (miss.length === REQUIRED.length ? 'À photographier' : 'Manque : ' + miss.join(', ')));
      html += '<button class="off' + (done ? ' done' : '') + (vacant(b) ? '' : ' occ') + '" data-ref="' + esc(b.ref) + '"><span class="ref">' + esc(b.ref) + '</span>'
        + '<div class="oi"><b>' + (b.cap ? b.cap + ' poste' + (b.cap > 1 ? 's' : '') : '') + (b.surface ? ' · ' + String(b.surface).replace('.', ',') + ' m²' : '') + '</b><div>' + esc(sub) + '</div></div>'
        + '<div class="ang">' + angChips(b.ref) + '</div></button>';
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
      if ((!miss.length && _thFresh[ref]) || DEMO || S._thumbReq[ref]) return;
      S._thumbReq[ref] = true;
      api('thumbs', { ref: ref }).then(function (j) {
        _thFresh[ref] = true;
        S.thumbs[ref] = S.thumbs[ref] || {};
        Promise.all(Object.keys(j.thumbs || {}).map(function (k) { return putThumb(ref, k, j.thumbs[k]); })).then(function () { if (S.ref === ref) renderOffice(); });
      }).catch(function () { S._thumbReq[ref] = false; });
    });
  }
  /* vignettes rechargées depuis le Drive une fois par session (photos retouchées sur le Drive) */
  var _thFresh = {};
  /* range une vignette ; une image d'origine (photo à orientation EXIF) est d'abord réduite par le navigateur, qui la remet à l'endroit */
  function putThumb(ref, k, v) {
    if (!v) return Promise.resolve();
    return (v.length > 150000 ? shrink(v) : Promise.resolve(v)).then(function (t) { S.thumbs[ref] = S.thumbs[ref] || {}; S.thumbs[ref][k] = t; idbSet(ref + '|' + k, t); });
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
    var slots = SLOTS;
    var html = slots.map(function (s) {
      var k = key(s.a, s.l), src = thumbSrc(b.ref, k), ok = has(b.ref, k), job = S.jobs[b.ref + '|' + k];
      var rr = st(b.ref)[k];
      var state = jobState(job) || (rr && rr.st === 'ko' ? '<div class="state ko"><b>↻ À reprendre</b>' + (rr.why ? ' · ' + esc(rr.why) : '') + '</div>' : (rr && rr.st === 'ok' ? '<div class="state ok">✓ Validée</div>' : ''));
      return '<button class="shot" data-a="' + s.a + '" data-l="' + s.l + '" data-k="' + k + '"' + (job && job.st === 'ko' ? ' data-retry="1"' : '') + '>'
        + '<div class="th' + (src ? ' has' : '') + '">' + (src ? '<img src="' + esc(src) + '" alt="" data-zoom="1">' + (ok ? '<span class="ck">✓</span>' : '') : '+') + '</div>'
        + '<div class="sn">' + s.a + ' · ' + ANGLES[s.a].name + '<span class="req' + (s.req ? '' : ' opt') + '">' + (s.req ? 'Requis' : (s.a === 'A3' ? 'Conseillé' : 'Option')) + '</span>'
        + '<small>' + (s.l === 'eteinte' ? '☾ Lumière éteinte' : '☀ Lumière allumée') + '</small>' + state + '</div>'
        + '<span class="act">' + (rr && rr.st === 'ko' ? 'Reprendre' : (ok ? 'Refaire' : 'Prendre')) + '</span></button>';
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
    $('offState').innerHTML = sent ? '<div class="okbox"><b>✓ Envoyée' + (sent > 1 ? 's' : '') + ' dans le Drive</b><small>PHOTOS DES BUREAUX › ' + esc(siteLbl(b.site)) + ' › ' + esc(b.ref) + ' · ' + sent + ' photo' + (sent > 1 ? 's' : '') + (DEMO ? ' (démonstration)' : '') + '</small></div>' : '';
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
      var ok = k === 'L' ? false : (has(ref, key(k, 'allumee')) && has(ref, key(k, 'eteinte')));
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
      var pm = S.status[b.ref][fk] && S.status[b.ref][fk].main;
      S.status[b.ref][fk] = { id: j.id, t: new Date().toLocaleString('fr-FR'), by: S.user ? S.user.email : '', st: 'pending', why: '', main: !!pm };
      if (typeof deskSync === 'function') deskSync();
      refreshViews();
    }).catch(function (e) { job.st = 'ko'; job.err = e.message; job.auth = !!e.auth; refreshViews(); if (!e.auth) toast('Échec de l\'envoi de ' + b.ref + ' · ' + a + ' : ' + e.message); });
  }
  function retry(ref, k) { var job = S.jobs[ref + '|' + k]; if (job) upload(job.b, job.a, job.l, job.k, job.data); }
  function refreshViews() { if ($('vOffice').classList.contains('on')) renderOffice(); if ($('vList').classList.contains('on')) renderList(); if ($('vCam').classList.contains('on')) renderCam(); if (typeof deskRefreshSoon === 'function') deskRefreshSoon(); }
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

  /* ====================== Ordinateur : onglets ====================== */
  var DESK = function () { return window.innerWidth >= 1000; };
  var KEY_ORDER = ['A1_allumee', 'A1_eteinte', 'A2_allumee', 'A2_eteinte', 'A3_allumee', 'A3_eteinte'];
  function keyLabel(k) {
    if (k.indexOf('L_') === 0) return 'Photo libre';
    var a = k.split('_')[0], l = k.split('_')[1];
    return a + ' · ' + ANGLES[a].name + ' ' + (l === 'eteinte' ? '☾' : '☀');
  }
  function sortKeys(keys) { return keys.slice().sort(function (x, y) { var i = KEY_ORDER.indexOf(x), j = KEY_ORDER.indexOf(y); i = i < 0 ? 99 : i; j = j < 0 ? 99 : j; return (i - j) || natural(x, y); }); }
  function deskSync() {
    var on = DESK() && !!S._started;
    document.body.classList.toggle('desk-on', on);
    $('tabAdmin').style.display = S.admin ? '' : 'none';
    var n = 0; Object.keys(S.status).forEach(function (r) { Object.keys(S.status[r]).forEach(function (k) { if (S.status[r][k].st === 'pending') n++; }); });
    $('adminCount').textContent = n;
    var cur = $('vAdmin').classList.contains('on') ? 'admin' : 'list';
    /* Bascule téléphone ↔ ordinateur (différée pour ne jamais s'appeler en boucle) */
    if (!S._sw && ((!on && ($('vDash').classList.contains('on') || $('vAdmin').classList.contains('on'))) || (on && $('vList').classList.contains('on')))) {
      S._sw = true;
      setTimeout(function () { if (on) { renderDash(); show('vDash'); } else { renderList(); show('vList'); } S._sw = false; }, 0);
    }
    [].forEach.call($('dtabs').children, function (b) { b.classList.toggle('on', b.dataset.tab === cur); });
  }
  document.body.insertBefore($('deskNav'), document.body.firstChild);
  window.addEventListener('resize', deskSync);
  $('dtabs').addEventListener('click', function (e) {
    var t = e.target.closest('[data-tab]'); if (!t) return;
    if (t.dataset.tab === 'list') { renderDash(); show('vDash'); }
    if (t.dataset.tab === 'upload') { renderUpload(); show('vUpload'); }
    if (t.dataset.tab === 'admin') { renderAdmin(); show('vAdmin'); }
    deskSync();
  });
  $('whoBtn3').addEventListener('click', function () { if (!DEMO && confirm('Se déconnecter ?')) logout(''); });

  /* ====================== Ordinateur : envoyer des photos ====================== */
  var UP = { site: 'I', ref: null, items: [] };
  function upOffices() { return S.offices.filter(function (b) { return b.site === UP.site; }).sort(function (x, y) { return (x.etage - y.etage) || natural(x.ref, y.ref); }); }
  function renderUpload() {
    $('upSite').innerHTML = SITES.map(function (s) { return '<option value="' + s.id + '"' + (s.id === UP.site ? ' selected' : '') + '>' + s.lbl + '</option>'; }).join('');
    var list = upOffices();
    if (!UP.ref || !list.some(function (b) { return b.ref === UP.ref; })) UP.ref = (list.find(vacant) || list[0] || {}).ref;
    var last = null;
    $('upRef').innerHTML = list.map(function (b) {
      var g = (b.etage !== last ? (last !== null ? '</optgroup>' : '') + '<optgroup label="' + floorLbl(b.etage) + '">' : ''); last = b.etage;
      return g + '<option value="' + esc(b.ref) + '"' + (b.ref === UP.ref ? ' selected' : '') + '>' + esc(b.ref) + (vacant(b) ? '' : ' (occupé)') + (isDone(b.ref) ? ' ✓' : '') + '</option>';
    }).join('') + (last !== null ? '</optgroup>' : '');
    var b = office(UP.ref);
    $('upEye').innerHTML = b ? esc(b.ref) + ' · ' + esc(b.label || '') + ' · ' + floorLbl(b.etage) : '';
    renderQueue();
  }
  function nextSlotFor(ref, taken) {
    var order = REQUIRED;
    for (var i = 0; i < order.length; i++) if (!has(ref, order[i]) && taken.indexOf(order[i]) < 0) return order[i];
    return 'L';
  }
  function renderQueue() {
    renderQueueInto($('drQueue'), $('drSend'), function (it) { return it.ref === DK.ref; });
    renderQueueInto($('upQueue'), $('upSend'), function () { return true; });
  }
  function renderQueueInto(q, sendBtn, keep) {
    var mine = UP.items.filter(keep);
    if (!mine.length) { q.style.display = 'none'; sendBtn.style.display = 'none'; q.innerHTML = ''; return; }
    q.style.display = ''; sendBtn.style.display = mine.some(function (it) { return it.st === 'ready' || it.st === 'ko'; }) ? '' : 'none';
    var opts = [['A1_allumee', 'A1 · Depuis la porte ☀'], ['A1_eteinte', 'A1 · Depuis la porte ☾'], ['A2_allumee', 'A2 · Contrechamp ☀'], ['A2_eteinte', 'A2 · Contrechamp ☾'], ['A3_allumee', 'A3 · Vue fenêtre ☀'], ['A3_eteinte', 'A3 · Vue fenêtre ☾'], ['L', 'Photo libre']];
    q.innerHTML = UP.items.map(function (it, i) {
      if (!keep(it)) return '';
      var st = it.st === 'prep' ? 'Préparation…' : it.st === 'ready' ? '<button class="bb k" data-send="' + i + '">Envoyer</button>' : it.st === 'up' ? '<span style="color:var(--or2)">Envoi…</span>' : it.st === 'ok' ? '<b style="color:var(--vert)">✓ Envoyée</b>' : '<span style="color:#8c1d18">⚠ ' + esc(it.err || 'Échec') + '</span> <button class="bb" data-send="' + i + '">Réessayer</button>';
      return '<div class="qi">' + (it.thumb ? '<img src="' + it.thumb + '" alt="">' : '<span></span>')
        + '<div><b>' + esc(it.name) + '</b><br><span style="color:var(--gris)">' + esc(it.ref) + ' · ' + it.size + '</span></div>'
        + '<select data-slot="' + i + '"' + (it.st === 'ok' || it.st === 'up' ? ' disabled' : '') + '>' + opts.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === it.slot ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>'
        + '<div>' + st + '</div><div style="font-size:11px;color:var(--gris)">' + (has(it.ref, it.slot) && it.slot !== 'L' && it.st !== 'ok' ? 'remplacera la photo actuelle' : '') + '</div>'
        + '<button class="x" data-del="' + i + '" title="Retirer">×</button></div>';
    }).join('');
  }
  function kb(n) { return n > 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' Mo' : Math.round(n / 1024) + ' Ko'; }
  function addFiles(files) {
    var b = office(UP.ref); if (!b) return toast('Choisissez d\'abord un bureau');
    [].forEach.call(files || [], function (f) {
      if (!/^image\//.test(f.type) && !/\.(heic|heif)$/i.test(f.name)) return;
      var taken = UP.items.filter(function (x) { return x.ref === b.ref && x.st !== 'ok'; }).map(function (x) { return x.slot; });
      var it = { name: f.name, ref: b.ref, b: b, slot: nextSlotFor(b.ref, taken), st: 'prep', size: kb(f.size) };
      UP.items.push(it); renderQueue();
      var done = function (img, w, h) { it.data = toJpeg(img, w, h); it.size = kb(f.size) + ' → ' + kb(it.data.length * 0.75); shrink(it.data).then(function (t) { it.thumb = t; it.st = 'ready'; renderQueue(); }); };
      var fail = function () { it.st = 'ko'; it.err = 'format non lu par ce navigateur (exportez en JPEG)'; renderQueue(); };
      var fallback = function () { var u = URL.createObjectURL(f), im = new Image(); im.onload = function () { done(im, im.naturalWidth, im.naturalHeight); URL.revokeObjectURL(u); }; im.onerror = fail; im.src = u; };
      if (window.createImageBitmap) createImageBitmap(f, { imageOrientation: 'from-image' }).then(function (bm) { done(bm, bm.width, bm.height); }).catch(fallback); else fallback();
    });
  }
  function sendItem(it) {
    if (!it.data) return;
    var a = it.slot === 'L' ? 'L' : it.slot.split('_')[0], l = it.slot === 'L' ? 'allumee' : it.slot.split('_')[1];
    var k = a === 'L' ? ('L_' + Date.now() + Math.random().toString(36).slice(2, 6)) : it.slot;
    S.thumbs[it.ref] = S.thumbs[it.ref] || {}; S.thumbs[it.ref][k] = it.thumb; idbSet(it.ref + '|' + k, it.thumb);
    it.st = 'up'; renderQueue();
    upload(it.b, a, l, k, it.data);
    var id = it.ref + '|' + k, t0 = Date.now();
    (function watch() {
      var j = S.jobs[id] || Object.keys(S.jobs).map(function (x) { return S.jobs[x]; }).find(function (x) { return x.data === it.data; });
      if (j && j.st === 'ok') { it.st = 'ok'; it.data = null; renderQueue(); deskSync(); return; }
      if (j && j.st === 'ko') { it.st = 'ko'; it.err = j.auth ? 'reconnexion nécessaire' : (j.err || 'échec'); renderQueue(); return; }
      if (Date.now() - t0 < 120000) setTimeout(watch, 400);
    })();
  }
  $('upSite').addEventListener('change', function () { UP.site = this.value; UP.ref = null; renderUpload(); });
  $('upRef').addEventListener('change', function () { UP.ref = this.value; renderUpload(); });
  $('upFiles').addEventListener('change', function () { addFiles(this.files); this.value = ''; });
  ['dragenter', 'dragover'].forEach(function (ev) { $('drop').addEventListener(ev, function (e) { e.preventDefault(); $('drop').classList.add('over'); }); });
  ['dragleave', 'drop'].forEach(function (ev) { $('drop').addEventListener(ev, function (e) { e.preventDefault(); $('drop').classList.remove('over'); }); });
  $('drop').addEventListener('drop', function (e) { addFiles(e.dataTransfer && e.dataTransfer.files); });
  $('upQueue').addEventListener('change', function (e) { var t = e.target.closest('[data-slot]'); if (t) { UP.items[+t.dataset.slot].slot = t.value; renderQueue(); } });
  $('upQueue').addEventListener('click', function (e) {
    var s = e.target.closest('[data-send]'), d = e.target.closest('[data-del]');
    if (s) sendItem(UP.items[+s.dataset.send]);
    if (d) { UP.items.splice(+d.dataset.del, 1); renderQueue(); }
  });
  $('upSend').addEventListener('click', function () { UP.items.forEach(function (it) { if (it.st === 'ready' || it.st === 'ko') sendItem(it); }); });

  /* ====================== Ordinateur : validation (administrateur) ====================== */
  var AD = { site: 'all', state: 'pending', flat: [], cur: -1, full: {} };
  function adEntries() {
    var out = [];
    Object.keys(S.status).forEach(function (ref) {
      var b = office(ref) || { ref: ref, site: '?', label: '', etage: 0 };
      sortKeys(Object.keys(S.status[ref])).forEach(function (k) { out.push({ ref: ref, b: b, k: k, r: S.status[ref][k] }); });
    });
    return out;
  }
  function renderAdmin() {
    var all = adEntries();
    var bySite = function (e) { return AD.site === 'all' || e.b.site === AD.site; };
    var byState = function (e) { return AD.state === 'all' || e.r.st === AD.state; };
    $('adSites').innerHTML = [{ id: 'all', lbl: 'Tous' }].concat(SITES).map(function (s) {
      var n = all.filter(function (e) { return (s.id === 'all' || e.b.site === s.id) && byState(e); }).length;
      return '<button class="dchip' + (AD.site === s.id ? ' on' : '') + '" data-site="' + s.id + '">' + s.lbl + '<small>' + n + '</small></button>';
    }).join('');
    $('adStates').innerHTML = [['pending', 'À valider'], ['ok', 'Validées'], ['ko', 'Refusées'], ['all', 'Toutes']].map(function (s) {
      var n = all.filter(function (e) { return bySite(e) && (s[0] === 'all' || e.r.st === s[0]); }).length;
      return '<button class="dchip' + (AD.state === s[0] ? ' on' : '') + '" data-state="' + s[0] + '">' + s[1] + '<small>' + n + '</small></button>';
    }).join('');
    var list = all.filter(function (e) { return bySite(e) && byState(e); });
    AD.flat = list;
    var lbl = { pending: 'à valider', ok: 'validées', ko: 'refusées', all: 'au total' }[AD.state];
    $('adTitle').innerHTML = list.length + ' photo' + (list.length > 1 ? 's' : '') + ' <b>' + lbl + '</b>';
    var groups = {}, order = [];
    list.forEach(function (e, i) { e.i = i; if (!groups[e.ref]) { groups[e.ref] = []; order.push(e.ref); } groups[e.ref].push(e); });
    order.sort(function (x, y) { var a = groups[x][0].b, c = groups[y][0].b; return natural(a.site, c.site) || (a.etage - c.etage) || natural(x, y); });
    $('adList').innerHTML = order.length ? order.map(function (ref) {
      var g = groups[ref], b = g[0].b, pend = g.filter(function (e) { return e.r.st === 'pending'; }).length;
      var hasMain = Object.keys(S.status[ref]).some(function (k) { return S.status[ref][k].main; });
      var who = g.map(function (e) { return (e.r.by || '').split('@')[0]; }).filter(String);
      return '<div class="ob"><div class="obh"><span class="ref">' + esc(ref) + '</span><span class="m"><b>' + esc(b.label || '') + ' · ' + floorLbl(b.etage) + '</b> · ' + g.length + ' photo' + (g.length > 1 ? 's' : '') + (who.length ? ' · par ' + esc(who[0]) : '') + '</span>'
        + '<div class="r"><button class="bb" data-okall="' + esc(ref) + '"' + (pend ? '' : ' disabled') + '>Tout valider ✓</button></div></div><div class="prow">'
        + g.map(function (e) {
          var isMain = e.r.main || (!hasMain && e.k === 'A1_allumee');
          var src = thumbSrc(ref, e.k);
          return '<div class="pc' + (isMain ? ' main' : '') + '" data-i="' + e.i + '"><div class="im">' + (src ? '<img src="' + esc(src) + '" alt="">' : 'Aperçu…') + '</div>'
            + '<button class="st" data-main="' + e.i + '" title="Définir comme photo principale">★' + (isMain ? (e.r.main ? ' Principale' : ' Par défaut') : '') + '</button>'
            + '<div class="ac">' + (e.r.st !== 'ok' ? '<button class="v" data-ok="' + e.i + '" title="Valider">✓</button>' : '') + (e.r.st !== 'ko' ? '<button class="x" data-ko="' + e.i + '" title="Refuser">✕</button>' : '') + '</div>'
            + '<div class="lb">' + esc(keyLabel(e.k)) + ' <span class="pill ' + e.r.st + '">' + ({ pending: 'À valider', ok: 'Validée', ko: 'Refusée' }[e.r.st] || '') + '</span></div>'
            + '<div class="meta">' + (e.r.st === 'ko' && e.r.why ? '↻ ' + esc(e.r.why) : esc(e.r.t || '')) + '</div></div>';
        }).join('') + '</div></div>';
    }).join('') : '<div class="dempty">Aucune photo dans cette sélection.</div>';
    order.forEach(loadAdminThumbs);
    deskSync();
  }
  var _adLoading = {};
  function loadAdminThumbs(ref) {
    var miss = Object.keys(S.status[ref] || {}).filter(function (k) { return !thumbSrc(ref, k); });
    if ((!miss.length && _thFresh[ref]) || _adLoading[ref] || DEMO) return;
    _adLoading[ref] = true;
    idbForRef(ref).then(function (m) {
      S.thumbs[ref] = Object.assign({}, m, S.thumbs[ref] || {});
      if (_thFresh[ref] && !Object.keys(S.status[ref]).some(function (k) { return !thumbSrc(ref, k); })) { _adLoading[ref] = false; return renderAdminSoon(); }
      return api('thumbs', { ref: ref }).then(function (j) {
        _thFresh[ref] = true;
        return Promise.all(Object.keys(j.thumbs || {}).map(function (k) { return putThumb(ref, k, j.thumbs[k]); })).then(function () { _adLoading[ref] = false; renderAdminSoon(); });
      });
    }).catch(function () { _adLoading[ref] = 'ko'; });
  }
  var _adT = null; function renderAdminSoon() { clearTimeout(_adT); _adT = setTimeout(function () { if ($('vAdmin').classList.contains('on')) renderAdmin(); }, 150); }
  function review(items) {
    items.forEach(function (it) { var r = S.status[it.ref][it.key]; r._prev = r.st; r.st = it.decision; r.why = it.why || ''; });
    renderAdmin(); if ($('lbx').classList.contains('on')) lbShow();
    api('review', { items: items.map(function (it) { return { ref: it.ref, key: it.key, decision: it.decision, why: it.why || '' }; }) })
      .then(function () { toast(items.length > 1 ? items.length + ' photos mises à jour' : (items[0].decision === 'ok' ? 'Photo validée' : 'Photo refusée')); })
      .catch(function (e) { items.forEach(function (it) { var r = S.status[it.ref][it.key]; r.st = r._prev; }); renderAdmin(); toast('Échec : ' + e.message); });
  }
  function setMain(ref, k) {
    var prev = {}; Object.keys(S.status[ref]).forEach(function (x) { prev[x] = S.status[ref][x].main; S.status[ref][x].main = x === k; });
    renderAdmin(); if ($('lbx').classList.contains('on')) lbShow();
    api('main', { ref: ref, key: k }).then(function () { toast('Photo principale de ' + ref + ' : ' + keyLabel(k)); })
      .catch(function (e) { Object.keys(prev).forEach(function (x) { S.status[ref][x].main = prev[x]; }); renderAdmin(); toast('Échec : ' + e.message); });
  }
  /* Refus : motif rapide */
  var _rsnCb = null;
  function askReason(title, cb) {
    _rsnCb = cb; $('rsnTitle').textContent = title; $('rsnTxt').value = '';
    [].forEach.call($('rsnChips').children, function (c, i) { c.classList.toggle('on', i === 0); });
    $('rsn').classList.add('on');
  }
  $('rsnChips').addEventListener('click', function (e) { var t = e.target.closest('button'); if (!t) return; [].forEach.call(this.children, function (c) { c.classList.toggle('on', c === t); }); });
  $('rsnCancel').addEventListener('click', function () { $('rsn').classList.remove('on'); });
  $('rsnOk').addEventListener('click', function () {
    var c = $('rsnChips').querySelector('.on'), why = [c ? c.textContent : '', $('rsnTxt').value.trim()].filter(String).join(' · ');
    $('rsn').classList.remove('on'); if (_rsnCb) _rsnCb(why || 'À reprendre');
  });
  $('adSites').addEventListener('click', function (e) { var t = e.target.closest('[data-site]'); if (t) { AD.site = t.dataset.site; renderAdmin(); } });
  $('adStates').addEventListener('click', function (e) { var t = e.target.closest('[data-state]'); if (t) { AD.state = t.dataset.state; renderAdmin(); } });
  $('adList').addEventListener('click', function (e) {
    var t;
    if ((t = e.target.closest('[data-ok]'))) { var a = AD.flat[+t.dataset.ok]; return review([{ ref: a.ref, key: a.k, decision: 'ok' }]); }
    if ((t = e.target.closest('[data-ko]'))) { var x = AD.flat[+t.dataset.ko]; return askReason(x.ref + ' · ' + keyLabel(x.k), function (why) { review([{ ref: x.ref, key: x.k, decision: 'ko', why: why }]); }); }
    if ((t = e.target.closest('[data-main]'))) { var m = AD.flat[+t.dataset.main]; return setMain(m.ref, m.k); }
    if ((t = e.target.closest('[data-okall]'))) { var ref = t.dataset.okall; return review(Object.keys(S.status[ref]).filter(function (k) { return S.status[ref][k].st === 'pending'; }).map(function (k) { return { ref: ref, key: k, decision: 'ok' }; })); }
    if ((t = e.target.closest('[data-i]'))) { AD.cur = +t.dataset.i; lbShow(); $('lbx').classList.add('on'); }
  });
  /* Affichage en grand, ← → pour enchaîner */
  function lbShow() {
    var e = AD.flat[AD.cur]; if (!e) return;
    var r = S.status[e.ref][e.k];
    $('lbTitle').textContent = e.ref + ' · ' + keyLabel(e.k);
    $('lbMeta').textContent = ' · ' + ({ pending: 'À valider', ok: 'Validée', ko: 'Refusée' + (r.why ? ' (' + r.why + ')' : '') }[r.st] || '') + (r.by ? ' · ' + r.by.split('@')[0] : '') + (r.t ? ' · ' + r.t : '') + '  ·  ' + (AD.cur + 1) + ' / ' + AD.flat.length;
    $('lbOk').style.display = r.st === 'ok' ? 'none' : ''; $('lbKo').style.display = r.st === 'ko' ? 'none' : '';
    $('lbMain').textContent = r.main ? '★ Photo principale' : '☆ Photo principale';
    var img = $('lbImg'); img.src = AD.full[r.id] || thumbSrc(e.ref, e.k) || '';
    if (!AD.full[r.id] && r.id && !DEMO) api('image', { id: r.id }).then(function (j) { AD.full[r.id] = j.data; if (AD.flat[AD.cur] === e) img.src = j.data; }).catch(function () {});
  }
  function lbMove(d) { if (!AD.flat.length) return; AD.cur = (AD.cur + d + AD.flat.length) % AD.flat.length; lbShow(); }
  $('lbPrev').addEventListener('click', function () { lbMove(-1); });
  $('lbNext').addEventListener('click', function () { lbMove(1); });
  $('lbClose').addEventListener('click', function () { $('lbx').classList.remove('on'); });
  $('lbOk').addEventListener('click', function () { var e = AD.flat[AD.cur]; review([{ ref: e.ref, key: e.k, decision: 'ok' }]); });
  $('lbKo').addEventListener('click', function () { var e = AD.flat[AD.cur]; askReason(e.ref + ' · ' + keyLabel(e.k), function (why) { review([{ ref: e.ref, key: e.k, decision: 'ko', why: why }]); }); });
  $('lbMain').addEventListener('click', function () { var e = AD.flat[AD.cur]; setMain(e.ref, e.k); });
  document.addEventListener('keydown', function (e) {
    if (!$('lbx').classList.contains('on') || $('rsn').classList.contains('on')) return;
    if (e.key === 'ArrowLeft') lbMove(-1); else if (e.key === 'ArrowRight') lbMove(1); else if (e.key === 'Escape') $('lbx').classList.remove('on');
    else if (e.key === 'v' || e.key === 'V') $('lbOk').click(); else if (e.key === 'r' || e.key === 'R') $('lbKo').click();
  });

  /* ====================== Ordinateur : tableau de bord des bureaux ====================== */
  var DK = { site: 'all', filter: 'all', occ: false, q: '', ref: null, io: null };
  var DK_F = [['all', 'Tous'], ['todo', 'À photographier'], ['partial', 'Incomplets'], ['retake', 'À reprendre'], ['pending', 'À valider'], ['done', 'Terminés']];
  function oState(ref) {
    var s0 = st(ref), keys = Object.keys(s0).concat(Object.keys(S.thumbs[ref] || {}));
    if (refused(ref).length) return 'retake';
    if (isDone(ref)) return 'done';
    return keys.length ? 'partial' : 'todo';
  }
  function hasPending(ref) { var s0 = st(ref); return Object.keys(s0).some(function (k) { return s0[k].st === 'pending'; }); }
  var OS_LBL = { todo: 'À photographier', partial: 'Incomplet', retake: 'À reprendre', done: 'Terminé' };
  function coverKey(ref) {
    var s0 = st(ref), ks = Object.keys(s0);
    var m = ks.find(function (k) { return s0[k].main; }); if (m) return m;
    if (s0.A1_allumee || (S.thumbs[ref] || {}).A1_allumee) return 'A1_allumee';
    return sortKeys(ks.concat(Object.keys(S.thumbs[ref] || {})))[0];
  }
  function dkPool() { return S.offices.filter(function (b) { return DK.occ || vacant(b); }); }
  function dkMatch(b) {
    if (DK.q) return String(b.ref).toLowerCase().indexOf(DK.q.toLowerCase()) >= 0;
    if (DK.site !== 'all' && b.site !== DK.site) return false;
    if (DK.filter === 'all') return true;
    if (DK.filter === 'pending') return hasPending(b.ref);
    return oState(b.ref) === DK.filter;
  }
  function renderDash() {
    var pool = dkPool(), vac = S.offices.filter(vacant);
    var done = vac.filter(function (b) { return isDone(b.ref); }).length, pct = vac.length ? Math.round(done / vac.length * 100) : 0;
    $('dkBig').textContent = pct + ' %'; $('dkBar').style.width = pct + '%';
    $('dkSub').textContent = done + ' bureau' + (done > 1 ? 'x' : '') + ' terminé' + (done > 1 ? 's' : '') + ' sur ' + vac.length;
    $('dkSites').innerHTML = [{ id: 'all', lbl: 'Tous les sites' }].concat(SITES).map(function (s) {
      var l = vac.filter(function (b) { return s.id === 'all' || b.site === s.id; }), d = l.filter(function (b) { return isDone(b.ref); }).length;
      return '<button class="dchip' + (DK.site === s.id ? ' on' : '') + '" data-site="' + s.id + '"><span class="cl">' + s.lbl + '<span class="sp"><i style="width:' + (l.length ? Math.round(d / l.length * 100) : 0) + '%"></i></span></span><small>' + d + '/' + l.length + '</small></button>';
    }).join('');
    var inSite = pool.filter(function (b) { return DK.site === 'all' || b.site === DK.site; });
    $('dkFilters').innerHTML = DK_F.map(function (f) {
      var n = inSite.filter(function (b) { return f[0] === 'all' ? true : (f[0] === 'pending' ? hasPending(b.ref) : oState(b.ref) === f[0]); }).length;
      return '<button class="dchip' + (DK.filter === f[0] ? ' on' : '') + '" data-f="' + f[0] + '">' + f[1] + '<small>' + n + '</small></button>';
    }).join('');
    $('dkOcc').querySelector('small').textContent = DK.occ ? 'oui' : 'non'; $('dkOcc').classList.toggle('on', DK.occ);
    var list = pool.filter(dkMatch).sort(function (x, y) { return natural(x.site, y.site) || (x.etage - y.etage) || natural(x.ref, y.ref); });
    var fl = DK_F.find(function (f) { return f[0] === DK.filter; })[1].toLowerCase();
    $('dkEye').textContent = DK.q ? 'Recherche' : (DK.site === 'all' ? 'Tous les sites' : siteLbl(DK.site)) + (DK.filter === 'all' ? '' : ' · ' + fl);
    $('dkTitle').innerHTML = list.length + ' bureau' + (list.length > 1 ? 'x' : '') + ' <b>' + (DK.filter === 'all' ? (DK.occ ? 'au total' : 'vides') : fl) + '</b>';
    var html = '', last = null;
    list.forEach(function (b) {
      var fk = b.site + '|' + b.etage;
      if (fk !== last) { last = fk; html += '<div class="dk-fl">' + siteLbl(b.site) + ' · ' + floorLbl(b.etage) + ' · ' + esc(b.adresse || '') + '</div>'; }
      var os = oState(b.ref), ck = coverKey(b.ref), src = ck ? thumbSrc(b.ref, ck) : null;
      var n = Object.keys(st(b.ref)).length, pend = hasPending(b.ref);
      html += '<button class="card" data-ref="' + esc(b.ref) + '"><div class="cv">' + (src ? '<img src="' + esc(src) + '" alt="">' : '<span class="ph">' + esc(b.ref) + '</span>')
        + '<span class="ref">' + esc(b.ref) + '</span><span class="pill ' + os + '">' + OS_LBL[os] + '</span>' + (n ? '<span class="n">' + n + ' photo' + (n > 1 ? 's' : '') + (pend && S.admin ? ' · à valider' : '') + '</span>' : '') + '</div>'
        + '<div class="cb"><div><b>' + (b.cap ? b.cap + ' poste' + (b.cap > 1 ? 's' : '') : '') + (b.surface ? ' · ' + String(b.surface).replace('.', ',') + ' m²' : '') + '</b><div>' + (vacant(b) ? (b.dispo === 'future' ? 'Libre prochainement' : 'Libre') : 'Occupé') + '</div></div>'
        + '<div class="ang">' + angChips(b.ref) + '</div></div></button>';
    });
    $('dkGrid').innerHTML = html || '<div class="dempty">Aucun bureau dans cette sélection.</div>';
    /* Couvertures chargées au fil du défilement */
    if (DK.io) DK.io.disconnect();
    if ('IntersectionObserver' in window) {
      DK.io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { DK.io.unobserve(e.target); var r = e.target.dataset.ref; if (Object.keys(st(r)).length) loadThumbsFor(r); } }); }, { rootMargin: '300px' });
      [].forEach.call($('dkGrid').querySelectorAll('.card'), function (c) { if (!c.querySelector('img') || !_thFresh[c.dataset.ref]) DK.io.observe(c); });
    }
    deskSync();
  }
  var _thL = {};
  function loadThumbsFor(ref) {
    if (_thL[ref] || DEMO) return; _thL[ref] = true;
    idbForRef(ref).then(function (m) {
      S.thumbs[ref] = Object.assign({}, m, S.thumbs[ref] || {});
      if (_thFresh[ref] && !Object.keys(st(ref)).some(function (k) { return !thumbSrc(ref, k); })) return;
      return api('thumbs', { ref: ref }).then(function (j) { _thFresh[ref] = true; return Promise.all(Object.keys(j.thumbs || {}).map(function (k) { return putThumb(ref, k, j.thumbs[k]); })); });
    }).then(function () { _thL[ref] = false; deskRefreshSoon(); }).catch(function () { _thL[ref] = 'ko'; });
  }
  var _dkT = null; function deskRefreshSoon() { clearTimeout(_dkT); _dkT = setTimeout(function () { if ($('vDash').classList.contains('on')) renderDash(); if ($('drawer').classList.contains('on')) renderDrawer(); if ($('vAdmin').classList.contains('on')) renderAdmin(); }, 150); }
  /* Panneau latéral d'un bureau : photos + ajout */
  function openDrawer(ref) { DK.ref = ref; UP.ref = ref; var b = office(ref); if (b) UP.site = b.site; renderDrawer(); $('drawer').classList.add('on'); loadThumbsFor(ref); }
  function renderDrawer() {
    var b = office(DK.ref); if (!b) return;
    $('drEye').textContent = siteLbl(b.site) + ' · ' + floorLbl(b.etage) + ' · ' + (b.adresse || '');
    var os = oState(b.ref);
    $('drTitle').innerHTML = esc(b.ref) + ' <span class="pill ' + os + '" style="vertical-align:4px;font-size:9px">' + OS_LBL[os] + '</span>';
    $('drMeta').textContent = (b.cap ? b.cap + ' postes' : '') + (b.surface ? ' · ' + String(b.surface).replace('.', ',') + ' m²' : '') + ' · ' + (vacant(b) ? 'libre' : 'occupé');
    var s0 = st(b.ref), libres = sortKeys(Object.keys(s0).filter(function (k) { return k.indexOf('L_') === 0; }));
    $('drPhotos').innerHTML = REQUIRED.concat(libres).map(function (k) {
      var r = s0[k];
      if (!r) return '<div class="pc"><div class="im" style="border:1.5px dashed #d0c4a8;background:none">' + (S.jobs[b.ref + '|' + k] && S.jobs[b.ref + '|' + k].st === 'up' ? 'Envoi…' : 'Manquante') + '</div><div class="lb">' + esc(keyLabel(k)) + '</div></div>';
      var src = thumbSrc(b.ref, k);
      return '<div class="pc' + (r.main ? ' main' : '') + '" data-dk="' + esc(k) + '"><div class="im">' + (src ? '<img src="' + esc(src) + '" alt="">' : 'Aperçu…') + '</div>'
        + (S.admin ? '<div class="ac">' + (r.st !== 'ok' ? '<button class="v" data-dok="' + esc(k) + '">✓</button>' : '') + (r.st !== 'ko' ? '<button class="x" data-dko="' + esc(k) + '">✕</button>' : '') + '</div><button class="st" data-dmain="' + esc(k) + '">★' + (r.main ? ' Principale' : '') + '</button>' : '')
        + '<div class="lb">' + esc(keyLabel(k)) + ' <span class="pill ' + (r.st || 'pending') + '">' + ({ pending: 'À valider', ok: 'Validée', ko: 'Refusée' }[r.st] || 'À valider') + '</span></div><div class="meta">' + (r.st === 'ko' && r.why ? '↻ ' + esc(r.why) : esc((r.by || '').split('@')[0] + (r.t ? ' · ' + r.t : ''))) + '</div></div>';
    }).join('');
    renderQueue();
  }
  $('dkGrid').addEventListener('click', function (e) { var c = e.target.closest('.card'); if (c) openDrawer(c.dataset.ref); });
  $('dkGrid').addEventListener('dragover', function (e) { var c = e.target.closest('.card'); if (!c) return; e.preventDefault(); [].forEach.call(this.querySelectorAll('.card.drag'), function (x) { if (x !== c) x.classList.remove('drag'); }); c.classList.add('drag'); });
  $('dkGrid').addEventListener('dragleave', function (e) { var c = e.target.closest('.card'); if (c && !c.contains(e.relatedTarget)) c.classList.remove('drag'); });
  $('dkGrid').addEventListener('drop', function (e) { var c = e.target.closest('.card'); if (!c) return; e.preventDefault(); c.classList.remove('drag'); openDrawer(c.dataset.ref); addFiles(e.dataTransfer && e.dataTransfer.files); });
  $('dkSites').addEventListener('click', function (e) { var t = e.target.closest('[data-site]'); if (t) { DK.site = t.dataset.site; DK.q = ''; $('dkSearch').value = ''; renderDash(); } });
  $('dkFilters').addEventListener('click', function (e) { var t = e.target.closest('[data-f]'); if (t) { DK.filter = t.dataset.f; renderDash(); } });
  $('dkOcc').addEventListener('click', function () { DK.occ = !DK.occ; renderDash(); });
  $('dkSearch').addEventListener('input', function () { DK.q = this.value.trim(); renderDash(); });
  $('drClose').addEventListener('click', function () { $('drawer').classList.remove('on'); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && $('drawer').classList.contains('on') && !$('lbx').classList.contains('on')) $('drawer').classList.remove('on'); });
  $('drFiles').addEventListener('change', function () { addFiles(this.files); this.value = ''; });
  ['dragenter', 'dragover'].forEach(function (ev) { $('drDrop').addEventListener(ev, function (e) { e.preventDefault(); $('drDrop').classList.add('over'); }); });
  ['dragleave', 'drop'].forEach(function (ev) { $('drDrop').addEventListener(ev, function (e) { e.preventDefault(); $('drDrop').classList.remove('over'); }); });
  $('drDrop').addEventListener('drop', function (e) { addFiles(e.dataTransfer && e.dataTransfer.files); });
  $('drQueue').addEventListener('change', function (e) { var t = e.target.closest('[data-slot]'); if (t) { UP.items[+t.dataset.slot].slot = t.value; renderQueue(); } });
  $('drQueue').addEventListener('click', function (e) { var s = e.target.closest('[data-send]'), d = e.target.closest('[data-del]'); if (s) sendItem(UP.items[+s.dataset.send]); if (d) { UP.items.splice(+d.dataset.del, 1); renderQueue(); } });
  $('drSend').addEventListener('click', function () { UP.items.forEach(function (it) { if (it.ref === DK.ref && (it.st === 'ready' || it.st === 'ko')) sendItem(it); }); });
  $('drPhotos').addEventListener('click', function (e) {
    var t, ref = DK.ref;
    if ((t = e.target.closest('[data-dok]'))) return review([{ ref: ref, key: t.dataset.dok, decision: 'ok' }]);
    if ((t = e.target.closest('[data-dko]'))) { var k = t.dataset.dko; return askReason(ref + ' · ' + keyLabel(k), function (why) { review([{ ref: ref, key: k, decision: 'ko', why: why }]); }); }
    if ((t = e.target.closest('[data-dmain]'))) return setMain(ref, t.dataset.dmain);
    if ((t = e.target.closest('[data-dk]'))) { AD.flat = sortKeys(Object.keys(st(ref))).map(function (k) { return { ref: ref, b: office(ref), k: k, r: st(ref)[k] }; }); AD.cur = AD.flat.findIndex(function (x) { return x.k === t.dataset.dk; }); lbShow(); $('lbx').classList.add('on'); }
  });
  /* Rafraîchissement automatique (photos des concierges en direct) */
  setInterval(function () {
    if (document.hidden || !S._started || DEMO || !DESK()) return;
    loadStatus().then(deskRefreshSoon).catch(function () {});
  }, 60000);

  /* ====================== Démarrage ====================== */
  function start() {
    S._started = true;
    var who = DEMO ? 'Démonstration' : ('Photos · ' + (S.user.name || '').split(' ')[0]);
    $('whoBtn').textContent = who; $('whoBtn2').textContent = who; $('whoBtn3').textContent = who;
    show('vList'); $('listTitle').textContent = 'Chargement…';
    Promise.all([loadOffices(), loadStatus().catch(function (e) { if (!S.token && !DEMO) throw e; $('listErr').textContent = 'Avancement indisponible : ' + e.message; $('listErr').style.display = 'block'; })])
      .then(function () { renderList(); deskSync(); })
      .catch(function (e) { $('listErr').textContent = 'Chargement impossible : ' + e.message; $('listErr').style.display = 'block'; });
  }
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(function () {});
  if (DEMO) { $('demoBar').style.display = ''; S.user = { name: 'Démonstration', email: '' }; start(); return; }
  var saved = null; try { saved = localStorage.getItem('tb_ph_tok'); } catch (e) {}
  if (saved) { try { var p = b64urlJson(saved.split('.')[1]); if (p.exp * 1000 - Date.now() > 5 * 60 * 1000 && setToken(saved)) { start(); return; } } catch (e) {} }
  show('vLogin'); initGoogle();
})();

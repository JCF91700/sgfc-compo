/* =====================================================================
   Connexion, choix du club, accès du staff et pont vers la base Supabase.
   L'application (js/app.js) parle à la base à travers une petite interface
   (collection / doc / onSnapshot) que ce fichier fournit.
   ===================================================================== */
(function () {
  'use strict';
  const CFG = window.APP_CONFIG || {};
  const APP = CFG.appName || 'Compo Club';
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ROLES = { admin: 'Administrateur', staff: 'Staff', lecture: 'Lecture seule' };
  const KEY_CLUB = 'cc-club-choisi';
  let sb = null, session = null, membres = [], isPlat = false;

  /* téléchargement des PDF et fichiers Excel */
  const downloads = {
    async save({ filename, data }) {
      const blob = data instanceof Blob ? data : new Blob([data]);
      const url = URL.createObjectURL(blob), a = document.createElement('a');
      a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000); return { status: 'saved' };
    }
  };

  /* ---------- démarrage ---------- */
  document.addEventListener('DOMContentLoaded', start);

  function bootApp() {
    $('gate').hidden = true; $('app').hidden = false;
    const s = document.createElement('script'); s.src = 'js/app.js'; document.body.appendChild(s);
  }

  async function start() {
    if (!CFG.supabaseUrl || !CFG.supabaseAnonKey) { window.BACKEND = null; window.claude = { use: async n => n === 'downloads' ? downloads : null }; bootApp(); return; }
    if (!window.supabase || !window.supabase.createClient) return gate(`<h1>${esc(APP)}</h1><p>Le module de connexion n'a pas pu être chargé. Vérifiez votre connexion internet puis rechargez la page.</p>`);
    sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' } });
    const err = new URLSearchParams(location.hash.slice(1)).get('error_description');
    const { data } = await sb.auth.getSession();
    session = data.session;
    if (!session) return loginScreen(err ? 'Ce lien de connexion n\'est plus valable. Demandez-en un nouveau.' : '');
    if (/access_token|error/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search);
    await enter();
  }

  /* ---------- écrans d'accueil ---------- */
  function gate(html) { $('app').hidden = true; const g = $('gate'); g.hidden = false; g.className = 'gate'; g.innerHTML = `<div class="card">${html}</div>`; return g; }

  function loginScreen(msg) {
    const g = gate(`<h1>${esc(APP)}</h1><p>Connectez-vous avec l'adresse e-mail à laquelle votre club vous a invité. Vous recevrez un lien (et un code) de connexion.</p>
      <form id="lg-f"><label>Adresse e-mail<input id="lg-e" type="email" autocomplete="email" required></label><button class="btn pri" id="lg-b">Recevoir le lien de connexion</button></form>
      <form id="lg-c" hidden><p id="lg-sent"></p><label>Code reçu par e-mail<input id="lg-t" inputmode="numeric" autocomplete="one-time-code" maxlength="10"></label><button class="btn pri">Valider le code</button><p><button type="button" class="btn sm" id="lg-back">Changer d'adresse</button></p></form>
      <p class="note" id="lg-msg">${esc(msg)}</p>`);
    let email = '';
    g.querySelector('#lg-f').onsubmit = async e => {
      e.preventDefault(); email = $('lg-e').value.trim().toLowerCase(); $('lg-b').disabled = true; $('lg-msg').textContent = 'Envoi…';
      const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } });
      $('lg-b').disabled = false;
      if (error) { $('lg-msg').textContent = /rate|limit/i.test(error.message) ? 'Trop de demandes : patientez quelques minutes avant de réessayer.' : 'Envoi impossible : ' + error.message; return; }
      $('lg-f').hidden = true; $('lg-c').hidden = false; $('lg-msg').textContent = '';
      $('lg-sent').textContent = `Un e-mail a été envoyé à ${email}. Cliquez sur le lien qu'il contient, ou saisissez ici le code reçu.`;
    };
    g.querySelector('#lg-c').onsubmit = async e => {
      e.preventDefault(); const token = $('lg-t').value.trim(); if (!token) return;
      const { data, error } = await sb.auth.verifyOtp({ email, token, type: 'email' });
      if (error) { $('lg-msg').textContent = 'Code incorrect ou expiré.'; return; }
      session = data.session; enter();
    };
    g.querySelector('#lg-back').onclick = () => { $('lg-c').hidden = true; $('lg-f').hidden = false; };
  }

  async function logout() {
    try { await sb.auth.signOut(); } catch (e) { /* hors ligne : on nettoie quand même */ }
    Object.keys(localStorage).filter(k => k.startsWith('cc-')).forEach(k => localStorage.removeItem(k));
    location.reload();
  }

  async function loadMembres() {
    const uid = session.user.id;
    const [m, p] = await Promise.all([
      sb.from('membres').select('club_id,role,nom,email,clubs(nom,actif)').eq('user_id', uid),
      sb.from('plateforme_admins').select('user_id').eq('user_id', uid)
    ]);
    if (m.error) throw m.error;
    membres = (m.data || []).filter(x => x.clubs); isPlat = !!(p.data && p.data.length);
  }

  async function enter() {
    try {
      await sb.rpc('accepter_invitations');
      await loadMembres();
    } catch (e) { return gate(`<h1>${esc(APP)}</h1><p>Connexion à la base impossible pour l'instant. Rechargez la page dans un moment.</p><p><button class="btn" id="g-out">Se déconnecter</button></p>`).querySelector('#g-out').onclick = logout; }
    const email = session.user.email;
    if (!membres.length) {
      if (isPlat) { const g = gate(`<h1>Plateforme</h1><p class="note">Connecté : ${esc(email)} · <button class="btn sm" id="g-out">Se déconnecter</button></p><div id="plat"></div>`); g.querySelector('.card').style.maxWidth = '900px'; g.querySelector('#g-out').onclick = logout; return renderPlat($('plat')); }
      return gate(`<h1>${esc(APP)}</h1><p>Vous êtes connecté avec <b>${esc(email)}</b>, mais aucun club ne vous a encore donné accès.</p><p>Demandez à l'administrateur de votre club de vous inviter avec cette adresse, puis rechargez la page.</p><p><button class="btn" id="g-out">Se déconnecter</button></p>`).querySelector('#g-out').onclick = logout;
    }
    if (!membres[0].nom) {
      const g = gate(`<h1>Bienvenue</h1><p>Indiquez votre nom tel qu'il apparaîtra au reste du staff (par exemple « Karim, entraîneur adjoint »).</p><form id="nm-f"><input id="nm" maxlength="80" required><button class="btn pri">Continuer</button></form>`);
      return new Promise(() => { g.querySelector('#nm-f').onsubmit = async e => { e.preventDefault(); await sb.rpc('definir_mon_nom', { p_nom: $('nm').value }); enter(); }; });
    }
    const saved = localStorage.getItem(KEY_CLUB);
    const cur = membres.find(m => m.club_id === saved) || membres[0];
    localStorage.setItem(KEY_CLUB, cur.club_id);
    if (!cur.clubs.actif) {
      const g = gate(`<h1>${esc(cur.clubs.nom)}</h1><p>L'accès de ce club est suspendu pour le moment.</p>${CFG.contact ? `<p>Contact : <a href="mailto:${esc(CFG.contact)}">${esc(CFG.contact)}</a></p>` : ''}${membres.length > 1 ? clubSelect(cur.club_id) : ''}<p><button class="btn" id="g-out">Se déconnecter</button></p>`);
      g.querySelector('#g-out').onclick = logout; wireSelect(g); return;
    }
    window.BACKEND = { clubId: cur.club_id, role: cur.role, uid: session.user.id, email, isPlat, sb };
    window.claude = makeClaude(cur);
    renderAcct(cur);
    addEventListener('cc-route', e => { if (e.detail === 'club') renderMembres(); if (e.detail === 'plateforme') renderPlat($('plat')); });
    $('tab-plat').hidden = !isPlat;
    bootApp();
    renderMembres();
  }

  function clubSelect(cur) { return `<select id="club-sel" aria-label="Club">${membres.map(m => `<option value="${esc(m.club_id)}"${m.club_id === cur ? ' selected' : ''}>${esc(m.clubs.nom)}</option>`).join('')}</select>`; }
  function wireSelect(root) { const s = root.querySelector('#club-sel'); if (s) s.onchange = () => { localStorage.setItem(KEY_CLUB, s.value); location.hash = ''; location.reload(); }; }

  function renderAcct(cur) {
    const a = $('acct');
    a.innerHTML = (membres.length > 1 ? clubSelect(cur.club_id) : '') + `<button id="acct-out" title="${esc(session.user.email)}">Déconnexion</button>`;
    wireSelect(a); $('acct-out').onclick = logout;
  }

  /* ---------- pont vers la base (interface utilisée par app.js) ---------- */
  function makeClaude(cur) {
    const club = cur.club_id;
    const store = { joueurs: new Map(), compos: new Map(), matchs: new Map(), susp: new Map(), cpalib: new Map(), config: new Map() };
    const subs = { joueurs: [], compos: [], matchs: [], susp: [], cpalib: [], config: [] };
    const docSubs = [];
    let loaded = false, loading = null;
    const snapOf = coll => ({ docs: [...store[coll]].map(([id, d]) => ({ id, data: () => d })), metadata: { fromCache: false } });
    const emit = coll => {
      if (!loaded) return;
      subs[coll].forEach(s => { try { s.cb(snapOf(coll)); } catch (e) { console.error(e); } });
      docSubs.filter(s => s.coll === coll).forEach(s => { const d = store[coll].get(s.id); try { s.cb({ exists: d !== undefined, data: () => d }); } catch (e) { console.error(e); } });
    };
    async function loadAll() {
      const fresh = { joueurs: new Map(), compos: new Map(), matchs: new Map(), susp: new Map(), cpalib: new Map(), config: new Map() };
      for (let from = 0; ; from += 1000) {
        const { data, error } = await sb.from('docs').select('coll,id,data').eq('club_id', club).range(from, from + 999);
        if (error) throw error;
        data.forEach(r => fresh[r.coll] && fresh[r.coll].set(r.id, r.data));
        if (data.length < 1000) break;
      }
      for (const k in fresh) store[k] = fresh[k];
      loaded = true; Object.keys(store).forEach(emit);
    }
    const ready = () => loading || (loading = loadAll().catch(e => { loading = null; throw e; }));
    let subscribedOnce = false;
    sb.channel('docs-' + club)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'docs', filter: 'club_id=eq.' + club }, p => { const n = p.new; if (store[n.coll]) { store[n.coll].set(n.id, n.data); emit(n.coll); } })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'docs', filter: 'club_id=eq.' + club }, p => { const n = p.new; if (store[n.coll]) { store[n.coll].set(n.id, n.data); emit(n.coll); } })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'docs' }, p => { const o = p.old || {}; if (o.club_id === club && store[o.coll]) { store[o.coll].delete(o.id); emit(o.coll); } })
      .subscribe(status => { if (status === 'SUBSCRIBED') { if (subscribedOnce && loaded) loadAll().catch(() => {}); subscribedOnce = true; } });
    // rattrapage quand l'onglet redevient visible (téléphone mis en veille…)
    document.addEventListener('visibilitychange', () => { if (!document.hidden && loaded) loadAll().catch(() => {}); });

    const refused = e => { const x = new Error(e && e.message || 'refus'); x.code = e && (e.code === '42501' || /row-level security|permission/i.test(e.message || '')) ? 'invalid_argument' : 'unavailable'; return x; };
    const docApi = (coll, id) => ({
      async set(data) {
        const { error } = await sb.from('docs').upsert({ club_id: club, coll, id, data });
        if (error) throw refused(error);
        store[coll].set(id, JSON.parse(JSON.stringify(data))); emit(coll);
      },
      async delete() {
        const { error } = await sb.from('docs').delete().match({ club_id: club, coll, id });
        if (error) throw refused(error);
        store[coll].delete(id); emit(coll);
      },
      onSnapshot(cb, onErr) {
        const s = { coll, id, cb }; docSubs.push(s);
        ready().then(() => { const d = store[coll].get(id); cb({ exists: d !== undefined, data: () => d }); }, e => onErr && onErr(e));
        return () => docSubs.splice(docSubs.indexOf(s), 1);
      }
    });
    const db = {
      collection: coll => ({
        doc: id => docApi(coll, id),
        onSnapshot(cb, onErr) {
          const s = { cb }; subs[coll].push(s);
          ready().then(() => cb(snapOf(coll)), e => onErr && onErr(e));
          return () => subs[coll].splice(subs[coll].indexOf(s), 1);
        }
      }),
      doc: path => { const [coll, id] = String(path).split('/'); return docApi(coll, id); }
    };
    let staff = null;
    const user = {
      id: async () => session.user.id,
      can: async () => cur.role !== 'lecture',
      async profiles(ids) {
        if (!staff) { const { data } = await sb.from('membres').select('user_id,nom,email').eq('club_id', club); staff = data || []; }
        const o = {}; ids.forEach(id => { const m = staff.find(x => x.user_id === id); if (m) o[id] = { name: m.nom || m.email }; }); return o;
      }
    };
    return { use: async n => n === 'db' ? db : n === 'user' ? user : n === 'downloads' ? downloads : null };
  }

  /* ---------- accès du staff (onglet Club) ---------- */
  async function renderMembres() {
    const box = $('club-membres'); if (!box || !window.BACKEND) return;
    const B = window.BACKEND, admin = B.role === 'admin';
    const [m, i] = await Promise.all([
      sb.from('membres').select('user_id,nom,email,role').eq('club_id', B.clubId).order('email'),
      admin ? sb.from('invitations').select('email,role,created_at').eq('club_id', B.clubId).order('email') : Promise.resolve({ data: [] })
    ]);
    const M = m.data || [], I = i.data || [];
    const opt = r => Object.entries(ROLES).map(([k, l]) => `<option value="${k}"${k === r ? ' selected' : ''}>${l}</option>`).join('');
    box.innerHTML = `<div class="box"><h3 style="margin:0 0 8px;font-size:21px">Accès du staff</h3>
      <table class="mtab"><thead><tr><th>Personne</th><th>Rôle</th><th></th></tr></thead><tbody>
      ${M.map(x => `<tr data-u="${esc(x.user_id)}"><td><b>${esc(x.nom || '—')}</b><br><small class="note">${esc(x.email)}</small></td>
        <td>${admin ? `<select data-role>${opt(x.role)}</select>` : esc(ROLES[x.role] || x.role)}</td>
        <td>${admin && x.user_id !== B.uid ? '<button class="btn sm" data-rm>Retirer</button>' : x.user_id === B.uid ? '<small class="note">vous</small>' : ''}</td></tr>`).join('')}
      ${I.map(x => `<tr data-inv="${esc(x.email)}"><td><b>${esc(x.email)}</b><br><small class="note">invitation en attente</small></td><td>${esc(ROLES[x.role])}</td><td><button class="btn sm" data-cancel>Annuler</button></td></tr>`).join('')}
      </tbody></table>
      ${admin ? `<h4 style="margin:16px 0 4px">Inviter une personne</h4>
      <form class="form" id="inv-f"><label class="f">Adresse e-mail<input id="inv-e" type="email" required></label><label class="f">Rôle<select id="inv-r">${opt('staff')}</select></label><button class="btn pri" style="align-self:end">Inviter</button></form>
      <p class="note">La personne reçoit un e-mail de connexion. Elle peut aussi ouvrir l'adresse du site et se connecter avec cette adresse e-mail : l'accès s'active à sa première connexion.<br>Administrateur : identité du club et accès · Staff : convocations, compos, après-match · Lecture seule : consultation.</p>` : '<p class="note">Seul l\'administrateur du club gère les accès.</p>'}</div>`;
    if (!admin) return;
    box.querySelectorAll('[data-role]').forEach(s => s.onchange = async () => {
      const u = s.closest('tr').dataset.u; const { error } = await sb.from('membres').update({ role: s.value }).match({ club_id: B.clubId, user_id: u });
      note(error ? (/administrateur/.test(error.message) ? 'Le club doit garder au moins un administrateur.' : 'Modification refusée.') : 'Rôle modifié.'); renderMembres();
    });
    box.querySelectorAll('[data-rm]').forEach(b => b.onclick = async () => {
      if (!b.dataset.ok) { b.dataset.ok = 1; b.textContent = 'Confirmer ?'; return; }
      const u = b.closest('tr').dataset.u; const { error } = await sb.from('membres').delete().match({ club_id: B.clubId, user_id: u });
      note(error ? 'Retrait refusé.' : 'Accès retiré.'); renderMembres();
    });
    box.querySelectorAll('[data-cancel]').forEach(b => b.onclick = async () => {
      await sb.from('invitations').delete().match({ club_id: B.clubId, email: b.closest('tr').dataset.inv }); renderMembres();
    });
    $('inv-f').onsubmit = async e => {
      e.preventDefault(); const email = $('inv-e').value.trim().toLowerCase(), role = $('inv-r').value;
      if (M.some(x => x.email === email)) { note('Cette personne a déjà accès.'); return; }
      const { error } = await sb.from('invitations').upsert({ club_id: B.clubId, email, role });
      if (error) { note('Invitation refusée.'); return; }
      const r = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true, emailRedirectTo: location.origin + location.pathname } }).catch(x => ({ error: x }));
      note(r.error ? `Invitation enregistrée. L'e-mail n'a pas pu partir : donnez à ${email} l'adresse du site pour qu'il se connecte.` : `Invitation enregistrée et e-mail de connexion envoyé à ${email}.`);
      renderMembres();
    };
  }
  const note = t => { const e = $('toast'); if (!e) return alert(t); e.textContent = t; e.classList.add('on'); clearTimeout(note.h); note.h = setTimeout(() => e.classList.remove('on'), 3500); };

  /* ---------- plateforme (réservé à l'éditeur) ---------- */
  async function renderPlat(box) {
    if (!box || !isPlat) return;
    const [c, m] = await Promise.all([sb.from('clubs').select('id,nom,actif,note,created_at').order('nom'), sb.from('membres').select('club_id,role,email')]);
    const C = c.data || [], M = m.data || [];
    box.innerHTML = `<div class="box"><h3 style="margin:0 0 8px;font-size:21px">Clubs clients (${C.length})</h3>
      <table class="mtab"><thead><tr><th>Club</th><th>Accès</th><th>Administrateur(s)</th><th>Note interne</th></tr></thead><tbody>
      ${C.map(k => `<tr data-k="${esc(k.id)}"><td><b>${esc(k.nom)}</b><br><small class="note">créé le ${new Date(k.created_at).toLocaleDateString('fr-FR')} · ${M.filter(x => x.club_id === k.id).length} accès</small></td>
        <td><select data-actif><option value="1"${k.actif ? ' selected' : ''}>Actif</option><option value="0"${k.actif ? '' : ' selected'}>Suspendu</option></select></td>
        <td><small>${esc(M.filter(x => x.club_id === k.id && x.role === 'admin').map(x => x.email).join(', ') || 'invitation en attente')}</small></td>
        <td><input data-note value="${esc(k.note || '')}" placeholder="facture, échéance…"></td></tr>`).join('') || '<tr><td colspan="4" class="note">Aucun club pour l\'instant.</td></tr>'}
      </tbody></table>
      <h4 style="margin:16px 0 4px">Créer un club</h4>
      <form class="form" id="pc-f"><label class="f">Nom du club<input id="pc-n" required maxlength="120"></label><label class="f">E-mail de son administrateur<input id="pc-e" type="email" required></label><button class="btn pri" style="align-self:end">Créer</button></form>
      <p class="note">« Suspendu » coupe l'accès du club (par exemple en cas d'impayé) sans effacer ses données. Vous ne voyez pas les données des clubs : seulement leur nom et leurs accès.</p></div>`;
    box.querySelectorAll('[data-actif]').forEach(i => i.onchange = async () => { const on = i.value === '1'; const { error } = await sb.from('clubs').update({ actif: on }).eq('id', i.closest('tr').dataset.k); note(error ? 'Modification refusée.' : on ? 'Accès réactivé.' : 'Accès suspendu.'); });
    box.querySelectorAll('[data-note]').forEach(i => i.onchange = async () => { await sb.from('clubs').update({ note: i.value }).eq('id', i.closest('tr').dataset.k); note('Note enregistrée.'); });
    box.querySelector('#pc-f').onsubmit = async e => {
      e.preventDefault(); const nom = $('pc-n').value.trim(), email = $('pc-e').value.trim().toLowerCase();
      const { error } = await sb.rpc('creer_club', { p_nom: nom, p_email_admin: email });
      if (error) { note('Création refusée : ' + error.message); return; }
      const r = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true, emailRedirectTo: location.origin + location.pathname } }).catch(x => ({ error: x }));
      note(r.error ? `Club créé. Envoyez vous-même l'adresse du site à ${email}.` : `Club créé et e-mail de connexion envoyé à ${email}.`);
      renderPlat(box);
    };
  }
})();

/* Panier de devis multi-services (page d'accueil).
   Le panier est gardé dans le navigateur (localStorage, facultatif) ; l'envoi passe par la fonction
   serveur submit_quote_request, le suivi par track_quote_request. Dépend de app.js (client `db`). */
(function(){
  'use strict';
  var KEY = 'jc_devis_v1', MAX_ITEMS = 20;
  var $ = function(s, r){ return (r||document).querySelector(s); };
  var $$ = function(s, r){ return Array.prototype.slice.call((r||document).querySelectorAll(s)); };
  function esc(s){ return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }
  function haveDb(){ try { return typeof SUPABASE_ENABLED !== 'undefined' && SUPABASE_ENABLED && typeof db !== 'undefined' && db; } catch(e){ return false; } }
  function toast(m){ try{ showToast(m); }catch(e){} }

  var STATUS = { new:'Reçue', in_progress:"En cours d'étude", quoted:'Devis envoyé', accepted:'Accepté', refused:'Non retenu', archived:'Clôturée' };
  var MSG = {
    too_many: "Vous avez déjà envoyé plusieurs demandes. Réessayez dans une heure ou écrivez-nous sur WhatsApp.",
    contact_required: "Indiquez un téléphone ou un e-mail pour que nous puissions vous répondre.",
    invalid_email: "L'adresse e-mail ne semble pas valide.",
    invalid_phone: "Le numéro de téléphone ne semble pas valide.",
    invalid_name: "Indiquez votre nom.",
    invalid_items: "Vérifiez la liste des services (quantités entre 1 et 9999).",
    invalid_message: "Le message est trop long (2000 caractères maximum)."
  };

  /* ---------- panier ---------- */
  var basket = [];
  function load(){ try{ var v = JSON.parse(localStorage.getItem(KEY) || '[]'); if(Array.isArray(v)) basket = v.filter(function(i){ return i && typeof i.title === 'string' && i.title; }).slice(0, MAX_ITEMS).map(function(i){ return { title: i.title.slice(0,140), qty: Math.min(9999, Math.max(1, parseInt(i.qty,10) || 1)), note: String(i.note || '').slice(0,300) }; }); }catch(e){ basket = []; } }
  function save(){ try{ localStorage.setItem(KEY, JSON.stringify(basket)); }catch(e){} }
  function add(title){
    title = String(title || '').trim().slice(0,140); if(!title) return false;
    var f = basket.find(function(i){ return i.title.toLowerCase() === title.toLowerCase(); });
    if(f){ f.qty = Math.min(9999, f.qty + 1); }
    else { if(basket.length >= MAX_ITEMS){ toast('20 services maximum par demande'); return false; } basket.push({ title: title, qty: 1, note: '' }); }
    save(); refresh(); return true;
  }

  /* ---------- éléments de page ---------- */
  var modal, pill, lastFocus = null, view = 'form';
  function build(){
    pill = document.createElement('button');
    pill.type = 'button'; pill.id = 'dvPill'; pill.className = 'dv-pill'; pill.hidden = true; pill.setAttribute('data-dv-open', '');
    document.body.appendChild(pill);
    modal = document.createElement('div');
    modal.id = 'dvModal'; modal.className = 'dv-modal'; modal.hidden = true;
    modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true'); modal.setAttribute('aria-labelledby', 'dvTitle');
    modal.innerHTML = '<div class="dv-box" tabindex="-1">'
      + '<button type="button" class="dv-x" id="dvClose" aria-label="Fermer">✕</button>'
      + '<h2 id="dvTitle">Demande de devis</h2>'
      + '<div class="dv-tabs" role="tablist"><button type="button" role="tab" id="dvTabForm" aria-selected="true">Ma demande</button><button type="button" role="tab" id="dvTabTrack" aria-selected="false">Suivre une demande</button></div>'
      + '<div id="dvBody"></div></div>';
    document.body.appendChild(modal);
  }

  function serviceTitles(){
    var out = []; $$('#vtServices .vt-service h3').forEach(function(h){ var t = h.textContent.trim(); if(t && out.indexOf(t) < 0) out.push(t); });
    return out;
  }
  function refresh(){
    var n = basket.length;
    $$('[data-dv-count]').forEach(function(b){ b.textContent = n; b.hidden = !n; });
    if(pill){ pill.hidden = !n || !modal.hidden; pill.textContent = 'Mon devis (' + n + ')'; }
    $$('[data-dv-add]').forEach(function(b){
      var inBasket = basket.some(function(i){ return i.title.toLowerCase() === String(b.getAttribute('data-dv-add')).toLowerCase(); });
      b.classList.toggle('added', inBasket); b.textContent = inBasket ? '✓ Dans mon devis' : '+ Ajouter au devis';
    });
    if(modal && !modal.hidden && view === 'form') drawForm(true);
  }

  /* ---------- fenêtre ---------- */
  function open(tab){
    lastFocus = document.activeElement; modal.hidden = false; document.body.style.overflow = 'hidden'; pill.hidden = true;
    if(tab === 'track') drawTrack(); else drawForm();
    $('.dv-box', modal).focus();
  }
  function close(){ modal.hidden = true; document.body.style.overflow = ''; pill.hidden = !basket.length; if(lastFocus && lastFocus.focus) lastFocus.focus(); }
  function tabs(which){
    $('#dvTabForm').setAttribute('aria-selected', which === 'form'); $('#dvTabTrack').setAttribute('aria-selected', which === 'track');
  }

  function drawForm(keepFields){
    view = 'form'; tabs('form');
    var keep = {};
    if(keepFields){ ['dvName','dvTel','dvMail','dvBudget','dvDeadline','dvMsg'].forEach(function(id){ var e = document.getElementById(id); if(e) keep[id] = e.value; }); }
    var titles = serviceTitles().filter(function(t){ return !basket.some(function(i){ return i.title.toLowerCase() === t.toLowerCase(); }); });
    var list = basket.length ? basket.map(function(i, k){
      return '<li class="dv-item" data-k="' + k + '"><div class="dv-item-h"><strong>' + esc(i.title) + '</strong><button type="button" class="dv-rm" data-dv-rm aria-label="Retirer ' + esc(i.title) + '">✕</button></div>'
        + '<div class="dv-item-b"><div class="dv-qty"><button type="button" data-dv-q="-1" aria-label="Moins">−</button><input type="number" inputmode="numeric" min="1" max="9999" value="' + i.qty + '" data-dv-qty aria-label="Quantité"><button type="button" data-dv-q="1" aria-label="Plus">+</button></div>'
        + '<input type="text" class="dv-note" maxlength="300" placeholder="Précisions (taille, couleurs, texte…)" value="' + esc(i.note) + '" data-dv-note aria-label="Précisions pour ' + esc(i.title) + '"></div></li>';
    }).join('') : '<li class="dv-empty">Votre devis est vide. Ajoutez un service ci-dessous ou depuis la liste des services.</li>';
    $('#dvBody').innerHTML = '<ul class="dv-list">' + list + '</ul>'
      + '<div class="dv-add-row"><select id="dvPick" aria-label="Ajouter un service"><option value="">+ Ajouter un service…</option>' + titles.map(function(t){ return '<option>' + esc(t) + '</option>'; }).join('') + '<option value="__other">Autre (je précise)</option></select>'
      + '<input type="text" id="dvOther" maxlength="140" placeholder="Nom du service" hidden><button type="button" class="btn dv-btn" id="dvOtherAdd" hidden>Ajouter</button></div>'
      + '<form id="dvForm" novalidate><div class="dv-grid">'
      + '<div class="form-field"><label for="dvName">Votre nom *</label><input id="dvName" type="text" maxlength="120" autocomplete="name"></div>'
      + '<div class="form-field"><label for="dvTel">Téléphone / WhatsApp</label><input id="dvTel" type="tel" maxlength="40" autocomplete="tel"></div>'
      + '<div class="form-field"><label for="dvMail">E-mail</label><input id="dvMail" type="email" maxlength="200" autocomplete="email"></div>'
      + '<div class="form-field"><label for="dvDeadline">Délai souhaité</label><input id="dvDeadline" type="text" maxlength="80" placeholder="Ex. : dans 2 semaines"></div>'
      + '<div class="form-field"><label for="dvBudget">Budget indicatif</label><input id="dvBudget" type="text" maxlength="80" placeholder="Facultatif"></div></div>'
      + '<div class="form-field"><label for="dvMsg">Autres précisions</label><textarea id="dvMsg" rows="3" maxlength="2000"></textarea></div>'
      + '<div class="vt-hp" aria-hidden="true"><label>Ne pas remplir<input type="text" id="dvWebsite" tabindex="-1" autocomplete="off"></label></div>'
      + '<p class="dv-hint">Indiquez au moins un téléphone ou un e-mail. Vous recevrez un numéro de suivi.</p>'
      + '<button type="submit" class="btn dv-send" id="dvSend">Envoyer ma demande de devis</button><p class="dv-status" id="dvStatus" role="status" aria-live="polite"></p></form>';
    Object.keys(keep).forEach(function(id){ var e = document.getElementById(id); if(e) e.value = keep[id]; });
  }

  function whatsappBase(){
    var a = $('#vtWhatsapp'); var h = a && a.getAttribute('href');
    return /^https:\/\/wa\.me\/[0-9]+/.test(h || '') ? h.split('?')[0] : 'https://wa.me/50937320330';
  }
  function drawDone(ref){
    view = 'done'; tabs('form');
    var txt = encodeURIComponent('Bonjour, je viens d\'envoyer la demande de devis ' + ref + '.');
    $('#dvBody').innerHTML = '<div class="dv-done"><p class="dv-ok">✓ Votre demande a bien été envoyée.</p><p>Votre numéro de suivi :</p><p class="dv-ref" id="dvRef">' + esc(ref) + '</p>'
      + '<p class="dv-hint">Conservez-le : il vous permet de suivre l\'avancement de votre devis (onglet « Suivre une demande »). Nous revenons vers vous rapidement.</p>'
      + '<div class="dv-actions"><button type="button" class="btn dv-btn" id="dvCopy">Copier le numéro</button><a class="btn dv-send" target="_blank" rel="noopener" href="' + esc(whatsappBase()) + '?text=' + txt + '">Nous écrire sur WhatsApp</a><button type="button" class="btn dv-btn" id="dvDone">Fermer</button></div></div>';
  }

  function drawTrack(res, errMsg){
    view = 'track'; tabs('track');
    var out = '';
    if(errMsg) out = '<p class="dv-status err">' + esc(errMsg) + '</p>';
    else if(res){
      out = '<div class="dv-track"><p><strong>' + esc(res.ref) + '</strong> · <span class="dv-badge-st st-' + esc(res.status) + '">' + esc(STATUS[res.status] || res.status) + '</span></p>'
        + '<ul>' + (res.items || []).map(function(i){ return '<li>' + esc(i.qty) + ' × ' + esc(i.title) + (i.note ? ' <small>(' + esc(i.note) + ')</small>' : '') + '</li>'; }).join('') + '</ul>'
        + (res.public_note ? '<p class="dv-pubnote"><strong>Message de JC Multimedia :</strong><br>' + esc(res.public_note).replace(/\n/g, '<br>') + '</p>' : '')
        + '<p class="dv-hint">Dernière mise à jour : ' + esc(new Date(res.updated_at).toLocaleString('fr-FR')) + '</p></div>';
    }
    $('#dvBody').innerHTML = '<form id="dvTrackForm" novalidate><div class="form-field"><label for="dvTRef">Numéro de demande</label><input id="dvTRef" type="text" maxlength="20" placeholder="DV-26-0001" autocapitalize="characters"></div>'
      + '<div class="form-field"><label for="dvTContact">Téléphone ou e-mail utilisé dans la demande</label><input id="dvTContact" type="text" maxlength="200"></div>'
      + '<button type="submit" class="btn dv-send">Voir l\'état de ma demande</button></form><div id="dvTrackOut">' + out + '</div>';
  }

  /* ---------- événements ---------- */
  function onClick(ev){
    var t = ev.target;
    var a = t.closest('[data-dv-add]'); if(a){ ev.preventDefault(); var title = a.getAttribute('data-dv-add'); if(add(title)) toast('Ajouté à votre devis'); return; }
    if(t.closest('[data-dv-open]')){ ev.preventDefault(); if(typeof closeDrawer === 'function') try{ closeDrawer(); }catch(e){} open(); return; }
    if(modal.hidden) return;
    if(t === modal || t.id === 'dvClose' || t.id === 'dvDone'){ close(); return; }
    if(t.id === 'dvTabForm'){ basket.length || view === 'done' ? drawForm() : drawForm(); return; }
    if(t.id === 'dvTabTrack'){ drawTrack(); return; }
    if(t.id === 'dvCopy'){ var r = $('#dvRef').textContent; try{ navigator.clipboard.writeText(r).then(function(){ toast('Numéro copié'); }); }catch(e){ toast(r); } return; }
    if(t.id === 'dvOtherAdd'){ var o = $('#dvOther'); if(o.value.trim() && add(o.value)) { /* refresh() redessine */ } return; }
    var li = t.closest('.dv-item'); if(!li) return; var i = basket[Number(li.getAttribute('data-k'))]; if(!i) return;
    if(t.closest('[data-dv-rm]')){ basket.splice(Number(li.getAttribute('data-k')), 1); save(); refresh(); return; }
    var q = t.closest('[data-dv-q]'); if(q){ i.qty = Math.min(9999, Math.max(1, i.qty + Number(q.getAttribute('data-dv-q')))); save(); refresh(); }
  }
  function onInput(ev){
    var t = ev.target; if(t.id === 'dvPick'){
      if(t.value === '__other'){ $('#dvOther').hidden = $('#dvOtherAdd').hidden = false; $('#dvOther').focus(); }
      else if(t.value){ add(t.value); }
      return;
    }
    var li = t.closest && t.closest('.dv-item'); if(!li) return; var i = basket[Number(li.getAttribute('data-k'))]; if(!i) return;
    if(t.hasAttribute('data-dv-qty')){ var v = parseInt(t.value, 10); if(v >= 1 && v <= 9999){ i.qty = v; save(); $$('[data-dv-add]').length; } }
    if(t.hasAttribute('data-dv-note')){ i.note = t.value.slice(0, 300); save(); }
  }
  async function onSubmit(ev){
    var f = ev.target;
    if(f.id === 'dvForm'){
      ev.preventDefault();
      var st = $('#dvStatus'), btn = $('#dvSend');
      function say(m, ok){ st.textContent = m; st.className = 'dv-status ' + (ok ? 'ok' : 'err'); }
      if($('#dvWebsite').value){ say('Merci !', true); return; }
      var name = $('#dvName').value.trim(), tel = $('#dvTel').value.trim(), mail = $('#dvMail').value.trim();
      if(!basket.length) return say('Ajoutez au moins un service à votre devis.', false);
      if(!name) return say(MSG.invalid_name, false);
      if(!tel && !mail) return say(MSG.contact_required, false);
      if(!haveDb()) return say("Envoi impossible pour le moment. Écrivez-nous sur WhatsApp.", false);
      btn.disabled = true; say('Envoi en cours…', true);
      try{
        var r = await db.rpc('submit_quote_request', { p_name: name, p_phone: tel || null, p_email: mail || null,
          p_items: basket.map(function(i){ return { title: i.title, qty: i.qty, note: i.note || null }; }),
          p_message: $('#dvMsg').value.trim() || null, p_budget: $('#dvBudget').value.trim() || null, p_deadline: $('#dvDeadline').value.trim() || null });
        if(r.error) throw r.error;
        var ref = r.data && r.data.ref; if(!ref) throw new Error('no ref');
        basket = []; save(); refresh(); drawDone(ref);
      }catch(e){
        var code = String((e && e.message) || '').replace(/^[\s\S]*?(too_many|contact_required|invalid_[a-z]+)[\s\S]*$/, '$1');
        say(MSG[code] || "Une erreur est survenue. Réessayez ou écrivez-nous sur WhatsApp.", false); btn.disabled = false;
      }
    } else if(f.id === 'dvTrackForm'){
      ev.preventDefault();
      var ref2 = $('#dvTRef').value.trim(), c = $('#dvTContact').value.trim();
      if(!ref2 || !c) return drawTrackKeep(null, 'Indiquez le numéro et votre téléphone ou e-mail.', ref2, c);
      if(!haveDb()) return drawTrackKeep(null, 'Service indisponible pour le moment.', ref2, c);
      try{
        var r2 = await db.rpc('track_quote_request', { p_ref: ref2, p_contact: c });
        if(r2.error) throw r2.error;
        if(r2.data && r2.data.found) drawTrackKeep(r2.data, null, ref2, c);
        else drawTrackKeep(null, 'Aucune demande trouvée avec ces informations.', ref2, c);
      }catch(e){ drawTrackKeep(null, 'Une erreur est survenue. Réessayez.', ref2, c); }
    }
  }
  function drawTrackKeep(res, err, ref, c){ drawTrack(res, err); $('#dvTRef').value = ref || ''; $('#dvTContact').value = c || ''; }

  document.addEventListener('DOMContentLoaded', function(){
    load(); build(); refresh();
    document.addEventListener('click', onClick);
    document.addEventListener('change', onInput);
    document.addEventListener('input', function(ev){ if(ev.target.hasAttribute && ev.target.hasAttribute('data-dv-note')) onInput(ev); });
    document.addEventListener('submit', onSubmit);
    document.addEventListener('keydown', function(ev){ if(ev.key === 'Escape' && !modal.hidden) close(); });
    // Les services chargés depuis la base remplacent le HTML d'origine : on remet à jour l'état des boutons.
    var box = $('#vtServices'); if(box && 'MutationObserver' in window) new MutationObserver(function(){ refresh(); }).observe(box, { childList: true });
    if(location.hash === '#devis') open();
  });
})();

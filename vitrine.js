/* Page d'accueil « vitrine » : textes modifiables, services, réalisations, contact.
   Dépend de app.js (client Supabase `db`). Si la base est injoignable, le contenu
   déjà présent dans index.html reste affiché : la page ne dépend jamais du JavaScript
   pour être lisible. */
(function(){
  'use strict';
  var $ = function(s, r){ return (r||document).querySelector(s); };
  var $$ = function(s, r){ return Array.prototype.slice.call((r||document).querySelectorAll(s)); };
  function esc(s){ return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }
  function https(u){ return typeof u === 'string' && /^https:\/\//i.test(u) ? u : null; }
  function haveDb(){ try { return typeof SUPABASE_ENABLED !== 'undefined' && SUPABASE_ENABLED && typeof db !== 'undefined' && db; } catch(e){ return false; } }

  /* ---------- apparition douce ---------- */
  var io = ('IntersectionObserver' in window) ? new IntersectionObserver(function(entries){
    entries.forEach(function(e){ if(e.isIntersecting){ e.target.classList.add('in'); io.unobserve(e.target); } });
  }, { threshold: .12 }) : null;
  function reveal(){ $$('[data-reveal]:not(.in)').forEach(function(el){ if(io) io.observe(el); else el.classList.add('in'); }); }

  /* ---------- lien actif dans le bandeau ---------- */
  function trackNav(){
    if(!('IntersectionObserver' in window)) return;
    var links = $$('.vt-nav a[href^="#"]'), map = {};
    links.forEach(function(a){ map[a.getAttribute('href').slice(1)] = a; });
    var obs = new IntersectionObserver(function(entries){
      entries.forEach(function(e){ if(e.isIntersecting){ links.forEach(function(a){ a.classList.remove('active'); }); var a = map[e.target.id]; if(a) a.classList.add('active'); } });
    }, { rootMargin: '-45% 0px -50% 0px' });
    Object.keys(map).forEach(function(id){ var s = document.getElementById(id); if(s) obs.observe(s); });
  }

  /* ---------- textes modifiables (page_content : clés home_*) ---------- */
  async function loadTexts(){
    if(!haveDb()) return;
    try{
      var r = await db.from('page_content').select('key,value').like('key', 'home\\_%');
      if(r.error) throw r.error;
      (r.data || []).forEach(function(row){
        if(!row.value || !String(row.value).trim()) return;
        $$('[data-home-key="' + row.key + '"]').forEach(function(el){ el.textContent = row.value; });
      });
    }catch(e){ console.warn('textes accueil:', e); }
  }

  /* ---------- services (table home_services) ---------- */
  var ICON = '<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2l3 7h7l-5.5 4.5 2 7.5-6.5-4.5L5.5 21l2-7.5L2 9h7z"/></svg>';
  async function loadServices(){
    var box = $('#vtServices'); if(!box || !haveDb()) return;
    try{
      var r = await db.from('home_services').select('*').eq('is_active', true).order('sort_order', { ascending: true });
      if(r.error) throw r.error;
      if(!r.data || !r.data.length) return;          // rien en base : on garde le contenu d'origine
      box.innerHTML = r.data.map(function(s){
        var img = https(s.image_url);
        var media = img ? '<img src="' + esc(img) + '" alt="' + esc(s.title) + '" loading="lazy" decoding="async">' : ICON;
        return '<article class="vt-card vt-service" data-reveal><div class="vt-service-media"' + (img ? '' : ' aria-hidden="true"') + '>' + media + '</div>'
          + '<h3>' + esc(s.title) + '</h3><p>' + esc(s.description) + '</p>'
          + '<button type="button" class="dv-add" data-dv-add="' + esc(s.title) + '">+ Ajouter au devis</button>'
          + '<a class="vt-link" href="#contact" data-service="' + esc(s.title) + '">Demander des renseignements →</a></article>';
      }).join('');
      reveal();
    }catch(e){ console.warn('services accueil:', e); }
  }

  /* ---------- réalisations (table portfolio_items) + agrandissement ---------- */
  var WORKS = [], FILTER = '', lb = { work: null, i: 0, opener: null };
  function renderWorks(){
    var gal = $('#vtGallery'); if(!gal) return;
    var list = WORKS.filter(function(w){ return !FILTER || w.category === FILTER; });
    if(!list.length){ gal.innerHTML = '<p class="vt-muted">Nos réalisations seront bientôt présentées ici.</p>'; return; }
    gal.innerHTML = list.map(function(w){
      var idx = WORKS.indexOf(w), img = https((w.image_urls || [])[0]);
      return '<button type="button" class="vt-work" data-work="' + idx + '" aria-label="Agrandir : ' + esc(w.title) + '">'
        + (img ? '<img src="' + esc(img) + '" alt="' + esc(w.title) + '" loading="lazy" decoding="async">' : '')
        + '<span class="vt-work-cap">' + esc(w.title) + (w.category ? '<small>' + esc(w.category) + '</small>' : '') + '</span></button>';
    }).join('');
  }
  async function loadWorks(){
    var gal = $('#vtGallery'); if(!gal) return;
    if(!haveDb()){ gal.innerHTML = '<p class="vt-muted">Nos réalisations seront bientôt présentées ici.</p>'; return; }
    try{
      var r = await db.from('portfolio_items').select('*').eq('is_active', true).order('display_order', { ascending: true });
      if(r.error) throw r.error;
      WORKS = (r.data || []).filter(function(w){ return https((w.image_urls || [])[0]); });
    }catch(e){ console.warn('réalisations accueil:', e); WORKS = []; }
    var cats = []; WORKS.forEach(function(w){ if(w.category && cats.indexOf(w.category) < 0) cats.push(w.category); });
    var f = $('#vtFilters');
    if(f){
      f.innerHTML = cats.length > 1 ? ['Toutes'].concat(cats).map(function(c, i){
        return '<button type="button" data-cat="' + (i ? esc(c) : '') + '" aria-pressed="' + (i ? 'false' : 'true') + '">' + esc(c) + '</button>'; }).join('') : '';
      f.onclick = function(ev){
        var b = ev.target.closest('button[data-cat]'); if(!b) return;
        FILTER = b.getAttribute('data-cat');
        $$('button', f).forEach(function(x){ x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
        renderWorks();
      };
    }
    renderWorks();
  }
  function lbShow(){
    var w = lb.work, imgs = (w.image_urls || []).map(https).filter(Boolean);
    $('#vtLbImg').src = imgs[lb.i]; $('#vtLbImg').alt = w.title;
    $('#vtLbCap').textContent = w.title + (w.category ? ' — ' + w.category : '') + (imgs.length > 1 ? '  (' + (lb.i + 1) + '/' + imgs.length + ')' : '');
    $('#vtLbPrev').hidden = $('#vtLbNext').hidden = imgs.length < 2;
  }
  function lbOpen(idx, opener){ lb.work = WORKS[idx]; lb.i = 0; lb.opener = opener; $('#vtLightbox').hidden = false; document.body.style.overflow = 'hidden'; lbShow(); $('#vtLbClose').focus(); }
  function lbClose(){ $('#vtLightbox').hidden = true; document.body.style.overflow = ''; if(lb.opener) lb.opener.focus(); }
  function lbStep(d){ var n = (lb.work.image_urls || []).map(https).filter(Boolean).length; if(n < 2) return; lb.i = (lb.i + d + n) % n; lbShow(); }

  /* ---------- coordonnées (site_content + réglages) ---------- */
  async function loadContact(){
    if(!haveDb()) return;
    try{
      var r = await db.from('site_content').select('*').eq('id', 1).maybeSingle();
      if(r.error || !r.data) return;
      var c = r.data;
      if(c.phone_display){ var p = $('#vtPhone'); p.textContent = c.phone_display; p.href = 'tel:+' + String(c.phone_display).replace(/[^0-9]/g, ''); }
      if(c.email){ var m = $('#vtEmail'); m.textContent = c.email; m.href = 'mailto:' + c.email; }
      if(c.social_whatsapp_number){ $('#vtWhatsapp').href = 'https://wa.me/' + String(c.social_whatsapp_number).replace(/[^0-9]/g, ''); }
      if(c.address_1 || c.address_2){ $('#vtAddresses').innerHTML = [c.address_1, c.address_2].filter(Boolean).map(esc).join('<br>'); }
    }catch(e){ console.warn('coordonnées accueil:', e); }
  }

  /* ---------- formulaire de contact ---------- */
  var MSG = {
    too_many: "Vous avez déjà envoyé plusieurs messages. Réessayez dans une heure ou écrivez-nous sur WhatsApp.",
    contact_required: "Indiquez un téléphone ou un e-mail pour que nous puissions vous répondre.",
    invalid_email: "L'adresse e-mail ne semble pas valide.",
    invalid_phone: "Le numéro de téléphone ne semble pas valide.",
    invalid_name: "Indiquez votre nom.",
    invalid_message: "Votre message doit contenir entre 5 et 2000 caractères."
  };
  function initForm(){
    var form = $('#vtForm'); if(!form) return;
    var status = $('#vtStatus'), btn = $('#vtSend');
    function say(t, ok){ status.textContent = t; status.className = 'vt-status ' + (ok ? 'ok' : 'err'); }
    document.addEventListener('click', function(ev){
      var a = ev.target.closest('a[data-service]'); if(!a) return;
      var ta = $('#vtMsg'); if(ta && !ta.value.trim()) ta.value = 'Bonjour, je souhaite des renseignements sur : ' + a.getAttribute('data-service') + '.';
    });
    form.addEventListener('submit', async function(ev){
      ev.preventDefault();
      if($('#vtWebsite').value) { say('Merci !', true); form.reset(); return; }   // piège anti-robots
      var name = $('#vtName').value.trim(), phone = $('#vtTel').value.trim(), email = $('#vtMail').value.trim(), msg = $('#vtMsg').value.trim();
      if(!name){ return say(MSG.invalid_name, false); }
      if(!phone && !email){ return say(MSG.contact_required, false); }
      if(msg.length < 5){ return say(MSG.invalid_message, false); }
      if(!haveDb()){ return say("Envoi impossible pour le moment. Écrivez-nous sur WhatsApp.", false); }
      btn.disabled = true; say('Envoi en cours…', true);
      try{
        var r = await db.rpc('submit_contact_message', { p_name: name, p_phone: phone || null, p_email: email || null, p_message: msg });
        if(r.error) throw r.error;
        say('Merci ! Votre message a bien été envoyé. Nous revenons vers vous rapidement.', true);
        form.reset();
      }catch(e){
        var code = String((e && e.message) || '').replace(/^.*?(too_many|contact_required|invalid_[a-z]+).*$/s, '$1');
        say(MSG[code] || "Une erreur est survenue. Réessayez ou écrivez-nous sur WhatsApp.", false);
      }finally{ btn.disabled = false; }
    });
  }

  /* ---------- démarrage ---------- */
  document.addEventListener('click', function(ev){
    var w = ev.target.closest('.vt-work[data-work]'); if(w){ lbOpen(Number(w.getAttribute('data-work')), w); }
  });
  document.addEventListener('DOMContentLoaded', function(){
    var l = $('#vtLightbox');
    $('#vtLbClose').addEventListener('click', lbClose);
    $('#vtLbPrev').addEventListener('click', function(){ lbStep(-1); });
    $('#vtLbNext').addEventListener('click', function(){ lbStep(1); });
    l.addEventListener('click', function(ev){ if(ev.target === l) lbClose(); });
    document.addEventListener('keydown', function(ev){
      if(l.hidden) return;
      if(ev.key === 'Escape') lbClose(); else if(ev.key === 'ArrowLeft') lbStep(-1); else if(ev.key === 'ArrowRight') lbStep(1);
    });
    reveal(); trackNav(); initForm();
    loadTexts(); loadServices(); loadWorks(); loadContact();
  });
})();

/* Admin — onglet « Accueil » : textes de la page d'accueil, services, messages de contact.
   Utilise le client Supabase `db` et les aides de app.js (showToast, compressImageBlob).
   Les droits sont contrôlés par la base (RLS) : ce code ne donne aucun accès de plus. */
(function(){
  'use strict';
  var TEXTS = [
    ['home_hero_title','Titre principal (Hero)','JC Multimedia — Creative Digital Studio',false],
    ['home_hero_slogan','Slogan','Elevate your image',false],
    ['home_hero_text','Texte de présentation (Hero)','Nous accompagnons les particuliers, les entrepreneurs et les organisations dans la valorisation de leur image grâce à des solutions créatives, graphiques et publicitaires.',true],
    ['home_about_title','Titre « À propos »','À propos de JC Multimedia',false],
    ['home_about_text','Texte « À propos »',"JC Multimedia est un studio créatif spécialisé dans la conception graphique, la communication visuelle, la photographie et les solutions publicitaires personnalisées. Basés à Port-au-Prince, nous accompagnons nos clients, de l'idée au support final.",true],
    ['home_contact_text','Texte d\'introduction du contact','Une question, un devis, une idée ? Écrivez-nous : nous revenons vers vous.',true]
  ];
  var SERVICES = [], MESSAGES = [];
  function esc(s){ return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }
  function toast(m){ try{ showToast(m); }catch(e){ alert(m); } }
  function root(){ return document.getElementById('adminTab-home'); }

  window.renderAdminHome = async function(){
    var el = root(); if(!el) return;
    el.innerHTML = '<p class="card-sub">Chargement…</p>';
    var saved = {};
    try{
      var t = await db.from('page_content').select('key,value').like('key','home\\_%');
      (t.data || []).forEach(function(r){ saved[r.key] = r.value; });
      var s = await db.from('home_services').select('*').order('sort_order', { ascending: true });
      if(s.error) throw s.error; SERVICES = s.data || [];
      var m = await db.from('contact_messages').select('*').order('created_at', { ascending: false }).limit(50);
      if(m.error) throw m.error; MESSAGES = m.data || [];
    }catch(e){ console.error(e); el.innerHTML = '<div class="admin-note">Impossible de charger cet onglet. Vérifiez que vous êtes connecté.</div>'; return; }

    var unread = MESSAGES.filter(function(x){ return !x.is_read; }).length;
    el.innerHTML =
      '<div class="admin-note">La <strong>boutique</strong> n\'est pas concernée par cet onglet. Les <strong>réalisations</strong> de l\'accueil se gèrent dans l\'onglet « Portfolio » ; les coordonnées, dans « Contenu ».</div>'
      + '<h3 style="margin:22px 0 10px;">Textes de la page d\'accueil</h3>'
      + '<div class="card" style="padding:18px;">'
      + TEXTS.map(function(f){
          var v = saved[f[0]] != null ? saved[f[0]] : f[2];
          return '<div class="form-field"><label for="ha-' + f[0] + '">' + esc(f[1]) + '</label>'
            + (f[3] ? '<textarea id="ha-' + f[0] + '" rows="3">' + esc(v) + '</textarea>' : '<input type="text" id="ha-' + f[0] + '" value="' + esc(v) + '">') + '</div>';
        }).join('')
      + '<button class="btn btn-primary" id="haSaveTexts">Enregistrer les textes</button></div>'
      + '<h3 style="margin:26px 0 6px;">Services affichés sur l\'accueil</h3>'
      + '<p class="card-sub">Sans image, une icône sobre est affichée. N\'ajoutez que de vraies photos de vos travaux.</p>'
      + '<div id="haServices"></div><button class="btn btn-ghost" id="haAddService" style="margin-top:12px;">+ Ajouter un service</button>'
      + '<h3 style="margin:26px 0 10px;">Messages du formulaire de contact' + (unread ? ' <span class="item-code-tag">' + unread + ' non lu' + (unread > 1 ? 's' : '') + '</span>' : '') + '</h3>'
      + '<div id="haMessages"></div>';
    drawServices(); drawMessages();

    document.getElementById('haSaveTexts').onclick = async function(ev){
      var b = ev.target; b.disabled = true;
      try{
        var rows = TEXTS.map(function(f){ return { key: f[0], value: document.getElementById('ha-' + f[0]).value.trim(), updated_at: new Date().toISOString() }; });
        var r = await db.from('page_content').upsert(rows, { onConflict: 'key' }); if(r.error) throw r.error;
        toast('Textes enregistrés');
      }catch(e){ console.error(e); toast("Échec de l'enregistrement"); }
      b.disabled = false;
    };
    document.getElementById('haAddService').onclick = async function(){
      try{
        var next = SERVICES.reduce(function(a, x){ return Math.max(a, x.sort_order); }, 0) + 1;
        var r = await db.from('home_services').insert({ title: 'Nouveau service', description: '', sort_order: next, is_active: false }).select().single();
        if(r.error) throw r.error; SERVICES.push(r.data); drawServices(); toast('Service ajouté (masqué tant que vous ne l\'activez pas)');
      }catch(e){ console.error(e); toast("Échec de l'ajout"); }
    };
  };

  function drawServices(){
    var box = document.getElementById('haServices'); if(!box) return;
    box.innerHTML = SERVICES.map(function(s){
      return '<div class="admin-order-card" data-svc="' + s.id + '">'
        + '<div class="form-field"><label>Titre</label><input type="text" data-f="title" maxlength="120" value="' + esc(s.title) + '"></div>'
        + '<div class="form-field"><label>Description (600 caractères max.)</label><textarea data-f="description" rows="2" maxlength="600">' + esc(s.description) + '</textarea></div>'
        + '<div class="form-field"><label>Ordre d\'affichage</label><input type="number" data-f="sort_order" value="' + Number(s.sort_order) + '" style="max-width:110px;"></div>'
        + (s.image_url ? '<img src="' + esc(s.image_url) + '" alt="" style="max-width:160px;border-radius:8px;margin:6px 0;display:block;"><label style="font-size:.85rem;"><input type="checkbox" data-f="remove_image"> Retirer l\'image</label>' : '')
        + '<div class="form-field"><label>' + (s.image_url ? 'Remplacer l\'image' : 'Image (facultatif)') + '</label><input type="file" data-f="image" accept="image/*"></div>'
        + '<label style="display:flex;gap:8px;align-items:center;margin:8px 0;"><input type="checkbox" data-f="is_active"' + (s.is_active ? ' checked' : '') + '> Affiché sur l\'accueil</label>'
        + '<div style="display:flex;gap:10px;flex-wrap:wrap;"><button class="btn btn-primary" data-act="save-svc">Enregistrer</button><button class="btn btn-ghost" data-act="del-svc">Supprimer</button></div></div>';
    }).join('') || '<p class="card-sub">Aucun service.</p>';
  }

  function drawMessages(){
    var box = document.getElementById('haMessages'); if(!box) return;
    box.innerHTML = MESSAGES.map(function(m){
      var digits = String(m.phone || '').replace(/[^0-9]/g, '');
      return '<div class="admin-order-card" data-msg="' + m.id + '"' + (m.is_read ? '' : ' style="border-left:4px solid var(--amber);"') + '>'
        + '<div class="admin-order-head"><strong>' + esc(m.name) + '</strong><span class="mono">' + esc(new Date(m.created_at).toLocaleString('fr-FR')) + '</span></div>'
        + '<div class="card-sub">' + (m.phone ? esc(m.phone) : '') + (m.phone && m.email ? ' · ' : '') + (m.email ? esc(m.email) : '') + '</div>'
        + '<p style="white-space:pre-wrap;margin:8px 0;">' + esc(m.message) + '</p>'
        + '<div style="display:flex;gap:10px;flex-wrap:wrap;">'
        + (digits.length >= 8 ? '<a class="btn btn-wa" target="_blank" rel="noopener" href="https://wa.me/' + digits + '">Répondre sur WhatsApp</a>' : '')
        + (m.email ? '<a class="btn btn-ghost" href="mailto:' + esc(m.email) + '">Répondre par e-mail</a>' : '')
        + '<button class="btn btn-ghost" data-act="read-msg">' + (m.is_read ? 'Marquer non lu' : 'Marquer comme lu') + '</button>'
        + '<button class="btn btn-ghost" data-act="del-msg">Supprimer</button></div></div>';
    }).join('') || '<p class="card-sub">Aucun message pour le moment.</p>';
  }

  document.addEventListener('click', async function(ev){
    var btn = ev.target.closest('button[data-act]'); if(!btn || !root() || !root().contains(btn)) return;
    var act = btn.getAttribute('data-act');
    if(act === 'save-svc' || act === 'del-svc'){
      var card = btn.closest('[data-svc]'), id = Number(card.getAttribute('data-svc')), svc = SERVICES.find(function(x){ return x.id === id; });
      if(act === 'del-svc'){
        if(!confirm('Supprimer définitivement « ' + svc.title + ' » de l\'accueil ?')) return;
        var d = await db.from('home_services').delete().eq('id', id);
        if(d.error){ toast('Échec de la suppression'); return; }
        SERVICES = SERVICES.filter(function(x){ return x.id !== id; }); drawServices(); toast('Service supprimé'); return;
      }
      btn.disabled = true;
      try{
        var f = function(n){ return card.querySelector('[data-f="' + n + '"]'); };
        var title = f('title').value.trim(); if(!title){ toast('Le titre est obligatoire'); btn.disabled = false; return; }
        var image_url = svc.image_url;
        if(f('remove_image') && f('remove_image').checked) image_url = null;
        var file = f('image').files && f('image').files[0];
        if(file){
          var blob = await compressImageBlob(file).catch(function(){ return file; });
          var path = 'home-service-' + id + '-' + Date.now() + '.jpg';
          var up = await db.storage.from('catalog-images').upload(path, blob, { upsert: true, contentType: 'image/jpeg' }); if(up.error) throw up.error;
          image_url = db.storage.from('catalog-images').getPublicUrl(path).data.publicUrl;
        }
        var payload = { title: title, description: f('description').value.trim(), sort_order: parseInt(f('sort_order').value, 10) || 0, is_active: f('is_active').checked, image_url: image_url, updated_at: new Date().toISOString() };
        var u = await db.from('home_services').update(payload).eq('id', id); if(u.error) throw u.error;
        Object.assign(svc, payload); toast('Service enregistré'); drawServices();
      }catch(e){ console.error(e); toast("Échec de l'enregistrement"); btn.disabled = false; }
      return;
    }
    if(act === 'read-msg' || act === 'del-msg'){
      var mc = btn.closest('[data-msg]'), mid = Number(mc.getAttribute('data-msg')), msg = MESSAGES.find(function(x){ return x.id === mid; });
      if(act === 'del-msg'){
        if(!confirm('Supprimer ce message définitivement ?')) return;
        var dd = await db.from('contact_messages').delete().eq('id', mid); if(dd.error){ toast('Échec de la suppression'); return; }
        MESSAGES = MESSAGES.filter(function(x){ return x.id !== mid; }); drawMessages(); return;
      }
      var uu = await db.from('contact_messages').update({ is_read: !msg.is_read }).eq('id', mid);
      if(uu.error){ toast('Échec de la mise à jour'); return; } msg.is_read = !msg.is_read; drawMessages();
    }
  });
})();

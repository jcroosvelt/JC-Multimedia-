/* Admin — onglet « Devis » : demandes de devis reçues du site (panier multi-services).
   Les droits sont contrôlés par la base (RLS) : ce code ne donne aucun accès de plus. */
(function(){
  'use strict';
  var LABEL = { new:'Nouvelle', in_progress:'En cours', quoted:'Devis envoyé', accepted:'Accepté', refused:'Refusé', archived:'Archivée' };
  var QUOTES = [], INV = {}, FILTER = '';
  function esc(s){ return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }
  function toast(m){ try{ showToast(m); }catch(e){ alert(m); } }
  function root(){ return document.getElementById('adminTab-quotes'); }

  window.renderAdminQuotes = async function(){
    var el = root(); if(!el) return;
    el.innerHTML = '<p class="card-sub">Chargement…</p>';
    try{
      var r = await db.from('quote_requests').select('*').order('created_at', { ascending: false }).limit(200);
      if(r.error) throw r.error; QUOTES = r.data || [];
      await loadInvoices();
    }catch(e){ console.error(e); el.innerHTML = '<div class="admin-note">Impossible de charger les devis. Vérifiez que vous êtes connecté.</div>'; return; }
    el.innerHTML = '<div class="admin-note">Les demandes viennent du panier « Devis » de la page d\'accueil. Le client reçoit un numéro de suivi ; le <strong>message au client</strong> ci-dessous est visible par lui dans « Suivre une demande ». La note privée ne l\'est jamais.</div>'
      + '<div id="qFilters" style="display:flex;gap:8px;flex-wrap:wrap;margin:14px 0;"></div><div id="qList"></div>';
    draw();
  };

  async function loadInvoices(){
    INV = {}; var ids = QUOTES.map(function(q){ return q.invoice_id; }).filter(Boolean); if(!ids.length) return;
    var r = await db.from('fin_invoice_status').select('id,number,total,remaining,currency,state').in('id', ids); if(r.error) throw r.error;
    (r.data || []).forEach(function(i){ INV[i.id] = i; });
  }
  function money(n, c){ return new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(n) || 0) + ' ' + c; }
  var STATE = { unpaid:'impayée', partial:'partiellement payée', paid:'payée', cancelled:'annulée' };
  function invoiceBox(q){
    var i = INV[q.invoice_id]; if(!i) return '';
    return '<div class="admin-note" data-invoice><strong>Facture ' + esc(i.number) + '</strong> · ' + esc(money(i.total, i.currency)) + ' · ' + esc(STATE[i.state] || i.state) + (i.state === 'partial' ? ' (reste ' + esc(money(i.remaining, i.currency)) + ')' : '')
      + '<div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:8px;"><button class="btn btn-ghost" data-act="pdf-q">Facture PDF</button><button class="btn btn-ghost" data-act="go-q">Voir dans Créances</button></div></div>';
  }
  function counts(){ var c = {}; QUOTES.forEach(function(q){ c[q.status] = (c[q.status] || 0) + 1; }); return c; }
  function draw(){
    var f = document.getElementById('qFilters'), box = document.getElementById('qList'); if(!f || !box) return;
    var c = counts();
    f.innerHTML = [['', 'Toutes (' + QUOTES.length + ')']].concat(Object.keys(LABEL).map(function(k){ return [k, LABEL[k] + ' (' + (c[k] || 0) + ')']; })).map(function(x){
      return '<button type="button" class="btn ' + (FILTER === x[0] ? 'btn-primary' : 'btn-ghost') + '" data-qf="' + x[0] + '">' + esc(x[1]) + '</button>'; }).join('');
    var list = QUOTES.filter(function(q){ return !FILTER || q.status === FILTER; });
    box.innerHTML = list.map(card).join('') || '<p class="card-sub">Aucune demande.</p>';
  }

  function summary(q){
    return 'Devis ' + q.ref + ' — ' + q.name + '\n' + (q.items || []).map(function(i){ return '- ' + i.qty + ' × ' + i.title + (i.note ? ' (' + i.note + ')' : ''); }).join('\n')
      + (q.deadline ? '\nDélai : ' + q.deadline : '') + (q.budget ? '\nBudget : ' + q.budget : '');
  }
  function card(q){
    var digits = String(q.phone || '').replace(/[^0-9]/g, '');
    var wa = digits.length >= 8 ? 'https://wa.me/' + digits + '?text=' + encodeURIComponent('Bonjour ' + q.name + ', concernant votre demande de devis ' + q.ref + ' chez JC Multimedia : ') : '';
    var mail = q.email ? 'mailto:' + encodeURIComponent(q.email).replace(/%40/g, '@') + '?subject=' + encodeURIComponent('Votre demande de devis ' + q.ref) : '';
    return '<div class="admin-order-card" data-q="' + q.id + '"' + (q.status === 'new' ? ' style="border-left:4px solid var(--amber);"' : '') + '>'
      + '<div class="admin-order-head"><strong>' + esc(q.ref) + ' · ' + esc(q.name) + '</strong><span class="mono">' + esc(new Date(q.created_at).toLocaleString('fr-FR')) + '</span></div>'
      + '<div class="card-sub">' + (q.phone ? esc(q.phone) : '') + (q.phone && q.email ? ' · ' : '') + (q.email ? esc(q.email) : '') + '</div>'
      + '<ul style="margin:8px 0;padding-left:18px;">' + (q.items || []).map(function(i){ return '<li><strong>' + esc(i.qty) + ' ×</strong> ' + esc(i.title) + (i.note ? ' <em>(' + esc(i.note) + ')</em>' : '') + '</li>'; }).join('') + '</ul>'
      + (q.deadline || q.budget ? '<div class="card-sub">' + (q.deadline ? 'Délai : ' + esc(q.deadline) : '') + (q.deadline && q.budget ? ' · ' : '') + (q.budget ? 'Budget : ' + esc(q.budget) : '') + '</div>' : '')
      + (q.message ? '<p style="white-space:pre-wrap;margin:8px 0;">' + esc(q.message) + '</p>' : '')
      + invoiceBox(q)
      + '<div class="form-field"><label>Statut</label><select data-f="status">' + Object.keys(LABEL).map(function(k){ return '<option value="' + k + '"' + (k === q.status ? ' selected' : '') + '>' + esc(LABEL[k]) + '</option>'; }).join('') + '</select></div>'
      + '<div class="form-field"><label>Message au client (visible dans son suivi)</label><textarea data-f="public_note" rows="2" maxlength="1000">' + esc(q.public_note || '') + '</textarea></div>'
      + '<div class="form-field"><label>Note privée (jamais visible par le client)</label><textarea data-f="admin_note" rows="2" maxlength="2000">' + esc(q.admin_note || '') + '</textarea></div>'
      + '<div style="display:flex;gap:10px;flex-wrap:wrap;"><button class="btn btn-primary" data-act="save-q">Enregistrer</button>'
      + (!INV[q.invoice_id] || INV[q.invoice_id].state === 'cancelled' ? '<button class="btn btn-ghost" data-act="inv-q">Créer la facture</button>' : '')
      + (wa ? '<a class="btn btn-wa" target="_blank" rel="noopener" href="' + esc(wa) + '">WhatsApp</a>' : '')
      + (mail ? '<a class="btn btn-ghost" href="' + esc(mail) + '">E-mail</a>' : '')
      + '<button class="btn btn-ghost" data-act="copy-q">Copier le récapitulatif</button><button class="btn btn-ghost" data-act="del-q">Supprimer</button></div></div>';
  }

  document.addEventListener('click', async function(ev){
    var r = root(); if(!r || !r.contains(ev.target)) return;
    var fb = ev.target.closest('[data-qf]'); if(fb){ FILTER = fb.getAttribute('data-qf'); draw(); return; }
    var btn = ev.target.closest('button[data-act]'); if(!btn) return;
    var cardEl = btn.closest('[data-q]'), id = Number(cardEl.getAttribute('data-q')), q = QUOTES.find(function(x){ return x.id === id; }); if(!q) return;
    var act = btn.getAttribute('data-act');
    if(act === 'pdf-q'){ window.finPrintInvoice(q.invoice_id); return; }
    if(act === 'go-q'){ showAdminTab('fin-receivables'); return; }
    if(act === 'inv-q'){
      btn.disabled = true;
      await window.finInvoiceFromQuote(q, function(){ window.renderAdminQuotes(); });
      btn.disabled = false; return;
    }
    if(act === 'copy-q'){ try{ await navigator.clipboard.writeText(summary(q)); toast('Récapitulatif copié'); }catch(e){ toast('Copie impossible'); } return; }
    if(act === 'del-q'){
      if(!confirm('Supprimer définitivement la demande ' + q.ref + ' ?')) return;
      var d = await db.from('quote_requests').delete().eq('id', id); if(d.error){ toast('Échec de la suppression'); return; }
      QUOTES = QUOTES.filter(function(x){ return x.id !== id; }); draw(); return;
    }
    if(act === 'save-q'){
      btn.disabled = true;
      try{
        var f = function(n){ return cardEl.querySelector('[data-f="' + n + '"]'); };
        var p = { status: f('status').value, public_note: f('public_note').value.trim() || null, admin_note: f('admin_note').value.trim() || null };
        var u = await db.from('quote_requests').update(p).eq('id', id); if(u.error) throw u.error;
        Object.assign(q, p); toast('Demande enregistrée'); draw();
      }catch(e){ console.error(e); toast("Échec de l'enregistrement"); btn.disabled = false; }
    }
  });
})();

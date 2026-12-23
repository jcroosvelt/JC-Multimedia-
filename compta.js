/* Admin — module COMPTABILITÉ.
   Règles d'or : (1) toutes les écritures passent par des fonctions SQL atomiques (fin_*), jamais par un simple
   formulaire sur un solde ; (2) les montants restent des chaînes décimales saisies par l'utilisateur (aucun calcul
   en virgule flottante) ; (3) les totaux sont calculés en base (fin_report, fin_account_balances) ;
   (4) HTG et USD ne sont jamais additionnés. Les droits sont contrôlés par la base (RLS + fonctions). */
(function(){
  'use strict';
  var TABS = ['fin-dashboard','fin-income','fin-expense','fin-accounts','fin-transfers','fin-receivables','fin-payables','fin-invoices','fin-reports','fin-journal'];
  var S = { accounts: [], cats: [], parties: [], rate: 132, company: {} };
  var METHODS = ['Espèces','NatCash','MonCash','Merù','Virement bancaire','Carte bancaire','Autre'];
  var ERR = {
    exceeds_remaining: 'Le montant dépasse le reste à payer de la facture.', exceeds_order_total: 'Le total encaissé dépasserait celui de la commande (doublon évité).',
    exceeds_refundable: 'Le remboursement dépasse le montant remboursable.', currency_mismatch: 'La devise du compte ne correspond pas.', invalid_amount: 'Montant invalide (2 décimales maximum, supérieur à 0).',
    invalid_date: 'Date invalide.', account_inactive: 'Ce compte est désactivé.', account_not_found: 'Compte introuvable.', reason_required: 'Le motif est obligatoire (3 caractères minimum).',
    already_voided: 'Cette opération est déjà annulée.', has_refunds: "Cette recette a des remboursements : annulez-les d'abord.", not_refundable: 'Cette opération ne peut pas être remboursée.',
    rate_required: 'Taux de change obligatoire entre deux devises.', rate_not_allowed: 'Pas de taux entre deux comptes de même devise.', same_account: 'Choisissez deux comptes différents.',
    forbidden: "Vous n'avez pas l'autorisation de faire cette opération.", invalid_items: 'Lignes de facture invalides.', invalid_party: 'Client ou fournisseur invalide.', has_payments: 'Une facture déjà payée ne peut pas être annulée.',
    invoice_cancelled: 'Cette facture est annulée.', order_not_found: 'Commande introuvable.', invalid_category: 'Catégorie invalide.', already_invoiced: 'Une facture existe déjà pour ce devis.', quote_not_found: 'Demande de devis introuvable.', invalid_due_date: "L'échéance précède la date de la facture.", cannot_void_reversal: 'Une annulation ne peut pas être annulée.'
  };
  function esc(s){ return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }
  function $(s, r){ return (r || document).querySelector(s); }
  function $$(s, r){ return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function toast(m){ try{ showToast(m); }catch(e){ alert(m); } }
  function errMsg(e){ var m = String((e && e.message) || e || ''); for(var k in ERR){ if(m.indexOf(k) >= 0) return ERR[k]; } return 'Erreur : ' + m.slice(0, 140); }
  function today(){ return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Port-au-Prince' }).format(new Date()); }
  function addDays(iso, n){ var d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function fmt(n, cur){ return new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(n) || 0) + ' ' + (cur || 'HTG'); }
  function dfr(iso){ return iso ? new Date(iso + 'T12:00:00Z').toLocaleDateString('fr-FR') : '—'; }
  function amount(v){ var s = String(v == null ? '' : v).trim().replace(',', '.'); return /^\d+(\.\d{1,2})?$/.test(s) && Number(s) > 0 ? s : null; }
  function uuid(){ return (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c){ var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }); }
  function panel(name){ return document.getElementById('adminTab-' + name); }
  function opts(list, sel, ph){ return (ph != null ? '<option value="">' + esc(ph) + '</option>' : '') + list.map(function(o){ return '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(sel) ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join(''); }
  function accOpts(sel, ph, onlyActive){ return opts(S.accounts.filter(function(a){ return !onlyActive || a.is_active; }).map(function(a){ return [a.id, a.name + ' (' + a.currency + ')']; }), sel, ph); }
  function partyOpts(kind, sel){ return opts(S.parties.filter(function(p){ return p.kind === kind; }).map(function(p){ return [p.id, p.name + (p.phone ? ' · ' + p.phone : '')]; }), sel, kind === 'customer' ? '— Client —' : '— Fournisseur —'); }
  function catOpts(kind, sel){ return opts(S.cats.filter(function(c){ return c.kind === kind && c.is_active; }).map(function(c){ return [c.id, c.name]; }), sel, '— Catégorie —'); }
  function note(t){ return '<div class="admin-note">' + t + '</div>'; }
  function table(head, rows, empty){
    if(!rows.length) return '<p class="card-sub">' + esc(empty || 'Aucune donnée.') + '</p>';
    return '<div class="fin-scroll"><table class="fin-table"><thead><tr>' + head.map(function(h){ return '<th>' + esc(h) + '</th>'; }).join('') + '</tr></thead><tbody>' + rows.join('') + '</tbody></table></div>';
  }
  function sumByCur(rows, key){ var o = {}; rows.forEach(function(r){ var c = r.currency; o[c] = (o[c] || 0) + Math.round(Number(r[key]) * 100); }); Object.keys(o).forEach(function(c){ o[c] = o[c] / 100; }); return o; }
  function curLine(o){ var k = Object.keys(o); return k.length ? k.map(function(c){ return fmt(o[c], c); }).join(' · ') : fmt(0, 'HTG'); }

  /* ---------- données de base ---------- */
  async function loadBase(){
    var a = await db.from('fin_account_balances').select('*').order('id'); if(a.error) throw a.error; S.accounts = a.data || [];
    var c = await db.from('fin_categories').select('*').order('name'); if(c.error) throw c.error; S.cats = c.data || [];
    var p = await db.from('fin_parties').select('*').order('name'); if(p.error) throw p.error; S.parties = p.data || [];
    var st = await db.from('settings').select('exchange_rate').limit(1); if(st.data && st.data[0]) S.rate = st.data[0].exchange_rate;
    if(!S.company.loaded){ var sc = await db.from('site_content').select('*').eq('id', 1).maybeSingle(); S.company = Object.assign({ loaded: true }, sc.data || {}); }
  }

  /* ---------- périodes ---------- */
  function range(preset, from, to){
    var t = today(), d = new Date(t + 'T12:00:00Z'), y = t.slice(0, 4), m = t.slice(5, 7);
    if(preset === 'today') return [t, t];
    if(preset === 'week'){ var dow = (d.getUTCDay() + 6) % 7; return [addDays(t, -dow), t]; }
    if(preset === 'month') return [y + '-' + m + '-01', t];
    if(preset === 'quarter'){ var q = Math.floor((Number(m) - 1) / 3) * 3 + 1; return [y + '-' + String(q).padStart(2, '0') + '-01', t]; }
    if(preset === 'year') return [y + '-01-01', t];
    return [from || t, to || t];
  }
  var PRESETS = [['today', "Aujourd'hui"], ['week', 'Cette semaine'], ['month', 'Ce mois'], ['quarter', 'Ce trimestre'], ['year', 'Cette année'], ['custom', 'Période personnalisée']];
  function periodBar(id, cur){
    return '<div class="fin-period" id="' + id + '">' + PRESETS.map(function(p){ return '<button type="button" class="btn btn-ghost fin-chip" data-preset="' + p[0] + '" aria-pressed="' + (p[0] === cur ? 'true' : 'false') + '">' + p[1] + '</button>'; }).join('')
      + '<span class="fin-custom" style="' + (cur === 'custom' ? '' : 'display:none;') + '"><input type="date" data-k="from"> → <input type="date" data-k="to"></span></div>';
  }
  function readPeriod(id){
    var bar = document.getElementById(id), pr = $('[aria-pressed="true"]', bar), preset = pr ? pr.getAttribute('data-preset') : 'month';
    return range(preset, $('[data-k="from"]', bar).value, $('[data-k="to"]', bar).value);
  }
  function wirePeriod(id, cb){
    var bar = document.getElementById(id); if(!bar) return;
    bar.addEventListener('click', function(ev){
      var b = ev.target.closest('[data-preset]'); if(!b) return;
      $$('[data-preset]', bar).forEach(function(x){ x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
      $('.fin-custom', bar).style.display = b.getAttribute('data-preset') === 'custom' ? '' : 'none';
      if(b.getAttribute('data-preset') !== 'custom') cb();
    });
    $$('input[type="date"]', bar).forEach(function(i){ i.addEventListener('change', cb); });
  }

  /* ---------- graphiques simples (SVG, sans bibliothèque) ---------- */
  function bars(items, color){
    var max = Math.max.apply(null, items.map(function(i){ return Number(i.v); }).concat([1]));
    return '<div class="fin-hbars">' + items.map(function(i){ return '<div class="fin-hbar"><span class="fin-hl">' + esc(i.l) + '</span><span class="fin-hb"><i style="width:' + Math.max(2, Number(i.v) / max * 100) + '%;background:' + (color || 'var(--amber)') + '"></i></span><span class="fin-hv">' + esc(i.t) + '</span></div>'; }).join('') + '</div>';
  }
  function series(rows){
    if(!rows.length) return '<p class="card-sub">Aucun mouvement sur la période.</p>';
    var max = Math.max.apply(null, rows.map(function(r){ return Math.max(Number(r.income) - Number(r.refunds), Number(r.expense)); }).concat([1])), w = 100 / rows.length;
    return '<svg class="fin-chart" viewBox="0 0 100 44" preserveAspectRatio="none" role="img" aria-label="Évolution des recettes et des dépenses">' + rows.map(function(r, i){
      var h1 = Math.max(0, Number(r.income) - Number(r.refunds)) / max * 38, h2 = Number(r.expense) / max * 38, x = i * w;
      return '<rect x="' + (x + w * 0.1).toFixed(2) + '" y="' + (40 - h1).toFixed(2) + '" width="' + (w * 0.38).toFixed(2) + '" height="' + h1.toFixed(2) + '" fill="#1c7a45"><title>' + esc(dfr(r.day) + ' — recettes ' + fmt(r.income, r.currency)) + '</title></rect>'
        + '<rect x="' + (x + w * 0.5).toFixed(2) + '" y="' + (40 - h2).toFixed(2) + '" width="' + (w * 0.38).toFixed(2) + '" height="' + h2.toFixed(2) + '" fill="#C9362C"><title>' + esc(dfr(r.day) + ' — dépenses ' + fmt(r.expense, r.currency)) + '</title></rect>'; }).join('')
      + '<line x1="0" y1="40" x2="100" y2="40" stroke="#ccd" stroke-width=".3"/></svg><p class="card-sub fin-legend"><i style="background:#1c7a45"></i> Recettes (nettes des remboursements) <i style="background:#C9362C"></i> Dépenses</p>';
  }

  /* ---------- fenêtre modale ---------- */
  function modal(title, body, onSubmit){
    var o = document.createElement('div'); o.className = 'fin-modal';
    o.innerHTML = '<div class="fin-modal-box" role="dialog" aria-modal="true" aria-label="' + esc(title) + '"><button class="fin-x" type="button" aria-label="Fermer">✕</button><h3>' + esc(title) + '</h3><form>' + body + '<div class="fin-actions"><button class="btn btn-primary" type="submit">Valider</button><button class="btn btn-ghost" type="button" data-cancel>Annuler</button></div><p class="fin-err" role="alert"></p></form></div>';
    document.body.appendChild(o);
    var f = $('form', o), err = $('.fin-err', o);
    function close(){ o.remove(); }
    $('.fin-x', o).onclick = close; $('[data-cancel]', o).onclick = close;
    f.addEventListener('submit', async function(ev){
      ev.preventDefault(); var b = $('button[type=submit]', f); b.disabled = true; err.textContent = '';
      try{ await onSubmit(f); close(); }catch(e){ err.textContent = errMsg(e); b.disabled = false; }
    });
    var first = $('input,select,textarea', f); if(first) first.focus();
    return f;
  }
  function field(label, html){ return '<div class="form-field"><label>' + esc(label) + '</label>' + html + '</div>'; }

  /* ---------- pièces jointes (stockage privé) ---------- */
  async function upload(file){
    if(!file) return null;
    if(file.size > 5 * 1024 * 1024) throw new Error('Fichier trop lourd (5 Mo maximum)');
    var ext = (file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5) || 'bin';
    var path = uuid() + '.' + ext, up = await db.storage.from('fin-documents').upload(path, file, { contentType: file.type });
    if(up.error) throw up.error; return path;
  }
  async function openAttachment(path){
    var r = await db.storage.from('fin-documents').createSignedUrl(path, 300);
    if(r.error){ toast('Justificatif introuvable'); return; } window.open(r.data.signedUrl, '_blank', 'noopener');
  }

  /* ---------- documents imprimables (PDF via « Enregistrer au format PDF ») ---------- */
  function doc(title, ref, inner){
    var c = S.company, w = window.open('', '_blank'); if(!w){ toast('Autorisez les fenêtres pour générer le document'); return; }
    var logo = (typeof RECU_LOGO_SRC !== 'undefined') ? RECU_LOGO_SRC : '';
    w.document.write('<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>' + esc(title + ' ' + ref) + '</title><style>body{font:14px/1.5 Arial,sans-serif;color:#12234F;margin:0;padding:28px}h1{font-size:22px;margin:0}.top{display:flex;justify-content:space-between;gap:20px;border-bottom:3px solid #7A1F35;padding-bottom:14px;margin-bottom:18px}.top img{height:54px}table{width:100%;border-collapse:collapse;margin:14px 0}th,td{border:1px solid #d5dbe8;padding:7px 9px;text-align:left}th{background:#EEF1F7}.r{text-align:right}.tot td{font-weight:700}.box{background:#F7F8FC;border:1px solid #E3E7F0;border-radius:8px;padding:10px 14px;margin:10px 0}.st{display:inline-block;padding:3px 10px;border-radius:999px;background:#EEF1F7;font-weight:700}small{color:#6B7690}@media print{button{display:none}body{padding:0}}</style></head><body><button onclick="window.print()" style="margin-bottom:14px;padding:8px 16px">Imprimer / Enregistrer en PDF</button><div class="top"><div>' + (logo ? '<img src="' + esc(logo) + '" alt="">' : '') + '<h1>' + esc(title) + '</h1><div>Réf. <b>' + esc(ref) + '</b></div></div><div style="text-align:right"><b>JC Multimedia — Creative Digital Studio</b><br>' + esc(c.address_1 || '') + '<br>' + esc(c.address_2 || '') + '<br>' + esc(c.phone_display || '') + ' · ' + esc(c.email || '') + (c.nif ? '<br>NIF : ' + esc(c.nif) : '') + '</div></div>' + inner + '<p><small>Document généré le ' + esc(new Date().toLocaleString('fr-FR')) + '.</small></p></body></html>');
    w.document.close();
  }
  var STATE_FR = { unpaid: 'Impayée', partial: 'Partiellement payée', paid: 'Payée', cancelled: 'Annulée' };
  async function docInvoice(id){
    var r = await db.from('fin_invoice_status').select('*').eq('id', id).single(); if(r.error){ toast(errMsg(r.error)); return; }
    var i = r.data, p = S.parties.find(function(x){ return x.id === i.party_id; }) || {};
    var lines = (i.items || []).map(function(l){ return '<tr><td>' + esc(l.description) + '</td><td class="r">' + esc(l.quantity) + '</td><td class="r">' + fmt(l.unit_price, i.currency) + '</td><td class="r">' + fmt(Math.round(Number(l.quantity) * Number(l.unit_price) * 100) / 100, i.currency) + '</td></tr>'; }).join('');
    doc(i.kind === 'customer' ? 'FACTURE' : 'FACTURE FOURNISSEUR', i.number, '<div class="box"><b>' + (i.kind === 'customer' ? 'Client' : 'Fournisseur') + ' :</b> ' + esc(p.name || i.party_name) + (p.phone ? ' · ' + esc(p.phone) : '') + (p.address ? '<br>' + esc(p.address) : '') + '<br>Date : ' + dfr(i.issued_on) + (i.due_on ? ' · Échéance : ' + dfr(i.due_on) : '') + (i.order_code ? ' · Commande ' + esc(i.order_code) : '') + '</div><table><thead><tr><th>Description</th><th class="r">Qté</th><th class="r">Prix unitaire</th><th class="r">Montant</th></tr></thead><tbody>' + lines + '</tbody><tfoot><tr class="tot"><td colspan="3" class="r">Total</td><td class="r">' + fmt(i.total, i.currency) + '</td></tr><tr><td colspan="3" class="r">Déjà payé</td><td class="r">' + fmt(i.paid, i.currency) + '</td></tr><tr class="tot"><td colspan="3" class="r">Reste à payer</td><td class="r">' + fmt(i.remaining, i.currency) + '</td></tr></tfoot></table><p>Statut de paiement : <span class="st">' + esc(STATE_FR[i.state]) + '</span></p>' + (i.notes ? '<p>' + esc(i.notes) + '</p>' : ''));
  }
  async function docTx(id){
    var r = await db.from('fin_transactions').select('*, account:fin_accounts(name), party:fin_parties(name,phone), category:fin_categories(name)').eq('id', id).single(); if(r.error){ toast(errMsg(r.error)); return; }
    var t = r.data, isIn = t.direction === 'in', dep = t.category && t.category.name === 'Acompte client';
    var title = t.kind === 'expense' ? 'JUSTIFICATIF DE DÉPENSE' : t.kind === 'refund' ? 'REÇU DE REMBOURSEMENT' : (dep ? "REÇU D'ACOMPTE" : 'REÇU DE PAIEMENT');
    doc(title, t.reference, '<div class="box"><b>' + (t.kind === 'expense' ? 'Fournisseur' : 'Client') + ' :</b> ' + esc((t.party && t.party.name) || '—') + '<br>Date : ' + dfr(t.occurred_on) + '</div><table><tbody><tr><th>Description</th><td>' + esc(t.description) + '</td></tr><tr><th>Catégorie</th><td>' + esc((t.category && t.category.name) || '—') + '</td></tr><tr><th>Mode de paiement</th><td>' + esc(t.payment_method || '—') + '</td></tr><tr><th>Compte</th><td>' + esc(t.account.name) + '</td></tr><tr><th>Montant ' + (isIn ? 'reçu' : 'payé') + '</th><td><b>' + fmt(t.amount, t.currency) + '</b></td></tr>' + (t.order_code ? '<tr><th>Commande</th><td>' + esc(t.order_code) + '</td></tr>' : '') + '</tbody></table><p>Statut : <span class="st">' + (t.voided_by ? 'Annulé' : 'Validé') + '</span></p>' + (t.notes ? '<p>' + esc(t.notes) + '</p>' : ''));
  }

  /* ---------- export CSV (anti-injection de formules) ---------- */
  function csv(name, head, rows){
    var cell = function(v){ v = String(v == null ? '' : v); if(/^[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
    var txt = '﻿' + [head].concat(rows).map(function(r){ return r.map(cell).join(';'); }).join('\r\n');
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: 'text/csv;charset=utf-8' })); a.download = name + '.csv'; document.body.appendChild(a); a.click(); setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  /* ---------- listes d'opérations ---------- */
  async function loadTx(kinds, from, to, extra){
    var q = db.from('fin_transactions').select('*, account:fin_accounts(name,currency), party:fin_parties(name), category:fin_categories(name)').in('kind', kinds).gte('occurred_on', from).lte('occurred_on', to).order('occurred_on', { ascending: false }).order('id', { ascending: false }).limit(300);
    if(extra && extra.account) q = q.eq('account_id', extra.account);
    var r = await q; if(r.error) throw r.error; return r.data || [];
  }
  function who(t){ return t.source === 'shop' ? 'Boutique (auto)' : t.source === 'system' ? 'Système' : 'Administration'; }
  function txRow(t, actions){
    var v = t.voided_by ? ' class="fin-void"' : '';
    return '<tr' + v + ' data-tx="' + t.id + '"><td>' + esc(t.reference) + '</td><td>' + dfr(t.occurred_on) + '</td><td>' + esc((t.party && t.party.name) || '—') + '</td><td>' + esc(t.description) + (t.order_code ? ' <span class="item-code-tag">' + esc(t.order_code) + '</span>' : '') + '</td><td>' + esc((t.category && t.category.name) || t.kind) + '</td><td>' + esc(t.payment_method || '—') + '</td><td>' + esc(t.account.name) + '</td><td class="r">' + (t.direction === 'out' ? '−' : '+') + fmt(t.amount, t.currency) + '</td><td>' + (t.voided_by ? 'Annulée' : t.kind === 'reversal' ? 'Annulation' : 'Validée') + '</td><td class="fin-acts">' + actions(t) + '</td></tr>';
  }
  var TXHEAD = ['Réf.', 'Date', 'Tiers', 'Description', 'Catégorie', 'Mode', 'Compte', 'Montant', 'Statut', ''];

  /* =================== ÉCRANS =================== */
  var R = {};

  R['fin-dashboard'] = async function(el){
    el.innerHTML = '<div class="fin-head"><h3>Tableau de bord financier</h3></div>' + periodBar('finDashPeriod', 'month') + '<div id="finDashBody"><p class="card-sub">Chargement…</p></div>';
    async function draw(){
      var body = $('#finDashBody'), pr = readPeriod('finDashPeriod'), t = today(), mo = range('month');
      try{
        var res = await Promise.all([db.rpc('fin_report', { p_from: pr[0], p_to: pr[1] }), db.rpc('fin_report', { p_from: t, p_to: t }), db.rpc('fin_report', { p_from: mo[0], p_to: mo[1] }),
          db.from('fin_invoice_status').select('kind,currency,remaining,state,overdue').in('state', ['unpaid', 'partial']), db.from('fin_sync_log').select('id', { count: 'exact', head: true })]);
        res.forEach(function(x){ if(x.error) throw x.error; });
        var rep = res[0].data, day = res[1].data, month = res[2].data, inv = res[3].data || [], issues = res[4].count || 0;
        var cur = {}; S.accounts.forEach(function(a){ cur[a.currency] = 1; }); (rep.by_currency || []).forEach(function(c){ cur[c.currency] = 1; });
        var get = function(r, c, k){ var x = (r.by_currency || []).find(function(y){ return y.currency === c; }); return x ? x[k] : 0; };
        var html = '';
        var neg = S.accounts.filter(function(a){ return a.is_active && Number(a.balance) < 0; });
        if(neg.length) html += '<div class="fin-alert">⚠ Solde négatif : ' + neg.map(function(a){ return esc(a.name) + ' (' + fmt(a.balance, a.currency) + ')'; }).join(', ') + '. Vérifiez les saisies ou enregistrez le solde de départ du compte.</div>';
        if(issues) html += '<div class="fin-alert">⚠ ' + issues + ' paiement(s) de la boutique n\'ont pas pu être intégrés automatiquement (voir « Journal des opérations »).</div>';
        Object.keys(cur).sort().forEach(function(c){
          var treso = S.accounts.filter(function(a){ return a.currency === c && a.is_active; }).reduce(function(s, a){ return s + Math.round(Number(a.balance) * 100); }, 0) / 100;
          var cr = inv.filter(function(i){ return i.kind === 'customer' && i.currency === c; }).reduce(function(s, i){ return s + Math.round(Number(i.remaining) * 100); }, 0) / 100;
          var de = inv.filter(function(i){ return i.kind === 'supplier' && i.currency === c; }).reduce(function(s, i){ return s + Math.round(Number(i.remaining) * 100); }, 0) / 100;
          var K = function(label, val, cls){ return '<div class="fin-kpi ' + (cls || '') + '"><span>' + esc(label) + '</span><strong>' + fmt(val, c) + '</strong></div>'; };
          html += '<h4 class="fin-cur">Devise : ' + c + '</h4><div class="fin-kpis">' + K('Total des recettes', get(rep, c, 'income'), 'in') + K('Total des dépenses', get(rep, c, 'expense'), 'out') + K('Remboursements', get(rep, c, 'refunds')) + K('Solde net (période)', get(rep, c, 'net'))
            + K('Trésorerie disponible', treso) + K('Créances clients', cr) + K('Dettes fournisseurs', de) + K('Recettes du jour', get(day, c, 'income'), 'in') + K('Dépenses du jour', get(day, c, 'expense'), 'out') + K('Résultat du mois', get(month, c, 'net')) + '</div>';
          var ser = (rep.series || []).filter(function(s){ return s.currency === c; });
          html += '<div class="fin-grid2"><div class="card fin-card"><h5>Évolution des recettes et des dépenses</h5>' + series(ser) + '</div>'
            + '<div class="card fin-card"><h5>Recettes / dépenses (période)</h5>' + bars([{ l: 'Recettes', v: get(rep, c, 'income'), t: fmt(get(rep, c, 'income'), c) }, { l: 'Remboursements', v: get(rep, c, 'refunds'), t: fmt(get(rep, c, 'refunds'), c) }, { l: 'Dépenses', v: get(rep, c, 'expense'), t: fmt(get(rep, c, 'expense'), c) }]) + '</div>'
            + '<div class="card fin-card"><h5>Dépenses par catégorie</h5>' + (function(){ var l = (rep.by_category || []).filter(function(x){ return x.kind === 'expense' && x.currency === c; }); return l.length ? bars(l.map(function(x){ return { l: x.category, v: x.total, t: fmt(x.total, c) }; }), '#C9362C') : '<p class="card-sub">Aucune dépense.</p>'; })() + '</div>'
            + '<div class="card fin-card"><h5>Recettes par source</h5>' + (function(){ var l = (rep.by_category || []).filter(function(x){ return x.kind === 'income' && x.currency === c; }); return l.length ? bars(l.map(function(x){ return { l: x.category, v: x.total, t: fmt(x.total, c) }; }), '#1c7a45') : '<p class="card-sub">Aucune recette.</p>'; })() + '</div></div>';
        });
        html += note('Les montants en HTG et en USD ne sont <strong>jamais additionnés</strong>. Seuls les paiements de la boutique confirmés <strong>après la mise en service</strong> de la comptabilité sont intégrés automatiquement.');
        body.innerHTML = html;
      }catch(e){ console.error(e); body.innerHTML = '<div class="fin-alert">' + esc(errMsg(e)) + '</div>'; }
    }
    wirePeriod('finDashPeriod', draw); draw();
  };

  function entryScreen(kind){
    return async function(el){
      var isIn = kind === 'income';
      el.innerHTML = '<div class="fin-head"><h3>' + (isIn ? 'Recettes' : 'Dépenses') + '</h3><button class="btn btn-primary" id="finNew">+ ' + (isIn ? 'Nouvelle recette' : 'Nouvelle dépense') + '</button></div>'
        + note(isIn ? 'Enregistrez ici toutes les recettes encaissées : ventes physiques, prestations, acomptes… Les paiements <strong>confirmés</strong> de la boutique arrivent automatiquement.' : 'Enregistrez ici toutes les dépenses payées. Une facture fournisseur non payée se saisit dans « Dettes fournisseurs ».')
        + periodBar('finEntPeriod', 'month') + '<div class="form-field" style="max-width:320px;"><label>Compte</label><select id="finEntAcc">' + accOpts('', 'Tous les comptes') + '</select></div><div id="finEntList"></div>';
      async function draw(){
        var pr = readPeriod('finEntPeriod'), list = $('#finEntList');
        try{
          var rows = await loadTx(isIn ? ['income', 'refund'] : ['expense'], pr[0], pr[1], { account: $('#finEntAcc').value });
          var tot = sumByCur(rows.filter(function(t){ return !t.voided_by && t.kind !== 'reversal'; }).map(function(t){ return { currency: t.currency, a: t.kind === 'refund' ? -Number(t.amount) : Number(t.amount) }; }), 'a');
          list.innerHTML = '<p class="card-sub"><strong>Total ' + (isIn ? 'net des recettes' : 'des dépenses') + ' (hors annulées) :</strong> ' + esc(curLine(tot)) + '</p>' + table(TXHEAD, rows.map(function(t){
            return txRow(t, function(x){ if(x.voided_by || x.kind === 'reversal') return ''; var a = '<button class="btn btn-ghost" data-act="doc">Reçu</button>';
              if(x.attachment_url) a += '<button class="btn btn-ghost" data-act="att" data-path="' + esc(x.attachment_url) + '">Justificatif</button>';
              if(x.kind === 'income') a += '<button class="btn btn-ghost" data-act="refund">Rembourser</button>';
              return a + '<button class="btn btn-ghost" data-act="void">Annuler</button>'; });
          }), 'Aucune opération sur la période.');
        }catch(e){ list.innerHTML = '<div class="fin-alert">' + esc(errMsg(e)) + '</div>'; }
      }
      wirePeriod('finEntPeriod', draw); $('#finEntAcc').onchange = draw;
      $('#finNew').onclick = function(){
        var key = uuid();
        modal(isIn ? 'Nouvelle recette' : 'Nouvelle dépense',
          field('Date', '<input type="date" name="date" value="' + today() + '" required>') + field('Compte' + (isIn ? ' destinataire' : ' utilisé'), '<select name="account" required>' + accOpts('', '— Choisir —', true) + '</select>')
          + field('Montant (la devise est celle du compte)', '<input type="text" name="amount" inputmode="decimal" placeholder="0.00" required>') + field('Catégorie', '<select name="category">' + catOpts(kind) + '</select>')
          + field(isIn ? 'Client' : 'Fournisseur', '<select name="party">' + partyOpts(isIn ? 'customer' : 'supplier') + '</select><input type="text" name="newparty" placeholder="…ou nouveau nom" style="margin-top:6px;">')
          + field('Mode de paiement', '<select name="method">' + opts(METHODS.map(function(m){ return [m, m]; }), '', '— Choisir —') + '</select>') + field('Description', '<input type="text" name="desc" maxlength="500" required>')
          + (isIn ? field('Code de commande liée (facultatif)', '<input type="text" name="order" placeholder="ex. JC-SRC1234">') : '') + field('Justificatif (facultatif — image ou PDF, 5 Mo)', '<input type="file" name="file" accept="image/*,application/pdf">') + field('Notes', '<textarea name="notes" rows="2" maxlength="1000"></textarea>'),
          async function(f){
            var a = amount(f.amount.value); if(!a) throw new Error('invalid_amount');
            var party = f.party.value || null;
            if(!party && f.newparty.value.trim()){ var np = await db.from('fin_parties').insert({ kind: isIn ? 'customer' : 'supplier', name: f.newparty.value.trim() }).select().single(); if(np.error) throw np.error; party = np.data.id; }
            var orderId = null; if(isIn && f.order.value.trim()){ var o = await db.from('orders').select('id').eq('code', f.order.value.trim()).maybeSingle(); if(!o.data) throw new Error('order_not_found'); orderId = o.data.id; }
            var path = await upload(f.file.files[0]);
            var args = isIn ? { p_account: Number(f.account.value), p_amount: a, p_date: f.date.value, p_description: f.desc.value.trim(), p_category: f.category.value ? Number(f.category.value) : null, p_party: party ? Number(party) : null, p_method: f.method.value || null, p_order_id: orderId, p_notes: f.notes.value.trim() || null, p_attachment: path, p_key: key }
              : { p_account: Number(f.account.value), p_amount: a, p_date: f.date.value, p_description: f.desc.value.trim(), p_category: f.category.value ? Number(f.category.value) : null, p_party: party ? Number(party) : null, p_method: f.method.value || null, p_notes: f.notes.value.trim() || null, p_attachment: path, p_key: key };
            var r = await db.rpc(isIn ? 'fin_add_income' : 'fin_add_expense', args); if(r.error) throw r.error;
            toast('Opération enregistrée'); await loadBase(); draw();
          });
      };
      el.onclick = async function(ev){
        var b = ev.target.closest('[data-act]'); if(!b || !el.contains(b)) return; var id = Number(b.closest('[data-tx]').getAttribute('data-tx')), act = b.getAttribute('data-act');
        if(act === 'doc') return docTx(id);
        if(act === 'att') return openAttachment(b.getAttribute('data-path'));
        if(act === 'void') modal('Annuler cette opération', field('Motif (obligatoire)', '<input type="text" name="reason" minlength="3" required>') + '<p class="card-sub">L\'opération est conservée ; une écriture inverse est ajoutée au journal.</p>', async function(f){ var r = await db.rpc('fin_void', { p_tx: id, p_reason: f.reason.value }); if(r.error) throw r.error; toast('Opération annulée'); await loadBase(); draw(); });
        if(act === 'refund') modal('Rembourser', field('Montant à rembourser', '<input type="text" name="amount" inputmode="decimal" required>') + field('Date', '<input type="date" name="date" value="' + today() + '" required>') + field('Motif (obligatoire)', '<input type="text" name="reason" minlength="3" required>'), async function(f){ var a = amount(f.amount.value); if(!a) throw new Error('invalid_amount'); var r = await db.rpc('fin_refund', { p_tx: id, p_amount: a, p_date: f.date.value, p_reason: f.reason.value }); if(r.error) throw r.error; toast('Remboursement enregistré'); await loadBase(); draw(); });
      };
      draw();
    };
  }
  R['fin-income'] = entryScreen('income');
  R['fin-expense'] = entryScreen('expense');

  R['fin-accounts'] = async function(el){
    function draw(){
      var tot = {}; S.accounts.filter(function(a){ return a.is_active; }).forEach(function(a){ tot[a.currency] = (tot[a.currency] || 0) + Math.round(Number(a.balance) * 100); }); Object.keys(tot).forEach(function(c){ tot[c] /= 100; });
      el.innerHTML = '<div class="fin-head"><h3>Comptes et trésorerie</h3><button class="btn btn-primary" id="finNewAcc">+ Nouveau compte</button></div>'
        + note('Un solde n\'est <strong>jamais saisi à la main</strong> : il est calculé (solde initial + entrées − sorties). Le solde initial se règle tant que le compte n\'a aucune opération ; ensuite, utilisez une régularisation motivée.')
        + '<div class="card fin-card"><strong>Trésorerie disponible :</strong> ' + esc(curLine(tot)) + '</div>'
        + table(['Compte', 'Type', 'Solde initial', 'Entrées', 'Sorties', 'Solde actuel', ''], S.accounts.map(function(a){
          return '<tr data-acc="' + a.id + '"' + (a.is_active ? '' : ' class="fin-void"') + '><td>' + esc(a.name) + (a.is_active ? '' : ' (désactivé)') + '</td><td>' + esc(a.type) + '</td><td class="r">' + fmt(a.opening_balance, a.currency) + '</td><td class="r">' + fmt(a.inflow, a.currency) + '</td><td class="r">' + fmt(a.outflow, a.currency) + '</td><td class="r"><strong class="' + (Number(a.balance) < 0 ? 'fin-neg' : '') + '">' + fmt(a.balance, a.currency) + '</strong></td><td class="fin-acts"><button class="btn btn-ghost" data-act="hist">Historique</button><button class="btn btn-ghost" data-act="adj">Régulariser</button><button class="btn btn-ghost" data-act="open">Solde initial</button><button class="btn btn-ghost" data-act="toggle">' + (a.is_active ? 'Désactiver' : 'Activer') + '</button></td></tr>'; }))
        + '<div id="finHist"></div>';
      $('#finNewAcc').onclick = function(){ modal('Nouveau compte', field('Nom', '<input type="text" name="name" maxlength="80" required>') + field('Type', '<select name="type">' + opts([['caisse', 'Caisse'], ['mobile', 'Mobile money'], ['banque', 'Banque'], ['autre', 'Autre']], 'autre') + '</select>') + field('Devise', '<select name="cur"><option>HTG</option><option>USD</option></select>') + field('Solde initial (facultatif)', '<input type="text" name="open" inputmode="decimal" placeholder="0.00">'),
        async function(f){ var o = f.open.value.trim() ? amount(f.open.value) : '0'; if(!o) throw new Error('invalid_amount'); var r = await db.from('fin_accounts').insert({ name: f.name.value.trim(), type: f.type.value, currency: f.cur.value, opening_balance: o }); if(r.error) throw r.error; toast('Compte créé'); await loadBase(); draw(); }); };
    }
    draw();
    el.onclick = async function(ev){
      var b = ev.target.closest('[data-act]'); if(!b) return; var id = Number(b.closest('[data-acc]').getAttribute('data-acc')), a = S.accounts.find(function(x){ return x.id === id; }), act = b.getAttribute('data-act');
      if(act === 'hist'){ var rows = await loadTx(['income', 'expense', 'transfer', 'refund', 'adjustment', 'reversal'], '2000-01-01', addDays(today(), 1), { account: id }); $('#finHist').innerHTML = '<h4>Historique — ' + esc(a.name) + '</h4>' + table(TXHEAD, rows.map(function(t){ return txRow(t, function(){ return ''; }); }), 'Aucun mouvement.'); }
      if(act === 'toggle'){ var r = await db.from('fin_accounts').update({ is_active: !a.is_active }).eq('id', id); if(r.error) return toast(errMsg(r.error)); await loadBase(); draw(); }
      if(act === 'open') modal('Solde initial — ' + a.name, field('Solde initial', '<input type="text" name="open" inputmode="decimal" value="' + esc(a.opening_balance) + '" required>') + '<p class="card-sub">Possible uniquement tant que le compte n\'a aucune opération.</p>', async function(f){ var o = f.open.value.trim().replace(',', '.'); if(!/^\d+(\.\d{1,2})?$/.test(o)) throw new Error('invalid_amount'); var r = await db.from('fin_accounts').update({ opening_balance: o }).eq('id', id); if(r.error) throw r.error; toast('Solde initial enregistré'); await loadBase(); draw(); });
      if(act === 'adj') modal('Régularisation — ' + a.name, field('Sens', '<select name="dir"><option value="in">Entrée (le solde augmente)</option><option value="out">Sortie (le solde diminue)</option></select>') + field('Montant', '<input type="text" name="amount" inputmode="decimal" required>') + field('Date', '<input type="date" name="date" value="' + today() + '" required>') + field('Motif (obligatoire)', '<input type="text" name="reason" minlength="3" required>'), async function(f){ var m = amount(f.amount.value); if(!m) throw new Error('invalid_amount'); var r = await db.rpc('fin_adjust', { p_account: id, p_direction: f.dir.value, p_amount: m, p_date: f.date.value, p_reason: f.reason.value }); if(r.error) throw r.error; toast('Régularisation enregistrée'); await loadBase(); draw(); });
    };
  };

  R['fin-transfers'] = async function(el){
    el.innerHTML = '<div class="fin-head"><h3>Transferts entre comptes</h3><button class="btn btn-primary" id="finNewTrf">+ Nouveau transfert</button></div>' + note('Un transfert entre deux comptes de l\'entreprise n\'est <strong>ni une recette ni une dépense</strong>. Entre HTG et USD, indiquez le taux (gourdes pour 1 dollar).') + '<div id="finTrfList"></div>';
    async function draw(){
      var rows = await loadTx(['transfer'], '2000-01-01', addDays(today(), 1)), by = {};
      rows.forEach(function(t){ var g = by[t.transfer_id] = by[t.transfer_id] || {}; g[t.direction] = t; });
      var list = Object.keys(by).map(function(k){ return by[k]; }).filter(function(g){ return g.out && g['in']; });
      $('#finTrfList').innerHTML = table(['Réf.', 'Date', 'De', 'Vers', 'Sorti', 'Reçu', 'Taux', 'Statut', ''], list.map(function(g){ var o = g.out, i = g['in'];
        return '<tr' + (o.voided_by ? ' class="fin-void"' : '') + ' data-tx="' + o.id + '"><td>' + esc(o.reference) + '</td><td>' + dfr(o.occurred_on) + '</td><td>' + esc(o.account.name) + '</td><td>' + esc(i.account.name) + '</td><td class="r">' + fmt(o.amount, o.currency) + '</td><td class="r">' + fmt(i.amount, i.currency) + '</td><td>' + (o.rate ? esc(o.rate) : '—') + '</td><td>' + (o.voided_by ? 'Annulé' : 'Validé') + '</td><td class="fin-acts">' + (o.voided_by ? '' : '<button class="btn btn-ghost" data-act="void">Annuler</button>') + '</td></tr>'; }), 'Aucun transfert.');
    }
    $('#finNewTrf').onclick = function(){
      var key = uuid(), f = modal('Nouveau transfert', field('Date', '<input type="date" name="date" value="' + today() + '" required>') + field('Compte source', '<select name="from" required>' + accOpts('', '— Choisir —', true) + '</select>') + field('Compte destination', '<select name="to" required>' + accOpts('', '— Choisir —', true) + '</select>')
        + field('Montant (dans la devise du compte source)', '<input type="text" name="amount" inputmode="decimal" required>') + '<div class="form-field fin-rate" style="display:none;"><label>Taux (gourdes pour 1 dollar)</label><input type="text" name="rate" inputmode="decimal" value="' + esc(S.rate) + '"></div>' + field('Notes', '<input type="text" name="notes" maxlength="1000">'),
        async function(f){ var a = amount(f.amount.value); if(!a) throw new Error('invalid_amount'); var cross = $('.fin-rate', f).style.display !== 'none', rate = cross ? amount(f.rate.value) : null; if(cross && !rate) throw new Error('rate_required');
          var r = await db.rpc('fin_transfer', { p_from: Number(f.from.value), p_to: Number(f.to.value), p_amount: a, p_date: f.date.value, p_rate: rate, p_notes: f.notes.value.trim() || null, p_key: key }); if(r.error) throw r.error; toast('Transfert enregistré'); await loadBase(); draw(); });
      function sync(){ var a = S.accounts.find(function(x){ return String(x.id) === f.from.value; }), b = S.accounts.find(function(x){ return String(x.id) === f.to.value; }); $('.fin-rate', f).style.display = a && b && a.currency !== b.currency ? '' : 'none'; }
      f.from.onchange = sync; f.to.onchange = sync;
    };
    el.onclick = function(ev){ var b = ev.target.closest('[data-act="void"]'); if(!b) return; var id = Number(b.closest('[data-tx]').getAttribute('data-tx'));
      modal('Annuler ce transfert', field('Motif (obligatoire)', '<input type="text" name="reason" minlength="3" required>') + '<p class="card-sub">Les deux mouvements sont annulés ensemble.</p>', async function(f){ var r = await db.rpc('fin_void', { p_tx: id, p_reason: f.reason.value }); if(r.error) throw r.error; toast('Transfert annulé'); await loadBase(); draw(); }); };
    draw();
  };

  function invoiceScreen(kind){
    return async function(el){
      var cust = kind === 'customer', title = cust ? 'Créances clients' : 'Dettes fournisseurs';
      el.innerHTML = '<div class="fin-head"><h3>' + title + '</h3><button class="btn btn-primary" id="finNewInv">+ ' + (cust ? 'Nouvelle facture client' : 'Nouvelle facture fournisseur') + '</button></div>' + note(cust ? 'Une facture <strong>non payée n\'est pas une recette</strong> : l\'argent n\'entre en trésorerie qu\'au moment où vous enregistrez un paiement (total, partiel ou acompte).' : 'Une facture fournisseur non réglée est une <strong>dette</strong>, pas une dépense payée : la dépense n\'est comptée qu\'au règlement.') + '<div id="finInvList"></div>';
      async function draw(){
        var r = await db.from('fin_invoice_status').select('*').eq('kind', kind).order('issued_on', { ascending: false }); if(r.error){ $('#finInvList').innerHTML = '<div class="fin-alert">' + esc(errMsg(r.error)) + '</div>'; return; }
        var rows = r.data || [], open = rows.filter(function(i){ return i.state === 'unpaid' || i.state === 'partial'; }), perParty = {};
        open.forEach(function(i){ var k = i.party_name + '|' + i.currency; perParty[k] = (perParty[k] || 0) + Math.round(Number(i.remaining) * 100); });
        var sum = sumByCur(open, 'remaining');
        $('#finInvList').innerHTML = '<div class="card fin-card"><strong>' + (cust ? 'Total à encaisser' : 'Total à payer') + ' :</strong> ' + esc(curLine(sum)) + '</div>'
          + (Object.keys(perParty).length ? '<h4>Par ' + (cust ? 'client' : 'fournisseur') + '</h4>' + table([cust ? 'Client' : 'Fournisseur', 'Devise', 'Reste dû'], Object.keys(perParty).map(function(k){ var p = k.split('|'); return '<tr><td>' + esc(p[0]) + '</td><td>' + esc(p[1]) + '</td><td class="r">' + fmt(perParty[k] / 100, p[1]) + '</td></tr>'; })) : '')
          + '<h4>Factures</h4>' + table(['N°', cust ? 'Client' : 'Fournisseur', 'Date', 'Échéance', 'Total', 'Payé', 'Reste', 'Statut', ''], rows.map(function(i){
            return '<tr data-inv="' + i.id + '"' + (i.state === 'cancelled' ? ' class="fin-void"' : '') + '><td>' + esc(i.number) + '</td><td>' + esc(i.party_name) + '</td><td>' + dfr(i.issued_on) + '</td><td>' + dfr(i.due_on) + '</td><td class="r">' + fmt(i.total, i.currency) + '</td><td class="r">' + fmt(i.paid, i.currency) + '</td><td class="r">' + fmt(i.remaining, i.currency) + '</td><td>' + esc(STATE_FR[i.state]) + (i.overdue ? ' <span class="fin-late">en retard</span>' : '') + '</td><td class="fin-acts">'
              + (i.state === 'unpaid' || i.state === 'partial' ? '<button class="btn btn-ghost" data-act="pay">' + (cust ? 'Encaisser' : 'Régler') + '</button>' : '') + '<button class="btn btn-ghost" data-act="doc">Facture PDF</button>' + (i.state === 'unpaid' ? '<button class="btn btn-ghost" data-act="cancel">Annuler</button>' : '') + '</td></tr>'; }), 'Aucune facture.');
      }
      $('#finNewInv').onclick = function(){
        var f = modal(cust ? 'Nouvelle facture client' : 'Nouvelle facture fournisseur', field(cust ? 'Client' : 'Fournisseur', '<select name="party">' + partyOpts(kind) + '</select><input type="text" name="newparty" placeholder="…ou nouveau nom" style="margin-top:6px;"><input type="text" name="newphone" placeholder="Téléphone (facultatif)" style="margin-top:6px;">')
          + '<div class="fin-two">' + field('Date', '<input type="date" name="issued" value="' + today() + '" required>') + field('Échéance (facultatif)', '<input type="date" name="due">') + field('Devise', '<select name="cur"><option>HTG</option><option>USD</option></select>') + '</div><div class="form-field"><label>Lignes de la facture</label><div class="fin-lines"></div><button type="button" class="btn btn-ghost" data-addline>+ Ajouter une ligne</button></div>' + field('Notes', '<input type="text" name="notes" maxlength="1000">') + '<p class="fin-total card-sub"></p>',
          async function(fm){
            var party = fm.party.value || null; if(!party){ if(!fm.newparty.value.trim()) throw new Error('invalid_party'); var np = await db.from('fin_parties').insert({ kind: kind, name: fm.newparty.value.trim(), phone: fm.newphone.value.trim() || null }).select().single(); if(np.error) throw np.error; party = np.data.id; }
            var items = $$('.fin-line', fm).map(function(l){ var q = amount($('[name=q]', l).value), p = $('[name=p]', l).value.trim().replace(',', '.'); if(!q || !/^\d+(\.\d{1,2})?$/.test(p)) throw new Error('invalid_items'); return { description: $('[name=d]', l).value.trim(), quantity: q, unit_price: p }; });
            if(!items.length) throw new Error('invalid_items');
            var r = await db.rpc('fin_create_invoice', { p_kind: kind, p_party: Number(party), p_issued: fm.issued.value, p_due: fm.due.value || null, p_currency: fm.cur.value, p_items: items, p_notes: fm.notes.value.trim() || null }); if(r.error) throw r.error;
            toast('Facture créée'); await loadBase(); draw(); });
        var lines = $('.fin-lines', f);
        function addLine(){ var d = document.createElement('div'); d.className = 'fin-line'; d.innerHTML = '<input name="d" placeholder="Description" maxlength="200" required><input name="q" placeholder="Qté" inputmode="decimal" value="1" style="max-width:70px;"><input name="p" placeholder="Prix unitaire" inputmode="decimal" style="max-width:110px;" required><button type="button" class="btn btn-ghost" data-rm aria-label="Retirer">✕</button>'; lines.appendChild(d); }
        addLine(); $('[data-addline]', f).onclick = addLine; lines.onclick = function(ev){ if(ev.target.closest('[data-rm]') && $$('.fin-line', f).length > 1) ev.target.closest('.fin-line').remove(); };
      };
      el.onclick = async function(ev){
        var b = ev.target.closest('[data-act]'); if(!b) return; var id = Number(b.closest('[data-inv]').getAttribute('data-inv')), act = b.getAttribute('data-act');
        if(act === 'doc') return docInvoice(id);
        var inv = (await db.from('fin_invoice_status').select('*').eq('id', id).single()).data;
        if(act === 'cancel') modal('Annuler la facture ' + inv.number, field('Motif (obligatoire)', '<input type="text" name="reason" minlength="3" required>'), async function(f){ var r = await db.rpc('fin_cancel_invoice', { p_invoice: id, p_reason: f.reason.value }); if(r.error) throw r.error; toast('Facture annulée'); draw(); });
        if(act === 'pay'){ var key = uuid();
          modal((cust ? 'Encaisser' : 'Régler') + ' — ' + inv.number + ' (reste ' + fmt(inv.remaining, inv.currency) + ')', field('Montant', '<input type="text" name="amount" inputmode="decimal" required>') + field('Compte', '<select name="account" required>' + opts(S.accounts.filter(function(a){ return a.is_active && a.currency === inv.currency; }).map(function(a){ return [a.id, a.name]; }), '', '— Choisir —') + '</select>') + field('Date', '<input type="date" name="date" value="' + today() + '" required>') + field('Mode de paiement', '<select name="method">' + opts(METHODS.map(function(m){ return [m, m]; }), '', '— Choisir —') + '</select>')
            + (cust ? '<label class="fin-check"><input type="checkbox" name="dep"> C\'est un acompte</label>' : ''), async function(f){ var a = amount(f.amount.value); if(!a) throw new Error('invalid_amount');
              var r = await db.rpc('fin_pay_invoice', { p_invoice: id, p_account: Number(f.account.value), p_amount: a, p_date: f.date.value, p_method: f.method.value || null, p_is_deposit: !!(f.dep && f.dep.checked), p_key: key }); if(r.error) throw r.error; toast('Paiement enregistré'); await loadBase(); draw(); }); }
      };
      draw();
    };
  }
  R['fin-receivables'] = invoiceScreen('customer');
  R['fin-payables'] = invoiceScreen('supplier');

  R['fin-invoices'] = async function(el){
    el.innerHTML = '<div class="fin-head"><h3>Factures et reçus</h3></div>' + note('Les documents sont générés à la demande avec une <strong>référence unique</strong> (facture, reçu de paiement, reçu d\'acompte, justificatif de dépense). Dans la fenêtre qui s\'ouvre, choisissez « Imprimer » puis « Enregistrer au format PDF ».') + '<div id="finDocs"><p class="card-sub">Chargement…</p></div>';
    try{
      var inv = await db.from('fin_invoice_status').select('*').order('issued_on', { ascending: false }).limit(100);
      var tx = await loadTx(['income', 'expense', 'refund'], addDays(today(), -120), addDays(today(), 1));
      $('#finDocs').innerHTML = '<h4>Factures</h4>' + table(['N°', 'Type', 'Tiers', 'Date', 'Total', 'Reste', 'Statut', ''], (inv.data || []).map(function(i){ return '<tr data-inv="' + i.id + '"><td>' + esc(i.number) + '</td><td>' + (i.kind === 'customer' ? 'Client' : 'Fournisseur') + '</td><td>' + esc(i.party_name) + '</td><td>' + dfr(i.issued_on) + '</td><td class="r">' + fmt(i.total, i.currency) + '</td><td class="r">' + fmt(i.remaining, i.currency) + '</td><td>' + esc(STATE_FR[i.state]) + '</td><td class="fin-acts"><button class="btn btn-ghost" data-act="inv">Facture PDF</button></td></tr>'; }), 'Aucune facture.')
        + '<h4>Reçus et justificatifs (120 derniers jours)</h4>' + table(TXHEAD, tx.filter(function(t){ return !t.voided_by; }).map(function(t){ return txRow(t, function(x){ return '<button class="btn btn-ghost" data-act="tx">' + (x.kind === 'expense' ? 'Justificatif' : 'Reçu') + '</button>'; }); }), 'Aucun document.');
    }catch(e){ $('#finDocs').innerHTML = '<div class="fin-alert">' + esc(errMsg(e)) + '</div>'; }
    el.onclick = function(ev){ var b = ev.target.closest('[data-act]'); if(!b) return; if(b.getAttribute('data-act') === 'inv') docInvoice(Number(b.closest('[data-inv]').getAttribute('data-inv'))); else docTx(Number(b.closest('[data-tx]').getAttribute('data-tx'))); };
  };

  var REPORTS = [['synthese', 'Synthèse (recettes, dépenses, résultat)'], ['recettes', 'Rapport des recettes'], ['depenses', 'Rapport des dépenses'], ['tresorerie', 'Rapport de trésorerie'], ['creances', 'Rapport des créances clients'], ['dettes', 'Rapport des dettes fournisseurs'], ['categorie', 'Par catégorie'], ['mode', 'Par mode de paiement'], ['compte', 'Par compte']];
  var LAST = null;
  R['fin-reports'] = async function(el){
    el.innerHTML = '<div class="fin-head"><h3>Rapports financiers</h3></div><div class="form-field" style="max-width:360px;"><label>Rapport</label><select id="finRepType">' + opts(REPORTS, 'synthese') + '</select></div>' + periodBar('finRepPeriod', 'month')
      + '<div class="fin-actions"><button class="btn btn-ghost" id="finCsv">Exporter en CSV</button><button class="btn btn-ghost" id="finPrint">Imprimer / PDF</button></div><div id="finRepOut"></div>';
    async function draw(){
      var type = $('#finRepType').value, pr = readPeriod('finRepPeriod'), out = $('#finRepOut'), title = (REPORTS.find(function(r){ return r[0] === type; }) || [])[1] + ' — du ' + dfr(pr[0]) + ' au ' + dfr(pr[1]), head, rows;
      try{
        if(type === 'creances' || type === 'dettes'){ var r = await db.from('fin_invoice_status').select('*').eq('kind', type === 'creances' ? 'customer' : 'supplier').in('state', ['unpaid', 'partial']).order('due_on'); if(r.error) throw r.error;
          head = ['N°', 'Tiers', 'Date', 'Échéance', 'Devise', 'Total', 'Payé', 'Reste', 'Retard']; rows = (r.data || []).map(function(i){ return [i.number, i.party_name, dfr(i.issued_on), dfr(i.due_on), i.currency, i.total, i.paid, i.remaining, i.overdue ? 'oui' : '']; });
        } else if(type === 'tresorerie'){ var rep = await db.rpc('fin_report', { p_from: pr[0], p_to: pr[1] }); if(rep.error) throw rep.error; var mv = {}; (rep.data.by_account || []).forEach(function(a){ mv[a.account] = a; });
          head = ['Compte', 'Devise', 'Solde initial', 'Entrées (période)', 'Sorties (période)', 'Solde actuel']; rows = S.accounts.map(function(a){ var m = mv[a.name] || {}; return [a.name, a.currency, a.opening_balance, m.inflow || 0, m.outflow || 0, a.balance]; });
        } else if(type === 'recettes' || type === 'depenses'){ var t = await loadTx(type === 'recettes' ? ['income', 'refund'] : ['expense'], pr[0], pr[1]); head = ['Réf.', 'Date', 'Tiers', 'Description', 'Catégorie', 'Mode', 'Compte', 'Devise', 'Montant', 'Statut'];
          rows = t.filter(function(x){ return !x.voided_by; }).map(function(x){ return [x.reference, dfr(x.occurred_on), (x.party && x.party.name) || '', x.description, (x.category && x.category.name) || x.kind, x.payment_method || '', x.account.name, x.currency, (x.kind === 'refund' ? '-' : '') + x.amount, 'Validée']; });
        } else { var rp = await db.rpc('fin_report', { p_from: pr[0], p_to: pr[1] }); if(rp.error) throw rp.error; var d = rp.data;
          if(type === 'synthese'){ head = ['Devise', 'Recettes', 'Remboursements', 'Dépenses', 'Résultat net']; rows = (d.by_currency || []).map(function(c){ return [c.currency, c.income, c.refunds, c.expense, c.net]; }); }
          if(type === 'categorie'){ head = ['Type', 'Catégorie', 'Devise', 'Total']; rows = (d.by_category || []).map(function(c){ return [c.kind === 'income' ? 'Recette' : 'Dépense', c.category, c.currency, c.total]; }); }
          if(type === 'mode'){ head = ['Type', 'Mode de paiement', 'Devise', 'Total']; rows = (d.by_method || []).map(function(c){ return [c.kind === 'income' ? 'Recette' : 'Dépense', c.method, c.currency, c.total]; }); }
          if(type === 'compte'){ head = ['Compte', 'Devise', 'Entrées', 'Sorties']; rows = (d.by_account || []).map(function(c){ return [c.account, c.currency, c.inflow, c.outflow]; }); } }
        LAST = { title: title, head: head, rows: rows, name: 'rapport-' + type + '-' + pr[0] + '_' + pr[1] };
        out.innerHTML = '<h4>' + esc(title) + '</h4>' + table(head, rows.map(function(r){ return '<tr>' + r.map(function(c, i){ return '<td' + (/^-?\d+(\.\d+)?$/.test(String(c)) && i > 0 ? ' class="r"' : '') + '>' + esc(/^-?\d+(\.\d+)?$/.test(String(c)) ? fmt(c, '').trim() : c) + '</td>'; }).join('') + '</tr>'; }), 'Aucune donnée sur la période.');
      }catch(e){ console.error(e); LAST = null; out.innerHTML = '<div class="fin-alert">' + esc(errMsg(e)) + '</div>'; }
    }
    wirePeriod('finRepPeriod', draw); $('#finRepType').onchange = draw;
    $('#finCsv').onclick = function(){ if(LAST) csv(LAST.name, LAST.head, LAST.rows); else toast('Aucun rapport à exporter'); };
    $('#finPrint').onclick = function(){ if(!LAST) return toast('Aucun rapport à imprimer'); doc('RAPPORT', LAST.title, '<table><thead><tr>' + LAST.head.map(function(h){ return '<th>' + esc(h) + '</th>'; }).join('') + '</tr></thead><tbody>' + LAST.rows.map(function(r){ return '<tr>' + r.map(function(c){ return '<td>' + esc(c) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table>'); };
    draw();
  };

  R['fin-journal'] = async function(el){
    el.innerHTML = '<div class="fin-head"><h3>Journal des opérations</h3></div>' + note('Toutes les opérations, y compris annulées : <strong>rien n\'est jamais supprimé</strong>. Une annulation est une écriture inverse avec son motif.') + periodBar('finJrPeriod', 'month')
      + '<div class="fin-two"><div class="form-field"><label>Compte</label><select id="finJrAcc">' + accOpts('', 'Tous') + '</select></div><div class="form-field"><label>Recherche</label><input type="text" id="finJrQ" placeholder="référence, description, tiers…"></div></div><div id="finJrList"></div><h4>Historique des modifications (administrateur)</h4><div id="finAudit"></div>';
    async function draw(){
      var pr = readPeriod('finJrPeriod'), q = $('#finJrQ').value.trim().toLowerCase();
      try{
        var rows = await loadTx(['income', 'expense', 'transfer', 'refund', 'adjustment', 'reversal'], pr[0], pr[1], { account: $('#finJrAcc').value });
        if(q) rows = rows.filter(function(t){ return (t.reference + ' ' + t.description + ' ' + ((t.party && t.party.name) || '')).toLowerCase().indexOf(q) >= 0; });
        $('#finJrList').innerHTML = table(TXHEAD.slice(0, 9).concat(['Saisi par', 'Motif']), rows.map(function(t){ return txRow(t, function(x){ return esc(who(x)); }).replace(/<td class="fin-acts">([\s\S]*?)<\/td>/, '<td>$1</td><td>' + esc(t.reason || '') + '</td>'); }), 'Aucune opération.');
        var a = await db.from('fin_audit_log').select('*').order('id', { ascending: false }).limit(60);
        $('#finAudit').innerHTML = a.error ? '<p class="card-sub">Réservé à l\'administrateur.</p>' : table(['Date', 'Action', 'Table', 'N°', 'Détail'], (a.data || []).map(function(x){ return '<tr><td>' + esc(new Date(x.at).toLocaleString('fr-FR')) + '</td><td>' + esc(x.action) + '</td><td>' + esc(x.table_name) + '</td><td>' + esc(x.record_id) + '</td><td class="fin-detail">' + esc(JSON.stringify(x.detail || {}).slice(0, 160)) + '</td></tr>'; }), 'Aucun événement.');
        var sl = await db.from('fin_sync_log').select('*').order('id', { ascending: false }).limit(10);
        if(sl.data && sl.data.length) $('#finAudit').innerHTML += '<h4>Paiements de la boutique non intégrés</h4>' + table(['Date', 'Paiement', 'Erreur'], sl.data.map(function(x){ return '<tr><td>' + esc(new Date(x.at).toLocaleString('fr-FR')) + '</td><td>' + esc(x.payment_id) + '</td><td>' + esc(x.error) + '</td></tr>'; }));
      }catch(e){ $('#finJrList').innerHTML = '<div class="fin-alert">' + esc(errMsg(e)) + '</div>'; }
    }
    wirePeriod('finJrPeriod', draw); $('#finJrAcc').onchange = draw; $('#finJrQ').oninput = draw; draw();
  };

  /* ---------- devis → facture (appelé par admin-devis.js) ---------- */
  window.finPrintInvoice = async function(id){
    try{ await loadBase(); await docInvoice(id); }catch(e){ toast(errMsg(e)); }
  };
  window.finInvoiceFromQuote = async function(q, done){
    try{ await loadBase(); }catch(e){ toast(errMsg(e)); return; }
    var dg = function(s){ return String(s || '').replace(/[^0-9]/g, ''); }, tel = dg(q.phone), mail = String(q.email || '').toLowerCase();
    var custs = S.parties.filter(function(p){ return p.kind === 'customer'; });
    var match = (tel.length >= 8 && custs.find(function(p){ return dg(p.phone) === tel; })) || (mail && custs.find(function(p){ return String(p.email || '').toLowerCase() === mail; })) || null;
    // Une fiche au même téléphone ou e-mail est réutilisée ; « nouveau client » n'est proposé que s'il n'y en a pas.
    var partySel = '<select name="party">' + (match ? '' : '<option value="">Nouveau client : ' + esc(q.name) + '</option>') + opts(custs.map(function(p){ return [p.id, p.name + (p.phone ? ' · ' + p.phone : '')]; }), match ? match.id : null) + '</select>';
    var f = modal('Facture pour le devis ' + q.ref, field('Client', partySel)
      + '<div class="fin-two">' + field('Date', '<input type="date" name="issued" value="' + today() + '" required>') + field('Échéance (facultatif)', '<input type="date" name="due">') + field('Devise', '<select name="cur"><option>HTG</option><option>USD</option></select>') + '</div>'
      + '<div class="form-field"><label>Lignes : indiquez le prix unitaire</label><div class="fin-lines">' + (q.items || []).map(function(i){
          return line(i.title + (i.note ? ' — ' + i.note : ''), i.qty); }).join('') + '</div><button type="button" class="btn btn-ghost" data-addline>+ Ajouter une ligne</button></div>'
      + '<p class="fin-total" data-total></p>' + field('Notes', '<input type="text" name="notes" maxlength="1000" value="Devis ' + esc(q.ref) + '">'),
      async function(fm){
        var items = rows().map(function(l){
          if(!l.q || !l.p || !l.d) throw new Error('invalid_items'); return { description: l.d, quantity: l.q, unit_price: l.p }; });
        var r = await db.rpc('fin_invoice_from_quote', { p_quote: q.id, p_party: fm.party.value ? Number(fm.party.value) : null, p_issued: fm.issued.value, p_due: fm.due.value || null, p_currency: fm.cur.value, p_items: items, p_notes: fm.notes.value.trim() || null });
        if(r.error) throw r.error;
        toast('Facture ' + r.data.number + ' créée'); if(done) done(r.data);
      });
    function line(d, qty){ return '<div class="fin-line"><input name="d" placeholder="Description" aria-label="Description" maxlength="450" value="' + esc(d) + '" required><input name="q" placeholder="Qté" aria-label="Quantité" inputmode="decimal" value="' + esc(qty) + '" style="max-width:70px;" required><input name="p" placeholder="Prix unitaire" aria-label="Prix unitaire" inputmode="decimal" style="max-width:110px;" required><button type="button" class="btn btn-ghost" data-rm aria-label="Retirer">✕</button></div>'; }
    function rows(){ return $$('.fin-line', f).map(function(l){ var p = $('[name=p]', l).value.trim().replace(',', '.'); return { d: $('[name=d]', l).value.trim(), q: amount($('[name=q]', l).value), p: /^\d+(\.\d{1,2})?$/.test(p) ? p : null }; }); }
    // Total indicatif : le montant enregistré est recalculé par la base.
    function total(){ var c = rows().reduce(function(a, l){ return a + (l.q && l.p ? Math.round(Number(l.q) * Number(l.p) * 100) : 0); }, 0); $('[data-total]', f).textContent = 'Total : ' + fmt(c / 100, f.cur.value); }
    f.addEventListener('input', total); f.addEventListener('change', total);
    f.addEventListener('click', function(ev){
      if(ev.target.closest('[data-addline]')) $('.fin-lines', f).insertAdjacentHTML('beforeend', line('', 1));
      var rm = ev.target.closest('[data-rm]'); if(rm && $$('.fin-line', f).length > 1) rm.closest('.fin-line').remove();
      total();
    });
    total(); var fp = $('[name=p]', f); if(fp) fp.focus();
  };

  /* ---------- point d'entrée appelé par showAdminTab ---------- */
  window.FIN_TABS = TABS;
  window.renderAdminFin = async function(name){
    var el = panel(name); if(!el || !R[name]) return;
    // Un seul écran comptable est présent dans la page à la fois : les identifiants (finNew, finInvList…) restent uniques.
    TABS.forEach(function(t){ if(t !== name){ var o = panel(t); if(o){ o.innerHTML = ''; o.onclick = null; } } });
    el.innerHTML = '<p class="card-sub">Chargement…</p>';
    try{ await loadBase(); }catch(e){ el.innerHTML = '<div class="fin-alert">Impossible de charger la comptabilité : ' + esc(errMsg(e)) + '</div>'; return; }
    el.onclick = null; await R[name](el);
  };
})();

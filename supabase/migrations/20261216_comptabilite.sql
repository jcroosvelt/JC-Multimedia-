-- MODULE COMPTABLE — migration ADDITIVE (aucune table/donnée existante n'est modifiée).
-- Principe : journal de mouvements immuable ; soldes CALCULÉS ; écritures uniquement par fonctions atomiques.
-- Les paiements de la boutique déjà « Confirmé » à la date de mise en service ne sont PAS intégrés (décision du propriétaire).

-- ============ Permissions ============
create table if not exists public.fin_roles (role text primary key, label text not null, permissions text[] not null);
create table if not exists public.fin_user_roles (user_id uuid primary key references auth.users(id) on delete cascade, role text not null references public.fin_roles(role), created_at timestamptz not null default now());
insert into public.fin_roles(role,label,permissions) values
 ('comptable','Comptable', array['fin.read','fin.income','fin.expense','fin.transfer','fin.invoice','fin.report']),
 ('gestionnaire','Gestionnaire', array['fin.read','fin.income','fin.expense','fin.invoice']),
 ('consultation','Consultation seule', array['fin.read'])
on conflict (role) do nothing;

create or replace function public.fin_can(p text) returns boolean language sql stable security definer set search_path = public as $$
  select public.is_site_admin() or exists (
    select 1 from public.fin_user_roles ur join public.fin_roles r on r.role = ur.role
    where ur.user_id = (select auth.uid()) and p = any(r.permissions));
$$;
revoke all on function public.fin_can(text) from public, anon;
grant execute on function public.fin_can(text) to authenticated;

-- ============ Données de base ============
create table if not exists public.fin_settings (id int primary key default 1 check (id = 1), cutover_at timestamptz not null default now(), base_currency text not null default 'HTG');
insert into public.fin_settings default values on conflict do nothing;

create table if not exists public.fin_accounts (
  id bigint generated always as identity primary key,
  name text not null unique check (length(btrim(name)) between 1 and 80),
  type text not null check (type in ('caisse','mobile','banque','autre')),
  currency text not null check (currency in ('HTG','USD')),
  opening_balance numeric(14,2) not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.fin_categories (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('income','expense')),
  name text not null check (length(btrim(name)) between 1 and 80),
  is_active boolean not null default true,
  unique (kind, name)
);
create table if not exists public.fin_parties (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('customer','supplier')),
  name text not null check (length(btrim(name)) between 1 and 120),
  phone text check (phone is null or length(phone) <= 40),
  email text check (email is null or length(email) <= 200),
  address text check (address is null or length(address) <= 300),
  notes text check (notes is null or length(notes) <= 1000),
  created_at timestamptz not null default now()
);
create unique index if not exists fin_parties_kind_phone on public.fin_parties (kind, phone) where phone is not null;

insert into public.fin_accounts (name,type,currency) select v.n, v.t, 'HTG' from (values ('Caisse (espèces)','caisse'),('NatCash','mobile'),('MonCash','mobile'),('Merù','mobile'),('Compte bancaire','banque')) v(n,t) where not exists (select 1 from public.fin_accounts);
insert into public.fin_categories (kind,name) select 'income', n from unnest(array['Vente physique','Création graphique','Photographie','Impression publicitaire','Tableaux PVC','Mugs et tumblers','Paiement de commande','Acompte client','Autres prestations']) n on conflict do nothing;
insert into public.fin_categories (kind,name) select 'expense', n from unnest(array['Matières premières','Fournitures','Impression et production','Transport et livraison','Internet et communication','Électricité','Maintenance et réparation','Équipement','Loyer','Salaires et rémunérations','Marketing et publicité','Frais bancaires','Autres dépenses']) n on conflict do nothing;

-- ============ Journal des mouvements (immuable) ============
create table if not exists public.fin_counters (prefix text not null, year int not null, n int not null default 0, primary key (prefix, year));
create table if not exists public.fin_transactions (
  id bigint generated always as identity primary key,
  reference text not null unique,
  kind text not null check (kind in ('income','expense','transfer','refund','adjustment','reversal')),
  direction text not null check (direction in ('in','out')),
  account_id bigint not null references public.fin_accounts(id),
  party_id bigint references public.fin_parties(id),
  category_id bigint references public.fin_categories(id),
  occurred_on date not null,
  description text not null default '' check (length(description) <= 500),
  amount numeric(14,2) not null check (amount > 0),
  currency text not null check (currency in ('HTG','USD')),
  payment_method text check (payment_method is null or payment_method in ('Espèces','NatCash','MonCash','Merù','Virement bancaire','Carte bancaire','Autre')),
  rate numeric(14,6), rate_date date, converted_amount numeric(14,2),
  order_id bigint, order_code text, payment_id bigint, invoice_id bigint,
  transfer_id uuid, reverses_id bigint references public.fin_transactions(id), voided_by bigint references public.fin_transactions(id),
  refund_of_id bigint references public.fin_transactions(id),
  notes text check (notes is null or length(notes) <= 1000), attachment_url text check (attachment_url is null or length(attachment_url) <= 600),
  reason text check (reason is null or length(reason) <= 500),
  source text not null default 'manual' check (source in ('manual','shop','system')),
  idempotency_key uuid unique,
  created_by uuid, created_at timestamptz not null default now()
);
create unique index if not exists fin_tx_one_per_shop_payment on public.fin_transactions (payment_id) where payment_id is not null and kind = 'income';
create unique index if not exists fin_tx_one_shop_refund on public.fin_transactions (payment_id) where payment_id is not null and kind = 'refund';
create index if not exists fin_tx_account_date on public.fin_transactions (account_id, occurred_on);
create index if not exists fin_tx_order on public.fin_transactions (order_id) where order_id is not null;

create or replace function public.fin_tx_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'fin_immutable: une opération ne peut pas être supprimée'; end if;
  if coalesce(current_setting('fin.allow_void', true), '') = '1'
     and old.voided_by is null and new.voided_by is not null
     and to_jsonb(new) - 'voided_by' = to_jsonb(old) - 'voided_by' then
    return new;
  end if;
  raise exception 'fin_immutable: une opération validée ne peut pas être modifiée (utilisez annulation, remboursement ou régularisation)';
end $$;
drop trigger if exists trg_fin_tx_guard on public.fin_transactions;
create trigger trg_fin_tx_guard before update or delete on public.fin_transactions for each row execute function public.fin_tx_guard();

create or replace function public.fin_account_guard() returns trigger language plpgsql as $$
begin
  if (new.currency <> old.currency or new.type <> old.type)
     or (new.opening_balance <> old.opening_balance and exists (select 1 from public.fin_transactions where account_id = old.id)) then
    raise exception 'fin_immutable: devise et type ne se modifient pas ; le solde initial ne se modifie plus dès la première opération (utilisez une régularisation)';
  end if;
  return new;
end $$;
drop trigger if exists trg_fin_account_guard on public.fin_accounts;
create trigger trg_fin_account_guard before update on public.fin_accounts for each row execute function public.fin_account_guard();

-- ============ Factures (créances clients / dettes fournisseurs) ============
create table if not exists public.fin_invoices (
  id bigint generated always as identity primary key,
  number text not null unique,
  kind text not null check (kind in ('customer','supplier')),
  party_id bigint not null references public.fin_parties(id),
  issued_on date not null, due_on date,
  currency text not null check (currency in ('HTG','USD')),
  items jsonb not null default '[]'::jsonb,
  total numeric(14,2) not null check (total > 0),
  status text not null default 'open' check (status in ('open','cancelled')),
  order_id bigint, order_code text, notes text check (notes is null or length(notes) <= 1000),
  cancel_reason text, created_by uuid, created_at timestamptz not null default now()
);
create table if not exists public.fin_invoice_payments (
  id bigint generated always as identity primary key,
  invoice_id bigint not null references public.fin_invoices(id),
  transaction_id bigint not null unique references public.fin_transactions(id),
  is_deposit boolean not null default false,
  created_at timestamptz not null default now()
);

-- ============ Traçabilité ============
create table if not exists public.fin_audit_log (id bigint generated always as identity primary key, at timestamptz not null default now(), user_id uuid, action text not null, table_name text, record_id text, detail jsonb);
create table if not exists public.fin_sync_log (id bigint generated always as identity primary key, at timestamptz not null default now(), payment_id bigint, error text);
create table if not exists public.fin_excluded_payments (payment_id bigint primary key);
insert into public.fin_excluded_payments select id from public.payments where status = 'Confirmé' on conflict do nothing;

create or replace function public.fin_audit(p_action text, p_table text, p_id text, p_detail jsonb) returns void language sql security definer set search_path = public as $$
  insert into public.fin_audit_log (user_id, action, table_name, record_id, detail) values ((select auth.uid()), p_action, p_table, p_id, p_detail);
$$;
revoke all on function public.fin_audit(text,text,text,jsonb) from public, anon, authenticated;

create or replace function public.fin_master_audit() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.fin_audit(lower(tg_op), tg_table_name, coalesce((to_jsonb(new)->>'id'), (to_jsonb(old)->>'id')), jsonb_build_object('old', to_jsonb(old), 'new', to_jsonb(new)));
  return coalesce(new, old);
end $$;
revoke all on function public.fin_master_audit() from public, anon, authenticated;
drop trigger if exists trg_fin_audit_accounts on public.fin_accounts;   create trigger trg_fin_audit_accounts   after insert or update or delete on public.fin_accounts   for each row execute function public.fin_master_audit();
drop trigger if exists trg_fin_audit_parties on public.fin_parties;     create trigger trg_fin_audit_parties    after insert or update or delete on public.fin_parties    for each row execute function public.fin_master_audit();
drop trigger if exists trg_fin_audit_categories on public.fin_categories; create trigger trg_fin_audit_categories after insert or update or delete on public.fin_categories for each row execute function public.fin_master_audit();

-- ============ Sécurité des lignes (lecture selon permissions ; aucune écriture directe sur le journal) ============
do $$ declare t text; begin
  foreach t in array array['fin_roles','fin_user_roles','fin_settings','fin_accounts','fin_categories','fin_parties','fin_counters','fin_transactions','fin_invoices','fin_invoice_payments','fin_audit_log','fin_sync_log','fin_excluded_payments'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;
create policy "fin read roles"      on public.fin_roles           for select to authenticated using (public.fin_can('fin.read'));
create policy "fin admin roles"     on public.fin_user_roles      for all    to authenticated using (public.is_site_admin()) with check (public.is_site_admin());
create policy "fin read settings"   on public.fin_settings        for select to authenticated using (public.fin_can('fin.read'));
create policy "fin read accounts"   on public.fin_accounts        for select to authenticated using (public.fin_can('fin.read'));
create policy "fin write accounts"  on public.fin_accounts        for insert to authenticated with check (public.is_site_admin());
create policy "fin edit accounts"   on public.fin_accounts        for update to authenticated using (public.is_site_admin()) with check (public.is_site_admin());
create policy "fin read categories" on public.fin_categories      for select to authenticated using (public.fin_can('fin.read'));
create policy "fin write categories" on public.fin_categories      for insert to authenticated with check (public.is_site_admin());
create policy "fin edit categories" on public.fin_categories      for update to authenticated using (public.is_site_admin()) with check (public.is_site_admin());
create policy "fin read parties"    on public.fin_parties          for select to authenticated using (public.fin_can('fin.read'));
create policy "fin write parties"   on public.fin_parties          for insert to authenticated with check (public.fin_can('fin.income') or public.fin_can('fin.expense') or public.fin_can('fin.invoice'));
create policy "fin edit parties"    on public.fin_parties          for update to authenticated using (public.fin_can('fin.invoice') or public.is_site_admin()) with check (public.fin_can('fin.invoice') or public.is_site_admin());
create policy "fin read tx"         on public.fin_transactions     for select to authenticated using (public.fin_can('fin.read'));
create policy "fin read invoices"   on public.fin_invoices         for select to authenticated using (public.fin_can('fin.read'));
create policy "fin read invpay"     on public.fin_invoice_payments for select to authenticated using (public.fin_can('fin.read'));
create policy "fin read audit"      on public.fin_audit_log        for select to authenticated using (public.is_site_admin());
create policy "fin read synclog"    on public.fin_sync_log         for select to authenticated using (public.is_site_admin());
revoke insert, update, delete, truncate on public.fin_transactions, public.fin_invoices, public.fin_invoice_payments, public.fin_counters, public.fin_audit_log, public.fin_sync_log, public.fin_excluded_payments, public.fin_settings from anon, authenticated;
-- Les visiteurs anonymes n'ont AUCUN droit sur les tables comptables (uniquement celles-ci : le reste du site n'est pas touché).
revoke all on public.fin_roles, public.fin_user_roles, public.fin_settings, public.fin_accounts, public.fin_categories, public.fin_parties,
  public.fin_counters, public.fin_transactions, public.fin_invoices, public.fin_invoice_payments, public.fin_audit_log, public.fin_sync_log,
  public.fin_excluded_payments from anon;

-- ============ Outils internes ============
create or replace function public.fin_ref(p_prefix text) returns text language plpgsql security definer set search_path = public as $$
declare y int := extract(year from (now() at time zone 'America/Port-au-Prince'))::int; v int;
begin
  insert into public.fin_counters (prefix, year, n) values (p_prefix, y, 1)
  on conflict (prefix, year) do update set n = public.fin_counters.n + 1 returning n into v;
  return p_prefix || '-' || y || '-' || lpad(v::text, 5, '0');
end $$;

-- Insère UNE ligne du journal, avec toutes les validations (jamais appelée directement par le navigateur).
create or replace function public.fin__tx(
  p_kind text, p_direction text, p_account bigint, p_amount numeric, p_date date, p_desc text,
  p_party bigint default null, p_category bigint default null, p_method text default null,
  p_order bigint default null, p_order_code text default null, p_payment bigint default null, p_invoice bigint default null,
  p_transfer uuid default null, p_reverses bigint default null, p_refund_of bigint default null,
  p_notes text default null, p_attachment text default null, p_reason text default null,
  p_source text default 'manual', p_key uuid default null,
  p_rate numeric default null, p_rate_date date default null, p_converted numeric default null
) returns bigint language plpgsql security definer set search_path = public as $$
declare v_acc public.fin_accounts%rowtype; v_id bigint; v_prefix text;
begin
  if p_key is not null then select id into v_id from public.fin_transactions where idempotency_key = p_key; if found then return v_id; end if; end if;
  select * into v_acc from public.fin_accounts where id = p_account;
  if not found then raise exception 'account_not_found'; end if;
  if not v_acc.is_active then raise exception 'account_inactive'; end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then raise exception 'invalid_amount'; end if;
  if p_date is null or p_date < date '2000-01-01' or p_date > (now() at time zone 'America/Port-au-Prince')::date + 1 then raise exception 'invalid_date'; end if;
  v_prefix := case p_kind when 'income' then 'REC' when 'expense' then 'DEP' when 'transfer' then 'TRF' when 'refund' then 'RMB' when 'adjustment' then 'AJU' else 'ANN' end;
  insert into public.fin_transactions (reference, kind, direction, account_id, party_id, category_id, occurred_on, description, amount, currency, payment_method,
      rate, rate_date, converted_amount, order_id, order_code, payment_id, invoice_id, transfer_id, reverses_id, refund_of_id, notes, attachment_url, reason, source, idempotency_key, created_by)
  values (public.fin_ref(v_prefix), p_kind, p_direction, p_account, p_party, p_category, p_date, left(coalesce(p_desc,''), 500), p_amount, v_acc.currency, p_method,
      p_rate, p_rate_date, p_converted, p_order, p_order_code, p_payment, p_invoice, p_transfer, p_reverses, p_refund_of, p_notes, p_attachment, p_reason, p_source, p_key, (select auth.uid()))
  returning id into v_id;
  return v_id;
end $$;

-- ============ Recettes et dépenses ============
create or replace function public.fin_add_income(p_account bigint, p_amount numeric, p_date date, p_description text,
  p_category bigint default null, p_party bigint default null, p_method text default null, p_order_id bigint default null,
  p_notes text default null, p_attachment text default null, p_key uuid default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint; v_ord public.orders%rowtype; v_paid numeric; v_cur text;
begin
  if not public.fin_can('fin.income') then raise exception 'forbidden'; end if;
  if p_category is not null and not exists (select 1 from public.fin_categories where id = p_category and kind = 'income') then raise exception 'invalid_category'; end if;
  if p_order_id is not null then
    select * into v_ord from public.orders where id = p_order_id; if not found then raise exception 'order_not_found'; end if;
    select currency into v_cur from public.fin_accounts where id = p_account;
    if v_cur is distinct from 'HTG' then raise exception 'currency_mismatch'; end if;
    -- Protection contre les doubles encaissements : le total encaissé (net des remboursements) ne peut pas dépasser le total de la commande.
    select coalesce(sum(case when kind = 'income' then amount when kind = 'refund' then -amount else 0 end), 0) into v_paid
      from public.fin_transactions where order_id = p_order_id and voided_by is null and kind in ('income','refund');
    if p_key is null or not exists (select 1 from public.fin_transactions where idempotency_key = p_key) then
      if v_paid + p_amount > v_ord.total + 0.005 then raise exception 'exceeds_order_total'; end if;
    end if;
  end if;
  v_id := public.fin__tx(p_kind => 'income', p_direction => 'in', p_account => p_account, p_amount => p_amount, p_date => p_date, p_desc => p_description,
     p_party => p_party, p_category => p_category, p_method => p_method, p_order => p_order_id, p_order_code => v_ord.code, p_notes => p_notes, p_attachment => p_attachment, p_key => p_key);
  perform public.fin_audit('income', 'fin_transactions', v_id::text, jsonb_build_object('amount', p_amount, 'account', p_account));
  return v_id;
end $$;

create or replace function public.fin_add_expense(p_account bigint, p_amount numeric, p_date date, p_description text,
  p_category bigint default null, p_party bigint default null, p_method text default null,
  p_notes text default null, p_attachment text default null, p_key uuid default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if not public.fin_can('fin.expense') then raise exception 'forbidden'; end if;
  if p_category is not null and not exists (select 1 from public.fin_categories where id = p_category and kind = 'expense') then raise exception 'invalid_category'; end if;
  v_id := public.fin__tx(p_kind => 'expense', p_direction => 'out', p_account => p_account, p_amount => p_amount, p_date => p_date, p_desc => p_description,
     p_party => p_party, p_category => p_category, p_method => p_method, p_notes => p_notes, p_attachment => p_attachment, p_key => p_key);
  perform public.fin_audit('expense', 'fin_transactions', v_id::text, jsonb_build_object('amount', p_amount, 'account', p_account));
  return v_id;
end $$;

-- ============ Transferts entre comptes (ni recette ni dépense) ============
create or replace function public.fin_transfer(p_from bigint, p_to bigint, p_amount numeric, p_date date,
  p_rate numeric default null, p_notes text default null, p_key uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare a public.fin_accounts%rowtype; b public.fin_accounts%rowtype; v_t uuid := gen_random_uuid(); v_in numeric; v_old uuid;
begin
  if not public.fin_can('fin.transfer') then raise exception 'forbidden'; end if;
  if p_key is not null then select transfer_id into v_old from public.fin_transactions where idempotency_key = p_key; if found then return v_old; end if; end if;
  if p_from = p_to then raise exception 'same_account'; end if;
  select * into a from public.fin_accounts where id = p_from; select * into b from public.fin_accounts where id = p_to;
  if a.id is null or b.id is null then raise exception 'account_not_found'; end if;
  if a.currency = b.currency then
    if p_rate is not null then raise exception 'rate_not_allowed'; end if;
    v_in := p_amount;
  else
    if p_rate is null or p_rate <= 0 then raise exception 'rate_required'; end if;
    -- Taux = gourdes pour 1 dollar.
    v_in := case when a.currency = 'HTG' then round(p_amount / p_rate, 2) else round(p_amount * p_rate, 2) end;
    if v_in <= 0 then raise exception 'invalid_amount'; end if;
  end if;
  perform public.fin__tx(p_kind => 'transfer', p_direction => 'out', p_account => p_from, p_amount => p_amount, p_date => p_date, p_desc => 'Transfert vers ' || b.name,
     p_transfer => v_t, p_notes => p_notes, p_rate => p_rate, p_rate_date => case when p_rate is null then null else p_date end, p_converted => case when p_rate is null then null else v_in end, p_key => p_key);
  perform public.fin__tx(p_kind => 'transfer', p_direction => 'in', p_account => p_to, p_amount => v_in, p_date => p_date, p_desc => 'Transfert depuis ' || a.name,
     p_transfer => v_t, p_notes => p_notes, p_rate => p_rate, p_rate_date => case when p_rate is null then null else p_date end, p_converted => case when p_rate is null then null else p_amount end);
  perform public.fin_audit('transfer', 'fin_transactions', v_t::text, jsonb_build_object('from', p_from, 'to', p_to, 'amount', p_amount, 'rate', p_rate));
  return v_t;
end $$;

-- ============ Corrections traçables (jamais de suppression) ============
create or replace function public.fin_void(p_tx bigint, p_reason text) returns bigint
language plpgsql security definer set search_path = public as $$
declare t public.fin_transactions%rowtype; leg public.fin_transactions%rowtype; v_rev bigint; v_first bigint;
begin
  if not public.fin_can('fin.void') then raise exception 'forbidden'; end if;
  if p_reason is null or length(btrim(p_reason)) < 3 then raise exception 'reason_required'; end if;
  select * into t from public.fin_transactions where id = p_tx for update;
  if not found then raise exception 'not_found'; end if;
  if t.voided_by is not null then raise exception 'already_voided'; end if;
  if t.kind = 'reversal' then raise exception 'cannot_void_reversal'; end if;
  if t.kind = 'income' and exists (select 1 from public.fin_transactions r where r.refund_of_id = t.id and r.voided_by is null) then raise exception 'has_refunds'; end if;
  perform set_config('fin.allow_void', '1', true);
  for leg in select * from public.fin_transactions x where (x.id = p_tx or (t.transfer_id is not null and x.transfer_id = t.transfer_id)) and x.voided_by is null and x.kind <> 'reversal' order by x.id loop
    v_rev := public.fin__tx(p_kind => 'reversal', p_direction => case leg.direction when 'in' then 'out' else 'in' end, p_account => leg.account_id, p_amount => leg.amount,
       p_date => (now() at time zone 'America/Port-au-Prince')::date, p_desc => 'Annulation de ' || leg.reference, p_party => leg.party_id, p_reverses => leg.id,
       p_transfer => leg.transfer_id, p_reason => btrim(p_reason), p_source => 'system');
    update public.fin_transactions set voided_by = v_rev where id = leg.id;
    v_first := coalesce(v_first, v_rev);
  end loop;
  perform set_config('fin.allow_void', '', true);
  perform public.fin_audit('void', 'fin_transactions', p_tx::text, jsonb_build_object('reason', p_reason, 'reference', t.reference));
  return v_first;
end $$;

create or replace function public.fin_refund(p_tx bigint, p_amount numeric, p_date date, p_reason text) returns bigint
language plpgsql security definer set search_path = public as $$
declare t public.fin_transactions%rowtype; v_done numeric; v_id bigint;
begin
  if not public.fin_can('fin.void') then raise exception 'forbidden'; end if;
  if p_reason is null or length(btrim(p_reason)) < 3 then raise exception 'reason_required'; end if;
  select * into t from public.fin_transactions where id = p_tx for update;
  if not found or t.kind <> 'income' or t.voided_by is not null then raise exception 'not_refundable'; end if;
  select coalesce(sum(amount), 0) into v_done from public.fin_transactions where refund_of_id = p_tx and voided_by is null;
  if p_amount > t.amount - v_done + 0.005 then raise exception 'exceeds_refundable'; end if;
  v_id := public.fin__tx(p_kind => 'refund', p_direction => 'out', p_account => t.account_id, p_amount => p_amount, p_date => p_date, p_desc => 'Remboursement de ' || t.reference,
     p_party => t.party_id, p_method => t.payment_method, p_order => t.order_id, p_order_code => t.order_code, p_refund_of => t.id, p_reason => btrim(p_reason));
  perform public.fin_audit('refund', 'fin_transactions', v_id::text, jsonb_build_object('of', t.reference, 'amount', p_amount));
  return v_id;
end $$;

create or replace function public.fin_adjust(p_account bigint, p_direction text, p_amount numeric, p_date date, p_reason text) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if not public.fin_can('fin.void') then raise exception 'forbidden'; end if;
  if p_direction not in ('in','out') then raise exception 'invalid_direction'; end if;
  if p_reason is null or length(btrim(p_reason)) < 3 then raise exception 'reason_required'; end if;
  v_id := public.fin__tx(p_kind => 'adjustment', p_direction => p_direction, p_account => p_account, p_amount => p_amount, p_date => p_date, p_desc => 'Régularisation', p_reason => btrim(p_reason));
  perform public.fin_audit('adjustment', 'fin_transactions', v_id::text, jsonb_build_object('direction', p_direction, 'amount', p_amount, 'reason', p_reason));
  return v_id;
end $$;

-- ============ Factures, créances et dettes ============
create or replace function public.fin_create_invoice(p_kind text, p_party bigint, p_issued date, p_due date, p_currency text, p_items jsonb,
  p_notes text default null, p_order_id bigint default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_total numeric := 0; it jsonb; v_q numeric; v_p numeric; v_id bigint; v_party public.fin_parties%rowtype; v_code text;
begin
  if not public.fin_can('fin.invoice') then raise exception 'forbidden'; end if;
  if p_kind not in ('customer','supplier') then raise exception 'invalid_kind'; end if;
  select * into v_party from public.fin_parties where id = p_party; if not found or v_party.kind <> p_kind then raise exception 'invalid_party'; end if;
  if p_currency not in ('HTG','USD') then raise exception 'invalid_currency'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 60 then raise exception 'invalid_items'; end if;
  if p_due is not null and p_due < p_issued then raise exception 'invalid_due_date'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    begin v_q := (it->>'quantity')::numeric; v_p := (it->>'unit_price')::numeric; exception when others then raise exception 'invalid_items'; end;
    if length(btrim(coalesce(it->>'description', ''))) < 1 or v_q is null or v_q <= 0 or v_p is null or v_p < 0 then raise exception 'invalid_items'; end if;
    v_total := v_total + round(v_q * v_p, 2);
  end loop;
  if v_total <= 0 then raise exception 'invalid_items'; end if;
  if p_order_id is not null then select code into v_code from public.orders where id = p_order_id; end if;
  insert into public.fin_invoices (number, kind, party_id, issued_on, due_on, currency, items, total, order_id, order_code, notes, created_by)
  values (public.fin_ref(case p_kind when 'customer' then 'FAC' else 'ACH' end), p_kind, p_party, p_issued, p_due, p_currency, p_items, v_total, p_order_id, v_code, p_notes, (select auth.uid()))
  returning id into v_id;
  perform public.fin_audit('invoice', 'fin_invoices', v_id::text, jsonb_build_object('total', v_total, 'kind', p_kind));
  return v_id;
end $$;

create or replace function public.fin_pay_invoice(p_invoice bigint, p_account bigint, p_amount numeric, p_date date, p_method text default null,
  p_is_deposit boolean default false, p_notes text default null, p_key uuid default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare i public.fin_invoices%rowtype; v_paid numeric; v_cur text; v_tx bigint; v_cat bigint;
begin
  select * into i from public.fin_invoices where id = p_invoice for update;
  if not found then raise exception 'not_found'; end if;
  if not public.fin_can(case i.kind when 'customer' then 'fin.income' else 'fin.expense' end) then raise exception 'forbidden'; end if;
  if p_key is not null then select id into v_tx from public.fin_transactions where idempotency_key = p_key; if found then return v_tx; end if; end if;
  if i.status <> 'open' then raise exception 'invoice_cancelled'; end if;
  select currency into v_cur from public.fin_accounts where id = p_account; if v_cur is distinct from i.currency then raise exception 'currency_mismatch'; end if;
  select coalesce(sum(t.amount), 0) into v_paid from public.fin_invoice_payments ip join public.fin_transactions t on t.id = ip.transaction_id where ip.invoice_id = i.id and t.voided_by is null;
  if p_amount > i.total - v_paid + 0.005 then raise exception 'exceeds_remaining'; end if;
  select id into v_cat from public.fin_categories where kind = 'income' and name = case when p_is_deposit then 'Acompte client' else 'Paiement de commande' end;
  v_tx := public.fin__tx(p_kind => case i.kind when 'customer' then 'income' else 'expense' end, p_direction => case i.kind when 'customer' then 'in' else 'out' end,
     p_account => p_account, p_amount => p_amount, p_date => p_date, p_desc => (case i.kind when 'customer' then case when p_is_deposit then 'Acompte ' else 'Paiement ' end || 'facture ' else 'Règlement facture ' end) || i.number,
     p_party => i.party_id, p_category => case i.kind when 'customer' then v_cat else null end, p_method => p_method, p_invoice => i.id, p_order => i.order_id, p_order_code => i.order_code, p_notes => p_notes, p_key => p_key);
  insert into public.fin_invoice_payments (invoice_id, transaction_id, is_deposit) values (i.id, v_tx, coalesce(p_is_deposit, false));
  perform public.fin_audit('invoice_payment', 'fin_invoices', i.id::text, jsonb_build_object('amount', p_amount, 'deposit', p_is_deposit));
  return v_tx;
end $$;

create or replace function public.fin_cancel_invoice(p_invoice bigint, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.fin_can('fin.invoice') then raise exception 'forbidden'; end if;
  if p_reason is null or length(btrim(p_reason)) < 3 then raise exception 'reason_required'; end if;
  if exists (select 1 from public.fin_invoice_payments ip join public.fin_transactions t on t.id = ip.transaction_id where ip.invoice_id = p_invoice and t.voided_by is null) then raise exception 'has_payments'; end if;
  update public.fin_invoices set status = 'cancelled', cancel_reason = btrim(p_reason) where id = p_invoice and status = 'open';
  if not found then raise exception 'not_found'; end if;
  perform public.fin_audit('invoice_cancel', 'fin_invoices', p_invoice::text, jsonb_build_object('reason', p_reason));
end $$;

-- ============ Vues (soldes calculés, jamais saisis) ============
create or replace view public.fin_account_balances with (security_invoker = true) as
select a.id, a.name, a.type, a.currency, a.is_active, a.opening_balance,
  coalesce(sum(t.amount) filter (where t.direction = 'in'), 0)::numeric(14,2) as inflow,
  coalesce(sum(t.amount) filter (where t.direction = 'out'), 0)::numeric(14,2) as outflow,
  (a.opening_balance + coalesce(sum(t.amount) filter (where t.direction = 'in'), 0) - coalesce(sum(t.amount) filter (where t.direction = 'out'), 0))::numeric(14,2) as balance
from public.fin_accounts a left join public.fin_transactions t on t.account_id = a.id group by a.id;

create or replace view public.fin_invoice_status with (security_invoker = true) as
select i.*, coalesce(p.paid, 0)::numeric(14,2) as paid, (i.total - coalesce(p.paid, 0))::numeric(14,2) as remaining,
  case when i.status = 'cancelled' then 'cancelled' when coalesce(p.paid, 0) >= i.total then 'paid' when coalesce(p.paid, 0) > 0 then 'partial' else 'unpaid' end as state,
  (i.status = 'open' and i.due_on is not null and i.due_on < (now() at time zone 'America/Port-au-Prince')::date and coalesce(p.paid, 0) < i.total) as overdue,
  pa.name as party_name
from public.fin_invoices i join public.fin_parties pa on pa.id = i.party_id
left join lateral (select sum(t.amount) as paid from public.fin_invoice_payments ip join public.fin_transactions t on t.id = ip.transaction_id where ip.invoice_id = i.id and t.voided_by is null) p on true;

-- ============ Rapports (calculés en base, en numeric exact) ============
create or replace function public.fin_report(p_from date, p_to date) returns jsonb
language plpgsql stable security invoker set search_path = public as $$
declare r jsonb;
begin
  if not public.fin_can('fin.read') then raise exception 'forbidden'; end if;
  with t as (
    select x.*, c.name as category from public.fin_transactions x left join public.fin_categories c on c.id = x.category_id
    where x.voided_by is null and x.kind in ('income','expense','refund') and x.occurred_on between p_from and p_to)
  select jsonb_build_object(
    'by_currency', coalesce((select jsonb_agg(x) from (select jsonb_build_object('currency', currency,
        'income', coalesce(sum(amount) filter (where kind='income'),0), 'refunds', coalesce(sum(amount) filter (where kind='refund'),0),
        'expense', coalesce(sum(amount) filter (where kind='expense'),0),
        'net', coalesce(sum(amount) filter (where kind='income'),0) - coalesce(sum(amount) filter (where kind='refund'),0) - coalesce(sum(amount) filter (where kind='expense'),0)) as x
        from t group by currency) q), '[]'::jsonb),
    'by_category', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'category', coalesce(category,'Sans catégorie'), 'currency', currency, 'total', total) order by kind, total desc)
        from (select kind, category, currency, sum(amount) as total from t where kind in ('income','expense') group by 1,2,3) q), '[]'::jsonb),
    'by_method', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'method', coalesce(payment_method,'Non précisé'), 'currency', currency, 'total', total) order by kind, total desc)
        from (select kind, payment_method, currency, sum(amount) as total from t where kind in ('income','expense') group by 1,2,3) q), '[]'::jsonb),
    'by_account', coalesce((select jsonb_agg(jsonb_build_object('account', a.name, 'currency', a.currency, 'inflow', coalesce(m.i,0), 'outflow', coalesce(m.o,0)) order by a.name)
        from public.fin_accounts a left join (select account_id, sum(amount) filter (where direction='in') as i, sum(amount) filter (where direction='out') as o from public.fin_transactions
          where voided_by is null and kind <> 'reversal' and occurred_on between p_from and p_to group by account_id) m on m.account_id = a.id), '[]'::jsonb),
    'series', coalesce((select jsonb_agg(jsonb_build_object('day', d, 'currency', currency, 'income', i, 'refunds', rf, 'expense', e) order by d)
        from (select occurred_on as d, currency, coalesce(sum(amount) filter (where kind='income'),0) as i, coalesce(sum(amount) filter (where kind='refund'),0) as rf, coalesce(sum(amount) filter (where kind='expense'),0) as e from t group by 1,2) q), '[]'::jsonb)
  ) into r;
  return r;
end $$;

-- ============ Boutique : paiements FUTURS confirmés / remboursés -> journal ============
create or replace function public.fin_on_payment_change() returns trigger language plpgsql security definer set search_path = public as $$
declare v_acc bigint; v_party bigint; v_ord public.orders%rowtype; v_orig public.fin_transactions%rowtype; v_name text; v_method text; v_today date := (now() at time zone 'America/Port-au-Prince')::date;
begin
  begin
    v_name := case lower(new.method) when 'moncash' then 'MonCash' when 'natcash' then 'NatCash' when 'carte bancaire' then 'Compte bancaire' else 'Caisse (espèces)' end;
    v_method := case lower(new.method) when 'moncash' then 'MonCash' when 'natcash' then 'NatCash' when 'carte bancaire' then 'Carte bancaire' else 'Autre' end;
    select id into v_acc from public.fin_accounts where name = v_name and is_active and currency = 'HTG';
    if new.status = 'Confirmé' and (tg_op = 'INSERT' or old.status is distinct from 'Confirmé') then
      if exists (select 1 from public.fin_excluded_payments where payment_id = new.id) then return new; end if;   -- payé avant la mise en service : non intégré
      if exists (select 1 from public.fin_transactions where payment_id = new.id and kind = 'income' and voided_by is null) then return new; end if;
      if v_acc is null then raise exception 'compte % introuvable ou inactif', v_name; end if;
      select * into v_ord from public.orders where id = new.order_id;
      if v_ord.customer_phone is not null then
        select id into v_party from public.fin_parties where kind = 'customer' and phone = left(v_ord.customer_phone, 40);
        if v_party is null then insert into public.fin_parties (kind, name, phone) values ('customer', coalesce(nullif(btrim(v_ord.customer_name), ''), 'Client'), left(v_ord.customer_phone, 40)) returning id into v_party; end if;
      end if;
      perform public.fin__tx(p_kind => 'income', p_direction => 'in', p_account => v_acc, p_amount => new.amount, p_date => v_today,
        p_desc => 'Commande ' || coalesce(v_ord.code, '#' || new.order_id), p_party => v_party,
        p_category => (select id from public.fin_categories where kind = 'income' and name = 'Paiement de commande'), p_method => v_method,
        p_order => new.order_id, p_order_code => v_ord.code, p_payment => new.id, p_source => 'shop');
    elsif new.status = 'Remboursé' and tg_op = 'UPDATE' and old.status is distinct from 'Remboursé' then
      if exists (select 1 from public.fin_transactions where payment_id = new.id and kind = 'refund') then return new; end if;
      select * into v_orig from public.fin_transactions where payment_id = new.id and kind = 'income' and voided_by is null;
      if found then
        perform public.fin__tx(p_kind => 'refund', p_direction => 'out', p_account => v_orig.account_id, p_amount => v_orig.amount, p_date => v_today,
          p_desc => 'Remboursement de ' || v_orig.reference, p_party => v_orig.party_id, p_method => v_orig.payment_method, p_order => v_orig.order_id, p_order_code => v_orig.order_code,
          p_payment => new.id, p_refund_of => v_orig.id, p_reason => 'Paiement marqué « Remboursé » dans la boutique', p_source => 'shop');
      else
        if v_acc is null then raise exception 'compte % introuvable ou inactif', v_name; end if;
        select * into v_ord from public.orders where id = new.order_id;
        perform public.fin__tx(p_kind => 'refund', p_direction => 'out', p_account => v_acc, p_amount => new.amount, p_date => v_today,
          p_desc => 'Remboursement commande ' || coalesce(v_ord.code, '#' || new.order_id) || ' (paiement antérieur à la comptabilité)', p_method => v_method,
          p_order => new.order_id, p_order_code => v_ord.code, p_payment => new.id, p_reason => 'Paiement marqué « Remboursé » dans la boutique', p_source => 'shop');
      end if;
    end if;
  exception when others then
    -- Ne jamais bloquer la boutique : l'incident est noté et visible par l'administrateur.
    insert into public.fin_sync_log (payment_id, error) values (new.id, left(sqlerrm, 300));
  end;
  return new;
end $$;
drop trigger if exists trg_fin_on_payment on public.payments;
create trigger trg_fin_on_payment after insert or update of status on public.payments for each row execute function public.fin_on_payment_change();

-- ============ Droits d'exécution : uniquement les fonctions destinées au navigateur ============
do $$ declare f text; begin
  foreach f in array array['fin_ref(text)','fin__tx(text,text,bigint,numeric,date,text,bigint,bigint,text,bigint,text,bigint,bigint,uuid,bigint,bigint,text,text,text,text,uuid,numeric,date,numeric)','fin_tx_guard()','fin_account_guard()','fin_on_payment_change()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['fin_add_income(bigint,numeric,date,text,bigint,bigint,text,bigint,text,text,uuid)','fin_add_expense(bigint,numeric,date,text,bigint,bigint,text,text,text,uuid)','fin_transfer(bigint,bigint,numeric,date,numeric,text,uuid)','fin_void(bigint,text)','fin_refund(bigint,numeric,date,text)','fin_adjust(bigint,text,numeric,date,text)','fin_create_invoice(text,bigint,date,date,text,jsonb,text,bigint)','fin_pay_invoice(bigint,bigint,numeric,date,text,boolean,text,uuid)','fin_cancel_invoice(bigint,text)','fin_report(date,date)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
grant select on public.fin_account_balances, public.fin_invoice_status to authenticated;
revoke all on public.fin_account_balances, public.fin_invoice_status from anon;

-- ============ (3) Justificatifs : stockage privé, sans modification ni suppression ============
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fin-documents', 'fin-documents', false, 5242880, array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict (id) do nothing;
create policy "fin docs read" on storage.objects for select to authenticated using (bucket_id = 'fin-documents' and public.fin_can('fin.read'));
create policy "fin docs upload" on storage.objects for insert to authenticated with check (bucket_id = 'fin-documents' and (public.fin_can('fin.income') or public.fin_can('fin.expense') or public.fin_can('fin.invoice')));

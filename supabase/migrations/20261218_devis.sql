-- Demandes de devis (panier multi-services). Migration ADDITIVE : rien d'existant n'est modifié.

create sequence if not exists public.quote_seq;

create table if not exists public.quote_requests (
  id          bigint generated always as identity primary key,
  ref         text not null unique,
  name        text not null check (length(btrim(name)) between 1 and 120),
  phone       text check (phone is null or length(phone) <= 40),
  email       text check (email is null or length(email) <= 200),
  items       jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) between 1 and 20),
  message     text check (message is null or length(message) <= 2000),
  budget      text check (budget is null or length(budget) <= 80),
  deadline    text check (deadline is null or length(deadline) <= 80),
  status      text not null default 'new' check (status in ('new','in_progress','quoted','accepted','refused','archived')),
  public_note text check (public_note is null or length(public_note) <= 1000),   -- visible par le client au suivi
  admin_note  text check (admin_note is null or length(admin_note) <= 2000),     -- privée
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists quote_requests_status_idx on public.quote_requests (status, created_at desc);
alter table public.quote_requests enable row level security;
create policy "admin read quotes"   on public.quote_requests for select to authenticated using (public.is_site_admin());
create policy "admin update quotes" on public.quote_requests for update to authenticated using (public.is_site_admin()) with check (public.is_site_admin());
create policy "admin delete quotes" on public.quote_requests for delete to authenticated using (public.is_site_admin());
-- aucune politique d'insertion : l'écriture publique passe uniquement par la fonction ci-dessous.

create or replace function public.submit_quote_request(p_name text, p_phone text, p_email text, p_items jsonb,
                                                       p_message text default null, p_budget text default null, p_deadline text default null)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_name text := btrim(coalesce(p_name,''));
  v_phone text := nullif(btrim(coalesce(p_phone,'')),'');
  v_email text := nullif(btrim(coalesce(p_email,'')),'');
  v_msg text := nullif(btrim(coalesce(p_message,'')),'');
  v_budget text := nullif(btrim(coalesce(p_budget,'')),'');
  v_deadline text := nullif(btrim(coalesce(p_deadline,'')),'');
  v_items jsonb := '[]'::jsonb; it jsonb; v_title text; v_qty int; v_note text; v_ref text;
begin
  if length(v_name) < 1 or length(v_name) > 120 then raise exception 'invalid_name'; end if;
  if v_phone is null and v_email is null then raise exception 'contact_required'; end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'invalid_email'; end if;
  if v_phone is not null and length(regexp_replace(v_phone,'[^0-9]','','g')) < 8 then raise exception 'invalid_phone'; end if;
  if v_msg is not null and length(v_msg) > 2000 then raise exception 'invalid_message'; end if;
  if v_budget is not null and length(v_budget) > 80 then raise exception 'invalid_budget'; end if;
  if v_deadline is not null and length(v_deadline) > 80 then raise exception 'invalid_deadline'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 20 then raise exception 'invalid_items'; end if;
  -- Reconstruit chaque ligne avec des champs connus uniquement (aucune donnée inattendue n'est conservée).
  for it in select * from jsonb_array_elements(p_items) loop
    if jsonb_typeof(it) <> 'object' then raise exception 'invalid_items'; end if;
    v_title := btrim(coalesce(it->>'title',''));
    if length(v_title) < 1 or length(v_title) > 140 then raise exception 'invalid_items'; end if;
    if coalesce(it->>'qty','1') !~ '^[0-9]{1,4}$' then raise exception 'invalid_items'; end if;
    v_qty := coalesce(it->>'qty','1')::int;
    if v_qty < 1 or v_qty > 9999 then raise exception 'invalid_items'; end if;
    v_note := nullif(btrim(coalesce(it->>'note','')),'');
    if v_note is not null and length(v_note) > 300 then raise exception 'invalid_items'; end if;
    v_items := v_items || jsonb_build_array(jsonb_build_object('title', v_title, 'qty', v_qty, 'note', v_note));
  end loop;
  -- Anti-spam : 5 demandes/heure pour un même contact, 40/heure au total.
  if (select count(*) from quote_requests where created_at > now() - interval '1 hour'
        and ((v_phone is not null and phone = v_phone) or (v_email is not null and email = v_email))) >= 5
     or (select count(*) from quote_requests where created_at > now() - interval '1 hour') >= 40 then
    raise exception 'too_many';
  end if;
  v_ref := 'DV-' || to_char(now(),'YY') || '-' || lpad(nextval('public.quote_seq')::text, 4, '0');
  insert into quote_requests (ref, name, phone, email, items, message, budget, deadline)
  values (v_ref, v_name, v_phone, v_email, v_items, v_msg, v_budget, v_deadline);
  return json_build_object('ok', true, 'ref', v_ref);
end $$;
revoke all on function public.submit_quote_request(text,text,text,jsonb,text,text,text) from public;
grant execute on function public.submit_quote_request(text,text,text,jsonb,text,text,text) to anon, authenticated;

-- Suivi par le client : numéro + (téléphone OU e-mail) utilisé dans la demande. Ne renvoie que l'état et le message public.
create or replace function public.track_quote_request(p_ref text, p_contact text)
returns json language plpgsql stable security definer set search_path = public as $$
declare q quote_requests; c text := btrim(coalesce(p_contact,'')); d text := regexp_replace(coalesce(p_contact,''),'[^0-9]','','g');
begin
  select * into q from quote_requests where ref = upper(btrim(coalesce(p_ref,'')));
  if not found or c = '' then return json_build_object('found', false); end if;
  if not ( (q.email is not null and lower(q.email) = lower(c))
        or (q.phone is not null and length(d) >= 8 and regexp_replace(q.phone,'[^0-9]','','g') = d) ) then
    return json_build_object('found', false);
  end if;
  return json_build_object('found', true, 'ref', q.ref, 'status', q.status, 'items', q.items,
                           'public_note', q.public_note, 'created_at', q.created_at, 'updated_at', q.updated_at);
end $$;
revoke all on function public.track_quote_request(text,text) from public;
grant execute on function public.track_quote_request(text,text) to anon, authenticated;

-- Mise à jour de updated_at
create or replace function public.quote_touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists trg_quote_touch on public.quote_requests;
create trigger trg_quote_touch before update on public.quote_requests for each row execute function public.quote_touch();

-- Notification push à l'administrateur
create or replace function public.notify_quote_push()
returns trigger language plpgsql security definer set search_path = public, vault, net, extensions as $$
declare v_secret text; v_n int := jsonb_array_length(new.items);
begin
  begin
    select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'notify_secret' limit 1;
    if v_secret is not null then
      perform net.http_post(
        url := 'https://tkwrklboqspkzxtlvnzh.supabase.co/functions/v1/notify',
        headers := jsonb_build_object('Content-Type','application/json','x-notify-secret', v_secret),
        body := jsonb_build_object('table','custom','record', jsonb_build_object(
          'title','Nouvelle demande de devis ' || new.ref,
          'body', left(new.name || ' · ' || v_n || ' service' || case when v_n > 1 then 's' else '' end || ' : ' || (new.items->0->>'title'), 110),
          'url','/admin')));
    end if;
  exception when others then null;
  end;
  return new;
end $$;
revoke all on function public.notify_quote_push() from public, anon, authenticated;
drop trigger if exists trg_notify_quote_push on public.quote_requests;
create trigger trg_notify_quote_push after insert on public.quote_requests for each row execute function public.notify_quote_push();

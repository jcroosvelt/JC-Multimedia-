-- Devis → facture client en une seule opération atomique. Migration ADDITIVE.
alter table public.quote_requests add column if not exists invoice_id bigint references public.fin_invoices(id);
create index if not exists quote_requests_invoice_idx on public.quote_requests (invoice_id);

create or replace function public.fin_invoice_from_quote(p_quote bigint, p_party bigint, p_issued date, p_due date, p_currency text, p_items jsonb, p_notes text default null)
returns json language plpgsql security definer set search_path = public as $$
declare q public.quote_requests%rowtype; v_party bigint := p_party; v_digits text; v_inv bigint; v_number text;
begin
  if not public.fin_can('fin.invoice') then raise exception 'forbidden'; end if;
  -- Le verrou empêche deux factures pour le même devis (double clic, deux appareils).
  select * into q from public.quote_requests where id = p_quote for update;
  if not found then raise exception 'quote_not_found'; end if;
  if q.invoice_id is not null and exists (select 1 from public.fin_invoices where id = q.invoice_id and status = 'open') then raise exception 'already_invoiced'; end if;
  -- Client : celui choisi par l'admin, sinon fiche existante au même téléphone / e-mail, sinon nouvelle fiche.
  if v_party is null then
    v_digits := regexp_replace(coalesce(q.phone, ''), '[^0-9]', '', 'g');
    if length(v_digits) >= 8 then
      select id into v_party from public.fin_parties where kind = 'customer' and regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') = v_digits order by id limit 1;
    end if;
    if v_party is null and q.email is not null then
      select id into v_party from public.fin_parties where kind = 'customer' and lower(email) = lower(q.email) order by id limit 1;
    end if;
    if v_party is null then
      insert into public.fin_parties (kind, name, phone, email) values ('customer', btrim(q.name), q.phone, q.email) returning id into v_party;
    end if;
  end if;
  v_inv := public.fin_create_invoice('customer', v_party, p_issued, p_due, p_currency, p_items, coalesce(nullif(btrim(coalesce(p_notes, '')), ''), 'Devis ' || q.ref));
  update public.quote_requests set invoice_id = v_inv, status = 'accepted' where id = q.id;
  select number into v_number from public.fin_invoices where id = v_inv;
  return json_build_object('id', v_inv, 'number', v_number);
end $$;
revoke all on function public.fin_invoice_from_quote(bigint,bigint,date,date,text,jsonb,text) from public, anon;
grant execute on function public.fin_invoice_from_quote(bigint,bigint,date,date,text,jsonb,text) to authenticated;

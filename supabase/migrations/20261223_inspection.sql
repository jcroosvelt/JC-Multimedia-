-- Inspection complète du 23/12/2026. Additif : aucune donnée client modifiée.

-- 1) Suivi de commande : le client retape rarement son téléphone exactement comme
--    à la commande (espaces, +509…). On compare les 8 derniers chiffres (numéro
--    haïtien sans indicatif) et le code sans tenir compte des minuscules/espaces.
create or replace function public.track_order(p_code text, p_phone text)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare
  o record;
  history jsonb;
  v_phone text := regexp_replace(coalesce(p_phone,''), '[^0-9]', '', 'g');
begin
  if length(v_phone) < 8 then return null; end if;

  select id, code, status, created_at, items, total, exchange_rate, payment, delivery
  into o
  from orders
  where code = upper(btrim(coalesce(p_code,'')))
    and length(regexp_replace(customer_phone, '[^0-9]', '', 'g')) >= 8
    and right(regexp_replace(customer_phone, '[^0-9]', '', 'g'), 8) = right(v_phone, 8)
  limit 1;

  if o.id is null then return null; end if;

  select coalesce(jsonb_agg(jsonb_build_object('status', status, 'changed_at', changed_at) order by changed_at), '[]'::jsonb)
  into history from order_status_history where order_id = o.id;

  return jsonb_build_object(
    'code', o.code, 'status', o.status, 'created_at', o.created_at,
    'items', o.items, 'total', o.total, 'exchange_rate', o.exchange_rate,
    'payment', o.payment, 'delivery', o.delivery, 'history', history);
end; $function$;

-- 2) Fonctions sans search_path fixe (conseil de sécurité Supabase)
alter function public.quote_touch() set search_path to 'public';
alter function public.fin_tx_guard() set search_path to 'public';
alter function public.fin_account_guard() set search_path to 'public';

-- 3) Index manquants sur les clés étrangères
create index if not exists idx_device_tokens_user on public.device_tokens(user_id);
create index if not exists idx_fin_user_roles_role on public.fin_user_roles(role);
create index if not exists idx_fin_tx_party on public.fin_transactions(party_id);
create index if not exists idx_fin_tx_category on public.fin_transactions(category_id);
create index if not exists idx_fin_tx_reverses on public.fin_transactions(reverses_id);
create index if not exists idx_fin_tx_voided_by on public.fin_transactions(voided_by);
create index if not exists idx_fin_tx_refund_of on public.fin_transactions(refund_of_id);
create index if not exists idx_fin_invoices_party on public.fin_invoices(party_id);
create index if not exists idx_fin_invpay_invoice on public.fin_invoice_payments(invoice_id);

-- 4) Règles device_tokens : auth.uid() évalué une seule fois par requête
alter policy device_tokens_insert_own on public.device_tokens with check (user_id = (select auth.uid()));
alter policy device_tokens_select_own on public.device_tokens using (user_id = (select auth.uid()));
alter policy device_tokens_update_own on public.device_tokens using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

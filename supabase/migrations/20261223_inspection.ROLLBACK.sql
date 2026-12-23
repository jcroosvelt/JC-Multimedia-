-- Annule 20261223_inspection.sql
create or replace function public.track_order(p_code text, p_phone text)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare o record; history jsonb;
begin
  select id, code, status, created_at, items, total, exchange_rate, payment, delivery into o
  from orders where code = p_code and customer_phone = p_phone limit 1;
  if o.id is null then return null; end if;
  select coalesce(jsonb_agg(jsonb_build_object('status', status, 'changed_at', changed_at) order by changed_at), '[]'::jsonb)
  into history from order_status_history where order_id = o.id;
  return jsonb_build_object('code', o.code, 'status', o.status, 'created_at', o.created_at,
    'items', o.items, 'total', o.total, 'exchange_rate', o.exchange_rate,
    'payment', o.payment, 'delivery', o.delivery, 'history', history);
end; $function$;
alter function public.quote_touch() reset search_path;
alter function public.fin_tx_guard() reset search_path;
alter function public.fin_account_guard() reset search_path;
drop index if exists public.idx_device_tokens_user, public.idx_fin_user_roles_role, public.idx_fin_tx_party,
  public.idx_fin_tx_category, public.idx_fin_tx_reverses, public.idx_fin_tx_voided_by, public.idx_fin_tx_refund_of,
  public.idx_fin_invoices_party, public.idx_fin_invpay_invoice;
alter policy device_tokens_insert_own on public.device_tokens with check (user_id = auth.uid());
alter policy device_tokens_select_own on public.device_tokens using (user_id = auth.uid());
alter policy device_tokens_update_own on public.device_tokens using (user_id = auth.uid()) with check (user_id = auth.uid());

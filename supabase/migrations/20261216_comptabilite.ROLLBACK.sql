-- Marche arrière du module comptable : supprime UNIQUEMENT les objets fin_* et le déclencheur sur payments.
-- ATTENTION : supprime aussi les écritures comptables saisies depuis la mise en service. Exportez-les avant.
drop trigger if exists trg_fin_on_payment on public.payments;
drop function if exists public.fin_on_payment_change();
drop view if exists public.fin_invoice_status; drop view if exists public.fin_account_balances;
drop function if exists public.fin_report(date,date);
drop function if exists public.fin_cancel_invoice(bigint,text);
drop function if exists public.fin_pay_invoice(bigint,bigint,numeric,date,text,boolean,text,uuid);
drop function if exists public.fin_create_invoice(text,bigint,date,date,text,jsonb,text,bigint);
drop function if exists public.fin_adjust(bigint,text,numeric,date,text);
drop function if exists public.fin_refund(bigint,numeric,date,text);
drop function if exists public.fin_void(bigint,text);
drop function if exists public.fin_transfer(bigint,bigint,numeric,date,numeric,text,uuid);
drop function if exists public.fin_add_expense(bigint,numeric,date,text,bigint,bigint,text,text,text,uuid);
drop function if exists public.fin_add_income(bigint,numeric,date,text,bigint,bigint,text,bigint,text,text,uuid);
drop table if exists public.fin_invoice_payments, public.fin_invoices, public.fin_transactions, public.fin_counters, public.fin_audit_log,
  public.fin_sync_log, public.fin_excluded_payments, public.fin_parties, public.fin_categories, public.fin_accounts, public.fin_settings,
  public.fin_user_roles, public.fin_roles cascade;
drop function if exists public.fin__tx(text,text,bigint,numeric,date,text,bigint,bigint,text,bigint,text,bigint,bigint,uuid,bigint,bigint,text,text,text,text,uuid,numeric,date,numeric);
drop function if exists public.fin_ref(text); drop function if exists public.fin_tx_guard(); drop function if exists public.fin_account_guard();
drop function if exists public.fin_audit(text,text,text,jsonb); drop function if exists public.fin_master_audit(); drop function if exists public.fin_can(text);

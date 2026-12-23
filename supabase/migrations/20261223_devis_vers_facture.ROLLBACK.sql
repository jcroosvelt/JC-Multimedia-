-- Les factures déjà créées sont conservées ; seul le lien avec le devis disparaît.
drop function if exists public.fin_invoice_from_quote(bigint,bigint,date,date,text,jsonb,text);
alter table public.quote_requests drop column if exists invoice_id;

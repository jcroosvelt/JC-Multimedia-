-- Retour arrière des demandes de devis (supprime les demandes enregistrées : à n'utiliser qu'en connaissance de cause).
drop trigger if exists trg_notify_quote_push on public.quote_requests;
drop trigger if exists trg_quote_touch on public.quote_requests;
drop function if exists public.notify_quote_push();
drop function if exists public.quote_touch();
drop function if exists public.track_quote_request(text,text);
drop function if exists public.submit_quote_request(text,text,text,jsonb,text,text,text);
drop table if exists public.quote_requests;
drop sequence if exists public.quote_seq;

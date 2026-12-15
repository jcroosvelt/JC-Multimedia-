-- Marche arrière de la migration « accueil » (supprime les 2 tables nouvelles et leurs fonctions).
drop trigger if exists trg_notify_contact_push on public.contact_messages;
drop function if exists public.notify_contact_push();
drop function if exists public.submit_contact_message(text,text,text,text);
drop table if exists public.contact_messages;
drop table if exists public.home_services;
-- is_site_admin() est conservée : elle sert aussi au module comptable.

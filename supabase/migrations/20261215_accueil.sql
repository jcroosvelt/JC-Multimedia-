-- Nouvelle page d'accueil : services modifiables + formulaire de contact.
-- Migration ADDITIVE : aucune table ni donnée existante n'est modifiée.

-- Aide : « l'utilisateur connecté est l'administrateur du site » (même identifiant que les règles existantes).
create or replace function public.is_site_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select (select auth.uid()) = '61ae6870-e56e-40b0-a502-3e72444dc688'::uuid;
$$;
grant execute on function public.is_site_admin() to anon, authenticated;

-- 1) Services affichés sur l'accueil (modifiables depuis l'admin)
create table if not exists public.home_services (
  id          bigint generated always as identity primary key,
  title       text not null check (length(btrim(title)) between 1 and 120),
  description text not null default '' check (length(description) <= 600),
  image_url   text check (image_url is null or length(image_url) <= 600),
  sort_order  integer not null default 0,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
alter table public.home_services enable row level security;
create policy "public read active home services" on public.home_services for select to public using (is_active = true);
create policy "admin read all home services"   on public.home_services for select to authenticated using (public.is_site_admin());
create policy "admin insert home services"     on public.home_services for insert to authenticated with check (public.is_site_admin());
create policy "admin update home services"     on public.home_services for update to authenticated using (public.is_site_admin()) with check (public.is_site_admin());
create policy "admin delete home services"     on public.home_services for delete to authenticated using (public.is_site_admin());

insert into public.home_services (title, description, sort_order)
select v.title, v.description, v.ord from (values
 ('Design graphique', 'Logos, identités visuelles, affiches et visuels sur mesure pour valoriser votre image.', 1),
 ('Photographie', 'Photos de produits, de portraits et d''événements, réalisées avec soin pour vos supports de communication.', 2),
 ('Tableaux PVC personnalisés', 'Vos photos et vos visuels imprimés sur tableau PVC, légers et résistants, prêts à accrocher.', 3),
 ('Mugs et tumblers personnalisés', 'Mugs et tumblers à vos couleurs : cadeaux, souvenirs et objets promotionnels uniques.', 4),
 ('Impression publicitaire', 'Flyers, cartes de visite, affiches et supports publicitaires pour votre activité.', 5),
 ('Bannières et Roll-up', 'Bannières et roll-up grand format pour vos événements, vitrines et points de vente.', 6),
 ('Impression DTF', 'Transfert DTF pour personnaliser textiles et vêtements avec des visuels détaillés et colorés.', 7),
 ('Enseignes publicitaires', 'Enseignes sur mesure pour donner de la visibilité à votre entreprise.', 8),
 ('Supports de communication visuelle', 'Calendriers, brochures et supports imprimés cohérents avec l''identité de votre marque.', 9),
 ('Création de visuels pour entreprises et événements', 'Visuels et affiches pour vos lancements, promotions et événements, adaptés à l''impression et aux réseaux sociaux.', 10)
) as v(title, description, ord)
where not exists (select 1 from public.home_services);

-- 2) Messages du formulaire de contact (écriture uniquement par la fonction ci-dessous)
create table if not exists public.contact_messages (
  id         bigint generated always as identity primary key,
  name       text not null check (length(btrim(name)) between 1 and 120),
  phone      text check (phone is null or length(phone) <= 40),
  email      text check (email is null or length(email) <= 200),
  message    text not null check (length(btrim(message)) between 5 and 2000),
  is_read    boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.contact_messages enable row level security;
create policy "admin read contact messages"   on public.contact_messages for select to authenticated using (public.is_site_admin());
create policy "admin update contact messages" on public.contact_messages for update to authenticated using (public.is_site_admin()) with check (public.is_site_admin());
create policy "admin delete contact messages" on public.contact_messages for delete to authenticated using (public.is_site_admin());

create or replace function public.submit_contact_message(p_name text, p_phone text, p_email text, p_message text)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_name text := btrim(coalesce(p_name,''));
  v_phone text := nullif(btrim(coalesce(p_phone,'')),'');
  v_email text := nullif(btrim(coalesce(p_email,'')),'');
  v_msg text := btrim(coalesce(p_message,''));
begin
  if length(v_name) < 1 or length(v_name) > 120 then raise exception 'invalid_name'; end if;
  if length(v_msg) < 5 or length(v_msg) > 2000 then raise exception 'invalid_message'; end if;
  if v_phone is null and v_email is null then raise exception 'contact_required'; end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'invalid_email'; end if;
  if v_phone is not null and length(regexp_replace(v_phone,'[^0-9]','','g')) < 8 then raise exception 'invalid_phone'; end if;
  -- Anti-spam : au plus 3 messages par heure pour un même contact, 30 par heure au total.
  if (select count(*) from contact_messages where created_at > now() - interval '1 hour'
        and ((v_phone is not null and phone = v_phone) or (v_email is not null and email = v_email))) >= 3
     or (select count(*) from contact_messages where created_at > now() - interval '1 hour') >= 30 then
    raise exception 'too_many';
  end if;
  insert into contact_messages (name, phone, email, message) values (v_name, v_phone, v_email, v_msg);
  return json_build_object('ok', true);
end $$;
revoke all on function public.submit_contact_message(text,text,text,text) from public;
grant execute on function public.submit_contact_message(text,text,text,text) to anon, authenticated;

-- Notification push à l'administrateur (même mécanisme que les commandes ; sans effet si le secret est absent).
create or replace function public.notify_contact_push()
returns trigger language plpgsql security definer set search_path = public, vault, net, extensions as $$
declare v_secret text;
begin
  begin
    select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'notify_secret' limit 1;
    if v_secret is not null then
      perform net.http_post(
        url := 'https://tkwrklboqspkzxtlvnzh.supabase.co/functions/v1/notify',
        headers := jsonb_build_object('Content-Type','application/json','x-notify-secret', v_secret),
        body := jsonb_build_object('table','custom','record', jsonb_build_object(
          'title','Nouveau message du site',
          'body', left(new.name || ' : ' || new.message, 110),
          'url','/admin')));
    end if;
  exception when others then null;
  end;
  return new;
end $$;
revoke all on function public.notify_contact_push() from public, anon, authenticated;
drop trigger if exists trg_notify_contact_push on public.contact_messages;
create trigger trg_notify_contact_push after insert on public.contact_messages
  for each row execute function public.notify_contact_push();

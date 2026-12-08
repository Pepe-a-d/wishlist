-- Wish-list de Navidad · esquema para Supabase
-- Pégalo entero en SQL Editor → New query → Run. Se puede ejecutar más de una vez.
-- La web es para una sola lista. Se crea una vez desde el SQL Editor con:
--   select wl_create_list('Mi lista de Navidad', '');
-- y el enlace de admin es <web>/#/e/<owner_token>.
--
-- Cómo funciona la seguridad, sin cuentas de usuario:
--   · Cada lista tiene dos claves largas y aleatorias:
--       owner_token → enlace de edición (solo para el dueño)
--       share_token → enlace para la familia (solo lectura + reservar)
--   · Las tablas tienen RLS activado y ninguna política: nadie las lee directamente.
--   · Todo pasa por las funciones wl_*, que comprueban la clave.
--   · wl_owner_get nunca devuelve las reservas, así el dueño no ve la sorpresa.

-- ---------- Tablas ----------

create table if not exists public.lists (
  id          uuid primary key default gen_random_uuid(),
  title       text not null default 'Mi lista de Navidad' check (char_length(title) <= 80),
  owner_name  text not null default '' check (char_length(owner_name) <= 40),
  owner_token text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  share_token text not null unique default replace(gen_random_uuid()::text, '-', ''),
  created_at  timestamptz not null default now()
);

create table if not exists public.gifts (
  id         uuid primary key default gen_random_uuid(),
  list_id    uuid not null references public.lists(id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 120),
  note       text not null default '' check (char_length(note) <= 300),
  url        text not null default '' check (char_length(url) <= 1000),
  price      text not null default '' check (char_length(price) <= 30),
  created_at timestamptz not null default now()
);
create index if not exists gifts_list_idx on public.gifts(list_id);

create table if not exists public.claims (
  gift_id      uuid primary key references public.gifts(id) on delete cascade,
  claimer_name text not null check (char_length(claimer_name) between 1 and 40),
  claim_key    text not null default replace(gen_random_uuid()::text, '-', ''),
  created_at   timestamptz not null default now()
);

alter table public.lists  enable row level security;
alter table public.gifts  enable row level security;
alter table public.claims enable row level security;
revoke all on public.lists, public.gifts, public.claims from anon, authenticated;

-- ---------- Funciones del dueño ----------

create or replace function public.wl_gift_json(g public.gifts)
returns json language sql immutable set search_path = public as $$
  select json_build_object('id', g.id, 'name', g.name, 'note', g.note, 'url', g.url, 'price', g.price)
$$;

create or replace function public.wl_create_list(p_title text, p_owner_name text)
returns json language plpgsql security definer set search_path = public as $$
declare r public.lists;
begin
  insert into public.lists (title, owner_name)
  values (coalesce(nullif(trim(p_title), ''), 'Mi lista de Navidad'), coalesce(trim(p_owner_name), ''))
  returning * into r;
  return json_build_object('owner_token', r.owner_token, 'share_token', r.share_token);
end $$;

create or replace function public.wl_owner_get(p_owner_token text)
returns json language plpgsql stable security definer set search_path = public as $$
declare l public.lists;
begin
  select * into l from public.lists where owner_token = p_owner_token;
  if not found then raise exception 'not_found'; end if;
  return json_build_object(
    'title', l.title,
    'owner_name', l.owner_name,
    'share_token', l.share_token,
    'gifts', coalesce((
      select json_agg(public.wl_gift_json(g) order by g.created_at)
      from public.gifts g where g.list_id = l.id
    ), '[]'::json)
  );
end $$;

create or replace function public.wl_owner_save_gift(
  p_owner_token text, p_id uuid, p_name text, p_note text, p_url text, p_price text)
returns json language plpgsql security definer set search_path = public as $$
declare l_id uuid; g public.gifts;
begin
  select id into l_id from public.lists where owner_token = p_owner_token;
  if l_id is null then raise exception 'not_found'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'invalid'; end if;

  if p_id is null then
    if (select count(*) from public.gifts where list_id = l_id) >= 100 then
      raise exception 'too_many';
    end if;
    insert into public.gifts (list_id, name, note, url, price)
    values (l_id, trim(p_name), coalesce(trim(p_note), ''), coalesce(trim(p_url), ''), coalesce(trim(p_price), ''))
    returning * into g;
  else
    update public.gifts
       set name = trim(p_name), note = coalesce(trim(p_note), ''),
           url = coalesce(trim(p_url), ''), price = coalesce(trim(p_price), '')
     where id = p_id and list_id = l_id
    returning * into g;
    if not found then raise exception 'not_found'; end if;
  end if;
  return public.wl_gift_json(g);
end $$;

create or replace function public.wl_owner_delete_gift(p_owner_token text, p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from public.gifts g
   using public.lists l
   where g.id = p_id and g.list_id = l.id and l.owner_token = p_owner_token;
end $$;

create or replace function public.wl_owner_rename(p_owner_token text, p_title text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.lists
     set title = coalesce(nullif(trim(p_title), ''), 'Mi lista de Navidad')
   where owner_token = p_owner_token;
  if not found then raise exception 'not_found'; end if;
end $$;

-- ---------- Funciones de la familia ----------

create or replace function public.wl_family_get(p_share_token text)
returns json language plpgsql stable security definer set search_path = public as $$
declare l public.lists;
begin
  select * into l from public.lists where share_token = p_share_token;
  if not found then raise exception 'not_found'; end if;
  return json_build_object(
    'title', l.title,
    'owner_name', l.owner_name,
    'gifts', coalesce((
      select json_agg(
        (public.wl_gift_json(g)::jsonb
          || jsonb_build_object('claimed', c.gift_id is not null, 'claimer_name', c.claimer_name))::json
        order by g.created_at)
      from public.gifts g
      left join public.claims c on c.gift_id = g.id
      where g.list_id = l.id
    ), '[]'::json)
  );
end $$;

create or replace function public.wl_family_claim(p_share_token text, p_gift_id uuid, p_name text)
returns text language plpgsql security definer set search_path = public as $$
declare k text;
begin
  if coalesce(trim(p_name), '') = '' then raise exception 'invalid'; end if;
  if not exists (
    select 1 from public.gifts g join public.lists l on l.id = g.list_id
     where g.id = p_gift_id and l.share_token = p_share_token
  ) then raise exception 'not_found'; end if;

  insert into public.claims (gift_id, claimer_name)
  values (p_gift_id, trim(p_name))
  on conflict (gift_id) do nothing
  returning claim_key into k;

  if k is null then raise exception 'already_claimed'; end if;
  return k;
end $$;

create or replace function public.wl_family_unclaim(p_share_token text, p_gift_id uuid, p_claim_key text)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from public.claims c
   using public.gifts g, public.lists l
   where c.gift_id = p_gift_id and c.claim_key = p_claim_key
     and g.id = c.gift_id and l.id = g.list_id and l.share_token = p_share_token;
end $$;

-- ---------- Permisos: solo las funciones son públicas ----------

revoke execute on function public.wl_gift_json(public.gifts)                              from public, anon, authenticated;
revoke execute on function public.wl_create_list(text, text)                               from public, anon, authenticated;
revoke execute on function public.wl_owner_get(text)                                       from public;
revoke execute on function public.wl_owner_save_gift(text, uuid, text, text, text, text)   from public;
revoke execute on function public.wl_owner_delete_gift(text, uuid)                         from public;
revoke execute on function public.wl_owner_rename(text, text)                              from public;
revoke execute on function public.wl_family_get(text)                                      from public;
revoke execute on function public.wl_family_claim(text, uuid, text)                        from public;
revoke execute on function public.wl_family_unclaim(text, uuid, text)                      from public;

grant execute on function public.wl_owner_get(text)                                       to anon, authenticated;
grant execute on function public.wl_owner_save_gift(text, uuid, text, text, text, text)   to anon, authenticated;
grant execute on function public.wl_owner_delete_gift(text, uuid)                         to anon, authenticated;
grant execute on function public.wl_owner_rename(text, text)                              to anon, authenticated;
grant execute on function public.wl_family_get(text)                                      to anon, authenticated;
grant execute on function public.wl_family_claim(text, uuid, text)                        to anon, authenticated;
grant execute on function public.wl_family_unclaim(text, uuid, text)                      to anon, authenticated;

-- Satisfactory Planner: Datenbankschema für Supabase
-- Einmalig im Supabase-Dashboard unter "SQL Editor" ausführen.

-- Welten (= ein Spielstand / eine gemeinsame Planung)
create table if not exists public.worlds (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_by uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- Mitglieder mit Rolle
create table if not exists public.world_members (
  world_id uuid not null references public.worlds(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'editor', 'viewer')),
  display_name text,
  primary key (world_id, user_id)
);

-- Einladungscodes
create table if not exists public.world_invites (
  code text primary key default substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
  world_id uuid not null references public.worlds(id) on delete cascade,
  role text not null check (role in ('editor', 'viewer')),
  created_at timestamptz not null default now()
);

-- Alle Planungsobjekte (Fabriken, Maschinen, Verbindungen, Linien, Einstellungen)
create table if not exists public.entities (
  world_id uuid not null references public.worlds(id) on delete cascade,
  id text not null,
  type text not null,
  data jsonb not null,
  updated_at bigint not null,
  updated_by uuid default auth.uid(),
  deleted boolean not null default false,
  primary key (world_id, id)
);
create index if not exists entities_world_idx on public.entities(world_id) where not deleted;
alter table public.entities replica identity full;

-- Ältere Änderungen dürfen neuere nicht überschreiben (Last-Writer-Wins)
create or replace function public.entities_lww() returns trigger language plpgsql as $$
begin
  if new.updated_at < old.updated_at then
    return null;
  end if;
  return new;
end $$;
drop trigger if exists entities_lww on public.entities;
create trigger entities_lww before update on public.entities for each row execute function public.entities_lww();

-- Hilfsfunktionen für Rechte
create or replace function public.world_role(w uuid) returns text
language sql stable security definer set search_path = public as $$
  select role from public.world_members where world_id = w and user_id = auth.uid()
$$;

alter table public.worlds enable row level security;
alter table public.world_members enable row level security;
alter table public.world_invites enable row level security;
alter table public.entities enable row level security;

drop policy if exists worlds_select on public.worlds;
create policy worlds_select on public.worlds for select using (public.world_role(id) is not null);
drop policy if exists worlds_update on public.worlds;
create policy worlds_update on public.worlds for update using (public.world_role(id) = 'owner');
drop policy if exists worlds_delete on public.worlds;
create policy worlds_delete on public.worlds for delete using (public.world_role(id) = 'owner');

drop policy if exists members_select on public.world_members;
create policy members_select on public.world_members for select using (public.world_role(world_id) is not null);
drop policy if exists members_owner on public.world_members;
create policy members_owner on public.world_members for all using (public.world_role(world_id) = 'owner');
drop policy if exists members_self_name on public.world_members;
create policy members_self_name on public.world_members for update using (user_id = auth.uid()) with check (user_id = auth.uid() and role = public.world_role(world_id));

drop policy if exists invites_owner on public.world_invites;
create policy invites_owner on public.world_invites for all using (public.world_role(world_id) = 'owner') with check (public.world_role(world_id) = 'owner');

drop policy if exists entities_select on public.entities;
create policy entities_select on public.entities for select using (public.world_role(world_id) is not null);
drop policy if exists entities_insert on public.entities;
create policy entities_insert on public.entities for insert with check (public.world_role(world_id) in ('owner', 'editor'));
drop policy if exists entities_update on public.entities;
create policy entities_update on public.entities for update using (public.world_role(world_id) in ('owner', 'editor'));

-- Welt anlegen (Ersteller wird Besitzer)
create or replace function public.create_world(world_name text, member_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare w uuid;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  insert into public.worlds(name, created_by) values (world_name, auth.uid()) returning id into w;
  insert into public.world_members(world_id, user_id, role, display_name) values (w, auth.uid(), 'owner', member_name);
  return w;
end $$;

-- Mit Einladungscode beitreten
create or replace function public.join_world(invite_code text, member_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare inv public.world_invites;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select * into inv from public.world_invites where code = invite_code;
  if not found then raise exception 'invalid code'; end if;
  insert into public.world_members(world_id, user_id, role, display_name)
    values (inv.world_id, auth.uid(), inv.role, member_name)
    on conflict (world_id, user_id) do nothing;
  return inv.world_id;
end $$;

-- Rechte für eingeloggte Nutzer (neuere Supabase-Projekte vergeben diese nicht mehr automatisch).
-- Kann gefahrlos mehrfach ausgeführt werden. Was jemand sehen/ändern darf, regelt weiterhin die Row Level Security.
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.worlds, public.world_members, public.world_invites, public.entities to authenticated;
grant execute on function public.world_role(uuid) to authenticated;
grant execute on function public.create_world(text, text) to authenticated;
grant execute on function public.join_world(text, text) to authenticated;
-- Einladungscodes ohne Erweiterung erzeugen
alter table public.world_invites alter column code set default substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);

-- Echtzeit aktivieren
do $$ begin
  alter publication supabase_realtime add table public.entities;
exception when duplicate_object then null; end $$;

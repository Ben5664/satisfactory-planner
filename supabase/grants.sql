-- Rechte für eingeloggte Nutzer (neuere Supabase-Projekte vergeben diese nicht mehr automatisch).
-- Kann gefahrlos mehrfach ausgeführt werden. Was jemand sehen/ändern darf, regelt weiterhin die Row Level Security.
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.worlds, public.world_members, public.world_invites, public.entities to authenticated;
grant execute on function public.world_role(uuid) to authenticated;
grant execute on function public.create_world(text, text) to authenticated;
grant execute on function public.join_world(text, text) to authenticated;
-- Einladungscodes ohne Erweiterung erzeugen
alter table public.world_invites alter column code set default substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);

-- Custom SQL migration of @deeppull/backend (docs/adr/0024-hybrid-supabase.md): what the
-- Drizzle schema cannot express. Table privileges, the keep-alive function, and realtime.

-- Privileges. Supabase grants every privilege on new public tables to anon and authenticated
-- by default and relies on row level security
-- (https://supabase.com/docs/guides/database/postgres/row-level-security). TRUNCATE is not
-- covered by row level security, so the grants are narrowed to what the policies allow.
revoke all on table
  public.game_events,
  public.index_cursor,
  public.player_prefs,
  public.sealed_cache,
  public.heartbeat
from public, anon, authenticated;
--> statement-breakpoint
grant select on table public.game_events, public.index_cursor to anon, authenticated;
--> statement-breakpoint
grant select, insert, update, delete on table public.player_prefs, public.sealed_cache
to authenticated;
--> statement-breakpoint
grant all on table
  public.game_events,
  public.index_cursor,
  public.player_prefs,
  public.sealed_cache,
  public.heartbeat
to service_role;
--> statement-breakpoint

-- public.touch_heartbeat(): the keep-alive (apps/web/api/keepalive.ts calls it once a day
-- through the Data API with the publishable key). It only writes the single heartbeat row, and
-- returns nothing, so an anonymous caller learns nothing.
create or replace function public.touch_heartbeat()
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  insert into public.heartbeat (id, touched_at)
  values (1, now())
  on conflict (id) do update set touched_at = excluded.touched_at;
$$;
--> statement-breakpoint
comment on function public.touch_heartbeat() is
  'Keep-alive: bumps the single heartbeat row. Callable by anon. ADR 0024.';
--> statement-breakpoint
revoke all on function public.touch_heartbeat() from public, anon, authenticated;
--> statement-breakpoint
grant execute on function public.touch_heartbeat() to anon, authenticated, service_role;
--> statement-breakpoint

-- Realtime: clients subscribe to inserts of game_events
-- (https://supabase.com/docs/guides/realtime/postgres-changes). Every Supabase project has the
-- supabase_realtime publication; the block is idempotent so the migration can run again.
do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    raise notice 'The supabase_realtime publication is missing: realtime presence stays off.';
  elsif not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'game_events'
  ) then
    alter publication supabase_realtime add table public.game_events;
  end if;
end
$$;

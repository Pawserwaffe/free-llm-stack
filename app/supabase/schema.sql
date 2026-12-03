-- Free LLM Stack accounts: run this once in the Supabase SQL editor.
--
-- The app only ever stores encrypted blobs here. Each row is one chat, one
-- AI Judge run, one shared-context handoff or the preferences, encrypted on
-- the user's PC with a key derived from their sync passphrase. Item ids are
-- keyed hashes, so not even chat ids are visible. API keys are never synced.

create table if not exists public.sync_items (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  kind       text        not null check (kind in ('chats', 'judge', 'prefs', 'context')),
  item_id    text        not null check (length(item_id) between 8 and 64),
  blob       text        not null check (length(blob) <= 4000000),
  deleted    boolean     not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, kind, item_id)
);
create index if not exists sync_items_user_updated on public.sync_items (user_id, updated_at);

-- The server sets the time, so a PC with a wrong clock can't hide changes.
create or replace function public.sync_items_touch() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists sync_items_touch on public.sync_items;
create trigger sync_items_touch before insert or update on public.sync_items
  for each row execute function public.sync_items_touch();

-- Salt for the passphrase, and a small encrypted value used to check it.
create table if not exists public.sync_keys (
  user_id    uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  salt       text not null,
  check_blob text not null,
  created_at timestamptz not null default now()
);

alter table public.sync_items enable row level security;
alter table public.sync_keys  enable row level security;

drop policy if exists "own items" on public.sync_items;
create policy "own items" on public.sync_items for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "own key" on public.sync_keys;
create policy "own key" on public.sync_keys for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select, insert, update, delete on public.sync_items to authenticated;
grant select, insert, update, delete on public.sync_keys  to authenticated;

-- "Delete my account" in the app: removes the user and, by cascade, all their rows.
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = public, auth as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  delete from auth.users where id = auth.uid();
end $$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

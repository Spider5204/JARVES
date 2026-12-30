-- WorkVault Supabase setup
-- Run this entire file in Supabase Dashboard -> SQL Editor -> New query.
-- All data and files are private and scoped to the authenticated user.

create extension if not exists pgcrypto;

create table if not exists public.workvault_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  parent_id uuid null,
  name text not null check (char_length(btrim(name)) between 1 and 255),
  kind text not null check (kind in ('folder', 'document', 'spreadsheet', 'file')),
  content text,
  storage_path text,
  mime_type text,
  size_bytes bigint,
  favorite boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint workvault_items_id_user_unique unique (id, user_id),
  constraint workvault_items_parent_same_user_fk
    foreign key (parent_id, user_id)
    references public.workvault_items (id, user_id)
    on delete restrict,
  constraint workvault_file_path_check
    check (
      (kind = 'file' and storage_path is not null)
      or (kind <> 'file' and storage_path is null)
    )
);

create index if not exists workvault_items_user_parent_idx
  on public.workvault_items (user_id, parent_id);
create index if not exists workvault_items_user_updated_idx
  on public.workvault_items (user_id, updated_at desc);
create index if not exists workvault_items_user_favorite_idx
  on public.workvault_items (user_id, favorite)
  where favorite = true;

alter table public.workvault_items enable row level security;

drop policy if exists "WorkVault users manage their own rows" on public.workvault_items;
create policy "WorkVault users manage their own rows"
  on public.workvault_items
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

grant select, insert, update, delete on public.workvault_items to authenticated;
revoke all on public.workvault_items from anon;

create or replace function public.workvault_set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = pg_catalog.now();
  return new;
end;
$$;

drop trigger if exists workvault_items_set_updated_at on public.workvault_items;
create trigger workvault_items_set_updated_at
  before update on public.workvault_items
  for each row execute function public.workvault_set_updated_at();

-- Private bucket. File objects are stored under: <auth-user-uuid>/<random-id>/<filename>.
insert into storage.buckets (id, name, public, file_size_limit)
values ('workvault-files', 'workvault-files', false, 104857600)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit;

drop policy if exists "WorkVault users access their own storage objects" on storage.objects;
create policy "WorkVault users access their own storage objects"
  on storage.objects
  for all
  to authenticated
  using (
    bucket_id = 'workvault-files'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  )
  with check (
    bucket_id = 'workvault-files'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

-- Verify after running:
-- select tablename, rowsecurity
-- from pg_tables
-- where schemaname = 'public' and tablename = 'workvault_items';
-- select id, name, public from storage.buckets where id = 'workvault-files';

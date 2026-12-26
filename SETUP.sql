-- =============================================================================
-- LegalCaseleaf AI — Fresh Supabase PostgreSQL + pgvector Schema (SETUP.sql)
-- =============================================================================
-- Run this once in the Supabase SQL Editor on a fresh project.
-- Enforces strict per-case membership isolation using Row Level Security (RLS),
-- private Storage buckets, pgvector semantic search, and full-text search.
-- =============================================================================

-- Enables pgvector (768-dim embeddings from gemini-embedding-2) and HNSW cosine index.
create extension if not exists "pgcrypto";
create extension if not exists "vector";

-- 2. User Profiles (mirrors auth.users)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text not null default '',
  role_label text not null default 'Advocate',
  preferred_language text not null default 'en' check (preferred_language in ('en', 'hi', 'hinglish')),
  selected_model text not null default 'gemini-helium',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy "profiles_select_own"
  on public.profiles for select
  using (auth.uid() = id);

create policy "profiles_update_own"
  on public.profiles for update
  using (auth.uid() = id)
  with check (auth.uid() = id);

create policy "profiles_insert_own"
  on public.profiles for insert
  with check (auth.uid() = id);

-- Trigger to auto-create profile on signup
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'full_name', '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 3. Legal Cases (Matters) & Memberships
create table if not exists public.cases (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  matter_number text not null default '',
  jurisdiction text not null default 'India — Commercial / Civil',
  court_or_forum text not null default '',
  description text not null default '',
  date_from date,
  date_to date,
  is_sample boolean not null default false,
  archived boolean not null default false,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.case_members (
  case_id uuid not null references public.cases(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'editor', 'viewer', 'member')),
  created_at timestamptz not null default now(),
  primary key (case_id, user_id)
);

-- Security-definer helper avoids RLS recursion
create or replace function public.is_case_member(target_case_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.case_members cm
    where cm.case_id = target_case_id
      and cm.user_id = auth.uid()
  );
$$;

create or replace function public.is_case_owner(target_case_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.case_members cm
    where cm.case_id = target_case_id
      and cm.user_id = auth.uid()
      and cm.role in ('owner', 'editor')
  );
$$;

alter table public.cases enable row level security;
alter table public.case_members enable row level security;

create policy "cases_select_member"
  on public.cases for select
  using (public.is_case_member(id));

create policy "cases_insert_authenticated"
  on public.cases for insert
  with check (auth.uid() = created_by);

create policy "cases_update_owner"
  on public.cases for update
  using (public.is_case_owner(id))
  with check (public.is_case_owner(id));

create policy "cases_delete_owner"
  on public.cases for delete
  using (exists (
    select 1 from public.case_members cm
    where cm.case_id = id and cm.user_id = auth.uid() and cm.role = 'owner'
  ));

create policy "case_members_select_same_case"
  on public.case_members for select
  using (public.is_case_member(case_id));

create policy "case_members_insert_owner_or_creator"
  on public.case_members for insert
  with check (
    user_id = auth.uid()
    or public.is_case_owner(case_id)
  );

create policy "case_members_delete_owner"
  on public.case_members for delete
  using (
    exists (
      select 1 from public.case_members cm
      where cm.case_id = case_members.case_id
        and cm.user_id = auth.uid()
        and cm.role = 'owner'
    )
  );

-- 4. Collections & Tags
create table if not exists public.collections (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  name text not null,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.collections enable row level security;
create policy "collections_member_all"
  on public.collections for all
  using (public.is_case_member(case_id))
  with check (public.is_case_member(case_id));

-- 5. Sources (Documents, Scanned PDFs, Media, Web Snapshots)
create table if not exists public.sources (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  collection_id uuid references public.collections(id) on delete set null,
  title text not null,
  doc_type text not null default 'case_record'
    check (doc_type in ('agreement', 'legislation', 'judgment', 'case_record', 'correspondence', 'spreadsheet', 'media', 'web_snapshot', 'note')),
  jurisdiction text not null default 'India',
  effective_date date,
  filename text not null,
  mime_type text not null,
  byte_size bigint not null default 0,
  sha256 text not null,
  storage_path text,
  tags text[] not null default '{}',
  status text not null default 'queued'
    check (status in ('queued', 'extracting', 'cleaning', 'indexing', 'ready', 'failed', 'disabled')),
  approved boolean not null default true,
  signed_status text not null default 'unknown'
    check (signed_status in ('signed', 'unsigned', 'partially_signed', 'unknown')),
  version integer not null default 1,
  error_message text,
  page_count integer not null default 0,
  uncertain_flags jsonb not null default '[]'::jsonb,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index if not exists idx_sources_case_status on public.sources(case_id, status) where deleted_at is null;
create index if not exists idx_sources_sha256 on public.sources(case_id, sha256) where deleted_at is null;

alter table public.sources enable row level security;
create policy "sources_member_select"
  on public.sources for select
  using (public.is_case_member(case_id) and deleted_at is null);
create policy "sources_member_insert"
  on public.sources for insert
  with check (public.is_case_member(case_id) and created_by = auth.uid());
create policy "sources_member_update"
  on public.sources for update
  using (public.is_case_member(case_id))
  with check (public.is_case_member(case_id));
create policy "sources_member_delete"
  on public.sources for delete
  using (public.is_case_owner(case_id));

-- 6. Source Version History (originals kept separate from cleaned text)
create table if not exists public.source_versions (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.sources(id) on delete cascade,
  case_id uuid not null references public.cases(id) on delete cascade,
  version integer not null,
  storage_path text,
  sha256 text not null,
  change_note text not null default '',
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.source_versions enable row level security;
create policy "source_versions_member_all"
  on public.source_versions for all
  using (public.is_case_member(case_id))
  with check (public.is_case_member(case_id));

-- 7. Source Pages (Native & Vision OCR raw text separated from cleaned text)
create table if not exists public.source_pages (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.sources(id) on delete cascade,
  case_id uuid not null references public.cases(id) on delete cascade,
  page_number integer not null,
  raw_text text not null default '',
  cleaned_text text not null default '',
  ocr_method text not null default 'native' check (ocr_method in ('native', 'gemini_vision', 'manual', 'transcript', 'web_snapshot')),
  quality_score real not null default 1.0,
  coordinates_available boolean not null default false,
  region_boxes jsonb not null default '[]'::jsonb,
  uncertain_items jsonb not null default '[]'::jsonb,
  timestamp_start_sec real,
  timestamp_end_sec real,
  created_at timestamptz not null default now(),
  unique (source_id, page_number)
);

alter table public.source_pages enable row level security;
create policy "source_pages_member_all"
  on public.source_pages for all
  using (public.is_case_member(case_id))
  with check (public.is_case_member(case_id));

-- 8. Evidence Chunks (Clauses, provisos, embeddings + full-text index)
create table if not exists public.evidence_chunks (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.sources(id) on delete cascade,
  case_id uuid not null references public.cases(id) on delete cascade,
  source_version integer not null default 1,
  page_number integer not null default 1,
  clause_label text not null default '',
  char_start integer not null default 0,
  char_end integer not null default 0,
  raw_excerpt text not null,
  cleaned_text text not null,
  doc_type text not null default 'case_record',
  jurisdiction text not null default 'India',
  effective_date date,
  timestamp_start_sec real,
  timestamp_end_sec real,
  embedding vector(768),
  tsv tsvector generated always as (to_tsvector('english', coalesce(clause_label, '') || ' ' || coalesce(cleaned_text, ''))) stored,
  created_at timestamptz not null default now()
);

create index if not exists idx_chunks_case_source on public.evidence_chunks(case_id, source_id);
create index if not exists idx_chunks_tsv on public.evidence_chunks using gin(tsv);
create index if not exists idx_chunks_embedding_hnsw on public.evidence_chunks using hnsw (embedding vector_cosine_ops);

alter table public.evidence_chunks enable row level security;
create policy "evidence_chunks_member_all"
  on public.evidence_chunks for all
  using (public.is_case_member(case_id))
  with check (public.is_case_member(case_id));

-- 9. Persistent Resumable Ingestion Jobs
create table if not exists public.ingestion_jobs (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  source_id uuid not null references public.sources(id) on delete cascade,
  stage text not null default 'queued'
    check (stage in ('queued', 'extracting', 'cleaning', 'indexing', 'ready', 'failed')),
  progress integer not null default 0 check (progress between 0 and 100),
  attempts integer not null default 0,
  max_attempts integer not null default 3,
  cursor_page integer not null default 0,
  total_pages integer not null default 0,
  last_error text,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

alter table public.ingestion_jobs enable row level security;
create policy "ingestion_jobs_member_all"
  on public.ingestion_jobs for all
  using (public.is_case_member(case_id))
  with check (public.is_case_member(case_id));

-- 10. Website Sources (Authorised public URLs & sitemaps with approval)
create table if not exists public.web_sources (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  source_id uuid references public.sources(id) on delete set null,
  url text not null,
  sitemap_url text,
  title text not null,
  approved boolean not null default false,
  refresh_schedule text not null default 'manual' check (refresh_schedule in ('manual', 'daily', 'weekly')),
  last_fetched_at timestamptz,
  last_sha256 text,
  previous_snapshot text,
  current_snapshot text,
  diff_summary text,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.web_sources enable row level security;
create policy "web_sources_member_all"
  on public.web_sources for all
  using (public.is_case_member(case_id))
  with check (public.is_case_member(case_id));

-- 11. Chat Threads, Messages, Saved Answers & Custom Templates
create table if not exists public.chat_threads (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  title text not null default 'New Legal Research',
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.chat_threads enable row level security;
create policy "chat_threads_member_all"
  on public.chat_threads for all
  using (public.is_case_member(case_id))
  with check (public.is_case_member(case_id));

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.chat_threads(id) on delete cascade,
  case_id uuid not null references public.cases(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  language text not null default 'en',
  tool_mode text not null default 'general',
  selected_source_ids uuid[] not null default '{}',
  claims jsonb not null default '[]'::jsonb,
  citations jsonb not null default '[]'::jsonb,
  gaps jsonb not null default '[]'::jsonb,
  engine_used text not null default 'gemini',
  model_used text,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.chat_messages enable row level security;
create policy "chat_messages_member_all"
  on public.chat_messages for all
  using (public.is_case_member(case_id))
  with check (public.is_case_member(case_id));

create table if not exists public.saved_answers (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  message_id uuid references public.chat_messages(id) on delete set null,
  title text not null,
  content text not null,
  citations jsonb not null default '[]'::jsonb,
  tags text[] not null default '{}',
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.saved_answers enable row level security;
create policy "saved_answers_member_all"
  on public.saved_answers for all
  using (public.is_case_member(case_id))
  with check (public.is_case_member(case_id));

create table if not exists public.research_templates (
  id uuid primary key default gen_random_uuid(),
  case_id uuid references public.cases(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  description text not null default '',
  prompt_template text not null,
  tool_mode text not null default 'general',
  created_at timestamptz not null default now()
);

alter table public.research_templates enable row level security;
create policy "research_templates_select"
  on public.research_templates for select
  using (owner_id = auth.uid() or (case_id is not null and public.is_case_member(case_id)));
create policy "research_templates_modify"
  on public.research_templates for all
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

-- 12. Hybrid Retrieval RPC Function (permission + matter + source + date filtered)
create or replace function public.match_evidence(
  p_case_id uuid,
  p_query_text text,
  p_query_embedding vector(768) default null,
  p_source_ids uuid[] default null,
  p_jurisdiction text default null,
  p_date_from date default null,
  p_date_to date default null,
  p_limit integer default 12
)
returns table (
  chunk_id uuid,
  source_id uuid,
  source_title text,
  source_version integer,
  page_number integer,
  clause_label text,
  cleaned_text text,
  raw_excerpt text,
  doc_type text,
  semantic_score real,
  keyword_score real,
  combined_score real
)
language sql
stable
security definer
set search_path = public
as $$
  with allowed as (
    select 1 where public.is_case_member(p_case_id)
  ),
  scored as (
    select
      c.id as chunk_id,
      c.source_id,
      s.title as source_title,
      c.source_version,
      c.page_number,
      c.clause_label,
      c.cleaned_text,
      c.raw_excerpt,
      c.doc_type,
      case
        when p_query_embedding is not null and c.embedding is not null
          then (1 - (c.embedding <=> p_query_embedding))::real
        else 0::real
      end as semantic_score,
      case
        when coalesce(trim(p_query_text), '') <> ''
          then ts_rank_cd(c.tsv, websearch_to_tsquery('english', p_query_text))::real
        else 0::real
      end as keyword_score
    from public.evidence_chunks c
    join public.sources s on s.id = c.source_id
    where exists (select 1 from allowed)
      and c.case_id = p_case_id
      and s.deleted_at is null
      and s.status = 'ready'
      and s.approved = true
      and (p_source_ids is null or cardinality(p_source_ids) = 0 or c.source_id = any(p_source_ids))
      and (p_jurisdiction is null or c.jurisdiction ilike '%' || p_jurisdiction || '%')
      and (p_date_from is null or c.effective_date is null or c.effective_date >= p_date_from)
      and (p_date_to is null or c.effective_date is null or c.effective_date <= p_date_to)
  )
  select
    chunk_id,
    source_id,
    source_title,
    source_version,
    page_number,
    clause_label,
    cleaned_text,
    raw_excerpt,
    doc_type,
    semantic_score,
    keyword_score,
    (semantic_score * 0.65 + least(keyword_score, 1.0) * 0.35)::real as combined_score
  from scored
  order by combined_score desc
  limit greatest(1, least(p_limit, 40));
$$;

-- 13. Private Storage Buckets & Policies
insert into storage.buckets (id, name, public)
values ('legal-sources', 'legal-sources', false)
on conflict (id) do nothing;

insert into storage.buckets (id, name, public)
values ('legal-exports', 'legal-exports', false)
on conflict (id) do nothing;

-- Storage objects are prefixed with "<case_id>/<source_id>/filename"
create policy "legal_sources_select_member"
  on storage.objects for select
  using (
    bucket_id = 'legal-sources'
    and public.is_case_member((storage.foldername(name))[1]::uuid)
  );

create policy "legal_sources_insert_member"
  on storage.objects for insert
  with check (
    bucket_id = 'legal-sources'
    and public.is_case_member((storage.foldername(name))[1]::uuid)
  );

create policy "legal_sources_delete_owner"
  on storage.objects for delete
  using (
    bucket_id = 'legal-sources'
    and public.is_case_owner((storage.foldername(name))[1]::uuid)
  );

create policy "legal_exports_select_member"
  on storage.objects for select
  using (
    bucket_id = 'legal-exports'
    and public.is_case_member((storage.foldername(name))[1]::uuid)
  );

create policy "legal_exports_insert_member"
  on storage.objects for insert
  with check (
    bucket_id = 'legal-exports'
    and public.is_case_member((storage.foldername(name))[1]::uuid)
  );

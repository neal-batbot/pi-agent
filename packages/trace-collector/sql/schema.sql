create table if not exists threads (
  id text primary key,
  source_agent text not null,
  capture_mode text not null check (capture_mode in ('imported','wrapped','observed')),
  title text,
  user_goal text,
  cwd text,
  git_branch text,
  git_sha text,
  started_at timestamptz not null,
  ended_at timestamptz,
  thinking_available text not null check (thinking_available in ('available','protected','unavailable')),
  memory_available text not null check (memory_available in ('available','metadata_only','unavailable')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists raw_events (
  id text primary key,
  thread_id text not null references threads(id) on delete cascade,
  seq bigint not null,
  event_type text not null,
  payload jsonb not null,
  created_at timestamptz not null,
  unique(thread_id, seq)
);
create index if not exists idx_raw_events_thread_seq on raw_events(thread_id, seq);
create index if not exists idx_raw_events_type on raw_events(event_type);

create table if not exists steps (
  id text primary key,
  thread_id text not null references threads(id) on delete cascade,
  step_index integer not null,
  observation jsonb not null,
  thinking_raw text,
  thinking_summary text,
  action_type text not null,
  action_name text not null,
  action_args jsonb not null default '{}'::jsonb,
  result jsonb not null default '{}'::jsonb,
  verification jsonb not null default '{}'::jsonb,
  status text not null default 'observed',
  created_at timestamptz not null default now(),
  unique(thread_id, step_index)
);
create index if not exists idx_steps_thread_index on steps(thread_id, step_index);

create table if not exists tool_calls (
  id text primary key,
  thread_id text not null references threads(id) on delete cascade,
  step_id text references steps(id) on delete set null,
  tool_name text not null,
  args jsonb not null default '{}'::jsonb,
  started_at timestamptz not null,
  finished_at timestamptz,
  exit_code integer,
  is_error boolean not null default false
);
create index if not exists idx_tool_calls_thread on tool_calls(thread_id, started_at);

create table if not exists file_changes (
  id text primary key,
  thread_id text not null references threads(id) on delete cascade,
  step_id text references steps(id) on delete set null,
  path text not null,
  op text not null,
  before_hash text,
  after_hash text,
  patch_text text
);
create index if not exists idx_file_changes_thread on file_changes(thread_id);

create table if not exists memories (
  id text primary key,
  thread_id text not null references threads(id) on delete cascade,
  memory_type text not null check (memory_type in ('thread_summary','episodic','preference','project','open_loop')),
  scope text not null default 'thread',
  content_raw text not null,
  content_summary text,
  source_step_id text references steps(id) on delete set null,
  memory_observed boolean not null default false,
  memory_inferred boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_memories_thread on memories(thread_id, created_at);

create table if not exists memory_accesses (
  id text primary key,
  thread_id text not null references threads(id) on delete cascade,
  step_id text references steps(id) on delete set null,
  memory_id text references memories(id) on delete set null,
  access_type text not null check (access_type in ('read','write','update','dismiss')),
  reason text,
  used_in_context boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists outcomes (
  thread_id text primary key references threads(id) on delete cascade,
  task_success text not null check (task_success in ('success','partial','fail','unknown')),
  user_acceptance text not null default 'unknown',
  final_summary text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

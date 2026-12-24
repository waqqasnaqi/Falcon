-- Access ---------------------------------------------------------------------
create table workspace_setting (
  only_row boolean primary key default true check (only_row),
  time_zone text not null default 'Asia/Dubai',
  fiscal_start_month int not null default 4 check (fiscal_start_month between 1 and 12)
);
insert into workspace_setting default values;

create table user_account (
  id uuid primary key default gen_random_uuid(),
  username text not null,
  password_hash text not null,
  super_admin boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index user_account_username on user_account (lower(username));

create table session (
  token_hash text primary key,
  user_id uuid not null references user_account on delete cascade,
  expires_at timestamptz not null
);
create index session_by_user on session (user_id);

create table sign_in_throttle (
  username text primary key,
  failures int not null default 0,
  locked_until timestamptz
);

create table access_role (id uuid primary key default gen_random_uuid(), name text not null unique);
create table role_capability_level (
  role_id uuid references access_role on delete cascade, capability text, level text not null check (level in ('none','read','write')),
  primary key (role_id, capability));
create table role_page_level (
  role_id uuid references access_role on delete cascade, page text, level text not null check (level in ('none','read','write')),
  primary key (role_id, page));
create table role_permission (role_id uuid references access_role on delete cascade, permission text, primary key (role_id, permission));
create table access_group (id uuid primary key default gen_random_uuid(), name text not null unique);
create table group_role (
  group_id uuid references access_group on delete cascade, role_id uuid references access_role on delete restrict, primary key (group_id, role_id));
create table group_member (
  group_id uuid references access_group on delete restrict, user_id uuid references user_account on delete cascade, primary key (group_id, user_id));
create index group_member_user on group_member (user_id);

-- Plan -----------------------------------------------------------------------
create table plan (
  id uuid primary key default gen_random_uuid(),
  name text not null, currency text not null,
  start_date date not null, end_date date not null check (end_date >= start_date),
  status text not null default 'Draft' check (status in ('Draft','Active','On Hold','Closed')),
  committed boolean not null default false,
  hours_per_day numeric not null default 8 check (hours_per_day > 0),
  weekend int[] not null default '{6,7}',
  revision int not null default 1,
  created_at timestamptz not null default now()
);
create table plan_holiday (plan_id uuid references plan on delete cascade, date date, name text not null, primary key (plan_id, date));

-- Composite keys below stop a record in one plan from pointing at another plan.
create table role_type (
  id uuid primary key default gen_random_uuid(), plan_id uuid not null references plan on delete cascade,
  name text not null, unique (plan_id, name), unique (plan_id, id));
create table role (
  id uuid primary key default gen_random_uuid(), plan_id uuid not null references plan on delete cascade,
  name text not null, grade int not null check (grade between 5 and 12), type_id uuid not null,
  unique (plan_id, id), unique (plan_id, name, grade, type_id), foreign key (plan_id, type_id) references role_type (plan_id, id));
create table delivery_team (
  id uuid primary key default gen_random_uuid(), plan_id uuid not null references plan on delete cascade,
  name text not null, unique (plan_id, name), unique (plan_id, id));
create table delivery_team_role (
  plan_id uuid not null, team_id uuid not null, role_id uuid not null, quantity numeric not null check (quantity > 0),
  primary key (team_id, role_id),
  foreign key (plan_id, team_id) references delivery_team (plan_id, id) on delete cascade,
  foreign key (plan_id, role_id) references role (plan_id, id));
create table project_line (
  id uuid primary key default gen_random_uuid(), plan_id uuid not null references plan on delete cascade,
  name text not null, workstream text not null, start_date date not null, end_date date not null check (end_date >= start_date),
  status text not null, description text not null default '', archived boolean not null default false,
  created_at timestamptz not null default now(), unique (plan_id, id));
create table line_team (
  id uuid primary key default gen_random_uuid(), plan_id uuid not null, line_id uuid not null, team_id uuid not null,
  allocation numeric not null check (allocation > 0), cost_excluded boolean not null default false,
  foreign key (plan_id, line_id) references project_line (plan_id, id) on delete cascade,
  foreign key (plan_id, team_id) references delivery_team (plan_id, id));
create index line_team_line on line_team (plan_id, line_id);

-- Cost -----------------------------------------------------------------------
create table fx_rate (plan_id uuid references plan on delete cascade, currency text, value numeric not null check (value > 0), primary key (plan_id, currency));
create table rate (
  id uuid primary key default gen_random_uuid(), plan_id uuid not null, role_id uuid not null,
  start_date date not null, amount numeric not null check (amount >= 0), currency text not null,
  unit text not null check (unit in ('hour','day','month','year')),
  unique (role_id, start_date), foreign key (plan_id, role_id) references role (plan_id, id) on delete cascade);
create index rate_plan on rate (plan_id);

-- Audit ----------------------------------------------------------------------
create table audit_entry (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid, username text not null, plan_id uuid, record text not null, record_id uuid, action text not null, changes jsonb not null default '{}'
);
create index audit_entry_plan on audit_entry (plan_id, at desc);
create function refuse_audit_change() returns trigger language plpgsql as $$ begin raise exception 'Audit entries cannot be changed'; end $$;
create trigger audit_append_only before update or delete on audit_entry for each row execute function refuse_audit_change();
create trigger audit_no_truncate before truncate on audit_entry execute function refuse_audit_change();

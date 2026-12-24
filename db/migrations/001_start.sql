-- Falcon keeps everything in one SQLite file. Column types tell apps/server/src/sqlite.ts how to read a value:
--   boolean, json and timestamp become their JavaScript equivalents; decimal_text keeps amounts exact, as text; date is YYYY-MM-DD.
-- new_id() and fold() (lower case in any language) are provided by the app.

-- Access ---------------------------------------------------------------------
create table workspace_setting (
  only_row boolean primary key default 1 check (only_row = 1),
  time_zone text not null default 'Asia/Dubai',
  fiscal_start_month integer not null default 4 check (fiscal_start_month between 1 and 12)
);
insert into workspace_setting default values;

-- One list of worker types for the whole workspace, because people are shared by every plan.
create table worker_type (id text primary key not null default (new_id()), name text not null unique);
insert into worker_type (name) values ('FTE'), ('Flexi'), ('Contract');

-- People are deactivated, never erased, so past plans and versions keep making sense.
create table person (
  id text primary key not null default (new_id()),
  name text not null, type_id text not null references worker_type,
  active boolean not null default 1,
  start_date date, end_date date check (end_date >= start_date),
  employee_id text, employer text not null default '', location text not null default '',
  email text, phone text,
  created_at timestamp not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
create unique index person_employee_id on person (fold(employee_id));
create unique index person_email on person (fold(email));
create index person_name on person (fold(name));

create table user_account (
  id text primary key not null default (new_id()),
  username text not null,
  password_hash text not null,
  super_admin boolean not null default 0,
  active boolean not null default 1,
  person_id text references person,
  created_at timestamp not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
create unique index user_account_username on user_account (fold(username));
create unique index user_account_person on user_account (person_id);

create table session (token_hash text primary key not null, user_id text not null references user_account on delete cascade, expires_at timestamp not null);
create index session_by_user on session (user_id);
create table sign_in_throttle (username text primary key not null, failures integer not null default 0, locked_until timestamp);

create table access_role (id text primary key not null default (new_id()), name text not null unique);
create table role_capability_level (
  role_id text not null references access_role on delete cascade, capability text not null, level text not null check (level in ('none','read','write')),
  primary key (role_id, capability));
create table role_page_level (
  role_id text not null references access_role on delete cascade, page text not null, level text not null check (level in ('none','read','write')),
  primary key (role_id, page));
create table role_permission (role_id text not null references access_role on delete cascade, permission text not null, primary key (role_id, permission));
create table access_group (id text primary key not null default (new_id()), name text not null unique);
create table group_role (
  group_id text not null references access_group on delete cascade, role_id text not null references access_role on delete restrict, primary key (group_id, role_id));
create table group_member (
  group_id text not null references access_group on delete restrict, user_id text not null references user_account on delete cascade, primary key (group_id, user_id));
create index group_member_user on group_member (user_id);

-- Plan -----------------------------------------------------------------------
create table plan (
  id text primary key not null default (new_id()),
  name text not null, currency text not null,
  start_date date not null, end_date date not null check (end_date >= start_date),
  status text not null default 'Draft' check (status in ('Draft','Active','On Hold','Closed')),
  committed boolean not null default 0,
  hours_per_day decimal_text not null default '8' check (cast(hours_per_day as real) > 0),
  weekend json not null default '[6,7]',
  sponsor text not null default '', manager text not null default '', department text not null default '', notes text not null default '',
  revision integer not null default 1,
  created_at timestamp not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
create table plan_holiday (plan_id text not null references plan on delete cascade, date date not null, name text not null, primary key (plan_id, date));

-- Composite keys below stop a record in one plan from pointing at another plan.
create table role (
  id text primary key not null default (new_id()), plan_id text not null references plan on delete cascade,
  name text not null, grade integer not null check (grade between 5 and 12), type_id text not null references worker_type,
  unique (plan_id, id), unique (plan_id, name, grade, type_id));
create table delivery_team (
  id text primary key not null default (new_id()), plan_id text not null references plan on delete cascade,
  name text not null, unique (plan_id, name), unique (plan_id, id));
create table delivery_team_role (
  plan_id text not null, team_id text not null, role_id text not null, quantity decimal_text not null check (cast(quantity as real) > 0),
  primary key (team_id, role_id),
  foreign key (plan_id, team_id) references delivery_team (plan_id, id) on delete cascade,
  foreign key (plan_id, role_id) references role (plan_id, id));
create index delivery_team_role_plan on delivery_team_role (plan_id, role_id);
create table project_line (
  id text primary key not null default (new_id()), plan_id text not null references plan on delete cascade,
  name text not null, workstream text not null, start_date date not null, end_date date not null check (end_date >= start_date),
  status text not null check (status in ('Not Started','Planned','In Progress','At Risk','Complete','Delayed','Cancelled')), description text not null default '', archived boolean not null default 0,
  created_at timestamp not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), unique (plan_id, id));
create table line_team (
  id text primary key not null default (new_id()), plan_id text not null, line_id text not null, team_id text not null,
  allocation decimal_text not null check (cast(allocation as real) > 0), cost_excluded boolean not null default 0,
  foreign key (plan_id, line_id) references project_line (plan_id, id) on delete cascade,
  foreign key (plan_id, team_id) references delivery_team (plan_id, id));
create index line_team_line on line_team (plan_id, line_id);
create index line_team_team on line_team (plan_id, team_id);
create table milestone (
  id text primary key not null default (new_id()), plan_id text not null references plan on delete cascade,
  name text not null, target_date date not null,
  status text not null default 'Planned' check (status in ('Planned','At Risk','Achieved','Missed')),
  owner_id text references person, notes text not null default '', line_id text,
  foreign key (plan_id, line_id) references project_line (plan_id, id) deferrable initially deferred);
create index milestone_plan on milestone (plan_id, target_date);
create index milestone_line on milestone (plan_id, line_id);
create table plan_version (
  id text primary key not null default (new_id()), plan_id text not null references plan on delete cascade,
  name text not null, created_at timestamp not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), created_by text not null,
  revision integer not null, line_count integer not null, snapshot json not null);
create index plan_version_plan on plan_version (plan_id, created_at desc);

-- Resourcing -----------------------------------------------------------------
-- A named person filling a place in a delivery team. Allocation is the share of that person's time, in percent.
create table resource_assignment (
  id text primary key not null default (new_id()), plan_id text not null references plan on delete cascade,
  person_id text not null references person, team_id text not null, role_id text not null,
  start_date date not null, end_date date not null check (end_date >= start_date),
  allocation decimal_text not null check (cast(allocation as real) > 0 and cast(allocation as real) <= 100),
  -- Checked when the save finishes, because editing a team replaces its roles.
  foreign key (plan_id, team_id) references delivery_team (plan_id, id) deferrable initially deferred,
  foreign key (team_id, role_id) references delivery_team_role (team_id, role_id) deferrable initially deferred);
create index resource_assignment_plan on resource_assignment (plan_id, team_id);
create index resource_assignment_place on resource_assignment (team_id, role_id);
create index resource_assignment_person on resource_assignment (person_id);

-- Cost -----------------------------------------------------------------------
create table fx_rate (plan_id text not null references plan on delete cascade, currency text not null, value decimal_text not null check (cast(value as real) > 0), primary key (plan_id, currency));
create table rate (
  id text primary key not null default (new_id()), plan_id text not null, role_id text not null,
  start_date date not null, amount decimal_text not null check (cast(amount as real) >= 0), currency text not null,
  unit text not null check (unit in ('hour','day','month','year')),
  unique (role_id, start_date), foreign key (plan_id, role_id) references role (plan_id, id) on delete cascade);
create index rate_plan on rate (plan_id, role_id);

-- Audit ----------------------------------------------------------------------
create table audit_entry (
  id integer primary key autoincrement,
  at timestamp not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  user_id text, username text not null, plan_id text, record text not null, record_id text, action text not null, label text not null default '', changes json not null default '{}');
create index audit_entry_plan on audit_entry (plan_id, id desc);
create trigger audit_no_update before update on audit_entry begin select raise(abort, 'Audit entries cannot be changed'); end;
create trigger audit_no_delete before delete on audit_entry begin select raise(abort, 'Audit entries cannot be changed'); end;

-- The six starting roles confirmed in the brief, each with a matching group ---
insert into access_role (name) values ('Plan viewer'),('Plan manager'),('Resource manager'),('Finance'),('Team member'),('Capacity manager');
with v(role, capability, level) as (values
  ('Plan viewer','plan','read'),
  ('Plan manager','plan','write'), ('Plan manager','capacity','read'), ('Plan manager','people','read'),
  ('Resource manager','plan','read'), ('Resource manager','capacity','read'), ('Resource manager','people','write'),
  ('Finance','plan','read'),
  ('Team member','capacity','read'),
  ('Capacity manager','capacity','write'), ('Capacity manager','people','write'))
insert into role_capability_level (role_id, capability, level) select r.id, v.capability, v.level from access_role r join v on v.role = r.name;
with v(role, page) as (values
  ('Resource manager','plan.resourcing'), ('Finance','plan.budget'), ('Finance','plan.rates'), ('Team member','capacity.leave'))
insert into role_page_level (role_id, page, level) select r.id, v.page, 'write' from access_role r join v on v.role = r.name;
with v(role, permission) as (values
  ('Plan manager','view-costs'), ('Plan manager','commit-plan'), ('Plan manager','delete-plan'),
  ('Resource manager','view-contacts'), ('Finance','view-costs'),
  ('Capacity manager','manage-others-leave'), ('Capacity manager','manage-pi'), ('Capacity manager','override-capacity'))
insert into role_permission (role_id, permission) select r.id, v.permission from access_role r join v on v.role = r.name;
insert into access_group (name) select name || 's' from access_role where name <> 'Finance';
insert into access_group (name) values ('Finance');
insert into group_role (group_id, role_id) select g.id, r.id from access_group g join access_role r on g.name in (r.name, r.name || 's');

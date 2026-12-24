-- People ---------------------------------------------------------------------
-- One list of worker types for the whole workspace, because people are shared by every plan.
create table worker_type (id uuid primary key default gen_random_uuid(), name text not null unique);
insert into worker_type (name) values ('FTE'), ('Flexi'), ('Contract');
insert into worker_type (name) select distinct name from role_type on conflict do nothing;
alter table role drop constraint role_plan_id_type_id_fkey;
update role set type_id = w.id from role_type t join worker_type w on w.name = t.name where t.id = role.type_id;
alter table role add constraint role_type_id_fkey foreign key (type_id) references worker_type (id);
drop table role_type;

-- People are deactivated, never erased, so past plans and versions keep making sense.
create table person (
  id uuid primary key default gen_random_uuid(),
  name text not null, type_id uuid not null references worker_type,
  active boolean not null default true,
  start_date date, end_date date, check (end_date >= start_date),
  employee_id text, employer text not null default '', location text not null default '',
  email text, phone text,
  created_at timestamptz not null default now()
);
create unique index person_employee_id on person (lower(employee_id));
create unique index person_email on person (lower(email));
create index person_name on person (lower(name));
alter table user_account add column person_id uuid references person;
create unique index user_account_person on user_account (person_id);

insert into role_capability_level (role_id, capability, level)
select r.id, 'people', v.level from access_role r join (values
  ('Plan manager','read'), ('Resource manager','write'), ('Capacity manager','write')
) v(role, level) on v.role = r.name;

-- Plans ----------------------------------------------------------------------
alter table plan
  add column sponsor text not null default '', add column manager text not null default '',
  add column department text not null default '', add column notes text not null default '';

create table milestone (
  id uuid primary key default gen_random_uuid(), plan_id uuid not null references plan on delete cascade,
  name text not null, target_date date not null,
  status text not null default 'Planned' check (status in ('Planned','At Risk','Achieved','Missed')),
  owner_id uuid references person, notes text not null default '', line_id uuid,
  foreign key (plan_id, line_id) references project_line (plan_id, id) on delete set null (line_id)
);
create index milestone_plan on milestone (plan_id, target_date);
create index milestone_line on milestone (plan_id, line_id);

create table plan_version (
  id uuid primary key default gen_random_uuid(), plan_id uuid not null references plan on delete cascade,
  name text not null, created_at timestamptz not null default now(), created_by text not null,
  revision int not null, line_count int not null, snapshot jsonb not null
);
create index plan_version_plan on plan_version (plan_id, created_at desc);

-- Audit ----------------------------------------------------------------------
alter table audit_entry add column label text not null default '';

-- Leave and capacity. Leaves everything already saved as it is.

alter table workspace_setting add column weekend json not null default '[6,7]';
alter table workspace_setting add column sprint_days integer not null default 10 check (sprint_days between 1 and 30);
-- Whether people may add or change their own leave after it has started.
alter table workspace_setting add column past_leave_open boolean not null default 0;

-- Organisation ----------------------------------------------------------------
-- Portfolios hold areas and areas hold teams. A level can be left out, so a team can stand alone.
create table organisation_unit (
  id text primary key not null default (new_id()), kind text not null check (kind in ('portfolio','area','team')),
  name text not null, parent_id text references organisation_unit deferrable initially deferred);
create unique index organisation_unit_name on organisation_unit (kind, fold(name));
create index organisation_unit_parent on organisation_unit (parent_id);

-- Which teams a person is in from a date on. All rows with the same date form one set, which replaces the set before it.
-- A single row without a team means they left every team.
create table team_allocation (
  id text primary key not null default (new_id()), person_id text not null references person, start_date date not null,
  team_id text references organisation_unit, share decimal_text not null check (cast(share as real) > 0 and cast(share as real) <= 100),
  unique (person_id, start_date, team_id));
create index team_allocation_team on team_allocation (team_id);
alter table person add column in_capacity boolean not null default 1;
alter table delivery_team add column organisation_team_id text references organisation_unit;
create index delivery_team_organisation on delivery_team (organisation_team_id);

-- Leave ------------------------------------------------------------------------
create table holiday (date date primary key not null, name text not null);
create table leave_type (id text primary key not null default (new_id()), name text not null, max_days integer not null default 60 check (max_days between 1 and 1100));
create unique index leave_type_name on leave_type (fold(name));
insert into leave_type (name, max_days) values ('Annual leave', 60), ('Sick leave', 60), ('Parental leave', 365), ('Other leave', 60);
create table leave (
  id text primary key not null default (new_id()), person_id text not null references person, type_id text not null references leave_type,
  start_date date not null, end_date date not null check (end_date >= start_date),
  -- Starts at midday on the first day, or ends at midday on the last.
  start_half boolean not null default 0, end_half boolean not null default 0,
  note text not null default '' check (length(note) <= 200),
  check (start_date < end_date or not (start_half and end_half)));
create index leave_person on leave (person_id, start_date);
create index leave_type_used on leave (type_id);

-- PIs and sprints --------------------------------------------------------------
create table pi (
  id text primary key not null default (new_id()), name text not null, description text not null default '',
  start_date date not null, end_date date not null check (end_date >= start_date),
  status text not null default 'Draft' check (status in ('Draft','Active','Closed')),
  active_capacity decimal_text not null default '100' check (cast(active_capacity as real) between 0 and 100));
create unique index pi_name on pi (fold(name));
create unique index pi_one_active on pi (status) where status = 'Active';
create table sprint (
  id text primary key not null default (new_id()), pi_id text not null references pi on delete cascade, name text not null,
  start_date date not null, end_date date not null check (end_date >= start_date),
  active_capacity decimal_text check (cast(active_capacity as real) between 0 and 100));
create index sprint_pi on sprint (pi_id, start_date);
create table sprint_override (
  sprint_id text not null references sprint on delete cascade, person_id text not null references person,
  allocation decimal_text check (cast(allocation as real) between 0 and 100), adjustment decimal_text check (cast(adjustment as real) between -60 and 60),
  reason text not null, primary key (sprint_id, person_id));
create index sprint_override_person on sprint_override (person_id);
-- The daily figures of a closed PI, kept so that later leave or team changes do not alter them.
create table pi_record (pi_id text not null references pi on delete cascade, person_id text not null references person, days json not null, primary key (pi_id, person_id));

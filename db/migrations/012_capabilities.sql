-- What kind of work someone does, such as Development. People and the roles in every plan share this one list.
-- Not to be confused with role_capability_level, which says what a user may open.
create table capability (
  id text primary key not null default (new_id()), name text not null check (length(name) between 1 and 60),
  /* Kept where it is used, but no longer offered. */ retired boolean not null default 0);
create unique index capability_name on capability (fold(name));
insert into capability (name) values ('Development'), ('Quality Assurance'), ('Implementation');
alter table person add column capability_id text references capability;
alter table role add column capability_id text references capability;
create index person_capability on person (capability_id);
create index role_capability on role (capability_id);

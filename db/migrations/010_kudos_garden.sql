-- A thank-you from one person to another. Which island it grows on follows from the teams of the person thanked.
create table kudos (
  id text primary key not null default (new_id()),
  from_id text not null references person, to_id text not null references person,
  kind text not null check (kind in ('thanks', 'kudos', 'shout-out')), note text not null default '',
  at timestamp not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  check (from_id <> to_id));
create index kudos_to on kudos (to_id, at);
create index kudos_from on kudos (from_id, at);

-- Whose islands a role can see or thank. `area` is 'all', 'own' (the area of the person who is signed in) or the id of
-- one area. There is no foreign key, because restoring a backup writes the organisation again and must not take access away.
create table role_area_level (
  role_id text not null references access_role on delete cascade, area text not null, level text not null check (level in ('none','read','write')),
  primary key (role_id, area));
-- What one user gets in one area, whatever their roles say.
create table user_area_level (
  user_id text not null references user_account on delete cascade, area_id text not null, level text not null check (level in ('none','read','write')),
  primary key (user_id, area_id));
-- To start with, people see and thank in their own area. A SuperAdmin opens the others.
insert into role_area_level (role_id, area, level) select id, 'own', 'write' from access_role;

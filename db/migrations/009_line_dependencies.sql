-- A line that starts only after another one ends. A negative gap lets the two overlap.
create table line_dependency (
  id text primary key not null default (new_id()), plan_id text not null references plan on delete cascade,
  line_id text not null, after_id text not null check (after_id <> line_id),
  gap_days integer not null default 0 check (gap_days between -365 and 365),
  unique (line_id, after_id),
  foreign key (plan_id, line_id) references project_line (plan_id, id) on delete cascade,
  foreign key (plan_id, after_id) references project_line (plan_id, id) on delete cascade);
create index line_dependency_after on line_dependency (plan_id, after_id);
create index line_dependency_line on line_dependency (plan_id, line_id);

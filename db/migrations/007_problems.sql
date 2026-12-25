-- Things that went wrong inside Falcon, so that a SuperAdmin hears of them. Repeats are counted on one row.
create table problem (
  id integer primary key autoincrement,
  kind text not null check (kind in ('request', 'browser', 'copy', 'disk', 'stop')),
  key text not null unique,
  title text not null,
  detail text not null default '',
  times integer not null default 1,
  first_at timestamp not null,
  last_at timestamp not null,
  alerted_at timestamp,
  fixed_at timestamp
);
create index problem_last on problem (last_at);

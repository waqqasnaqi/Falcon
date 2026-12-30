-- People can put the lines of a workstream in their own order. Zero for all of them means nobody has, and they are listed by start date.
alter table project_line add column position integer not null default 0;

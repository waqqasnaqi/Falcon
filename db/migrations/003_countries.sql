-- Holidays and weekends by country. Anyone without a country keeps the standard calendar, which is what everyone had before.
create table country (
  id text primary key not null default (new_id()), name text not null,
  weekend json not null default '[6,7]'
);
create unique index country_name on country (fold(name));
alter table person add column country_id text references country;
create index person_country on person (country_id);

-- The same date can now be a holiday in several countries, so a date alone no longer identifies one.
alter table holiday rename to holiday_before;
create table holiday (
  id text primary key not null default (new_id()),
  country_id text references country on delete cascade,
  date date not null, name text not null
);
insert into holiday (date, name) select date, name from holiday_before order by date;
drop table holiday_before;
create unique index holiday_once on holiday (coalesce(country_id, ''), date);

-- Cost groups, costs other than people, one budget per plan, and actuals by month.
create table cost_group (
  id text primary key not null default (new_id()), plan_id text not null references plan on delete cascade,
  name text not null, parent_id text,
  unique (plan_id, id),
  foreign key (plan_id, parent_id) references cost_group (plan_id, id) deferrable initially deferred);
create unique index cost_group_name on cost_group (plan_id, fold(name));
create index cost_group_parent on cost_group (plan_id, parent_id);

-- Lines keep working without a group. A team can count towards a different group from its line.
alter table project_line add column cost_group_id text references cost_group on delete set null deferrable initially deferred;
alter table line_team add column cost_group_id text references cost_group on delete set null deferrable initially deferred;
create index project_line_cost_group on project_line (cost_group_id);
create index line_team_cost_group on line_team (cost_group_id);

create table cost_item (
  id text primary key not null default (new_id()), plan_id text not null, line_id text not null,
  name text not null, amount decimal_text not null check (cast(amount as real) >= 0), currency text not null,
  quantity decimal_text not null default '1' check (cast(quantity as real) > 0),
  unit text not null check (unit in ('month','year','once')),
  yearly_increase decimal_text not null default '0' check (cast(yearly_increase as real) between 0 and 100),
  cost_group_id text references cost_group on delete set null deferrable initially deferred,
  foreign key (plan_id, line_id) references project_line (plan_id, id) on delete cascade deferrable initially deferred);
create index cost_item_line on cost_item (plan_id, line_id);
create index cost_item_cost_group on cost_item (cost_group_id);

create table budget (
  plan_id text primary key not null references plan on delete cascade,
  amount decimal_text not null check (cast(amount as real) > 0), currency text not null);

-- An actual is for a group, or for the whole plan when it names none. With `rest` it covers only the costs there that
-- are in no group below. Amounts keep the currency they were recorded in.
create table actual (
  id text primary key not null default (new_id()), plan_id text not null references plan on delete cascade,
  month text not null check (month glob '[12][0-9][0-9][0-9]-[01][0-9]'),
  cost_group_id text references cost_group deferrable initially deferred, rest boolean not null default 0,
  amount decimal_text not null, currency text not null);
create unique index actual_once on actual (plan_id, coalesce(cost_group_id, ''), rest, month);
create index actual_cost_group on actual (cost_group_id);

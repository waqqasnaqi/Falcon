-- The six starting roles confirmed in the brief, each with a matching group.
insert into access_role (name) values ('Plan viewer'),('Plan manager'),('Resource manager'),('Finance'),('Team member'),('Capacity manager');

insert into role_capability_level (role_id, capability, level)
select r.id, v.capability, v.level from access_role r join (values
  ('Plan viewer','plan','read'),
  ('Plan manager','plan','write'), ('Plan manager','capacity','read'),
  ('Resource manager','plan','read'), ('Resource manager','capacity','read'),
  ('Finance','plan','read'),
  ('Team member','capacity','read'),
  ('Capacity manager','capacity','write')
) v(role, capability, level) on v.role = r.name;

insert into role_page_level (role_id, page, level)
select r.id, v.page, 'write' from access_role r join (values
  ('Resource manager','plan.resourcing'), ('Finance','plan.budget'), ('Finance','plan.rates'), ('Team member','capacity.leave')
) v(role, page) on v.role = r.name;

insert into role_permission (role_id, permission)
select r.id, v.permission from access_role r join (values
  ('Plan manager','view-costs'), ('Plan manager','commit-plan'), ('Plan manager','delete-plan'),
  ('Resource manager','view-contacts'), ('Finance','view-costs'),
  ('Capacity manager','manage-others-leave'), ('Capacity manager','manage-pi'), ('Capacity manager','override-capacity')
) v(role, permission) on v.role = r.name;

insert into access_group (name) select name || 's' from access_role where name <> 'Finance';
insert into access_group (name) values ('Finance');
insert into group_role select g.id, r.id from access_group g join access_role r on g.name in (r.name, r.name || 's');

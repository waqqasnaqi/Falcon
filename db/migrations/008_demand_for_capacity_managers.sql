-- Demand against capacity needs View on the project plan, which the starting Capacity manager role lacked.
-- It adds nothing else in plans, and no costs. A role that someone has already given access to plans stays as it is.
-- Saving a role writes 'none' for what it leaves out, so 'none' does not mean that someone chose it.
insert into role_page_level (role_id, page, level)
select r.id, 'plan.project', 'read' from access_role r
where r.name = 'Capacity manager'
  and not exists (select 1 from role_capability_level c where c.role_id = r.id and c.capability = 'plan' and c.level <> 'none')
  and not exists (select 1 from role_page_level p where p.role_id = r.id and p.page like 'plan.%');

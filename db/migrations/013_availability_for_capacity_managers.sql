-- Availability needs View on Resourcing, which the starting Capacity manager role lacked. With it, that role also sees
-- Resourcing in each plan and Workload, but still no costs, and it can change nothing in plans.
-- It applies only where the role's access to plans is as migration 008 left it. Anything someone changed stays as it is.
insert into role_page_level (role_id, page, level)
select r.id, 'plan.resourcing', 'read' from access_role r
where r.name = 'Capacity manager'
  and not exists (select 1 from role_capability_level c where c.role_id = r.id and c.capability = 'plan' and c.level <> 'none')
  and exists (select 1 from role_page_level p where p.role_id = r.id and p.page = 'plan.project' and p.level = 'read')
  and not exists (select 1 from role_page_level p where p.role_id = r.id and p.page like 'plan.%' and p.page <> 'plan.project');

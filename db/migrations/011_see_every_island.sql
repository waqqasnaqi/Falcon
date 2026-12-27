-- Everyone can see every area's island in the Kudos garden. Where people can thank stays as it was, and so does what
-- was chosen for a single area or a single user.
insert into role_area_level (role_id, area, level) select id, 'all', 'read' from access_role where true on conflict do nothing;
-- The same as every area, so it no longer says anything.
delete from role_area_level where area = 'own' and level = 'read' and role_id in (select role_id from role_area_level where area = 'all' and level = 'read');

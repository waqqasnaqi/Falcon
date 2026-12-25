-- Someone can ask for their personal details to be erased. Their figures stay, under a name that says nothing.
alter table person add column erased boolean not null default 0;

-- History stays closed to changes, with one exception: while a person is being erased, the words of an entry may change.
-- Who did what and when never can. The row in `erasing` exists only inside the save that erases someone.
create table erasing (person_id text primary key not null);
drop trigger audit_no_update;
create trigger audit_no_update before update on audit_entry
when not (exists (select 1 from erasing) and new.id is old.id and new.at is old.at and new.user_id is old.user_id and new.username is old.username
  and new.plan_id is old.plan_id and new.record is old.record and new.record_id is old.record_id and new.action is old.action)
begin select raise(abort, 'Audit entries cannot be changed'); end;

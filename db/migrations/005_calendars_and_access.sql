-- A plan can follow a calendar kept in Capacity, so a holiday is entered once. Plans that exist already keep
-- their own calendar until someone changes it, because a different one would change costs that were agreed.
alter table plan add column own_calendar boolean not null default 1;
-- Used only when the plan does not have its own calendar. Empty means the standard one.
alter table plan add column country_id text references country;
create index plan_country on plan (country_id);

alter table user_account add column last_sign_in timestamp;
create index audit_entry_at on audit_entry (at);

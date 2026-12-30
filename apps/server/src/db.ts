import { Kysely, SqliteDialect, type ColumnType, type Generated, type Transaction } from 'kysely';
import type { Level } from '@falcon/shared';
import { openDatabase } from './sqlite.ts';

// Business dates are plain 'YYYY-MM-DD' text; a JavaScript Date would add a time zone.

type Id = Generated<string>;
type Timestamp = ColumnType<Date, Date | undefined, Date>;
type Numeric = ColumnType<string, string | number, string | number>;
export interface Schema {
  workspace_setting: { only_row: Generated<boolean>; time_zone: Generated<string>; fiscal_start_month: Generated<number>; weekend: Generated<number[]>; sprint_days: Generated<number>; past_leave_open: Generated<boolean> };
  user_account: { id: Id; username: string; password_hash: string; super_admin: Generated<boolean>; active: Generated<boolean>; created_at: Timestamp; person_id: string | null; last_sign_in: Date | null };
  session: { token_hash: string; user_id: string; expires_at: Date };
  sign_in_throttle: { username: string; failures: Generated<number>; locked_until: Date | null };
  access_role: { id: Id; name: string };
  role_capability_level: { role_id: string; capability: string; level: string };
  role_page_level: { role_id: string; page: string; level: string };
  role_permission: { role_id: string; permission: string };
  role_area_level: { role_id: string; area: string; level: Level };
  user_area_level: { user_id: string; area_id: string; level: Level };
  kudos: { id: Id; from_id: string; to_id: string; kind: 'thanks' | 'kudos' | 'shout-out'; note: Generated<string>; at: Timestamp };
  access_group: { id: Id; name: string };
  group_role: { group_id: string; role_id: string };
  group_member: { group_id: string; user_id: string };
  plan: { id: Id; name: string; currency: string; start_date: string; end_date: string; status: Generated<string>; committed: Generated<boolean>; hours_per_day: ColumnType<string, string | undefined, string>; weekend: Generated<number[]>; revision: Generated<number>; created_at: Timestamp; sponsor: Generated<string>; manager: Generated<string>; department: Generated<string>; notes: Generated<string>; own_calendar: Generated<boolean>; country_id: string | null };
  plan_holiday: { plan_id: string; date: string; name: string };
  worker_type: { id: Id; name: string };
  capability: { id: Id; name: string; retired: Generated<boolean> };
  person: { id: Id; name: string; type_id: string; active: Generated<boolean>; start_date: string | null; end_date: string | null; employee_id: string | null; employer: Generated<string>; location: Generated<string>; email: string | null; phone: string | null; created_at: Timestamp; in_capacity: Generated<boolean>; erased: Generated<boolean>; country_id: string | null; capability_id: string | null };
  erasing: { person_id: string };
  problem: { id: Generated<number>; kind: 'request' | 'browser' | 'copy' | 'disk' | 'stop'; key: string; title: string; detail: Generated<string>; times: Generated<number>; first_at: Timestamp; last_at: Timestamp; alerted_at: Date | null; fixed_at: Date | null };
  milestone: { id: Id; plan_id: string; name: string; target_date: string; status: Generated<string>; owner_id: string | null; notes: Generated<string>; line_id: string | null };
  resource_assignment: { id: Id; plan_id: string; person_id: string; team_id: string; role_id: string; start_date: string; end_date: string; allocation: ColumnType<string, string | number, string | number> };
  plan_version: { id: Id; plan_id: string; name: string; created_at: Timestamp; created_by: string; revision: number; line_count: number; snapshot: ColumnType<unknown, string, never> };
  role: { id: Id; plan_id: string; name: string; grade: number; type_id: string; capability_id: string | null };
  delivery_team: { id: Id; plan_id: string; name: string; organisation_team_id: string | null };
  delivery_team_role: { plan_id: string; team_id: string; role_id: string; quantity: Numeric };
  project_line: { id: Id; plan_id: string; name: string; workstream: string; start_date: string; end_date: string; status: string; description: Generated<string>; archived: Generated<boolean>; created_at: Timestamp; cost_group_id: string | null; position: Generated<number> };
  line_team: { id: Id; plan_id: string; line_id: string; team_id: string; allocation: Numeric; cost_excluded: Generated<boolean>; cost_group_id: string | null };
  line_dependency: { id: Id; plan_id: string; line_id: string; after_id: string; gap_days: Generated<number> };
  cost_group: { id: Id; plan_id: string; name: string; parent_id: string | null };
  cost_item: { id: Id; plan_id: string; line_id: string; name: string; amount: Numeric; currency: string; quantity: Numeric; unit: string; yearly_increase: Numeric; cost_group_id: string | null };
  budget: { plan_id: string; amount: Numeric; currency: string };
  actual: { id: Id; plan_id: string; month: string; cost_group_id: string | null; rest: boolean; amount: Numeric; currency: string };
  fx_rate: { plan_id: string; currency: string; value: Numeric };
  rate: { id: Id; plan_id: string; role_id: string; start_date: string; amount: Numeric; currency: string; unit: string };
  organisation_unit: { id: Id; kind: string; name: string; parent_id: string | null };
  team_allocation: { id: Id; person_id: string; start_date: string; team_id: string | null; share: Numeric };
  country: { id: Id; name: string; weekend: Generated<number[]> };
  holiday: { id: Id; country_id: string | null; date: string; name: string };
  leave_type: { id: Id; name: string; max_days: number };
  leave: { id: Id; person_id: string; type_id: string; start_date: string; end_date: string; start_half: boolean; end_half: boolean; note: string };
  pi: { id: Id; name: string; description: string; start_date: string; end_date: string; status: Generated<string>; active_capacity: Numeric };
  sprint: { id: Id; pi_id: string; name: string; start_date: string; end_date: string; active_capacity: ColumnType<string | null, string | number | null, string | number | null> };
  sprint_override: { sprint_id: string; person_id: string; allocation: ColumnType<string | null, string | number | null, string | number | null>; adjustment: ColumnType<string | null, string | number | null, string | number | null>; reason: string };
  pi_record: { pi_id: string; person_id: string; days: ColumnType<unknown, string, string> };
  audit_entry: { id: Generated<number>; at: Timestamp; user_id: string | null; username: string; plan_id: string | null; record: string; record_id: string | null; action: string; label: Generated<string>; changes: ColumnType<Record<string, unknown>, string, string> };
}
export type Db = Kysely<Schema>;
export type Tx = Transaction<Schema>;

/** There is one connection, and Kysely gives it to one transaction at a time. Saves therefore never overlap, and need no locks. */
export const connect = (file: string, migrations: string, copies?: string): Db => new Kysely<Schema>({ dialect: new SqliteDialect({ database: async () => openDatabase(file, migrations, copies) }) });

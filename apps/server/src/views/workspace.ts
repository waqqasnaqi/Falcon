import type { Access, CapacitySettings, WorkspaceHistoryFilter, WorkspaceHistoryView, WorkspaceView } from '@falcon/shared';
import { canAccess } from '@falcon/shared';
import type { Db } from '../db.ts';
import { workspaceHistory } from '../modules/audit/index.ts';
import { getPis, getSettings } from '../modules/capacity/index.ts';
import { countYearlyPlans } from '../modules/cost/index.ts';
import { getCapabilities, getCapabilityUse, getTypeUse, getWorkerTypes } from '../modules/people/index.ts';
import { getCapabilityPlans, getFollowers, getTypePlans } from '../modules/plan/index.ts';
import { dateRanges, getWorkspace } from '../modules/workspace/index.ts';

export async function workspaceView(db: Db): Promise<WorkspaceView> {
  const [{ timeZone, startMonth }, types, people, plans, yearlyPlans] = await Promise.all([getWorkspace(db), getWorkerTypes(db), getTypeUse(db), getTypePlans(db), countYearlyPlans(db)]);
  return {
    timeZone, startMonth, yearlyPlans, timeZones: [...new Set(['UTC', timeZone, ...Intl.supportedValuesOf('timeZone')])].sort(),
    types: types.map((t) => ({ ...t, people: people.get(t.id) ?? 0, plans: plans.get(t.id) ?? 0 })),
  };
}
export async function capacitySettingsView(db: Db): Promise<CapacitySettings> {
  const [settings, followers, capabilities, people, plans] = await Promise.all([getSettings(db), getFollowers(db), getCapabilities(db), getCapabilityUse(db), getCapabilityPlans(db)]);
  return { ...settings, followers, capabilities: capabilities.map((c) => ({ ...c, people: people.get(c.id) ?? 0, plans: plans.get(c.id) ?? 0 })) };
}
export const workspaceHistoryView = async (db: Db, filter: WorkspaceHistoryFilter, limit?: number): Promise<WorkspaceHistoryView> => workspaceHistory(db, filter, (await getWorkspace(db)).timeZone, limit);

/** Named date ranges. Only people who can open capacity get the current sprint and PI. */
export async function datesView(db: Db, access: Access) {
  const [workspace, pis] = [await getWorkspace(db), canAccess(access, 'capacity.days') || canAccess(access, 'capacity.pi') ? await getPis(db) : []];
  return { ranges: dateRanges(workspace, pis), startMonth: workspace.startMonth };
}

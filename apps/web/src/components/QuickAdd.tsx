import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { hasPermission, type LeavePage, type MilestonesView, type PeopleView, type PlansView, type ProjectView } from '@falcon/shared';
import { get, refresh } from '../api.ts';
import { LeaveDialog } from '../pages/Leave.tsx';
import { MilestoneDialog } from '../pages/Milestones.tsx';
import { PersonDialog } from '../pages/People.tsx';
import { NewPlan } from '../pages/Plans.tsx';
import { NewLine } from '../pages/Project.tsx';
import { useAccess } from '../session.ts';
import { Dialog, Failed, Loading, useNotify } from './ui.tsx';

export type Adding = { kind: 'plan' | 'person' | 'leave' } | { kind: 'line' | 'milestone'; planId: string };
const PATH = { plan: '/plans', person: '/people', leave: '/leave' };

/** The same dialogs the pages use, opened over whatever is on screen, so adding something never loses someone's place. */
export function QuickAdd({ adding, onClose }: { adding: Adding; onClose: () => void }) {
  const access = useAccess();
  const navigate = useNavigate();
  const notify = useNotify();
  const planId = 'planId' in adding ? adding.planId : '';
  const path = adding.kind === 'line' ? `/plans/${planId}/project` : adding.kind === 'milestone' ? `/plans/${planId}/milestones` : PATH[adding.kind];
  const view = useQuery({ queryKey: ['quick-add', path], queryFn: () => get<unknown>(path) });
  if (view.isPending || view.error) return <Dialog title={view.error ? 'This could not be opened' : 'One moment'} onClose={onClose}>{view.error ? <Failed error={view.error} retry={view.refetch} /> : <Loading />}</Dialog>;
  const done = async (message: string, open?: () => void) => { await refresh(); onClose(); notify({ message, ...(open && { action: { label: 'Open', run: open } }) }); };
  switch (adding.kind) {
    case 'plan': return <NewPlan plans={(view.data as PlansView).plans} onClose={onClose} />;
    case 'person': return <PersonDialog view={view.data as PeopleView} contacts={hasPermission(access, 'view-contacts')} onClose={onClose} onDone={(message) => done(message)} />;
    case 'leave': return <LeaveDialog v={view.data as LeavePage} onClose={onClose} onDone={(message) => done(message)} />;
    case 'milestone': { const v = view.data as MilestonesView; return <MilestoneDialog planId={planId} view={v} onClose={onClose} onDone={() => done(`Milestone added to ${v.plan.name}`, () => navigate({ to: '/plans/$plan/milestones', params: { plan: planId } }))} />; }
    case 'line': { const v = view.data as ProjectView; return <NewLine plan={v.plan} workstreams={v.workstreams} onClose={onClose} onAdded={(id) => done(`Line added to ${v.plan.name}`, () => navigate({ to: '/plans/$plan/project', params: { plan: planId }, search: { open: id } }))} />; }
  }
}

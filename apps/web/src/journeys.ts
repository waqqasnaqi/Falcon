import { canAccess, hasPermission, type Access, type Page, type Permission } from '@falcon/shared';
import { ADMIN_PAGES, CAPACITY_PAGES, MAIN_PAGES, PLAN_PAGES, type Place } from './navigation.ts';

/* What the Help page shows. Words in [brackets] are names on the screen, and a test checks that each one is really there. */
export const STAGES = ['Set up', 'Bring people in', 'Plan', 'Staff', 'Agree', 'Keep it going'] as const;
/** The roles Falcon starts with, in the order the map shows them. */
export const LANES = ['SuperAdmin', 'Resource manager', 'Capacity manager', 'Plan manager', 'Finance', 'Team member', 'Plan viewer'] as const;
export type Lane = (typeof LANES)[number];

export interface JourneyStep { to: Place['to']; does: string; tip?: string; write?: Page; permission?: Permission }
export interface Journey { id: string; title: string; lane: Lane; /** Counted from 0. */ stage: number; why: string; steps: JourneyStep[]; /** What it makes possible next. */ leadsTo?: string[] }

export const JOURNEYS: Journey[] = [
  { id: 'set-up', title: 'Set up Falcon', lane: 'SuperAdmin', stage: 0, leadsTo: ['access', 'people'], why: 'Do this once, before anyone else signs in. Costs, quarters and working days all follow from it.', steps: [
    { to: '/settings', does: 'Set the [Time zone] and the month your [Financial year starts in].', tip: 'Add the types of worker you have here too, such as contractor.' },
    { to: '/capacity/settings', does: 'Choose [Add country] for each place people work, then [Add holidays].', tip: 'You can paste a whole year of holidays at once.' },
    { to: '/capacity/settings', does: 'Check the weekend, the leave types and how many [Working days in a sprint] you use.' },
  ] },
  { id: 'access', title: 'Give someone access', lane: 'SuperAdmin', stage: 1, leadsTo: ['build'], why: 'People get access by being in groups. Each group holds roles, and each role says which pages someone can see or change.', steps: [
    { to: '/users', does: 'Look at the groups first. Falcon starts with one for each role on this page.', tip: 'To allow something different, add a role, then a group that holds it.' },
    { to: '/users', does: 'Choose [Add user], give a username and password, and tick their groups.', tip: 'Tick the group for team members as well, or they cannot book their own leave.' },
    { to: '/users', does: 'Set [Person in the directory], so the login belongs to a person.', tip: 'Without this, they cannot book their own leave.' },
    { to: '/users', does: 'Under [Kudos areas], choose whose islands they can see and where they can thank people.', tip: 'Everyone starts out seeing every island, and thanking in their own area.' },
    { to: '/users', does: 'Share the password privately. They can change it from the menu under their name.', tip: 'If someone forgets it, choose [Reset password].' },
  ] },
  { id: 'people', title: 'Add people', lane: 'Resource manager', stage: 1, leadsTo: ['teams', 'staff'], why: 'Everyone is in one directory, once. Plans, leave and capacity all use it.', steps: [
    { to: '/people', does: 'Choose [Add person]. Give their name, type and start date.', write: 'people.directory', tip: 'If someone with the same name is already there, Falcon asks before adding another.' },
    { to: '/people', does: 'Set their [Country]. It decides their holidays and weekend.', write: 'people.directory' },
    { to: '/people', does: 'Set an [End date] when someone is due to leave.', write: 'people.directory', tip: 'Do not delete them. Their past work stays correct this way.' },
    { to: '/people', does: 'Tick people and choose [Set capability] to say what kind of work they do.', write: 'people.directory', tip: 'The list of capabilities is on the Settings page of Capacity.' },
  ] },
  { id: 'teams', title: 'Put people in teams', lane: 'Capacity manager', stage: 2, leadsTo: ['pi'], why: 'These are the teams in your organisation. They show how many days you really have.', steps: [
    { to: '/capacity/teams', does: 'Choose [Add team]. Group teams into areas and portfolios if you use them.', write: 'capacity.setup' },
    { to: '/capacity/teams', does: 'Tick people in the list, then choose [Change teams] and the date it starts.', write: 'capacity.setup', tip: 'Someone can be in several teams, with a share of their time in each.' },
    { to: '/capacity/days', does: 'Check the days each team has, by day, sprint, month or quarter.', tip: 'Choose any figure to see how it was worked out.' },
  ] },
  { id: 'build', title: 'Build a plan', lane: 'Plan manager', stage: 2, leadsTo: ['staff', 'commit', 'budget'], why: 'A plan is lines of work with dates. Give each line a delivery team, and Falcon works out the cost by month.', steps: [
    { to: '/plans', does: 'Choose [Create plan]. Use [Copy setup from] to start with the teams and rates of another plan.', write: 'plan.plans' },
    { to: '/plans/$plan/teams', does: 'Choose [Add role] and give each role a rate. Then choose [Add team] and say how many of each role it needs.', write: 'plan.teams', tip: 'Set the [Organisation team] too, or this work is left out of demand. [Set capabilities] says what kind of work each role is.' },
    { to: '/plans/$plan/project', does: 'Type in [Add a line] under a workstream and press Enter. Its dates can be typed, or drawn on the timeline.', write: 'plan.project', tip: '[Add a workstream] is at the bottom. [Add line] opens a form instead.' },
    { to: '/plans/$plan/project', does: 'Under [Starts after], choose the work each line waits for. Drag a bar to move it, and check what else changes before you agree.', write: 'plan.project', tip: 'Work that starts too early is shown in red.' },
    { to: '/plans/$plan/project', does: 'Assign a team under [Teams]. In [Open details], use [Add other cost] for licences, travel and the like.', write: 'plan.project' },
    { to: '/plans/$plan/milestones', does: 'Choose [Add milestone] for the dates that matter. They appear on the timeline.', write: 'plan.milestones' },
  ] },
  { id: 'pi', title: 'Plan a PI', lane: 'Capacity manager', stage: 3, leadsTo: ['demand'], why: 'A PI is a stretch of sprints. Skip this if you do not work in sprints: days, months and quarters work without it.', steps: [
    { to: '/capacity/pis', does: 'Choose [Add PI] and give its dates. Falcon divides it into sprints.', write: 'capacity.pi', tip: 'Set [Active capacity (%)] below 100 to leave time for meetings and support.' },
    { to: '/capacity/pis', does: 'Choose [Edit sprints] if the dates need moving, then [Activate].', write: 'capacity.pi', permission: 'manage-pi' },
    { to: '/capacity/days', does: 'View by sprint. Choose a figure, then a person, to change what they can give that sprint.', write: 'capacity.pi', permission: 'override-capacity' },
    { to: '/capacity/pis', does: 'When it ends, choose [Close PI]. Its figures are kept as they were.', write: 'capacity.pi', permission: 'manage-pi' },
  ] },
  { id: 'staff', title: 'Fill the places', lane: 'Resource manager', stage: 3, leadsTo: ['demand', 'commit', 'free'], why: 'A plan says which roles it needs and when. You say who does the work.', steps: [
    { to: '/plans/$plan/resourcing', does: 'Set [Show] to [Open places] to see what still needs someone.' },
    { to: '/plans/$plan/resourcing', does: 'Choose [Assign] beside a role. Each name shows how much time they have free.', write: 'plan.resourcing', tip: 'Only this plan and Committed plans count towards that.' },
    { to: '/capacity/workload', does: 'Check nobody is over 100% across all plans.', tip: 'Set [Show] to [With time free] to find people to ask.' },
  ] },
  { id: 'commit', title: 'Commit a plan', lane: 'Plan manager', stage: 4, leadsTo: ['track'], why: 'Drafts affect nobody else. Committing a plan makes it count towards people’s time and team demand.', steps: [
    { to: '/plans/$plan/overview', does: 'Look under [Needs attention] and deal with what is there.' },
    { to: '/plans/$plan/history', does: 'Choose [Save version], so you can go back to what was agreed.', write: 'plan.audit' },
    { to: '/plans', does: 'Open the plan’s menu and choose [Commit].', write: 'plan.plans', permission: 'commit-plan', tip: 'If someone would go over 100%, Falcon tells you who before it commits.' },
  ] },
  { id: 'budget', title: 'Set the budget', lane: 'Finance', stage: 3, leadsTo: ['actuals'], why: 'The forecast comes from the plan by itself. A budget gives you something to compare it with.', steps: [
    { to: '/plans/$plan/teams', does: 'Check the rates. A new rate applies from its own start date, so earlier months stay the same.' },
    { to: '/plans/$plan/budget', does: 'Choose [Set budget] and give one total for the plan.', write: 'plan.budget' },
    { to: '/plans/$plan/budget', does: 'Choose [Add cost group] for each part you report on.', write: 'plan.budget', tip: 'The plan manager then chooses a group on each line.' },
    { to: '/plans/$plan/cost', does: 'See the cost by month, quarter or year. Choose any amount to see what is in it.' },
  ] },
  { id: 'demand', title: 'Check for shortages', lane: 'Capacity manager', stage: 4, leadsTo: ['move'], why: 'This compares the days that plans need with the days teams have.', steps: [
    { to: '/capacity/demand', does: 'Look for teams marked short, in red. Open a team to see which plans need it.', tip: 'If days are listed as not counted, their delivery team needs an organisation team.' },
    { to: '/capacity/demand', does: 'Use [Try adding a plan] to see what a draft would do before anyone commits it.' },
    { to: '/capacity/days', does: 'Set [Show] to [With leave] to see whether time off is the reason.' },
  ] },
  { id: 'free', title: 'Find free capacity', lane: 'Resource manager', stage: 4, leadsTo: ['move'], why: 'This shows how much of everyone’s time Committed plans have booked, what is left, and when more comes free.', steps: [
    { to: '/capacity/availability', does: 'Read [Allocated], [Free] and [Still needed] for each capability. Set [Group by] to see areas or teams instead, and [View by] for days, weeks or quarters.', tip: 'Red means that more days are needed than are free. Choose any figure to see the people and plans behind it.' },
    { to: '/capacity/availability', does: 'Choose [Coming free] to see who finishes what, from which date, and what they do next.', tip: 'Choose later dates to look further ahead.' },
    { to: '/capacity/availability', does: 'Choose [Open places] and assign people who already do that work, or they look free.' },
    { to: '/capacity/availability', does: 'Use [Try adding a plan] to see whether a draft would fit.' },
  ] },
  { id: 'move', title: 'Move someone', lane: 'Resource manager', stage: 5, why: 'For when someone changes role, has too much to do, or leaves.', steps: [
    { to: '/capacity/workload', does: 'Set [Show] to [Over 100%] to see who has too much, and in which plans.' },
    { to: '/plans/$plan/resourcing', does: 'Open the person’s menu and choose [Transfer], or [Change dates or time].', write: 'plan.resourcing', tip: 'Their old place ends the day before the new one starts.' },
    { to: '/people', does: 'If they are leaving, set their [End date].', write: 'people.directory', tip: 'Ask a SuperAdmin to turn off their login too.' },
  ] },
  { id: 'track', title: 'Keep a plan on track', lane: 'Plan manager', stage: 5, why: 'A few minutes each week keeps the forecast right for everyone who relies on it.', steps: [
    { to: '/plans/$plan/overview', does: 'Start at [Needs attention]. Each item opens the page where you can fix it.' },
    { to: '/plans/$plan/project', does: 'Update the status and dates of each line. Changes save as you make them.', write: 'plan.project', tip: 'To move many lines at once, tick them and choose [Change lines].' },
    { to: '/plans/$plan/milestones', does: 'Mark milestones achieved, or at risk. [Overdue only] shows what is late.', write: 'plan.milestones' },
    { to: '/plans/$plan/history', does: 'See who changed what, and when. You can restore any saved version.', tip: 'What you have now is saved first, so you can undo a restore.' },
  ] },
  { id: 'actuals', title: 'Record actual costs', lane: 'Finance', stage: 5, why: 'Do this each month. Falcon then shows what the whole plan is expected to cost.', steps: [
    { to: '/plans/$plan/budget', does: 'Set [Show] to [Missing actuals] to find the months still to fill.' },
    { to: '/plans/$plan/budget', does: 'Type an amount under its month, or paste a block copied from Excel.', write: 'plan.budget', tip: 'If a paste goes wrong, choose [Undo] in the message that appears.' },
    { to: '/plans/$plan/budget', does: 'Read [Expected]: the actuals so far, and the forecast for the rest.', tip: 'Set [Shown under each actual] to [Difference] to see where it went over.' },
  ] },
  { id: 'look-after', title: 'Look after Falcon', lane: 'SuperAdmin', stage: 5, why: 'A quick check now and then, and what to do when something needs undoing.', steps: [
    { to: '/problems', does: 'A number beside [Admin] means something failed. Read it here, then choose [Mark as fixed].' },
    { to: '/history', does: 'See every change anyone has made, in every plan and outside them.' },
    { to: '/backup', does: 'Choose [Download backup] and keep the file somewhere private.', tip: 'It holds pay rates and contact details.' },
    { to: '/backup', does: 'To go back, choose [Restore from Excel] or a safety copy. You see what changes before it happens.' },
  ] },
  { id: 'leave', title: 'Book leave', lane: 'Team member', stage: 3, why: 'Your team’s capacity goes down by itself, so nobody plans work for you while you are away.', steps: [
    { to: '/leave', does: 'See who else is away on those days.' },
    { to: '/leave', does: 'Choose [Book leave] and give the first and last day. Half days are fine.', write: 'capacity.leave', tip: 'If the button is missing, ask a SuperAdmin to link your login to you.' },
    { to: '/leave', does: 'To change it, open your leave in the timeline. To drop it, choose [Cancel this leave].', write: 'capacity.leave', tip: 'Others see that you are away, but not the type or your note.' },
  ] },
  { id: 'thank', title: 'Thank someone', lane: 'Team member', stage: 5, why: 'Every thank-you grows a flower in the Kudos garden, where each area has its own island.', steps: [
    { to: '/kudos', does: 'Choose a name to see their plot, and who thanked them for what. [All] shows every island you may see.', tip: 'Prefer to read? [List] shows the same, and can be filtered and exported.' },
    { to: '/kudos', does: 'Choose [Thank someone], then who, the kind and a short note.', tip: 'You get two shout-outs a week. If the button is missing, ask a SuperAdmin which areas you may thank.' },
    { to: '/kudos', does: 'Choose [Plant thank-you]. To take it back, open the menu beside it and choose [Remove].', tip: 'Flowers fade after 60 days. The list keeps them.' },
  ] },
  { id: 'follow', title: 'Follow a plan', lane: 'Plan viewer', stage: 5, why: 'You can read everything here without any risk of changing it.', steps: [
    { to: '/plans', does: 'Open a plan. Filter the list by status, manager or department to find it.' },
    { to: '/plans/$plan/overview', does: 'See the work, the next milestones and what needs attention.' },
    { to: '/plans/$plan/project', does: 'See each line on the timeline. Filter by workstream, status or dates.' },
    { to: '/plans/$plan/project', does: 'Choose [Export to Excel] to take what you see with you.', tip: 'The file holds only what your filters show.' },
  ] },
];

const PAGES_BY_ADDRESS = new Map([...MAIN_PAGES, ...PLAN_PAGES, ...CAPACITY_PAGES, ...ADMIN_PAGES].map((p) => [p.to as string, p]));
/** What a page is called, with the section it is in where the name alone could be two pages. */
export function pageName(to: string): string {
  const label = PAGES_BY_ADDRESS.get(to)!.label, section = to.startsWith('/capacity/') ? 'Capacity' : ADMIN_PAGES.some((p) => p.to === to) ? 'Admin' : '';
  return section ? `${section}, ${label}` : label;
}
export const mayOpen = (a: Access, step: JourneyStep) => PAGES_BY_ADDRESS.get(step.to)!.may(a);
export const mayDo = (a: Access, j: Journey) => j.steps.every((s) => mayOpen(a, s) && (!s.write || canAccess(a, s.write, 'write')) && (!s.permission || hasPermission(a, s.permission)));
/** The roles whose whole row someone can do. */
export const lanesOf = (a: Access) => LANES.filter((lane) => JOURNEYS.every((j) => j.lane !== lane || mayDo(a, j)));
/** Where Help opens: the journey that uses the page someone came from, or else the first one that is theirs. */
export function journeyFor(a: Access, path = ''): Journey {
  const page = path.replace(/^\/plans\/[^/]+\//, '/plans/$plan/'), mine = lanesOf(a);
  const best = (list: Journey[]) => list.find((j) => mine.includes(j.lane)) ?? list.find((j) => mayDo(a, j));
  return best(JOURNEYS.filter((j) => j.steps.some((s) => s.to === page))) ?? best(JOURNEYS) ?? JOURNEYS[0]!;
}

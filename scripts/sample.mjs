// Fills an empty Falcon with sample data. Usage: node scripts/sample.mjs <url> <setup code> [lines]
const [url = 'http://127.0.0.1:4000', code, count = '14'] = process.argv.slice(2);
let cookie = '';
const call = async (method, path, body) => {
  const r = await fetch(`${url}/api${path}`, { method, body: body && JSON.stringify(body), headers: { cookie, ...(body && { 'content-type': 'application/json' }) } });
  cookie = r.headers.get('set-cookie')?.split(';')[0] ?? cookie;
  const data = await r.json();
  if (!r.ok) throw new Error(`${path}: ${data.message}`);
  return data;
};
const password = 'sample password 1';
await call('POST', '/setup', { code, username: 'admin', password });
const { groups } = await call('GET', '/users');
for (const [username, group] of [['maya', 'Plan managers'], ['viewer', 'Plan viewers'], ['finance', 'Finance'], ['rana', 'Resource managers'], ['cara', 'Capacity managers'], ['omar', 'Team members']])
  await call('POST', '/users', { username, password, groupIds: [groups.find((g) => g.name === group).id] });
const { id: plan } = await call('POST', '/plans', { name: 'Digital banking 2027', currency: 'AED', startDate: '2026-10-01', endDate: '2027-12-31' });
await call('PATCH', `/plans/${plan}`, { changes: { status: { from: 'Draft', to: 'Active' }, manager: { from: '', to: 'Aisha Karim' }, department: { from: '', to: 'Digital' } } });
const type = (await call('GET', `/plans/${plan}/catalogue`)).roleTypes.find((t) => t.name === 'FTE').id;
const role = async (name, grade, amount, unit = 'day') => (await call('POST', `/plans/${plan}/roles`, { name, grade, typeId: type, rate: { startDate: '2026-10-01', amount, currency: 'AED', unit } })).id;
const [dev, test, design, lead] = [await role('Developer', 8, '1450'), await role('Tester', 7, '1100'), await role('Product designer', 9, '32000', 'month'), await role('Delivery lead', 10, '45000', 'month')];
const team = async (name, roles) => (await call('POST', `/plans/${plan}/teams`, { name, roles: roles.map(([roleId, quantity]) => ({ roleId, quantity })) })).id;
const teams = [await team('Payments squad', [[dev, 4], [test, 1.5], [lead, 1]]), await team('Onboarding squad', [[dev, 3], [test, 1], [design, 1]]), await team('Platform crew', [[dev, 2], [lead, 0.5]])];
const { types } = await call('GET', '/people');
const people = [];
for (const [name, kind, employer, location] of [['Aisha Karim', 'FTE', 'Falcon Bank', 'Dubai'], ['Daniel Osei', 'Contract', 'Northwind Consulting', 'Remote'], ['Mei Tanaka', 'FTE', 'Falcon Bank', 'Abu Dhabi'], ['Omar Haddad', 'Flexi', 'Brightline', 'Dubai'], ['Sara Lindqvist', 'FTE', 'Falcon Bank', 'Dubai'], ['Yusuf Rahman', 'FTE', 'Falcon Bank', 'Dubai'], ['Priya Nair', 'Contract', 'Northwind Consulting', 'Remote'], ['Tomas Novak', 'FTE', 'Falcon Bank', 'Abu Dhabi']])
  people.push((await call('POST', '/people', { name, typeId: types.find((t) => t.name === kind).id, employer, location, email: `${name.split(' ')[0].toLowerCase()}@example.com` })).id);
const lines = [];
const work = [
  ['Card issuing', 'Payments', '2026-10-05', '2027-03-19', 'In Progress', 0, 100], ['Instant transfers', 'Payments', '2027-01-11', '2027-07-30', 'Planned', 0, 60], ['Bill payments', 'Payments', '2027-04-05', '2027-10-15', 'Not Started', 0, 40], ['Dispute handling', 'Payments', '2026-11-02', '2027-02-12', 'At Risk', 2, 50],
  ['Digital account opening', 'Customer onboarding', '2026-10-12', '2027-04-30', 'In Progress', 1, 80], ['Identity checks', 'Customer onboarding', '2026-11-16', '2027-02-26', 'Delayed', 1, 50], ['Business accounts', 'Customer onboarding', '2027-05-03', '2027-11-26', 'Not Started', 1, 100],
  ['Core ledger upgrade', 'Platform', '2026-10-01', '2027-06-30', 'In Progress', 2, 100], ['Observability', 'Platform', '2027-02-01', '2027-05-28', 'Planned', 2, 30], ['Disaster recovery test', 'Platform', '2027-09-06', '2027-10-01', 'Not Started', 2, 100], ['Legacy decommission', 'Platform', '2027-07-05', '2027-12-31', 'Not Started', 2, 60],
  ['Branch tablet app', 'Channels', '2027-01-04', '2027-04-02', 'Cancelled', 1, 40], ['Mobile redesign', 'Channels', '2026-12-01', '2027-08-27', 'In Progress', 1, 70], ['Notification centre', 'Channels', '2027-03-01', '2027-06-18', 'Planned', 0, 25],
];
for (let i = 0; i < Number(count); i++) {
  const [name, workstream, startDate, endDate, status, t, allocation] = work[i % work.length];
  const n = Math.floor(i / work.length);
  const { id } = await call('POST', `/plans/${plan}/lines`, { name: n ? `${name} ${n + 1}` : name, workstream, startDate, endDate, status });
  lines.push(id);
  await call('POST', `/plans/${plan}/lines/${id}/teams`, { teamId: teams[t], allocation });
}
// What starts after what. Observability starts before Dispute handling has ended, so there is something to put right.
for (const [line, after, gapDays] of [[2, 0, 14], [6, 4, 0], [13, 5, 0], [9, 7, 0], [10, 7, 4], [8, 3, 0]])
  if (lines[line] && lines[after]) await call('POST', `/plans/${plan}/dependencies`, { lineId: lines[line], afterId: lines[after], gapDays });
for (const [name, targetDate, status, line, owner] of [['Pilot cards live', '2026-12-14', 'Achieved', 0, 0], ['Card launch', '2027-03-15', 'At Risk', 0, 0], ['Regulator approval', '2027-02-10', 'Planned', 4, 2], ['Public launch', '2027-04-26', 'Planned', 4, 2], ['Vendor contract signed', '2026-11-30', 'Planned', 5, 1], ['Ledger cutover', '2027-06-20', 'Planned', 7, 3], ['Board review', '2027-01-20', 'Planned', undefined, 0]])
  await call('POST', `/plans/${plan}/milestones`, { name, targetDate, status, lineId: lines[line] ?? null, ownerId: people[owner] });
const assign = (planId, person, team, roleId, startDate, endDate, allocation, confirmed = false) => call('POST', `/plans/${planId}/resourcing`, { personId: people[person], teamId: team, roleId, startDate, endDate, allocation, confirmed });
for (const [person, t, roleId, from, to, share] of [[0, 0, lead, '2026-10-01', '2027-12-31', 100], [1, 0, dev, '2026-10-01', '2027-06-30', 100], [4, 0, dev, '2026-11-01', '2027-12-31', 80], [3, 0, test, '2026-10-01', '2027-03-31', 50], [2, 1, design, '2026-10-01', '2027-08-31', 60], [5, 1, dev, '2026-10-01', '2027-12-31', 100], [6, 1, dev, '2027-01-04', '2027-07-30', 100], [7, 2, dev, '2026-10-01', '2027-12-31', 100]])
  await assign(plan, person, teams[t], roleId, from, to, share);
// A second Committed plan that wants one of the same people, so the over-100% warnings have something to show.
await call('POST', `/plans/${plan}/committed`, { committed: true });
const { id: second } = await call('POST', '/plans', { name: 'Branch refresh 2027', currency: 'AED', startDate: '2027-01-01', endDate: '2027-12-31' });
const { id: designer } = await call('POST', `/plans/${second}/roles`, { name: 'Product designer', grade: 9, typeId: type, rate: { startDate: '2027-01-01', amount: '32000', currency: 'AED', unit: 'month' } });
const { id: studio } = await call('POST', `/plans/${second}/teams`, { name: 'Branch studio', roles: [{ roleId: designer, quantity: 1 }] });
const { id: kiosk } = await call('POST', `/plans/${second}/lines`, { name: 'Kiosk screens', workstream: 'Branches', startDate: '2027-02-01', endDate: '2027-06-30' });
await call('POST', `/plans/${second}/lines/${kiosk}/teams`, { teamId: studio, allocation: 100 });
await assign(second, 2, studio, designer, '2027-02-01', '2027-05-31', 70, true);
await call('POST', `/plans/${second}/committed`, { committed: true, confirmed: true });
// What kind of work each person and role is. The delivery lead and one person stay without, as they would at first.
await call('POST', '/capacity/capabilities', { name: 'Design' });
const capability = Object.fromEntries((await call('GET', '/capacity/settings')).capabilities.map((c) => [c.name, c.id]));
for (const [name, who] of [['Development', [1, 4, 5]], ['Quality Assurance', [3]], ['Design', [2]]]) await call('POST', '/people/capability', { people: who.map((i) => ({ id: people[i], capabilityId: null })), capabilityId: capability[name] });
for (const [planId, roles] of [[plan, [[dev, 'Development'], [test, 'Quality Assurance'], [design, 'Design']]], [second, [[designer, 'Design']]]]) await call('POST', `/plans/${planId}/roles/capabilities`, { roles: roles.map(([id, name]) => ({ id, from: null, to: capability[name] })) });
// Organisation, leave and a PI, so the capacity pages have something to show.
const unit = async (kind, name, parentId = null) => (await call('POST', '/organisation/units', { kind, name, parentId })).id;
const digital = await unit('portfolio', 'Digital');
const [payments, customers] = [await unit('area', 'Payments', digital), await unit('area', 'Customers', digital)];
const [rails, onboarding, platform] = [await unit('team', 'Card rails', payments), await unit('team', 'Onboarding', customers), await unit('team', 'Platform')];
/** Falcon refuses a change to teams unless it is told which teams each person was shown in. */
const place = async (who, startDate, ...shares) => {
  const shown = (await call('GET', '/organisation')).people;
  const teamsOf = (id) => { const { sets } = shown.find((p) => p.id === id); return ((sets.findLast((x) => x.startDate <= startDate) ?? sets[0])?.teams ?? []).map(({ teamId, share }) => ({ teamId, share })); };
  return call('POST', '/organisation/placements', { people: who.map((i) => ({ id: people[i], teams: teamsOf(people[i]) })), startDate, teams: shares.map(([teamId, share]) => ({ teamId, share })) });
};
await place([0, 1, 4], '2026-10-01', [rails, 100]);
await place([3], '2026-10-01', [rails, 50], [platform, 50]);
await place([2, 5, 6], '2026-10-01', [onboarding, 100]);
await place([6], '2027-03-01', [platform, 100]);
for (const [team, name, organisationTeamId] of [[teams[0], 'Payments squad', rails], [teams[1], 'Onboarding squad', onboarding]]) await call('PATCH', `/plans/${plan}/teams/${team}`, { changes: { organisationTeamId: { from: null, to: organisationTeamId } } });
await call('POST', '/capacity/holidays', { lines: '1 Jan 2027, New Year\'s Day\n10 Mar 2027, Eid al-Fitr\n11 Mar 2027, Eid al-Fitr\n17 May 2027, Eid al-Adha\n2 Dec 2027, National Day' });
// Two countries with their own holidays. Everyone else follows the standard calendar above.
const country = async (name, weekend, lines) => { const { id } = await call('POST', '/capacity/countries', { name, weekend }); await call('POST', '/capacity/holidays', { countryId: id, lines }); return id; };
const india = await country('India', [6, 7], '26 Jan 2027, Republic Day\n22 Mar 2027, Holi\n15 Aug 2027, Independence Day\n29 Oct 2027, Diwali');
const egypt = await country('Egypt', [5, 6], '7 Jan 2027, Coptic Christmas\n25 Jan 2027, Revolution Day\n10 Mar 2027, Eid al-Fitr\n11 Mar 2027, Eid al-Fitr\n25 Apr 2027, Sinai Liberation Day');
await call('POST', '/organisation/country', { people: [{ id: people[4], countryId: null }], countryId: india });
await call('POST', '/organisation/country', { people: [{ id: people[5], countryId: null }], countryId: egypt });
const { types: kinds } = await call('GET', '/capacity/settings');
const leaveType = (name) => kinds.find((t) => t.name === name).id;
for (const [who, kind, startDate, endDate, half = {}] of [[2, 'Annual leave', '2026-12-21', '2027-01-08'], [0, 'Annual leave', '2026-12-24', '2026-12-31'], [3, 'Annual leave', '2027-01-04', '2027-01-15'], [5, 'Sick leave', '2026-12-23', '2026-12-24'], [1, 'Other leave', '2027-01-12', '2027-01-12', { endHalf: true }], [4, 'Parental leave', '2027-02-01', '2027-04-30'], [6, 'Annual leave', '2027-02-15', '2027-02-19'], [3, 'Annual leave', '2027-03-22', '2027-03-24', { startHalf: true }]])
  await call('POST', '/leave', { personId: people[who], typeId: leaveType(kind), startDate, endDate, ...half });
const { id: pi } = await call('POST', '/capacity/pis', { name: 'PI 2027.1', startDate: '2027-01-04', endDate: '2027-03-31', activeCapacity: 80 });
await call('POST', '/capacity/pis', { name: 'PI 2027.2', startDate: '2027-04-01', endDate: '2027-06-30', activeCapacity: 80 });
const sprint = (await call('GET', '/capacity/pis')).pis.find((p) => p.id === pi).sprints[1].id;
await call('PATCH', `/capacity/pis/${pi}/sprints/${sprint}/people/${people[1]}`, { changes: { allocation: { from: null, to: 50 } }, reason: 'Helping the audit team' });
await call('POST', `/capacity/pis/${pi}/status`, { status: 'Active' });
const { users: accounts } = await call('GET', '/users');
const account = (username) => accounts.find((u) => u.username === username).id, logins = { admin: 0, maya: 4, cara: 2, rana: 5, omar: 3 };
for (const [username, who] of Object.entries(logins)) await call('PATCH', `/users/${account(username)}`, { changes: { personId: { from: null, to: people[who] } } });
// The Kudos garden. Everyone sees both islands and thanks in their own area; Cara may thank people in both, and Payments is hidden from Rana.
await call('PUT', `/users/${account('cara')}/area`, { areaId: payments, from: null, to: 'write' });
await call('PUT', `/users/${account('rana')}/area`, { areaId: payments, from: null, to: 'none' });
const thanks = {
  admin: [[1, 'kudos', 'Found the retry bug before anyone noticed'], [4, 'shout-out', 'Carried the card launch over the line'], [2, 'thanks', 'Clear wireframes, again'], [3, 'thanks', 'Took the late support call'], [5, 'kudos', ''], [3, 'thanks', 'Tidied up the release notes'], [6, 'thanks', 'Showed the new starters round'], [1, 'thanks', '']],
  maya: [[0, 'thanks', 'Kept the steering group to half an hour'], [3, 'thanks', 'Helped me read the logs'], [3, 'kudos', 'Rewrote the settlement tests'], [1, 'thanks', 'Pairing on the ledger'], [0, 'shout-out', 'Got the budget approved in one meeting'], [3, 'thanks', '']],
  cara: [[5, 'kudos', 'Onboarding runs in half the time now'], [6, 'thanks', 'Good questions in the demo'], [4, 'thanks', 'Lent us a tester for the week'], [3, 'shout-out', 'Fixed the outage on a public holiday'], [5, 'thanks', ''], [6, 'kudos', 'First feature live'], [3, 'thanks', 'Explained card scheme fees']],
  rana: [[2, 'kudos', 'The new sign-up flow'], [6, 'thanks', 'Covered for me on Thursday'], [2, 'thanks', ''], [2, 'thanks', 'Moved a holiday to help the release']],
  omar: [[4, 'thanks', 'Reviewed everything the same day'], [1, 'thanks', 'Shared good notes on tokens'], [0, 'thanks', ''], [4, 'kudos', 'Calm on a hard call with the scheme'], [3, 'thanks', '']],
};
const asAdmin = cookie;
for (const [username, given] of Object.entries(thanks)) {
  if (username !== 'admin') await call('POST', '/sign-in', { username, password });
  for (const [who, kind, note] of given) if (who !== logins[username]) await call('POST', '/kudos', { toId: people[who], kind, note });
}
cookie = asAdmin;
// Cost groups, other costs, a budget, and actuals for the months that have passed.
const costGroup = async (name, parentId = null) => (await call('POST', `/plans/${plan}/groups`, { name, parentId })).id;
const paymentsCost = await costGroup('Payments'), onboardingCost = await costGroup('Customer onboarding'), platformCost = await costGroup('Platform');
const [cardsCost, transfersCost] = [await costGroup('Cards and disputes', paymentsCost), await costGroup('Transfers and bills', paymentsCost)];
const inGroup = (costGroupId, ...which) => call('POST', `/plans/${plan}/lines/change`, { lines: lines.flatMap((id, i) => (which.includes(i % work.length) ? [{ id, startDate: work[i % work.length][2], endDate: work[i % work.length][3], costGroupId: null }] : [])), costGroupId });
if (lines.length >= work.length) {
  await inGroup(cardsCost, 0, 3); await inGroup(transfersCost, 1, 2); await inGroup(onboardingCost, 4, 5, 6); await inGroup(platformCost, 7, 8, 9, 10);
  await call('PUT', `/plans/${plan}/exchange`, { currency: 'USD', value: '3.6725', from: null });
  for (const [line, name, amount, currency, quantity, unit, more] of [[0, 'Card printing', '185000', 'AED', 1, 'once'], [0, 'Fraud screening', '14500', 'AED', 1, 'month'], [4, 'Identity check licences', '22', 'USD', 450, 'month', { yearlyIncrease: 4 }], [7, 'Database support', '96000', 'USD', 1, 'year', { yearlyIncrease: 5 }]]) {
    await call('POST', `/plans/${plan}/lines/${lines[line]}/items`, { name, amount, currency, quantity, unit, ...more });
  }
  await call('PUT', `/plans/${plan}/budget`, { from: null, to: { amount: '8000000', currency: 'AED' } });
  const actual = (place, month, amount, currency = 'AED') => ({ place, month, from: null, to: { amount, currency } });
  await call('PUT', `/plans/${plan}/actuals`, { changes: [actual(cardsCost, '2026-10', '389400'), actual(cardsCost, '2026-11', '241250.75'), actual(onboardingCost, '2026-10', '171300'), actual(onboardingCost, '2026-11', '262800'), actual(platformCost, '2026-10', '141200', 'USD')] });
}
await call('POST', `/plans/${plan}/versions`, { name: 'Approved baseline' });
console.log(plan);

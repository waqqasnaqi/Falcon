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
for (const [username, group] of [['maya', 'Plan managers'], ['viewer', 'Plan viewers'], ['finance', 'Finance']])
  await call('POST', '/users', { username, password, groupIds: [groups.find((g) => g.name === group).id] });
const { id: plan } = await call('POST', '/plans', { name: 'Digital banking 2027', currency: 'AED', startDate: '2026-10-01', endDate: '2027-12-31' });
const type = (await call('GET', `/plans/${plan}/catalogue`)).roleTypes.find((t) => t.name === 'FTE').id;
const role = async (name, grade, amount, unit = 'day') => (await call('POST', `/plans/${plan}/roles`, { name, grade, typeId: type, rate: { startDate: '2026-10-01', amount, currency: 'AED', unit } })).id;
const [dev, test, design, lead] = [await role('Developer', 8, '1450'), await role('Tester', 7, '1100'), await role('Product designer', 9, '32000', 'month'), await role('Delivery lead', 10, '45000', 'month')];
const team = async (name, roles) => (await call('POST', `/plans/${plan}/teams`, { name, roles: roles.map(([roleId, quantity]) => ({ roleId, quantity })) })).id;
const teams = [await team('Payments squad', [[dev, 4], [test, 1.5], [lead, 1]]), await team('Onboarding squad', [[dev, 3], [test, 1], [design, 1]]), await team('Platform crew', [[dev, 2], [lead, 0.5]])];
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
  await call('POST', `/plans/${plan}/lines/${id}/teams`, { teamId: teams[t], allocation });
}
console.log(plan);

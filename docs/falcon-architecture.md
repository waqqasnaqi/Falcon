# Falcon: technical architecture

Companion to `falcon-rebuild-brief.md`. "R" numbers refer to requirements in that brief.

**Status:** built, except the migration from the current Falcon (section 10). The targets in section 11 are still proposals. Sections 1 to 14 are the design, kept up to date with the code. Sections 15 to 27 record what was decided at each stage, and section 28 covers running it on a server.

## 1. Assumptions

You have not given scale, hosting or technology limits, so this design assumes:

| Topic | Assumption | If wrong |
| --- | --- | --- |
| Organisation | One organisation per installation | Several customers in one system changes the data model; decide now |
| Scale | 300 users, 50 at once; 1,000 people; 50 plans of up to 500 lines | Ten times more needs stored totals, not a redesign |
| Hosting | One server that you run, with its own disk and no database product. It may be stopped, for example at weekends | Running two servers at once needs a database server; see section 16 |
| Team skills | TypeScript | See section 2 for what would change |

## 2. Recommendation

**One TypeScript application that keeps its data in one file (SQLite)**, divided internally into clear modules. No microservices, message queue or separate cache.

![Logical architecture: pages in the browser call one server. An access guard checks every request for data. Services use the business modules, which use the calculation engine and save to one data file.](diagram-logical.svg)

**Why this shape**

- Plan and Team Capacity now share people, teams and demand comparisons. Separate services would turn simple queries into network calls.
- Saves often touch several records and the audit log. One data file lets them succeed or fail together.
- The load is modest: calculation takes well under a second (section 5).

**Technology**

![Technical stack in six layers: interface, shared code, server, data, quality, and build and run.](diagram-stack.svg)

The versions in the diagram are from 27 December 2026. `package-lock.json` has the current ones.

| Layer | Choice | Reason |
| --- | --- | --- |
| Interface | React, Vite, TypeScript | Falcon is a signed-in, data-heavy tool with no need for search-engine pages |
| Routing and data | TanStack Router, Query and Virtual | Typed page addresses suit shareable filters. Virtual keeps large grids fast; the grids themselves are our own code |
| Design | Tailwind CSS tokens, Radix UI components | Accessible behaviour with full control of the look |
| Charts and timelines | Our own, in HTML and SVG | They share columns with the grids, which a chart library cannot do, and it is one dependency fewer |
| Kudos garden | Three.js | Draws the islands. Loaded only on that page |
| Server | Node.js (current long-term release), Fastify | Small and mature; one place to enforce permissions |
| Validation | Zod, shared by browser and server | Each rule is written once |
| Database access | Kysely and Node's built-in SQLite, with plain SQL migrations | Falcon relies on database constraints that many ORMs hide |
| Exact numbers | Decimals stored as text, decimal.js | Avoids rounding errors in money |

**Alternatives considered**

| Option | Why not |
| --- | --- |
| Next.js | Good, but its main strengths are public pages and server rendering. A single API is a clearer place to enforce permissions |
| Supabase with direct browser access | Quick to start, but hiding costs by field, merging edits and running calculations all need a server. It is also a hosted database, which you do not want to run |
| JSON files | Every save rewrites a whole file, a crash can leave half of one, and links between records are not checked. Backups are Excel instead, which people can read |
| PostgreSQL inside the app (PGlite) | Tested and rejected: it runs with disk syncing off, so a power cut could undo saves, and it let two servers open one folder |
| .NET or Java | Equally capable. Choose one if your team is stronger there; everything except the library names still applies |

## 3. Modules

| Module | Owns | May use |
| --- | --- | --- |
| Access | Logins, sessions, groups, access roles, access to areas | People, Workspace, Audit |
| People | Directory, countries, worker types, capabilities, organisation structure, who is in which team | Audit |
| Workspace | Time zone and first month of the financial year | Audit |
| Capacity | Leave, holidays, PIs, sprints, overrides | People, Audit |
| Plan | Plans, lines and their links, milestones, delivery teams, roles, cost groups, versions | People, Capacity, Audit |
| Cost | Rates, other costs, exchange rates, budget, actuals | Plan, Audit |
| Resourcing | Who fills each place in a delivery team | Plan, People, Audit |
| Kudos | Thank-yous | People, Workspace, Audit |
| Audit | Change history | None |

Any module may use the calculation engine. Modules call each other through published functions, never each other's tables. `architecture.test.ts` enforces this table.

Work that needs several modules sits above them, in `apps/server/src`: page views, Excel exports, backup and restore, erasing a person, and alerts.

```
apps/web          interface
apps/server       API and modules
packages/engine   calculations
packages/shared   validation, permissions, filter definitions
db/migrations     SQL
```

## 4. Database

**Conventions**

- Permanent IDs (UUID) everywhere, including sprints (D12).
- Business dates are stored as dates without times. "Today" uses one workspace time zone.
- Money keeps its original amount and currency.
- People, organisation teams and PIs are deactivated or soft-deleted, not erased. A person's details can be erased on request (section 23).

**Main tables**

| Area | Tables |
| --- | --- |
| Shared | `person` (optional `country_id` and `capability_id`), `worker_type`, `capability` (can be retired), `country` (weekend), `organisation_unit` (portfolio, area, team), `workspace_setting`, `team_allocation` (with start date) |
| Access | `user_account` (optional `person_id`), `session`, `sign_in_throttle`, `access_group`, `group_member`, `access_role`, `group_role`, `role_capability_level`, `role_page_level`, `role_permission`, `role_area_level`, `user_area_level` |
| Kudos | `kudos` |
| Plan | `plan` (status, committed, revision, and the calendar it follows), `plan_holiday` (only for a plan with its own calendar), `project_line`, `milestone`, `role` (optional `capability_id`), `delivery_team` (optional `organisation_team_id`), `delivery_team_role`, `line_team`, `resource_assignment`, `cost_group`, `plan_version` |
| Cost | `rate` (start date only), `cost_item`, `fx_rate`, `budget`, `actual` |
| Capacity | `holiday` (optional `country_id`), `leave_type`, `leave`, `pi`, `sprint`, `sprint_override`, `pi_record` (figures of a closed PI) |
| Other | `audit_entry` |

**Rules the database itself guarantees**

| Rule | Method |
| --- | --- |
| No overlapping leave for one person | Checked inside the save; saves run one at a time |
| No overlapping PIs, or sprints within a PI | Checked inside the save |
| One rate per role and start date | Unique constraint |
| Unique usernames regardless of case | Unique index on the name in lower case |
| Referenced records cannot be deleted | Foreign keys |
| Audit cannot be edited | Triggers refuse deletions always, and changes except to the wording of an entry while someone is being erased |

Rules spanning several rows are checked inside the save, and saves run one at a time, so two people cannot pass the same check together. These include cost-group cycles, overlapping actuals, 100% team allocation and the last active SuperAdmin.

## 5. Calculation engine

A standalone library: data in, results out. It has no database, clock or permission logic, so every rule in section 5 of the brief can be tested directly.

- **Cost:** a line is split into segments wherever the month or rate changes, then multiplied by the working days in each. This gives the same answer as costing every day, with far less work.
- **Capacity:** calculated per person, team and day. Sprint, month, quarter and range figures are sums of those days, so they always agree.
- **Explanations:** each result can return its inputs, which feeds the "how was this calculated?" view.
- **Closed PIs:** daily figures come from the saved snapshot.

**Calculate on request; do not store totals.** Stored totals can become outdated. I timed the core arithmetic with sample data:

| Test | Size | Time |
| --- | --- | --- |
| Typical plan: 500 lines, 24 months each | 144,000 segments | 0.10 s |
| Extreme plan: every line lasts 120 months | 720,000 segments | 0.29 s |
| Capacity: 1,000 people in two teams, one year | 522,000 daily values | 0.02 s |

These timings exclude database reads, leave lookups and sending results, so treat them as evidence that the approach is feasible, not as final performance. Plan results are kept in memory by plan revision, so repeat views are immediate and never outdated.

## 6. Permissions and security

**Every request follows the same path**

1. Find the session and confirm the user is active.
2. Work out their page levels and named permissions from their groups.
3. Compare with what the route requires: one page, any of several, or all of several.
4. Run the handler, then remove any fields the user may not see.

**Safeguards**

- **Denied by default:** the server refuses to start if a route has no declared permission.
- **Fields are removed on the server:** costs, contact details and leave types are never sent to people who cannot see them. This covers search, filters, charts, exports and audit entries.
- **Immediate changes:** permissions are read on each request, so removing access takes effect straight away.
- **Sign-in:** passwords hashed with Argon2id. Sessions are stored on the server, with secure, script-inaccessible cookies and protection against cross-site requests. Changing a password ends the user's other sessions, and a SuperAdmin setting one ends them all.
- **Throttling:** by username, as in R1, plus a limit per network address. Username throttling alone lets someone deliberately delay a colleague's sign-in.
- **Spreadsheet exports:** text starting with `=`, `+`, `-` or `@` is neutralised, so user-entered text cannot run as a formula.
- **Single sign-on:** not in scope, but sign-in is isolated so it can be added later.

## 7. Saving and concurrent edits (R6)

1. The browser sends only the changed fields, with the value each had when loaded.
2. The server saves if those fields are unchanged since then. Edits to other fields by other people do not matter.
3. If a field has changed, nothing is saved. The user sees both values and can reload and reapply.
4. A change to several records sends each one as it was shown. If any is newer, none is saved.
5. The change, its audit entry and the new plan revision are saved together.

Every plan page checks the revision number every 30 seconds and refreshes only when idle. Live co-editing would add complexity that the brief does not ask for.

## 8. Filters

Each view has one filter definition listing its fields, types and required permission. That definition produces the filter bar, checks the page address, builds the database query and labels exports. Adding a filter means adding one entry.

- **Before calculation:** filters such as dates, team, role, cost group and person.
- **After calculation:** filters on results, such as amount range, over-allocated or shortfall only.

## 9. Interface

- **Structure:** Plan, Team Capacity and Admin in one app shell, with the filter bar in the same place on every page.
- **Shared components, built first:** data grid with inline edit and paste, timeline, filter bar, period switcher, tree table, figure explanation panel.
- **Fewer screens:** details open in a side panel, keeping the user's place and filters.
- **States:** loading, empty, no permission, partial period and conflict are designed for every view.
- **Devices:** planning grids are designed for desktop. Recording leave and viewing the calendar work fully on phones.

## 10. Exports, backup and migration

- **Excel:** a small reader and writer in `excel.ts`, on `fflate`. ExcelJS is the usual choice, but it is unmaintained and depends on packages with known security flaws. Every page exports what it shows, with its filters and a summary, through the same permission check.
- **Workspace backup:** one Excel workbook, one sheet per table. Restore checks everything first, then applies it in one transaction. Logins and permissions are never in the file, so a spreadsheet cannot grant access; logins missing here are listed.
- **Safety copies:** complete copies of the data file, made at start, at stop, daily, and before every restore or upgrade. They can be restored from the Backup page. Keep them on another disk, and rehearse a restore before launch and then every quarter.

**Migration from current Falcon** (planned, not built)

1. Load the old export into temporary tables without changing it.
2. Match people, map statuses and convert permissions.
3. Produce a report of uncertain matches, access differences and rejected records.
4. Compare monthly costs per plan between old and new; explain every difference.
5. Repeat until clean, then run it once for real.

Costs should match, except possibly for yearly rates (D13). Sprint capacity will differ where D4 applies, so compare it against the corrected formula.

## 11. Proposed targets

| Area | Target |
| --- | --- |
| Speed (95% of requests) | Pages and filters under 1 second; saves under 0.5 seconds; exports under 10 seconds |
| Accessibility | WCAG 2.2 level AA |
| Browsers | Latest two versions of Chrome, Edge, Safari and Firefox |
| Availability | 99.5% of the hours you choose to run it. There is no second server to take over |
| Recovery | Stopping, a crash or a power cut loses no confirmed save. If the disk itself is lost, up to a day, or less if safety copies on another disk are more recent; restore service within 4 hours |
| Security | OWASP ASVS level 2; external penetration test before launch |

**Testing**

| Level | Covers |
| --- | --- |
| Engine | Every reference test in the brief, plus generated cases proving that days add up to sprints, months and quarters |
| API with real storage | Constraints, concurrent edits, all-or-nothing saves, and killing the server in the middle of saving |
| Permissions | Every route against every starting role, including hidden fields |
| Browser | The core journeys, with automated accessibility checks |

**Operations:** separate test and production environments, automated deployment, structured logs without personal data, error tracking and alerts (built: section 24).

## 12. Rules to confirm

The design exposed gaps in the brief. These defaults apply unless you change them.

| # | Gap | Proposed rule |
| --- | --- | --- |
| A1 | A custom date range can cut through a month, but one-off and annual costs have no exact day | Charge them on the line's start date or its anniversary. Monthly totals stay the same |
| A2 | Actuals are monthly, so they cannot be split by day | Budget and forecast filters use whole months only |
| A3 | "Today" depends on location | One workspace time zone, set by a SuperAdmin |
| A4 | Restoring an old plan version could exceed someone's 100% allocation if the plan is Committed | Show the same warning and confirmation as committing a plan |
| A5 | Plan versions may refer to people who have left | People are deactivated, never erased, unless an erasure request requires it; their name is then anonymised everywhere. Built: section 23 |

## 13. Main risks

| Risk | Response |
| --- | --- |
| Poor matching of duplicate people | Trial migration with real data during the plan stage |
| Editable grids take longer than expected | Build the shared grid first and test it with 500 lines |
| Users distrust changed capacity figures | Show the calculation; publish a before-and-after comparison |
| Hidden costs leak through a new feature | Field removal in one place, tested for every route |

## 14. First milestone

One thin, working slice that tests the riskiest parts:

> Sign in → create a plan → add a line → assign a delivery team → see its monthly cost → a user without cost permission sees the same page with no costs.

It exercises permissions, saving, audit, the engine, the grid and deployment before more features are built on them.

## 15. Second stage: plans, milestones and people

Built after the first milestone, with every push checked by GitHub (`.github/workflows/checks.yml`).

Decisions made while building it:

| Topic | Decision | Why |
| --- | --- | --- |
| Worker types | One workspace list, `worker_type`, instead of a list per plan | People are shared by every plan, so their type has to be too |
| Restoring a version | The current plan is saved as a version first. Status and Committed stay as they are now | A restore can be undone, and does not change what counts towards allocation |
| Versions and copies | Each module adds its own part through `registerPlanPart`. New plan tables must be added to the snapshot | One mechanism serves versions, duplicates and "copy setup from" |
| People with the same name | Allowed after a confirmation. Employee IDs and emails must be unique | Two people can share a name, but most repeats are mistakes |
| Contact details | Never written to the audit history, only that they changed | Nobody needs them there, and what is not stored cannot leak |
| Demand for capacity managers | View on the project plan, added by migration 008 | Demand shows the work in plans, so it needs that page. It brings no costs. A role someone had already given plan access keeps what they chose |
| Directory access | Plan managers read; resource and capacity managers write; others none | The agreed starting roles did not cover the directory. SuperAdmins can change this under Users and access |

## 16. Third stage: file storage, resourcing, Excel and backup

**Storage.** You asked for no database server. Falcon had not been used with real data, so its schema was started again as one SQLite file rather than converted. What that costs: one server only, no automatic takeover if it fails, and no network share for the data folder. At the assumed scale it is faster than before, because nothing crosses a network. If two servers are ever needed, Kysely and the SQL migrations keep the way back to PostgreSQL open.

| Topic | Decision | Why |
| --- | --- | --- |
| Confirmed saves | Each waits for the disk (`synchronous = full`) | The server is switched off at weekends, not always cleanly |
| Missing disk | A `DATA_DIR` that does not exist stops Falcon from starting, and an empty one is announced on the setup page | Otherwise a disk that is not connected looks like lost data |
| Password checks | The attempt is counted first and the slow check runs outside the save | One slow sign-in must not hold up everyone's saves |
| What a restore replaces | All plans and people. History only gains entries. Logins and permissions stay | History is evidence, and a spreadsheet must not grant access |
| Checking a backup | The whole restore is carried out and then undone | Problems are found for real, with the sheet and row |
| Excel exports | Same request as the page, so the same permission, filters and hidden fields | A separate route could leak costs |
| Open places | Need is limited to the team's places; work above 100% shows as team load | "5 open" in a team of 3 cannot be acted on |
| Over 100% | Checked day by day, across this plan and every Committed plan. An edit asks only if it makes a day worse | A monthly average hides a clash |
| Copied setup | People move with the plan's dates, by whole months where possible; those assigned to the end stay to the end | 1 April should stay 1 April |
| People who leave | Their place opens the day after they leave. Making someone inactive needs an end date | The vacancy would otherwise have no date |
| People filters | They choose who is listed and never change the figures | Hiding someone must not invent a vacancy |
| Employer and location | Shown in Resourcing only to people who can open the directory | They belong to the directory |

Node 22 still labels its built-in SQLite experimental. The SQLite library itself is mature; only Node's wrapper is new. It is used in one file, `sqlite.ts`, so it can be swapped.

## 17. Fourth stage: leave and capacity

This covers R23 to R30. The new tables arrive as a second migration, which adds to saved data without changing it; Falcon keeps a copy of the file first.

| Topic | Decision | Why |
| --- | --- | --- |
| One source | Every figure is a sum of the same daily values, from one function | Day, sprint, month and quarter cannot disagree |
| Time between sprints | Shown as a "No sprint" column | A sprint view that left it out would not match the month view |
| Teams over time | Each change of team is a dated set that replaces the one before. The first set also covers earlier dates | A move next month must not rewrite last month |
| Placement team | Dropped. Someone without a team counts at 100% under "Not in a team" | It was a second answer to "which team is this person in?" |
| Less than 100% | The rest of the person's time is not counted | This is how part-time work is entered |
| Private leave | Type and note are removed on the server. A type filter from someone who may not see types is ignored | Filtering by "Sick leave" would otherwise reveal it |
| Leave in the history | Dates are recorded. The type and note are recorded only as changed | History cannot be erased |
| Leave year | Dropped (D13) | Without allowances it affects nothing |
| Closing a PI | Its daily figures and team shares are kept. Leave stays editable | Late corrections must not change what was reported (D10) |
| Teams in a closed PI | Can be renamed but not deleted | The kept figures refer to them |
| Changing a PI's dates | Standard sprints follow. Sprints with their own dates stay, and the change is refused if one would fall outside | Falcon should not undo someone's arrangement |
| Deleting a PI | It is really deleted, not hidden, and only without overrides | History still records it |
| Demand | Work on every working day in the calendar the plan follows, not limited to 100% | A team asked for twice its time is what the page has to show |
| Unlinked delivery teams | Listed above the grid, with their days | Missing demand looks like spare capacity |
| Organisation links in a plan | Hidden from people who cannot open Capacity | They belong to Capacity |
| Older backups | Still restore. The new tables are emptied, with a note first, and leave types stay | Nobody could book leave without types |

Measured with 1,000 people in 50 teams and 3,000 bookings: capacity by sprint 0.08 s, 92 days by day 0.12 s, three years by month 0.21 s, demand 0.06 s, closing a PI 0.08 s.

## 18. Holidays by country

Each country has its own weekend and holidays, and each person can have a country. A third migration adds this without changing any figure: nobody has a country until someone sets one.

| Topic | Decision | Why |
| --- | --- | --- |
| No country | The person follows the standard calendar, which is the one everybody had before | Existing data and older backups keep working, and one-country workspaces see nothing new |
| With a country | Only that country's calendar applies, not the standard one as well | Adding both together would need exceptions for holidays a country does not share |
| Separate from Location | Country is its own field, and Teams can be filtered by location to set it for many people | Location is free text, so a typing change would silently change capacity |
| Regions | A "country" can be any place with its own holidays | Scotland or Kerala need the same thing |
| Sprint dates | Still built from the standard weekend, the same for everyone | A PI has one set of sprints |
| Working weekends | A sprint also counts the days of the weekend after it that some country works | Otherwise Sunday work in Egypt would fall between sprints, and sprint and month totals would differ |
| By day | A column is left out only when it is a weekend for everyone listed | |
| Changing someone's country | Applies to past dates too, except in closed PIs | Dated countries were not worth their cost for a rare move; see below |
| Deleting a country | Refused while anyone is in it, including people who have left. Its holidays go with it | Their capacity would quietly change |

**Limit to know about.** A country has no start date. When someone moves abroad, close the PI before changing their country, or its earlier figures are worked out with the new holidays.

## 19. Fifth stage: budget and actuals

This covers R19 to R22. A fourth migration adds the tables without changing any saved figure.

| Topic | Decision | Why |
| --- | --- | --- |
| Cost groups | Owned by Plan, not Cost | Lines and teams point at them, and versions must save both together |
| Which group a cost is in | The team's or other cost's own group, else the line's, else "Not in a cost group" | Each cost counts once |
| Other costs | Licences, equipment and similar, attached to a line and following its dates. Monthly (part months by calendar days), yearly (start date and each anniversary) or once | Without them the forecast covers people only, and actuals never match it |
| Costs directly in a group that has subgroups | A "Not in a subgroup" row | The brief had no place to record their actuals |
| An actual | Covers its group and everything inside. A second one above or below it in the same month is refused | Nothing counts twice |
| Zero and negative actuals | Zero replaces the forecast. Negative amounts are credits | |
| Expected total | Actuals, plus the forecast they do not cover | |
| Difference in a month | Shown only when actuals cover all the forecast in that row and period | A part-recorded month would look like a saving |
| Sentence and bar at the top | Always the whole plan, whatever the filters | The budget is for the whole plan |
| Typing over a sum | Not possible. A sum of recorded actuals is read-only | |
| Pasting | The whole block saves or nothing does. Empty cells leave what is there. Undo puts back the earlier values | |
| Two people | Every value carries what it replaces; a mismatch is refused | Same rule as everywhere (R6) |
| Currency | Budget and actuals keep the amount and currency they were entered in. A rate still in use cannot be deleted | |
| Versions | Save groups, other costs and the budget, never actuals. Restoring keeps actuals and any group or exchange rate they need | Actuals are facts, not plans |
| Versions saved before this stage | Restoring one keeps the present budget and groups | It says nothing about them |
| Copies | A duplicate has groups, other costs and budget. "Copy setup" has groups, rates and exchange rates. Neither has actuals | |
| Plan dates | Cannot be shortened past a recorded actual | The amount would disappear from view |
| Who sees it | The Budget page needs its page level and "View rates and costs" | The page is only money |

**Limits to know about.** There is one budget for the plan, not one per group or month. Actuals are typed or pasted; there is no link to a finance system.

Measured with 300 lines, 80 cost groups and 1,000 actuals: the budget view 0.07 s, saving the 1,000 pasted actuals 0.13 s, the Excel file 0.13 s, opening the page 0.4 s.

## 20. Sixth stage: plan overview

This covers the overview in R18, its Excel file in R8, and the budget filter on the plans list. No tables changed.

| Topic | Decision | Why |
| --- | --- | --- |
| Where the figures come from | The functions behind the Budget and Resourcing pages, read in one transaction | The overview cannot disagree with the page it links to |
| One time axis | Workstreams, cost and people share the same columns, instead of separate charts | A gap in people can be seen against the work and cost of the same month |
| Timeline | One row for each workstream, with milestones. Lines are on the project plan | 300 lines are not an overview |
| Needs attention | Late or at-risk lines and milestones, lines whose status has fallen behind their dates, people over 100%, places to fill, missing actuals. Each opens the page that shows it, filtered where a filter exists | The page answers "what do I do next" |
| Open places and overloads | From today on | A gap in the past cannot be filled |
| Filters | Month, quarter or year, and a range of months. They change the time panel only | Attention and expected cost are about the whole plan |
| Setup checklist | Only steps the reader can do, and gone once all are done or the plan is closed | |
| Opening a plan | The plans list opens the overview. A new plan still opens on Teams and rates | That is the first step, so it saves a click |
| Who sees what | Each part appears only for people who can open the page it comes from. The forecast needs "View rates and costs"; budget and actuals also need the Budget page | |
| Budget filter | Compares each plan's budget in that plan's currency. Ignored for people who cannot see budgets | Applying it would let someone find a budget by guessing |

**Limits to know about.** The budget filter does not convert between plans' currencies, because exchange rates belong to a plan; use it with the currency filter. Lines that have ended or should have started open the project plan without a filter, because it has none for that.

Measured with 300 lines, 70 cost groups in 10 areas and 1,000 actuals: the overview 0.14 s, the Excel file 0.27 s, opening the page 0.3 s.

## 21. Search and quick add

This completes R7. No tables changed.

| Topic | Decision | Why |
| --- | --- | --- |
| One control | A "Search or add" button on every page, or Ctrl K (⌘ K on a Mac). It finds records, goes to pages, lists recent ones and adds things | Separate search, recent and add menus would be three places to look |
| What it finds | Plans, lines, milestones, delivery teams, people and teams in the organisation | |
| Matching | Every word, in any order, across a record and its plan. At least one word must be in the record itself | "payments card" finds a line in Payments, but "payments" does not list everything in that plan |
| Order | Names that start with the words, then a word that does, then the rest. Closed plans last. Six of each kind, and it says when there are more | |
| Who finds what | Only records whose page the person can open, checked on the server | Same rule as everywhere (R2) |
| People | By name or employee ID, never by contact details | A match would confirm someone's email or phone |
| Adding | Lines, milestones, plans, people and leave, in the dialogs the pages already use, on top of the current page. Outside a plan, a line or milestone first asks which plan | Nobody loses their place |
| Recent pages | Kept in the browser as addresses. Names are fetched when shown | A shared computer does not reveal plan names, and deleted plans disappear by themselves |
| An open line | Is part of the page address | Search can open it, and it can be sent to someone |

**Limits to know about.** Recent pages do not follow someone to another computer. Archived lines, roles, cost groups, notes and descriptions are not searched; the filters on each page cover archived lines and descriptions.

Measured with 20,000 lines and 3,000 people: under 0.05 s for a search.

## 22. Calendars, access and settings

This closes the gaps found by checking the build against the brief. A fifth migration adds the calendar a plan follows and each user's last sign-in.

| Topic | Decision | Why |
| --- | --- | --- |
| A plan's calendar | It follows the standard calendar or a country's, both kept in Capacity, or keeps its own | A holiday is entered once and lowers capacity and cost together |
| Plans that existed before | Keep their own calendar, with the same weekend and holidays, until someone chooses another | An upgrade must not change a cost by itself. New plans follow the standard calendar |
| Changing a Capacity calendar | Raises the revision of every plan that follows it, and is recorded in each plan's history | Open pages pick up the new cost, and the plan's history explains it |
| Choosing "Only for this plan" | Starts as a copy of the calendar it followed | The cost stays the same until a day is changed |
| Hours in a working day | Set for each plan. Only hourly rates use it | |
| Forgotten passwords | A SuperAdmin sets a new one for someone else. It signs them out everywhere and lifts any sign-in delay | Falcon sends no email, so there is no link to send |
| When no SuperAdmin can sign in | `npm run reset-password`, on the server with Falcon stopped | Whoever can do that can already read the data file, so it opens nothing new |
| Roles and groups | Roles set a level for Plans, Capacity and People, single pages that differ, and extra permissions. A group holds roles. Neither can be deleted while in use | |
| My access | Every page and permission, and the groups that give it | People know what to ask for |
| History | One page over the same audit table, for SuperAdmins. Each plan keeps its own history page | It can show names from any plan, so it is not for everyone |
| Keeping history | For good | It is small, and a time limit would remove the evidence people look for |
| Financial year | Its first month is a workspace setting. The page says how many plans have yearly rates, because those are divided by the working days of that year | |
| Worker types | Can be renamed at any time, and deleted when no person, plan or saved version uses them | |
| Several values in one filter | The key is repeated in the address, and every such filter reaches the server as a list | One shape everywhere, whether one value or five |
| Named dates | The address keeps the name, such as `dates=this-quarter`. The server turns it into dates once, for pages and Excel files alike | A bookmark for "this quarter" stays right next quarter |
| Levels | Two: the main bar, then the pages inside a plan, Capacity or Admin. A line sets the pages for daily work apart from those for setting up | Everyone keeps the same places, and what is used rarely does not compete with what is used daily |
| Workload | Inside Capacity, beside Availability. The old address leads there | It answers the same question for one person that Availability answers for a kind of work |
| Team capacity | The page once called Available days | Next to Availability the two names could not be told apart. Available days is still the name of the figure |
| Another plan | The plan's name opens a list, and leads to the same page of the plan chosen, without filters | Comparing two plans took three clicks through the list of plans |
| Filters between pages | Each page in `navigation.ts` lists the filters it shares. Another plan starts afresh | |
| Cost page | One calculation, split eight ways. Rows of any split add up to the same total | |
| Opening an amount | Cost and Budget amounts open the lines behind them, biggest first, and each line opens its calculation | |
| Plan pages in a second bar | Like Capacity and Admin. Ten pages no longer fitted beside the plan's name, and the main pages stay one click away | |

**Limits to know about.** The Excel backup leaves out logins, roles and groups on purpose; safety copies on the server hold them. If a role is changed while Falcon is restored from a workbook, the role stays as it is now. A current sprint or PI can be chosen as a date range only by people who can open PIs, and only while there is one.

## 23. Stale saves, demand filters and removing people

A sixth migration adds the mark for erased people and the one exception to closed history.

| Topic | Decision | Why |
| --- | --- | --- |
| Stale saves | Access, team allocation, exchange rates, placements, countries and changes to several lines now say what they replace, like every other edit | A dialog left open could give back access that had just been removed |
| Demand filters | Chosen plans, and chosen delivery teams. Available days stay whole | The question is what this work needs. The page says that other work is left out, so spare days are not misread |
| Deleting a person | Only while no assignment, milestone, saved version, leave, sprint change, closed PI or login refers to them | It is for mistakes. Everyone else is made inactive |
| Erasing a person | SuperAdmins only, for someone inactive without an active login. The record stays, as "Former person" and a number | Past cost and capacity must not change because someone left |
| What goes | Name and earlier names, employee ID, contact details, employer, location, leave notes and sprint change reasons, in the record and in history | |
| History | Only the wording of an entry can change, and only inside an erasure. A trigger checks that who, what and when stay the same | The evidence stays, without the name |
| Restoring an older backup | Everyone erased since is erased again, inside the restore. History remembers who, and a restore never removes history | Otherwise one restore would undo a promise to someone |
| Deleted text in the file | `secure_delete` overwrites it | The name would otherwise stay readable in unused parts of the file |

**Limits to know about.** An erasure does not reach usernames, names typed into notes or as a plan's manager or sponsor, Excel files already downloaded, or safety copies. Copies clear out within 90 days, and can be deleted from the folder sooner. Where someone else has the same name, history entries that could mean either of them stay as they are. An older backup restored into a different Falcon, which has no record of the erasure, brings the details back.

## 24. Error alerts

A seventh migration adds `problem`, one row for each kind of thing that went wrong.

| Topic | Decision | Why |
| --- | --- | --- |
| What counts | A request that fails on the server, a page that breaks in a browser, a safety copy that fails, a nearly full disk, a crash, and ending without closing down | These are Falcon's faults. A refused save or a wrong password is not |
| Where they show | Admin, Problems, for SuperAdmins, with a count beside Admin | It works with nothing to set up |
| Telling someone | One webhook address, set on the server. Slack, Google Chat and anything that takes `{"text"}` work, and Teams gets a card | Falcon sends no email, and people already watch their chat |
| Address kept in the environment, not in Settings | It works like a password. In the data file it would travel in copies and be readable on a page. The page shows only the host | |
| What a message says | Which page or address failed and how often. Never the error text, an id or a name | Messages leave Falcon, and errors can quote what someone typed |
| How often | Problems that come within ten seconds go together, messages are at least five minutes apart, and a problem that goes on is repeated once a day | A flood gets muted |
| If a message cannot be sent | Kept, shown on the page, and tried again within the hour | |
| If a problem cannot be recorded | Still sent, from memory | A full disk stops both saving and recording |
| Problem number | Shown to the person who met it | "Problem 12" is easier to report than a description |
| Fixing | Marked by a SuperAdmin, and kept in history. Disk and copy problems close by themselves when they end. One that comes back is new again | |
| Disk warning | Below 500 MB, or three times the data file if that is more, checked hourly | A safety copy needs as much room as the data file |
| After an unexpected error | Falcon records it, tells someone, and ends | What is in memory can no longer be trusted. Whatever runs Falcon should start it again |

**Limits to know about.** A server that is switched off, or cut off from the network, cannot tell anyone. For that, let something outside check `/healthz`, only during the hours Falcon should be running. Errors from browsers point at built files, not at the original source.

## 25. Help

Help is one page, `/help`, with the jobs people do kept as data in `apps/web/src/journeys.ts`. The stages, the steps and the links all come from it. It opens with the jobs the reader can do; everyone else's are one click away.

- **It follows the reader's access.** Whether a job is theirs is worked out from the same rules as the navigation, so changed roles are respected. Jobs of others are shown too, so people know who to ask, but without links to pages they cannot open.
- **It opens where it is needed.** The Help link picks the job that uses the page someone is on.
- **It is kept true by tests.** Every button, field and filter it names has to exist in the source, each starting role has to be able to do its own jobs, and the browser test opens every link.
- **No screenshots or videos.** They go out of date without anyone noticing.

## 26. Editing in the project plan grid

This covers R12: working in the grid, the order of work, and moving lines by dragging. Migration 009 adds `line_dependency`.

| Topic | Decision | Why |
| --- | --- | --- |
| Links between lines | One kind: a line starts after another has ended, with a gap in days. A minus gap lets them overlap | It covers how plans are described in practice. The other three classic kinds are rarely used and easily misread |
| Links never move work by themselves | A line that starts too early is marked in the grid, on the overview and in a filter | Dates carry cost. A plan that rearranges itself is hard to trust |
| Moving a line | `move/preview` works out the dates, cost and later lines. `move` saves what was shown, and refuses if anything changed since | The person agrees to exactly what is saved |
| When it asks | Every drag. Typed dates only if other lines wait for the line | A drag is easy to do by accident; a typed date is deliberate |
| Later lines | Moved only as far as they must, keeping their length. Lines in progress, complete or cancelled stay | Free time between lines is kept |
| Undo | One request puts back every line of a move | |
| Touch | Bars do not drag with a finger; dates are typed | A finger on the timeline has to scroll it |
| Keyboard and screen readers | Everything a drag does is also in the cells, "Starts after" and the row menu | Dragging cannot be the only way |
| Zoom | Month, quarter or year, then closer with the buttons, a pinch, or Ctrl and scroll. Close up, the first day of each week is shown | The periods stay those of the other pages, and a drag can still land on a day |
| Pointing at a bar | Shows its details, and marks everything it waits for and everything that waits for it | A chain of work is hard to follow across many arrows |
| Movement | Bars, arrows and rows glide to where a change puts them. They follow a drag or pinch directly | It shows what a change did. It is off for people who ask for less movement |
| Order | Lines are listed by start date until someone drags one by the dots before its name, or uses Move up and Move down. Then that workstream keeps its order for everyone, in exports, copies and versions too. Migration 014 adds `position` | The order is part of how a plan is read, so it belongs to the plan and not to a browser |
| Sorting | A click on a column heading sorts the lines inside each workstream, for that visit only | Looking at the plan another way must not change it for others |
| Free chart libraries | SVAR and DHTMLX Community were compared in December 2026 and not used | They drag and link as well, but not with costs on the bars, typed rows, or a question before a move, and they leave critical path to paid editions |
| Code | `timeline.ts` holds the date arithmetic with tests, `PlanGrid.tsx` the grid, `MoveDialog.tsx` the question, `Dependencies.tsx` the links | |
| Columns | Month, quarter or year, with quarters and years of the financial year. A part of a year is drawn narrower than a whole one | The same periods as Cost, Budget and Resourcing. Weeks were removed: exact days are in the cells and shown while dragging |
| Dates on a plan's pages | A financial year of the plan, then a quarter or month of it, or the current month, quarter or year. Older links with other dates still work | Plans are funded and reported by financial year. History keeps exact dates, because it is about when something was changed |

## 27. Kudos garden

This covers R33. Migration 010 adds `kudos`, `role_area_level` and `user_area_level`. The drawing code comes from the "Kudos Garden" page in the Claude gallery; its storage, sign-in and team lists were left out.

| Topic | Decision | Why |
| --- | --- | --- |
| Islands | One per area in the organisation, worked out when the page loads | No second list of teams to look after. When someone changes team, their plot and flowers move with them |
| Someone in several teams | The team with the largest share today decides. Earlier name first if equal | A person has one plot, so nobody is thanked in the wrong place |
| Area access | Levels per role (`all`, `own` or one area), with an exception per user and area. Worked out on each request into `Access.areas` | It uses the same groups and roles as everything else; exceptions avoid a role for each combination |
| Starting access | Everyone sees every island and thanks in their own area (migration 011) | Recognition is worth more when others see it. A SuperAdmin can still hide an area from a role or a user |
| Hidden areas | The server leaves out their people, notes and names. Thanking there answers "not found" | A name in a list would already say too much |
| A giver in a hidden area | Shown by name beside the thank-you | A thank-you from nobody has little meaning |
| History | Records who gave, changed or removed a thank-you, never the note | Notes are personal, and erasing someone has to be complete |
| Drawing | `garden/engine` is the copied code, `layout.ts` decides what stands where (tested), `stage.ts` runs the scene, `Scene.tsx` adds labels and panels in HTML | Labels, panel and forms stay reachable by keyboard and screen reader |
| Loading | Three.js and the engine are one separate file, loaded only for the garden | No other page gets slower |
| Without WebGL | The page opens as a list | Everything in the garden is also in the list |
| Reduced motion | The scene stands still. Anyone can also pause it | |
| Slow computers | The garden first draws fewer pixels, then pauses its movement and says so. Anyone can start it again | Without a graphics card, as on many virtual desktops, constant drawing made every click on the page take over a second |
| Large gardens | Islands are built one per frame, the one in view first. From afar, detail smaller than a pixel is dropped and the scene is drawn 15 times a second | Tried with 12 islands, 300 people and 1,500 thank-yous. Building all of it at once froze the page for four seconds |

## 28. Deployment

Falcon runs on one Linux server that you already have, at an address such as `servername:9090`. The same package also runs on a Windows computer.

![Deployment: browsers reach Falcon on port 9090 over HTTP. A release replaces the program folder and never the data folder.](diagram-deployment.svg)

The steps and the files to use are in `deploy/README.md`.

| Topic | Decision | Why |
| --- | --- | --- |
| HTTP or HTTPS | Plain HTTP on port 9090 for now, on an internal network only | No certificate needed yet. **Passwords cross the network unencrypted**, so HTTPS should follow |
| Program and data | `/opt/falcon` and `/var/lib/falcon`, with `DATA_DIR` set to the second | Without `DATA_DIR` the data is inside the program folder, where replacing the whole folder deletes it |
| Windows and Linux | One package for both (`npm run package`). The server and its libraries are one file, so nothing is installed but Node.js | A library with compiled parts needs a different file on each system, so passwords use a WebAssembly Argon2id instead. Passwords saved before still work |
| Keeping it running | A system service, as its own user without a login, that can write only to the data folder. It starts Falcon with the server and again if it fails | Falcon ends itself after an unexpected error (section 24) |
| Address | Falcon needs the whole address, not a path such as `servername/falcon` | Its pages and API start at the root |
| HTTPS later | nginx holds the certificate and passes requests to Falcon on `127.0.0.1:4000` | Only settings change, not data |

**Tested** on Linux at an address other than `localhost`: first set-up, staying signed in, replacing the program without losing data, and resetting a password. GitHub runs all tests and the package on Windows and Linux at every push. **Not tested:** the service under a running systemd (its file was only checked), and nginx.

The diagrams are `docs/diagram-*.svg`. They are text, so change them with the code they describe.

## 29. Availability by capability

The Availability page under Capacity answers three questions: how much time is booked, how much is free, and who comes free when. It splits the answer by capability, area or team.

| Topic | Decision | Why |
| --- | --- | --- |
| Capability | One workspace list, starting with Development, Quality Assurance and Implementation. People and the roles in every plan use the same list | Free time and open places can be compared only if both use the same words |
| One each | A person has one main capability, and so has a role | Splitting someone's day between capabilities would need a second set of shares to keep up to date |
| Not set | Shown as its own row, with links to put it right | Leaving people out would make the totals disagree with Team capacity |
| Retiring | A retired capability stays where it is used, but cannot be chosen. Deleting works only when no person, plan or saved version uses it | Old plans keep their meaning |
| Allocated | A named person assigned in a Committed plan. An open place counts only as still needed | A place that nobody fills takes nobody's time |
| Free | Worked out for each person and day, so available is always allocated plus free | The figures come from the same daily capacity as Team capacity |
| Overbooked | Shown apart, never taken from the free days | Otherwise one person at 130% would hide a colleague who is free |
| Still needed | Compared day by day. Left out while filtering by person, type, country or location | Too many people in May do not fill a place in March, and an open place has no person to match |
| Whose row | Time follows the person's capability and team. An open place follows the role's capability and the delivery team's organisation team | A tester who fills a developer's place is still a tester's time |
| Coming free | Someone appears when a booking ends and leaves them with more free time on their next working day. Without chosen dates it looks at least six months ahead | Free time a few weeks after the dates shown still matters |
| Periods | Days, weeks, months (the usual view) or quarters, never sprints. Without dates it shows 4 weeks, 13 weeks, 6 months or 4 quarters from now. A week starts on the first working day of the standard calendar. By day, everyone's weekend is left out | Staffing is planned in calendar time, and not every team works in sprints. What a PI sets for its dates, such as 80% active capacity, still counts in the days |
| Access | Read on both Team capacity and Resourcing | It shows who works on which plan |
| Capacity managers | Their starting role gets View on Resourcing, added by migration 013 | Free capacity is their question too. It also opens Resourcing in each plan and Workload to them, but no costs, and they cannot assign anyone. A role that someone had already changed keeps what they chose |
| Older data | Versions and backups from before this keep the capabilities that are set now | They do not say what the capability was |

The calculation is in `packages/engine/src/availability.ts` and the page is put together in `apps/server/src/views/availability.ts`.

# Falcon: rebuild brief

Condensed from the Falcon functional specification: 80 numbered requirements reduced to 28, plus three new ones: demand against capacity (R29), capacity by period (R30) and availability by capability (R31).

- Sections 1–3 are the overview and features.
- Sections 4–5 are the requirements and calculation rules.
- Section 6 lists what was dropped or replaced.
- Section 7 records the design decisions, all applied in sections 4–5.

## 1. Overview

Falcon is a web application that answers three questions for a delivery organisation:

1. **What are we delivering, and who do we need?** Plans, work, teams and staffing.
2. **What will it cost?** Rates, budgets, actuals and forecast.
3. **How much capacity do we really have?** Leave, sprints and available days.

It has two workspaces, **Plan** (questions 1 and 2) and **Team Capacity** (question 3), plus **Admin**.

| User | Main job in Falcon |
| --- | --- |
| Delivery or programme manager | Build the plan, assign teams, track milestones and cost |
| Resource manager | Fill team roles with named people, spot vacancies and over-allocation |
| Finance or leadership | Review cost, variance and forecast; export reports |
| Team member | Record leave, see who is off |
| Team Capacity administrator | Run program increments (PIs), sprints, organisation and leave settings |
| SuperAdmin | Users, permissions, backup and restore |

**Two kinds of team**

- **Delivery team:** a plan's template of roles and quantities, such as 2 Developers and 1 Tester.
- **Organisation team:** a real unit in Team Capacity that people belong to.

**Core journeys**

- **Plan and cost:** create plan → add project lines → assign teams → see demand and cost → fill roles with people → track actuals.
- **Capacity:** set up organisation → people record leave → create PI and sprints → review and adjust available capacity.

## 2. Key features

| # | Feature | What it does | Priority |
| --- | --- | --- | --- |
| 1 | Access and admin | Sign-in, users, groups, roles, server-enforced permissions | Must |
| 2 | Plans | Multiple dated plans; create, duplicate, version | Must |
| 3 | Project plan | Work lines by workstream, inline and bulk editing, timeline, milestones | Must |
| 4 | Delivery teams, roles and rates | Delivery teams made of role quantities; dated rates per role | Must |
| 5 | Cost engine | Labour and non-labour cost by month, quarter and year, by cost group | Must |
| 6 | People and resourcing | One shared people directory; named people in team roles; filled, vacant and over-allocated views, including across plans | Must |
| 7 | Budget and forecast | Budget, actuals, variance, estimate at completion | Must |
| 8 | Leave | Self-service booking, team view and calendar | Must |
| 9 | Capacity | Available days by day, sprint, month and quarter; PI and sprint planning, overrides, leave impact | Must |
| 10 | Demand against capacity | Compare plan demand with available days for linked teams | Must |
| 11 | Availability | Available, allocated, free and still needed days by capability, team and area; who comes free and when | Must |
| 12 | Audit and versions | Who changed what; plan snapshots and restore | Must |
| 13 | Exports | Excel, from every page | Must |
| 14 | Backup, restore and legacy import | Workspace backup; one-off migration of old data | Must |
| 15 | Filtering | One consistent filter bar on every view: dates, people, teams, cost and more | Must |
| 16 | Global search, quick add | Find, go to or add anything from any page | Must |
| 17 | Kudos garden | Thank people. Each area is an island, where every thank-you grows a flower; who sees and thanks in which area is set by permission | Should |

## 3. Suggested build order

1. **Foundation:** sign-in, permissions, people directory, audit, calendars, app shell, shared filter bar.
2. **Plan core:** plans, project lines, milestones, teams, roles and rates.
3. **Cost engine:** build as a standalone, tested calculation module, then add cost views and budget.
4. **Resourcing:** assignments, cross-plan loading, staffing dashboard.
5. **Leave:** depends only on step 1, so it can run in parallel with steps 2–4.
6. **Capacity:** build the daily calculation first, then the sprint, month and quarter views. Needs leave and organisation.
7. **Demand against capacity:** needs steps 2 and 6.
8. **Exports, migration and search.** Prototype the migration during step 2 so it can test the data model, especially matching duplicate people.

## 4. Consolidated requirements

"Source" gives the original IDs.

### Access

| ID | Requirement | Source |
| --- | --- | --- |
| R1 | **Sign-in.** Every page and API request is authenticated. Usernames are unique and case-insensitive. Deactivated users are refused on their next request. Users can change their own password, which invalidates the old one. Administrator-set passwords have at least 12 characters. After five failures for a username, sign-in is delayed 30 seconds, doubling to a maximum of 15 minutes; success resets it. The first SuperAdmin is created at setup; failed setup never allows anonymous access. | SR-01, ACC-01, ACC-02, ACC-03, NFR-02 |
| R2 | **Permissions.** People get roles only through groups. A role gives None, Read or Write for a capability, and can set a different level for a page. It can also include named permissions (listed below). When someone has several roles, the highest level applies to each page. Access is denied by default and enforced on the server, including in exports and search; the interface shows only what is permitted. Changes apply from the next request. Users can view their own access and which group gave it. | SR-02, ACC-03, CAP-02 |
| R3 | **Administration.** SuperAdmin is set on the account, not through a group; SuperAdmins have full access. They manage users, groups and roles, set the workspace time zone, financial-year start and worker types, and see every change in one history. They can set a new password for anyone else, which signs that person out everywhere. If no SuperAdmin can sign in, a command on the server sets a new password. The last active SuperAdmin cannot be removed, demoted or deactivated. | ACC-04, ACC-05, ACC-06 |

**Access to areas in the Kudos garden**

For each area a role gives No access, See, or See and thank. It can do so for every area, for someone's own area (the area of their main team), and for single areas. The highest level from someone's roles applies. A SuperAdmin can replace it for one user and one area, up or down. Every starting role gives See in every area, and See and thank in people's own area. SuperAdmins see and thank everywhere.

**Named permissions**

| Permission | Allows |
| --- | --- |
| View rates and costs | Seeing rates, costs and budgets anywhere in Plan, including exports |
| View contact details | Seeing contact details in the people directory |
| Commit plan | Turning a plan's Committed setting on or off |
| Delete plan or restore version | Both actions on a plan |
| Manage others' leave | Booking, editing and deleting leave for other people |
| Manage PI | Activating, closing and reopening PIs |
| Override capacity | Changing a person's sprint allocation or days |

These add to page access and never replace it: for example, Commit plan also needs Write on Plans.

**Starting roles (confirmed)**

SuperAdmins can change these later.

| Role | Plan | Team Capacity | People directory | Named permissions |
| --- | --- | --- | --- | --- |
| Plan viewer | Read | None | None | None |
| Plan manager | Write | Read | Read | View rates and costs, Commit plan, Delete plan or restore version |
| Resource manager | Read; Write on Resourcing | Read | Write | View contact details |
| Finance | Read; Write on Budget, Roles and Rates | None | None | View rates and costs |
| Team member | None | Read; Write on Record Leave | None | None |
| Capacity manager | None; Read on Project plan and Resourcing | Write | Write | Manage others' leave, Manage PI, Override capacity |

### Shared behaviour

| ID | Requirement | Source |
| --- | --- | --- |
| R4 | **Validation and deletion.** Invalid changes are rejected with a clear error and nothing is saved; success is shown only after the save. Records in use cannot be deleted: teams, roles, role types, resources with assignment history, cost groups with children or actuals, organisation items and leave types. A person can be deleted only when added by mistake, so while nothing refers to them. The last plan cannot be deleted. | SR-03, SR-05, PLAN-11, DATA-01 |
| R5 | **Audit and versions.** Every change, including permission changes, records who, what and when. Audit entries cannot be edited, and are kept for good. One exception: when a SuperAdmin erases someone's personal details on request, their name is replaced in history too. Who did what and when never changes. Each plan shows its own history, and SuperAdmins see everything, in plans and outside them. Users can save and restore plan versions; restoring keeps the version history. | SR-06, DATA-07, DATA-10 |
| R6 | **Concurrent editing.** Edits to different fields are merged. A same-field conflict is rejected without overwriting, and the user is asked to reload and reapply. This includes changes to several records at once. If a save fails, the user can download the unsaved work. Open plans refresh periodically, but never during a field edit or open dialog. | DATA-02, DATA-03 |
| R7 | **Search and filters.** Every list, chart, grid and report uses the same filter bar, following the filter rules and table below. Plan has global search, recent pages and quick add, limited to what the user may access. | SR-04, PLAN-19 |
| R8 | **Exports.** Excel only, from every page, easy to read and with a summary. This includes the overview (cost by month, quarter and year, plus manpower), cost groups, own leave, and capacity by day, sprint, month or quarter. Exports respect the filters in use and state them in the file. | FIN-12, FIN-13, CAP-05, CAP-19 |
| R9 | **Backup, restore and migration.** A SuperAdmin can export and, after confirmation, restore Plan and Team Capacity data together. Backups include the people directory but exclude logins, permissions and credentials. Migration matches existing plan resources and Team Capacity users by employee ID or email; uncertain matches go to an administrator for review and are never merged automatically. Failures, corrupt data and incomplete exports are reported, never hidden or replaced with sample data. Schema-version-1 workspaces are upgraded with calculated costs preserved and obsolete vacancy records removed. Existing actuals are kept as whole-plan actuals. Plan and milestone statuses that differ from the new lists are mapped, with the mapping approved by a SuperAdmin. | DATA-04, DATA-05, DATA-06, DATA-08, DATA-11, NFR-03 |
| R31 | **Problems and alerts.** Failed requests, broken pages, failed safety copies, a nearly full disk and crashes are recorded for SuperAdmins, with repeats counted together, and can be sent to a chat service. Alerts never include what someone typed. | New (requested) |
| R32 | **Help.** A page for everyone who signs in shows how work moves between roles, and the steps of each job with links to the pages. It marks which jobs the reader can do. | New (requested) |
| R10 | **People and calendars.** One shared directory holds each person once: name, type, status and dates, with optional employee, employer, contact and location details. A login is optional and linked to the person. Plan assignments and Team Capacity allocations both refer to the directory but remain separate records. Contact details are visible only with permission. Holidays and weekends are entered once, in Team Capacity: a standard calendar and one for each country. A plan follows one of them (the standard calendar by default) or keeps its own, so a holiday lowers both capacity and cost. Hours in a working day are set for each plan (default eight) and turn hourly rates into daily costs. One workspace fiscal year (default April–March) sets quarters and years throughout. Weekends default to Saturday and Sunday. Team Capacity defaults: past edits restricted, ten-day sprints. | SR-07, NFR-04, PLAN-01, CAP-01 |

**Filter rules**

- **Combining:** several values in one filter widen the results; different filters narrow them.
- **Dates:** presets (today, this month, quarter, financial year, PI, sprint) or a custom range. Records show if they overlap the range; costs, demand and capacity count only the part inside it.
- **Consistent results:** filters apply to rows, totals, charts, drill-downs and exports alike.
- **Easy to use:** active filters are always visible and can be removed singly or all at once. They carry over between tabs where relevant, and are kept in the page address, so a filtered view can be shared or bookmarked.
- **Private by design:** filters never reveal hidden data. Cost filters need View rates and costs; leave type needs Manage others' leave, except on a person's own leave.

**Filters by view**

| View | Dates | People and teams | Cost and other |
| --- | --- | --- | --- |
| Plans | Plan dates | Sponsor, manager, department | Status, Committed, currency, budget range |
| Project plan and timeline | Line dates | Delivery team | Workstream, status, cost group, cost range, archived |
| Milestones | Target date, overdue | Owner | Status, workstream, linked line |
| Delivery teams, roles and rates | Rate effective date | Delivery team, linked organisation team, role, role type, grade | Rate range, currency |
| Resourcing | Assignment dates | Person, person type and status, employer, location, delivery team, role, role type, grade | Filled, vacant or over-allocated; Committed |
| Cost | Cost period | Delivery team, role, role type, grade | Cost group, workstream, line, line status, labour or non-labour, currency, amount range |
| Budget and forecast | Period | None | Cost group, actuals recorded or missing, over or under forecast |
| Leave and calendar | Leave dates, upcoming or past | Person, organisation team, area, portfolio, location | Leave type (if permitted) |
| Capacity | Day, sprint, month, quarter, PI or range | Person, person type, location, organisation team, area, portfolio | Available-days range, on leave, has override |
| Demand against capacity | As Capacity | Organisation team, delivery team, area, portfolio | Plan, Committed, shortfall only |
| Availability | Day, week, month, quarter or range | Person, person type, capability, location, organisation team, area, portfolio | Plan, Committed |
| People directory | Start and end dates | Name, organisation team, employer, location | Type, status, has login |
| Users and groups | Last sign-in | User, group, access role | Active or inactive |
| Audit | Change date | User | Plan, record type, action |

Cost cannot be filtered by named person, because it is calculated from role rates and quantities, not from who fills the role.

### Plan

| ID | Requirement | Source |
| --- | --- | --- |
| R11 | **Plans.** Create, select, edit, duplicate and delete. A plan has a name, currency, dates (maximum 120 months) and status (Draft, Active, On Hold, Closed). New and duplicated plans start as Draft. A new plan copies setup only: roles, rates, teams, cost groups, resource assignments and configuration. People are referenced, never copied. A duplicate also copies work, costs and milestones, but not actuals. Neither copies audit or versions. Each plan has a Committed setting, separate from its status and off by default; changing it needs permission and is audited. The selected plan is per user and part of the page address, so plans can be linked to and one user's choice never affects another's. A new workspace starts with "My first plan" in AED (FX rate 1) for the current calendar year. | PLAN-01, PLAN-02, PLAN-03, PLAN-04 |
| R12 | **Project lines.** Name, workstream, dates within the plan, and status (Not Started, Planned, In Progress, At Risk, Complete, Delayed, Cancelled); optional cost group and description. Lines can be put in any order within a workstream, or dragged to another one. Add, edit, duplicate, delete, archive and restore in the grid itself. A line can start after other lines, with a gap or overlap in days; lines cannot wait for each other in a circle, and one that starts too early is marked. Dragging a bar changes its dates only after a confirmation that shows the old and new dates, the change in cost and the later lines affected, which can move with it. Bulk-change dates, status, workstream or cost group, or archive, keeping existing overrides. The timeline is viewed by month, quarter or year, and a plan's pages are filtered by its financial years and their quarters and months. Duplicating copies assignments and cost items. Deleting removes them but keeps linked milestones, unlinked. | PLAN-05, PLAN-06, PLAN-07, PLAN-08 |
| R13 | **Milestones.** Name, target date within the plan and status (Planned, At Risk, Achieved, Missed); optional owner, notes and linked line. Linked milestones appear on the timeline. | PLAN-09 |
| R14 | **Delivery teams and roles.** A delivery team is a set of roles with quantities (fractions allowed), each role once. It can link to one organisation team; an organisation team can have many linked delivery teams. The link is optional and does not assign people. Roles have a grade (5–12) and a configurable type (default FTE, Flexi, Contract), shared with people. | PLAN-10 |
| R15 | **Assign delivery teams to lines.** By allocation percentage, with optional cost-group override and cost exclusion. Demand is role quantity × allocation. Loading above 100% in a month is highlighted, not blocked. | PLAN-12 |
| R16 | **Resources.** People from the shared directory hold dated assignments to team roles. Taking a person above 100% needs confirmation. The total covers the current plan plus all plans marked **Committed**, so drafts, scenarios and duplicates do not inflate it. Committing a plan lists anyone it would take above 100% and needs confirmation. Filling a role beyond its requirement is blocked. A transfer ends the old assignment and starts a new one. | PLAN-13, PLAN-14, PLAN-15, PLAN-16 |
| R17 | **Staffing view.** Required, filled, vacant and over-allocated by month, quarter and year, with coverage; filter by financial year, team, role and type. Vacancies are calculated. Past figures are approximate. | PLAN-18 |
| R18 | **Plan pages.** Overview (setup checklist, cost and staffing charts, timeline), Project plan, Milestones, Teams, Roles and Rates, Resourcing, Cost, Budget, Configuration and Audit. | PLAN-17 |

### Cost

| ID | Requirement | Source |
| --- | --- | --- |
| R19 | **Cost calculation.** Labour and non-labour costs follow section 5. A missing required rate or non-positive required FX rate is reported and not saved. Budgets and actuals keep their original amount and currency and are converted for display, so changing the plan currency never rewrites them. | FIN-01, FIN-02, FIN-03, FIN-04, FIN-05 |
| R20 | **Cost groups.** A tree with no cycles. Each cost counts once: its override group, else the line's group, else Unassigned, rolling up to parents. Deleting a childless group clears its references, but a group with recorded actuals cannot be deleted. Moving a group is rejected if it would make recorded actuals overlap. Cancelled, archived and excluded items cost nothing. | FIN-06, FIN-07, FIN-08 |
| R21 | **Cost reporting.** By month, fiscal quarter and financial year (default 1 April–31 March). Any amount can be opened to show its contributors and calculation. Partial periods are marked, not extrapolated. | FIN-09, FIN-11 |
| R22 | **Budget and forecast.** One total budget per plan, with monthly actuals, forecast, variance and estimate at completion. Actuals are recorded by month against a cost group, the costs in a group that are not in one of its subgroups, Unassigned or the whole plan, in a month-by-group grid that accepts pasted spreadsheet cells. An actual covers its group and every group below it; recording a second actual above or below it for the same month is rejected, so nothing counts twice. An actual, including zero, replaces the forecast it covers. Variance is actual against the live forecast, by group and period, so past variances change if rates, dates or teams are edited; the page and its exports state this and show the calculation date. Variance shows only when actuals cover all forecast cost in every month of the period. If actuals exist only at a higher level, lower groups show "Not available at this level". Estimate at completion is compared with the total budget. | FIN-10 |

### Team Capacity

| ID | Requirement | Source |
| --- | --- | --- |
| R23 | **Record leave.** People book, edit and view their own leave: type, dates, half days, note (200 characters). No approval and no allowance balance. Rejected if dates are reversed, longer than the leave type's maximum (default 60 calendar days), without working days or overlapping. Leave that has started is locked for ordinary users unless a setting allows it. Leave type and notes are visible only to the person and to those with Manage others' leave. | CAP-03, CAP-04, CAP-05 |
| R24 | **Leave views.** Colleagues see only "Away", not the leave type or note. Team view by month, quarter and year with holidays and sprint boundaries, the viewer first, and counts of people off today and this week. Monday-first monthly calendar with up to three names a day plus a count; select a day for details. | CAP-06, CAP-07 |
| R25 | **Organisation and settings.** Manage portfolios, areas, organisation teams, leave types (each with a maximum length), holidays, weekends (0–6 days), sprint length (1–30 working days) and the past-leave setting. Bulk holiday entry adds valid rows and reports skipped ones. Holidays and weekends can be set for each country; people without a country follow the standard calendar. Calendar changes recalculate leave counts. | CAP-08, CAP-09, CAP-10 |
| R26 | **PIs and sprints.** PIs have a unique name (80 characters), description (500) and non-overlapping dates (maximum 400 days). They start as Draft and can be activated, closed and reopened; one is active at a time. Closing a PI saves its daily capacity figures and makes the PI and its overrides read-only. Leave stays editable under the normal rules; later changes do not alter the closed figures. Reopening recalculates them. Sprints are generated by working-day length, ignoring holidays; the remainder is a Firebreak Sprint. Each sprint has a permanent ID that its settings and overrides attach to. They can be customised (up to 60, unique names, no overlaps, gaps allowed) or reset. Date changes preview their impact and need confirmation if overrides would be lost. A PI with overrides cannot be deleted; others are deleted, and stay in the history. | CAP-11, CAP-12, CAP-13, CAP-14, CAP-15, CAP-20 |
| R27 | **Allocation and overrides.** People are split across organisation teams up to 100%; someone without a team counts at 100% under "Not in a team". Allocations have start dates, so later changes do not rewrite past capacity. People can be excluded from PI planning. A bulk change that takes anyone above 100% is rejected entirely. On an open PI, a person's sprint allocation or days (−60 to +60 in half days) can be overridden with an audited reason (200 characters), and reset. | CAP-16, CAP-18 |
| R28 | **PI capacity view.** For a chosen PI: grid, sprint chart, leave impact, summary cards and PI management. Filters apply everywhere and subtotals match their children. Inactive or excluded people are omitted. Split people are never double-counted. Calculation follows section 5. | CAP-17, CAP-19 |
| R29 | **Demand against capacity.** By day, sprint, month or quarter, compare demand from linked delivery teams with the organisation team's available days, showing the surplus or shortfall. Demand covers Committed plans, plus one uncommitted plan the user chooses to test. It can be narrowed to chosen plans and delivery teams. Unlinked delivery teams are listed, so missing demand is visible. Users need Read access to both Plan and Team Capacity. | New (D2) |
| R30 | **Capacity by period.** Show available days by day, sprint, month or quarter for any date range, with or without a PI, by person, organisation team, area or portfolio. Users switch period without losing filters, and can open any figure to see working days, holidays, leave, active capacity, adjustments and shares. All periods add up from the same daily figures, so totals always agree; partial periods are marked. A person counts only between their start and end dates. The daily view shows up to 92 days at a time. | New (requested) |
| R31 | **Availability by capability.** A list of capabilities, such as Development, Quality Assurance and Implementation, that users can add to, rename and retire. Each person and each plan role has one. By day, week, month or quarter, show available, allocated, free and still needed days by capability, team or area, and open any figure to see the people and plans behind it. List who comes free, from which date, how much of their time, what ends and what they do next. Allocated means a named person assigned in a Committed plan, plus one uncommitted plan the user chooses to test. Overbooking is shown apart and never lowers anyone else's free time. Anyone without a capability appears under Not set. Users need Read access to Capacity and Resourcing. | New (requested) |

### Kudos garden

| ID | Requirement | Source |
| --- | --- | --- |
| R33 | **Kudos garden.** One island per area, with a plot for everyone in it who has been thanked. Someone's area is that of the team with the largest share of their time today. A thank-you has a person, a kind (thanks, kudos or shout-out) and an optional note of up to 140 characters; nobody can thank themselves. Limits: 20 a day, and two shout-outs a week. A flower is shown for 60 days, and the list keeps everything. The giver can change the note; the giver, the person thanked and SuperAdmins can remove it. The same content is available as a filtered list and in Excel | Added |

## 5. Calculation rules

Keep full precision and round only for display. Turn each rule into automated tests.

| Rule | Definition |
| --- | --- |
| Labour cost per working day | `daily rate × role quantity × allocation × FX` |
| Daily rate | Hourly × hours per day; monthly ÷ working days in that month; yearly ÷ working days in that fiscal year |
| Which rate applies | Latest rate starting on or before the date; if none, the earliest rate |
| FX | Source currency setting ÷ plan currency setting |
| Monthly cost item | Amount × quantity, prorated by calendar days in a partial month |
| Annual / one-off item | Annual: first month and each anniversary month. One-off: first month |
| Escalation | Compounds annually |
| Estimate at completion | Actuals recorded, plus forecast for every month and cost group not covered by an actual |
| FTE for a period | Average over all months, including zero months. A partial month is scaled by working days covered |
| Daily capacity (one person, one team) | `(1 − leave fraction) × active capacity × team share × person allocation` on a working day; 0 on weekends and holidays |
| Sprint capacity (days) | `max(0, (working days − holidays − leave) × active capacity + adjustment) × team share × person allocation` |
| Spreading a sprint adjustment over days | In proportion to each day's availability. If the person has none, evenly over the sprint's non-holiday working days |
| Month, quarter or range capacity | Sum of the daily figures, including adjustments |
| Demand for a period (days) | Sum over the period's dates of `role quantity × allocation` on each Plan working day of the assigned line; cancelled and archived lines excluded |
| Allocated, free and overbooked days | For each person and day: allocated is `available × min(assignments, 100%)`, free is the rest, and overbooked is `available × (assignments − 100%)` where above zero |
| Days still needed | For each Plan working day, delivery team and role: `max(0, places needed − places filled)`, added up |
| Active capacity | Sprint value, else PI value, else 100%. Dates outside any sprint use the PI value or 100% |
| Leave days | Working days excluding weekends and holidays; a working half day is 0.5 |

In the sprint formula, "working days" must exclude weekends only. Holidays are subtracted separately, so excluding them twice would understate capacity.

**Reference tests**

- 22 working days, 50% allocation, 2 Developers at AED 1,000 and 1 Tester at AED 500 → AED 27,500.
- 10-day sprint, 1 holiday, 80% active capacity, split equally between two teams → 3.6 days each. (The original formula gave 3.5.)
- 10-day sprint, 9 days' leave, 80% active capacity → 0.8 days.
- Sprint from 29 March to 9 April 2027, 80% active capacity, leave on 1 April → March 2.4 days, April 4.8 days, sprint 7.2 days.
- 10-day sprint, 1 holiday, 80% active capacity, +1 day adjustment → 8.2 days, and the daily figures also total 8.2.
- PI from 4 January to 31 March 2027 → six ten-day sprints plus a three-day Firebreak.
- Group P contains A (forecast 100) and B (forecast 50). Actual of 120 on A → estimate 170. Actual of 140 on P instead → estimate 140. Recording both in the same month → rejected.

## 6. Dropped or replaced

| Original | Treatment | Why |
| --- | --- | --- |
| Single-process write lock (DATA-09) | Replaced: Falcon keeps one data file, and saves run one at a time | You chose file storage |
| Prior-file and five-backup retention (part of DATA-07) | Replaced by dated safety copies and Excel backups | Kept for longer, and restorable from the app |
| Sequential restore with no rollback (part of DATA-06) | Replaced: a restore fully succeeds or changes nothing | A half-restored workspace is unsafe |
| Local bind address (NFR-01) | Moved to deployment configuration | Not a product requirement |
| HTTP Basic sign-in (NFR-02) | Replaced by secure sessions over HTTPS | Basic has no proper sign-out and resends the password on every request |
| Bootstrap credentials file (part of ACC-01) | Replaced by a one-time setup step | Same outcome, less to protect |
| Separate plan resources and Team Capacity people (part of SR-07, NFR-04, PLAN-13) | Replaced by one people directory (D1) | Shows over-allocation across plans; lets demand be compared with capacity |
| Direct grants, panel-level access and capability limits (part of SR-02, ACC-04 and section 2) | Replaced by group roles and named permissions (D3). Existing access is converted to groups; a SuperAdmin reviews every difference before go-live, and nobody gains access automatically | Makes it clear why someone has access |
| Rate end dates and overlap checks (part of FIN-03) | Replaced by a start date only | Gaps already fall back to the previous rate, so results are the same for valid data |
| Category and module on lines (part of PLAN-05) | Dropped | Workstream and cost group already sort lines, and nothing reported on these |
| Capability administrators (ACC-05, ACC-06) | Dropped: SuperAdmins manage access | Roles already allow settings pages to be handed over, so a second kind of administrator added rules without a new ability |
| Restoring Plan and Team Capacity separately (part of DATA-06) | Dropped: a backup is restored whole | They share people, teams and calendars, so half a restore would leave links to things that are gone |
| Saved filter sets (part of SR-04) | Dropped | A filtered page is its own address, so a bookmark does the same |
| Separate Plan and Team Capacity calendars (part of NFR-04) | Replaced: plans follow a Capacity calendar, or keep their own if they need to | Entering each holiday twice meant one of the two was wrong |

## 7. Decisions

All are agreed and applied. The right-hand column shows what was adopted.

| # | Issue | Decision |
| --- | --- | --- |
| D1 | **People existed twice,** as plan resources and as Team Capacity users. | **Agreed: one shared people directory.** Applied in R9, R10, R11, R16 and section 8. |
| D2 | **"Team" meant two things:** a role template in Plan, a real unit in Team Capacity. | **Agreed: delivery teams and organisation teams, with an optional link.** Applied in R14, R15, R25, R27 and R29. If agile release trains (ARTs) are needed, add them as a level above organisation teams. |
| D3 | **Permissions were over-complex:** four levels, direct and group grants, limits, overrides and legacy exceptions. | **Agreed: roles through groups only, at capability and page level, plus named permissions.** Applied in R2, R3 and section 6. |
| D4 | **Sprint capacity was understated for part-time availability.** Holidays and leave were deducted in full after active capacity was applied, which also made it impossible to split into days. | Apply active capacity after holidays and leave. Figures will differ from today's where active capacity is below 100% and there are holidays or leave. Applied in section 5. |
| D5 | **Sick leave is visible to colleagues.** Leave types appear in the team views, which may expose health information. | Show colleagues "Away"; limit type and notes to the person and authorised administrators. |
| D6 | **Variance is undefined.** The plan has one budget and monthly actuals, with no monthly budget or actuals by cost group. | Define variance as actual against forecast by period, and estimate at completion against total budget. Record actuals by cost group. Applied in R20, R22 and section 5. |
| D7 | **Changing currency rewrites recorded actuals.** | Store original amount and currency; convert for display. |
| D8 | **Audit is editable and capped,** so older evidence disappears. | Append-only, and kept for good, except for erasing a person's name on request. Applied in R5. |
| D9 | **The active plan is stored on the workspace,** so one user's selection could switch everyone's. | Make it per user and put the plan in the URL. |
| D10 | **Closing a PI locks overlapping leave,** which blocks late sick-leave corrections and may lock leave spanning an open PI. | Snapshot capacity at closure and leave the leave records editable under normal rules. |
| D11 | **The 60-day limit blocks parental and long-term leave.** | Make the maximum configurable by leave type. |
| D12 | **Sprint settings follow different keys:** active capacity uses sprint number, overrides use dates. Moving a boundary can attach settings to the wrong dates. | Give each sprint a permanent ID and attach both to it. |
| D13 | **Three year definitions:** plans default to a calendar year, finance runs from April, leave from January. Yearly rates do not say which year they divide by. | One configurable fiscal year for the workspace, used for yearly rates. The leave year was dropped: without allowances it affects nothing. |
| D14 | **Which plans count towards a person's total allocation?** Counting drafts and duplicates would create false over-allocation. | **Agreed: the current plan plus Committed plans only.** Applied in R11 and R16. |
| D15 | **What does variance compare actuals with?** A live forecast moves when the plan is edited; a saved baseline does not. | **Agreed: the live forecast.** Applied in R22. Past variances can therefore change after a period closes. |
| D16 | **Plan and milestone statuses, and what a duplicate includes, were not defined.** | **Agreed:** the status lists in R11 and R13; duplicates include milestones but not actuals. |

**Still missing from the specification**

| Item | Needed before |
| --- | --- |
| Performance, accessibility, browser and availability targets | Proposed in `falcon-architecture.md`, section 11; to confirm |

## 8. Core data model

- **Access:** User (login, → Person), Group (→ Access roles), Access role (capability and page levels, named permissions)
- **Plan:** Plan → Project line → Team assignment, Cost item; Milestone; Cost group (tree); Role → Rate; Delivery team (→ optional Organisation team) → Role quantity; Resource assignment (→ Person); Monthly actual (→ Cost group or whole plan); Version
- **Team Capacity:** Portfolio → Area → Organisation team; Capacity profile (→ Person) → Team allocation (dated); Leave (→ Person), Leave type; PI → Sprint → Person override
- **Shared:** Person (→ Capability), Capability (→ also from Role), Calendar (weekends, holidays), Audit entry

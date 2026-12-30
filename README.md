# Falcon

Plans, staffing and cost for delivery teams. The requirements are in `docs/falcon-rebuild-brief.md` and the design in `docs/falcon-architecture.md`.

Built so far: sign-in and permissions, plans with saved versions and history, the plan overview, search and quick add from every page, the project plan with monthly cost, work that waits for other work and bars that ask before they move, cost by team, role, grade and more, cost groups, other costs such as licences, budget and actuals, milestones, resourcing and workload, delivery teams and rates, the shared people directory, leave, holidays by country that also lower the cost of plans, capacity by day, sprint, month or quarter, demand against capacity, how much time is booked and free by capability and who comes free when, roles and groups, a history of every change, workspace settings, Excel exports from every page, backup and restore, erasing a former colleague's personal details on request, alerts when something goes wrong, a Kudos garden with an island for every area, and a Help page that draws who does what, step by step.

## Run it

You need Node.js 22.16 or later, on Windows or Linux. There is no database to install: Falcon keeps everything in one file.

Falcon runs on Windows and Linux. To use it rather than change it, follow [`deploy/README.md`](deploy/README.md): one package runs on both, with no libraries to install. To work on the code:

1. Copy `.env.example` to `.env` if you want to change any settings. Falcon reads it when it starts.

2. Install and start:

   ```bash
   npm install
   ```
   ```bash
   npm run dev
   ```

3. Open http://localhost:5173 and enter the setup code from the server log or your `.env`.

With Docker, always give it a volume, because that is where everything is saved:

```bash
docker run -p 4000:4000 -v falcon-data:/data -e SETUP_CODE=choose-one falcon
```

To fill an empty Falcon with sample plans and users:

```bash
node scripts/sample.mjs http://127.0.0.1:4000 YOUR_SETUP_CODE
```

It creates `admin`, `maya` (plan manager), `rana` (resource manager), `cara` (capacity manager), `omar` (team member), `finance` and `viewer`, all with the password `sample password 1`. Never run it on a real system.

## Your data

Everything is in one file, `falcon.db`, in the `data` folder or wherever `DATA_DIR` points. It is an SQLite file, so other tools can open it once Falcon is stopped.

- **Stopping the server is safe.** Every save reaches the disk before Falcon says it is saved. Stop it with Ctrl+C or `docker stop` so that it also makes a safety copy.
- **Keep the folder on a local or attached disk.** Network shares can break file locking, which Falcon relies on.
- **Keep it apart from the program on a server.** Set `DATA_DIR` to a folder outside it, so that replacing the program cannot delete the data. The steps and settings are in [`deploy/README.md`](deploy/README.md).
- **Run one Falcon per folder.** A second one refuses to start.
- **Safety copies** are made when Falcon starts, stops, restores or upgrades, and daily while it runs. The newest ten are kept, then one a day for 30 days; those made before a restore or upgrade are kept for 90 days. Set `BACKUP_DIR` to put them on another disk.
- **Backup** (SuperAdmins only) downloads everything except logins and permissions as one Excel workbook. Restoring checks the file, shows what would change, and makes a safety copy first.

To bring back a safety copy including logins, for example on a new server: stop Falcon, move `falcon.db` (and `falcon.db-wal`, if it is there) somewhere else, put the safety copy in its place under the name `falcon.db`, and start Falcon.

## When something goes wrong

Admin, Problems lists what failed: requests, pages, safety copies, a nearly full disk, and crashes. SuperAdmins see a count beside Admin.

To be told as it happens, create an incoming webhook in Slack, Teams or Google Chat, set `ALERT_WEBHOOK_URL` to its address, and restart Falcon. Set `APP_URL` too, so that alerts link to the page. Then choose **Send a test alert** on the Problems page. Alerts say what failed and how often, never what was in it.

- **Falcon ends itself after an unexpected error**, so let something start it again: `docker run --restart unless-stopped`, or a system service.
- **A server that is switched off cannot tell anyone.** Point an uptime checker at `/healthz`, for the hours you run Falcon.

## If a password is forgotten

A SuperAdmin can set a new one under Admin, Users and access. If no SuperAdmin can sign in, stop Falcon and run this in its folder. If Falcon keeps its data somewhere else, set `DATA_DIR` to that folder first:

```bash
npm run reset-password -- USERNAME
```

It prints a new password and signs that user out everywhere. Without a username it lists the SuperAdmins. With Docker, stop the container and use its volume:

```bash
docker run --rm -v falcon-data:/data falcon node apps/server/dist/reset-password.js USERNAME
```

## Check it

| Command | Checks |
| --- | --- |
| `npm run typecheck` | Types |
| `npm test` | Calculation engine, permissions, saving, backups, exports, and killing the server in the middle of saving |
| `npm run build && npm run e2e` | The whole journey in a browser, with accessibility scans, including a server restart and a restore. Needs Playwright with Chromium |

| `npm run package && npm run smoke` | The package people run: set up, stop, kill, start again and reset a password, with nothing installed |

GitHub runs all of them on Windows and Linux on every push, the package on the oldest and newest Node.js. It also builds the Docker image and checks that data survives a stop and start.

## Where things are

| Folder | Contents |
| --- | --- |
| `packages/engine` | Cost, staffing and capacity calculations, with no data access |
| `packages/shared` | Permissions, validation and API types used by browser and server |
| `apps/server` | API. `guard.ts` holds access checks and hidden fields |
| `apps/web` | Interface |
| `db/migrations` | Changes to the data file, applied at start, applied in name order. Never edit one that has been released |

## Designing with Claude Code

`.claude/settings.json` offers the [Elephant-Goldfish](https://github.com/google/elephant-goldfish-model) plugin to anyone who opens this repository in Claude Code. Start with `/egm:egm` and describe the task: it drafts a design, then reviewers who have not seen the conversation check it. It is third-party, so it is fixed to one reviewed commit. Read what changed before moving `ref` to a newer one.

The same file offers [Ponytail](https://github.com/DietrichGebert/ponytail), also third-party and fixed to one reviewed commit. It is on in every session and pushes for the smallest change that fully works. It runs small scripts at the start of a session and on each message, and keeps a log of session costs in `~/.config/ponytail` on your computer. Type `/ponytail lite` for a lighter touch or `/ponytail off` to stop it.

`.claude/skills/graphify` holds the [graphify](https://github.com/Graphify-Labs/graphify) skill, version 0.9.135, which maps the code so that you can ask questions about it. Type `/graphify .`. It installs its command the first time, which needs [uv](https://docs.astral.sh/uv/). The map goes in `graphify-out`, which Git ignores. To update the skill, run `graphify install --project` in a copy and take over only the skill folder, because the command also adds hooks that fail for anyone without graphify.

Four more skills are there as well. They are for Claude only and are not part of the app.

- `ui-ux-pro-max`, from [nextlevelbuilder/ui-ux-pro-max-skill](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) at `c5bf3c9`, under the MIT licence and without its own tests. It is a library of design guidance to search, and needs Python 3. Falcon keeps its own colours, type and wording, so take its palettes and styles as suggestions.
- `cinematic-scroll-storytelling`, from [MengTo/Skills](https://github.com/MengTo/Skills) at `e822e1e`, under the MIT licence. It is for landing pages, not for the screens people work in.
- `unslop`, from [heydamir/unslop](https://github.com/heydamir/unslop) at `86c7e48`, by Damir Sokolovsky, under CC BY 4.0. It finds and fixes interface work that looks machine-made. Falcon’s colours, type and wording win here too.
- `claude-automation-recommender`, from Anthropic’s [claude-code-setup](https://github.com/anthropics/claude-plugins-official/tree/main/plugins/claude-code-setup) at `c9308d8`. It suggests hooks, skills and connections for this repository and changes nothing itself.

## Rules worth knowing

- Falcon must run on Windows and Linux from the same files. Do not add a library with compiled parts to the server. Build paths with `resolve` or `join`, and keep npm scripts free of shell commands that exist on only one system.
- Every API route must declare who may use it, or the server will not start. `page` takes one page or a list where any is enough; `everyPage` needs all of them. Do not check a further page inside the route.
- Put money in response fields named `cost`, `costs` or `rates`. The server removes those from anyone without "View rates and costs". Add new names to `PROTECTED_FIELDS`.
- Change a plan only through `changePlan`. It checks, audits and updates the revision together.
- A new table that belongs to a plan must also be saved in versions and copies. See `modules/plan/snapshot.ts`.
- A new table must also be added to `BACKED_UP` or `NOT_BACKED_UP` in `backup.ts`, and a new page to `exports.ts`. A test fails if a table is forgotten.
- Never write contact details, or the type or note of someone's leave, to the audit history: only names can be erased from it.
- Report a failure nobody would otherwise see with `alerts.report`. Its title leaves Falcon, so never put anything in it that someone typed.
- The jobs on the Help page are in `apps/web/src/journeys.ts`. When a workflow changes, change them too. Tests check that every button they name is on a screen, and that each starting role can do its own jobs.
- A new place that stores someone's name or free text about them must be cleared in `removal.ts`, and must stop `removePerson`. `removal.test.ts` searches every table for traces.
- A save must say what it replaces: use `applyChanges`, or `outOfDate` when it covers several records.
- A plan's working days come from `getPlanCalendar`, never from `plan_holiday` directly: most plans follow a Capacity calendar. Changing one must call `CalendarChanged`, so plans that follow it get a new revision.
- A person's holidays and weekend come from `calendarsOf(settings)(person.countryId)`. Never use the standard calendar for a person directly.
- Every capacity figure comes from `getCapacity`, day by day. Add up its days rather than working a figure out another way, or totals stop agreeing.
- Whether time is booked or free comes from `useOfDays`, for each person and day. Adding up assignments across people instead would let someone overbooked hide someone free.
- Data saved by a released version exists now. Change tables only with a new file in `db/migrations`.
- Forecast, actual and difference come from `budgetFigures` in the engine. Actuals are facts: they are never copied with a plan or changed by restoring a version.
- A line's cost is its teams plus its other costs. Take totals from `calculateCosts`, never from the teams alone.
- Modules use each other only through their `index.ts`. A test enforces this.
- The overview works nothing out itself: its figures come from the same functions as the Budget and Resourcing pages (`readBudget`, `readResourcing`). Change a figure there, not in `views/overview.ts`.
- A filter on something a person may not see is ignored for them, never applied. Otherwise the results give it away.
- A new page goes in `apps/web/src/navigation.ts`, which feeds the top bar, search and recent pages. `carries` lists the filters it shares with its neighbours. A new kind of record to search goes in `views/search.ts`, with the page someone must be able to open to find it.
- Filters that take several values use `many`, `ids` or `words` in `schemas.ts` and always arrive as lists. Named dates such as `this-quarter` become real dates in one place, a hook in `app.ts`.

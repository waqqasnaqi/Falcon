# Falcon

Plans, staffing and cost for delivery teams. The requirements are in `docs/falcon-rebuild-brief.md` and the design in `docs/falcon-architecture.md`.

Built so far: sign-in and permissions, plans with saved versions and history, the project plan with monthly cost, milestones, delivery teams and rates, and the shared people directory. Resourcing, budgets, actuals, leave and capacity come next.

## Run it

You need Node.js 22 or later and PostgreSQL 16 or later.

1. In PostgreSQL, create a database and the restricted account:

   ```sql
   create role falcon_app login password 'change-me';
   create database falcon;
   ```

2. Copy `.env.example` to `.env`, fill it in, then load it into your terminal:

   ```bash
   set -a; . ./.env; set +a
   ```

3. Install, prepare the database and start:

   ```bash
   npm install
   ```
   ```bash
   npm run migrate
   ```
   ```bash
   npm run dev
   ```

4. Open http://localhost:5173 and enter the setup code from the server log or your `.env`.

To fill an empty Falcon with sample plans and users:

```bash
node scripts/sample.mjs http://127.0.0.1:4000 YOUR_SETUP_CODE
```

It creates `admin`, `maya` (plan manager), `rana` (resource manager), `finance` and `viewer`, all with the password `sample password 1`. Never run it on a real system.

## Check it

| Command | Checks |
| --- | --- |
| `npm run typecheck` | Types |
| `npm test` | Calculation engine, permissions and saving. **Recreates** the databases starting with `TEST_DB` on the server in `TEST_PG` (default `falcon_test_1`, `falcon_test_2` and so on, port 5544) |
| `npm run build && npm run e2e` | The whole journey in a browser, with accessibility scans. Needs Playwright with Chromium. **Recreates** the `falcon_e2e` database on the server in `E2E_PG` |

GitHub runs all three on every push, and also builds the Docker image and starts it.

## Where things are

| Folder | Contents |
| --- | --- |
| `packages/engine` | Cost calculation, with no database access |
| `packages/shared` | Permissions, validation and API types used by browser and server |
| `apps/server` | API. `guard.ts` holds access checks and hidden fields |
| `apps/web` | Interface |
| `db/migrations` | Database changes, applied in name order. Never edit one that has been released |

## Rules worth knowing

- Every API route must declare who may use it, or the server will not start.
- Put money in response fields named `cost`, `costs` or `rates`. The server removes those from anyone without "View rates and costs". Add new names to `PROTECTED_FIELDS`.
- Change a plan only through `changePlan`. It locks, checks, audits and updates the revision together.
- A new table that belongs to a plan must also be saved in versions and copies. See `modules/plan/snapshot.ts`.
- Never write contact details to the audit history: it cannot be edited or erased.
- Modules use each other only through their `index.ts`. A test enforces this.

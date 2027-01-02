# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

CVFL Portál: a Roblox football league portal. The UI, error messages and code comments are in Czech; keep new ones in Czech.

## Commands

```bash
npm install
npm start                 # node server.js (port 3000)
npm run dev               # node --watch server.js
node --check server.js    # syntax check
```

There is no build step, linter or test suite.

## Deploy

The backend runs on Render. The frontend is a Cloudflare Pages project built with `node scripts/build-web.js` (output `dist/`). Only paths listed in that script are published, so add new public files there. It moves `js/` and `css/` under `/v/<content hash>/` (cached for a year) and rewrites the `/js/`, `/css/` links in the HTML pages, so reference them only from HTML in that absolute form and use relative paths between modules.

## Architecture

One Express backend (`server.js`, all routes and logic) and a vanilla ES-module frontend (`index.html` + `js/`, no bundler, Tailwind from CDN, styles in `css/`). `server.js` also serves only `assets/`, `css/`, `js/` and the HTML pages; a new public file outside them needs its own route.

### Two databases

`DATABASE_URL` set → PostgreSQL (Supabase, production). Unset → SQLite (`DATABASE_FILE`, local).

- All queries go through `dbAll` / `dbGet` / `dbRun`, written with `?` placeholders and translated for Postgres. Inside `withDatabaseTransaction`, pass the transaction client as the third argument.
- The schema exists twice: `schema.sql` (SQLite) and `initPostgresDatabase()` in `server.js`. A schema change needs both, plus a migration (`ensureDatabaseColumn` / `ALTER TABLE ... IF NOT EXISTS`).
- Not every query is portable: `validateMatchSuspensions` uses `::timestamp`, which SQLite rejects.

### Caching (Supabase egress is limited)

The server keeps the data in memory and assumes a single instance:

- `cachedQuery()` caches each query separately (the `/api/state` ones are in `STATE_QUERIES`) and reloads it only when one of its listed tables is written. A new query or joined table must be added to that list, and a new `ON DELETE` foreign key to `DELETE_CASCADES`.
- A single-row `UPDATE matches ... WHERE id = ?` outside a transaction refetches only that match.
- Invalidation is automatic only for writes through `dbRun`. Raw `dbClient` writes must call `invalidateStateCache()` (and bump `authVersion` if permissions change).
- Bot syncs skip the database when the bot payload and the relevant tables are unchanged (full pass every 6 h). Manual edits in the database show up within 6 h, or immediately after a backend restart.
- A new table that affects permissions belongs in `TABLES_AFFECTING_AUTH`.
- An update that replaces an image must also set `updated_at`.
- Do not select `teams.logo` in list queries.
- Stadium images are files in `assets/stadiums/`; the database stores only the filename (`stadiums.image_file`). The legacy `image_data` column is cleared on startup.
- Periodic jobs should write only rows that changed, or they flush the cache every cycle.

### Frontend data flow

`/api/state` returns almost the whole dataset. `js/api.js` copies it into the shared mutable arrays in `js/state.js`, and each tab module renders from those. `js/main.js` polls with `?since=<version>&delta=1` (every 30 s during a match, otherwise every 2 min) and re-renders on change. The server answers with only the changed items (`buildStateDelta`; arrays are diffed by item `id`), and the client keeps the last state in `localStorage` across visits. Render bandwidth is limited, so keep polled responses small. Inline `onclick` handlers only work for functions exposed on `window` in `main.js`.

After a reload the portal renders from the cached session and state in `localStorage` and verifies the session in the background (`verifyCachedSession`); writes are blocked until the server answers, and `clearStateCache()` removes both.

`js/api.js` uses the page's own origin on `localhost` and the production API (`https://api.portal.cvfl.cz`) elsewhere.

Test login without Discord: run `npm start` and open `http://localhost:3000/api/auth/dev` (signs in as the owner). The route exists only with `NODE_ENV=development` and no `DATABASE_URL`.

### Hosts, auth and roles

- `portal.cvfl.cz` is the public portal, `admin.cvfl.cz` shows only the Admin, Týmy, Majitelé, Blacklist, Dresy and Finance tabs, `komise.cvfl.cz` only the disciplinary tab (`Admin` and `DK`), `rozhodci.cvfl.cz` shows only the Zápasy tab (`Admin`, `Referee_Manager`, `DK`, `Delegate`, `Referee`) plus the Delegace tab (nominations) and Správa rozhodčích (`/sprava`, referee list), both for `Admin`, `Referee_Manager`, `DK`. The Zápasy tab moved there from the portal, which redirects `/zapasy` to `rozhodci.cvfl.cz/zapasy`. The same referee tab on the portal is called Delegace and only shows (read-only) nominated matches and fully planned matches awaiting nomination; editing them and Správa rozhodčích exist only on `rozhodci.cvfl.cz`. Hostname checks live in `js/navigation.js`, `js/main.js` and `server.js`; a new host also needs CORS (`allowedOrigins`) and `AUTH_RETURN_ORIGINS`.
- Discord OAuth with cookie sessions. Anyone with a Discord account can sign in; accounts without a role see only the public portal tabs, and `/api/state` strips internal fields for them (new internal fields must be stripped there too). Everything under `/api` registered after `app.use('/api', requireAuthenticated)` needs login.
- Roles: `Admin`, `Referee_Manager`, `DK` (disciplinary committee), `Delegate`, `Referee`, `Team_Manager_<teamId>`. `OWNER_DISCORD_ID` has all of them. Everyone else has no role until they link a Roblox account (`resolveRoles` in `server.js`): only `Admin`, `Referee_Manager` and `DK` are assigned by hand (`discord_user_roles`); `Referee`/`Delegate` come from non-suspended `referees` and `Team_Manager_<teamId>` from `trainers` (Owner, Manager), matched case-insensitively by Roblox username. There are no invitations. Owners (with `ownership_percent`, summing to 100) and managers (max 3) are replaced together via `PUT /api/teams/:id/management` (the Majitelé tab, `/majitele`, on `admin.cvfl.cz`); There is no role switching: permissions of all assigned roles add up (`hasRole` / `canEditTeam` in `js/state.js`). Frontend permission checks are cosmetic; enforce them in `server.js` (`requireRoles`, `requireMatchEditor`).
- JSON bodies are limited to 100 kB; only signed-in team saves (`/api/teams`, logo) get 2 MB. A route that needs a larger body needs its own parser after `requireAuthenticated`.
- A middleware sends every mutating `/api` request to the Discord audit webhook (`AUDIT_WEBHOOK_URL`, batched in `queueAuditEntry`); nothing is stored in the database or shown on the site. Add new routes to `AUDIT_ROUTES` (Czech sentence per route) so their messages are readable; unknown routes fall back to a generic line. Without the env var the audit is silently off (a warning is logged at startup). The disciplinary log (`POST /api/audit-logs`) goes to its own webhook (`DK_AUDIT_WEBHOOK_URL`, falls back to `AUDIT_WEBHOOK_URL` when unset).

### Clubs, Discord and Roblox roles

- Owners and managers (`trainers`, called "trenér" in messages) are managed in `lib/club-routes.js`; `lib/discord-clubs.js` talks to Discord and Roblox. A person is stored only after every role is verified (`grant`), otherwise the added roles are removed. Their Roblox account must be the one linked on the portal to their Discord account. Only owners get and lose the team's Discord role; managers and capos keep whatever they have. Once a day `checkRoles` flags lost roles or memberships (log channel and the Majitelé tab). Without `DISCORD_BOT_TOKEN` and `ROBLOX_API_KEY` nobody can be appointed.
- The Můj klub tab (`js/club.js`) is visible to every signed-in user and manages a club only for its owners and managers (others get an explanation); only the club's owner can request or sack managers and edit the Discord invite. Its Zápasy page lists the club's matches; owners and managers open the match protocol there (`/muj-klub/zapis/<id>`, because `/zapasy` on the portal redirects to the referee site) and edit their own lineup and staff. A requested manager gets nothing until an Admin approves it in the feed on the Majitelé tab (`site_settings.manager_requests`).
- The site edits the Discord teams channel, but only after the bot has sent its capo list (`site_settings.bot_capos`).
- `bot/bot.py` runs on Wispbyte (not on Render) and handles capos and `/check-license`. It reads from `/api/bot/*` with `SITE_BOT_TOKEN`.
### Kits

- `lib/kit-routes.js` (Můj klub → Dresy in `js/club.js`; approvals in `js/kits.js`, `admin.cvfl.cz/dresy`, `Admin` only). Owners and managers submit a Roblox Shirt ID, optional Pants ID and main colour for the home, away, third and goalkeeper kit; it counts only after approval, and the previous approved kit stays valid meanwhile. Stored in `site_settings.team_kits`. Preview images are fetched from Roblox on demand, only IDs, names and creators are stored. Approved kits are public (team profile, match page, match protocol); `js/kit-colors.js` picks the away kit and warns officials about similar colours.

### Finance

- `lib/finance-routes.js` (UI `js/finance.js`). Table `budget_transactions`: the balance is the sum of a team's rows, the season net the sum since its last `net_reset` row without `opening`. Admins add and remove money and reset the net (`admin.cvfl.cz/finance`), `Admin` and `DK` fine clubs and cancel fines (disciplinary tab; a cancelled row becomes `fine_cancelled` and no longer counts), owners and managers read their own club (Můj klub → Finance). Starting values were copied once from the Player Management bot's `/budgets` (`site_settings.finance_seeded`); there is no sync with it.

### Admin notices

- `lib/admin-notify.js` posts to the Discord channel `ADMIN_CHANNEL_ID` (default in the file) whenever the admins have to do something, with a link. A new thing that waits for an admin should call `adminNotices.post` (or `update` for a lasting condition) under a unique key and `resolve` that key when it is sorted; the bot then edits the original message. Open message IDs live in `site_settings.admin_notices`. Leftover-role notices cannot be detected as fixed and stay open.

### Blacklist

- `lib/blacklist.js` (UI `js/blacklist.js`, `admin.cvfl.cz/blacklist`, `Admin` only) bans a Roblox and/or Discord account from being referee, manager, owner, or from the whole portal, permanently or until a date. Stored in `site_settings.blacklist`.
- It blocks new appointments and nominations, withholds the matching portal role and, for `portal`, refuses login. Adding an entry also removes the licence and club positions it covers, with their Discord and Roblox roles (`removeBanned` in both route modules); cancelling or expiry restores nothing. Owner shares are not recalculated, and capos (handled by the bot) are untouched. A new way of appointing someone must call `blacklist.assertAllowed`.

### Referees

- The portal is the only source of truth (`lib/referee-routes.js`, UI in `js/referee-admin.js`, the Správa rozhodčích tab on `rozhodci.cvfl.cz`; `Admin` and `Referee_Manager` edit, `DK` reads). The site's bot (`DISCORD_BOT_TOKEN`) hands out roles on the main and the referee-department Discord server plus the Roblox group, and posts the log messages.
- Appointment, unsuspension and "Doplnit role" are all-or-nothing and need the Roblox account linked to the person's Discord account, same as owners and managers. Suspending, removing and expiry always take effect; roles that could not be changed are reported.
- A suspended referee has no `Referee`/`Delegate` role on the portal. Expiry is checked every minute and always lifts the record; giving roles back on expiry, its messages and the daily role check (`site_settings.referee_role_check`) run only with `REFEREE_AUTO_ROLES=1`, which stays off while the old bot is running.
- Referees and delegates edit only matches they are nominated for and see only those on `rozhodci.cvfl.cz` (`canEditMatch` / `isNominated` in `js/state.js`, `requireMatchEditor`). `Admin`, `DK`, `Referee_Manager` edit all.
- Matches store officials by Roblox name: `referees.roblox_id` is used to follow renames. Nominations are validated (suspension, delegate flag, owner/manager/capo of a playing club) and invalid upcoming ones cleared by `pruneNominations`.
- `REFEREE_BOT_API_URL` / `_TOKEN` are only used once, to import suspension end dates from the retired bot (`site_settings.referee_import`).

### Discord bot sync

Players can be imported from an external bot API on a timer; the bot is then authoritative for those fields and the portal rejects edits to them. The contract is in `BOT_INTEGRATION.md`.

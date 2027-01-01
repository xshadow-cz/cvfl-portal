/**
 * Rozhodčí: licence, suspendace a jejich role na obou Discord serverech a v Roblox skupině.
 * Nahrazuje samostatného bota rozhodčích; zprávy posílá bot ligy do stejných kanálů.
 */

const { ClubError, escapeMarkdown, EMBED_COLOR } = require('./discord-clubs');

const LICENSES = ['A', 'B', 'C'];
const LICENSE_RANK = { C: 1, B: 2, A: 3 };
const ROBLOX_REFEREE_ROLE_ID = '70209799';
// Role na hlavním serveru a na serveru rozhodčích.
const MAIN_ROLES = { referee: '1449313440199082086', suspended: '1557123516992852008' };
const DEPARTMENT_ROLES = {
    referee: '1493962643449450502',
    suspended: '1557123406233862224',
    A: '1493962643449450497',
    B: '1493962643449450498',
    C: '1493962643449450499'
};
const DURATION_UNITS = { h: [60 * 60 * 1000, 'hod.'], d: [24 * 60 * 60 * 1000, 'dní'], m: [30 * 24 * 60 * 60 * 1000, 'měs.'] };
const SUSPENDED_COLOR = 0xff0000;
const ROLE_CHECK_MS = 24 * 60 * 60 * 1000;
const EXPIRY_CHECK_MS = 60 * 1000;

const nameKey = value => String(value || '').trim().toLowerCase();
const personOf = row => ({ robloxNick: row.roblox_nick, discordNick: row.discord_nick, discordId: row.discord_id });
const manualRemoval = (person, failed) => (failed.length ? [`${person.robloxNick}: ručně odeberte ${failed.join(', ')}.`] : []);
const manualAddition = (person, failed) => (failed.length ? [`${person.robloxNick}: ručně přidejte ${failed.join(', ')}.`] : []);

function createRefereeFeature({ clubFeature, dbGet, dbRun, loadRows, normalizeDiscordUsername, env = process.env }) {
    const { clubs, linkProblem, assertLinked } = clubFeature;
    const departmentGuildId = env.REFEREE_GUILD_ID || '1493962643411570830';
    const logChannelId = env.REFEREE_LOG_CHANNEL_ID || '1557074113208782929';
    const suspensionChannelId = env.SUSPENSION_LOG_CHANNEL_ID || '1493962644539834485';

    // Změny rozhodčích běží po jedné, aby se dvě akce nad stejným člověkem nepraly o role.
    let queue = Promise.resolve();
    const withLock = task => {
        const run = queue.then(task);
        queue = run.catch(() => {});
        return run;
    };

    const licenseRole = (person, license) => clubs.discordPermission(
        person, departmentGuildId, DEPARTMENT_ROLES[license], `Discord role Licence ${license}`);
    const baseRoles = person => [
        clubs.discordPermission(person, clubs.guildId, MAIN_ROLES.referee, 'Discord role rozhodčího (hlavní server)'),
        clubs.discordPermission(person, departmentGuildId, DEPARTMENT_ROLES.referee, 'Discord role rozhodčího (server rozhodčích)')
    ];
    const robloxRole = () => clubs.robloxPermission(ROBLOX_REFEREE_ROLE_ID, 'Roblox role rozhodčího ve skupině');
    const activeRoles = (person, license) => [...baseRoles(person), licenseRole(person, license), robloxRole()];
    const everyActiveRole = person => [...baseRoles(person), ...LICENSES.map(license => licenseRole(person, license)), robloxRole()];
    const suspendedRoles = person => [
        clubs.discordPermission(person, clubs.guildId, MAIN_ROLES.suspended, 'Discord role suspendace (hlavní server)'),
        clubs.discordPermission(person, departmentGuildId, DEPARTMENT_ROLES.suspended, 'Discord role suspendace (server rozhodčích)')
    ];
    const otherLicenses = (person, license) => LICENSES.filter(item => item !== license).map(item => licenseRole(person, item));

    const readSetting = async key => (await loadRows('settingsRaw')).find(setting => setting.key === key)?.value ?? null;
    const writeSetting = (key, value) => dbRun(
        'INSERT INTO site_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value',
        [key, value]
    );
    const readRoleCheck = async () => JSON.parse(await readSetting('referee_role_check') || 'null');

    async function findReferee(id) {
        const row = (await loadRows('refereesRaw')).find(referee => referee.id === id);
        if (!row) throw new ClubError('Profil rozhodčího nebyl nalezen.', 404);
        return row;
    }

    const parseLicense = value => {
        if (!LICENSES.includes(value)) throw new ClubError('Vyberte licenci A, B nebo C.', 400);
        return value;
    };

    // Stejná podoba zpráv, jakou posílal bot rozhodčích.
    async function postLog({ title, person, license, oldLicense, reason, duration, actorId, color = EMBED_COLOR, suspension = false }) {
        const lines = [
            `**Discord username:** ${person.discordId ? `<@${person.discordId}>` : escapeMarkdown(person.discordNick)}`,
            `**Roblox username:** ${escapeMarkdown(person.robloxNick)}`,
            ...(oldLicense
                ? [`**Původní licence:** Licence ${oldLicense}`, `**Nová licence:** Licence ${license}`]
                : [`**Licence rozhodčího:** Licence ${license}`]),
            ...(duration ? [`**Délka:** ${duration}`] : []),
            ...(reason ? [`**Důvod:** ${escapeMarkdown(reason)}`] : []),
            '------------------------------------',
            `**Provedl:** ${actorId ? `<@${actorId}>` : 'Portál'}`
        ];
        const embed = { title, description: lines.join('\n'), color };
        for (const channelId of new Set([logChannelId, ...(suspension ? [suspensionChannelId] : [])])) {
            await clubs.sendEmbed(channelId, embed);
        }
    }

    // Projde rozhodčí (všechny, nebo jednoho) a uloží, co komu chybí nebo přebývá.
    async function checkRoles(onlyId) {
        const referees = await loadRows('refereesRaw');
        const problems = [];
        let unknown = 0;
        for (const row of referees) {
            if (onlyId && row.id !== onlyId) continue;
            const suspended = row.status === 'Suspended';
            const result = await clubs.inspectList(
                personOf(row),
                person => (suspended ? suspendedRoles(person) : activeRoles(person, row.license)),
                person => (suspended ? everyActiveRole(person) : [...suspendedRoles(person), ...otherLicenses(person, row.license)])
            );
            if (result.discordId) {
                const problem = await linkProblem(result.discordId, result.robloxUserId, row.roblox_nick);
                if (problem) result.issues.push(problem);
            }
            if (result.unknown) unknown++;
            if (result.issues.length) {
                problems.push({ refereeId: row.id, robloxNick: row.roblox_nick, discordId: result.discordId, issues: result.issues });
            }
        }
        if (onlyId) {
            // Kontrola jednoho rozhodčího nemění čas denní kontroly.
            const previous = await readRoleCheck();
            const others = (previous?.problems || []).filter(problem => problem.refereeId !== onlyId);
            await writeSetting('referee_role_check', JSON.stringify({ checkedAt: previous?.checkedAt || null, problems: [...others, ...problems] }));
            return;
        }
        await writeSetting('referee_role_check', JSON.stringify({ checkedAt: new Date().toISOString(), unknown, problems }));
        await clubs.postProblems(problems.map(problem => {
            const mention = problem.discordId ? ` <@${problem.discordId}>` : '';
            return `**${escapeMarkdown(problem.robloxNick)}**${mention}: ${problem.issues.join(', ')}`;
        }), { title: '⚠️ Denní kontrola rozhodčích', channelId: logChannelId });
    }

    const recheck = id => {
        if (clubs.missingConfig().length) return;
        withLock(() => checkRoles(id))
            .catch(error => console.error('[CVFL Rozhodčí] Kontrola rolí selhala:', error.message));
    };

    async function register({ robloxNick, discordNick, license }, actorId) {
        const person = await clubs.resolvePerson({ robloxNick, discordNick });
        await assertLinked(person, 'nebyl zapsán');
        const duplicate = (await loadRows('refereesRaw')).find(row =>
            row.discord_id === person.discordId || nameKey(row.roblox_nick) === nameKey(person.robloxNick));
        if (duplicate) throw new ClubError(`${duplicate.roblox_nick} už má licenci rozhodčího (Licence ${duplicate.license}).`);

        const undo = await clubs.grantList(person, activeRoles(person, license), 'nebyl zapsán');
        let inserted;
        try {
            inserted = await dbRun(
                `INSERT INTO referees (roblox_nick, discord_nick, discord_id, license, status, registered_by)
                 VALUES (?, ?, ?, ?, 'Active', ?)`,
                [person.robloxNick, person.discordNick, person.discordId, license, actorId]
            );
        } catch (error) {
            await undo();
            throw error;
        }
        const failed = await clubs.changeList(person, suspendedRoles, false);
        await postLog({ title: 'Udělení licence rozhodčího', person, license, actorId });
        recheck(Number(inserted.lastID));
        return manualRemoval(person, failed);
    }

    async function changeLicense(id, license, actorId) {
        const row = await findReferee(id);
        if (row.license === license) throw new ClubError(`${row.roblox_nick} už má Licenci ${license}.`);
        let person = personOf(row);
        const suspended = row.status === 'Suspended';
        // Suspendovanému se mění jen zápis; roli licence dostane až po konci suspendace.
        if (!suspended) {
            person = await clubs.resolvePerson(person);
            await clubs.grantList(person, [licenseRole(person, license)], 'nezměnil licenci');
        }
        await dbRun('UPDATE referees SET license = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [license, id]);
        const failed = suspended ? [] : await clubs.changeList(person, resolved => otherLicenses(resolved, license), false);
        const title = LICENSE_RANK[license] > LICENSE_RANK[row.license] ? 'Povýšení rozhodčího' : 'Snížení licence rozhodčího';
        await postLog({ title, person, license, oldLicense: row.license, actorId });
        recheck(id);
        return manualRemoval(person, failed);
    }

    async function suspend(id, { amount, unit, reason }, actorId) {
        const row = await findReferee(id);
        if (row.status === 'Suspended') throw new ClubError(`${row.roblox_nick} už suspendovaný je.`);
        let until = null;
        let duration = 'Trvalý (Permanent)';
        if (unit !== 'perm') {
            if (!Object.hasOwn(DURATION_UNITS, unit) || !Number.isInteger(amount) || amount < 1 || amount > 10000) {
                throw new ClubError('Zadejte délku suspendace jako kladné celé číslo.', 400);
            }
            const [milliseconds, label] = DURATION_UNITS[unit];
            until = new Date(Date.now() + amount * milliseconds).toISOString();
            duration = `${amount} ${label}`;
        }
        await dbRun(
            "UPDATE referees SET status = 'Suspended', suspension_reason = ?, suspended_until = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            [reason, until, id]
        );
        const person = personOf(row);
        const notRemoved = await clubs.changeList(person, everyActiveRole, false);
        const notAdded = await clubs.changeList(person, suspendedRoles, true);
        await postLog({
            title: 'Suspendace rozhodčího', person, license: row.license, reason, duration, actorId,
            color: SUSPENDED_COLOR, suspension: true
        });
        recheck(id);
        return [...manualRemoval(person, notRemoved), ...manualAddition(person, notAdded)];
    }

    const clearSuspension = id => dbRun(
        "UPDATE referees SET status = 'Active', suspension_reason = NULL, suspended_until = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        [id]
    );

    // Ruční zrušení: nejdřív všechny role (všechny, nebo nic), teprve pak zápis.
    async function unsuspend(id, actorId) {
        const row = await findReferee(id);
        if (row.status !== 'Suspended') throw new ClubError(`${row.roblox_nick} není suspendovaný.`);
        const person = await clubs.resolvePerson(personOf(row));
        await assertLinked(person, 'zůstává suspendovaný');
        const undo = await clubs.grantList(person, activeRoles(person, row.license), 'zůstává suspendovaný');
        try {
            await clearSuspension(id);
        } catch (error) {
            await undo();
            throw error;
        }
        const failed = await clubs.changeList(person, suspendedRoles, false);
        await postLog({ title: 'Zrušení suspendace', person, license: row.license, actorId, suspension: true });
        recheck(id);
        return manualRemoval(person, failed);
    }

    // Vypršelá suspendace končí vždy; co se nepodaří vrátit na rolích, ukáže kontrola.
    async function expire(id) {
        const row = await findReferee(id);
        if (row.status !== 'Suspended' || !(Date.parse(row.suspended_until) <= Date.now())) return;
        await clearSuspension(id);
        const person = personOf(row);
        const notAdded = await clubs.changeList(person, resolved => activeRoles(resolved, row.license), true);
        const notRemoved = await clubs.changeList(person, suspendedRoles, false);
        const problems = [...manualAddition(person, notAdded), ...manualRemoval(person, notRemoved)];
        if (problems.length) console.warn(`[CVFL Rozhodčí] Konec suspendace: ${problems.join(' ')}`);
        await postLog({
            title: 'Automatické ukončení suspendace', person, license: row.license,
            actorId: clubs.missingConfig().length ? null : await clubs.botId().catch(() => null),
            suspension: true
        });
        recheck(id);
    }

    async function remove(id, actorId) {
        const row = await findReferee(id);
        await dbRun('DELETE FROM referees WHERE id = ?', [id]);
        const person = personOf(row);
        const failed = await clubs.changeList(person, resolved => [...everyActiveRole(resolved), ...suspendedRoles(resolved)], false);
        await postLog({ title: 'Odebrání licence rozhodčího', person, license: row.license, actorId });
        // Odebraný rozhodčí nesmí zůstat v nálezech kontroly.
        const check = await readRoleCheck();
        if (check) {
            await writeSetting('referee_role_check', JSON.stringify({ ...check, problems: check.problems.filter(problem => problem.refereeId !== id) }));
        }
        return manualRemoval(person, failed);
    }

    // Srovná role podle zápisu: doplní chybějící a odebere ty, které nepatří.
    async function syncRoles(id) {
        const row = await findReferee(id);
        let person = personOf(row);
        let warnings;
        if (row.status === 'Suspended') {
            clubs.requireConfig();
            const notRemoved = await clubs.changeList(person, everyActiveRole, false);
            const notAdded = await clubs.changeList(person, suspendedRoles, true);
            warnings = [...manualRemoval(person, notRemoved), ...manualAddition(person, notAdded)];
        } else {
            person = await clubs.resolvePerson(person);
            await assertLinked(person, 'nedostal role');
            await clubs.grantList(person, activeRoles(person, row.license), 'nedostal role');
            const failed = await clubs.changeList(person, resolved =>
                [...suspendedRoles(resolved), ...otherLicenses(resolved, row.license)], false);
            warnings = manualRemoval(person, failed);
        }
        recheck(id);
        return warnings;
    }

    async function expireDue() {
        const due = (await loadRows('refereesRaw')).filter(row =>
            row.status === 'Suspended' && row.suspended_until && Date.parse(row.suspended_until) <= Date.now());
        for (const row of due) await withLock(() => expire(row.id));
    }

    // Jednorázově převezme z bota konce běžících suspendací, ty portál dřív neukládal.
    async function importSuspensionEnds() {
        const url = (env.REFEREE_BOT_API_URL || '').trim();
        const token = (env.REFEREE_BOT_API_TOKEN || '').trim();
        if (!url || !token || await readSetting('referee_import')) return;
        const response = await fetch(url, {
            headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(15000)
        });
        if (!response.ok) throw new Error(`Bot rozhodčích vrátil HTTP ${response.status}.`);
        const payload = await response.json();
        if (payload?.complete !== true || !Array.isArray(payload.referees)) throw new Error('Bot rozhodčích nevrátil úplný seznam.');
        let imported = 0;
        for (const referee of payload.referees) {
            const until = Date.parse(referee.suspended_until);
            if (!referee.is_suspended || Number.isNaN(until)) continue;
            const result = await dbRun(
                "UPDATE referees SET suspended_until = ? WHERE discord_id = ? AND status = 'Suspended' AND suspended_until IS NULL",
                [new Date(until).toISOString(), String(referee.discord_id)]
            );
            imported += result.changes;
        }
        await writeSetting('referee_import', new Date().toISOString());
        console.log(`[CVFL Rozhodčí] Z bota převzaty konce suspendací: ${imported}. REFEREE_BOT_API_URL a REFEREE_BOT_API_TOKEN už můžete smazat.`);
    }

    let started = false;
    function start() {
        if (started) return;
        started = true;
        const run = (task, label) => () => task().catch(error => console.error(`[CVFL Rozhodčí] ${label}:`, error.message));

        const importEnds = run(importSuspensionEnds, 'Převzetí suspendací z bota selhalo');
        // Se zpožděním: u SQLite se start volá dřív, než server dokončí načítání.
        setTimeout(importEnds, 3000).unref?.();
        setInterval(importEnds, 60 * 60 * 1000).unref?.();

        const expiry = run(expireDue, 'Ukončení suspendací selhalo');
        setTimeout(expiry, 15000).unref?.();
        setInterval(expiry, EXPIRY_CHECK_MS).unref?.();

        if (clubs.missingConfig().length) return;
        // Čas poslední kontroly je v databázi, takže restart ji nezopakuje ani neztratí.
        const daily = run(async () => {
            const last = Date.parse((await readRoleCheck())?.checkedAt || '') || 0;
            if (Date.now() - last >= ROLE_CHECK_MS) await withLock(() => checkRoles());
        }, 'Denní kontrola selhala');
        setTimeout(daily, 90000).unref?.();
        setInterval(daily, 60 * 60 * 1000).unref?.();
    }

    function registerRoutes(app, requireRoles) {
        const managers = requireRoles('Admin', 'Referee_Manager');
        const action = (handler, fallback) => async (req, res) => {
            try {
                const id = req.params.id === undefined ? null : Number(req.params.id);
                const warnings = await withLock(() => handler(req, id));
                res.json({ success: true, warnings });
            } catch (error) {
                if (error instanceof ClubError) return res.status(error.status).json({ success: false, error: error.message });
                console.error(`${fallback}:`, error);
                res.status(500).json({ success: false, error: `${fallback}.` });
            }
        };

        app.post('/api/referees', managers, action((req) => {
            const robloxNick = typeof req.body?.robloxNick === 'string' ? req.body.robloxNick.trim() : '';
            const discordNick = normalizeDiscordUsername(req.body?.discordNick);
            if (!robloxNick || !discordNick || robloxNick.length > 100 || discordNick.length > 100) {
                throw new ClubError('Vyplňte Roblox i Discord username.', 400);
            }
            return register({ robloxNick, discordNick, license: parseLicense(req.body.license) }, req.auth.discordId);
        }, 'Rozhodčího se nepodařilo zapsat'));

        app.put('/api/referees/:id', managers, action(async (req, id) => {
            const { isDelegate, license } = req.body || {};
            if (license !== undefined) return changeLicense(id, parseLicense(license), req.auth.discordId);
            if (typeof isDelegate !== 'boolean') throw new ClubError('Pole isDelegate musí být boolean.', 400);
            await findReferee(id);
            await dbRun('UPDATE referees SET is_delegate = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [isDelegate, id]);
            return [];
        }, 'Profil rozhodčího se nepodařilo upravit'));

        app.delete('/api/referees/:id', managers, action((req, id) => remove(id, req.auth.discordId),
            'Licenci se nepodařilo odebrat'));

        app.post('/api/referees/:id/suspension', managers, action((req, id) => {
            const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : '';
            if (!reason) throw new ClubError('Napište důvod suspendace.', 400);
            return suspend(id, { amount: Number(req.body.amount), unit: req.body.unit, reason }, req.auth.discordId);
        }, 'Rozhodčího se nepodařilo suspendovat'));

        app.delete('/api/referees/:id/suspension', managers, action((req, id) => unsuspend(id, req.auth.discordId),
            'Suspendaci se nepodařilo zrušit'));

        app.post('/api/referees/:id/roles', managers, action((req, id) => syncRoles(id),
            'Role se nepodařilo doplnit'));
    }

    // Pro příkaz /check-license v botovi ligy. Chrání ho token bota (viz registerBotRoutes v club-routes).
    function registerBotRoutes(app) {
        app.get('/api/bot/referees/:discordId', async (req, res) => {
            try {
                const row = (await loadRows('refereesRaw')).find(referee => referee.discord_id === req.params.discordId);
                // SQLite i Postgres ukládají čas bez pásma v UTC.
                const createdAt = row?.created_at instanceof Date
                    ? row.created_at.toISOString()
                    : row?.created_at ? `${String(row.created_at).replace(' ', 'T')}Z` : null;
                res.json({
                    success: true,
                    referee: row ? {
                        robloxNick: row.roblox_nick,
                        license: row.license,
                        suspended: row.status === 'Suspended',
                        suspendedUntil: row.suspended_until || null,
                        suspensionReason: row.suspension_reason || null,
                        registeredBy: row.registered_by || null,
                        createdAt
                    } : null
                });
            } catch (error) {
                console.error('Licenci se nepodařilo načíst:', error);
                res.status(500).json({ success: false, error: 'Licenci se nepodařilo načíst.' });
            }
        });
    }

    return { registerRoutes, registerBotRoutes, start };
}

module.exports = { createRefereeFeature };

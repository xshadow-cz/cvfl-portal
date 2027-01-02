/**
 * Kluby: majitelé a trenéři (s rolemi na Discordu a Robloxu), záložka Můj klub
 * a rozhraní pro Discord bota, kterému zůstala jen správa capo.
 */

const crypto = require('crypto');
const { createDiscordClubs, ClubError, POSITIONS, escapeMarkdown } = require('./discord-clubs');
const { matches, covers } = require('./blacklist');

const MAX_TEAM_MANAGERS = 3;
const INVITE_PATTERN = /^https:\/\/(?:discord\.gg|discord\.com\/invite)\/[\w-]{2,100}$/;
const CHANNEL_DEBOUNCE_MS = 3000;
const ROLE_CHECK_MS = 24 * 60 * 60 * 1000;
const NOT_LINKED = 'nemá na portálu propojený Roblox účet';
const OTHER_ACCOUNT = 'má na portálu propojený jiný Roblox účet';

// Výchozí Discord role a emoji týmů převzaté z bota. Doplní se jen tam, kde ještě nic není.
const TEAM_DEFAULTS = {
    '1.FC Slovácko': ['1547348277656166549', '<:slovacko:1547235275724558461>'],
    'Bohemians Praha 1905': ['1547348287885942965', '<:bohemians:1547235450425573386>'],
    'FC Baník Ostrava': ['1547348291119874058', '<:banik:1547235502544003092>'],
    'FC Sellier & Bellot Vlašim': ['1547348294114738246', '<:vlasim:1547241939198279680>'],
    'FC Slovan Liberec': ['1547348297306480660', '<:liberec:1547235593925431417>'],
    'FC Viktoria Plzeň': ['1547348300393615500', '<:plzen:1547235629224562790>'],
    'FC Zbrojovka Brno': ['1547348303161860176', '<:zbrojovka:1547236623014695062>'],
    'FC Silon Táborsko': ['1547348305850273955', '<:taborsko:1580608186677731329>'],
    'FK Dukla Praha': ['1547348373009334282', '<:dukla:1547235730311352432>'],
    'AC Sparta Praha': ['1547348371105128559', '<:sparta:1547235325267419298>'],
    'FK Viagem Ústí nad Labem': ['1547348375299555378', '<:usti:1547235803166543932>'],
    'SK Artis Brno': ['1547348377652695122', '<:artis:1547235857319206934>'],
    'FK Baník Most 1909': ['1547348384200007740', '<:banik_most:1580608145707765872>'],
    'SK Kladno': ['1547348386858930206', '<:kladno:1549525102490550364>'],
    'SK Sigma Olomouc': ['1547348389354668142', '<:sigma:1547236201294200952>'],
    'SK Slavia Praha': ['1547348392173375608', '<:slavia:1547236294629920768>']
};

const nameKey = value => String(value || '').trim().toLowerCase();
const samePerson = (row, person) => nameKey(row.roblox_nick ?? row.robloxNick) === nameKey(person.robloxNick) ||
    Boolean(person.discordId && (row.discord_id ?? row.discordId) === person.discordId);

function createClubFeature({ blacklist, dbGet, dbRun, withDatabaseTransaction, loadRows, normalizeDiscordUsername, onPeopleChanged, adminNotices }) {
    const clubs = createDiscordClubs();
    const botToken = (process.env.SITE_BOT_TOKEN || '').trim();

    // Změny vedení běží po jedné, aby dvě najednou neobešly limity.
    let queue = Promise.resolve();
    const withLock = task => {
        const run = queue.then(task);
        queue = run.catch(() => {});
        return run;
    };

    async function readSetting(key) {
        return (await dbGet('SELECT value FROM site_settings WHERE key = ?', [key]))?.value ?? null;
    }

    const writeSetting = (key, value) => dbRun(
        'INSERT INTO site_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value',
        [key, value]
    );

    async function loadCapos() {
        const row = (await loadRows('settingsRaw')).find(setting => setting.key === 'bot_capos');
        return row ? JSON.parse(row.value) : null;
    }

    // Majitelé a trenéři zapsaní dřív nemají Discord ID, bez kterého je kanál neoznačí.
    async function fillDiscordIds() {
        for (const row of await loadRows('trainersRaw')) {
            if (row.discord_id || !row.discord_nick) continue;
            try {
                const discordId = await clubs.findDiscordId(row.discord_nick);
                if (discordId) await dbRun('UPDATE trainers SET discord_id = ? WHERE id = ?', [discordId, row.id]);
            } catch (error) {
                console.error('[CVFL Kluby] Discord ID se nepodařilo dohledat:', error.message);
            }
        }
    }

    let channelTimer = null;
    function scheduleTeamsChannelUpdate(delay = CHANNEL_DEBOUNCE_MS) {
        clearTimeout(channelTimer);
        channelTimer = setTimeout(async () => {
            try {
                const capos = await loadCapos();
                // Dokud se bot nepřipojí a nepošle seznam capo, kanál se nepřepisuje.
                if (!capos) return;
                if (!clubs.missingConfig().includes('DISCORD_BOT_TOKEN')) await fillDiscordIds();
                const [teams, trainers] = await Promise.all([loadRows('teamsRaw'), loadRows('trainersRaw')]);
                await clubs.updateTeamsChannel({ teams, trainers, capos });
            } catch (error) {
                console.error('[CVFL Kluby] Kanál se seznamem týmů se nepodařilo aktualizovat:', error.message);
                scheduleTeamsChannelUpdate(60000);
            }
        }, delay);
        channelTimer.unref?.();
    }

    async function seedTeamDefaults() {
        for (const [name, [roleId, emoji]] of Object.entries(TEAM_DEFAULTS)) {
            await dbRun('UPDATE teams SET discord_role_id = ? WHERE name = ? AND discord_role_id IS NULL', [roleId, name]);
            await dbRun('UPDATE teams SET discord_emoji = ? WHERE name = ? AND discord_emoji IS NULL', [emoji, name]);
        }
        scheduleTeamsChannelUpdate(15000);
    }

    // Patří Roblox účet tomuto Discord uživateli? Rozhoduje propojení v menu účtu na portálu.
    // Vrací popis problému, nebo null. Jméno propojeného účtu se neprozrazuje (údaj z Roblox OAuth).
    async function linkProblem(discordId, robloxUserId, robloxNick) {
        const account = await dbGet('SELECT roblox_id, roblox_username FROM discord_users WHERE discord_id = ?', [discordId]);
        if (!account?.roblox_username) return NOT_LINKED;
        const matches = account.roblox_id && robloxUserId
            ? account.roblox_id === String(robloxUserId)
            : nameKey(account.roblox_username) === nameKey(robloxNick);
        return matches ? null : OTHER_ACCOUNT;
    }

    async function assertLinked(person, refusal = 'nebyl jmenován') {
        const problem = await linkProblem(person.discordId, person.robloxUserId, person.robloxNick);
        if (!problem) return;
        throw new ClubError(`${person.robloxNick} (${person.discordNick}) ${refusal}: ${problem}. ` +
            'Ať se přihlásí na portal.cvfl.cz a v menu účtu propojí tento Roblox účet.');
    }

    async function readRoleCheck() {
        const row = (await loadRows('settingsRaw')).find(setting => setting.key === 'role_check');
        return row ? JSON.parse(row.value) : null;
    }

    // Projde majitele a trenéry (všechny, nebo jen jeden tým) a uloží, co komu chybí.
    async function checkRoles(onlyTeamId) {
        const [teams, trainers] = await Promise.all([loadRows('teamsRaw'), loadRows('trainersRaw')]);
        const problems = [];
        let unknown = 0;
        for (const row of trainers) {
            if (onlyTeamId && row.team_id !== onlyTeamId) continue;
            const team = teams.find(item => item.id === row.team_id);
            if (!team) continue;
            const result = await clubs.inspect(
                { robloxNick: row.roblox_nick, discordNick: row.discord_nick, discordId: row.discord_id },
                row.role, team.discord_role_id
            );
            if (result.discordId) {
                const problem = await linkProblem(result.discordId, result.robloxUserId, row.roblox_nick);
                if (problem) result.issues.push(problem);
            }
            if (result.unknown) unknown++;
            if (result.issues.length) {
                problems.push({
                    teamId: row.team_id, role: row.role, robloxNick: row.roblox_nick,
                    discordId: result.discordId, issues: result.issues
                });
            }
        }
        const previous = await readRoleCheck();
        // Po kontrole se upraví upozornění vedení. Co nešlo ověřit, za vyřešené neplatí.
        const updateNotice = (count, onlyOpen) => {
            if (count) {
                adminNotices.update('roles:managers', 'managers', 'Kontrola rolí našla problémy u majitelů a trenérů',
                    `Opravit role u ${count} lidí. Na stránce Majitelé je u týmu tlačítko Doplnit role.`, { onlyOpen });
            } else if (!unknown) {
                adminNotices.resolve('roles:managers', 'Všichni majitelé a trenéři mají role v pořádku.');
            }
        };
        if (onlyTeamId) {
            // Kontrola jednoho týmu nemění čas denní kontroly.
            const others = (previous?.problems || []).filter(problem => problem.teamId !== onlyTeamId);
            await writeSetting('role_check', JSON.stringify({ checkedAt: previous?.checkedAt || null, problems: [...others, ...problems] }));
            updateNotice(others.length + problems.length, true);
        } else {
            await writeSetting('role_check', JSON.stringify({ checkedAt: new Date().toISOString(), unknown, problems }));
            await clubs.postProblems(problems.map(problem => {
                const team = teams.find(item => item.id === problem.teamId);
                const mention = problem.discordId ? ` <@${problem.discordId}>` : '';
                return `**${team.name}** · ${problem.role === 'Owner' ? 'majitel' : 'trenér'} ${problem.robloxNick}${mention}: ${problem.issues.join(', ')}`;
            }));
            updateNotice(problems.length, false);
        }
    }

    const recheckTeam = teamId => withLock(() => checkRoles(teamId))
        .catch(error => console.error('[CVFL Kontrola] Kontrola týmu selhala:', error.message));

    // Čas poslední kontroly je v databázi, takže restart ani uspání serveru ji nezopakuje ani neztratí.
    let checkStarted = false;
    function startRoleChecks() {
        if (checkStarted || clubs.missingConfig().length) return;
        checkStarted = true;
        const runIfDue = async () => {
            try {
                const last = Date.parse((await readRoleCheck())?.checkedAt || '') || 0;
                if (Date.now() - last >= ROLE_CHECK_MS) await withLock(() => checkRoles());
            } catch (error) {
                console.error('[CVFL Kontrola] Denní kontrola selhala:', error.message);
            }
        };
        setTimeout(runIfDue, 60000).unref?.();
        setInterval(runIfDue, 60 * 60 * 1000).unref?.();
    }

    async function findTeam(teamId) {
        const team = (await loadRows('teamsRaw')).find(row => row.id === teamId);
        if (!team) throw new ClubError('Tým nebyl nalezen.', 404);
        return team;
    }

    // Jeden člověk smí mít jen jednu funkci v jednom klubu.
    async function assertFree(person, teamId, sameTeam) {
        const [trainers, teams, capos] = await Promise.all([loadRows('trainersRaw'), loadRows('teamsRaw'), loadCapos()]);
        const teamName = id => teams.find(team => team.id === id)?.name || 'jiném týmu';
        const other = trainers.find(row => row.team_id !== teamId && samePerson(row, person));
        if (other) {
            throw new ClubError(`${person.robloxNick} už je ${other.role === 'Owner' ? 'majitelem' : 'trenérem'} v klubu ${teamName(other.team_id)}.`);
        }
        const capo = (capos || []).find(row => samePerson(row, person));
        if (capo) throw new ClubError(`${person.robloxNick} je capo klubu ${teamName(capo.teamId)}.`);
        if (sameTeam.filter(row => samePerson(row, person)).length > 1) {
            throw new ClubError(`${person.robloxNick} nemůže mít v klubu dvě funkce.`);
        }
    }

    /**
     * Uloží majitele a trenéry týmu. Noví dostanou role ještě před uložením (všechny, nebo nic),
     * odebraným se role vezmou po uložení. Vrací upozornění na role, které odebrat nešlo.
     */
    async function savePeople(teamId, desired, actorId) {
        const team = await findTeam(teamId);
        const current = (await loadRows('trainersRaw')).filter(row => row.team_id === teamId);
        const unmatched = [...current];
        const people = desired.map(person => {
            const index = unmatched.findIndex(row => row.role === person.role &&
                nameKey(row.roblox_nick) === nameKey(person.robloxNick) &&
                (nameKey(row.discord_nick) === nameKey(person.discordNick) || row.discord_id === person.discordNick));
            if (index < 0) return { ...person, isNew: true };
            const [row] = unmatched.splice(index, 1);
            return {
                ...person, discordNick: row.discord_nick, discordId: row.discord_id,
                previousPercent: Number(row.ownership_percent) || null
            };
        });

        const undos = [];
        const undoAll = async () => {
            for (const undo of undos.reverse()) await undo();
        };
        try {
            for (const person of people.filter(item => item.isNew)) {
                Object.assign(person, await clubs.resolvePerson(person));
                await blacklist.assertAllowed(person, person.role === 'Owner' ? 'owner' : 'manager');
                await assertLinked(person);
                await assertFree(person, teamId, people);
                undos.push(await clubs.grant(person, person.role, team.discord_role_id));
            }
            await withDatabaseTransaction(async transactionClient => {
                await dbRun("DELETE FROM trainers WHERE team_id = ? AND role IN ('Owner', 'Manager')", [teamId], transactionClient);
                for (const person of people) {
                    await dbRun(
                        'INSERT INTO trainers (team_id, roblox_nick, discord_nick, discord_id, role, ownership_percent) VALUES (?, ?, ?, ?, ?, ?)',
                        [teamId, person.robloxNick, person.discordNick, person.discordId || null, person.role, person.percent ?? null],
                        transactionClient
                    );
                }
            });
        } catch (error) {
            await undoAll();
            throw error;
        }

        const warnings = await revokeRows(unmatched, team, people);
        const label = role => (role === 'Owner' ? 'majitel' : 'trenér');
        for (const row of unmatched) {
            await clubs.postLog({
                title: `Propuštění ${row.role === 'Owner' ? 'majitele' : 'trenéra'}`, team, actorId,
                person: { robloxNick: row.roblox_nick, discordNick: row.discord_nick, discordId: row.discord_id }
            });
        }
        for (const person of people) {
            if (person.isNew) {
                await clubs.postLog({ title: `Nový ${label(person.role)}`, team, actorId, person, percent: person.percent });
            } else if (person.role === 'Owner' && person.previousPercent && person.percent !== person.previousPercent) {
                const title = person.percent > person.previousPercent ? 'Zvýšení podílu' : 'Snížení podílu';
                await clubs.postLog({ title, team, actorId, person, percent: person.percent });
            }
        }
        scheduleTeamsChannelUpdate();
        void recheckTeam(teamId);
        const owners = people.filter(person => person.role === 'Owner');
        if (!owners.length || Math.round(owners.reduce((sum, owner) => sum + Number(owner.percent || 0), 0) * 100) === 10000) {
            adminNotices.resolve(`shares:${teamId}`, 'Podíly majitelů už dávají 100 %.');
        }
        // Nový majitel nebo trenér nesmí zůstat nominovaný na zápas svého klubu.
        return [...warnings, ...await onPeopleChanged()];
    }

    // Role, které nešlo odebrat, když akci neprovedl nikdo z vedení.
    const notifyLeftovers = (team, warnings) => {
        if (warnings.length) {
            adminNotices.post(`leftovers:${team.id}:${Date.now()}`, 'managers', `${team.name}: zůstaly neodebrané role`, warnings.join(' '));
        }
    };

    // Odebere role lidem, kteří v klubu skončili; co mají díky jiné funkci, jim zůstane.
    async function revokeRows(rows, team, remaining = []) {
        const warnings = [];
        for (const row of rows) {
            const person = { robloxNick: row.roblox_nick, discordNick: row.discord_nick, discordId: row.discord_id };
            const keep = new Set(remaining.filter(other => samePerson(other, person))
                .flatMap(other => clubs.rolesOf(other.role, team.discord_role_id)));
            const failed = await clubs.revoke(person, row.role, team.discord_role_id, keep);
            if (failed.length) warnings.push(`${person.robloxNick}: ručně odeberte ${failed.join(', ')}.`);
        }
        return warnings;
    }

    // Vyřadí z klubů každého, na koho se vztahuje nový záznam na blacklistu, a vezme mu role.
    const removeBanned = (entry, actorId) => withLock(async () => {
        const messages = [];
        const banned = row => covers(entry, row.role === 'Owner' ? 'owner' : 'manager') && matches(entry, {
            robloxNick: row.roblox_nick, discordNick: row.discord_nick, discordId: row.discord_id
        });
        const trainers = await loadRows('trainersRaw');
        const affected = trainers.filter(row => ['Owner', 'Manager'].includes(row.role) && banned(row));
        for (const teamId of new Set(affected.map(row => row.team_id))) {
            try {
                const team = await findTeam(teamId);
                const rows = affected.filter(row => row.team_id === teamId);
                const remaining = trainers.filter(row => row.team_id === teamId && !rows.includes(row));
                for (const row of rows) await dbRun('DELETE FROM trainers WHERE id = ?', [row.id]);
                const warnings = await revokeRows(rows, team, remaining.map(row => (
                    { robloxNick: row.roblox_nick, discordId: row.discord_id, role: row.role }
                )));
                for (const row of rows) {
                    const owner = row.role === 'Owner';
                    await clubs.postLog({
                        title: `Propuštění ${owner ? 'majitele' : 'trenéra'}`, team, actorId,
                        person: { robloxNick: row.roblox_nick, discordNick: row.discord_nick, discordId: row.discord_id }
                    });
                    messages.push(`${row.roblox_nick}: už není ${owner ? 'majitelem' : 'trenérem'} klubu ${team.name}.`);
                }
                messages.push(...warnings);
                notifyLeftovers(team, warnings);
                // Podíly ostatních majitelů portál sám nepřepočítává.
                if (rows.some(row => row.role === 'Owner') && remaining.some(row => row.role === 'Owner')) {
                    messages.push(`Klub ${team.name}: upravte podíly majitelů na stránce Majitelé.`);
                    adminNotices.post(`shares:${team.id}`, 'managers', `${team.name}: podíly majitelů nesedí`, 'Blacklist odebral majitele, upravte podíly ostatních tak, aby daly 100 %.');
                }
                void recheckTeam(teamId);
            } catch (error) {
                console.error('[CVFL Blacklist] Odebrání z klubu selhalo:', error.message);
                messages.push('Z některého klubu se odebrání nepodařilo, zkontrolujte stránku Majitelé.');
            }
        }
        if (affected.length) scheduleTeamsChannelUpdate();
        return messages;
    });

    // Doplní chybějící role lidem, kteří už v klubu zapsaní jsou.
    async function syncTeamRoles(teamId) {
        const team = await findTeam(teamId);
        const rows = (await loadRows('trainersRaw')).filter(row => row.team_id === teamId);
        const failures = [];
        for (const row of rows) {
            try {
                const person = await clubs.resolvePerson({
                    robloxNick: row.roblox_nick, discordNick: row.discord_nick, discordId: row.discord_id
                });
                await blacklist.assertAllowed(person, row.role === 'Owner' ? 'owner' : 'manager');
                await assertLinked(person);
                await clubs.grant(person, row.role, team.discord_role_id);
                if (!row.discord_id) await dbRun('UPDATE trainers SET discord_id = ? WHERE id = ?', [person.discordId, row.id]);
            } catch (error) {
                if (!(error instanceof ClubError)) throw error;
                failures.push(error.message);
            }
        }
        scheduleTeamsChannelUpdate();
        void recheckTeam(teamId);
        return failures;
    }

    // Žádosti majitelů o nové trenéry (čekající i vyřízené).
    const parseRequests = value => (value ? JSON.parse(value) : []);
    const loadRequests = async () => parseRequests(
        (await loadRows('settingsRaw')).find(setting => setting.key === 'manager_requests')?.value
    );

    // Čekající zůstávají všechny, z vyřízených posledních 30.
    const saveRequests = requests => {
        const done = requests.filter(request => request.status !== 'pending').slice(-30);
        return writeSetting('manager_requests', JSON.stringify([...requests.filter(request => request.status === 'pending'), ...done]));
    };

    async function findPending(id) {
        const requests = await loadRequests();
        const request = requests.find(item => item.id === id && item.status === 'pending');
        if (!request) throw new ClubError('Žádost už byla vyřízena.', 404);
        return { requests, request };
    }

    function assertRoom(rows, waiting, manager) {
        if (rows.filter(row => row.role === 'Manager').length + waiting.length >= MAX_TEAM_MANAGERS) {
            throw new ClubError(`Klub může mít nejvýše ${MAX_TEAM_MANAGERS} trenéry (počítají se i čekající žádosti).`);
        }
        if (rows.some(row => samePerson(row, manager))) throw new ClubError(`${manager.robloxNick} už v klubu funkci má.`);
        if (waiting.some(request => samePerson(request, manager))) throw new ClubError(`${manager.robloxNick} už na schválení čeká.`);
    }

    // Vše, co jde ověřit předem, se ověří hned, aby vedení nedostávalo nesmyslné žádosti.
    async function requestManager(teamId, manager, auth) {
        const team = await findTeam(teamId);
        const rows = (await loadRows('trainersRaw')).filter(row => row.team_id === teamId);
        const requests = await loadRequests();
        const person = await clubs.resolvePerson(manager);
        assertRoom(rows, requests.filter(item => item.teamId === teamId && item.status === 'pending'), person);
        await blacklist.assertAllowed(person, 'manager');
        await assertLinked(person);
        await assertFree(person, teamId, [person]);
        requests.push({
            id: crypto.randomUUID(), teamId, status: 'pending',
            robloxNick: person.robloxNick, discordNick: person.discordNick, discordId: person.discordId,
            requestedBy: auth.discordId, requestedByName: auth.username, requesterRoblox: auth.robloxUsername,
            createdAt: new Date().toISOString()
        });
        await saveRequests(requests);
        await clubs.postLog({ title: 'Žádost o nového trenéra (čeká na schválení)', team, actorId: auth.discordId, person });
        adminNotices.post(`manager:${requests[requests.length - 1].id}`, 'managers', 'Nová žádost o trenéra',
            `Schválit nebo zamítnout trenéra ${escapeMarkdown(person.robloxNick)} pro klub ${team.name}.`);
    }

    async function approveRequest(id, auth) {
        const { requests, request } = await findPending(id);
        const rows = (await loadRows('trainersRaw')).filter(row => row.team_id === request.teamId);
        if (!rows.some(row => row.role === 'Owner' && nameKey(row.roblox_nick) === nameKey(request.requesterRoblox))) {
            throw new ClubError('Kdo o trenéra požádal, už není majitelem klubu. Žádost zamítněte.');
        }
        assertRoom(rows, [], request);
        const { robloxNick, discordNick, discordId } = request;
        const warnings = await savePeople(
            request.teamId,
            [...rows.map(toInput), { role: 'Manager', robloxNick, discordNick, discordId, percent: null }],
            auth.discordId
        );
        Object.assign(request, { status: 'approved', decidedBy: auth.username, decidedAt: new Date().toISOString() });
        await saveRequests(requests);
        adminNotices.resolve(`manager:${id}`, `Žádost schválil ${auth.username}.`);
        return warnings;
    }

    // Co z žádostí smí vidět přihlášený: vedení všechny, ostatní jen za svůj klub. Bez Discord ID.
    function requestsFor(auth, settings, trainers) {
        const name = nameKey(auth.robloxUsername);
        const myTeams = new Set(trainers.filter(row => name && nameKey(row.roblox_nick) === name).map(row => row.team_id));
        return parseRequests(settings.get('manager_requests'))
            .filter(request => auth.roles.includes('Admin') || myTeams.has(request.teamId))
            .map(({ discordId, requestedBy, requesterRoblox, ...request }) => request);
    }

    const fail = (res, error, fallback) => {
        if (error instanceof ClubError) return res.status(error.status).json({ success: false, error: error.message });
        console.error(`${fallback}:`, error);
        res.status(500).json({ success: false, error: `${fallback}.` });
    };

    // Vrací upravený seznam osob, nebo vyhodí chybu.
    function parsePeople(list, role, label) {
        if (!Array.isArray(list) || list.length > 20) throw new ClubError(`Neplatný seznam: ${label}.`, 400);
        const people = list.map(person => ({
            role,
            robloxNick: typeof person?.robloxNick === 'string' ? person.robloxNick.trim() : '',
            discordNick: normalizeDiscordUsername(person?.discordNick),
            percent: role === 'Owner' ? Number(person?.percent) : null
        }));
        if (people.some(p => !p.robloxNick || !p.discordNick || p.robloxNick.length > 100 || p.discordNick.length > 100)) {
            throw new ClubError(`Vyplňte Roblox i Discord username (${label}).`, 400);
        }
        if (new Set(people.map(p => nameKey(p.robloxNick))).size !== people.length) {
            throw new ClubError(`Stejná osoba je v seznamu dvakrát (${label}).`, 400);
        }
        return people;
    }

    const toInput = row => ({
        role: row.role, robloxNick: row.roblox_nick, discordNick: row.discord_nick,
        percent: row.ownership_percent == null ? null : Number(row.ownership_percent)
    });

    // Jen majitel daného klubu (podle propojeného Roblox účtu).
    async function requireClubOwner(req, res, next) {
        try {
            const teamId = Number(req.params.teamId);
            const name = nameKey(req.auth.robloxUsername);
            const owns = name && (await loadRows('trainersRaw')).some(row =>
                row.team_id === teamId && row.role === 'Owner' && nameKey(row.roblox_nick) === name);
            if (!owns) return res.status(403).json({ success: false, error: 'Tohle smí jen majitel klubu.' });
            req.teamId = teamId;
            next();
        } catch (error) {
            fail(res, error, 'Oprávnění se nepodařilo ověřit');
        }
    }

    function registerRoutes(app, requireRoles) {
        // Nahradí majitele a trenéry týmu najednou, aby součet podílů vždy platil.
        app.put('/api/teams/:id/management', requireRoles('Admin'), async (req, res) => {
            try {
                const owners = parsePeople(req.body?.owners, 'Owner', 'majitelé');
                const managers = parsePeople(req.body?.managers, 'Manager', 'trenéři');
                if (managers.length > MAX_TEAM_MANAGERS) {
                    throw new ClubError(`Tým může mít nejvýše ${MAX_TEAM_MANAGERS} trenéry.`, 400);
                }
                // Počítá se v setinách procenta, aby součet nekazilo zaokrouhlování.
                const shares = owners.map(owner => Math.round(owner.percent * 100));
                if (shares.some((share, i) => !(share > 0) || Math.abs(share - owners[i].percent * 100) > 1e-6)) {
                    throw new ClubError('Podíl musí být kladné číslo nejvýše se dvěma desetinnými místy.', 400);
                }
                if (owners.length && shares.reduce((sum, share) => sum + share, 0) !== 10000) {
                    throw new ClubError('Podíly majitelů musí dát dohromady přesně 100 %.', 400);
                }
                const warnings = await withLock(() => savePeople(Number(req.params.id), [...owners, ...managers], req.auth.discordId));
                res.json({ success: true, warnings });
            } catch (error) {
                fail(res, error, 'Majitele a trenéry se nepodařilo uložit');
            }
        });

        app.post('/api/teams/:id/management/roles', requireRoles('Admin'), async (req, res) => {
            try {
                const failures = await withLock(() => syncTeamRoles(Number(req.params.id)));
                res.json({ success: true, warnings: failures });
            } catch (error) {
                fail(res, error, 'Role se nepodařilo doplnit');
            }
        });

        // Majitel trenéra jen navrhne; role dostane až po schválení vedením ligy.
        app.post('/api/club/:teamId/managers', requireClubOwner, async (req, res) => {
            try {
                const [manager] = parsePeople([req.body], 'Manager', 'trenér');
                await withLock(() => requestManager(req.teamId, manager, req.auth));
                res.json({ success: true });
            } catch (error) {
                fail(res, error, 'Žádost o trenéra se nepodařilo odeslat');
            }
        });

        app.post('/api/admin/manager-requests/:id/approve', requireRoles('Admin'), async (req, res) => {
            try {
                const warnings = await withLock(() => approveRequest(req.params.id, req.auth));
                res.json({ success: true, warnings });
            } catch (error) {
                fail(res, error, 'Trenéra se nepodařilo schválit');
            }
        });

        app.post('/api/admin/manager-requests/:id/reject', requireRoles('Admin'), async (req, res) => {
            try {
                const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 300) : '';
                if (!reason) throw new ClubError('Napište důvod zamítnutí.', 400);
                await withLock(async () => {
                    const { requests, request } = await findPending(req.params.id);
                    Object.assign(request, { status: 'rejected', reason, decidedBy: req.auth.username, decidedAt: new Date().toISOString() });
                    await saveRequests(requests);
                });
                adminNotices.resolve(`manager:${req.params.id}`, `Žádost zamítl ${req.auth.username}: ${reason}`);
                res.json({ success: true });
            } catch (error) {
                fail(res, error, 'Žádost se nepodařilo zamítnout');
            }
        });

        app.delete('/api/club/:teamId/managers/:trainerId', requireClubOwner, async (req, res) => {
            try {
                const warnings = await withLock(async () => {
                    const rows = (await loadRows('trainersRaw')).filter(row => row.team_id === req.teamId);
                    const manager = rows.find(row => row.id === Number(req.params.trainerId) && row.role === 'Manager');
                    if (!manager) throw new ClubError('Trenér v klubu není.', 404);
                    const left = await savePeople(req.teamId, rows.filter(row => row !== manager).map(toInput), req.auth.discordId);
                    notifyLeftovers(await findTeam(req.teamId), left);
                    return left;
                });
                res.json({ success: true, warnings });
            } catch (error) {
                fail(res, error, 'Trenéra se nepodařilo odvolat');
            }
        });

        app.put('/api/club/:teamId/discord', requireClubOwner, async (req, res) => {
            try {
                const link = typeof req.body?.link === 'string' ? req.body.link.trim() : '';
                if (link && !INVITE_PATTERN.test(link)) {
                    throw new ClubError('Zadejte pozvánku ve tvaru https://discord.gg/kód.', 400);
                }
                await dbRun('UPDATE teams SET discord_server = ? WHERE id = ?', [link || null, req.teamId]);
                scheduleTeamsChannelUpdate();
                res.json({ success: true });
            } catch (error) {
                fail(res, error, 'Discord klubu se nepodařilo uložit');
            }
        });
    }

    // Rozhraní bota. Registruje se před přihlášením, chrání ho vlastní token.
    function registerBotRoutes(app) {
        app.use('/api/bot', (req, res, next) => {
            const expected = Buffer.from(`Bearer ${botToken}`);
            const received = Buffer.from(req.headers.authorization || '');
            if (botToken.length >= 32 && received.length === expected.length && crypto.timingSafeEqual(received, expected)) {
                return next();
            }
            res.status(401).json({ success: false, error: 'Neplatný token bota.' });
        });

        app.get('/api/bot/teams', async (req, res) => {
            try {
                const [teams, trainers] = await Promise.all([loadRows('teamsRaw'), loadRows('trainersRaw')]);
                res.json({
                    success: true,
                    teams: teams.map(team => ({
                        id: team.id,
                        name: team.name,
                        league: team.league,
                        emoji: team.discord_emoji || '',
                        discordRoleId: team.discord_role_id || null,
                        discordServer: team.discord_server || null,
                        people: trainers.filter(row => row.team_id === team.id).map(row => ({
                            role: row.role, robloxNick: row.roblox_nick, discordId: row.discord_id || null
                        }))
                    }))
                });
            } catch (error) {
                fail(res, error, 'Týmy se nepodařilo načíst');
            }
        });

        // Bot posílá vždy celý seznam capo.
        // Bot se před jmenováním capo ptá, jestli Roblox účet patří Discord uživateli.
        app.post('/api/bot/verify-link', async (req, res) => {
            try {
                const { discordId, robloxUserId, robloxNick } = req.body || {};
                if (!/^\d{17,20}$/.test(String(discordId))) throw new ClubError('Neplatné Discord ID.', 400);
                const problem = await linkProblem(String(discordId), robloxUserId, robloxNick);
                if (problem) {
                    throw new ClubError(`Uživatel ${problem}. Ať se přihlásí na portal.cvfl.cz a v menu účtu propojí tento Roblox účet.`);
                }
                res.json({ success: true });
            } catch (error) {
                fail(res, error, 'Propojení se nepodařilo ověřit');
            }
        });

        app.put('/api/bot/capos', async (req, res) => {
            try {
                const list = req.body?.capos;
                if (!Array.isArray(list) || list.length > 200) throw new ClubError('Neplatný seznam capo.', 400);
                const capos = list.map(capo => ({
                    teamId: Number(capo?.teamId),
                    discordId: String(capo?.discordId || ''),
                    discordName: String(capo?.discordName || '').slice(0, 100),
                    robloxNick: String(capo?.robloxNick || '').slice(0, 100)
                }));
                if (capos.some(capo => !Number.isInteger(capo.teamId) || !/^\d{17,20}$/.test(capo.discordId) || !capo.robloxNick)) {
                    throw new ClubError('Neplatný záznam capo.', 400);
                }
                const value = JSON.stringify(capos);
                const stored = (await loadRows('settingsRaw')).find(setting => setting.key === 'bot_capos')?.value;
                if (stored !== value) {
                    await writeSetting('bot_capos', value);
                    await onPeopleChanged();
                }
                scheduleTeamsChannelUpdate();
                res.json({ success: true });
            } catch (error) {
                fail(res, error, 'Capo se nepodařilo uložit');
            }
        });

    }

    return { clubs, linkProblem, assertLinked, registerRoutes, registerBotRoutes, seedTeamDefaults, scheduleTeamsChannelUpdate, startRoleChecks, revokeRows, requestsFor, removeBanned };
}

module.exports = { createClubFeature, POSITIONS, INVITE_PATTERN };

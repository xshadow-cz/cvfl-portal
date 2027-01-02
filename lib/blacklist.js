/**
 * Blacklist: zákaz funkce rozhodčího, trenéra, majitele nebo přístupu na celý portál,
 * natrvalo nebo na určitou dobu. Ukládá se do site_settings, spravuje ho jen Admin.
 */

const crypto = require('crypto');
const { createDiscordClubs, ClubError } = require('./discord-clubs');

const SCOPES = { referee: 'rozhodčí', manager: 'trenér', owner: 'majitel', portal: 'celý portál' };
const DURATION_UNITS = { h: 60 * 60 * 1000, d: 24 * 60 * 60 * 1000, m: 30 * 24 * 60 * 60 * 1000 };
const SETTING = 'blacklist';

const nameKey = value => String(value || '').trim().toLowerCase();
const isActive = (entry, at = Date.now()) => !entry.until || Date.parse(entry.until) > at;

// Je to člověk ze záznamu? discordNick předávejte jen jako skutečné Discord username, ne zobrazované jméno.
const matches = (entry, person) => Boolean(
    (person.discordId && (entry.discordId === person.discordId || entry.linkedDiscordId === person.discordId)) ||
    (person.robloxId && entry.robloxId === String(person.robloxId)) ||
    (person.robloxNick && nameKey(entry.robloxNick) === nameKey(person.robloxNick)) ||
    (person.discordNick && !entry.discordId && nameKey(entry.discordNick) === nameKey(person.discordNick))
);

// Zákaz portálu platí i pro všechny funkce.
const findIn = (entries, person, scope) => entries.find(entry => isActive(entry) &&
    (entry.scopes.includes(scope) || entry.scopes.includes('portal')) && matches(entry, person)) || null;

const untilText = entry => entry.until
    ? `do ${new Date(entry.until).toLocaleString('cs-CZ', { timeZone: 'Europe/Prague', dateStyle: 'short', timeStyle: 'short' })}`
    : 'natrvalo';

function createBlacklist({ dbAll, dbGet, dbRun, loadRows, normalizeDiscordUsername, ownerId, onChange }) {
    const clubs = createDiscordClubs();

    let queue = Promise.resolve();
    const withLock = task => {
        const run = queue.then(task);
        queue = run.catch(() => {});
        return run;
    };

    const parse = value => (value ? JSON.parse(value) : []);
    const all = async () => parse((await loadRows('settingsRaw')).find(row => row.key === SETTING)?.value);
    const entries = async () => (await all()).filter(entry => isActive(entry));
    const find = async (person, scope) => findIn(await all(), person, scope);

    const save = list => dbRun(
        'INSERT INTO site_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value',
        [SETTING, JSON.stringify(list.filter(entry => isActive(entry)))]
    );

    // Důvod se neuvádí, hlášku vidí i majitelé klubů.
    async function assertAllowed(person, scope) {
        const entry = await find(person, scope);
        if (!entry) return;
        throw new ClubError(`${person.robloxNick || person.discordNick} má blacklist (${SCOPES[scope]}) ${untilText(entry)}.`);
    }

    // Zapamatuje si Discord účet, na kterém zákaz zabral, aby nešel obejít odpojením Robloxu.
    const remember = (entryId, discordId) => withLock(async () => {
        const list = await all();
        const entry = list.find(item => item.id === entryId);
        if (!entry || entry.discordId || entry.linkedDiscordId) return;
        entry.linkedDiscordId = discordId;
        await save(list);
    });

    async function findRobloxId(robloxNick) {
        const response = await fetch('https://users.roblox.com/v1/usernames/users', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ usernames: [robloxNick], excludeBannedUsers: false }),
            signal: AbortSignal.timeout(10000)
        });
        if (!response.ok) throw new Error(`Roblox: stav ${response.status}`);
        return String((await response.json()).data?.[0]?.id || '');
    }

    async function add(body, auth) {
        const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
        const robloxNick = text(body?.robloxNick, 100);
        const discordNick = normalizeDiscordUsername(text(body?.discordNick, 100)) || '';
        const reason = text(body?.reason, 500);
        const scopes = Object.keys(SCOPES).filter(scope => Array.isArray(body?.scopes) && body.scopes.includes(scope));
        if (!robloxNick && !discordNick) throw new ClubError('Vyplňte Roblox nebo Discord username.', 400);
        if (!scopes.length) throw new ClubError('Vyberte, na co se blacklist vztahuje.', 400);
        if (!reason) throw new ClubError('Vyplňte důvod.', 400);
        let until = null;
        if (body.unit !== 'perm') {
            const amount = Number(body.amount);
            if (!Object.hasOwn(DURATION_UNITS, body.unit) || !Number.isInteger(amount) || amount < 1 || amount > 10000) {
                throw new ClubError('Zadejte délku jako kladné celé číslo.', 400);
            }
            until = new Date(Date.now() + amount * DURATION_UNITS[body.unit]).toISOString();
        }

        const warnings = [];
        let robloxId = '';
        if (robloxNick) {
            try {
                robloxId = await findRobloxId(robloxNick);
                if (!robloxId) warnings.push(`Roblox účet „${robloxNick}“ neexistuje, zkontrolujte jméno.`);
            } catch (error) {
                console.error('[CVFL Blacklist] Roblox účet se nepodařilo ověřit:', error.message);
            }
        }
        let discordId = /^\d{17,20}$/.test(discordNick) ? discordNick : '';
        if (discordNick && !discordId) {
            try {
                discordId = await clubs.findDiscordId(discordNick) || '';
            } catch (error) {
                console.error('[CVFL Blacklist] Discord účet se nepodařilo dohledat:', error.message);
            }
            if (!discordId) warnings.push(`Discord účet „${discordNick}“ nebyl na serveru nalezen. Spolehlivější je zadat Discord ID.`);
        }
        const linked = robloxNick ? await dbGet(
            'SELECT discord_id FROM discord_users WHERE lower(roblox_username) = ?', [nameKey(robloxNick)]
        ) : null;

        const entry = {
            id: crypto.randomUUID(), robloxNick, robloxId, discordNick, discordId,
            linkedDiscordId: linked?.discord_id || '', scopes, reason, until,
            createdAt: new Date().toISOString(), createdBy: auth.username
        };
        if (scopes.includes('portal') && [entry.discordId, entry.linkedDiscordId].some(id => id && (id === ownerId || id === auth.discordId))) {
            throw new ClubError('Sobě ani vlastníkovi portálu přístup zakázat nejde.');
        }
        await save([...await all(), entry]);
        return [...warnings, ...await currentPositions(entry), ...await onChange()];
    }

    // Blacklist nikomu funkci sám nebere; Admin se dozví, kde ji ještě má.
    async function currentPositions(entry) {
        const covers = scope => entry.scopes.includes(scope) || entry.scopes.includes('portal');
        const [referees, trainers, teams] = await Promise.all(['refereesRaw', 'trainersRaw', 'teamsRaw'].map(loadRows));
        const person = row => ({ robloxNick: row.roblox_nick, robloxId: row.roblox_id, discordId: row.discord_id });
        const found = [];
        if (covers('referee') && referees.some(row => matches(entry, person(row)))) {
            found.push('Má licenci rozhodčího, odeberte ji na rozhodci.cvfl.cz ve Správě rozhodčích.');
        }
        for (const row of trainers) {
            if (!covers(row.role === 'Owner' ? 'owner' : 'manager') || !matches(entry, person(row))) continue;
            const team = teams.find(item => item.id === row.team_id)?.name || '?';
            found.push(`Je ${row.role === 'Owner' ? 'majitelem' : 'trenérem'} klubu ${team}, odeberte ho na stránce Majitelé.`);
        }
        return found;
    }

    async function remove(id) {
        const list = await all();
        if (!list.some(entry => entry.id === id)) throw new ClubError('Záznam už neexistuje.', 404);
        await save(list.filter(entry => entry.id !== id));
        await onChange();
        return [];
    }

    // Co smí vidět Admin; propojený účet z Roblox OAuth se neprozrazuje.
    const listFor = async () => (await entries()).map(({ linkedDiscordId, ...entry }) => entry);

    function registerRoutes(app, requireRoles) {
        const action = handler => async (req, res) => {
            try {
                res.json({ success: true, warnings: await withLock(() => handler(req)) });
            } catch (error) {
                if (error instanceof ClubError) return res.status(error.status).json({ success: false, error: error.message });
                console.error('Blacklist se nepodařilo upravit:', error);
                res.status(500).json({ success: false, error: 'Blacklist se nepodařilo upravit.' });
            }
        };
        app.post('/api/admin/blacklist', requireRoles('Admin'), action(req => add(req.body, req.auth)));
        app.delete('/api/admin/blacklist/:id', requireRoles('Admin'), action(req => remove(req.params.id)));
    }

    return { entries, find, assertAllowed, remember, listFor, registerRoutes };
}

module.exports = { createBlacklist, matches, findIn };

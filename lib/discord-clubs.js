/**
 * Napojení klubů na Discord a Roblox: role majitelů a trenérů, logy a kanál se seznamem týmů.
 * Roli dostane člověk buď se všemi oprávněními, nebo s žádným (viz grant).
 */

const DISCORD_API = 'https://discord.com/api/v10';
const ROBLOX_CLOUD = 'https://apis.roblox.com/cloud/v2';

const ROBLOX_GROUP_ID = '12047135';
// Týmovou Discord roli přiděluje a odebírá web jen majitelům; trenérům a capo ji nemění.
const POSITIONS = {
    Owner: { label: 'majitele', discordRole: '1449313492426424341', robloxRole: '692563033', teamRole: true },
    Manager: { label: 'trenéra', discordRole: '1449313526287040562', robloxRole: '694965076', teamRole: false }
};
const LEAGUES = [
    ['1_Liga', 'CVFL 1. Liga', '<:cvfl_logo:1547238182125441126>'],
    ['2_Liga', 'CVFL 2. Liga', '<:cvfl_2_logo:1547340376048668672>']
];
const EMBED_COLOR = 1254251;

// Chyba, jejíž text se smí ukázat uživateli.
class ClubError extends Error {
    constructor(message, status = 409) {
        super(message);
        this.status = status;
    }
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const escapeMarkdown = value => String(value ?? '').replace(/[\\*_~`|<>[\]()]/g, '\\$&');
const personName = person => `${person.robloxNick} (${person.discordNick})`;

function createDiscordClubs(env = process.env) {
    const botToken = (env.DISCORD_BOT_TOKEN || '').trim();
    const robloxKey = (env.ROBLOX_API_KEY || '').trim();
    const guildId = env.DISCORD_GUILD_ID || '1447642641629184134';
    const logChannelId = env.CLUB_LOG_CHANNEL_ID || '1547349496718032956';
    const teamsChannelId = env.TEAMS_CHANNEL_ID || '1485749217153781822';

    const missingConfig = () => [
        !botToken && 'DISCORD_BOT_TOKEN',
        !robloxKey && 'ROBLOX_API_KEY'
    ].filter(Boolean);

    function requireConfig() {
        const missing = missingConfig();
        if (missing.length) {
            throw new ClubError(`Napojení na Discord a Roblox není nastavené (chybí ${missing.join(', ')}), proto nelze nikoho jmenovat.`, 503);
        }
    }

    async function discord(method, path, body, reason) {
        for (let attempt = 0; ; attempt++) {
            const response = await fetch(`${DISCORD_API}${path}`, {
                method,
                headers: {
                    Authorization: `Bot ${botToken}`,
                    'User-Agent': 'DiscordBot (https://portal.cvfl.cz, 1.0)',
                    ...(body ? { 'Content-Type': 'application/json' } : {}),
                    ...(reason ? { 'X-Audit-Log-Reason': encodeURIComponent(reason) } : {})
                },
                body: body ? JSON.stringify(body) : undefined,
                signal: AbortSignal.timeout(10000)
            });
            const data = response.status === 204 ? null : await response.json().catch(() => null);
            if (response.status === 429 && attempt < 3) {
                await wait(Math.ceil((Number(data?.retry_after) || 1) * 1000));
                continue;
            }
            return { ok: response.ok, status: response.status, data };
        }
    }

    async function roblox(method, url, body) {
        const response = await fetch(url, {
            method,
            headers: { 'x-api-key': robloxKey, ...(body ? { 'Content-Type': 'application/json' } : {}) },
            body: body ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(10000)
        });
        return { ok: response.ok, status: response.status, data: await response.json().catch(() => null) };
    }

    async function findDiscordMember(nickOrId) {
        if (/^\d{17,20}$/.test(nickOrId)) {
            const result = await discord('GET', `/guilds/${guildId}/members/${nickOrId}`);
            if (result.ok) return result.data.user;
            if (result.status === 404) return null;
            throw new ClubError(`Discord neodpověděl správně (HTTP ${result.status}).`, 502);
        }
        const name = nickOrId.toLowerCase().replace(/^@/, '');
        const result = await discord('GET', `/guilds/${guildId}/members/search?limit=100&query=${encodeURIComponent(name)}`);
        if (!result.ok) throw new ClubError(`Discord neodpověděl správně (HTTP ${result.status}).`, 502);
        // Vyhledávání vrací i shody začátku a přezdívek, platí jen přesné uživatelské jméno.
        return result.data.find(member => member.user.username.toLowerCase() === name)?.user || null;
    }

    async function findRobloxUserId(username) {
        const response = await fetch('https://users.roblox.com/v1/usernames/users', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ usernames: [username], excludeBannedUsers: true }),
            signal: AbortSignal.timeout(10000)
        });
        if (!response.ok) throw new ClubError(`Roblox neodpověděl správně (HTTP ${response.status}).`, 502);
        return (await response.json()).data?.[0]?.id || null;
    }

    async function robloxMembership(userId) {
        const filter = encodeURIComponent(`user == 'users/${userId}'`);
        const result = await roblox('GET', `${ROBLOX_CLOUD}/groups/${ROBLOX_GROUP_ID}/memberships?maxPageSize=1&filter=${filter}`);
        if (!result.ok) throw new Error(`Roblox HTTP ${result.status}`);
        const membership = result.data?.groupMemberships?.[0];
        if (!membership) return null;
        return {
            id: membership.path.split('/').pop(),
            roles: new Set([membership.role, ...(membership.roles || [])].filter(Boolean).map(role => role.split('/').pop()))
        };
    }

    const changeRobloxRole = (membershipId, action, roleId) => roblox(
        'POST',
        `${ROBLOX_CLOUD}/groups/${ROBLOX_GROUP_ID}/memberships/${membershipId}:${action}`,
        { role: `groups/${ROBLOX_GROUP_ID}/roles/${roleId}` }
    );

    const findDiscordId = async nickOrId => (await findDiscordMember(nickOrId))?.id || null;

    // Doplní z Discordu a Robloxu, co o člověku potřebujeme; discordNick smí být i Discord ID.
    async function resolvePerson({ robloxNick, discordNick, discordId }) {
        requireConfig();
        const user = await findDiscordMember(discordId || discordNick);
        if (!user) throw new ClubError(`Uživatel „${discordNick}“ není na CVFL Discordu. Zadejte přesné Discord username nebo ID.`);
        const robloxUserId = await findRobloxUserId(robloxNick);
        if (!robloxUserId) throw new ClubError(`Roblox účet „${robloxNick}“ neexistuje.`);
        return { robloxNick, discordNick: user.username, discordId: user.id, robloxUserId };
    }

    // Všechna oprávnění pozice a to, zda je člověk právě má.
    function permissions(person, position, teamRoleId) {
        const { label, discordRole, robloxRole, teamRole } = POSITIONS[position];
        const discordPermission = (roleId, name) => ({
            kind: 'discord',
            name,
            roleId,
            has: state => state.discordRoles.has(roleId),
            add: () => discord('PUT', `/guilds/${guildId}/members/${person.discordId}/roles/${roleId}`, null, 'Jmenování v CVFL portálu'),
            remove: () => discord('DELETE', `/guilds/${guildId}/members/${person.discordId}/roles/${roleId}`, null, 'Odvolání v CVFL portálu')
        });
        return [
            discordPermission(discordRole, `Discord role ${label}`),
            ...(teamRole ? [discordPermission(teamRoleId, 'Discord týmová role')] : []),
            {
                kind: 'roblox',
                name: `Roblox role ${label} ve skupině`,
                roleId: robloxRole,
                has: state => Boolean(state.membership?.roles.has(robloxRole)),
                add: state => changeRobloxRole(state.membership.id, 'assignRole', robloxRole),
                remove: state => changeRobloxRole(state.membership.id, 'unassignRole', robloxRole)
            }
        ];
    }

    // Skutečný stav rolí; co nejde přečíst, se počítá jako chybějící.
    async function readState(person) {
        const [member, membership] = await Promise.all([
            discord('GET', `/guilds/${guildId}/members/${person.discordId}`).catch(() => null),
            robloxMembership(person.robloxUserId).catch(error => {
                console.error('[CVFL Kluby] Členství v Roblox skupině se nepodařilo načíst:', error.message);
                return undefined;
            })
        ]);
        return {
            discordRoles: new Set(member?.ok ? member.data.roles : []),
            discordReadable: Boolean(member?.ok),
            membership: membership || null,
            robloxReadable: membership !== undefined
        };
    }

    const attempt = async action => {
        try {
            const result = await action();
            if (!result.ok) console.error(`[CVFL Kluby] Změna role selhala (HTTP ${result.status}):`, JSON.stringify(result.data));
        } catch (error) {
            console.error('[CVFL Kluby] Změna role selhala:', error.message);
        }
    };

    /**
     * Přidělí všechny role pozice a ověří je. Když některá chybí, odebere ty právě přidané
     * a vyhodí chybu s výčtem. Vrací funkci, která přidělení vrátí zpět.
     */
    async function grant(person, position, teamRoleId) {
        requireConfig();
        if (POSITIONS[position].teamRole && !teamRoleId) throw new ClubError('Tým nemá nastavenou Discord roli (Administrace → Týmy a ligy).');
        const list = permissions(person, position, teamRoleId);
        const before = await readState(person);
        if (!before.discordReadable || !before.robloxReadable) {
            throw new ClubError(`Současné role uživatele ${personName(person)} nešlo ověřit na ${!before.discordReadable ? 'Discordu' : 'Robloxu'}. Zkuste to znovu.`, 502);
        }
        const added = list.filter(permission => !permission.has(before));
        for (const permission of added) {
            if (permission.kind === 'roblox' && !before.membership) continue;
            await attempt(() => permission.add(before));
        }

        let after = await readState(person);
        // Roblox i Discord mohou změnu ukázat se zpožděním.
        for (let retry = 0; retry < 2 && list.some(permission => !permission.has(after)); retry++) {
            await wait(1500);
            after = await readState(person);
        }

        const undo = async () => {
            const current = await readState(person);
            for (const permission of added) {
                if (permission.kind === 'roblox' && !before.membership) continue;
                // Nepřečtený stav: odebrání se zkusí i tak.
                await attempt(() => permission.remove(before));
            }
            const final = await readState(person);
            return added.filter(permission => permission.has(final) || (permission.has(current) && !final.discordReadable))
                .map(permission => permission.name);
        };

        const missing = list.filter(permission => !permission.has(after));
        if (!missing.length) return undo;
        const stuck = await undo();
        const notInGroup = !before.membership ? ' Uživatel není členem Roblox skupiny.' : '';
        throw new ClubError(
            `${personName(person)} nebyl jmenován. Nedostal: ${missing.map(permission => permission.name).join(', ')}.${notInGroup}` +
            (stuck.length ? ` Pozor, ručně odeberte: ${stuck.join(', ')}.` : ' Přidané role byly odebrány.')
        );
    }

    // Odebere role pozice kromě těch v keep; vrací názvy rolí, které se odebrat nepodařilo.
    async function revoke(person, position, teamRoleId, keep = new Set()) {
        const missing = missingConfig();
        if (missing.length) return [`žádné role (chybí ${missing.join(', ')})`];
        let resolved = person;
        try {
            const user = person.discordId ? { id: person.discordId } : await findDiscordMember(person.discordNick);
            resolved = { ...person, discordId: user?.id, robloxUserId: await findRobloxUserId(person.robloxNick) };
        } catch (error) {
            return [`všechny role (${error.message})`];
        }
        const list = permissions(resolved, position, teamRoleId || '')
            .filter(permission => permission.roleId && !keep.has(permission.roleId));
        const before = await readState(resolved);
        for (const permission of list) {
            if (permission.kind === 'discord' ? resolved.discordId : before.membership) {
                if (permission.has(before) || !before.discordReadable) await attempt(() => permission.remove(before));
            }
        }
        const after = await readState(resolved);
        const failed = list.filter(permission => permission.has(after)).map(permission => permission.name);
        // Kdo už na serveru není, roli nemá; chyba je jen nedostupný Roblox nebo nenalezený účet.
        if (!resolved.discordId) failed.push('Discord role (účet na serveru nenalezen)');
        if (!after.robloxReadable) failed.push('Roblox role (nešlo ověřit)');
        return failed;
    }

    // Role, které má člověk díky jiné pozici, a proto se nesmí odebrat.
    function rolesOf(position, teamRoleId) {
        const { discordRole, robloxRole, teamRole } = POSITIONS[position];
        return [discordRole, robloxRole, teamRole && teamRoleId].filter(Boolean);
    }

    /**
     * Zjistí, co zapsanému člověku chybí. Nic nemění. Co nejde ověřit kvůli chybě
     * Discordu nebo Robloxu, se nehlásí jako ztracené (unknown).
     */
    async function inspect({ robloxNick, discordNick, discordId }, position, teamRoleId) {
        requireConfig();
        const issues = [];
        let unknown = false;
        let memberId = discordId;
        let robloxUserId = null;
        let member = null;
        let membership;
        try {
            memberId ||= (await findDiscordMember(discordNick))?.id;
            if (memberId) {
                const result = await discord('GET', `/guilds/${guildId}/members/${memberId}`);
                if (result.ok) member = result.data;
                else if (result.status !== 404) unknown = true;
            }
            if (!member && !unknown) issues.push('není na Discord serveru');
        } catch (error) {
            console.error('[CVFL Kontrola] Discord:', error.message);
            unknown = true;
        }
        try {
            robloxUserId = await findRobloxUserId(robloxNick);
            if (!robloxUserId) issues.push('Roblox účet s tímto jménem neexistuje');
            else {
                membership = await robloxMembership(robloxUserId);
                if (!membership) issues.push('není v Roblox skupině');
            }
        } catch (error) {
            console.error('[CVFL Kontrola] Roblox:', error.message);
            unknown = true;
        }
        const state = { discordRoles: new Set(member?.roles || []), membership };
        for (const permission of permissions({ discordId: memberId }, position, teamRoleId || '')) {
            const readable = permission.kind === 'discord' ? member && permission.roleId : membership;
            if (readable && !permission.has(state)) issues.push(`chybí ${permission.name}`);
        }
        return { issues, unknown, discordId: memberId || null, robloxUserId };
    }

    async function postProblems(lines) {
        if (!botToken || !lines.length) return;
        let description = lines.join('\n');
        if (description.length > 4096) description = `${description.slice(0, 4090)}\n…`;
        const result = await discord('POST', `/channels/${logChannelId}/messages`, {
            embeds: [{ title: '⚠️ Denní kontrola majitelů a trenérů', description, color: 0xe74c3c }],
            allowed_mentions: { parse: [] }
        });
        if (!result.ok) console.error(`[CVFL Kontrola] Výsledek se nepodařilo odeslat (HTTP ${result.status}).`);
    }

    async function postLog({ title, person, team, actorId, percent }) {
        if (!botToken) return;
        const name = team.discord_server ? `[${team.name}](${team.discord_server})` : team.name;
        const lines = [
            `**Discord username:** ${person.discordId ? `<@${person.discordId}>` : escapeMarkdown(person.discordNick)}`,
            `**Roblox username:** ${escapeMarkdown(person.robloxNick)}`,
            `**Tým:** ${`${team.discord_emoji || ''} ${name}`.trim()}`,
            ...(percent ? [`**${title === 'Nový majitel' ? 'Podíl' : 'Nový podíl'}:** ${percent}%`] : []),
            '------------------------------------',
            `**Registroval:** <@${actorId}>`
        ];
        try {
            const result = await discord('POST', `/channels/${logChannelId}/messages`, {
                embeds: [{ title, description: lines.join('\n'), color: EMBED_COLOR }],
                allowed_mentions: { parse: [] }
            });
            if (!result.ok) console.error(`[CVFL Kluby] Log se nepodařilo odeslat (HTTP ${result.status}).`);
        } catch (error) {
            console.error('[CVFL Kluby] Log se nepodařilo odeslat:', error.message);
        }
    }

    function leagueEmbed([league, title, logo], teams, trainers, capos) {
        const blocks = teams.filter(team => team.league === league).map(team => {
            const mention = person => {
                const id = person.discord_id || person.discordId;
                return id ? `<@${id}>` : escapeMarkdown(person.discord_nick || person.discordName || person.robloxNick);
            };
            const people = role => trainers.filter(row => row.team_id === team.id && row.role === role);
            const owners = people('Owner').map(row => row.ownership_percent
                ? `${mention(row)} (${Number(row.ownership_percent)}%)`
                : mention(row));
            const managers = people('Manager').map(mention);
            const teamCapos = capos.filter(capo => capo.teamId === team.id).map(mention);
            const name = team.discord_server ? `[${team.name}](${team.discord_server})` : team.name;
            return [
                `**${`${team.discord_emoji || ''} ${name}`.trim()}**`,
                `**${owners.length > 1 ? 'Majitelé' : 'Majitel'}:** ${owners.join(', ') || 'N/A'}`,
                `**Trenéři:** ${managers.join(', ') || 'N/A'}`,
                `**Capo:** ${teamCapos.join(', ') || 'N/A'}`
            ].join('\n');
        });
        let description = blocks.join('\n\n') || 'V této lize zatím nejsou žádné týmy.';
        // Discord dovolí v popisu nejvýš 4096 znaků.
        if (description.length > 4096) description = `${description.slice(0, 4090)}\n…`;
        return { title: `${logo} Seznam týmů — ${title}`, description, color: EMBED_COLOR };
    }

    let lastChannelContent = '';
    let botUserId = null;

    // Upraví dvě zprávy bota v kanálu (1. a 2. liga), chybějící pošle. Beze změny nic neposílá.
    async function updateTeamsChannel({ teams, trainers, capos }) {
        if (!botToken) return;
        const sorted = [...teams].sort((a, b) => a.name.localeCompare(b.name, 'cs'));
        const embeds = LEAGUES.map(league => leagueEmbed(league, sorted, trainers, capos));
        const content = JSON.stringify(embeds);
        if (content === lastChannelContent) return;

        const check = result => {
            if (!result.ok) throw new Error(`Discord HTTP ${result.status}`);
            return result.data;
        };
        botUserId ||= check(await discord('GET', '/users/@me')).id;
        const messages = check(await discord('GET', `/channels/${teamsChannelId}/messages?after=0&limit=10`))
            .filter(message => message.author.id === botUserId)
            .sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
        for (const [index, embed] of embeds.entries()) {
            const body = { embeds: [embed], allowed_mentions: { parse: [] } };
            check(messages[index]
                ? await discord('PATCH', `/channels/${teamsChannelId}/messages/${messages[index].id}`, body)
                : await discord('POST', `/channels/${teamsChannelId}/messages`, body));
        }
        lastChannelContent = content;
    }

    return { missingConfig, findDiscordId, resolvePerson, grant, revoke, rolesOf, inspect, postLog, postProblems, updateTeamsChannel };
}

module.exports = { createDiscordClubs, ClubError, POSITIONS };

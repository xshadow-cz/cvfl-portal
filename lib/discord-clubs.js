/**
 * Napojení na Discord a Roblox: role majitelů, trenérů a rozhodčích, logy a kanál se seznamem týmů.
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

    // Jedna Discord role na jednom serveru.
    const discordPermission = (person, serverId, roleId, name) => ({
        kind: 'discord',
        name,
        roleId,
        guildId: serverId,
        has: state => Boolean(state.guilds.get(serverId)?.roles.has(roleId)),
        add: () => discord('PUT', `/guilds/${serverId}/members/${person.discordId}/roles/${roleId}`, null, 'Jmenování v CVFL portálu'),
        remove: () => discord('DELETE', `/guilds/${serverId}/members/${person.discordId}/roles/${roleId}`, null, 'Odvolání v CVFL portálu')
    });

    // Jedna role v Roblox skupině.
    const robloxPermission = (roleId, name) => ({
        kind: 'roblox',
        name,
        roleId,
        has: state => Boolean(state.membership?.roles.has(roleId)),
        add: state => changeRobloxRole(state.membership.id, 'assignRole', roleId),
        remove: state => changeRobloxRole(state.membership.id, 'unassignRole', roleId)
    });

    // Všechna oprávnění pozice v klubu.
    function permissions(person, position, teamRoleId) {
        const { label, discordRole, robloxRole, teamRole } = POSITIONS[position];
        return [
            discordPermission(person, guildId, discordRole, `Discord role ${label}`),
            ...(teamRole ? [discordPermission(person, guildId, teamRoleId, 'Discord týmová role')] : []),
            robloxPermission(robloxRole, `Roblox role ${label} ve skupině`)
        ];
    }

    // Členství na serveru. missing = na serveru není, readable = stav rolí se podařilo zjistit.
    async function readMember(serverId, discordId) {
        const result = await discord('GET', `/guilds/${serverId}/members/${discordId}`).catch(() => null);
        if (result?.ok) return { readable: true, missing: false, roles: new Set(result.data.roles) };
        // 10007 = Unknown Member; jiná 404 (např. bot není na serveru) je neověřený stav.
        const missing = result?.status === 404 && result.data?.code === 10007;
        return { readable: false, missing, roles: new Set() };
    }

    const serversOf = list => [...new Set(list.map(permission => permission.guildId).filter(Boolean))];
    const serverName = serverId => (serverId === guildId ? 'hlavním serveru' : 'serveru rozhodčích');

    // Skutečný stav rolí; co nejde přečíst, se počítá jako chybějící.
    async function readState(person, serverIds) {
        const [members, membership] = await Promise.all([
            Promise.all(serverIds.map(serverId => readMember(serverId, person.discordId))),
            robloxMembership(person.robloxUserId).catch(error => {
                console.error('[CVFL Kluby] Členství v Roblox skupině se nepodařilo načíst:', error.message);
                return undefined;
            })
        ]);
        return {
            guilds: new Map(serverIds.map((serverId, index) => [serverId, members[index]])),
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
     * Přidělí všechny role ze seznamu a ověří je. Když některá chybí, odebere ty právě přidané
     * a vyhodí chybu s výčtem. Vrací funkci, která přidělení vrátí zpět.
     */
    async function grantList(person, list, refusal) {
        requireConfig();
        const servers = serversOf(list);
        const before = await readState(person, servers);
        for (const serverId of servers) {
            const member = before.guilds.get(serverId);
            if (member.missing) {
                throw new ClubError(`${personName(person)} ${refusal}: není na Discord ${serverName(serverId)}.`);
            }
            if (!member.readable) {
                throw new ClubError(`Současné role uživatele ${personName(person)} nešlo ověřit na Discord ${serverName(serverId)}. Zkontrolujte, že tam bot ligy je, a zkuste to znovu.`, 502);
            }
        }
        if (!before.robloxReadable) {
            throw new ClubError(`Současné role uživatele ${personName(person)} nešlo ověřit na Robloxu. Zkuste to znovu.`, 502);
        }
        const added = list.filter(permission => !permission.has(before));
        for (const permission of added) {
            if (permission.kind === 'roblox' && !before.membership) continue;
            await attempt(() => permission.add(before));
        }

        let after = await readState(person, servers);
        // Roblox i Discord mohou změnu ukázat se zpožděním.
        for (let retry = 0; retry < 2 && list.some(permission => !permission.has(after)); retry++) {
            await wait(1500);
            after = await readState(person, servers);
        }

        const undo = async () => {
            const current = await readState(person, servers);
            for (const permission of added) {
                if (permission.kind === 'roblox' && !before.membership) continue;
                // Nepřečtený stav: odebrání se zkusí i tak.
                await attempt(() => permission.remove(before));
            }
            const final = await readState(person, servers);
            return added.filter(permission => permission.has(final) ||
                (permission.has(current) && permission.kind === 'discord' && !final.guilds.get(permission.guildId).readable))
                .map(permission => permission.name);
        };

        const missing = list.filter(permission => !permission.has(after));
        if (!missing.length) return undo;
        const stuck = await undo();
        const notInGroup = !before.membership ? ' Uživatel není členem Roblox skupiny.' : '';
        throw new ClubError(
            `${personName(person)} ${refusal}. Nedostal: ${missing.map(permission => permission.name).join(', ')}.${notInGroup}` +
            (stuck.length ? ` Pozor, ručně odeberte: ${stuck.join(', ')}.` : ' Přidané role byly odebrány.')
        );
    }

    async function grant(person, position, teamRoleId) {
        if (POSITIONS[position].teamRole && !teamRoleId) throw new ClubError('Tým nemá nastavenou Discord roli (Administrace → Týmy a ligy).');
        return grantList(person, permissions(person, position, teamRoleId), 'nebyl jmenován');
    }

    // Doplní z Discordu a Robloxu ID, která zapsanému člověku chybí.
    async function identify(person) {
        const user = person.discordId ? { id: person.discordId } : await findDiscordMember(person.discordNick);
        return { ...person, discordId: user?.id, robloxUserId: await findRobloxUserId(person.robloxNick) };
    }

    /**
     * Přidá (adding) nebo odebere role, na které dosáhne. Nic nevrací zpět;
     * vrací názvy rolí, u kterých se to nepodařilo. build(person) dodá seznam oprávnění.
     */
    async function changeList(person, build, adding) {
        const missing = missingConfig();
        if (missing.length) return [`žádné role (chybí ${missing.join(', ')})`];
        let resolved;
        try {
            resolved = await identify(person);
        } catch (error) {
            return [`všechny role (${error.message})`];
        }
        const list = build(resolved);
        const servers = serversOf(list);
        const before = await readState(resolved, servers);
        for (const permission of list) {
            if (permission.kind === 'roblox') {
                if (before.membership && permission.has(before) !== adding) {
                    await attempt(() => (adding ? permission.add(before) : permission.remove(before)));
                }
                continue;
            }
            const member = before.guilds.get(permission.guildId);
            if (!resolved.discordId || member.missing) continue;
            if (!member.readable || permission.has(before) !== adding) {
                await attempt(() => (adding ? permission.add(before) : permission.remove(before)));
            }
        }
        const after = await readState(resolved, servers);
        const failed = list.filter(permission => {
            if (permission.kind === 'roblox') return after.robloxReadable && permission.has(after) !== adding;
            const member = after.guilds.get(permission.guildId);
            // Kdo na serveru není, roli nemá: při odebírání je to v pořádku.
            if (member.missing) return adding;
            return !member.readable || permission.has(after) !== adding;
        }).map(permission => permission.name);
        // Bez nalezeného účtu se na Discordu ani Robloxu nic ověřit nedá.
        if (!resolved.discordId && list.some(permission => permission.kind === 'discord')) {
            failed.push('Discord role (účet na serveru nenalezen)');
        }
        if (!after.robloxReadable && list.some(permission => permission.kind === 'roblox')) {
            failed.push('Roblox role (nešlo ověřit)');
        }
        return [...new Set(failed)];
    }

    // Odebere role pozice kromě těch v keep; vrací názvy rolí, které se odebrat nepodařilo.
    const revoke = (person, position, teamRoleId, keep = new Set()) => changeList(
        person,
        resolved => permissions(resolved, position, teamRoleId || '')
            .filter(permission => permission.roleId && !keep.has(permission.roleId)),
        false
    );

    // Role, které má člověk díky jiné pozici, a proto se nesmí odebrat.
    function rolesOf(position, teamRoleId) {
        const { discordRole, robloxRole, teamRole } = POSITIONS[position];
        return [discordRole, robloxRole, teamRole && teamRoleId].filter(Boolean);
    }

    /**
     * Zjistí, co zapsanému člověku chybí a co má navíc. Nic nemění. Co nejde ověřit kvůli
     * chybě Discordu nebo Robloxu, se nehlásí jako ztracené (unknown).
     */
    async function inspectList({ robloxNick, discordNick, discordId }, expected, forbidden = () => []) {
        requireConfig();
        const issues = [];
        let unknown = false;
        let memberId = discordId;
        let robloxUserId = null;
        let membership;
        const guilds = new Map();
        try {
            memberId ||= (await findDiscordMember(discordNick))?.id;
            const servers = serversOf(expected({ discordId: memberId }));
            for (const serverId of servers) {
                const member = memberId
                    ? await readMember(serverId, memberId)
                    : { readable: false, missing: true, roles: new Set() };
                if (member.missing) issues.push(serverId === guildId ? 'není na Discord serveru' : 'není na Discord serveru rozhodčích');
                else if (!member.readable) unknown = true;
                guilds.set(serverId, member);
            }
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
        const state = { guilds, membership };
        const readable = permission => (permission.kind === 'discord'
            ? permission.roleId && guilds.get(permission.guildId)?.readable
            : membership);
        for (const permission of expected({ discordId: memberId })) {
            if (readable(permission) && !permission.has(state)) issues.push(`chybí ${permission.name}`);
        }
        for (const permission of forbidden({ discordId: memberId })) {
            if (readable(permission) && permission.has(state)) issues.push(`má navíc ${permission.name}`);
        }
        return { issues, unknown, discordId: memberId || null, robloxUserId };
    }

    const inspect = (person, position, teamRoleId) => inspectList(
        person, resolved => permissions(resolved, position, teamRoleId || '')
    );

    // Pošle embed do kanálu a vrátí ID zprávy; chyba odeslání nesmí shodit akci, která už proběhla.
    async function sendEmbed(channelId, embed) {
        if (!botToken) return;
        try {
            const result = await discord('POST', `/channels/${channelId}/messages`, {
                embeds: [embed],
                allowed_mentions: { parse: [] }
            });
            if (!result.ok) console.error(`[CVFL Discord] Zprávu do kanálu ${channelId} se nepodařilo odeslat (HTTP ${result.status}).`);
            return result.ok ? result.data?.id : null;
        } catch (error) {
            console.error(`[CVFL Discord] Zprávu do kanálu ${channelId} se nepodařilo odeslat:`, error.message);
        }
    }

    // Přepíše dřívější zprávu bota. true = hotovo, nebo už není co upravovat (zprávu někdo smazal).
    async function editEmbed(channelId, messageId, embed) {
        if (!botToken) return false;
        try {
            const result = await discord('PATCH', `/channels/${channelId}/messages/${messageId}`, {
                embeds: [embed],
                allowed_mentions: { parse: [] }
            });
            if (result.ok || result.status === 404) return true;
            console.error(`[CVFL Discord] Zprávu v kanálu ${channelId} se nepodařilo upravit (HTTP ${result.status}).`);
        } catch (error) {
            console.error(`[CVFL Discord] Zprávu v kanálu ${channelId} se nepodařilo upravit:`, error.message);
        }
        return false;
    }

    async function postProblems(lines, { title = '⚠️ Denní kontrola majitelů a trenérů', channelId = logChannelId } = {}) {
        if (!lines.length) return;
        let description = lines.join('\n');
        if (description.length > 4096) description = `${description.slice(0, 4090)}\n…`;
        await sendEmbed(channelId, { title, description, color: 0xe74c3c });
    }

    async function postLog({ title, person, team, actorId, percent }) {
        const name = team.discord_server ? `[${team.name}](${team.discord_server})` : team.name;
        const lines = [
            `**Discord username:** ${person.discordId ? `<@${person.discordId}>` : escapeMarkdown(person.discordNick)}`,
            `**Roblox username:** ${escapeMarkdown(person.robloxNick)}`,
            `**Tým:** ${`${team.discord_emoji || ''} ${name}`.trim()}`,
            ...(percent ? [`**${title === 'Nový majitel' ? 'Podíl' : 'Nový podíl'}:** ${percent}%`] : []),
            '------------------------------------',
            `**Registroval:** <@${actorId}>`
        ];
        await sendEmbed(logChannelId, { title, description: lines.join('\n'), color: EMBED_COLOR });
    }

    let botUserId = null;
    async function botId() {
        if (!botUserId) {
            const result = await discord('GET', '/users/@me');
            if (!result.ok) throw new Error(`Discord HTTP ${result.status}`);
            botUserId = result.data.id;
        }
        return botUserId;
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
        const ownId = await botId();
        const messages = check(await discord('GET', `/channels/${teamsChannelId}/messages?after=0&limit=10`))
            .filter(message => message.author.id === ownId)
            .sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
        for (const [index, embed] of embeds.entries()) {
            const body = { embeds: [embed], allowed_mentions: { parse: [] } };
            check(messages[index]
                ? await discord('PATCH', `/channels/${teamsChannelId}/messages/${messages[index].id}`, body)
                : await discord('POST', `/channels/${teamsChannelId}/messages`, body));
        }
        lastChannelContent = content;
    }

    return {
        guildId, missingConfig, requireConfig, findDiscordId, resolvePerson, botId,
        discordPermission, robloxPermission, grantList, changeList, inspectList,
        grant, revoke, rolesOf, inspect, sendEmbed, editEmbed, postLog, postProblems, updateTeamsChannel
    };
}

module.exports = { createDiscordClubs, ClubError, POSITIONS, escapeMarkdown, EMBED_COLOR };

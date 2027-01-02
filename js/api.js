/**
 * ====================================================================
 * CVFL Portál - API Klient a Propojení s Backend Databází
 * ====================================================================
 * 
 * Zajišťuje:
 * 1. Automatické načtení dat z Node.js + Express backendu (SQLite / PostgreSQL databáze)
 * 2. Veškerá aplikační data se načítají a ukládají pouze přes backend
 * 3. Odesílání změn na server (zápisy, hráči, rozhodčí, tresty, odpočty)
 */

import {
    state,
    teamsData,
    playersData,
    trainersData,
    refereesData,
    matchesData,
    stadiumsData,
    refereeAssignmentsData,
    suspensionsData
} from './state.js';

const configuredApiOrigin = typeof window.CVFL_API_ORIGIN === 'string'
    ? window.CVFL_API_ORIGIN.trim().replace(/\/+$/, '')
    : '';

// Na localhostu se používá místní server, jinak produkční doména
const defaultApiOrigin = ['localhost', '127.0.0.1'].includes(window.location?.hostname)
    ? window.location.origin
    : 'https://api.portal.cvfl.cz';
let API_ORIGIN = configuredApiOrigin || defaultApiOrigin;
let isBackendConnected = false;

export function getApiOrigin() {
    return API_ORIGIN;
}

export function getStadiumImageUrl(stadium) {
    return `/assets/stadiums/${encodeURIComponent(stadium.imageFile)}`;
}

export async function apiSetCompetitionVisibility(section, visible) {
    const result = await requestJSON('/competition-visibility', {
        method: 'PUT',
        body: JSON.stringify({ section, visible })
    });
    return result.visible;
}

function localFallbackApiOrigin() {
    return null;
}

async function fetchApi(path, options = {}) {
    const actionButton = window.__cvflActionButton;
    const tracksAction = actionButton instanceof HTMLButtonElement && !actionButton.disabled;
    if (tracksAction) {
        actionButton.dataset.cvflActionLocked = 'true';
        actionButton.setAttribute('aria-busy', 'true');
        actionButton.disabled = true;
        actionButton.dataset.cvflPendingRequests = String(
            (Number(actionButton.dataset.cvflPendingRequests) || 0) + 1
        );
    }

    try {
        return await fetchApiRequest(path, options);
    } finally {
        if (tracksAction) {
            const pendingRequests = Math.max(0, (Number(actionButton.dataset.cvflPendingRequests) || 1) - 1);
            actionButton.dataset.cvflPendingRequests = String(pendingRequests);
            if (pendingRequests === 0) {
                window.setTimeout(() => {
                    if (actionButton.dataset.cvflPendingRequests !== '0') return;
                    actionButton.disabled = false;
                    actionButton.removeAttribute('aria-busy');
                    delete actionButton.dataset.cvflPendingRequests;
                    delete actionButton.dataset.cvflActionLocked;
                }, 350);
            }
        }
    }
}

async function fetchApiRequest(path, options = {}) {
    const requestOptions = {
        ...options,
        credentials: 'include',
        headers: {
            Accept: 'application/json',
            ...options.headers
        }
    };
    const primaryOrigin = API_ORIGIN;
    const fallbackOrigin = localFallbackApiOrigin();
    let response;
    try {
        response = await fetch(`${primaryOrigin}/api${path}`, requestOptions);
    } catch (error) {
        if (!fallbackOrigin || fallbackOrigin === primaryOrigin) {
            throw new Error(`Nelze se připojit k API na ${primaryOrigin}: ${error.message}`);
        }
        response = await fetch(`${fallbackOrigin}/api${path}`, requestOptions);
        API_ORIGIN = fallbackOrigin;
        return response;
    }

    if (response.headers.get('content-type')?.includes('application/json') ||
        !fallbackOrigin || fallbackOrigin === primaryOrigin) {
        return response;
    }

    const fallbackResponse = await fetch(`${fallbackOrigin}/api${path}`, requestOptions);
    if (fallbackResponse.headers.get('content-type')?.includes('application/json')) {
        API_ORIGIN = fallbackOrigin;
        return fallbackResponse;
    }
    return response;
}

export function isApiOnline() {
    return isBackendConnected;
}

async function requestJSON(path, options = {}) {
    const response = await fetchApi(path, {
        ...options,
        headers: {
            ...(options.body ? { 'Content-Type': 'application/json' } : {}),
            ...options.headers
        }
    });
    let json;
    try {
        json = await response.json();
    } catch {
        const deploymentHint = response.status === 404
            ? ' Pravděpodobně běží starší backend; restartujte jej nebo ověřte, že web a API používají stejnou verzi.'
            : '';
        throw new Error(
            `API endpoint ${path} vrátil místo JSON jiné údaje (HTTP ${response.status}). ` +
            `Zkontrolujte, zda web používá správný backend. Aktuální API: ${API_ORIGIN}.${deploymentHint}`
        );
    }
    if (response.status === 401 && typeof window.handleSessionRevoked === 'function') {
        window.handleSessionRevoked();
    }
    if (!response.ok || json.success === false) {
        throw new Error(json.error || `Server vrátil stav ${response.status}.`);
    }
    return json;
}

export async function loadDiscordSession() {
    let response;
    for (let attempt = 0; attempt < 3; attempt++) {
        try {
            response = await fetchApi('/auth/me', {
                headers: { Accept: 'application/json' },
                cache: 'no-store',
                signal: AbortSignal.timeout(15000)
            });
        } catch (error) {
            if (attempt === 2) throw error;
            await new Promise(resolve => setTimeout(resolve, 750 * (attempt + 1)));
            continue;
        }
        if (![502, 503, 504].includes(response.status) || attempt === 2) break;
        await new Promise(resolve => setTimeout(resolve, 750 * (attempt + 1)));
    }

    let json;
    try {
        json = await response.json();
    } catch {
        const deploymentHint = response.status === 404
            ? ' Pravděpodobně běží starší backend; restartujte jej nebo ověřte, že web a API používají stejnou verzi.'
            : '';
        throw new Error(
            `API endpoint /auth/me vrátil místo JSON jiné údaje (HTTP ${response.status}). ` +
            `Zkontrolujte, zda web používá správný backend. Aktuální API: ${API_ORIGIN}.${deploymentHint}`
        );
    }
    if (response.status === 401) return { authenticated: false };
    if (!response.ok) throw new Error(json.error || `Server vrátil stav ${response.status}.`);
    return { authenticated: true, user: json.user, roles: json.roles };
}

export async function apiLogoutDiscord() {
    await requestJSON('/auth/logout', { method: 'POST' });
}

export async function apiGetDiscordUsers() {
    const result = await requestJSON('/admin/discord-users');
    return result.data;
}

export async function apiGetDiscordUser(discordId) {
    const result = await requestJSON(`/admin/discord-users/${encodeURIComponent(discordId)}`);
    return result.data;
}

export async function apiSetDiscordUserRoles(discordId, roles) {
    return requestJSON(`/admin/discord-users/${encodeURIComponent(discordId)}/roles`, {
        method: 'PUT',
        body: JSON.stringify({ roles })
    });
}

export async function apiRevokeDiscordUserAccess(discordId) {
    await requestJSON(`/admin/discord-users/${encodeURIComponent(discordId)}`, { method: 'DELETE' });
}

export async function apiUnlinkRoblox() {
    await requestJSON('/account/roblox', { method: 'DELETE' });
}

export async function apiUnlinkDiscordUserRoblox(discordId) {
    await requestJSON(`/admin/discord-users/${encodeURIComponent(discordId)}/roblox`, { method: 'DELETE' });
}

export async function apiGetPlayerSyncStatus() {
    const result = await requestJSON('/admin/player-sync-status');
    return result.data;
}

export async function apiGetRobloxPlayerAvatar(playerId) {
    const result = await requestJSON(`/players/${encodeURIComponent(playerId)}/avatar`);
    return result.avatarUrl;
}

export async function apiGetRefereeProfile(query) {
    const result = await requestJSON(`/referees/profile?${new URLSearchParams(query)}`);
    return result.referee;
}

export async function apiGetMatchSummary(matchId) {
    const result = await requestJSON(`/match-summary/${encodeURIComponent(matchId)}`);
    return result.match;
}

export async function apiGetRobloxAvatarByName(name) {
    const result = await requestJSON(`/roblox/avatar?name=${encodeURIComponent(name)}`);
    return result.avatarUrl;
}

export async function apiGetRobloxRefereeAvatar(refereeId) {
    const result = await requestJSON(`/referees/${encodeURIComponent(refereeId)}/avatar`);
    return result.avatarUrl;
}

export async function apiGetRobloxRefereeAvatarByName(name) {
    const result = await requestJSON(`/referees/avatar?name=${encodeURIComponent(name)}`);
    return result.avatarUrl;
}

let lastStateVersion = '';

function applyStateData(data) {
    if (Array.isArray(data.teams)) {
        teamsData.length = 0;
        teamsData.push(...data.teams.map(team => team.logoVersion
            ? { ...team, logo: `${API_ORIGIN}/api/teams/${team.id}/logo?v=${encodeURIComponent(team.logoVersion)}` }
            : team));
    }

    // Naplnění hráčů
    if (Array.isArray(data.players)) {
        playersData.length = 0;
        playersData.push(...data.players);
    }

    // Naplnění rozhodčích
    if (Array.isArray(data.referees)) {
        refereesData.length = 0;
        refereesData.push(...data.referees);
    }
    if (Array.isArray(data.stadiums)) {
        stadiumsData.length = 0;
        stadiumsData.push(...data.stadiums);
    }
    if (Number.isInteger(data.refereeCount)) {
        state.refereeCount = data.refereeCount;
    }

    // Naplnění trenérů
    if (Array.isArray(data.trainers)) {
        trainersData.length = 0;
        trainersData.push(...data.trainers);
    }

    state.maintenanceMode = Boolean(data.maintenanceMode);
    state.isMaintenanceMode = state.maintenanceMode;
    state.maintenanceNotice = data.maintenanceNotice || '';
    state.playerSyncEnabled = Boolean(data.playerSyncEnabled);
    state.roleCheck = data.roleCheck || null;
    state.managerRequests = data.managerRequests || [];
    state.blacklist = data.blacklist || [];
    state.kits = data.kits || [];
    state.finance = data.finance || [];
    state.refereeRoleCheck = data.refereeRoleCheck || null;
    if (data.competitionVisibility && typeof data.competitionVisibility === 'object') {
        state.competitionVisibility = {
            nadstavba: Boolean(data.competitionVisibility.nadstavba),
            baraz: Boolean(data.competitionVisibility.baraz),
            molcup: Boolean(data.competitionVisibility.molcup)
        };
    }

    // Naplnění zápasů
    if (Array.isArray(data.matches)) {
        matchesData.length = 0;
        matchesData.push(...data.matches);
    }
    if (Array.isArray(data.refereeAssignments)) {
        refereeAssignmentsData.length = 0;
        refereeAssignmentsData.push(...data.refereeAssignments);
    }

    // Naplnění disciplinárních trestů
    if (Array.isArray(data.suspensions)) {
        suspensionsData.length = 0;
        suspensionsData.push(...data.suspensions);
    }

    // Naplnění odečtů bodů do objektu state (pokud existuje)
    if (Array.isArray(data.pointsDeductions) && Array.isArray(state.pointsDeductions)) {
        state.pointsDeductions.length = 0;
        state.pointsDeductions.push(...data.pointsDeductions);
    }

}

// Stav se ukládá i v prohlížeči, takže při další návštěvě stačí stáhnout jen změny.
const STATE_CACHE_KEY = 'cvfl_state_v1';
// Naposledy ověřený uživatel a role: po obnovení stránky se portál zobrazí hned.
const SESSION_CACHE_KEY = 'cvfl_session_info';
let lastStateJson = '';

export function storeCachedSession(user, roles) {
    try {
        localStorage.setItem(SESSION_CACHE_KEY, JSON.stringify({ user, roles }));
    } catch {
        // Bez úložiště se jen ověřuje před zobrazením jako dřív
    }
}

export function readCachedSession() {
    try {
        const session = JSON.parse(localStorage.getItem(SESSION_CACHE_KEY));
        return session?.user?.discordId && Array.isArray(session.roles) ? session : null;
    } catch {
        return null;
    }
}

export function clearStateCache() {
    lastStateVersion = '';
    lastStateJson = '';
    try {
        localStorage.removeItem(STATE_CACHE_KEY);
        localStorage.removeItem(SESSION_CACHE_KEY);
    } catch {
        // Úložiště prohlížeče není dostupné
    }
}

function restoreStateCache() {
    if (lastStateJson) return;
    try {
        const cached = JSON.parse(localStorage.getItem(STATE_CACHE_KEY));
        // Data jiného účtu se nepoužijí: každá role vidí něco jiného.
        if (cached?.owner !== state.currentUser?.discordId) return;
        lastStateVersion = cached.version;
        lastStateJson = cached.json;
    } catch {
        clearStateCache();
    }
}

function storeState(version, data) {
    lastStateVersion = version || '';
    lastStateJson = JSON.stringify(data);
    try {
        localStorage.setItem(STATE_CACHE_KEY, JSON.stringify({
            owner: state.currentUser?.discordId,
            version: lastStateVersion,
            json: lastStateJson
        }));
    } catch {
        // Plné nebo zakázané úložiště: data zůstanou jen v paměti
    }
}

function applyStateDelta(data, { set, patch }) {
    Object.assign(data, set);
    for (const [key, { upsert, remove, order }] of Object.entries(patch)) {
        const items = new Map(data[key].map(item => [item.id, item]));
        remove.forEach(id => items.delete(id));
        upsert.forEach(item => items.set(item.id, item));
        data[key] = order ? order.map(id => items.get(id)) : [...items.values()];
    }
    return data;
}

// Stáhne změny od poslední známé verze. Vrací, zda se data změnila.
async function fetchState() {
    const since = lastStateVersion ? `&since=${encodeURIComponent(lastStateVersion)}` : '';
    const response = await fetchApi(`/state?delta=1${since}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal: AbortSignal.timeout(10000)
    });
    if (response.status === 401) {
        clearStateCache();
        window.handleSessionRevoked?.();
    }
    if (!response.ok) throw new Error(`Server vrátil stav ${response.status}`);
    const json = await response.json();
    if (!json?.success) throw new Error(json?.error || 'Neplatná odpověď serveru.');
    if (json.unchanged) return false;
    if (!json.delta) {
        storeState(json.version, json.data);
        return true;
    }
    try {
        storeState(json.version, applyStateDelta(JSON.parse(lastStateJson), json.delta));
    } catch (error) {
        // Poškozená uložená data: stáhnout všechno znovu
        clearStateCache();
        return fetchState();
    }
    return true;
}

// Vždy z čerstvé kopie, aby neuložené úpravy v aplikaci nezměnily uložený stav.
function applyStoredState() {
    applyStateData(JSON.parse(lastStateJson));
    isBackendConnected = true;
}

// Naplní data z úložiště prohlížeče bez dotazu na server. Zápisy zůstávají zablokované, dokud se data neověří.
export function loadCachedState() {
    try {
        restoreStateCache();
        if (!lastStateJson) return false;
        applyStateData(JSON.parse(lastStateJson));
        return true;
    } catch {
        clearStateCache();
        return false;
    }
}

/**
 * Načte stav z backendu při startu aplikace
 */
export async function loadInitialStateFromAPI() {
    try {
        restoreStateCache();
        await fetchState();
        applyStoredState();
        console.log(`%c[CVFL API] ✅ Úspěšně připojeno k databázi na ${API_ORIGIN}/api.`, 'color: #aefb12; font-weight: bold;');
        return true;
    } catch (err) {
        isBackendConnected = false;
        console.error('[CVFL API] Nelze načíst stav z databáze:', err);
        return false;
    }
}

export async function syncStateFromAPIIfChanged() {
    try {
        const changed = await fetchState();
        if (changed) applyStoredState();
        isBackendConnected = true;
        return { ok: true, changed };
    } catch {
        return { ok: false, changed: false };
    }
}

export async function apiCreateTeam(team) {
    const result = await requestJSON('/teams', {
        method: 'POST',
        body: JSON.stringify(team)
    });
    return result.id;
}

export async function apiUpdateTeam(team) {
    await requestJSON(`/teams/${team.id}`, {
        method: 'PUT',
        body: JSON.stringify({
            name: team.name,
            shortName: team.shortName,
            league: team.league,
            ...(team.color !== undefined ? { color: team.color } : {}),
            ...(team.logo !== undefined ? { logo: team.logo } : {}),
            ...(team.discordEmoji !== undefined ? { discordEmoji: team.discordEmoji } : {}),
            ...(team.discordRoleId !== undefined ? { discordRoleId: team.discordRoleId } : {}),
            ...(team.discordServer !== undefined ? { discordServer: team.discordServer || '' } : {})
        })
    });
}

export async function apiDeleteTeam(teamId) {
    return await requestJSON(`/teams/${teamId}`, { method: 'DELETE' });
}

export async function apiGetStadiumImages() {
    return (await requestJSON('/stadium-images')).images;
}

export async function apiCreateStadium(stadium) {
    const result = await requestJSON('/stadiums', {
        method: 'POST',
        body: JSON.stringify(stadium)
    });
    return result;
}

export async function apiDeleteStadium(stadiumId) {
    return await requestJSON(`/stadiums/${stadiumId}`, { method: 'DELETE' });
}

export async function apiSaveTeamManagement(teamId, management) {
    return await requestJSON(`/teams/${teamId}/management`, {
        method: 'PUT',
        body: JSON.stringify(management)
    });
}

export async function apiSyncTeamRoles(teamId) {
    return await requestJSON(`/teams/${teamId}/management/roles`, { method: 'POST' });
}

export async function apiAppointManager(teamId, manager) {
    return await requestJSON(`/club/${teamId}/managers`, { method: 'POST', body: JSON.stringify(manager) });
}

export async function apiDecideManagerRequest(requestId, decision, reason) {
    return await requestJSON(`/admin/manager-requests/${encodeURIComponent(requestId)}/${decision}`, {
        method: 'POST',
        body: JSON.stringify({ reason })
    });
}

export async function apiAddBlacklist(entry) {
    return await requestJSON('/admin/blacklist', { method: 'POST', body: JSON.stringify(entry) });
}

export async function apiRemoveBlacklist(entryId) {
    return await requestJSON(`/admin/blacklist/${encodeURIComponent(entryId)}`, { method: 'DELETE' });
}

export async function apiSackManager(teamId, trainerId) {
    return await requestJSON(`/club/${teamId}/managers/${trainerId}`, { method: 'DELETE' });
}

export async function apiSetClubDiscord(teamId, link) {
    return await requestJSON(`/club/${teamId}/discord`, { method: 'PUT', body: JSON.stringify({ link }) });
}

export async function apiGetClothingImage(assetId) {
    return (await requestJSON(`/roblox/clothing-image/${encodeURIComponent(assetId)}`)).imageUrl;
}

export async function apiGetClothing(kind, assetId) {
    return await requestJSON(`/roblox/clothing/${kind}/${encodeURIComponent(assetId)}`);
}

export async function apiSubmitKit(teamId, slot, kit) {
    return await requestJSON(`/club/${teamId}/kits/${slot}`, { method: 'PUT', body: JSON.stringify(kit) });
}

export async function apiRemoveKit(teamId, slot, part, version) {
    return await requestJSON(`/club/${teamId}/kits/${slot}/${part}/${encodeURIComponent(version)}`, { method: 'DELETE' });
}

export async function apiDecideKit(teamId, slot, decision, body) {
    return await requestJSON(`/admin/kits/${teamId}/${slot}/${decision}`, { method: 'POST', body: JSON.stringify(body) });
}

export async function apiDeleteKit(teamId, slot, version) {
    return await requestJSON(`/admin/kits/${teamId}/${slot}/${encodeURIComponent(version)}`, { method: 'DELETE' });
}

export async function apiFinance(path, body) {
    return await requestJSON(`/finance${path}`, { method: 'POST', body: JSON.stringify(body) });
}

export async function apiSetMaintenance(enabled, notice = state.maintenanceNotice) {
    await requestJSON('/maintenance', {
        method: 'PUT',
        body: JSON.stringify({ enabled, notice })
    });
}

/**
 * Uloží nebo aktualizuje zápas v databázi
 */
export async function apiSaveMatch(match) {
    if (!match) throw new Error('Chybí údaje o zápasu.');
    if (!isBackendConnected) throw new Error('Databáze není dostupná; zápis nebyl uložen.');
    return await requestJSON(`/matches/${match.id}`, {
        method: 'PUT',
        body: JSON.stringify(match)
    });
}

export async function apiForfeitMatch(matchId, winner, reason) {
    return await requestJSON(`/matches/${matchId}/forfeit`, {
        method: 'POST',
        body: JSON.stringify({ winner, reason })
    });
}

export async function apiCancelMatchForfeit(matchId) {
    return await requestJSON(`/matches/${matchId}/forfeit`, { method: 'DELETE' });
}

/**
 * Vytvoří nový zápas v databázi
 */
export async function apiCreateMatch(match) {
    if (!match) return;
    if (!isBackendConnected) throw new Error('Databáze není dostupná; zápas nebyl vytvořen.');
    try {
        const json = await requestJSON('/matches', {
            method: 'POST',
            body: JSON.stringify(match)
        });
        if (json && json.id) {
            match.id = json.id;
        }
    } catch (err) {
        console.warn('[CVFL API] Chyba při ukládání nového zápasu:', err.message);
        throw err;
    }
}

/**
 * Smaže zápas v databázi
 */
export async function apiDeleteMatch(matchId) {
    if (!isBackendConnected) throw new Error('Databáze není dostupná; zápas nebyl smazán.');
    try {
        await requestJSON(`/matches/${matchId}`, {
            method: 'DELETE'
        });
    } catch (err) {
        console.warn('[CVFL API] Chyba při mazání zápasu:', err.message);
        throw err;
    }
}

/**
 * Uloží nového hráče do databáze
 */
export async function apiCreatePlayer(player) {
    if (!player) throw new Error('Chybí údaje o hráči.');
    const result = await requestJSON('/players', {
        method: 'POST',
        body: JSON.stringify(player)
    });
    return result.id;
}

/**
 * Smaže hráče v databázi
 */
export async function apiDeletePlayer(playerId) {
    if (!isBackendConnected) throw new Error('Databáze není dostupná; hráč nebyl smazán.');
    try {
        await requestJSON(`/players/${playerId}`, {
            method: 'DELETE'
        });
    } catch (err) {
        console.warn('[CVFL API] Chyba při mazání hráče:', err.message);
        throw err;
    }
}

/**
 * Aktualizuje údaje a statistiky hráče v databázi
 */
export async function apiUpdatePlayer(player) {
    if (!player) throw new Error('Chybí údaje o hráči.');
    await requestJSON(`/players/${player.id}`, {
        method: 'PUT',
        body: JSON.stringify({
            ...(player.teamId !== undefined ? { teamId: player.teamId } : {}),
            ...(player.isTransferBanned !== undefined ? { isTransferBanned: player.isTransferBanned } : {}),
            ...(player.goals !== undefined ? { goals: player.goals } : {}),
            ...(player.assists !== undefined ? { assists: player.assists } : {}),
            ...(player.cleanSheets !== undefined ? { cleanSheets: player.cleanSheets } : {}),
            ...(player.motm !== undefined ? { motm: player.motm } : {})
        })
    });
}

export async function apiSetRefereeDelegate(refereeId, isDelegate) {
    const id = Number(refereeId);
    if (!Number.isSafeInteger(id) || id < 1 || typeof isDelegate !== 'boolean') {
        throw new Error('Neplatné údaje pro změnu oprávnění delegáta.');
    }
    await requestJSON(`/referees/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ isDelegate })
    });
}

// Správa licencí; odpověď může nést upozornění na role, které se nepodařilo změnit.
const refereeRequest = (path, method, body) => requestJSON(`/referees${path}`, {
    method,
    ...(body ? { body: JSON.stringify(body) } : {})
});
export const apiRegisterReferee = referee => refereeRequest('', 'POST', referee);
export const apiChangeRefereeLicense = (id, license) => refereeRequest(`/${id}`, 'PUT', { license });
export const apiRemoveReferee = id => refereeRequest(`/${id}`, 'DELETE');
export const apiSuspendReferee = (id, suspension) => refereeRequest(`/${id}/suspension`, 'POST', suspension);
export const apiUnsuspendReferee = id => refereeRequest(`/${id}/suspension`, 'DELETE');
export const apiSyncRefereeRoles = id => refereeRequest(`/${id}/roles`, 'POST');

/**
 * Přidá disciplinární trest do databáze
 */
export async function apiCreateSuspension(susp) {
    if (!susp) throw new Error('Chybí údaje o trestu.');
    const result = await requestJSON('/suspensions', {
        method: 'POST',
        body: JSON.stringify(susp)
    });
    return result.id;
}

/**
 * Zruší disciplinární trest v databázi
 */
export async function apiDeleteSuspension(suspId) {
    await requestJSON(`/suspensions/${suspId}`, { method: 'DELETE' });
}

/**
 * Přiřadí zápas týmu hráče k odslouženému trestu
 */
export async function apiAddSuspensionMatch(suspId, matchId) {
    await requestJSON(`/suspensions/${suspId}/matches`, {
        method: 'POST',
        body: JSON.stringify({ matchId })
    });
}

/**
 * Odebere zápas z odslouženého trestu
 */
export async function apiRemoveSuspensionMatch(suspId, matchId) {
    await requestJSON(`/suspensions/${suspId}/matches/${matchId}`, { method: 'DELETE' });
}

export async function apiCreatePointsDeduction(teamId, points, reason) {
    return requestJSON('/deductions', {
        method: 'POST',
        body: JSON.stringify({ teamId, points, reason })
    });
}

export async function apiDeletePointsDeductionsForTeam(teamId) {
    await requestJSON(`/deductions/team/${teamId}`, { method: 'DELETE' });
}

/**
 * Zaznamená DK Audit Log do databáze
 */
export async function apiLogDKAction(action, target, details) {
    return requestJSON('/audit-logs', {
        method: 'POST',
        body: JSON.stringify({ action, target, details })
    });
}
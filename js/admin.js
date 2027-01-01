/**
 * CVFL Portál - Administrace, Tvorba Zápasů, Registrace Hráčů a Statistiky
 */

import { state, teamsData, playersData, trainersData, refereesData, matchesData, stadiumsData, suspensionsData, hasRole } from './state.js';
import { showToast, openConfirmModal } from './ui.js';
import { logDKAction } from './disciplinary.js';
import { renderMatches } from './matches.js';
import { renderDashboard } from './dashboard.js';
import { renderCompetitions, switchCompTab, getPlayoffGroupStartingTeams, COMPETITION_SECTION_TABS } from './competitions.js';
import { renderRefereeAssignments } from './referees.js';
import { renderTeams } from './teams.js';
import { getMatchStatusLabel } from './match-status.js';
import { getMatchRoundLabel, getRoundFilterOptions, matchesRoundFilter } from './match-rounds.js';
import {
    getTeamLogoMarkup, getTeamProfileLinkMarkup, getTeamShortName, getTeamColor, escapeTeamName
} from './team-logo.js';
import {
    apiCreateMatch, apiDeleteMatch, apiCreatePlayer, apiCreateTeam,
    apiUpdateTeam, apiDeleteTeam, apiCreateStadium, apiDeleteStadium, getStadiumImageUrl, apiGetStadiumImages, apiGetDiscordUsers, apiSetDiscordUserRoles,
    apiRevokeDiscordUserAccess, apiUnlinkDiscordUserRoblox,
    apiGetDiscordUser,
    apiSetCompetitionVisibility
} from './api.js';

let discordUserAccounts = [];
let loadedDiscordUserId = null;

// Skupina o titul a skupina o udržení se zakládají samostatně, ale patří do soutěže CVFL 1. Liga
const PLAYOFF_GROUP_COMPETITIONS = ['Skupina o titul', 'Skupina o udržení'];

function getCreateMatchCompetition(selectedComp) {
    return PLAYOFF_GROUP_COMPETITIONS.includes(selectedComp) ? 'CVFL 1. Liga' : selectedComp;
}

export function updateCreateMatchTeams() {
    const compEl = document.getElementById('create-match-comp');
    if (!compEl) return;
    const selectedComp = compEl.value;
    const comp = getCreateMatchCompetition(selectedComp);
    const selectRound = document.getElementById('create-match-round');
    const selectHome = document.getElementById('create-match-home');
    const selectAway = document.getElementById('create-match-away');

    if (!selectRound || !selectHome || !selectAway) return;

    const isPlayoffGroup = PLAYOFF_GROUP_COMPETITIONS.includes(selectedComp);
    const roundOptions = isPlayoffGroup
        ? [1, 2, 3, 4].map(round => ({ value: `stage:${selectedComp} — ${round}. kolo`, label: `${round}. kolo` }))
        : getRoundFilterOptions(comp, { includeAll: false })
            // Kola skupin 1. Ligy se zakládají jen v jejich vlastní soutěži
            .filter(option => !(comp === 'CVFL 1. Liga' && option.value.startsWith('stage:')));
    selectRound.innerHTML = roundOptions
        .map(option => `<option value="${option.value}">${option.label}</option>`)
        .join('');

    let leagueKey = '1_Liga';
    if (comp === 'CVFL 2. Liga') leagueKey = '2_Liga';

    const filteredTeams = isPlayoffGroup
        ? getPlayoffGroupStartingTeams(selectedComp)
        : teamsData.filter(t => ['MOL Cup', 'Baráž o 1. Ligu'].includes(comp) ? true : t.league === leagueKey);

    selectHome.innerHTML = filteredTeams.map(t => `<option value="${t.id}">${escapeTeamName(t.name)}</option>`).join('');
    selectAway.innerHTML = filteredTeams.map(t => `<option value="${t.id}">${escapeTeamName(t.name)}</option>`).join('');
    
    if (selectAway.options.length > 1) {
        selectAway.selectedIndex = 1;
    }
}

function updateCreateMatchStadiumSelect() {
    const select = document.getElementById('create-match-stadium');
    if (!select) return;
    const availableStadiums = stadiumsData.filter(stadium => stadium.hasImage);
    select.innerHTML = `<option value="">${availableStadiums.length ? 'Vyberte stadion' : 'Nejprve přidejte stadion s obrázkem'}</option>` +
        availableStadiums.map(stadium => `<option value="${escapeTeamName(stadium.name)}">${escapeTeamName(stadium.name)}</option>`).join('');
    select.disabled = availableStadiums.length === 0;
}

export async function submitCreateMatch() {
    const comp = getCreateMatchCompetition(document.getElementById('create-match-comp').value);
    const roundVal = document.getElementById('create-match-round').value;
    const postseasonRound = /^stage:(Skupina o (?:titul|udržení)) — (\d+)\. kolo$/.exec(roundVal);
    const dateVal = document.getElementById('create-match-date').value;
    const stadiumVal = document.getElementById('create-match-stadium').value;
    const homeId = parseInt(document.getElementById('create-match-home').value);
    const awayId = parseInt(document.getElementById('create-match-away').value);

    if (!stadiumVal) {
        showToast('Před vytvořením utkání vyberte stadion s obrázkem.', true);
        return;
    }
    if (homeId === awayId) {
        showToast("Domácí a hostující tým nesmí být stejný!", true);
        return;
    }

    const newMatch = {
        id: Date.now(),
        round: comp === 'MOL Cup' ? 1 : (postseasonRound ? Number(postseasonRound[2]) : parseInt(roundVal, 10)),
        competition: comp,
        cupStage: comp === 'MOL Cup' ? roundVal.replace(/^stage:/, '') : comp === 'Baráž o 1. Ligu' ? 'Semifinále' : postseasonRound ? `${postseasonRound[1]} — ${postseasonRound[2]}. kolo` : null,
        homeTeamId: homeId,
        awayTeamId: awayId,
        homeScore: 0,
        awayScore: 0,
        homePenaltyScore: 0,
        awayPenaltyScore: 0,
        stadium: stadiumVal,
        matchDate: dateVal || 'TBD',
        recorder: '',
        status: "Scheduled",
        homeKitSelected: "Home",
        awayKitSelected: "Away",
        referee: null,
        fourthRef: null,
        var: null,
        delegate: null,
        homeRoster: [],
        awayRoster: [],
        homeStaff: [],
        awayStaff: [],
        periodChecks: { h1Started: false, h1Ended: false, h2Started: false, h2Ended: false, penaltiesStarted: false, penaltiesEnded: false },
        checks: {
            fansIssue: false,
            systemIssue: false,
            playersIssue: false,
            staffIssue: false,
            homeStaffReviewed: false,
            awayStaffReviewed: false
        },
        events: []
    };

    try {
        await apiCreateMatch(newMatch);
    } catch (error) {
        showToast(`Utkání se nepodařilo vytvořit: ${error.message}`, true);
        return;
    }
    matchesData.push(newMatch);
    showToast("Nové utkání bylo úspěšně vytvořeno!");
    renderMatches();
    renderDashboard();
    renderCompetitions();
    renderRefereeAssignments();
    renderAdminMatchesDeleteList();
}

let stadiumImageFiles = null;
let stadiumImagesLoading = false;

// Seznam souborů se mění jen nasazením, stačí ho načíst jednou.
async function loadStadiumImagePicker() {
    const picker = document.getElementById('admin-add-stadium-image');
    if (!picker || stadiumImageFiles || stadiumImagesLoading || !hasRole('Admin')) return;
    stadiumImagesLoading = true;
    try {
        stadiumImageFiles = await apiGetStadiumImages();
        picker.innerHTML = stadiumImageFiles.length
            ? stadiumImageFiles.map(file => `
                <label class="cursor-pointer">
                    <input type="radio" name="stadium-image" value="${escapeTeamName(file)}" class="peer sr-only">
                    <span class="block rounded-lg border-2 border-transparent p-1 peer-checked:border-[#aefb12] peer-focus-visible:border-white">
                        <img src="${escapeTeamName(getStadiumImageUrl({ imageFile: file }))}" alt="" loading="lazy" decoding="async" class="h-20 w-full rounded object-cover">
                        <span class="block truncate text-xs text-gray-300">${escapeTeamName(file)}</span>
                    </span>
                </label>`).join('')
            : '<p class="col-span-full p-3 text-center text-xs text-amber-300">Ve složce assets/stadiums nejsou žádné obrázky.</p>';
    } catch (error) {
        picker.innerHTML = `<p class="col-span-full p-3 text-center text-xs text-red-300">Obrázky se nepodařilo načíst: ${escapeTeamName(error.message)}</p>`;
    } finally {
        stadiumImagesLoading = false;
    }
}

export async function submitAdminAddStadium(event) {
    event.preventDefault();
    const nameInput = document.getElementById('admin-add-stadium-name');
    const selected = document.querySelector('input[name="stadium-image"]:checked');
    const name = nameInput.value.trim();
    if (!name) {
        showToast('Zadejte název stadionu.', true);
        return;
    }
    if (!selected) {
        showToast('Vyberte obrázek stadionu.', true);
        return;
    }
    const imageFile = selected.value;
    try {
        const result = await apiCreateStadium({ name, imageFile });
        const existing = stadiumsData.find(stadium => stadium.id === result.id);
        if (existing) {
            existing.name = name;
            existing.hasImage = true;
            existing.imageFile = imageFile;
        } else {
            stadiumsData.push({ id: result.id, name, hasImage: true, imageFile });
        }
        nameInput.value = '';
        selected.checked = false;
        renderAdminStadiumsList();
        updateCreateMatchStadiumSelect();
        renderDashboard();
        showToast(result.updated ? `Obrázek stadionu ${name} byl aktualizován.` : `Stadion ${name} byl přidán.`);
    } catch (error) {
        showToast(`Stadion se nepodařilo uložit: ${error.message}`, true);
    }
}

export function prepareStadiumImageUpload(stadiumId) {
    const stadium = stadiumsData.find(item => item.id === stadiumId);
    const nameInput = document.getElementById('admin-add-stadium-name');
    const picker = document.getElementById('admin-add-stadium-image');
    if (!stadium || !nameInput || !picker) return;
    nameInput.value = stadium.name;
    picker.querySelectorAll('input').forEach(input => { input.checked = input.value === stadium.imageFile; });
    picker.querySelector('input')?.focus({ preventScroll: true });
    picker.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

export function deleteAdminStadiumWithConfirm(stadiumId) {
    const stadium = stadiumsData.find(item => Number(item.id) === Number(stadiumId));
    if (!stadium) return;
    openConfirmModal(
        'Smazat stadion?',
        `Stadion ${stadium.name} bude odstraněn a u všech jeho utkání se stadion změní na „TBD“.`,
        async () => {
            let result;
            try {
                result = await apiDeleteStadium(stadium.id);
            } catch (error) {
                showToast(`Stadion se nepodařilo smazat: ${error.message}`, true);
                return;
            }
            const deletedName = result.name || stadium.name;
            const index = stadiumsData.findIndex(item => Number(item.id) === Number(stadium.id));
            if (index !== -1) stadiumsData.splice(index, 1);
            matchesData.forEach(match => {
                if (String(match.stadium || '').trim() === deletedName) match.stadium = 'TBD';
            });
            renderAdminStadiumsList();
            updateCreateMatchStadiumSelect();
            renderMatches();
            renderDashboard();
            renderCompetitions();
            logDKAction('ODSTRANĚNÍ_STADIONU', deletedName, 'Stadion byl odstraněn; přiřazená utkání byla nastavena na TBD.');
            showToast(`Stadion ${deletedName} byl smazán.`);
        },
        false
    );
}

export function renderAdminStadiumsList() {
    const list = document.getElementById('admin-stadiums-list');
    if (!list) return;
    if (!stadiumsData.length) {
        list.innerHTML = '<p class="p-3 text-center text-xs text-gray-400">Zatím nejsou přidány žádné stadiony.</p>';
        return;
    }
    list.innerHTML = stadiumsData.map(stadium => `
        <article class="admin-item overflow-hidden">
            ${stadium.hasImage
                ? `<img src="${escapeTeamName(getStadiumImageUrl(stadium))}" alt="" loading="lazy" decoding="async" class="h-32 w-full object-cover">`
                : '<div class="flex h-32 w-full items-center justify-center bg-white/5 text-gray-600"><i class="fa-solid fa-image text-2xl"></i></div>'}
            <div class="space-y-3 p-3">
                <div class="min-w-0">
                    <p class="truncate font-bold text-white">${escapeTeamName(stadium.name)}</p>
                    <p class="truncate text-xs ${stadium.hasImage ? 'text-gray-500' : 'text-amber-300'}">${stadium.hasImage ? escapeTeamName(stadium.imageFile) : 'Vyberte obrázek'}</p>
                </div>
                <div class="flex flex-wrap gap-2">
                    <button type="button" onclick="prepareStadiumImageUpload(${Number(stadium.id)})" class="admin-btn admin-btn-secondary flex-1">
                        ${stadium.hasImage ? 'Změnit obrázek' : 'Vybrat obrázek'}
                    </button>
                    <button type="button" onclick="deleteAdminStadiumWithConfirm(${Number(stadium.id)})" class="admin-btn admin-btn-danger">
                        Smazat
                    </button>
                </div>
            </div>
        </article>
    `).join('');
}

export async function toggleExtraSection(secId, isShown) {
    if (!['nadstavba', 'baraz', 'molcup'].includes(secId) || !hasRole('Admin')) {
        showToast('Viditelnost soutěže může měnit pouze administrátor.', true);
        renderAdmin();
        return;
    }

    const checkbox = document.getElementById(`toggle-sec-${secId}`);
    const sectionTabs = COMPETITION_SECTION_TABS[secId];
    if (checkbox) checkbox.disabled = true;
    try {
        const visible = await apiSetCompetitionVisibility(secId, Boolean(isShown));
        state.competitionVisibility[secId] = visible;
        if (!visible && sectionTabs.includes(state.activeCompTab)) {
            switchCompTab('liga1');
        } else {
            renderCompetitions();
        }
        showToast(`Sekce ${secId.toUpperCase()} byla ${visible ? 'ZOBRAZENA' : 'SCHOVÁNA'}.`);
    } catch (error) {
        if (checkbox) checkbox.checked = Boolean(state.competitionVisibility[secId]);
        showToast(`Viditelnost sekce se nepodařilo uložit: ${error.message}`, true);
    } finally {
        if (checkbox) checkbox.disabled = false;
    }
}

export function renderAdmin() {
    updateAdminStats();
    updateCreateMatchTeams();
    updateCreateMatchStadiumSelect();
    Object.keys(COMPETITION_SECTION_TABS).forEach(section => {
        const checkbox = document.getElementById(`toggle-sec-${section}`);
        const isShown = Boolean(state.competitionVisibility[section]);
        if (checkbox) checkbox.checked = isShown;
    });

    const maintenanceToggle = document.getElementById('admin-maintenance-toggle');
    if (maintenanceToggle) maintenanceToggle.checked = state.isMaintenanceMode;
    renderAdminTeamsList();
    renderAdminStadiumsList();
    loadStadiumImagePicker();
    renderDiscordRoleManagement();
    onAdminMatchFilterChange(true);
    renderAdminMatchesDeleteList();
}

export async function renderDiscordRoleManagement() {
    const options = document.getElementById('admin-discord-role-options');
    const list = document.getElementById('admin-discord-user-list');
    if (!options || !list) return;

    // Rozhodčí, delegáti a vedoucí mužstev vyplývají z propojeného Roblox účtu.
    const roles = [
        ['Admin', 'Vedení Ligy'],
        ['Referee_Manager', 'Vedení Rozhodčích'],
        ['DK', 'Disciplinární Komise']
    ];
    options.innerHTML = roles
        .map(([role, label]) => `
        <label class="admin-role-option flex items-center gap-2">
            <input type="checkbox" data-discord-role="${role}" data-role-field="edit" class="accent-[#5865f2] w-4 h-4">
            <span>${escapeHtml(label)}</span>
        </label>
    `).join('');

    try {
        discordUserAccounts = await apiGetDiscordUsers();
        renderDiscordUsers();
    } catch (error) {
        list.innerHTML = `<p class="p-3 text-xs text-red-400">Seznam účtů se nepodařilo načíst: ${escapeHtml(error.message)}</p>`;
        showToast(`Discord účty se nepodařilo načíst: ${error.message}`, true);
    }
}

function roleLabel(role) {
    if (role.startsWith('Team_Manager_')) {
        const team = teamsData.find(item => `Team_Manager_${item.id}` === role);
        return `Vedoucí Mužstva — ${team ? getTeamShortName(team) : role.slice('Team_Manager_'.length)}`;
    }
    return { Admin: 'Vedení Ligy', Referee_Manager: 'Vedení Rozhodčích', DK: 'Disciplinární Komise', Delegate: 'Delegát Utkání', Referee: 'Rozhodčí' }[role] || role;
}

// Aktivní role a ručně přidělené, které čekají na propojení Roblox účtu.
function describeRoles(user) {
    const waiting = (user.assignedRoles || []).filter(role => !user.roles.includes(role));
    const parts = [user.roles.map(roleLabel).join(', ') || 'Bez aktivních rolí'];
    if (waiting.length) parts.push(`čeká na propojení Robloxu: ${waiting.map(roleLabel).join(', ')}`);
    return parts.join(' · ');
}

function renderDiscordUsers() {
    const list = document.getElementById('admin-discord-user-list');
    if (!list) return;
    const search = document.getElementById('admin-discord-user-search')?.value.trim().toLocaleLowerCase('cs') || '';
    const filteredUsers = discordUserAccounts.filter(user =>
        `${user.username} ${user.discordId} ${user.roles.map(roleLabel).join(' ')} ${user.roles.join(' ')}`.toLocaleLowerCase('cs').includes(search)
    );
    if (filteredUsers.length === 0) {
        list.innerHTML = discordUserAccounts.length
            ? '<p class="p-3 text-xs text-gray-400">Žádné Discord účty neodpovídají hledání.</p>'
            : '<p class="p-3 text-xs text-gray-400">V databázi zatím nejsou žádné Discord účty.</p>';
        return;
    }
    list.innerHTML = filteredUsers.map(user => `
        <div class="admin-item flex flex-col sm:flex-row justify-between gap-3 items-start sm:items-center p-4 text-xs">
            <div>
                <strong class="text-white">${escapeHtml(user.username)}</strong>
                <span class="block font-mono text-gray-400">${escapeHtml(user.discordId)}</span>
                <span class="block text-gray-300">${escapeHtml(describeRoles(user))}</span>
                <span class="block text-gray-400">Roblox: ${user.hasRoblox ? 'propojen' : 'nepropojen'}</span>
            </div>
            <div class="flex flex-wrap items-center gap-2">
                ${user.hasRoblox ? `<button type="button" onclick="unlinkDiscordUserRoblox('${escapeHtml(user.discordId)}')" class="admin-btn admin-btn-secondary">Odpojit Roblox</button>` : ''}
                ${user.isOwner
                ? '<span class="text-amber-300 font-bold">Vlastník — všechny role</span>'
                : `
                    <button type="button" onclick="editDiscordUserRoles('${escapeHtml(user.discordId)}')" class="admin-btn admin-btn-secondary">Změnit role</button>
                    <button type="button" onclick="revokeDiscordUserAccess('${escapeHtml(user.discordId)}')" class="admin-btn admin-btn-danger">Odebrat přístup</button>`}
            </div>
        </div>
    `).join('');
}

export function filterDiscordUsers() {
    renderDiscordUsers();
}

function displayDiscordUserRoles(user) {
    loadedDiscordUserId = user.discordId;
    document.getElementById('admin-discord-user-id').value = user.discordId;
    const roles = new Set(user.isOwner ? user.roles : user.assignedRoles);
    document.querySelectorAll('[data-role-field="edit"]').forEach(input => {
        input.checked = roles.has(input.dataset.discordRole);
    });
    const status = document.getElementById('admin-discord-user-lookup-status');
    if (status) {
        status.textContent = `Načten účet ${user.username} (${user.discordId}). Role: ${describeRoles(user)}.`;
    }
    document.getElementById('admin-discord-user-delete')?.classList.toggle('hidden', user.isOwner);
}

function clearDiscordUserRoles() {
    document.querySelectorAll('[data-role-field="edit"]').forEach(input => {
        input.checked = false;
    });
}

export async function lookupDiscordUserRoles() {
    const discordId = document.getElementById('admin-discord-user-id').value.trim();
    if (!/^\d{17,20}$/.test(discordId)) {
        showToast('Zadejte platné Discord ID (17–20 číslic).', true);
        return;
    }
    const status = document.getElementById('admin-discord-user-lookup-status');
    if (status) status.textContent = 'Načítám účet a role…';
    loadedDiscordUserId = null;
    clearDiscordUserRoles();
    document.getElementById('admin-discord-user-delete')?.classList.add('hidden');
    try {
        const user = await apiGetDiscordUser(discordId);
        if (!user || user.discordId !== discordId || !Array.isArray(user.roles)) {
            throw new Error('Server vrátil neúplné údaje účtu nebo jeho rolí.');
        }
        if (document.getElementById('admin-discord-user-id').value.trim() !== discordId) return;
        displayDiscordUserRoles(user);
        const cached = discordUserAccounts.find(account => account.discordId === user.discordId);
        if (cached) Object.assign(cached, user);
        else discordUserAccounts.push(user);
        renderDiscordUsers();
    } catch (error) {
        if (document.getElementById('admin-discord-user-id').value.trim() !== discordId) return;
        loadedDiscordUserId = null;
        clearDiscordUserRoles();
        document.getElementById('admin-discord-user-delete')?.classList.add('hidden');
        if (status) status.textContent = error.message;
        showToast(`Účet se nepodařilo načíst: ${error.message}`, true);
    }
}

export function handleDiscordUserIdKeydown(event) {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    lookupDiscordUserRoles();
}

export function invalidateDiscordUserLookup() {
    const discordId = document.getElementById('admin-discord-user-id').value.trim();
    if (!loadedDiscordUserId || loadedDiscordUserId === discordId) return;
    loadedDiscordUserId = null;
    clearDiscordUserRoles();
    document.getElementById('admin-discord-user-delete')?.classList.add('hidden');
    document.getElementById('admin-discord-user-lookup-status').textContent = 'Změnilo se Discord ID. Načtěte účet znovu před úpravou.';
}

export async function editDiscordUserRoles(discordId) {
    const form = document.getElementById('admin-discord-user-form');
    form.scrollIntoView({ behavior: 'smooth', block: 'center' });
    document.getElementById('admin-discord-user-id').value = discordId;
    await lookupDiscordUserRoles();
}

export async function saveDiscordUserRoles(event) {
    event.preventDefault();
    const discordId = document.getElementById('admin-discord-user-id').value.trim();
    if (!loadedDiscordUserId || loadedDiscordUserId !== discordId) {
        await lookupDiscordUserRoles();
        return;
    }
    const roles = Array.from(document.querySelectorAll('[data-role-field="edit"]:checked')).map(input => input.dataset.discordRole);
    try {
        const result = await apiSetDiscordUserRoles(discordId, roles);
        showToast(`Role účtu ${discordId} byly uloženy.`);
        await renderDiscordRoleManagement();
        await lookupDiscordUserRoles();
    } catch (error) {
        showToast(`Role Discord účtu se nepodařilo uložit: ${error.message}`, true);
    }
}

export async function deleteDiscordUserFromDatabase() {
    if (!loadedDiscordUserId) return;
    if (document.getElementById('admin-discord-user-id').value.trim() !== loadedDiscordUserId) {
        showToast('Načtěte znovu účet odpovídající zadanému Discord ID.', true);
        return;
    }
    const user = discordUserAccounts.find(account => account.discordId === loadedDiscordUserId);
    if (!user || user.isOwner) return;
    openConfirmModal('Smazat Discord účet z databáze?', `Opravdu chcete trvale smazat účet ${user.username} (${user.discordId})? Jeho přihlášené relace budou ukončeny ale může se kdykoliv znovu přihlásit jako nový účet bez rolí.`, async () => {
        try {
            await apiRevokeDiscordUserAccess(user.discordId);
            discordUserAccounts = discordUserAccounts.filter(account => account.discordId !== user.discordId);
            loadedDiscordUserId = null;
            document.getElementById('admin-discord-user-id').value = '';
            document.querySelectorAll('[data-role-field="edit"]').forEach(input => { input.checked = false; });
            document.getElementById('admin-discord-user-delete')?.classList.add('hidden');
            renderDiscordUsers();
            showToast(`Účet ${user.discordId} byl smazán z databáze.`);
        } catch (error) {
            showToast(`Účet se nepodařilo smazat: ${error.message}`, true);
        }
    }, false);
}

export function revokeDiscordUserAccess(discordId) {
    const user = discordUserAccounts.find(account => account.discordId === discordId);
    if (!user || user.isOwner) return;
    openConfirmModal('Odebrat přístup?', `Opravdu chcete účtu ${user.username} odebrat všechny role a ukončit jeho přihlášení?`, async () => {
        try {
            await apiRevokeDiscordUserAccess(discordId);
            showToast(`Přístup účtu ${discordId} byl odebrán.`);
            await renderDiscordRoleManagement();
        } catch (error) {
            showToast(`Přístup se nepodařilo odebrat: ${error.message}`, true);
        }
    }, false);
}

export function unlinkDiscordUserRoblox(discordId) {
    const user = discordUserAccounts.find(account => account.discordId === discordId);
    if (!user?.hasRoblox) return;
    openConfirmModal('Odpojit Roblox účet?', `Opravdu chcete účtu ${user.username} (${discordId}) odpojit Roblox? Uložené Roblox ID a jméno se smažou a účet přijde o všechny role.`, async () => {
        try {
            await apiUnlinkDiscordUserRoblox(discordId);
            // Vlastní role se odpojením mění, proto se portál načte znovu.
            if (state.currentUser?.discordId === discordId) {
                window.location.reload();
                return;
            }
            user.hasRoblox = false;
            user.roles = user.isOwner ? user.roles : [];
            renderDiscordUsers();
            showToast(`Roblox účet uživatele ${user.username} byl odpojen.`);
        } catch (error) {
            showToast(`Roblox účet se nepodařilo odpojit: ${error.message}`, true);
        }
    }, false);
}

function escapeHtml(value) {
    return value.replace(/[&<>"']/g, char => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[char]);
}

// Největší logo na webu je 80 px (h-20), na Retině 160 px; větší soubory jen zbytečně zatěžují přenos z Renderu.
const TEAM_LOGO_SIZE = 160;

// Přijme libovolný čtvercový obrázek a zmenší ho na PNG, které se ukládá do databáze.
async function readSquareTeamLogo(input) {
    const file = input?.files?.[0];
    if (!file) return undefined;
    const url = URL.createObjectURL(file);
    try {
        const image = new Image();
        image.src = url;
        try {
            await image.decode();
        } catch {
            throw new Error('Soubor se nepodařilo načíst jako obrázek.');
        }
        const { naturalWidth: width, naturalHeight: height } = image;
        if (!width || width !== height) throw new Error('Logo musí mít čtvercový poměr stran.');
        // Malé obrázky se nezvětšují; vektorové SVG se vykreslí rovnou v cílové velikosti.
        const size = file.type === 'image/svg+xml' ? TEAM_LOGO_SIZE : Math.min(width, TEAM_LOGO_SIZE);
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const context = canvas.getContext('2d');
        context.imageSmoothingQuality = 'high';
        context.drawImage(image, 0, 0, size, size);
        return canvas.toDataURL('image/png');
    } finally {
        URL.revokeObjectURL(url);
    }
}

export function renderAdminTeamsList() {
    const list = document.getElementById('admin-teams-list');
    if (!list) return;
    if (teamsData.length === 0) {
        list.innerHTML = '<p class="p-3 text-center text-xs text-gray-400">V databázi zatím nejsou žádné týmy.</p>';
        return;
    }

    const field = 'w-full min-w-0 bg-[#0e1a4f] border border-[#1e307d] rounded p-2 text-white';
    list.innerHTML = teamsData.map(team => `
        <article class="admin-item space-y-3 p-4" style="border-left:6px solid ${getTeamColor(team)}">
            <div class="flex flex-wrap items-center gap-3">
                <span class="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-white/5">${getTeamLogoMarkup(team, 'h-8 w-8') || '<i class="fa-solid fa-shield-halved text-gray-500"></i>'}</span>
                <div class="min-w-[9rem] flex-1 overflow-hidden text-sm font-bold">${getTeamProfileLinkMarkup(team, { logoClassName: 'hidden' })}</div>
                <button onclick="saveAdminTeam(${team.id})" class="admin-btn admin-btn-primary"><i class="fa-solid fa-floppy-disk mr-1"></i> Uložit</button>
                <button onclick="deleteAdminTeam(${team.id})" class="admin-btn admin-btn-danger"><i class="fa-solid fa-trash-can mr-1"></i> Smazat</button>
            </div>
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_10rem_4rem_minmax(0,1fr)]">
                <label class="admin-field">Celý název
                    <input id="admin-team-name-${team.id}" value="${escapeHtml(team.name)}" maxlength="100" aria-label="Celý oficiální název týmu" placeholder="Celý název" class="${field}">
                </label>
                <label class="admin-field">Krátký název
                    <input id="admin-team-short-name-${team.id}" value="${escapeHtml(getTeamShortName(team))}" maxlength="40" aria-label="Krátký název týmu" placeholder="Krátký název" class="${field}">
                </label>
                <label class="admin-field">Liga
                    <select id="admin-team-league-${team.id}" aria-label="Liga týmu" class="${field}">
                        <option value="1_Liga" ${team.league === '1_Liga' ? 'selected' : ''}>CVFL 1. Liga</option>
                        <option value="2_Liga" ${team.league === '2_Liga' ? 'selected' : ''}>CVFL 2. Liga</option>
                    </select>
                </label>
                <label class="admin-field">Barva
                    <input id="admin-team-color-${team.id}" type="color" value="${getTeamColor(team)}" aria-label="Barva týmu ${escapeHtml(team.name)}" class="${field}">
                </label>
                <label class="admin-field">Nové logo
                    <input id="admin-team-logo-${team.id}" type="file" accept="image/*" aria-label="Nahrát čtvercové logo týmu" class="${field}">
                </label>
                <label class="admin-field">Discord emoji
                    <input id="admin-team-emoji-${team.id}" value="${escapeHtml(team.discordEmoji || '')}" maxlength="64" placeholder="<:nazev:123…>" aria-label="Discord emoji týmu" class="${field}">
                </label>
                <label class="admin-field">ID Discord role týmu
                    <input id="admin-team-role-${team.id}" value="${escapeHtml(team.discordRoleId || '')}" maxlength="20" inputmode="numeric" placeholder="17–20 číslic" aria-label="ID Discord role týmu" class="${field}">
                </label>
                <label class="admin-field">Pozvánka na Discord klubu
                    <input id="admin-team-invite-${team.id}" value="${escapeHtml(team.discordServer || '')}" maxlength="200" type="url" placeholder="https://discord.gg/…" aria-label="Pozvánka na Discord klubu" class="${field}">
                </label>
            </div>
        </article>
    `).join('');
}

function refreshTeamDataViews() {
    renderAdmin();
    renderTeams();
    renderDashboard();
    renderCompetitions();
    updateCreateMatchTeams();
}

export async function submitAdminAddTeam(event) {
    event.preventDefault();
    const nameInput = document.getElementById('admin-add-team-name');
    const shortNameInput = document.getElementById('admin-add-team-short-name');
    const league = document.getElementById('admin-add-team-league').value;
    const color = document.getElementById('admin-add-team-color').value;
    const name = nameInput.value.trim();
    const shortName = shortNameInput.value.trim() || name;
    if (!name) {
        showToast('Zadejte název týmu.', true);
        return;
    }

    try {
        const logo = await readSquareTeamLogo(document.getElementById('admin-add-team-logo'));
        const id = await apiCreateTeam({ name, shortName, league, color, logo });
        teamsData.push({ id, name, shortName, league, color, logo: logo || null, basePoints: 0, deducted: 0, deductionReason: '', played: 0, won: 0, drawn: 0, lost: 0, gf: 0, ga: 0 });
        nameInput.value = '';
        shortNameInput.value = '';
        document.getElementById('admin-add-team-color').value = '#13236b';
        document.getElementById('admin-add-team-logo').value = '';
        refreshTeamDataViews();
        showToast(`Tým ${name} byl přidán.`);
    } catch (error) {
        showToast(`Tým se nepodařilo přidat: ${error.message}`, true);
    }
}

export async function saveAdminTeam(teamId) {
    const team = teamsData.find(item => item.id === teamId);
    const nameInput = document.getElementById(`admin-team-name-${teamId}`);
    const shortNameInput = document.getElementById(`admin-team-short-name-${teamId}`);
    const leagueInput = document.getElementById(`admin-team-league-${teamId}`);
    const colorInput = document.getElementById(`admin-team-color-${teamId}`);
    const name = nameInput.value.trim();
    const shortName = shortNameInput.value.trim();
    const league = leagueInput.value;
    const color = colorInput.value;
    const discordEmoji = document.getElementById(`admin-team-emoji-${teamId}`).value.trim();
    const discordRoleId = document.getElementById(`admin-team-role-${teamId}`).value.trim();
    const discordServer = document.getElementById(`admin-team-invite-${teamId}`).value.trim();
    if (!team || !name || !shortName) {
        showToast('Zadejte celý i krátký název týmu.', true);
        return;
    }

    try {
        const logo = await readSquareTeamLogo(document.getElementById(`admin-team-logo-${teamId}`));
        await apiUpdateTeam({ id: teamId, name, shortName, league, color, discordEmoji, discordRoleId, discordServer, ...(logo !== undefined ? { logo } : {}) });
        team.discordEmoji = discordEmoji;
        team.discordRoleId = discordRoleId;
        team.discordServer = discordServer || null;
        team.name = name;
        team.shortName = shortName;
        team.league = league;
        team.color = color;
        if (logo !== undefined) team.logo = logo;
        refreshTeamDataViews();
        showToast(`Tým ${name} byl aktualizován.`);
    } catch (error) {
        showToast(`Tým se nepodařilo uložit: ${error.message}`, true);
    }
}

export function deleteAdminTeam(teamId) {
    const team = teamsData.find(item => item.id === teamId);
    if (!team) return;

    openConfirmModal('Smazat tým?', `Opravdu chcete smazat tým ${team.name}? Jeho hráči zůstanou v databázi jako nepřiřazení. Týmy se zápasy smazat nelze.`, async () => {
        try {
            const { warnings = [] } = await apiDeleteTeam(teamId);
            const index = teamsData.findIndex(item => item.id === teamId);
            if (index !== -1) teamsData.splice(index, 1);
            playersData.forEach(player => {
                if (player.teamId === teamId) {
                    player.teamId = null;
                }
            });
            for (let index = suspensionsData.length - 1; index >= 0; index--) {
                if (suspensionsData[index].teamName === team.name) suspensionsData.splice(index, 1);
            }
            if (state.activeTeamId === teamId) state.activeTeamId = teamsData[0]?.id ?? null;
            refreshTeamDataViews();
            showToast(`Tým ${team.name} byl smazán.`);
            if (warnings.length) window.alert(warnings.join('\n'));
        } catch (error) {
            showToast(`Tým se nepodařilo smazat: ${error.message}`, true);
        }
    }, false);
}

export function onAdminMatchFilterChange(updateRoundOptions = false) {
    const compSelect = document.getElementById('admin-match-filter-competition');
    const roundSelect = document.getElementById('admin-match-filter-round');
    if (!compSelect || !roundSelect) return;
    if (updateRoundOptions) {
        const previousValue = roundSelect.value;
        roundSelect.innerHTML = getRoundFilterOptions(compSelect.value)
            .map(option => `<option value="${option.value}">${option.label}</option>`)
            .join('');
        if (Array.from(roundSelect.options).some(option => option.value === previousValue)) {
            roundSelect.value = previousValue;
        }
    }
    renderAdminMatchesDeleteList();
}

export function renderAdminMatchesDeleteList() {
    const list = document.getElementById('admin-matches-delete-list');
    if (!list) return;

    const compSelect = document.getElementById('admin-match-filter-competition');
    const roundSelect = document.getElementById('admin-match-filter-round');
    const statusSelect = document.getElementById('admin-match-filter-status');
    const selectedComp = compSelect?.value || 'ALL';
    const selectedRound = roundSelect?.value || 'ALL';
    const selectedStatus = statusSelect?.value || 'ALL';
    const filteredMatches = matchesData.filter(match =>
        (selectedComp === 'ALL' || match.competition === selectedComp) &&
        matchesRoundFilter(match, selectedRound) &&
        (selectedStatus === 'ALL' || match.status === selectedStatus)
    );

    if (filteredMatches.length === 0) {
        list.innerHTML = `<div class="p-4 text-center text-gray-400 text-xs">Žádné zápasy ke správě.</div>`;
        return;
    }

    list.innerHTML = filteredMatches.map(m => {
        const home = teamsData.find(t => t.id === m.homeTeamId);
        const away = teamsData.find(t => t.id === m.awayTeamId);
        const roundText = getMatchRoundLabel(m);

        return `
            <div class="admin-item flex flex-col gap-3 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between">
                <div class="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span class="font-bold text-[#aefb12]">${m.competition} (${roundText})</span>
                    <span class="flex min-w-0 max-w-full items-center gap-2 overflow-hidden font-bold text-white"><span class="min-w-0 shrink">${home ? getTeamProfileLinkMarkup(home) : ''}</span><span class="shrink-0">vs</span><span class="min-w-0 shrink">${away ? getTeamProfileLinkMarkup(away) : ''}</span></span>
                    <span class="text-gray-400">${getMatchStatusLabel(m.status)}</span>
                </div>
                <button onclick="deleteMatchFromAdmin(${m.id})" class="admin-btn admin-btn-danger w-full whitespace-nowrap sm:w-auto">
                    <i class="fa-solid fa-trash-can mr-1"></i> Smazat Zápas
                </button>
            </div>
        `;
    }).join('');
}

export function deleteMatchFromAdmin(matchId) {
    const match = matchesData.find(m => m.id === matchId);
    if (!match) return;

    const home = teamsData.find(t => t.id === match.homeTeamId);
    const away = teamsData.find(t => t.id === match.awayTeamId);
    const matchName = `${getTeamShortName(home)} vs ${getTeamShortName(away)}`;

    openConfirmModal("Smazat Utkání?", `Opravdu chcete trvale smazat zápas ${escapeTeamName(matchName)}?`, (reason) => {
        const idx = matchesData.findIndex(m => m.id === matchId);
        if (idx !== -1) {
            matchesData.splice(idx, 1);
            apiDeleteMatch(matchId);
            logDKAction("SMAZÁNÍ_ZÁPASU", matchName, `Zápas smazán v administraci. Důvod: ${reason}`);
            showToast(`Zápas ${matchName} byl smazán.`);
            renderAdminMatchesDeleteList();
            renderMatches();
            renderDashboard();
            renderCompetitions();
            renderRefereeAssignments();
        }
    }, true);
}

export function updateAdminStats() {
    const elPlayers = document.getElementById('dash-stat-players');
    const elReferees = document.getElementById('dash-stat-referees');

    if (elPlayers) elPlayers.textContent = String(playersData.filter(player => !player.isArchived).length);
    if (elReferees) elReferees.textContent = String(state.refereeCount || refereesData.length);
}
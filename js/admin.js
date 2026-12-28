/**
 * CVFL Portál - Administrace, Tvorba Zápasů, Registrace Hráčů a Statistiky
 */

import { state, teamsData, playersData, trainersData, refereesData, matchesData, stadiumsData, suspensionsData } from './state.js';
import { showToast, openConfirmModal } from './ui.js';
import { logDKAction } from './disciplinary.js';
import { renderMatches } from './matches.js';
import { renderDashboard } from './dashboard.js';
import { renderCompetitions, switchCompTab, getPlayoffGroupStartingTeams } from './competitions.js';
import { renderTeamManagersDropdown } from './navigation.js';
import { renderRefereeAssignments } from './referees.js';
import { renderTeams } from './teams.js';
import { getMatchStatusLabel } from './match-status.js';
import { getMatchRoundLabel, getRoundFilterOptions, matchesRoundFilter } from './match-rounds.js';
import {
    getTeamLogoMarkup, getTeamProfileLinkMarkup, getTeamShortName, getTeamColor, escapeTeamName
} from './team-logo.js';
import {
    apiCreateMatch, apiDeleteMatch, apiCreatePlayer, apiCreateTrainer, apiCreateTeam,
    apiUpdateTeam, apiDeleteTeam, apiCreateStadium, apiDeleteStadium, getStadiumImageUrl, apiGetStadiumImages, apiGetDiscordUsers, apiSetDiscordUserRoles,
    apiCreateDiscordInvite, apiRevokeDiscordUserAccess, apiGetDiscordInvites, apiRevokeDiscordInvite,
    apiGetDiscordUser, apiGetAdminAuditLogs,
    apiSetCompetitionVisibility
} from './api.js';

let discordUserAccounts = [];
let unusedDiscordInvites = [];
let loadedDiscordUserId = null;
let adminAuditLogs = [];
let auditLogRequest = null;
let auditLogsLoaded = false;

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
    if (!picker || stadiumImageFiles || stadiumImagesLoading || state.currentUserRole !== 'Admin') return;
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
        <div class="admin-data-row flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div class="flex min-w-0 items-center gap-3">
                ${stadium.hasImage
                    ? `<img src="${escapeTeamName(getStadiumImageUrl(stadium))}" alt="" loading="lazy" decoding="async" class="h-16 w-24 shrink-0 rounded-lg object-cover">`
                    : '<div class="h-16 w-24 shrink-0 rounded-lg border border-dashed border-[#1e307d]"></div>'}
                <div class="min-w-0">
                    <p class="truncate font-bold text-white">${escapeTeamName(stadium.name)}</p>
                    <p class="text-xs ${stadium.hasImage ? 'text-[#05fda3]' : 'text-amber-300'}">${stadium.hasImage ? escapeTeamName(stadium.imageFile) : 'Vyberte obrázek'}</p>
                </div>
            </div>
            <div class="flex shrink-0 flex-wrap gap-2">
                <button type="button" onclick="prepareStadiumImageUpload(${Number(stadium.id)})" class="rounded-lg border border-[#1e307d] px-3 py-2 text-xs font-bold text-white hover:bg-[#13236b]">
                    ${stadium.hasImage ? 'Změnit obrázek' : 'Vybrat obrázek'}
                </button>
                <button type="button" onclick="deleteAdminStadiumWithConfirm(${Number(stadium.id)})" class="rounded-lg border border-red-500/40 px-3 py-2 text-xs font-bold text-red-300 hover:bg-red-500/15">
                    Smazat
                </button>
            </div>
        </div>
    `).join('');
}

export async function toggleExtraSection(secId, isShown) {
    if (!['nadstavba', 'baraz', 'molcup'].includes(secId) || !['Admin'].includes(state.currentUserRole)) {
        showToast('Viditelnost soutěže může měnit pouze administrátor.', true);
        renderAdmin();
        return;
    }

    const checkbox = document.getElementById(`toggle-sec-${secId}`);
    const btn = document.getElementById(`comp-btn-${secId}`);
    if (checkbox) checkbox.disabled = true;
    try {
        const visible = await apiSetCompetitionVisibility(secId, Boolean(isShown));
        state.competitionVisibility[secId] = visible;
        if (btn) btn.classList.toggle('hidden', !visible);
        if (!visible && state.activeCompTab === secId) {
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
    ['nadstavba', 'baraz', 'molcup'].forEach(section => {
        const checkbox = document.getElementById(`toggle-sec-${section}`);
        const button = document.getElementById(`comp-btn-${section}`);
        const isShown = Boolean(state.competitionVisibility[section]);
        if (checkbox) checkbox.checked = isShown;
        if (button) button.classList.toggle('hidden', !isShown);
    });

    const announcementInput = document.getElementById('admin-system-announcement');
    if (announcementInput && document.activeElement !== announcementInput) {
        announcementInput.value = state.systemAnnouncement;
    }
    const selectTrainerTeam = document.getElementById('admin-add-trainer-team');
    if (selectTrainerTeam) {
        selectTrainerTeam.innerHTML = teamsData.map(t => `<option value="${t.id}">${escapeTeamName(t.name)}</option>`).join('');
        selectTrainerTeam.disabled = teamsData.length === 0;
    }
    const maintenanceToggle = document.getElementById('admin-maintenance-toggle');
    if (maintenanceToggle) maintenanceToggle.checked = state.isMaintenanceMode;
    renderAdminTeamsList();
    renderAdminStadiumsList();
    loadStadiumImagePicker();
    renderDiscordRoleManagement();
    onAdminMatchFilterChange(true);
    renderAdminMatchesDeleteList();
    void loadAdminAuditLogs();
}

export async function loadAdminAuditLogs(force = false) {
    if (auditLogRequest) return auditLogRequest;
    if (auditLogsLoaded && !force) {
        renderAdminAuditLogs();
        return;
    }
    auditLogRequest = apiGetAdminAuditLogs()
        .then(logs => {
            adminAuditLogs = logs;
            auditLogsLoaded = true;
            renderAdminAuditLogs();
        })
        .catch(error => {
            showToast(`Auditní záznamy se nepodařilo načíst: ${error.message}`, true);
        })
        .finally(() => {
            auditLogRequest = null;
        });
    return auditLogRequest;
}

export function renderAdminAuditLogs() {
    const filter = document.getElementById('admin-audit-action-filter');
    const body = document.getElementById('admin-audit-log-body');
    if (!filter || !body) return;

    const selectedAction = filter.value;
    const actions = [...new Set(adminAuditLogs.map(log => log.action))].sort((a, b) =>
        getAuditActionLabel(a).localeCompare(getAuditActionLabel(b), 'cs')
    );
    filter.innerHTML = `<option value="">Všechny akce</option>${actions.map(action =>
        `<option value="${escapeTeamName(action)}">${escapeTeamName(getAuditActionLabel(action))}</option>`
    ).join('')}`;
    if (actions.includes(selectedAction)) filter.value = selectedAction;

    const visibleLogs = selectedAction
        ? adminAuditLogs.filter(log => log.action === selectedAction)
        : adminAuditLogs;
    body.innerHTML = visibleLogs.length ? visibleLogs.map(log => `
        <tr class="hover:bg-[#13236b]/60">
            <td class="whitespace-nowrap p-2 text-gray-400">${escapeTeamName(new Date(log.created_at).toLocaleString('cs-CZ'))}</td>
            <td class="p-2 font-bold text-amber-300">${escapeTeamName(getAuditActionLabel(log.action))}</td>
            <td class="p-2 text-white">${escapeTeamName(log.actor_username)}</td>
            <td class="p-2 text-gray-300">${escapeTeamName(log.resource)}</td>
            <td class="p-2 text-gray-400">${escapeTeamName(log.details)}</td>
        </tr>
    `).join('') : `<tr><td colspan="5" class="p-4 text-center text-gray-400">Pro vybraný filtr nejsou žádné záznamy.</td></tr>`;
}

function getAuditActionLabel(action) {
    const labels = {
        'VYŘEŠEN PROBLÉM S FANOUŠKY': 'Vyřešení problému s fanoušky',
        'ZRUŠENÍ_TRESTU': 'Zrušení trestu',
        'ZRUŠENÍ_ODEČTU_BODŮ': 'Zrušení odečtu bodů',
        'ODEČET_BODŮ': 'Odečet bodů',
        'UDĚLENÍ_TRESTU': 'Udělení trestu',
        'POST /api/teams': 'Vytvoření týmu',
        'PUT /api/teams': 'Úprava týmu',
        'DELETE /api/teams': 'Smazání týmu',
        'POST /api/players': 'Přidání hráče',
        'PUT /api/players': 'Úprava hráče',
        'DELETE /api/players': 'Odebrání hráče',
        'POST /api/matches': 'Vytvoření utkání',
        'PUT /api/matches': 'Uložení změn zápisu utkání',
        'DELETE /api/matches': 'Smazání utkání',
        'POST /api/suspensions': 'Udělení disciplinárního trestu',
        'DELETE /api/suspensions': 'Zrušení disciplinárního trestu',
        'POST /api/deductions': 'Odečet bodů týmu',
        'DELETE /api/deductions': 'Zrušení odečtu bodů',
        'PUT /api/announcement': 'Změna oznámení portálu',
        'PUT /api/maintenance': 'Změna režimu údržby',
        'POST /api/admin/discord-invites': 'Vytvoření pozvánky',
        'DELETE /api/admin/discord-invites': 'Zrušení pozvánky',
        'PUT /api/admin/discord-users': 'Změna oprávnění účtu',
        'DELETE /api/admin/discord-users': 'Odebrání přístupu Discord účtu'
    };
    if (labels[action]) return labels[action];
    if (action.startsWith('POST /api/teams/')) return 'Úprava týmu';
    if (action.startsWith('PUT /api/teams/')) return 'Úprava týmu';
    if (action.startsWith('DELETE /api/teams/')) return 'Smazání týmu';
    if (action.startsWith('POST /api/players/')) return 'Přidání hráče';
    if (action.startsWith('PUT /api/players/')) return 'Úprava hráče';
    if (action.startsWith('DELETE /api/players/')) return 'Odebrání hráče';
    if (action.startsWith('POST /api/matches/')) return 'Vytvoření utkání';
    if (action.startsWith('PUT /api/matches/')) return 'Uložení změn zápisu utkání';
    if (action.startsWith('DELETE /api/matches/')) return 'Smazání utkání';
    if (action.startsWith('POST /api/suspensions/')) return 'Udělení disciplinárního trestu';
    if (action.startsWith('DELETE /api/suspensions/')) return 'Zrušení disciplinárního trestu';
    if (action.startsWith('DELETE /api/deductions/')) return 'Zrušení odečtu bodů';
    return action;
}

export async function renderDiscordRoleManagement() {
    const options = document.getElementById('admin-discord-role-options');
    const inviteOptions = document.getElementById('admin-discord-invite-role-options');
    const list = document.getElementById('admin-discord-user-list');
    const inviteList = document.getElementById('admin-discord-invite-list');
    if (!options || !inviteOptions || !list || !inviteList) return;

    const roles = [
        ['Admin', 'Vedení Ligy'],
        ['Referee_Manager', 'Vedení Rozhodčích'],
        ['DK', 'Disciplinární Komise'],
        ['Delegate', 'Delegát Utkání'],
        ['Referee', 'Rozhodčí'],
        ...teamsData.map(team => [`Team_Manager_${team.id}`, `Vedoucí Mužstva — ${escapeTeamName(getTeamShortName(team))}`])
    ];
    const renderOptions = (field) => roles
        .filter(([role]) => field !== 'invite' || !['Delegate', 'Referee'].includes(role))
        .map(([role, label]) => `
        <label class="admin-role-option flex items-center gap-2">
            <input type="checkbox" data-discord-role="${role}" data-role-field="${field}" class="accent-[#5865f2] w-4 h-4">
            <span>${escapeHtml(label)}</span>
        </label>
    `).join('');
    options.innerHTML = renderOptions('edit');
    inviteOptions.innerHTML = renderOptions('invite');

    const results = await Promise.allSettled([apiGetDiscordUsers(), apiGetDiscordInvites()]);
    if (results[0].status === 'fulfilled') {
        discordUserAccounts = results[0].value;
        renderDiscordUsers();
    } else {
        list.innerHTML = `<p class="p-3 text-xs text-red-400">Seznam účtů se nepodařilo načíst: ${escapeHtml(results[0].reason.message)}</p>`;
        showToast(`Discord účty se nepodařilo načíst: ${results[0].reason.message}`, true);
    }
    if (results[1].status === 'fulfilled') {
        unusedDiscordInvites = results[1].value;
        renderDiscordInvites();
    } else {
        inviteList.innerHTML = `<p class="p-3 text-xs text-red-400">Seznam pozvánek se nepodařilo načíst: ${escapeHtml(results[1].reason.message)}</p>`;
        showToast(`Pozvánky se nepodařilo načíst: ${results[1].reason.message}`, true);
    }
}

function renderDiscordUsers() {
    const list = document.getElementById('admin-discord-user-list');
    if (!list) return;
    const search = document.getElementById('admin-discord-user-search')?.value.trim().toLocaleLowerCase('cs') || '';
    const filteredUsers = discordUserAccounts.filter(user =>
        `${user.username} ${user.discordId} ${user.roles.join(' ')}`.toLocaleLowerCase('cs').includes(search)
    );
    if (filteredUsers.length === 0) {
        list.innerHTML = discordUserAccounts.length
            ? '<p class="p-3 text-xs text-gray-400">Žádné Discord účty neodpovídají hledání.</p>'
            : '<p class="p-3 text-xs text-gray-400">V databázi zatím nejsou žádné Discord účty.</p>';
        return;
    }
    list.innerHTML = filteredUsers.map(user => `
        <div class="admin-data-row flex flex-col sm:flex-row justify-between gap-2 items-start sm:items-center text-xs">
            <div>
                <strong class="text-white">${escapeHtml(user.username)}</strong>
                <span class="block font-mono text-gray-400">${escapeHtml(user.discordId)}</span>
                <span class="block text-gray-300">${user.roles.length ? user.roles.map(escapeHtml).join(', ') : 'Bez přidělených rolí'}</span>
            </div>
            ${user.isOwner
                ? '<span class="text-amber-300 font-bold">Vlastník — všechny role</span>'
                : `<div class="flex gap-2">
                    <button type="button" onclick="editDiscordUserRoles('${escapeHtml(user.discordId)}')" class="px-3 py-1.5 bg-[#5865f2] text-white font-bold rounded">Změnit role</button>
                    <button type="button" onclick="revokeDiscordUserAccess('${escapeHtml(user.discordId)}')" class="px-3 py-1.5 bg-[#f33332] text-white font-bold rounded">Odebrat přístup</button>
                </div>`}
        </div>
    `).join('');
}

export function filterDiscordUsers() {
    renderDiscordUsers();
}

export async function refreshDiscordInvites() {
    const list = document.getElementById('admin-discord-invite-list');
    if (list) list.innerHTML = '<p class="text-xs text-gray-400">Načítám pozvánky…</p>';
    try {
        unusedDiscordInvites = await apiGetDiscordInvites();
        renderDiscordInvites();
    } catch (error) {
        if (list) list.innerHTML = `<p class="text-xs text-red-400">Pozvánky se nepodařilo načíst: ${escapeHtml(error.message)}</p>`;
        showToast(`Pozvánky se nepodařilo načíst: ${error.message}`, true);
    }
}

function renderDiscordInvites() {
    const list = document.getElementById('admin-discord-invite-list');
    if (!list) return;
    if (!unusedDiscordInvites.length) {
        list.innerHTML = '<p class="p-3 text-xs text-gray-400">Žádné nepoužité pozvánky.</p>';
        return;
    }
    list.innerHTML = unusedDiscordInvites.map(invite => {
        let expiryText = 'Neznámo';
        if (invite.expiresAt) {
            const cleanDateStr = invite.expiresAt.includes('T') ? invite.expiresAt : invite.expiresAt.replace(' ', 'T');
            const expiry = new Date(cleanDateStr.endsWith('Z') ? cleanDateStr : cleanDateStr + 'Z');
            if (!isNaN(expiry.getTime())) {
                expiryText = expiry.toLocaleString('cs-CZ');
            }
        }
        return `
            <div class="admin-data-row flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div class="min-w-0">
                    <div class="font-bold text-white">${invite.roles.map(escapeHtml).join(', ')}</div>
                    <div class="${invite.expired ? 'text-amber-300' : 'text-gray-400'}">${invite.expired ? 'Platnost vypršela' : 'Platí do'}: ${expiryText}</div>
                    ${invite.inviteUrl
                        ? `<input type="text" readonly aria-label="Odkaz pozvánky" value="${escapeHtml(invite.inviteUrl)}" data-invite-url-for="${escapeHtml(String(invite.id))}" class="mt-2 w-full min-w-0 rounded border border-[#1e307d] bg-[#13236b] p-2 font-mono text-[10px] text-gray-300">`
                        : '<div class="mt-2 text-[10px] text-gray-500">Tato starší pozvánka nemá uložený odkaz. Vytvořte novou pozvánku.</div>'}
                </div>
                <div class="flex gap-2 shrink-0">
                    <button type="button" data-copy-invite-id="${escapeHtml(String(invite.id))}" ${invite.inviteUrl ? '' : 'disabled'} class="rounded bg-[#5865f2] px-3 py-1.5 font-bold text-white disabled:cursor-not-allowed disabled:opacity-40">Kopírovat</button>
                    <button type="button" onclick="revokeDiscordInvite('${invite.id}')" class="rounded bg-[#f33332] px-3 py-1.5 font-bold text-white">Zrušit pozvánku</button>
                </div>
            </div>`;
    }).join('');

    list.querySelectorAll('[data-copy-invite-id]').forEach(button => {
        button.addEventListener('click', () => {
            const inviteId = button.getAttribute('data-copy-invite-id');
            copySpecificDiscordInviteLink(inviteId);
        });
    });
}

export async function copySpecificDiscordInviteLink(inviteId) {
    const invite = unusedDiscordInvites.find(i => String(i.id) === String(inviteId));
    
    if (!invite) {
        console.warn("Pozvánka s ID nenalezena v lokálním poli:", inviteId, unusedDiscordInvites);
    }

    let url = invite ? (invite.inviteUrl || invite.url || '') : '';
    
    if (!url && invite && invite.code) {
        url = `https://discord.gg/${invite.code}`;
    }

    if (!url) {
        showToast('Odkaz pozvánky není k dispozici (chybí v datech ze serveru).', true);
        return;
    }
    try {
        await navigator.clipboard.writeText(url);
        showToast('Odkaz na pozvánku byl zkopírován.');
    } catch (error) {
        const input = Array.from(document.querySelectorAll('[data-invite-url-for]'))
            .find(element => element.dataset.inviteUrlFor === String(inviteId));
        if (input) {
            input.focus();
            input.select();
            showToast('Odkaz je označený. Zkopírujte ho ručně klávesami Ctrl+C.', true);
        } else {
            showToast(`Odkaz se nepodařilo zkopírovat: ${error.message}`, true);
        }
    }
}

export async function revokeDiscordInvite(inviteId) {
    try {
        await apiRevokeDiscordInvite(inviteId);
        unusedDiscordInvites = unusedDiscordInvites.filter(invite => invite.id !== inviteId);
        renderDiscordInvites();
        showToast('Pozvánka byla zrušena.');
    } catch (error) {
        showToast(`Pozvánku se nepodařilo zrušit: ${error.message}`, true);
    }
}

function displayDiscordUserRoles(user) {
    loadedDiscordUserId = user.discordId;
    document.getElementById('admin-discord-user-id').value = user.discordId;
    const roles = new Set(user.roles);
    document.querySelectorAll('[data-role-field="edit"]').forEach(input => {
        const registrationRole = ['Delegate', 'Referee'].includes(input.dataset.discordRole);
        input.checked = roles.has(input.dataset.discordRole);
        input.disabled = registrationRole;
        if (registrationRole) {
            input.title = 'Role rozhodčího a delegáta se řídí registrací rozhodčího.';
        } else {
            input.removeAttribute('title');
        }
    });
    const status = document.getElementById('admin-discord-user-lookup-status');
    const roleLabels = Array.from(document.querySelectorAll('[data-role-field="edit"]:checked'))
        .map(input => input.closest('label')?.querySelector('span')?.textContent.trim() || input.dataset.discordRole);
    if (status) {
        status.textContent = `Načten účet ${user.username} (${user.discordId}). Přidělené role: ${roleLabels.join(', ') || 'žádné'}. Role rozhodčího a delegáta se řídí registrací.`;
    }
    document.getElementById('admin-discord-user-delete')?.classList.toggle('hidden', user.isOwner);
}

function clearDiscordUserRoles() {
    document.querySelectorAll('[data-role-field="edit"]').forEach(input => {
        input.checked = false;
        input.disabled = false;
        input.removeAttribute('title');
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
        if (result.deleted) {
            discordUserAccounts = discordUserAccounts.filter(user => user.discordId !== discordId);
            loadedDiscordUserId = null;
            document.getElementById('admin-discord-user-id').value = '';
            document.querySelectorAll('[data-role-field="edit"]').forEach(input => { input.checked = false; });
            document.getElementById('admin-discord-user-delete')?.classList.add('hidden');
            showToast(`Všechna oprávnění byla odebrána a účet ${discordId} byl smazán z databáze. Pro nový přístup je nutná nová pozvánka.`);
        } else {
            showToast(`Role účtu ${discordId} byly uloženy.`);
        }
        await renderDiscordRoleManagement();
        if (!result.deleted) await lookupDiscordUserRoles();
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
    openConfirmModal('Smazat Discord účet z databáze?', `Opravdu chcete trvale smazat účet ${user.username} (${user.discordId})? Jeho přihlášené relace budou ukončeny a účet bude možné znovu pozvat.`, async () => {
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

export async function createDiscordInvite(event) {
    event.preventDefault();
    const roles = Array.from(document.querySelectorAll('[data-role-field="invite"]:checked')).map(input => input.dataset.discordRole);
    if (!roles.length || roles.some(role => ['Delegate', 'Referee'].includes(role))) {
        showToast('Pro vytvoření pozvánky vyberte alespoň jednu roli.', true);
        return;
    }
    try {
        const result = await apiCreateDiscordInvite(roles);
        const link = document.getElementById('admin-discord-invite-link');
        link.value = result.inviteUrl;
        link.classList.remove('hidden');
        document.getElementById('admin-discord-invite-copy').classList.remove('hidden');
        document.querySelectorAll('[data-role-field="invite"]').forEach(input => { input.checked = false; });
        await refreshDiscordInvites();
        showToast('Jednorázový odkaz byl vytvořen. Platí 7 dní.');
    } catch (error) {
        showToast(`Pozvánku se nepodařilo vytvořit: ${error.message}`, true);
    }
}

export async function copyDiscordInviteLink() {
    const link = document.getElementById('admin-discord-invite-link');
    try {
        await navigator.clipboard.writeText(link.value);
        showToast('Odkaz na pozvánku byl zkopírován.');
    } catch (error) {
        link.select();
        showToast('Odkaz označen — zkopírujte jej ručně.', true);
    }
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

export async function submitAdminAddTrainer() {
    const robloxInput = document.getElementById('admin-add-trainer-roblox');
    const discordInput = document.getElementById('admin-add-trainer-discord');
    const teamId = Number(document.getElementById('admin-add-trainer-team').value);
    const role = document.getElementById('admin-add-trainer-role').value;
    const robloxNick = robloxInput.value.trim();
    const discordNick = discordInput.value.trim();
    if (!robloxNick || !discordNick || !teamsData.some(team => team.id === teamId)) {
        showToast('Vyplňte Roblox username, Discord username a tým.', true);
        return;
    }

    try {
        const id = await apiCreateTrainer({ teamId, robloxNick, discordNick, role });
        trainersData.push({ id, teamId, robloxNick, discordNick, role });
        robloxInput.value = '';
        discordInput.value = '';
        renderTeams();
        showToast(`${role === 'Owner' ? 'Majitel' : 'Trenér'} ${robloxNick} byl přidán do realizačního týmu.`);
    } catch (error) {
        showToast(`Trenéra se nepodařilo zaregistrovat: ${error.message}`, true);
    }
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

const TEAM_LOGO_SIZE = 256;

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

    list.innerHTML = teamsData.map(team => `
        <div class="admin-data-row grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[auto_minmax(12rem,1.3fr)_minmax(10rem,1fr)_3rem_minmax(10rem,1fr)_auto_auto] gap-2 items-center">
            ${getTeamLogoMarkup(team, 'h-9 w-9')}
            <div class="min-w-0 space-y-1">
                <div class="max-w-full overflow-hidden text-xs">${getTeamProfileLinkMarkup(team, { logoClassName: 'h-4 w-4' })}</div>
                <input id="admin-team-name-${team.id}" value="${escapeHtml(team.name)}" maxlength="100" aria-label="Celý oficiální název týmu" placeholder="Celý název" class="w-full min-w-0 bg-[#0e1a4f] border border-[#1e307d] rounded p-2 text-white">
            </div>
            <input id="admin-team-short-name-${team.id}" value="${escapeHtml(getTeamShortName(team))}" maxlength="40" aria-label="Krátký název týmu" placeholder="Krátký název" class="w-full min-w-0 bg-[#0e1a4f] border border-[#1e307d] rounded p-2 text-white">
            <select id="admin-team-league-${team.id}" aria-label="Liga týmu" class="bg-[#0e1a4f] border border-[#1e307d] rounded p-2 text-white">
                <option value="1_Liga" ${team.league === '1_Liga' ? 'selected' : ''}>CVFL 1. Liga</option>
                <option value="2_Liga" ${team.league === '2_Liga' ? 'selected' : ''}>CVFL 2. Liga</option>
            </select>
            <input id="admin-team-color-${team.id}" type="color" value="${getTeamColor(team)}" aria-label="Barva týmu ${escapeHtml(team.name)}" class="h-10 w-full rounded border border-[#1e307d] bg-[#0e1a4f] p-1">
            <input id="admin-team-logo-${team.id}" type="file" accept="image/*" aria-label="Nahrát čtvercové logo týmu" class="min-w-0 bg-[#0e1a4f] border border-[#1e307d] rounded p-1.5 text-xs text-white">
            <button onclick="saveAdminTeam(${team.id})" class="px-3 py-2 bg-[#05fda3] text-[#13236b] font-bold rounded"><i class="fa-solid fa-floppy-disk mr-1"></i> Uložit</button>
            <button onclick="deleteAdminTeam(${team.id})" class="px-3 py-2 bg-[#f33332] text-white font-bold rounded"><i class="fa-solid fa-trash-can mr-1"></i> Smazat</button>
        </div>
    `).join('');
}

function refreshTeamDataViews() {
    renderAdmin();
    renderTeamManagersDropdown();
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
    if (!team || !name || !shortName) {
        showToast('Zadejte celý i krátký název týmu.', true);
        return;
    }

    try {
        const logo = await readSquareTeamLogo(document.getElementById(`admin-team-logo-${teamId}`));
        await apiUpdateTeam({ id: teamId, name, shortName, league, color, ...(logo !== undefined ? { logo } : {}) });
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
            await apiDeleteTeam(teamId);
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
            <div class="admin-data-row flex flex-col gap-3 text-xs sm:flex-row sm:items-center sm:justify-between">
                <div class="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span class="font-bold text-[#aefb12]">${m.competition} (${roundText})</span>
                    <span class="flex min-w-0 max-w-full items-center gap-2 overflow-hidden font-bold text-white"><span class="min-w-0 shrink">${home ? getTeamProfileLinkMarkup(home) : ''}</span><span class="shrink-0">vs</span><span class="min-w-0 shrink">${away ? getTeamProfileLinkMarkup(away) : ''}</span></span>
                    <span class="text-gray-400">${getMatchStatusLabel(m.status)}</span>
                </div>
                <button onclick="deleteMatchFromAdmin(${m.id})" class="w-full px-3 py-2 bg-[#f33332] hover:bg-red-600 text-white font-bold rounded shadow transition whitespace-nowrap sm:w-auto sm:py-1">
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
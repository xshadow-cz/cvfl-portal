/**
 * CVFL Portál - Zápasy a Oficiální Elektronický Zápis O Utkání (FIS ZOU)
 */

import { state, teamsData, playersData, trainersData, matchesData, stadiumsData, suspensionsData, hasRole, getManagedTeamIds, canEditTeam, canEditMatch, canOfficiate, isNominated, isNominatedDelegate, MATCH_EDITOR_ROLES } from './state.js';
import { isRozhodciSite } from './navigation.js';
import { openModal, closeSpecificModal, showToast, openConfirmModal } from './ui.js';
import { logDKAction } from './disciplinary.js';
import { renderDashboard } from './dashboard.js';
import { cancelForfeitWithConfirm } from './match-operations.js';
import { renderRefereesTab } from './referees.js';
import { apiSaveMatch } from './api.js';
import { matchKitsMarkup, fillClothing } from './kits.js';
import { getMatchStatusLabel } from './match-status.js';
import { getMatchRoundLabel, getRoundFilterOptions, matchesRoundFilter } from './match-rounds.js';
import { getTeamNameMarkup, getTeamProfileLinkMarkup, getTeamShortName, escapeTeamName } from './team-logo.js';
import { isPromotionPlayoffSecondLeg, getPromotionPlayoffAggregate } from './playoff-utils.js';

export function onCompetitionFilterChange() {
    const compEl = document.getElementById('match-filter-competition');
    if (!compEl) return;
    const comp = compEl.value;
    const roundSelect = document.getElementById('match-filter-round');

    roundSelect.innerHTML = getRoundFilterOptions(comp)
        .map(option => `<option value="${option.value}">${option.label}</option>`)
        .join('');
    renderMatches();
}

export function renderMatches() {
    const container = document.getElementById('matches-full-list');
    if (!container) return;

    const compEl = document.getElementById('match-filter-competition');
    const roundEl = document.getElementById('match-filter-round');
    const statusEl = document.getElementById('match-filter-status');

    const selectedComp = compEl ? compEl.value : 'ALL';
    const selectedRound = roundEl ? roundEl.value : 'ALL';
    const selectedStatus = statusEl ? statusEl.value : 'ALL';

    let filtered = seesOnlyNominated() ? matchesData.filter(isNominated) : matchesData;

    if (selectedComp !== 'ALL') {
        filtered = filtered.filter(m => m.competition === selectedComp);
    }

    if (selectedRound !== 'ALL') filtered = filtered.filter(match => matchesRoundFilter(match, selectedRound));

    if (selectedStatus !== 'ALL') {
        filtered = filtered.filter(m => m.status === selectedStatus);
    }

    if (filtered.length === 0) {
        container.innerHTML = `<div class="col-span-2 p-8 bg-[#0e1a4f] rounded-xl border border-[#1e307d] text-center text-gray-400 text-xs">${seesOnlyNominated() && !matchesData.some(isNominated) ? 'Zatím nejste nominovaní na žádný zápas.' : 'Žádné zápasy neodpovídají zvoleným filtrům.'}</div>`;
        return;
    }

    container.innerHTML = filtered.map(m => {
        const home = teamsData.find(t => t.id === m.homeTeamId);
        const away = teamsData.find(t => t.id === m.awayTeamId);

        const roundText = getMatchRoundLabel(m);
        const hasDate = m.matchDate && !['TBA', 'TBD'].includes(String(m.matchDate).trim().toUpperCase());
        const d = hasDate ? new Date(m.matchDate) : null;
        const matchDateFormatted = d && !Number.isNaN(d.getTime())
            ? `${d.getDate()}.${d.getMonth() + 1}. ${d.toLocaleTimeString('cs-CZ', {hour: '2-digit', minute:'2-digit'})}`
            : 'TBD';
        const penaltyResult = m.status === 'Completed' && m.periodChecks?.penaltiesEnded &&
            Number(m.homePenaltyScore) !== Number(m.awayPenaltyScore)
            ? `<span class="text-[9px] font-bold text-amber-300">pen. ${m.homePenaltyScore}:${m.awayPenaltyScore}</span>`
            : '';

        return `
            <div class="min-w-0 bg-[#0e1a4f] p-4 sm:p-5 rounded-xl border border-[#1e307d] shadow-md flex flex-col justify-between space-y-4">
                <div class="flex justify-between items-center text-xs">
                    <span class="font-bold text-[#aefb12]">${escapeTeamName(m.competition)} - ${escapeTeamName(roundText)}</span>
                    <span class="text-gray-400">${m.stadium ? `<i class="fa-solid fa-location-dot mr-1"></i>${escapeTeamName(m.stadium)} | ` : ''}${matchDateFormatted}</span>
                </div>
                <div class="flex justify-between items-center">
                    <div class="w-5/12 min-w-0 overflow-hidden text-left font-bold text-sm text-white"><div class="inline-flex min-w-0 max-w-full justify-start">${home ? getTeamProfileLinkMarkup(home, { useShortName: true }) : ''}</div></div>
                    <div class="shrink-0 whitespace-nowrap text-center font-black text-base sm:text-xl text-[#aefb12] px-2 sm:px-3 py-1 bg-[#13236b] border border-[#1e307d] rounded flex flex-col items-center">
                        <span class="whitespace-nowrap">${m.status === 'Completed' || m.status === 'In_Progress' ? `${m.homeScore}:${m.awayScore}` : (m.status === 'Postponed' ? 'Odloženo' : 'VS')}</span>
                        ${penaltyResult}
                        ${m.isForfeited ? '<span class="text-[9px] text-amber-400 uppercase font-black tracking-tight">Kontumováno</span>' : ''}
                    </div>
                    <div class="w-5/12 min-w-0 overflow-hidden text-right font-bold text-sm text-white"><div class="inline-flex min-w-0 max-w-full justify-end">${away ? getTeamProfileLinkMarkup(away, { useShortName: true }) : ''}</div></div>
                </div>
                <div class="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2 border-t border-[#1e307d] pt-3 text-xs">
                    <div class="flex items-center gap-2">
                        <span class="text-gray-400"><i class="fa-solid fa-user-ninja mr-1"></i> ${escapeTeamName(m.referee || 'Nenominován')}</span>
                        ${m.isForfeited && hasRole('Admin', 'DK') ? `
                        <button onclick="cancelForfeitWithConfirm(${m.id})" class="px-2 py-0.5 bg-amber-500/20 text-amber-400 hover:bg-amber-500 hover:text-black border border-amber-500/30 rounded text-[10px] font-bold transition">
                            Zrušit Kontumaci
                        </button>` : ''}
                    </div>
                    ${canOpenMatchProtocol(m) ? `<button onclick="openMatchProtocol(${m.id})" class="px-4 py-1.5 bg-[#aefb12] hover:bg-opacity-90 text-[#13236b] font-black rounded-lg shadow">
                        Zápis Utkání
                    </button>` : ''}
                </div>
            </div>
        `;
    }).join('');
}

// Zápis otevřený z Mého klubu zůstává na portálu: /zapasy tam přesměruje na web rozhodčích.
const protocolBase = () => state.activeTab === 'club' ? '/muj-klub/zapis' : '/zapasy';
// Záložka, ze které se zápis otevírá a kam se po zavření vrací.
export const getProtocolTab = pathname => pathname.startsWith('/muj-klub') ? 'club' : 'matches';

export function getMatchIdFromPath(pathname) {
    const match = /^\/(?:zapasy|muj-klub\/zapis)\/(\d+)(?:\/[^/]+)?\/?$/.exec(pathname);
    return match ? Number(match[1]) : null;
}

const fisTabSlugs = {
    sestavy: 'sestavy',
    realizacni: 'realizacni',
    'hraci-casti': 'hraci-casti',
    stridani: 'stridani',
    branky: 'branky',
    vylouceni: 'karty',
    online: 'komentar',
    rozhodci: 'rozhodci',
    kontrola: 'kontrola'
};
const fisSlugTabs = Object.fromEntries(Object.entries(fisTabSlugs).map(([tab, slug]) => [slug, tab]));

export function getFISTabFromPath(pathname) {
    const match = /^\/(?:zapasy|muj-klub\/zapis)\/\d+\/([^/]+)\/?$/.exec(pathname);
    return match ? (fisSlugTabs[match[1]] || null) : null;
}

// Rozhodčí a delegát na webu rozhodčích vidí jen zápasy, na které jsou nominovaní.
export const seesOnlyNominated = () => isRozhodciSite() && !hasRole(...MATCH_EDITOR_ROLES);

export function canOpenMatchProtocol(match) {
    if (!match) return false;
    if (seesOnlyNominated()) return isNominated(match);
    // Jen samotný vedoucí mužstva je omezený na zápasy svých týmů.
    if (state.availableRoles.some(role => !role.startsWith('Team_Manager_'))) return true;
    return canEditTeam(match, match.homeTeamId) || canEditTeam(match, match.awayTeamId);
}

export function openDelegateComingSoon(matchId, { updateHistory = true } = {}) {
    const path = `${protocolBase()}/${encodeURIComponent(matchId)}/hodnoceni-delegata`;
    if (window.location.pathname !== path) {
        if (updateHistory) window.history.pushState({ cvflDelegateComingSoon: matchId }, '', path);
        else window.history.replaceState({ cvflDelegateComingSoon: matchId }, '', path);
    }
    let page = document.getElementById('delegate-coming-soon-page');
    if (!page) {
        page = document.createElement('section');
        page.id = 'delegate-coming-soon-page';
        page.className = 'fixed inset-0 z-[210] flex min-h-dvh items-center justify-center bg-[#0e1a4f] p-4 text-center text-white sm:p-8';
        document.body.appendChild(page);
    }
    page.innerHTML = `
        <div class="w-full max-w-2xl rounded-2xl border border-[#1e307d] bg-[#13236b] p-6 shadow-2xl sm:p-10">
            <i class="fa-solid fa-person-digging mb-5 text-4xl text-[#aefb12]"></i>
            <h1 class="text-3xl font-black">Coming soon</h1>
            <p class="mt-3 text-sm text-gray-300">Hodnocení delegáta připravujeme.</p>
            <button type="button" onclick="closeDelegateComingSoon(${Number(matchId)})" class="mt-7 rounded-lg bg-[#aefb12] px-5 py-3 font-black text-[#13236b]">
                <i class="fa-solid fa-arrow-left mr-2"></i> Zpět k zápisu
            </button>
        </div>`;
}

export function closeDelegateComingSoon(matchId) {
    if (window.history.state?.cvflDelegateComingSoon) {
        window.history.back();
        return;
    }
    window.history.replaceState({ cvflMatchId: matchId }, '', `${protocolBase()}/${encodeURIComponent(matchId)}`);
    document.getElementById('delegate-coming-soon-page')?.remove();
    openMatchProtocol(matchId, { updateHistory: false });
}

export function openMatchProtocol(matchId, { updateHistory = true } = {}) {
    const match = matchesData.find(m => String(m.id) === String(matchId));
    if (!match || !canOpenMatchProtocol(match)) {
        showToast(match ? 'Zápis můžete otevřít pouze u utkání svého týmu nebo u utkání, na které jste nominovaní.' : 'Zápas se nepodařilo najít. Obnovte stránku a zkuste to znovu.', true);
        if (getMatchIdFromPath(window.location.pathname) !== null) {
            window.history.replaceState(null, '', state.activeTab === 'club' ? '/muj-klub' : '/zapasy');
        }
        return;
    }

    const requestedTab = getFISTabFromPath(window.location.pathname);
    const matchPath = `${protocolBase()}/${encodeURIComponent(match.id)}${requestedTab ? `/${fisTabSlugs[requestedTab]}` : ''}`;
    if (window.location.pathname !== matchPath) {
        if (updateHistory) {
            window.history.pushState({ cvflMatchId: match.id }, '', matchPath);
        } else {
            window.history.replaceState({ cvflMatchId: match.id }, '', matchPath);
        }
    }

    if (!Array.isArray(match.events)) match.events = [];
    if (!Array.isArray(match.homeRoster)) match.homeRoster = [];
    if (!Array.isArray(match.awayRoster)) match.awayRoster = [];
    if (!Array.isArray(match.homeStaff)) match.homeStaff = [];
    if (!Array.isArray(match.awayStaff)) match.awayStaff = [];

    const protocolModal = document.getElementById('modal-match-protocol');
    const isNewProtocol = !protocolModal || protocolModal.classList.contains('hidden') || state.matchProtocolSnapshotId !== matchId;
    if (isNewProtocol) {
        state.matchProtocolSnapshotId = matchId;
        state.matchProtocolSnapshot = JSON.parse(JSON.stringify(match));
    }

    const home = teamsData.find(t => t.id === match.homeTeamId);
    const away = teamsData.find(t => t.id === match.awayTeamId);
    const homeShortName = getTeamShortName(home) || 'Domácí';
    const awayShortName = getTeamShortName(away) || 'Hosté';

    if (!match.checks) match.checks = {};
    match.checks = {
        fansIssue: false,
        systemIssue: false,
        playersIssue: false,
        staffIssue: false,
        homeStaffReviewed: false,
        awayStaffReviewed: false,
        ...match.checks
    };
    if (!match.periodChecks) match.periodChecks = {};
    match.periodChecks = {
        h1Started: false,
        h1Ended: false,
        h2Started: false,
        h2Ended: false,
        et1Started: false,
        et1Ended: false,
        et2Started: false,
        et2Ended: false,
        penaltiesStarted: false,
        penaltiesEnded: false,
        ...match.periodChecks
    };
    if (!Number.isInteger(match.homePenaltyScore)) match.homePenaltyScore = 0;
    if (!Number.isInteger(match.awayPenaltyScore)) match.awayPenaltyScore = 0;
    
    const isTied = match.homeScore === match.awayScore;
    const isPlayoffSecondLeg = isPromotionPlayoffSecondLeg(match);
    const playoffAggregate = getPromotionPlayoffAggregate(match, matchesData);
    
    const regulationHasEnded = match.periodChecks.h2Ended || match.status === 'Completed';
    const aggregateNeedsPenalty = isPlayoffSecondLeg && playoffAggregate?.tied &&
        playoffAggregate.firstLegCompleted && regulationHasEnded;
    const penaltiesNeedTie = isPlayoffSecondLeg ? aggregateNeedsPenalty : isTied;
    const penaltiesCanBeRecorded = regulationHasEnded &&
        penaltiesNeedTie &&
        (!match.periodChecks.et1Started || match.periodChecks.et2Ended);

    const canEditEverything = canEditMatch(match);
    const managedTeamIds = getManagedTeamIds();

    const canEditHome = canEditTeam(match, match.homeTeamId);
    const canEditAway = canEditTeam(match, match.awayTeamId);

    const canViewDelegateTab = hasRole('Delegate', 'Referee_Manager', 'Admin');
    const canEditDelegate = hasRole('Admin', 'Referee_Manager') || isNominatedDelegate(match);

    const dateObj = (match.matchDate && match.matchDate !== 'TBA') ? new Date(match.matchDate) : null;
    const dateOnlyFormatted = ['TBA', 'TBD'].includes(String(match.matchDate || '').toUpperCase()) ? 'TBD' : (dateObj ? `${dateObj.getDate()}.${dateObj.getMonth() + 1}.` : 'TBD');
    const timeOnlyFormatted = ['TBA', 'TBD'].includes(String(match.matchDate || '').toUpperCase()) ? 'TBD' : (dateObj ? dateObj.toLocaleTimeString('cs-CZ', {hour: '2-digit', minute:'2-digit'}) : 'TBD');

    let teamMgrNotice = '';
    if (managedTeamIds.length && !canEditEverything) {
        const ownSides = [
            managedTeamIds.includes(match.homeTeamId) ? `domácí (${escapeTeamName(homeShortName)})` : null,
            managedTeamIds.includes(match.awayTeamId) ? `hostující (${escapeTeamName(awayShortName)})` : null
        ].filter(Boolean);
        teamMgrNotice = ownSides.length
            ? `<div class="mt-2 p-2.5 bg-[#11806a]/20 border border-[#11806a]/50 text-[#05fda3] rounded-lg text-xs flex items-center gap-2"><i class="fa-solid fa-user-shield"></i> Jako vedoucí mužstva můžete upravovat sestavu a realizační tým: <strong>${ownSides.join(' a ')}</strong></div>`
            : `<div class="mt-2 p-2.5 bg-gray-700/40 border border-gray-600 text-gray-300 rounded-lg text-xs flex items-center gap-2"><i class="fa-solid fa-eye"></i> Režim prohlížení: Váš tým v tomto utkání nehraje. Zápis je pouze pro čtení.</div>`;
    }

    const modalContent = document.getElementById('match-protocol-content');
    const kitsContent = match.status === 'Completed' ? '' : matchKitsMarkup(home, away);
    const kitsOpen = Boolean(modalContent.querySelector('[data-match-kits][open]'));
    modalContent.innerHTML = `
        <div class="border-b border-[#1e307d] pb-4 mb-4">
            <div class="flex flex-wrap items-center justify-between gap-4">
                <div>
                    <span class="text-xs font-mono text-[#aefb12] uppercase tracking-wider">Oficiální Elektronický Zápis O Utkání (ZOU)</span>
                    <div class="mt-2 grid grid-cols-[1fr_auto_1fr] items-center gap-2 sm:gap-5">
                        <div class="min-w-0 overflow-x-auto font-black text-white">
                            <div class="inline-flex min-w-max justify-center">
                                ${home ? getTeamNameMarkup(home, { useShortName: true }) : '<span class="whitespace-nowrap">Domácí</span>'}
                            </div>
                        </div>
                        <strong id="zou-scoreboard" class="shrink-0 whitespace-nowrap rounded-xl border border-[#1e307d] bg-[#13236b] px-2 py-2 text-center text-lg font-black text-[#aefb12] sm:px-4 sm:text-2xl">${match.homeScore}:${match.awayScore}</strong>
                        <div class="min-w-0 overflow-x-auto text-right font-black text-white">
                            <div class="inline-flex min-w-max justify-center">
                                ${away ? getTeamNameMarkup(away, { useShortName: true }) : '<span class="whitespace-nowrap">Hosté</span>'}
                            </div>
                        </div>
                    </div>
                </div>
                <div class="flex items-center gap-3">
                    <span class="px-3 py-1 bg-amber-500/20 text-amber-400 border border-amber-500/30 text-xs font-bold rounded-lg">
                        Stav: ${match.isLocked ? 'Uzamčeno' : getMatchStatusLabel(match.status)}
                    </span>
                    <button onclick="closeMatchProtocolWithCheck(${match.id})" class="text-gray-400 hover:text-white ml-2 p-1"><i class="fa-solid fa-xmark text-xl"></i></button>
                </div>
            </div>
            ${teamMgrNotice}
            ${kitsContent ? `
            <details data-match-kits ${kitsOpen || kitsContent.includes('role="alert"') ? 'open' : ''} class="mt-3 rounded-xl border border-[#1e307d] p-3">
                <summary class="cursor-pointer text-xs font-bold text-white"><i class="fa-solid fa-shirt mr-2 text-[#aefb12]"></i>Dresy k zápasu</summary>
                <div class="mt-3 space-y-3">${kitsContent}</div>
            </details>` : ''}

            <!-- HORNÍ PANEL DETAILŮ UTKÁNÍ -->
            <div class="grid grid-cols-2 md:grid-cols-5 gap-3 mt-4 bg-[#13236b]/80 p-4 rounded-xl text-xs border border-[#1e307d]">
                <div>
                    <label class="text-gray-400 block mb-1">Stadion</label>
                    <select id="zou-stadium-input" ${!hasRole('Admin') ? 'disabled' : ''} onchange="updateMatchDetails(${match.id})" class="w-full bg-[#0e1a4f] border border-[#1e307d] p-1.5 rounded text-white font-semibold disabled:opacity-60">
                        ${renderMatchStadiumOptions(match)}
                    </select>
                </div>
                <div>
                    <label class="text-gray-400 block mb-1">Datum a Čas</label>
                    <div class="flex space-x-1">
                        <input type="text" id="zou-date-input" value="${dateOnlyFormatted}" disabled class="w-1/2 bg-[#0e1a4f] border border-[#1e307d] p-1.5 rounded text-white font-mono opacity-60">
                        <input type="text" id="zou-time-input" value="${timeOnlyFormatted}" disabled class="w-1/2 bg-[#0e1a4f] border border-[#1e307d] p-1.5 rounded text-white font-mono opacity-60">
                    </div>
                </div>
                <div>
                    <label class="text-gray-400 block mb-1">Hlavní Rozhodčí</label>
                    <input type="text" id="zou-referee-input" value="${escapeTeamName(match.referee || 'Nenominován')}" disabled class="w-full bg-[#0e1a4f] border border-[#1e307d] p-1.5 rounded text-white font-semibold opacity-60">
                </div>
                <div>
                    <label class="text-gray-400 block mb-1">Hlavní Pořadatel</label>
                    <input type="text" id="zou-recorder-input" value="${escapeTeamName(match.recorder || '')}" ${!canEditEverything || match.isLocked ? 'disabled' : ''} onchange="updateMatchDetails(${match.id})" class="w-full bg-[#0e1a4f] border border-[#1e307d] p-1.5 rounded text-white font-semibold disabled:opacity-60">
                </div>
                <div>
                    <label class="text-gray-400 block mb-1">Diváci</label>
                    <input type="number" id="zou-spectators-input" value="${match.spectators || 120}" ${!canEditEverything || match.isLocked ? 'disabled' : ''} onchange="updateMatchDetails(${match.id})" class="w-full bg-[#0e1a4f] border border-[#1e307d] p-1.5 rounded text-white font-mono disabled:opacity-60">
                </div>
            </div>
        </div>

        <div class="flex flex-nowrap gap-1 overflow-x-auto sm:flex-wrap sm:overflow-visible border-b border-[#1e307d] mb-4 font-semibold text-xs text-gray-300 custom-scrollbar">
            <button onclick="switchFISTab('sestavy')" id="fistab-sestavy" class="fis-tab-btn active whitespace-nowrap px-2.5 py-2">Sestavy týmů</button>
            <button onclick="switchFISTab('realizacni')" id="fistab-realizacni" class="fis-tab-btn whitespace-nowrap px-2.5 py-2">Realizační tým</button>
            <button onclick="switchFISTab('hraci-casti')" id="fistab-hraci-casti" class="fis-tab-btn whitespace-nowrap px-2.5 py-2">Hrací části</button>
            <button onclick="switchFISTab('stridani')" id="fistab-stridani" class="fis-tab-btn whitespace-nowrap px-2.5 py-2">Střídání</button>
            <button onclick="switchFISTab('branky')" id="fistab-branky" class="fis-tab-btn whitespace-nowrap px-2.5 py-2">Branky a Asistence</button>
            <button onclick="switchFISTab('vylouceni')" id="fistab-vylouceni" class="fis-tab-btn whitespace-nowrap px-2.5 py-2">Karty</button>
            <button onclick="switchFISTab('online')" id="fistab-online" class="fis-tab-btn whitespace-nowrap px-2.5 py-2">Komentář k utkání</button>
            <button onclick="switchFISTab('rozhodci')" id="fistab-rozhodci" class="fis-tab-btn whitespace-nowrap px-2.5 py-2">Rozhodčí</button>
            <button onclick="switchFISTab('kontrola')" id="fistab-kontrola" class="fis-tab-btn whitespace-nowrap px-2.5 py-2">Kontrola ZOU</button>
            ${canViewDelegateTab ? `<button onclick="openDelegateComingSoon(${match.id})" id="fistab-delegat" class="fis-tab-btn whitespace-nowrap px-2.5 py-2 text-purple-400 font-bold"><i class="fa-solid fa-user-tie mr-1"></i> Hodnocení delegáta</button>` : ''}
        </div>

        <!-- TAB 1: SESTAVY -->
        <div id="fis-sec-sestavy" class="space-y-4">
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div class="bg-[#13236b] p-4 rounded-xl border border-[#1e307d] space-y-3">
                    <div class="flex justify-between items-center border-b border-[#1e307d] pb-2">
                        <div>
                            <h3 class="flex min-w-0 items-center gap-2 font-bold text-[#aefb12] text-sm">${home ? getTeamNameMarkup(home, { useShortName: true }) : ''}<span class="shrink-0">(${match.homeRoster.length}/10)</span></h3>
                            <span class="text-[10px] text-gray-400">3–5 v základu, max. 10 na soupisce, 1 brankář, 1 kapitán</span>
                        </div>
                        ${canEditHome && !match.isLocked ? `
                        <button onclick="openAddPlayerToRosterModal(${match.id}, 'home')" ${match.homeRoster.length >= 10 ? 'disabled title="Na soupisce může být maximálně 10 hráčů"' : ''} class="px-2.5 py-1 bg-[#aefb12] text-[#13236b] font-black rounded text-[11px] shadow hover:bg-opacity-90 disabled:opacity-40 disabled:cursor-not-allowed">
                            + Přidat Hráče
                        </button>` : ''}
                    </div>
                    <div id="home-roster-container" class="space-y-2 text-xs">
                        ${renderRosterList(match, 'home', canEditHome)}
                    </div>
                </div>

                <div class="bg-[#13236b] p-4 rounded-xl border border-[#1e307d] space-y-3">
                    <div class="flex justify-between items-center border-b border-[#1e307d] pb-2">
                        <div>
                            <h3 class="flex min-w-0 items-center gap-2 font-bold text-[#05fda3] text-sm">${away ? getTeamNameMarkup(away, { useShortName: true }) : ''}<span class="shrink-0">(${match.awayRoster.length}/10)</span></h3>
                            <span class="text-[10px] text-gray-400">3–5 v základu, max. 10 na soupisce, 1 brankář, 1 kapitán</span>
                        </div>
                        ${canEditAway && !match.isLocked ? `
                        <button onclick="openAddPlayerToRosterModal(${match.id}, 'away')" ${match.awayRoster.length >= 10 ? 'disabled title="Na soupisce může být maximálně 10 hráčů"' : ''} class="px-2.5 py-1 bg-[#05fda3] text-[#13236b] font-black rounded text-[11px] shadow hover:bg-opacity-90 disabled:opacity-40 disabled:cursor-not-allowed">
                            + Přidat Hráče
                        </button>` : ''}
                    </div>
                    <div id="away-roster-container" class="space-y-2 text-xs">
                        ${renderRosterList(match, 'away', canEditAway)}
                    </div>
                </div>
            </div>
        </div>

        <!-- TAB 2: REALIZAČNÍ TÝM -->
        <div id="fis-sec-realizacni" class="hidden space-y-4 text-xs">
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div class="bg-[#13236b] p-4 rounded-xl border border-[#1e307d] space-y-3">
                    <div class="flex justify-between items-center border-b border-[#1e307d] pb-2">
                        <h4 class="flex min-w-0 items-center gap-2 font-bold text-[#aefb12]"><span class="shrink-0">Realizační Tým —</span><span class="block min-w-0 max-w-full overflow-hidden">${home ? getTeamNameMarkup(home, { useShortName: true }) : ''}</span><span class="shrink-0">(${match.homeStaff.length}/5)</span></h4>
                        ${canEditHome && !match.isLocked ? `<button onclick="openAddStaffModal(${match.id}, 'home')" class="px-2 py-1 bg-[#aefb12] text-[#13236b] font-bold text-[10px] rounded">+ Přidat Člena</button>` : ''}
                    </div>
                    <div class="space-y-2">
                        ${renderStaffList(match, 'home', canEditHome)}
                    </div>
                </div>

                <div class="bg-[#13236b] p-4 rounded-xl border border-[#1e307d] space-y-3">
                    <div class="flex justify-between items-center border-b border-[#1e307d] pb-2">
                        <h4 class="flex min-w-0 items-center gap-2 font-bold text-[#05fda3]"><span class="shrink-0">Realizační Tým —</span><span class="block min-w-0 max-w-full overflow-hidden">${away ? getTeamNameMarkup(away, { useShortName: true }) : ''}</span><span class="shrink-0">(${match.awayStaff.length}/5)</span></h4>
                        ${canEditAway && !match.isLocked ? `<button onclick="openAddStaffModal(${match.id}, 'away')" class="px-2 py-1 bg-[#05fda3] text-[#13236b] font-bold text-[10px] rounded">+ Přidat Člena</button>` : ''}
                    </div>
                    <div class="space-y-2">
                        ${renderStaffList(match, 'away', canEditAway)}
                    </div>
                </div>
            </div>
        </div>

        <!-- TAB 3: HRACÍ ČÁSTI -->
        <div id="fis-sec-hraci-casti" class="hidden space-y-4 text-xs">
            <div class="bg-[#13236b] p-4 rounded-xl border border-[#1e307d] space-y-4">
                <h4 class="font-bold text-white text-sm">Stav Hracích Částí</h4>
                <div class="grid grid-cols-2 md:grid-cols-4 gap-3 bg-[#0e1a4f] p-4 rounded-xl border border-[#1e307d]">
                    <label class="flex items-center space-x-2 cursor-pointer text-white font-bold">
                        <input type="checkbox" id="check-h1-started" ${match.periodChecks.h1Started ? 'checked' : ''} ${!canEditEverything || match.isLocked ? 'disabled' : ''} onchange="updatePeriodChecks(${match.id})" class="accent-[#aefb12] w-4 h-4">
                        <span>1. poločas začal</span>
                    </label>
                    <label class="flex items-center space-x-2 cursor-pointer text-white font-bold">
                        <input type="checkbox" id="check-h1-ended" ${match.periodChecks.h1Ended ? 'checked' : ''} ${!canEditEverything || match.isLocked ? 'disabled' : ''} onchange="updatePeriodChecks(${match.id})" class="accent-[#aefb12] w-4 h-4">
                        <span>1. poločas skončil</span>
                    </label>
                    <label class="flex items-center space-x-2 cursor-pointer text-white font-bold">
                        <input type="checkbox" id="check-h2-started" ${match.periodChecks.h2Started ? 'checked' : ''} ${!canEditEverything || match.isLocked ? 'disabled' : ''} onchange="updatePeriodChecks(${match.id})" class="accent-[#aefb12] w-4 h-4">
                        <span>2. poločas začal</span>
                    </label>
                    <label class="flex items-center space-x-2 cursor-pointer text-white font-bold">
                        <input type="checkbox" id="check-h2-ended" ${match.periodChecks.h2Ended ? 'checked' : ''} ${!canEditEverything || match.isLocked ? 'disabled' : ''} onchange="updatePeriodChecks(${match.id})" class="accent-[#aefb12] w-4 h-4">
                        <span>2. poločas skončil</span>
                    </label>
                </div>
                
                <div class="bg-[#0e1a4f] p-4 rounded-xl border border-[#1e307d]">
                    <h5 class="font-bold text-white mb-2 text-xs">Prodloužení (volitelné)</h5>
                    <div class="grid grid-cols-2 md:grid-cols-4 gap-3">
                        <label class="flex items-center space-x-2 cursor-pointer text-white font-bold">
                            <input type="checkbox" id="check-et1-started" ${match.periodChecks.et1Started ? 'checked' : ''} ${!canEditEverything || match.isLocked || !match.periodChecks.h2Ended || !isTied ? 'disabled' : ''} onchange="updatePeriodChecks(${match.id})" class="accent-[#aefb12] w-4 h-4">
                            <span>1. PP začalo</span>
                        </label>
                        <label class="flex items-center space-x-2 cursor-pointer text-white font-bold">
                            <input type="checkbox" id="check-et1-ended" ${match.periodChecks.et1Ended ? 'checked' : ''} ${!canEditEverything || match.isLocked || !match.periodChecks.et1Started ? 'disabled' : ''} onchange="updatePeriodChecks(${match.id})" class="accent-[#aefb12] w-4 h-4">
                            <span>1. PP skončilo</span>
                        </label>
                        <label class="flex items-center space-x-2 cursor-pointer text-white font-bold">
                            <input type="checkbox" id="check-et2-started" ${match.periodChecks.et2Started ? 'checked' : ''} ${!canEditEverything || match.isLocked || !match.periodChecks.et1Ended ? 'disabled' : ''} onchange="updatePeriodChecks(${match.id})" class="accent-[#aefb12] w-4 h-4">
                            <span>2. PP začalo</span>
                        </label>
                        <label class="flex items-center space-x-2 cursor-pointer text-white font-bold">
                            <input type="checkbox" id="check-et2-ended" ${match.periodChecks.et2Ended ? 'checked' : ''} ${!canEditEverything || match.isLocked || !match.periodChecks.et2Started ? 'disabled' : ''} onchange="updatePeriodChecks(${match.id})" class="accent-[#aefb12] w-4 h-4">
                            <span>2. PP skončilo</span>
                        </label>
                    </div>
                    ${!isTied ? '<p class="text-[10px] text-gray-400 mt-2">Prodloužení lze zahájit pouze za nerozhodného stavu po konci 2. poločasu. Pokud není potřeba, nechte jeho části nezaškrtnuté.</p>' : ''}
                </div>

                <div class="grid grid-cols-2 gap-4 bg-[#0e1a4f] p-4 rounded-xl border border-[#1e307d]">
                    <div>
                        <label class="block text-gray-400 mb-1">Čas začátku utkání:</label>
                        <input type="time" id="match-start-time" value="${match.startTime || ''}" ${!canEditEverything || match.isLocked ? 'disabled' : ''} onchange="updateMatchDetails(${match.id})" class="w-full bg-[#13236b] border border-[#1e307d] p-2 rounded text-white font-mono">
                    </div>
                    <div>
                        <label class="block text-gray-400 mb-1">Čas konce utkání:</label>
                        <input type="time" id="match-end-time" value="${match.endTime || ''}" ${!canEditEverything || match.isLocked ? 'disabled' : ''} onchange="updateMatchDetails(${match.id})" class="w-full bg-[#13236b] border border-[#1e307d] p-2 rounded text-white font-mono">
                    </div>
                </div>
                
            </div>

            <div class="mt-4 rounded-xl border border-[#1e307d] bg-[#13236b] p-4 space-y-4">
                <div>
                    <h3 class="font-bold text-white text-sm">Penaltový rozstřel (volitelný)</h3>
                    <p class="mt-1 text-gray-400">
                        ${isPlayoffSecondLeg && playoffAggregate ? `Součet obou utkání: ${playoffAggregate.homeScore}:${playoffAggregate.awayScore}. Penalty lze zaznamenat při shodném součtu.` : 'Penalty lze použít při nerozhodném výsledku po skončení 2. poločasu; pokud nejsou potřeba, nechte je nezaškrtnuté.'}
                    </p>
                </div>
                
                <div class="grid grid-cols-2 gap-3 mb-4">
                    <label class="flex items-center gap-2 text-xs font-bold text-white">
                        <input type="checkbox" id="check-penalties-started" ${match.periodChecks.penaltiesStarted ? 'checked' : ''} ${!canEditEverything || match.isLocked || !penaltiesCanBeRecorded ? 'disabled' : ''} onchange="updatePeriodChecks(${match.id})" class="accent-[#aefb12]">
                        Penaltový rozstřel začal
                    </label>
                    <label class="flex items-center gap-2 text-xs font-bold text-white">
                        <input type="checkbox" id="check-penalties-ended" ${match.periodChecks.penaltiesEnded ? 'checked' : ''} ${!canEditEverything || match.isLocked || !penaltiesCanBeRecorded || !match.periodChecks.penaltiesStarted ? 'disabled' : ''} onchange="updatePeriodChecks(${match.id})" class="accent-[#aefb12]">
                        Penaltový rozstřel skončil
                    </label>
                </div>
                
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label class="block text-[#aefb12] font-bold">${escapeTeamName(homeShortName)}
                        <input type="number" min="0" max="99" value="${match.homePenaltyScore}" ${!canEditEverything || match.isLocked || !penaltiesCanBeRecorded || !match.periodChecks.penaltiesStarted ? 'disabled' : ''} onchange="updatePenaltyScores(${match.id})" id="home-penalty-score" class="mt-1 w-full bg-[#0e1a4f] border border-[#1e307d] rounded p-2 text-white disabled:opacity-50">
                    </label>
                    <label class="block text-[#05fda3] font-bold">${escapeTeamName(awayShortName)}
                        <input type="number" min="0" max="99" value="${match.awayPenaltyScore}" ${!canEditEverything || match.isLocked || !penaltiesCanBeRecorded || !match.periodChecks.penaltiesStarted ? 'disabled' : ''} onchange="updatePenaltyScores(${match.id})" id="away-penalty-score" class="mt-1 w-full bg-[#0e1a4f] border border-[#1e307d] rounded p-2 text-white disabled:opacity-50">
                    </label>
                </div>
                <div class="mt-4 border-t border-[#1e307d] pt-4">
                    <h4 class="mb-3 text-xs font-black uppercase tracking-wide text-white">Kopy penaltového rozstřelu</h4>
                    ${canEditEverything && !match.isLocked && match.periodChecks.penaltiesStarted && !match.periodChecks.penaltiesEnded ? `
                        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                            <label class="text-gray-300">Kopající tým
                                <select id="penalty-kick-team-${match.id}" onchange="renderPenaltyKickOptions(${match.id})" class="mt-1 w-full rounded border border-[#1e307d] bg-[#0e1a4f] p-2 text-white">
                                    <option value="home">${escapeTeamName(homeShortName)}</option>
                                    <option value="away">${escapeTeamName(awayShortName)}</option>
                                </select>
                            </label>
                            <label class="text-gray-300">Kopající hráč
                                <select id="penalty-kick-player-${match.id}" class="mt-1 w-full rounded border border-[#1e307d] bg-[#0e1a4f] p-2 text-white"></select>
                            </label>
                            <label class="text-gray-300">Brankář soupeře (volitelné)
                                <select id="penalty-kick-goalkeeper-${match.id}" class="mt-1 w-full rounded border border-[#1e307d] bg-[#0e1a4f] p-2 text-white"></select>
                            </label>
                            <label class="flex items-center gap-2 self-end rounded border border-[#1e307d] bg-[#0e1a4f] p-2 text-gray-200">
                                <input id="penalty-kick-scored-${match.id}" type="checkbox" class="h-4 w-4 accent-[#aefb12]">
                                Proměněná penalta
                            </label>
                        </div>
                        <button type="button" onclick="submitPenaltyKick(${match.id})" class="mt-3 w-full rounded bg-[#aefb12] px-4 py-2 font-black text-[#13236b] transition hover:brightness-110 sm:w-auto">
                            <i class="fa-solid fa-bullseye mr-1"></i> Zapsat kop
                        </button>
                    ` : '<p class="text-xs text-gray-400">Kopy lze zapisovat během probíhajícího penaltového rozstřelu.</p>'}
                    <div class="mt-3 overflow-x-auto">
                        <table class="w-full min-w-[34rem] text-left text-xs">
                            <thead class="bg-[#0e1a4f] text-gray-400"><tr><th class="p-2">Kopající tým</th><th class="p-2">Hráč</th><th class="p-2">Proti</th><th class="p-2">Brankář</th><th class="p-2">Výsledek</th><th class="p-2 text-right">Akce</th></tr></thead>
                            <tbody class="divide-y divide-[#1e307d]">
                                ${match.events.filter(event => event.type === 'Penalty_Kick').map(event => {
                                    const kicker = playersData.find(player => Number(player.id) === Number(event.playerId));
                                    const opponent = teamsData.find(team => Number(team.id) === Number(event.opposingTeamId));
                                    const goalkeeper = playersData.find(player => Number(player.id) === Number(event.opposingGoalkeeperId));
                                    const kickingTeam = event.teamSide === 'home' ? home : away;
                                    return `<tr>
                                        <td class="p-2 font-bold ${event.teamSide === 'home' ? 'text-[#aefb12]' : 'text-[#05fda3]'}">${escapeTeamName(getTeamShortName(kickingTeam) || 'Tým')}</td>
                                        <td class="p-2 font-bold text-white">${escapeTeamName(kicker?.robloxNick || 'Hráč')}</td>
                                        <td class="p-2 text-gray-300">${escapeTeamName(getTeamShortName(opponent) || 'Soupeř')}</td>
                                        <td class="p-2 text-gray-300">${escapeTeamName(goalkeeper?.robloxNick || 'Neuveden')}</td>
                                        <td class="p-2 font-bold ${event.scored ? 'text-[#aefb12]' : 'text-red-300'}">${event.scored ? 'Proměněna' : 'Neúspěšná'}</td>
                                        <td class="p-2 text-right">${canEditEverything && !match.isLocked ? `<button type="button" onclick="deleteMatchEvent(${match.id}, ${event.id})" class="rounded bg-[#f33332]/20 px-2 py-1 font-bold text-[#f33332]">Smazat</button>` : ''}</td>
                                    </tr>`;
                                }).join('')}
                                ${match.events.some(event => event.type === 'Penalty_Kick') ? '' : '<tr><td colspan="6" class="p-3 text-center text-gray-500">Zatím nejsou zaznamenané žádné kopy.</td></tr>'}
                            </tbody>
                        </table>
                    </div>
                </div>
                ${!penaltiesCanBeRecorded ? '<p class="text-gray-400">Penaltový rozstřel zatím nelze zaznamenat.</p>' : ''}
                ${match.periodChecks.penaltiesEnded && match.homePenaltyScore !== match.awayPenaltyScore ? '<p class="font-black text-[#aefb12]">Vítěz penaltového rozstřelu: ' + escapeTeamName(match.homePenaltyScore > match.awayPenaltyScore ? homeShortName : awayShortName) + '</p>' : ''}
            </div>
        </div>

        <!-- TAB: STŘÍDÁNÍ -->
        <div id="fis-sec-stridani" class="hidden space-y-4 text-xs">
            ${canEditEverything && !match.isLocked ? `
            <div class="rounded-xl border border-[#1e307d] bg-[#13236b] p-4 space-y-3">
                <h3 class="font-bold text-white text-sm">Zaznamenat střídání</h3>
                <div class="grid grid-cols-1 md:grid-cols-4 gap-3">
                    <label class="text-gray-300">Tým
                        <select id="sub-team-select" onchange="renderSubstitutionPlayerOptions(${match.id})" class="mt-1 w-full rounded border border-[#1e307d] bg-[#0e1a4f] p-2 text-white">
                            <option value="home">Domácí (${escapeTeamName(homeShortName)})</option>
                            <option value="away">Hosté (${escapeTeamName(awayShortName)})</option>
                        </select>
                    </label>
                    <label class="text-gray-300">Hráč odchází ze hřiště (volitelné)
                        <select id="sub-out-select" class="mt-1 w-full rounded border border-[#1e307d] bg-[#0e1a4f] p-2 text-white"></select>
                    </label>
                    <label class="text-gray-300">Hráč nastupuje
                        <select id="sub-in-select" class="mt-1 w-full rounded border border-[#1e307d] bg-[#0e1a4f] p-2 text-white"></select>
                    </label>
                    <label class="text-gray-300">Čas
                        <input id="sub-time-input" type="text" placeholder="Např. 12:30" class="mt-1 w-full rounded border border-[#1e307d] bg-[#0e1a4f] p-2 text-white">
                    </label>
                </div>
                <button type="button" onclick="submitSubstitution(${match.id})" class="rounded bg-[#aefb12] px-4 py-2 font-black text-[#13236b]">Zapsat střídání</button>
            </div>
            ` : ''}
            <div class="overflow-x-auto">
                <table class="w-full text-left text-xs">
                    <thead class="bg-[#13236b] text-gray-400 uppercase"><tr><th class="p-2">Tým</th><th class="p-2">Čas</th><th class="p-2">Odchází</th><th class="p-2">Nastupuje</th><th class="p-2 text-right">Akce</th></tr></thead>
                    <tbody class="divide-y divide-[#1e307d]">
                        ${match.events.filter(e => e.type === 'Substitution').map(e => {
                            const team = e.teamSide === 'home' ? home : away;
                            const outgoing = playersData.find(player => player.id === e.playerOutId);
                            const incoming = playersData.find(player => player.id === e.playerInId);
                            return `<tr><td class="p-2 font-bold ${e.teamSide === 'home' ? 'text-[#aefb12]' : 'text-[#05fda3]'}">${escapeTeamName(getTeamShortName(team) || 'Tým')}</td><td class="p-2 font-mono text-gray-300">${escapeTeamName(e.timeStr || '')}</td><td class="p-2 text-white">${escapeTeamName(outgoing?.robloxNick || 'Bez odchozího hráče')}</td><td class="p-2 text-white">${escapeTeamName(incoming?.robloxNick || 'Hráč')}</td><td class="p-2 text-right">${canEditEverything && !match.isLocked ? `<button onclick="deleteMatchEvent(${match.id}, ${e.id})" class="rounded bg-[#f33332]/20 px-2 py-1 font-bold text-[#f33332]">Smazat</button>` : ''}</td></tr>`;
                        }).join('')}
                    </tbody>
                </table>
            </div>
        </div>

        <!-- TAB 4: BRANKY -->
        <div id="fis-sec-branky" class="hidden space-y-4 text-xs">
            <div class="flex flex-wrap justify-between items-center gap-2">
                <div>
                    <h3 class="font-bold text-white text-sm">Záznam Vstřelených Branek a Asistencí</h3>
                </div>
                ${canEditEverything && !match.isLocked ? `
                <div class="flex flex-wrap gap-2">
                    <button onclick="openGoalForm(${match.id}, 'home')" class="px-3.5 py-1.5 bg-[#aefb12] hover:bg-opacity-90 text-[#13236b] font-black rounded-lg shadow flex items-center gap-1.5 transition">
                        <i class="fa-solid fa-futbol"></i> Gól Domácí (${escapeTeamName(homeShortName)})
                    </button>
                    <button onclick="openGoalForm(${match.id}, 'away')" class="px-3.5 py-1.5 bg-[#05fda3] hover:bg-opacity-90 text-[#13236b] font-black rounded-lg shadow flex items-center gap-1.5 transition">
                        <i class="fa-solid fa-futbol"></i> Gól Hosté (${escapeTeamName(awayShortName)})
                    </button>
                </div>` : ''}
            </div>

            <!-- FORMULÁŘ PRO PŘIDÁNÍ GÓLU -->
            <div id="goal-form-wrapper" class="hidden"></div>

            <div class="overflow-x-auto">
                <table class="w-full text-left text-xs">
                    <thead class="bg-[#13236b] text-gray-400 uppercase">
                        <tr>
                            <th class="p-2">Tým</th>
                            <th class="p-2">Čas</th>
                            <th class="p-2">Typ</th>
                            <th class="p-2">Střelec</th>
                            <th class="p-2">Asistent</th>
                            <th class="p-2 text-right">Akce</th>
                        </tr>
                    </thead>
                    <tbody id="goalsTableBody" class="divide-y divide-[#1e307d]">
                        ${match.events.filter(e => ['Goal', 'Disallowed_Goal', 'Missed_Penalty'].includes(e.type)).map(e => {
                            const scorer = playersData.find(p => p.id === e.playerId);
                            const assist = playersData.find(p => p.id === e.secondaryPlayerId);
                            const isHome = e.teamSide === 'home' || (!e.teamSide && e.playerId && match.homeRoster.some(r => r.playerId === e.playerId));
                            const goalTeamName = escapeTeamName(isHome ? homeShortName : awayShortName);
                            const timeDisplay = e.timeStr || (e.minute !== undefined ? (String(e.minute).padStart(2, '0') + ':00') : '00:00');
                            const isDisallowed = e.type === 'Disallowed_Goal';
                            const isMissed = e.type === 'Missed_Penalty';
                            const typeLabel = isDisallowed ? 'Neuznáno (VAR)' : isMissed ? 'Neproměněná penalta'
                                : e.goalType === 'Penalty' ? 'Penalta' : (e.goalType === 'Own' ? 'Vlastní' : 'Běžný');
                            const typeBadge = isDisallowed || isMissed ? 'bg-red-500/20 text-red-300 border border-red-500/30' : e.goalType === 'Penalty' ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30' : (e.goalType === 'Own' ? 'bg-purple-500/20 text-purple-400 border border-purple-500/30' : 'bg-[#aefb12]/20 text-[#aefb12] border border-[#aefb12]/30');

                            return `
                            <tr>
                                <td class="p-2 font-bold ${isHome ? 'text-[#aefb12]' : 'text-[#05fda3]'}">${goalTeamName}</td>
                                <td class="p-2 font-mono text-gray-300">${timeDisplay}</td>
                                <td class="p-2"><span class="px-2 py-0.5 rounded text-[10px] font-bold ${typeBadge}">${typeLabel}</span></td>
                                <td class="p-2 text-white font-bold"><span class="${isDisallowed ? 'line-through text-gray-400' : ''}">${scorer ? scorer.robloxNick : 'Hráč'}</span> ${e.goalType === 'Own' ? '<span class="text-purple-400 text-[10px] font-normal">(vlastní gól)</span>' : ''}
                                    ${isDisallowed && e.varReason ? `<span class="block text-[11px] font-normal text-gray-400">Důvod: ${escapeTeamName(e.varReason)}</span>` : ''}</td>
                                <td class="p-2 text-gray-300">${assist ? assist.robloxNick : (e.goalType === 'Regular' && !isDisallowed ? 'Bez asistence' : '—')}</td>
                              <td class="whitespace-nowrap p-2 text-right">
                                    ${canEditEverything && !match.isLocked ? `
                                    ${isDisallowed ? `<button onclick="restoreDisallowedGoal(${match.id}, ${e.id})" title="Zrušit rozhodnutí VAR a gól znovu uznat" class="mr-1 px-2 py-1 bg-[#aefb12]/20 hover:bg-[#aefb12] text-[#aefb12] hover:text-[#13236b] rounded font-bold transition">
                                        <i class="fa-solid fa-rotate-left mr-1"></i>Uznat gól
                                    </button>` : ''}
                                    <button onclick="deleteMatchEvent(${match.id}, ${e.id})" title="Odebrat" aria-label="Odebrat" class="px-2 py-1 bg-[#f33332]/20 hover:bg-[#f33332] text-[#f33332] hover:text-white rounded font-bold transition">
                                        <i class="fa-solid fa-trash"></i>
                                    </button>` : ''}
                                </td>
                            </tr>
                        `;}).join('')}
                    </tbody>
                </table>
            </div>
        </div>

        <!-- TAB 5: KARTY -->
        <div id="fis-sec-vylouceni" class="hidden space-y-4 text-xs">
            <div class="flex justify-between items-center">
                <h3 class="font-bold text-white text-sm">Záznam Karet</h3>
                ${canEditEverything && !match.isLocked ? `
                <button onclick="openCardForm(${match.id})" class="px-3.5 py-1.5 bg-[#f33332] hover:bg-red-600 text-white font-bold text-xs rounded-lg shadow flex items-center gap-1.5 transition">
                    <i class="fa-solid fa-square"></i> + Přidat Kartu
                </button>` : ''}
            </div>

            <!-- FORMULÁŘ PRO PŘIDÁNÍ KARTY -->
            <div id="card-form-wrapper" class="hidden"></div>

            <div class="overflow-x-auto">
                <table class="w-full text-left text-xs">
                    <thead class="bg-[#13236b] text-gray-400 uppercase">
                        <tr>
                            <th class="p-2">Tým</th>
                            <th class="p-2">Čas</th>
                            <th class="p-2">Osoba</th>
                            <th class="p-2">Druh karty</th>
                            <th class="p-2">Důvod</th>
                            <th class="p-2 text-right">Akce</th>
                        </tr>
                    </thead>
                    <tbody id="cardsTableBody" class="divide-y divide-[#1e307d]">
                        ${match.events.filter(e => e.type.includes('Card') || e.type === 'Yellow' || e.type === 'Red' || e.type === 'Second_Yellow').map(e => {
                            const isHome = e.teamSide === 'home' || (!e.teamSide && e.playerId && match.homeRoster.some(r => r.playerId === e.playerId));
                            const cardTeamName = escapeTeamName(isHome ? homeShortName : awayShortName);
                            const timeDisplay = e.timeStr || (e.minute !== undefined ? (String(e.minute).padStart(2, '0') + ':00') : '00:00');

                            let personHtml = 'Hráč';
                            if (e.targetType === 'staff') {
                                personHtml = `<span class="text-amber-300 font-bold">${escapeTeamName(e.staffName || 'Člen realizačního týmu')} (RT)</span>`;
                            } else {
                                const p = playersData.find(pl => pl.id === e.playerId);
                                const playerOnField = getPlayersOnFieldAtTime(match, isHome ? 'home' : 'away', timeDisplay).has(e.playerId);
                                personHtml = `<span class="text-white font-bold">${escapeTeamName(p ? p.robloxNick : (e.playerName || 'Hráč'))}${playerOnField ? '' : ' (mimo hřiště)'}</span>`;
                            }

                            let cardBadge = '';
                            if (e.type === 'Yellow_Card' || e.cardKind === 'Yellow') {
                                cardBadge = '<span class="px-2 py-0.5 bg-yellow-500/20 text-yellow-300 font-bold rounded border border-yellow-500/30">Žlutá</span>';
                            } else if (e.type === 'Second_Yellow_Card' || e.cardKind === 'Second_Yellow') {
                                cardBadge = '<span class="px-2 py-0.5 bg-amber-500/20 text-amber-400 font-bold rounded border border-amber-500/30">2. Žlutá</span>';
                            } else {
                                cardBadge = '<span class="px-2 py-0.5 bg-[#f33332]/20 text-[#f33332] font-bold rounded border border-[#f33332]/30">Červená</span>';
                            }

                            return `
                            <tr>
                                <td class="p-2 font-bold ${isHome ? 'text-[#aefb12]' : 'text-[#05fda3]'}">${cardTeamName}</td>
                                <td class="p-2 font-mono text-gray-300">${timeDisplay}</td>
                                <td class="p-2">${personHtml}</td>
                                <td class="p-2">${cardBadge}</td>
                                <td class="p-2 text-gray-300">${escapeTeamName(e.reason || 'Bez odůvodnění')}</td>
                                <td class="p-2 text-right">
                                    ${canEditEverything && !match.isLocked ? `
                                    <button onclick="deleteMatchEvent(${match.id}, ${e.id})" class="px-2 py-1 bg-[#f33332]/20 hover:bg-[#f33332] text-[#f33332] hover:text-white rounded font-bold transition">
                                        <i class="fa-solid fa-trash"></i>
                                    </button>` : ''}
                                </td>
                            </tr>
                        `;}).join('')}
                    </tbody>
                </table>
            </div>
        </div>

        <!-- TAB 6: KOMENTÁŘ K UTKÁNÍ -->
        <div id="fis-sec-online" class="hidden space-y-4 text-xs">
            <div class="bg-[#13236b] p-4 rounded-xl border border-[#1e307d] space-y-2">
                <h4 class="font-bold text-[#aefb12]">Komentář k utkání</h4>
                <textarea placeholder="Napište komentář k utkání..." ${!canEditEverything || match.isLocked ? 'disabled' : ''} oninput="markUnsavedChanges()" class="w-full h-24 bg-[#0e1a4f] border border-[#1e307d] p-2 rounded text-white disabled:opacity-60 font-sans"></textarea>
            </div>
        </div>

        <!-- TAB 7: ROZHODČÍ -->
        <div id="fis-sec-rozhodci" class="hidden space-y-4 text-xs">
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div class="bg-[#13236b] p-4 rounded-xl border border-[#1e307d] space-y-3">
                    <div class="space-y-2">
                        <h4 class="font-bold text-amber-400 text-sm">Problémy v Utkání</h4>
                        <label class="flex items-center gap-2 cursor-pointer text-amber-400 font-semibold">
                            <input type="checkbox" id="check-fans" ${match.checks.fansIssue ? 'checked' : ''} ${!canEditEverything || match.isLocked ? 'disabled' : ''} onchange="updateMatchChecks(${match.id})" class="accent-amber-400"> Problém s fanoušky
                        </label>
                        <label class="flex items-center gap-2 cursor-pointer text-amber-400 font-semibold">
                            <input type="checkbox" id="check-system" ${match.checks.systemIssue ? 'checked' : ''} ${!canEditEverything || match.isLocked ? 'disabled' : ''} onchange="updateMatchChecks(${match.id})" class="accent-amber-400"> Problém se systémy
                        </label>
                        <label class="flex items-center gap-2 cursor-pointer text-amber-400 font-semibold">
                            <input type="checkbox" id="check-players" ${match.checks.playersIssue ? 'checked' : ''} ${!canEditEverything || match.isLocked ? 'disabled' : ''} onchange="updateMatchChecks(${match.id})" class="accent-amber-400"> Problém s hráči
                        </label>
                        <label class="flex items-center gap-2 cursor-pointer text-amber-400 font-semibold">
                            <input type="checkbox" id="check-staff" ${match.checks.staffIssue ? 'checked' : ''} ${!canEditEverything || match.isLocked ? 'disabled' : ''} onchange="updateMatchChecks(${match.id})" class="accent-amber-400"> Problém s členem realizačního týmu
                        </label>
                    </div>
                </div>

                <div class="bg-[#13236b] p-4 rounded-xl border border-[#1e307d] space-y-3">
                    <h4 class="font-bold text-[#05fda3] text-sm">Vyjádření k trestům</h4>
                    <textarea id="referee-punishment-statement" placeholder="Napište podrobné vyjádření k trestům / událostem..." ${!canEditEverything || match.isLocked ? 'disabled' : ''} oninput="markUnsavedChanges()" class="w-full h-20 bg-[#0e1a4f] border border-[#1e307d] p-2 rounded text-white disabled:opacity-60 font-sans">${escapeTeamName(match.punishmentStatement || '')}</textarea>
                    
                    <div class="p-3 bg-[#0e1a4f] border border-[#1e307d] rounded-lg">
                        <label class="flex items-center space-x-2 cursor-pointer text-white font-bold">
                            <input type="checkbox" id="check-send-dk" ${match.sendStatementToDK ? 'checked' : ''} ${!canEditEverything || match.isLocked ? 'disabled' : ''} onchange="toggleSendToDK(${match.id}, this.checked)" class="accent-[#f33332] w-4 h-4">
                            <span>Odeslat zprávu k DK</span>
                        </label>
                    </div>
                </div>
            </div>
        </div>

        <!-- TAB 8: KONTROLA ZOU -->
        <div id="fis-sec-kontrola" class="hidden space-y-4 text-xs">
            <div class="bg-[#13236b] p-4 rounded-xl border border-[#1e307d] space-y-3">
                <h4 class="font-bold text-[#aefb12] text-sm">Uzamčení a Dokončení ZOU</h4>

                <div class="space-y-3">
                    <label class="flex items-center space-x-2 cursor-pointer text-white font-bold">
                        <input type="checkbox" id="check-is-ready" ${match.isReady ? 'checked' : ''} ${!canEditEverything || match.isLocked ? 'disabled' : ''} onchange="toggleMatchReady(${match.id}, this.checked)" class="accent-[#aefb12] w-4 h-4">
                        <span>Zápis je připraven ke kontrole</span>
                    </label>

                    <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        ${[
                            ['home', match.homeTeamId, home, match.checks.homeStaffReviewed],
                            ['away', match.awayTeamId, away, match.checks.awayStaffReviewed]
                        ].map(([side, teamId, team, checked]) => {
                            const canReview = managedTeamIds.includes(teamId);
                            return `<label class="flex items-center gap-2 rounded-lg border border-[#1e307d] bg-[#0e1a4f] p-3 font-bold ${canReview ? 'text-white' : 'text-gray-500'}">
                                <input type="checkbox" id="check-${side}-staff-review" ${checked ? 'checked' : ''} ${!canReview || !match.isReady || match.isLocked ? 'disabled' : ''} onchange="updateMatchChecks(${match.id})" class="accent-[#05fda3]">
                                <span>Zkontroloval zápis: ${escapeTeamName(getTeamShortName(team) || (side === 'home' ? 'Domácí' : 'Hosté'))}</span>
                            </label>`;
                        }).join('')}
                    </div>
                    <p class="text-xs text-gray-400">Každý tým potvrdí kontrolu zvlášť. Rozhodčí může zápis uzamknout až po obou potvrzeních.</p>

                    <div class="flex items-center space-x-2">
                        <button id="btn-lock-match" onclick="lockMatchRecord(${match.id})" ${!match.isReady || !match.checks.homeStaffReviewed || !match.checks.awayStaffReviewed || match.isLocked || !canOfficiate(match) ? 'disabled' : ''} class="px-4 py-2 bg-amber-500 hover:bg-amber-600 disabled:opacity-40 text-black font-black rounded-lg shadow">
                            <i class="fa-solid fa-lock mr-1"></i> Uzamknout Zápis
                        </button>
                        ${match.isLocked && hasRole('Admin', 'Referee_Manager', 'DK') ? `
                        <button onclick="unlockMatchRecord(${match.id})" class="px-4 py-2 bg-emerald-500 hover:bg-emerald-600 text-black font-black rounded-lg shadow">
                            <i class="fa-solid fa-lock-open mr-1"></i> Odemknout Zápis
                        </button>` : ''}
                    </div>
                </div>
            </div>
        </div>

        <!-- TLAČÍTKO OPUSŤENÍ VÝHRADNĚ DOLE -->
        <div class="flex flex-wrap justify-between items-center gap-2 pt-3 border-t border-[#1e307d]">
            <button onclick="closeMatchProtocolWithCheck(${match.id})" class="px-4 py-2 bg-[#f33332]/20 hover:bg-[#f33332] text-[#f33332] hover:text-white font-bold text-xs rounded-xl border border-[#f33332]/40 transition">
                <i class="fa-solid fa-xmark mr-1"></i> Opuštění Bez Uložení
            </button>
            ${((canEditHome || canEditAway)) && !match.isLocked ? `
            <button onclick="saveMatchProtocol(${match.id})" class="px-6 py-2.5 bg-[#aefb12] hover:bg-opacity-90 text-[#13236b] font-black text-xs rounded-xl shadow-lg transition">
                <i class="fa-solid fa-floppy-disk mr-1"></i> Uložit Zápas
            </button>` : ''}
        </div>
    `;
    fillClothing(modalContent);

    openModal('modal-match-protocol');
    renderSubstitutionPlayerOptions(matchId);
    renderPenaltyKickOptions(matchId);
    switchFISTab(requestedTab || 'sestavy', { updateHistory: false });
}

function matchMinute(timeStr) {
    const [minutes, seconds = '0'] = String(timeStr || '0').split(':');
    const parsedMinutes = Number.parseInt(minutes, 10);
    const parsedSeconds = Number.parseInt(seconds, 10);
    return (Number.isFinite(parsedMinutes) ? parsedMinutes : 0) +
        (Number.isFinite(parsedSeconds) ? parsedSeconds / 60 : 0);
}

function getPlayersOnFieldAtTime(match, side, timeStr) {
    const roster = side === 'home' ? match.homeRoster : match.awayRoster;
    const onField = new Set(roster.filter(item => item.isStarter).map(item => item.playerId));
    const time = matchMinute(timeStr);
    const substitutions = match.events
        .filter(event => event.type === 'Substitution' && event.teamSide === side && matchMinute(event.timeStr) <= time)
        .sort((a, b) => matchMinute(a.timeStr) - matchMinute(b.timeStr) || a.id - b.id);
    substitutions.forEach(event => {
        onField.delete(event.playerOutId);
        onField.add(event.playerInId);
    });
    return onField;
}

export function renderSubstitutionPlayerOptions(matchId) {
    const teamSelect = document.getElementById('sub-team-select');
    const outSelect = document.getElementById('sub-out-select');
    const inSelect = document.getElementById('sub-in-select');
    if (!teamSelect || !outSelect || !inSelect) return;
    const match = matchesData.find(item => item.id === matchId);
    if (!match) return;
    const side = teamSelect.value;
    const roster = side === 'home' ? match.homeRoster : match.awayRoster;
    const options = roster.map(item => {
        const player = playersData.find(person => person.id === item.playerId);
        return `<option value="${item.playerId}">${escapeTeamName(player?.robloxNick || 'Hráč')}</option>`;
    }).join('');
    outSelect.innerHTML = `<option value="">Bez odchozího hráče</option>${options}`;
    inSelect.innerHTML = options;
}

export function renderPenaltyKickOptions(matchId) {
    const match = matchesData.find(item => Number(item.id) === Number(matchId));
    const sideSelect = document.getElementById(`penalty-kick-team-${matchId}`);
    const playerSelect = document.getElementById(`penalty-kick-player-${matchId}`);
    const goalkeeperSelect = document.getElementById(`penalty-kick-goalkeeper-${matchId}`);
    if (!match || !sideSelect || !playerSelect || !goalkeeperSelect) return;

    const kickingSide = sideSelect.value === 'away' ? 'away' : 'home';
    const kickingRoster = kickingSide === 'home' ? match.homeRoster : match.awayRoster;
    const opposingRoster = kickingSide === 'home' ? match.awayRoster : match.homeRoster;
    const playerOptions = kickingRoster.map(entry => {
        const player = playersData.find(person => Number(person.id) === Number(entry.playerId));
        return player ? `<option value="${player.id}">${escapeTeamName(player.robloxNick)}</option>` : '';
    }).join('');
    const goalkeeperOptions = opposingRoster.filter(entry => entry.isGK).map(entry => {
        const player = playersData.find(person => Number(person.id) === Number(entry.playerId));
        return player ? `<option value="${player.id}">${escapeTeamName(player.robloxNick)}</option>` : '';
    }).join('');

    playerSelect.innerHTML = `<option value="">Vyberte kopajícího hráče</option>${playerOptions}`;
    goalkeeperSelect.innerHTML = `<option value="">Neuveden</option>${goalkeeperOptions}`;
}

export function submitPenaltyKick(matchId) {
    const match = matchesData.find(item => Number(item.id) === Number(matchId));
    const side = document.getElementById(`penalty-kick-team-${matchId}`)?.value;
    const playerId = Number(document.getElementById(`penalty-kick-player-${matchId}`)?.value);
    const goalkeeperValue = document.getElementById(`penalty-kick-goalkeeper-${matchId}`)?.value;
    const goalkeeperId = goalkeeperValue ? Number(goalkeeperValue) : null;
    const scored = Boolean(document.getElementById(`penalty-kick-scored-${matchId}`)?.checked);
    if (!match || !['home', 'away'].includes(side) || !Number.isInteger(playerId) || playerId <= 0) {
        showToast('Vyberte hráče, který penaltu kopal.', true);
        return;
    }
    if (!match.periodChecks?.penaltiesStarted || match.periodChecks?.penaltiesEnded || match.isLocked) {
        showToast('Kopy lze zapisovat pouze během odemčeného penaltového rozstřelu.', true);
        return;
    }

    const kickingRoster = side === 'home' ? match.homeRoster : match.awayRoster;
    const opposingRoster = side === 'home' ? match.awayRoster : match.homeRoster;
    if (!kickingRoster.some(entry => Number(entry.playerId) === playerId)) {
        showToast('Kopající hráč musí být na soupisce vybraného týmu.', true);
        return;
    }
    if (goalkeeperId !== null && !opposingRoster.some(entry => entry.isGK && Number(entry.playerId) === goalkeeperId)) {
        showToast('Vybraný brankář musí být v základní soupisce soupeře označen jako brankář.', true);
        return;
    }

    const opposingTeamId = side === 'home' ? match.awayTeamId : match.homeTeamId;
    const eventId = Date.now();
    match.events.push({
        id: eventId,
        type: 'Penalty_Kick',
        teamSide: side,
        playerId,
        opposingTeamId,
        opposingGoalkeeperId: goalkeeperId,
        scored
    });
    if (scored) {
        const scoreKey = side === 'home' ? 'homePenaltyScore' : 'awayPenaltyScore';
        match[scoreKey] = (Number(match[scoreKey]) || 0) + 1;
    }
    state.unsavedChangesGuard = true;
    showToast(scored ? 'Proměněná penalta byla zaznamenána.' : 'Neúspěšný kop byl zaznamenán.');
    const activeTab = state.activeFISTab || 'hraci-casti';
    openMatchProtocol(matchId);
    switchFISTab(activeTab);
}

export function submitSubstitution(matchId) {
    const match = matchesData.find(item => item.id === matchId);
    const side = document.getElementById('sub-team-select')?.value;
    const outgoingValue = document.getElementById('sub-out-select')?.value || '';
    const playerOutId = outgoingValue ? Number.parseInt(outgoingValue, 10) : null;
    const playerInId = Number.parseInt(document.getElementById('sub-in-select')?.value || '', 10);
    const timeStr = document.getElementById('sub-time-input')?.value.trim();
    if (!match || (side !== 'home' && side !== 'away') ||
        (playerOutId !== null && !Number.isInteger(playerOutId)) ||
        !Number.isInteger(playerInId) || (playerOutId !== null && playerOutId === playerInId)) {
        showToast('Vyberte hráče, který nastupuje; odchozího hráče můžete vynechat.', true);
        return;
    }
    const roster = side === 'home' ? match.homeRoster : match.awayRoster;
    if ((playerOutId !== null && !roster.some(item => Number(item.playerId) === playerOutId)) ||
        !roster.some(item => Number(item.playerId) === playerInId)) {
        showToast('Nastupující hráč a případný odchozí hráč musí být na soupisce vybraného týmu.', true);
        return;
    }
    match.events.push({
        id: Date.now(),
        type: 'Substitution',
        teamSide: side,
        playerOutId,
        playerInId,
        timeStr: timeStr || ''
    });
    state.unsavedChangesGuard = true;
    showToast('Střídání bylo zaznamenáno.');
    openMatchProtocol(matchId);
    switchFISTab('stridani');
}

export function onGoalTimeChange(matchId, side) {
    const match = matchesData.find(item => item.id === matchId);
    const timeStr = document.getElementById('goal-time-input')?.value || '00:00';
    const type = document.getElementById('goal-type-select')?.value || state.activeGoalType || 'Regular';
    const scorerSide = type === 'Own' ? (side === 'home' ? 'away' : 'home') : side;
    const scorerSelect = document.getElementById('goal-scorer-select');
    const assistSelect = document.getElementById('goal-assist-select');
    if (!match || !scorerSelect) return;
    const scorerId = Number.parseInt(scorerSelect.value, 10);
    const roster = scorerSide === 'home' ? match.homeRoster : match.awayRoster;
    const onField = getPlayersOnFieldAtTime(match, scorerSide, timeStr);
    scorerSelect.innerHTML = roster.filter(item => onField.has(item.playerId)).map(item => {
        const player = playersData.find(person => person.id === item.playerId);
        return `<option value="${item.playerId}">#${item.jersey} ${escapeTeamName(player?.robloxNick || 'Hráč')}</option>`;
    }).join('') || '<option value="">(Na hřišti není žádný hráč)</option>';
    if (Array.from(scorerSelect.options).some(option => Number(option.value) === scorerId)) scorerSelect.value = String(scorerId);
    if (assistSelect && type === 'Regular') {
        const assistRoster = side === 'home' ? match.homeRoster : match.awayRoster;
        const previousAssistId = Number.parseInt(assistSelect.value, 10);
        assistSelect.innerHTML = '<option value="">Bez asistence</option>' + assistRoster.filter(item => getPlayersOnFieldAtTime(match, side, timeStr).has(item.playerId)).map(item => {
            const player = playersData.find(person => person.id === item.playerId);
            return `<option value="${item.playerId}">#${item.jersey} ${escapeTeamName(player?.robloxNick || 'Hráč')}</option>`;
        }).join('');
        if (Array.from(assistSelect.options).some(option => Number(option.value) === previousAssistId)) assistSelect.value = String(previousAssistId);
    }
}

export function toggleSendToDK(matchId, checked) {
    const match = matchesData.find(m => m.id === matchId);
    if (match) {
        match.sendStatementToDK = checked;
        state.unsavedChangesGuard = true;
        if (checked) {
            showToast("Zpráva bude při uložení odeslána k DK.");
        }
    }
}

export function toggleMatchReady(matchId, checked) {
    const match = matchesData.find(m => m.id === matchId);
    if (match) {
        match.isReady = checked;
        if (checked) {
            match.checks.homeStaffReviewed = false;
            match.checks.awayStaffReviewed = false;
            const homeReview = document.getElementById('check-home-staff-review');
            const awayReview = document.getElementById('check-away-staff-review');
            if (homeReview) homeReview.checked = false;
            if (awayReview) awayReview.checked = false;
        }
        state.unsavedChangesGuard = true;
        const lockBtn = document.getElementById('btn-lock-match');
        if (lockBtn) {
            lockBtn.disabled = !checked || !match.checks.homeStaffReviewed || !match.checks.awayStaffReviewed ||
                match.isLocked || !canOfficiate(match);
        }
    }
}

export async function lockMatchRecord(matchId) {
    const match = matchesData.find(m => m.id === matchId);
    if (!match) return;
    if (!match.isReady || !match.checks.homeStaffReviewed || !match.checks.awayStaffReviewed) {
        showToast('Nejprve oba týmy musí potvrdit kontrolu zápisu.', true);
        return;
    }
    if (!canOfficiate(match)) {
        showToast('Zápis může uzamknout pouze rozhodčí nebo vedení rozhodčích.', true);
        return;
    }
    const lockButton = document.getElementById('btn-lock-match');
    if (lockButton) lockButton.disabled = true;
    try {
        const saved = await saveMatchProtocol(matchId, { keepOpen: true });
        if (!saved) return;
        if (!match.isReady || !match.checks.homeStaffReviewed || !match.checks.awayStaffReviewed) {
            showToast('Zápis byl uložen, ale kvůli změnám jej musí oba týmy znovu zkontrolovat.', true);
            return;
        }

        match.isLocked = true;
        await apiSaveMatch(match);
        state.unsavedChangesGuard = false;
        state.matchProtocolSnapshot = JSON.parse(JSON.stringify(match));
        state.matchProtocolSnapshotId = matchId;
        showToast('Zápis byl uložen a uzamčen.');
        openMatchProtocol(matchId, { updateHistory: false });
    } catch (error) {
        match.isLocked = false;
        state.unsavedChangesGuard = true;
        showToast(`Zápis se nepodařilo uzamknout: ${error.message}`, true);
    } finally {
        const currentLockButton = document.getElementById('btn-lock-match');
        if (currentLockButton && !match.isLocked) {
            currentLockButton.disabled = !match.isReady || !match.checks.homeStaffReviewed ||
                !match.checks.awayStaffReviewed || !canOfficiate(match);
        }
    }
}

export function unlockMatchRecord(matchId) {
    const match = matchesData.find(m => m.id === matchId);
    if (match) {
        match.isLocked = false;
        state.unsavedChangesGuard = true;
        
        // Pokud odemykáme, ujistíme se, že můžeme znovu odečíst tresty při příštím zamčení
        if (match.status === 'Completed' && match.suspensionsDeducted) {
            for (const [teamId, roster] of [[match.homeTeamId, match.homeRoster], [match.awayTeamId, match.awayRoster]]) {
                const activePlayerIds = new Set(roster.map(item => item.playerId));
                suspensionsData.forEach(suspension => {
                    if (suspension.teamId !== teamId || suspension.type !== 'Match_Count') return;
                    if (activePlayerIds.has(suspension.playerId)) {
                        suspension.remainingMatches = (suspension.remainingMatches || 0) + 1;
                        suspension.matchesLeft = suspension.remainingMatches;
                        suspension.isActive = true;
                    }
                });
            }
            match.suspensionsDeducted = false;
        }

        showToast("Zápis byl označen jako odemčený a stopky byly vráceny (uložte zápas).");
        openMatchProtocol(matchId);
    }
}

export function updateMatchDetails(matchId) {
    const match = matchesData.find(m => m.id === matchId);
    if (!match) return;

    if (hasRole('Admin')) {
        const stadiumEl = document.getElementById('zou-stadium-input');
        if (stadiumEl) match.stadium = stadiumEl.value;
    }
    const recorderEl = document.getElementById('zou-recorder-input');
    if (recorderEl) match.recorder = recorderEl.value;
    
    const specEl = document.getElementById('zou-spectators-input');
    if (specEl) match.spectators = parseInt(specEl.value) || 0;
    
    const startTimeEl = document.getElementById('match-start-time');
    const endTimeEl = document.getElementById('match-end-time');
    if (startTimeEl) match.startTime = startTimeEl.value;
    if (endTimeEl) match.endTime = endTimeEl.value;

    const statementEl = document.getElementById('referee-punishment-statement');
    if (statementEl) match.punishmentStatement = statementEl.value;

    state.unsavedChangesGuard = true;
}

function renderMatchStadiumOptions(match) {
    const currentStadium = String(match.stadium || 'TBD');
    const selectedStadium = stadiumsData.find(stadium => stadium.name === currentStadium);
    const availableStadiums = stadiumsData.filter(stadium => stadium.hasImage);
    const selectedOption = selectedStadium?.hasImage
        ? ''
        : `<option value="${escapeTeamName(currentStadium)}" selected disabled>${escapeTeamName(currentStadium === 'TBD' || currentStadium === 'TBA' ? 'Stadion nevybrán' : `${currentStadium} — chybí obrázek`)}</option>`;
    return selectedOption + availableStadiums.map(stadium =>
        `<option value="${escapeTeamName(stadium.name)}" ${stadium.name === currentStadium ? 'selected' : ''}>${escapeTeamName(stadium.name)}</option>`
    ).join('');
}

export function renderRosterList(match, side, canEdit = true) {
    const roster = side === 'home' ? match.homeRoster : match.awayRoster;

    if (!roster || roster.length === 0) {
        return `<div class="text-gray-400 italic text-center p-2">Sestava je prázdná. Přidejte hráče.</div>`;
    }

    const renderPlayer = item => {
        const player = playersData.find(p => p.id === item.playerId);
        if (!player) return '';

        return `
            <div class="grid grid-cols-[3rem_minmax(0,1fr)_2.5rem_3rem_4.25rem_1.5rem] gap-1 items-center bg-[#0e1a4f] p-2 rounded border border-[#1e307d] text-xs">
                <div>
                    <input type="number" min="1" max="99" value="${item.jersey}" ${!canEdit || match.isLocked ? 'disabled' : ''} onchange="updatePlayerJerseyInRoster(${match.id}, '${side}', ${player.id}, this.value)" class="w-12 bg-[#13236b] border border-[#1e307d] text-center font-bold text-white rounded p-1 disabled:opacity-60">
                </div>
                <div class="font-semibold text-white truncate px-1">
                    <button type="button" onclick="openPlayerCard(${player.id})" class="hover:underline text-left">${escapeTeamName(player.robloxNick)}</button>
                </div>
                <div class="text-center">
                    <label class="flex items-center justify-center space-x-1 cursor-pointer text-[10px] ${item.isGK ? 'text-[#05fda3] font-black' : 'text-gray-400'}">
                        <input type="checkbox" ${item.isGK ? 'checked' : ''} ${!canEdit || match.isLocked ? 'disabled' : ''} onchange="togglePlayerGKInRoster(${match.id}, '${side}', ${player.id}, this.checked)" class="accent-[#05fda3]">
                        <span>GK</span>
                    </label>
                </div>
                <div class="text-center">
                    <label title="Kapitán" class="flex items-center justify-center space-x-1 cursor-pointer text-[10px] ${item.isCaptain ? 'text-amber-300 font-black' : 'text-gray-400'}">
                        <input type="checkbox" ${item.isCaptain ? 'checked' : ''} ${!canEdit || match.isLocked ? 'disabled' : ''} onchange="togglePlayerCaptainInRoster(${match.id}, '${side}', ${player.id}, this.checked)" class="accent-amber-400">
                        <span>KAP</span>
                    </label>
                </div>
                <div class="text-center">
                    <label class="flex items-center justify-center space-x-1 cursor-pointer text-[10px] ${item.isStarter ? 'text-[#aefb12] font-black' : 'text-gray-400'}">
                        <input type="checkbox" ${item.isStarter ? 'checked' : ''} ${!canEdit || match.isLocked ? 'disabled' : ''} onchange="togglePlayerStarterInRoster(${match.id}, '${side}', ${player.id}, this.checked)" class="accent-[#aefb12]">
                        <span>ZÁKLAD</span>
                    </label>
                </div>
                <div class="text-right">
                    ${canEdit && !match.isLocked ? `
                    <button onclick="removePlayerFromRosterWithConfirm(${match.id}, '${side}', ${player.id})" class="text-[#f33332] hover:text-red-400 p-1">
                        <i class="fa-solid fa-trash"></i>
                    </button>` : ''}
                </div>
            </div>
        `;
    };
    const renderGroup = (title, players) => `
        <div class="space-y-2">
            <h4 class="pt-1 text-[10px] font-bold uppercase tracking-wide text-gray-400">${title} (${players.length})</h4>
            ${players.map(renderPlayer).join('') || '<div class="text-gray-400 italic p-2">Žádní hráči.</div>'}
        </div>`;

    return renderGroup('Základní sestava', roster.filter(item => item.isStarter)) +
        renderGroup('Střídačka', roster.filter(item => !item.isStarter));
}

export function updatePlayerJerseyInRoster(matchId, side, playerId, newJerseyVal) {
    const num = parseInt(newJerseyVal);
    if (isNaN(num) || num < 1 || num > 99) {
        showToast("Číslo dresu musí být v rozmezí 1 až 99!", true);
        openMatchProtocol(matchId);
        return;
    }

    const match = matchesData.find(m => m.id === matchId);
    if (!match) return;

    const roster = side === 'home' ? match.homeRoster : match.awayRoster;
    const target = roster.find(r => r.playerId === playerId);

    if (target) {
        if (num === 1 && !target.isGK) {
            showToast("Číslo 1 je vyhrazeno pouze pro brankáře!", true);
            openMatchProtocol(matchId);
            return;
        }
        target.jersey = num;
        state.unsavedChangesGuard = true;
    }
}

export function togglePlayerGKInRoster(matchId, side, playerId, checked) {
    const match = matchesData.find(m => m.id === matchId);
    if (!match) return;

    const roster = side === 'home' ? match.homeRoster : match.awayRoster;

    if (checked) {
        roster.forEach(r => r.isGK = false);
        const target = roster.find(r => r.playerId === playerId);
        if (target) target.isGK = true;
    } else {
        const target = roster.find(r => r.playerId === playerId);
        if (target) target.isGK = false;
    }
    state.unsavedChangesGuard = true;
    openMatchProtocol(matchId);
}

// Tým má nejvýše jednoho kapitána, označení nového zruší předchozího.
export function togglePlayerCaptainInRoster(matchId, side, playerId, checked) {
    const match = matchesData.find(m => m.id === matchId);
    if (!match) return;

    const roster = side === 'home' ? match.homeRoster : match.awayRoster;
    roster.forEach(item => {
        if (item.playerId === playerId) item.isCaptain = checked;
        else if (checked) item.isCaptain = false;
    });
    state.unsavedChangesGuard = true;
    openMatchProtocol(matchId);
}

export function togglePlayerStarterInRoster(matchId, side, playerId, checked) {
    const match = matchesData.find(m => m.id === matchId);
    if (!match) return;

    const roster = side === 'home' ? match.homeRoster : match.awayRoster;
    const target = roster.find(r => r.playerId === playerId);
    if (target) {
        target.isStarter = checked;
        state.unsavedChangesGuard = true;
    }
    openMatchProtocol(matchId);
}

export function updatePeriodChecks(matchId) {
    const match = matchesData.find(m => m.id === matchId);
    if (!match) return;

    const h1s = document.getElementById('check-h1-started');
    const h1e = document.getElementById('check-h1-ended');
    const h2s = document.getElementById('check-h2-started');
    const h2e = document.getElementById('check-h2-ended');
    
    const et1s = document.getElementById('check-et1-started');
    const et1e = document.getElementById('check-et1-ended');
    const et2s = document.getElementById('check-et2-started');
    const et2e = document.getElementById('check-et2-ended');
    
    const penaltiesStarted = document.getElementById('check-penalties-started');
    const penaltiesEnded = document.getElementById('check-penalties-ended');

    const startsMatch = h1s?.checked && !match.periodChecks.h1Started;
    if (startsMatch && [...match.homeRoster, ...match.awayRoster].some(item => isPlayerSuspended(item.playerId))) {
        showToast("Upozornění: Na soupisce se nachází hráč s aktivní stopkou.", true);
    }
    
    const isTied = match.homeScore === match.awayScore;
    const aggregate = getPromotionPlayoffAggregate(match, matchesData);
    const isSecondLeg = isPromotionPlayoffSecondLeg(match);
    const aggregateNeedsPenalty = isSecondLeg &&
        aggregate?.tied && aggregate.firstLegCompleted;
    const penaltiesNeedTie = isSecondLeg ? aggregateNeedsPenalty : isTied;
    const penaltiesAllowed = (h2e?.checked || match.status === 'Completed') &&
        penaltiesNeedTie &&
        (!et1s?.checked || et2e?.checked);
    
    if ((penaltiesStarted?.checked || penaltiesEnded?.checked)) {
        if (!penaltiesAllowed) {
            if (penaltiesStarted) penaltiesStarted.checked = false;
            if (penaltiesEnded) penaltiesEnded.checked = false;
            showToast('Penalty lze zahájit po skončení 2. poločasu při nerozhodném výsledku, případně při shodném součtu baráže.', true);
            return;
        }
        
        if (penaltiesEnded?.checked && (!penaltiesStarted?.checked || match.homePenaltyScore === match.awayPenaltyScore)) {
            if (penaltiesEnded) penaltiesEnded.checked = false;
            showToast('Penaltový rozstřel lze ukončit pouze se zaznamenaným vítězem.', true);
            return;
        }
    }

    match.periodChecks = {
        ...match.periodChecks,
        h1Started: h1s ? h1s.checked : false,
        h1Ended: h1e ? h1e.checked : false,
        h2Started: h2s ? h2s.checked : false,
        h2Ended: h2e ? h2e.checked : false,
        et1Started: et1s ? et1s.checked : false,
        et1Ended: et1e ? et1e.checked : false,
        et2Started: et2s ? et2s.checked : false,
        et2Ended: et2e ? et2e.checked : false,
        ...(penaltiesStarted ? { penaltiesStarted: penaltiesStarted.checked } : {}),
        ...(penaltiesEnded ? { penaltiesEnded: penaltiesEnded.checked } : {})
    };
    const cupRequiresWinner = match.competition === 'MOL Cup' &&
        match.homeScore === match.awayScore &&
        !match.periodChecks.penaltiesEnded;
    
    // Logika aktualizace stavu utkání (včetně prodloužení a penalt)
    if (match.periodChecks.penaltiesEnded) {
        match.status = 'Completed';
    } else if (match.periodChecks.penaltiesStarted) {
        match.status = 'In_Progress';
    } else if (match.periodChecks.et2Ended) {
        match.status = cupRequiresWinner ? 'In_Progress' : 'Completed';
    } else if (match.periodChecks.et2Started || match.periodChecks.et1Ended || match.periodChecks.et1Started) {
        match.status = 'In_Progress';
    } else if (match.periodChecks.h2Ended) {
        match.status = cupRequiresWinner ? 'In_Progress' : 'Completed';
    } else if (match.periodChecks.h1Started) {
        match.status = 'In_Progress';
    } else if (match.status !== 'Postponed') {
        match.status = 'Scheduled';
    }

    state.unsavedChangesGuard = true;
    
    // Obnovíme UI okna, aby se u všech checkboxů automaticky zaktualizovalo to, zda mají být disabled
    const currentTab = state.activeFISTab || 'hraci-casti';
    openMatchProtocol(matchId);
    switchFISTab(currentTab);
}

export function updatePenaltyScores(matchId) {
    const match = matchesData.find(item => item.id === matchId);
    const homeInput = document.getElementById('home-penalty-score');
    const awayInput = document.getElementById('away-penalty-score');
    if (!match || !homeInput || !awayInput) return;
    const homeScore = Number(homeInput.value);
    const awayScore = Number(awayInput.value);
    if (![homeScore, awayScore].every(score => Number.isInteger(score) && score >= 0 && score <= 99)) {
        showToast('Výsledek penalt musí být celé číslo od 0 do 99.', true);
        openMatchProtocol(matchId);
        switchFISTab('penalty');
        return;
    }
    
    const aggregate = getPromotionPlayoffAggregate(match, matchesData);
    const regulationHasEnded = match.periodChecks.h2Ended || match.status === 'Completed';
    const isSecondLeg = isPromotionPlayoffSecondLeg(match);
    const aggregateNeedsPenalty = isSecondLeg &&
        aggregate?.tied && aggregate.firstLegCompleted && regulationHasEnded;
    const penaltiesNeedTie = isSecondLeg ? aggregateNeedsPenalty : match.homeScore === match.awayScore;
    const penaltiesAllowed = regulationHasEnded &&
        penaltiesNeedTie &&
        (!match.periodChecks.et1Started || match.periodChecks.et2Ended);

    if (!match.periodChecks.penaltiesStarted || !penaltiesAllowed) {
        showToast('Penalty lze zaznamenat po skončení 2. poločasu při nerozhodném výsledku, případně při shodném součtu baráže.', true);
        openMatchProtocol(matchId);
        switchFISTab('penalty');
        return;
    }
    
    if (match.periodChecks.penaltiesEnded && homeScore === awayScore) {
        showToast('Ukončený penaltový rozstřel musí mít vítěze.', true);
        return;
    }
    match.homePenaltyScore = homeScore;
    match.awayPenaltyScore = awayScore;
    state.unsavedChangesGuard = true;
    openMatchProtocol(matchId);
    switchFISTab('penalty');
}

export function renderStaffList(match, side, canEdit = true) {
    const staffList = side === 'home' ? match.homeStaff : match.awayStaff;

    if (!staffList || staffList.length === 0) {
        return `<div class="text-gray-400 italic text-center p-2">Žádní členové realizačního týmu.</div>`;
    }

    return staffList.map(s => `
        <div class="p-2 bg-[#0e1a4f] border border-[#1e307d] rounded flex justify-between items-center gap-2">
            <div>
                <span class="font-bold text-white block">${escapeTeamName(s.robloxNick)} <span class="text-gray-400 font-normal">(${escapeTeamName(s.discordNick)})</span></span>
                <div class="mt-1 flex flex-wrap items-center gap-2">
                    <span class="text-[10px] bg-[#aefb12]/20 text-[#aefb12] font-bold px-1.5 py-0.5 rounded">${escapeTeamName(s.role)}</span>
                    <label class="inline-flex items-center gap-1.5 text-[10px] font-bold ${s.isTeamLeader ? 'text-amber-300' : 'text-gray-400'} ${canEdit && !match.isLocked ? 'cursor-pointer hover:text-amber-200' : 'opacity-70'}">
                        <input type="checkbox" ${s.isTeamLeader ? 'checked' : ''} ${!canEdit || match.isLocked ? 'disabled' : ''} onchange="toggleStaffTeamLeader(${match.id}, '${side}', ${s.id}, this.checked)" class="accent-amber-400 w-3.5 h-3.5">
                        <span>Vedoucí týmu</span>
                    </label>
                </div>
            </div>
            ${canEdit && !match.isLocked ? `
            <button onclick="removeStaffMemberWithConfirm(${match.id}, '${side}',${s.id})" class="text-[#f33332] hover:text-red-400 p-1">
                <i class="fa-solid fa-trash"></i>
            </button>` : ''}
        </div>
    `).join('');
}

export function openAddPlayerToRosterModal(matchId, side) {
    state.activeRosterMatchId = matchId;
    state.activeRosterSide = side;

    const match = matchesData.find(m => m.id === matchId);
    if (!match) return;

    if (!canEditTeam(match, side === 'home' ? match.homeTeamId : match.awayTeamId)) {
        showToast("Nemáte oprávnění upravovat soupisku soupeře!", true);
        return;
    }

    const roster = side === 'home' ? match.homeRoster : match.awayRoster;
    if (roster.length >= 10) {
        showToast("Na soupisce může být maximálně 10 hráčů.", true);
        return;
    }

    const teamId = side === 'home' ? match.homeTeamId : match.awayTeamId;
    const team = teamsData.find(t => t.id === teamId);
    const teamPlayers = playersData.filter(p => !p.isArchived && p.teamId === teamId);

    const activeIds = roster.map(r => r.playerId);
    const available = teamPlayers.filter(p => !activeIds.includes(p.id));

    let listHtml = '';
    if (available.length === 0) {
        listHtml = `<div class="p-3 text-center text-gray-400">Všichni dostupní hráči jsou již v sestavě.</div>`;
    } else {
        listHtml = available.map(p => `
            <div class="p-2.5 bg-[#13236b] hover:bg-[#1e307d] rounded-xl border border-[#1e307d] flex justify-between items-center transition">
                <div>
                    <button type="button" onclick="openPlayerCard(${p.id})" class="font-bold text-white hover:underline">${escapeTeamName(p.robloxNick)}</button>
                    <span class="text-[10px] text-gray-400 block">${escapeTeamName(p.discordNick)}</span>
                    ${isPlayerSuspended(p.id) ? '<span class="text-[9px] text-amber-400 font-bold block">Upozornění: Hráč má aktivní stopku</span>' : ''}
                </div>
                <button type="button" onclick="addPlayerToRoster(${p.id})" class="px-2 py-0.5 bg-[#aefb12]/20 text-[#aefb12] hover:bg-[#aefb12] hover:text-[#13236b] transition rounded font-bold text-[10px]">+ Přidat</button>
            </div>
        `).join('');
    }

    const modal = document.getElementById('modal-add-roster-player');
    if (!modal) {
        showToast('Okno pro výběr hráče se nepodařilo otevřít.', true);
        return;
    }

    modal.innerHTML = `
        <div class="flex justify-between items-center border-b border-[#1e307d] pb-3">
            <h3 class="font-bold text-lg text-[#aefb12]" id="roster-picker-title">Přidat Hráče — ${escapeTeamName(getTeamShortName(team))}</h3>
            <button type="button" onclick="closeSpecificModal('modal-add-roster-player')" class="text-gray-400 hover:text-white"><i class="fa-solid fa-xmark"></i></button>
        </div>
        <div id="roster-picker-list" class="mt-4 space-y-2 max-h-[70vh] overflow-y-auto text-xs">${listHtml}</div>
    `;
    openModal('modal-add-roster-player');
}

function isPlayerSuspended(playerId) {
    return suspensionsData.some(suspension => {
        if (suspension.playerId !== playerId) return false;
        if (suspension.type === 'Match_Count') return (suspension.remainingMatches ?? suspension.matchesLeft ?? 0) > 0;
        return suspension.type === 'Time_Period' && suspension.untilDate && new Date(suspension.untilDate) > new Date();
    });
}

export function addPlayerToRoster(playerId) {
    const match = matchesData.find(m => m.id === state.activeRosterMatchId);
    if (!match) return;

    const roster = state.activeRosterSide === 'home' ? match.homeRoster : match.awayRoster;
    if (roster.length >= 10) {
        showToast("Na soupisce může být maximálně 10 hráčů.", true);
        closeSpecificModal('modal-add-roster-player');
        return;
    }

    if (isPlayerSuspended(playerId)) {
        showToast("Upozornění: Přidáváte hráče, který má aktivní stopku.", true);
    }

    const isFirst = roster.length === 0;
    const isGK = isFirst;
    const isStarter = roster.length < 5;

    roster.push({
        playerId: playerId,
        jersey: isGK ? 1 : (roster.length + 2),
        isStarter: isStarter,
        isGK: isGK
    });

    state.unsavedChangesGuard = true;
    showToast("Hráč přidán do zápasové sestavy.");
    
    // Obnoví protokol a znovu načte překryvné okno (pokud není plná soupiska)
    openMatchProtocol(state.activeRosterMatchId);
    if (roster.length >= 10) {
        closeSpecificModal('modal-add-roster-player');
    } else {
        openAddPlayerToRosterModal(state.activeRosterMatchId, state.activeRosterSide);
    }
}

export function removePlayerFromRosterWithConfirm(matchId, side, playerId) {
    const player = playersData.find(p => p.id === playerId);
    const pName = player ? player.robloxNick : 'Hráče';
    const match = matchesData.find(item => item.id === matchId);
    if (!match) return;

    const roster = side === 'home' ? match.homeRoster : match.awayRoster;
    const idx = roster.findIndex(item => item.playerId === playerId);
    if (idx === -1) return;
    roster.splice(idx, 1);
    state.unsavedChangesGuard = true;
    logDKAction("ODEBRÁNÍ_HRÁČE", pName, 'Odebrán ze sestavy.');
    showToast(`Hráč ${pName} byl odebrán. Změnu potvrďte uložením zápisu.`, false, true);
    openMatchProtocol(matchId);
}

export function openAddStaffModal(matchId, side) {
    state.activeRosterMatchId = matchId;
    state.activeStaffTeamSide = side;

    const match = matchesData.find(m => m.id === matchId);
    if (!match) return;

    const targetTeamId = side === 'home' ? match.homeTeamId : match.awayTeamId;
    if (!canEditTeam(match, targetTeamId)) {
        showToast("Nemáte oprávnění upravovat realizační tým soupeře!", true);
        return;
    }

    const staffList = side === 'home' ? match.homeStaff : match.awayStaff;
    const roster = side === 'home' ? match.homeRoster : match.awayRoster;
    const rosterPlayerIds = new Set(roster.map(r => r.playerId));
    const isAlreadyInStaff = (robloxNick, discordNick) => staffList.some(s =>
        String(s.robloxNick || '').trim().toLowerCase() === String(robloxNick || '').trim().toLowerCase() &&
        String(s.discordNick || '').trim().toLowerCase() === String(discordNick || '').trim().toLowerCase()
    );

    const availableTrainers = trainersData.filter(t =>
        Number(t.teamId) === Number(targetTeamId) && !isAlreadyInStaff(t.robloxNick, t.discordNick)
    );
    const availablePlayers = playersData.filter(p =>
        !p.isArchived &&
        Number(p.teamId) === Number(targetTeamId) &&
        !rosterPlayerIds.has(p.id) &&
        !isAlreadyInStaff(p.robloxNick, p.discordNick)
    );

    const memberSelect = document.getElementById('staff-member-select');
    const groupsHtml = [];
    if (availableTrainers.length > 0) {
        groupsHtml.push(`
            <optgroup label="Členové realizačního týmu">
                ${availableTrainers.map(t => `<option value="trainer:${t.id}">${escapeTeamName(t.robloxNick)} (${escapeTeamName(t.discordNick)}) — ${{ Owner: 'Majitel', Manager: 'Manažer' }[t.role] || 'Manažer'}</option>`).join('')}
            </optgroup>
        `);
    }
    if (availablePlayers.length > 0) {
        groupsHtml.push(`
            <optgroup label="Hráči mimo sestavu">
                ${availablePlayers.map(p => `<option value="player:${p.id}">${escapeTeamName(p.robloxNick)} (${escapeTeamName(p.discordNick)})</option>`).join('')}
            </optgroup>
        `);
    }
    memberSelect.innerHTML = groupsHtml.length > 0
        ? groupsHtml.join('')
        : '<option value="">Žádní dostupní členové ani hráči mimo sestavu</option>';

    const leaderCheckbox = document.getElementById('staff-leader-checkbox');
    if (leaderCheckbox) leaderCheckbox.checked = false;

    openModal('modal-add-staff-member');
}

export function submitStaffMember() {
    const selectedVal = document.getElementById('staff-member-select').value;
    const role = document.getElementById('staff-role-select').value;
    const isTeamLeader = Boolean(document.getElementById('staff-leader-checkbox')?.checked);

    if (!selectedVal) {
        showToast("Vyberte prosím člena realizačního týmu nebo hráče!", true);
        return;
    }

    const [sourceType, sourceIdRaw] = selectedVal.split(':');
    const sourceId = Number(sourceIdRaw);
    const selectedPerson = sourceType === 'trainer'
        ? trainersData.find(t => t.id === sourceId)
        : sourceType === 'player'
            ? playersData.find(p => p.id === sourceId)
            : null;

    if (!selectedPerson) {
        showToast("Vybraný člen nebyl nalezen!", true);
        return;
    }

    const match = matchesData.find(m => m.id === state.activeRosterMatchId);
    if (!match) return;

    const staffList = state.activeStaffTeamSide === 'home' ? match.homeStaff : match.awayStaff;

    if (staffList.length >= 5) {
        showToast("Upozornění: Realizační tým má více než 5 členů.", true);
    }

    const mainCoachCount = staffList.filter(s => s.role === 'Hlavní trenér').length;
    if (role === 'Hlavní trenér' && mainCoachCount >= 1) {
        showToast("Upozornění: V realizačním týmu je již registrován Hlavní trenér.", true);
    }

    if (isTeamLeader) {
        staffList.forEach(s => {
            s.isTeamLeader = false;
        });
    }

    staffList.push({
        id: Date.now(),
        robloxNick: selectedPerson.robloxNick,
        discordNick: selectedPerson.discordNick,
        role: role,
        isTeamLeader: isTeamLeader
    });

    state.unsavedChangesGuard = true;
    showToast(`Člen realizačního týmu (${role}${isTeamLeader ? ', Vedoucí týmu' : ''}) přidán!`);
    closeSpecificModal('modal-add-staff-member');
    openMatchProtocol(state.activeRosterMatchId);
}

export function toggleStaffTeamLeader(matchId, side, staffId, isChecked) {
    const match = matchesData.find(m => m.id === matchId);
    if (!match || match.isLocked) return;

    const targetTeamId = side === 'home' ? match.homeTeamId : match.awayTeamId;
    if (!canEditTeam(match, targetTeamId)) {
        showToast("Nemáte oprávnění upravovat realizační tým soupeře!", true);
        return;
    }

    const staffList = side === 'home' ? match.homeStaff : match.awayStaff;
    const target = staffList.find(s => s.id === staffId);
    if (!target) return;

    if (isChecked) {
        staffList.forEach(s => {
            s.isTeamLeader = s.id === staffId;
        });
    } else {
        target.isTeamLeader = false;
    }

    state.unsavedChangesGuard = true;
    openMatchProtocol(matchId);
}

export function removeStaffMemberWithConfirm(matchId, side, staffId) {
    const match = matchesData.find(m => m.id === matchId);
    if (!match) return;

    const staffList = side === 'home' ? match.homeStaff : match.awayStaff;
    const member = staffList.find(s => s.id === staffId);
    const memberName = member ? member.robloxNick : 'Člena';

    openConfirmModal("Odebrat Člena Realizačního Týmu?", `Opravdu chcete odebrat člena realizačního týmu ${memberName}?`, () => {
        const idx = staffList.findIndex(s => s.id === staffId);
        if (idx !== -1) {
            staffList.splice(idx, 1);
            state.unsavedChangesGuard = true;
            logDKAction("ODEBRÁNÍ_STAFFU", memberName, `Člen týmu odebrán.`);
            showToast("Člen realizačního týmu odebrán.");
        }
        openMatchProtocol(matchId);
    }, false);
}

function changeGoalScore(match, event, change) {
    const scoreKey = event.teamSide === 'away' ? 'awayScore' : 'homeScore';
    match[scoreKey] = Math.max(0, (Number(match[scoreKey]) || 0) + change);
}

// Odebrání gólu: buď se smaže úplně, nebo zůstane v zápisu jako neuznaný po VAR (do skóre a statistik se nepočítá).
function openGoalRemovalDialog(matchId, eventId) {
    document.getElementById('goal-removal-overlay')?.remove();
    const overlay = document.createElement('div');
    overlay.id = 'goal-removal-overlay';
    overlay.className = 'fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-black/85 p-4 backdrop-blur-md';
    overlay.innerHTML = `
        <div role="dialog" aria-modal="true" aria-labelledby="goal-removal-title" class="my-auto w-full max-w-md space-y-4 rounded-2xl border border-[#1e307d] bg-[#0e1a4f] p-6 text-xs text-gray-300 shadow-2xl">
            <h3 id="goal-removal-title" class="text-lg font-black text-white">Odebrat gól</h3>
            <p>Chcete gól úplně smazat, nebo ho neuznal VAR? Neuznaný gól zůstane v zápisu i v souhrnu utkání, ale nepočítá se do skóre ani statistik.</p>
            <label class="block font-bold">Důvod neuznání (volitelné)
                <input type="text" data-goal-reason maxlength="200" placeholder="Např. ofsajd, faul před gólem" class="mt-1 w-full rounded border border-[#1e307d] bg-[#13236b] p-2 font-normal text-white">
            </label>
            <div class="flex flex-wrap justify-end gap-2 pt-2">
                <button type="button" data-goal-action="cancel" class="rounded-xl border border-[#1e307d] bg-[#13236b] px-4 py-2 font-bold hover:bg-[#1e307d]">Zrušit</button>
                <button type="button" data-goal-action="delete" class="rounded-xl bg-[#f33332] px-4 py-2 font-black text-white hover:bg-opacity-90">Smazat gól</button>
                <button type="button" data-goal-action="var" class="rounded-xl bg-[#aefb12] px-4 py-2 font-black text-[#13236b] hover:bg-opacity-90">Neuznán po VAR</button>
            </div>
        </div>`;
    overlay.addEventListener('click', event => {
        const action = event.target.closest('[data-goal-action]')?.dataset.goalAction;
        if (!action) return;
        const reason = overlay.querySelector('[data-goal-reason]').value.trim();
        overlay.remove();
        if (action === 'delete') removeMatchEvent(matchId, eventId);
        if (action === 'var') disallowGoal(matchId, eventId, reason);
    });
    document.body.appendChild(overlay);
}

function disallowGoal(matchId, eventId, reason) {
    const match = matchesData.find(m => m.id === matchId);
    const goal = match?.events.find(event => event.id === eventId && event.type === 'Goal');
    if (!goal) return;
    goal.type = 'Disallowed_Goal';
    goal.varReason = reason;
    changeGoalScore(match, goal, -1);
    state.unsavedChangesGuard = true;
    showToast('Gól byl označen jako neuznaný po VAR.');
    openMatchProtocol(matchId);
    switchFISTab('branky');
}

export function restoreDisallowedGoal(matchId, eventId) {
    const match = matchesData.find(m => m.id === matchId);
    const goal = match?.events.find(event => event.id === eventId && event.type === 'Disallowed_Goal');
    if (!goal) return;
    goal.type = 'Goal';
    delete goal.varReason;
    changeGoalScore(match, goal, 1);
    state.unsavedChangesGuard = true;
    showToast('Rozhodnutí VAR bylo zrušeno, gól znovu platí.');
    openMatchProtocol(matchId);
    switchFISTab('branky');
}

export function deleteMatchEvent(matchId, eventId) {
    const event = matchesData.find(m => m.id === matchId)?.events.find(item => item.id === eventId);
    if (event?.type === 'Goal') {
        openGoalRemovalDialog(matchId, eventId);
        return;
    }
    openConfirmModal("Smazat Událost Utkání?", "Opravdu chcete tuto událost smazat z protokolu?",
        () => removeMatchEvent(matchId, eventId), false);
}

function removeMatchEvent(matchId, eventId) {
    const match = matchesData.find(m => m.id === matchId);
    if (!match) return;

    const idx = match.events.findIndex(e => e.id === eventId);
    if (idx !== -1) {
        const deletedEvent = match.events[idx];
        if (deletedEvent.type === 'Goal') {
            changeGoalScore(match, deletedEvent, -1);
        } else if (deletedEvent.type === 'Penalty_Kick' && deletedEvent.scored) {
            const scoreKey = deletedEvent.teamSide === 'away' ? 'awayPenaltyScore' : 'homePenaltyScore';
            match[scoreKey] = Math.max(0, (Number(match[scoreKey]) || 0) - 1);
            if (match.periodChecks?.penaltiesEnded &&
                Number(match.homePenaltyScore) === Number(match.awayPenaltyScore)) {
                match.periodChecks.penaltiesEnded = false;
                match.status = 'In_Progress';
            }
        }
        match.events.splice(idx, 1);
        state.unsavedChangesGuard = true;
        logDKAction("SMAZÁNÍ_UDÁLOSTI", `Zápas #${matchId}`, `Událost smazána z protokolu.`);
        showToast("Událost smazána z protokolu.");
        openMatchProtocol(matchId);
    }
}

export function updateMatchChecks(matchId) {
    const match = matchesData.find(m => m.id === matchId);
    if (!match) return;

    const readCheck = (id, fallback = false) => document.getElementById(id)?.checked ?? fallback;
    match.checks = {
        ...match.checks,
        fansIssue: readCheck('check-fans', match.checks.fansIssue),
        systemIssue: readCheck('check-system', match.checks.systemIssue),
        playersIssue: readCheck('check-players', match.checks.playersIssue),
        staffIssue: readCheck('check-staff', match.checks.staffIssue),
        homeStaffReviewed: readCheck('check-home-staff-review', match.checks.homeStaffReviewed),
        awayStaffReviewed: readCheck('check-away-staff-review', match.checks.awayStaffReviewed)
    };
    const lockBtn = document.getElementById('btn-lock-match');
    if (lockBtn) {
        lockBtn.disabled = !match.isReady || !match.checks.homeStaffReviewed || !match.checks.awayStaffReviewed ||
            match.isLocked || !canOfficiate(match);
    }
    state.unsavedChangesGuard = true;
}

export function switchFISTab(fisTabId, { updateHistory = true } = {}) {
    if (fisTabId === 'penalty') fisTabId = 'hraci-casti';
    state.activeFISTab = fisTabId;
    ['sestavy', 'realizacni', 'hraci-casti', 'stridani', 'branky', 'vylouceni', 'online', 'rozhodci', 'kontrola', 'delegat'].forEach(t => {
        const sec = document.getElementById(`fis-sec-${t}`);
        const btn = document.getElementById(`fistab-${t}`);
        if (sec) sec.classList.add('hidden');
        if (btn) btn.classList.remove('active');
    });

    const targetSec = document.getElementById(`fis-sec-${fisTabId}`);
    const targetBtn = document.getElementById(`fistab-${fisTabId}`);
    if (targetSec) targetSec.classList.remove('hidden');
    if (targetBtn) targetBtn.classList.add('active');

    const matchId = state.matchProtocolSnapshotId;
    const slug = fisTabSlugs[fisTabId];
    if (matchId !== null && matchId !== undefined && slug && !document.getElementById('modal-match-protocol')?.classList.contains('hidden')) {
        const path = `${protocolBase()}/${encodeURIComponent(matchId)}/${slug}`;
        if (window.location.pathname !== path) {
            const historyState = { ...(window.history.state || {}), cvflMatchId: matchId };
            if (updateHistory) window.history.pushState(historyState, '', path);
            else window.history.replaceState(historyState, '', path);
        }
    }
}

// ==================== INTERAKTIVNÍ BRANKY (DOMÁCÍ / HOSTÉ) ====================

export function openGoalForm(matchId, side) {
    state.activeGoalMatchId = matchId;
    state.activeGoalSide = side;
    state.activeGoalType = 'Regular';
    renderGoalForm(matchId, side, 'Regular');
}

export function closeGoalForm() {
    const wrapper = document.getElementById('goal-form-wrapper');
    if (wrapper) {
        wrapper.innerHTML = '';
        wrapper.classList.add('hidden');
    }
}

export function onGoalTypeChange(matchId, side, goalType) {
    state.activeGoalType = goalType;
    // Překreslení formuláře nesmí smazat už vyplněný čas.
    const timeStr = document.getElementById('goal-time-input')?.value;
    renderGoalForm(matchId, side, goalType);
    const timeInput = document.getElementById('goal-time-input');
    if (timeInput && timeStr) {
        timeInput.value = timeStr;
        onGoalTimeChange(matchId, side);
    }
}

export function renderGoalForm(matchId, side, goalType = 'Regular') {
    const wrapper = document.getElementById('goal-form-wrapper');
    if (!wrapper) return;

    const match = matchesData.find(m => m.id === matchId);
    if (!match) return;

    const home = teamsData.find(t => t.id === match.homeTeamId);
    const away = teamsData.find(t => t.id === match.awayTeamId);
    const scoringTeamName = getTeamShortName(side === 'home' ? home : away) || (side === 'home' ? 'Domácí' : 'Hosté');
    const opposingSide = side === 'home' ? 'away' : 'home';
    const opposingTeamName = getTeamShortName(opposingSide === 'home' ? home : away) || (opposingSide === 'home' ? 'Domácí' : 'Hosté');

    const scorerTeamSide = goalType === 'Own' ? opposingSide : side;
    const scorerRoster = scorerTeamSide === 'home' ? match.homeRoster : match.awayRoster;
    const activeScorers = getPlayersOnFieldAtTime(match, scorerTeamSide, '00:00');
    const scorerOptions = scorerRoster.filter(r => activeScorers.has(r.playerId)).map(r => {
        const p = playersData.find(pl => pl.id === r.playerId);
        return `<option value="${r.playerId}">#${r.jersey} ${escapeTeamName(p ? p.robloxNick : 'Hráč')} ${r.isStarter ? '(Základ)' : ''}</option>`;
    }).join('') || '<option value="">(Na hřišti není žádný hráč)</option>';

    const assistRoster = side === 'home' ? match.homeRoster : match.awayRoster;
    const activeAssists = getPlayersOnFieldAtTime(match, side, '00:00');
    const assistOptions = `<option value="">Bez asistence</option>` + assistRoster.filter(r => activeAssists.has(r.playerId)).map(r => {
        const p = playersData.find(pl => pl.id === r.playerId);
        return `<option value="${r.playerId}">#${r.jersey} ${escapeTeamName(p ? p.robloxNick : 'Hráč')}</option>`;
    }).join('');

    wrapper.classList.remove('hidden');
    wrapper.innerHTML = `
        <div class="p-4 bg-[#0e1a4f] rounded-xl border border-[#aefb12]/40 shadow-xl space-y-3 my-2 text-xs">
            <div class="flex justify-between items-center border-b border-[#1e307d] pb-2">
                <span class="font-bold text-white flex items-center gap-2">
                    <i class="fa-solid fa-futbol text-[#aefb12]"></i> Záznam Gólu — <span class="${side === 'home' ? 'text-[#aefb12]' : 'text-[#05fda3]'} font-black">${escapeTeamName(scoringTeamName)}</span>
                </span>
                <button type="button" onclick="closeGoalForm()" class="text-gray-400 hover:text-white"><i class="fa-solid fa-xmark"></i></button>
            </div>

            <div class="grid grid-cols-1 md:grid-cols-4 gap-3">
                <!-- ČAS -->
                <div>
                    <label class="block text-gray-400 mb-1">Čas (00:00):</label>
                    <input type="text" id="goal-time-input" placeholder="00:00" value="00:00" maxlength="5" oninput="onGoalTimeChange(${matchId}, '${side}')" class="w-full bg-[#13236b] border border-[#1e307d] rounded p-2 text-white font-mono font-bold text-center">
                </div>

                <!-- TYP GÓLU -->
                <div>
                    <label class="block text-gray-400 mb-1">Typ gólu:</label>
                    <select id="goal-type-select" onchange="onGoalTypeChange(${matchId}, '${side}', this.value)" class="w-full bg-[#13236b] border border-[#1e307d] rounded p-2 text-white font-bold">
                        <option value="Regular" ${goalType === 'Regular' ? 'selected' : ''}>Běžný gól</option>
                        <option value="Own" ${goalType === 'Own' ? 'selected' : ''}>Vlastní gól</option>
                        <option value="Penalty" ${goalType === 'Penalty' ? 'selected' : ''}>Penalta</option>
                    </select>
                </div>

                <!-- STŘELEC -->
                <div>
                    <label class="block text-gray-400 mb-1">
                        Střelec ${goalType === 'Own' ? `<span class="text-purple-400 font-bold">(${escapeTeamName(opposingTeamName)})</span>` : `(${escapeTeamName(scoringTeamName)})`}:
                    </label>
                    <select id="goal-scorer-select" class="w-full bg-[#13236b] border border-[#1e307d] rounded p-2 text-white font-bold">
                        ${scorerOptions}
                    </select>
                </div>

                <!-- ASISTENCE (POUZE PRO BĚŽNÝ GÓL) -->
                <div id="goal-assist-container" class="${goalType === 'Regular' ? '' : 'hidden'}">
                    <label class="block text-gray-400 mb-1">Asistence (${escapeTeamName(scoringTeamName)}):</label>
                    <select id="goal-assist-select" class="w-full bg-[#13236b] border border-[#1e307d] rounded p-2 text-white font-bold">
                        ${assistOptions}
                    </select>
                </div>

                <!-- VÝSLEDEK (POUZE PRO PENALTU) -->
                ${goalType === 'Penalty' ? `
                <fieldset>
                    <legend class="mb-1 block text-gray-400">Výsledek penalty:</legend>
                    <div class="flex flex-wrap gap-x-4 gap-y-2 py-2 font-bold text-white">
                        <label class="flex cursor-pointer items-center gap-2"><input type="radio" name="goal-penalty-result" value="scored" class="accent-[#aefb12]">Proměněna</label>
                        <label class="flex cursor-pointer items-center gap-2"><input type="radio" name="goal-penalty-result" value="missed" class="accent-[#f33332]">Neproměněna</label>
                    </div>
                </fieldset>` : ''}
            </div>

            <div class="flex justify-end gap-2 pt-2 border-t border-[#1e307d]">
                <button type="button" onclick="closeGoalForm()" class="px-3 py-1.5 bg-gray-700 hover:bg-gray-600 text-gray-300 font-bold rounded-lg transition">Zrušit</button>
                <button type="button" onclick="submitGoal(${matchId}, '${side}')" class="px-4 py-1.5 bg-[#aefb12] hover:bg-opacity-90 text-[#13236b] font-black rounded-lg shadow transition">
                    <i class="fa-solid fa-check mr-1"></i> ${goalType === 'Penalty' ? 'Přidat Penaltu' : 'Přidat Gól'}
                </button>
            </div>
        </div>
    `;
}

export function submitGoal(matchId, side) {
    const timeEl = document.getElementById('goal-time-input');
    const typeEl = document.getElementById('goal-type-select');
    const scorerEl = document.getElementById('goal-scorer-select');
    const assistEl = document.getElementById('goal-assist-select');

    if (!timeEl || !typeEl || !scorerEl) return;

    let timeStr = timeEl.value.trim();
    if (!timeStr) timeStr = "00:00";
    if (!/^\d{1,2}:\d{2}$/.test(timeStr)) {
        showToast("Čas musí být ve formátu 00:00 (např. 12:30 nebo 05:00)!", true);
        return;
    }

    const scorerId = parseInt(scorerEl.value);
    if (isNaN(scorerId)) {
        showToast("Vyberte prosím střelce branky!", true);
        return;
    }

    const goalType = typeEl.value; // 'Regular', 'Own', 'Penalty'
    const penaltyResult = document.querySelector('input[name="goal-penalty-result"]:checked')?.value;
    if (goalType === 'Penalty' && !penaltyResult) {
        showToast('Označte, zda byla penalta proměněna, nebo neproměněna.', true);
        return;
    }
    const isMissedPenalty = goalType === 'Penalty' && penaltyResult === 'missed';
    let assistId = null;
    if (goalType === 'Regular' && assistEl && assistEl.value) {
        assistId = parseInt(assistEl.value) || null;
        if (assistId === scorerId) {
            showToast("Střelec branky nemůže zároveň sám sobě asistovat!", true);
            return;
        }
    }

    const match = matchesData.find(m => m.id === matchId);
    if (!match) return;

    const scorerSide = goalType === 'Own' ? (side === 'home' ? 'away' : 'home') : side;
    if (!getPlayersOnFieldAtTime(match, scorerSide, timeStr).has(scorerId)) {
        showToast('Střelcem může být pouze hráč, který byl v daném čase na hřišti.', true);
        return;
    }

    if (!isMissedPenalty) changeGoalScore(match, { teamSide: side }, 1);

    const [min, sec] = timeStr.split(':').map(n => parseInt(n) || 0);

    match.events.push({
        id: Date.now(),
        type: isMissedPenalty ? 'Missed_Penalty' : 'Goal',
        goalType: goalType,
        teamSide: side,
        timeStr: timeStr,
        minute: min,
        second: sec,
        playerId: scorerId,
        secondaryPlayerId: assistId
    });

    state.unsavedChangesGuard = true;
    showToast(isMissedPenalty
        ? 'Neproměněná penalta byla zaznamenána.'
        : `Gól pro ${side === 'home' ? 'domácí' : 'hosty'} byl úspěšně zaznamenán!`);
    openMatchProtocol(matchId);
    switchFISTab('branky');
}

// ==================== INTERAKTIVNÍ KARTY ====================

export function openCardForm(matchId) {
    state.activeCardMatchId = matchId;
    renderCardForm(matchId, 'home');
}

export function closeCardForm() {
    const wrapper = document.getElementById('card-form-wrapper');
    if (wrapper) {
        wrapper.innerHTML = '';
        wrapper.classList.add('hidden');
    }
}

export function onCardTeamChange(matchId, side) {
    renderCardForm(matchId, side);
}

export function onCardTimeChange(matchId) {
    const match = matchesData.find(item => item.id === matchId);
    const side = document.getElementById('card-team-select')?.value || 'home';
    const timeStr = document.getElementById('card-time-input')?.value || '00:00';
    const personSelect = document.getElementById('card-person-select');
    if (!match || !personSelect) return;
    const activePlayers = getPlayersOnFieldAtTime(match, side, timeStr);
    const roster = side === 'home' ? match.homeRoster : match.awayRoster;
    Array.from(personSelect.options).forEach(option => {
        if (!option.value.startsWith('player_')) return;
        const playerId = Number.parseInt(option.value.slice('player_'.length), 10);
        const rosterItem = roster.find(item => item.playerId === playerId);
        const player = playersData.find(item => item.id === playerId);
        option.textContent = `#${rosterItem?.jersey ?? ''} ${player?.robloxNick || 'Hráč'}${activePlayers.has(playerId) ? '' : ' (mimo hřiště)'}`;
    });
}

export function renderCardForm(matchId, side = 'home', timeStr = '00:00') {
    const wrapper = document.getElementById('card-form-wrapper');
    if (!wrapper) return;

    const match = matchesData.find(m => m.id === matchId);
    if (!match) return;

    const home = teamsData.find(t => t.id === match.homeTeamId);
    const away = teamsData.find(t => t.id === match.awayTeamId);

    const roster = side === 'home' ? match.homeRoster : match.awayRoster;
    const staff = side === 'home' ? match.homeStaff : match.awayStaff;

    const activePlayers = getPlayersOnFieldAtTime(match, side, timeStr);
    const playerOptions = roster.map(r => {
        const p = playersData.find(pl => pl.id === r.playerId);
        return `<option value="player_${r.playerId}">#${r.jersey} ${p ? p.robloxNick : 'Hráč'}${activePlayers.has(r.playerId) ? '' : ' (mimo hřiště)'}</option>`;
    }).join('');

    const staffOptions = staff.map(s => {
        return `<option value="staff_${s.id}">${escapeTeamName(s.robloxNick)} (RT)</option>`;
    }).join('');

    wrapper.classList.remove('hidden');
    wrapper.innerHTML = `
        <div class="p-4 bg-[#0e1a4f] rounded-xl border border-amber-500/40 shadow-xl space-y-3 my-2 text-xs">
            <div class="flex justify-between items-center border-b border-[#1e307d] pb-2">
                <span class="font-bold text-white flex items-center gap-2">
                    <i class="fa-solid fa-square text-amber-400"></i> Udělit Kartu (Hráč nebo Realizační Tým)
                </span>
                <button type="button" onclick="closeCardForm()" class="text-gray-400 hover:text-white"><i class="fa-solid fa-xmark"></i></button>
            </div>

            <div class="grid grid-cols-1 md:grid-cols-5 gap-3">
                <!-- 1. TÝM -->
                <div>
                    <label class="block text-gray-400 mb-1">1. Tým:</label>
                    <select id="card-team-select" onchange="onCardTeamChange(${matchId}, this.value)" class="w-full bg-[#13236b] border border-[#1e307d] rounded p-2 text-white font-bold">
                        <option value="home" ${side === 'home' ? 'selected' : ''}>Domácí (${escapeTeamName(getTeamShortName(home))})</option>
                        <option value="away" ${side === 'away' ? 'selected' : ''}>Hosté (${escapeTeamName(getTeamShortName(away))})</option>
                    </select>
                </div>

                <!-- 2. OSOBA (HRÁČ NEBO REALIZAČNÍ TÝM) -->
                <div>
                    <label class="block text-gray-400 mb-1">2. Osoba:</label>
                    <select id="card-person-select" class="w-full bg-[#13236b] border border-[#1e307d] rounded p-2 text-white font-bold">
                        ${playerOptions ? `<optgroup label="Hráči na soupisce">${playerOptions}</optgroup>` : ''}
                        ${staffOptions ? `<optgroup label="Realizační tým">${staffOptions}</optgroup>` : ''}
                        ${!playerOptions ? '<option value="" disabled selected>Žádná osoba na soupisce</option>' : ''}
                    </select>
                </div>

                <!-- 3. DRUH KARTY -->
                <div>
                    <label class="block text-gray-400 mb-1">3. Druh karty:</label>
                    <select id="card-kind-select" class="w-full bg-[#13236b] border border-[#1e307d] rounded p-2 text-white font-bold">
                        <option value="Yellow">Žlutá karta</option>
                        <option value="Second_Yellow">Druhá žlutá karta</option>
                        <option value="Red">Červená karta</option>
                    </select>
                </div>

                <!-- 4. DŮVOD -->
                <div>
                    <label class="block text-gray-400 mb-1">4. Důvod:</label>
                    <input type="text" id="card-reason-input" placeholder="např. Surová hra, Protesty" class="w-full bg-[#13236b] border border-[#1e307d] rounded p-2 text-white">
                </div>

                <!-- 5. ČAS -->
                <div>
                    <label class="block text-gray-400 mb-1">5. Čas (00:00):</label>
                    <input type="text" id="card-time-input" placeholder="00:00" value="${timeStr && timeStr !== '00:00' ? escapeTeamName(timeStr) : ''}" maxlength="5" oninput="onCardTimeChange(${matchId})" class="w-full bg-[#13236b] border border-[#1e307d] rounded p-2 text-white font-mono font-bold text-center">
                </div>
            </div>

            <div class="flex justify-end gap-2 pt-2 border-t border-[#1e307d]">
                <button type="button" onclick="closeCardForm()" class="px-3 py-1.5 bg-gray-700 hover:bg-gray-600 text-gray-300 font-bold rounded-lg transition">Zrušit</button>
                <button type="button" onclick="submitCard(${matchId})" class="px-4 py-1.5 bg-[#f33332] hover:bg-red-600 text-white font-black rounded-lg shadow transition">
                    <i class="fa-solid fa-check mr-1"></i> Udělit Kartu
                </button>
            </div>
        </div>
    `;
}

export function submitCard(matchId) {
    const teamEl = document.getElementById('card-team-select');
    const personEl = document.getElementById('card-person-select');
    const kindEl = document.getElementById('card-kind-select');
    const reasonEl = document.getElementById('card-reason-input');
    const timeEl = document.getElementById('card-time-input');

    if (!teamEl || !personEl || !kindEl || !reasonEl || !timeEl) return;

    const personVal = personEl.value;
    if (!personVal) {
        showToast("Vyberte potrestanou osobu (hráče nebo člena realizačního týmu)!", true);
        return;
    }

    const reason = reasonEl.value.trim();
    if (!reason) {
        showToast("Zadejte prosím důvod udělení karty!", true);
        return;
    }

    let timeStr = timeEl.value.trim();
    if (!timeStr) timeStr = "00:00";
    if (!/^\d{1,2}:\d{2}$/.test(timeStr)) {
        showToast("Čas musí být ve formátu 00:00 (např. 14:20 nebo 08:00)!", true);
        return;
    }

    const match = matchesData.find(m => m.id === matchId);
    if (!match) return;

    const teamSide = teamEl.value;
    const cardKind = kindEl.value; // 'Yellow', 'Second_Yellow', 'Red'

    let targetType = 'player';
    let playerId = null;
    let staffId = null;
    let staffName = null;

    if (personVal.startsWith('staff_')) {
        targetType = 'staff';
        staffId = parseInt(personVal.replace('staff_', ''));
        const staffList = teamSide === 'home' ? match.homeStaff : match.awayStaff;
        const staffMember = staffList.find(s => s.id === staffId);
        staffName = staffMember ? `${staffMember.robloxNick} (${staffMember.role})` : 'Člen realizačního týmu';
    } else {
        playerId = parseInt(personVal.replace('player_', ''));
    }

    const cardTypeString = cardKind === 'Yellow' ? 'Yellow_Card' : (cardKind === 'Red' ? 'Red_Card' : 'Second_Yellow_Card');

    match.events.push({
        id: Date.now(),
        type: cardTypeString,
        cardKind: cardKind,
        targetType: targetType,
        teamSide: teamSide,
        playerId: playerId,
        staffId: staffId,
        staffName: staffName,
        reason: reason,
        timeStr: timeStr,
        minute: parseInt(timeStr.split(':')[0]) || 0
    });

    state.unsavedChangesGuard = true;
    showToast("Karta byla úspěšně zaznamenána!");
    openMatchProtocol(matchId);
    switchFISTab('vylouceni');
}

// ==================== ZAVŘENÍ PROTOKOLU S KONTROLOU NEULOŽENÝCH ZMĚN ====================

export function closeMatchProtocolWithCheck(matchId) {
    if (state.unsavedChangesGuard && !window.confirm(
        'Zápis obsahuje neuložené změny. Opravdu ho chcete zavřít bez uložení?'
    )) return;

    const matchIndex = matchesData.findIndex(item => item.id === matchId);
    if (state.unsavedChangesGuard && matchIndex !== -1 &&
        state.matchProtocolSnapshotId === matchId && state.matchProtocolSnapshot) {
        matchesData[matchIndex] = JSON.parse(JSON.stringify(state.matchProtocolSnapshot));
        showToast('Zápis byl opuštěn a neuložené změny byly zrušeny.');
    }
    state.unsavedChangesGuard = false;
    state.matchProtocolSnapshot = null;
    state.matchProtocolSnapshotId = null;
    closeSpecificModal('modal-match-protocol');
    window.switchTab(state.activeTab === 'club' ? 'club' : 'matches', { updateHistory: false });
}

export function closeMatchProtocolWithoutSave(matchId) {
    closeMatchProtocolWithCheck(matchId);
}

export function markUnsavedChanges() {
    state.unsavedChangesGuard = true;
}

// ==================== DŮVĚRNÉ HODNOCENÍ DELEGÁTA ====================

export function saveDelegateReview(matchId) {
    const match = matchesData.find(m => m.id === matchId);
    if (!match) return;

    const reviewEl = document.getElementById('delegate-review-text');
    const alertEl = document.getElementById('check-alert-ref-mgr');

    if (reviewEl) match.delegateReview = reviewEl.value;
    if (alertEl) match.delegateAlertRefMgr = alertEl.checked;

    state.unsavedChangesGuard = true;
    showToast("Hodnocení delegáta bylo zapsáno do rozpracovaného protokolu (uložte zápas).");
}

export async function saveMatchProtocol(matchId, { keepOpen = false } = {}) {
    // Než cokoliv uděláme, pro jistotu nasosáme nejnovější data z DOM prvků, pokud něco nebylo zachyceno onchangem
    updateMatchDetails(matchId);
    updateMatchChecks(matchId);

    const match = matchesData.find(m => m.id === matchId);
    if (!match) return false;

    // Ještě jednou si ověříme logiku statusu, aby byla dokonale propsaná
    const cupRequiresWinner = match.competition === 'MOL Cup' &&
        match.homeScore === match.awayScore &&
        !match.periodChecks.penaltiesEnded;
    if (match.periodChecks.penaltiesEnded) {
        match.status = 'Completed';
    } else if (match.periodChecks.penaltiesStarted) {
        match.status = 'In_Progress';
    } else if (match.periodChecks.et2Ended) {
        match.status = cupRequiresWinner ? 'In_Progress' : 'Completed';
    } else if (match.periodChecks.et2Started || match.periodChecks.et1Ended || match.periodChecks.et1Started) {
        match.status = 'In_Progress';
    } else if (match.periodChecks.h2Ended) {
        match.status = cupRequiresWinner ? 'In_Progress' : 'Completed';
    } else if (match.periodChecks.h1Started) {
        match.status = 'In_Progress';
    } else if (match.status !== 'Postponed') {
        match.status = 'Scheduled';
    }

    const homeCoach = match.homeStaff.filter(s => s.role === 'Hlavní trenér').length;
    const awayCoach = match.awayStaff.filter(s => s.role === 'Hlavní trenér').length;

    if (homeCoach === 0 || awayCoach === 0) {
        showToast("Upozornění: Některý z týmů nemá v realizačním týmu Hlavního trenéra.", true);
    }

    const homeGKs = match.homeRoster.filter(r => r.isGK).length;
    const awayGKs = match.awayRoster.filter(r => r.isGK).length;
    const homeStarters = match.homeRoster.filter(player => player.isStarter).length;
    const awayStarters = match.awayRoster.filter(player => player.isStarter).length;

    let rosterWarnings = [];

    // Kontrola domácích
    if (canEditTeam(match, match.homeTeamId)) {
        const homeName = getTeamShortName(teamsData.find(t => t.id === match.homeTeamId)) || 'Domácí';
        if (homeGKs !== 1) rosterWarnings.push(`${homeName}: má ${homeGKs} brankářů (požadován 1)`);
        if (homeStarters < 3 || homeStarters > 5) rosterWarnings.push(`${homeName}: má ${homeStarters} hráčů v základu (požadováno 3–5)`);
        if (match.homeRoster.length > 10) rosterWarnings.push(`${homeName}: má ${match.homeRoster.length} hráčů na soupisce (max 10)`);
    }

    // Kontrola hostů
    if (canEditTeam(match, match.awayTeamId)) {
        const awayName = getTeamShortName(teamsData.find(t => t.id === match.awayTeamId)) || 'Hosté';
        if (awayGKs !== 1) rosterWarnings.push(`${awayName}: má ${awayGKs} brankářů (požadován 1)`);
        if (awayStarters < 3 || awayStarters > 5) rosterWarnings.push(`${awayName}: má ${awayStarters} hráčů v základu (požadováno 3–5)`);
        if (match.awayRoster.length > 10) rosterWarnings.push(`${awayName}: má ${match.awayRoster.length} hráčů na soupisce (max 10)`);
    }

    if (rosterWarnings.length > 0) {
        showToast(`Upozornění k soupisce: ${rosterWarnings.join('; ')}`, true);
    }

    const reviewEl = document.getElementById('delegate-review-text');
    const alertEl = document.getElementById('check-alert-ref-mgr');
    if (reviewEl) match.delegateReview = reviewEl.value;
    if (alertEl) match.delegateAlertRefMgr = alertEl.checked;

    const wasReadyForReview = match.isReady;
    try {
        const savedMatch = await apiSaveMatch(match);
        if (typeof savedMatch.isReady === 'boolean') match.isReady = savedMatch.isReady;
        if (savedMatch.checks) match.checks = savedMatch.checks;
    } catch (error) {
        state.unsavedChangesGuard = true;
        showToast(`Zápis se nepodařilo uložit: ${error.message}`, true);
        return false;
    }

    if (wasReadyForReview && !match.isReady) {
        showToast('Změny byly uloženy. Zápis musí oba týmy znovu zkontrolovat.', false, true);
    }

    if (match.sendStatementToDK && match.punishmentStatement) {
        logDKAction("ODESLANÉ_VYJÁDŘENÍ", `Zápas #${matchId}`, `Zpráva k DK: ${match.punishmentStatement}`);
        showToast("Vyjádření k trestům bylo úspěšně odesláno k DK.");
    }

    state.unsavedChangesGuard = false;

    // Započtení stopky (-1 zápas) se provede pouze při prvním dokončení zápisu
    if (match.status === 'Completed' && !match.suspensionsDeducted) {
        for (const [teamId, roster] of [[match.homeTeamId, match.homeRoster], [match.awayTeamId, match.awayRoster]]) {
            const activePlayerIds = new Set(roster.map(item => item.playerId));
            suspensionsData.forEach(suspension => {
                if (suspension.teamId !== teamId || suspension.type !== 'Match_Count' ||
                    !activePlayerIds.has(suspension.playerId) || !suspension.isActive) return;
                suspension.remainingMatches = Math.max(0, (suspension.remainingMatches ?? suspension.matchesLeft ?? 0) - 1);
                suspension.matchesLeft = suspension.remainingMatches;
                if (suspension.remainingMatches === 0) suspension.isActive = false;
            });
        }
        match.suspensionsDeducted = true; // Bezpečnostní pojistka, aby se to odečetlo jen jednou
    }

    showToast("Zápas byl úspěšně zkontrolován a uložen.");
    if (keepOpen) {
        state.matchProtocolSnapshot = JSON.parse(JSON.stringify(match));
        state.matchProtocolSnapshotId = matchId;
        openMatchProtocol(matchId, { updateHistory: false });
        return true;
    }
    state.matchProtocolSnapshot = null;
    state.matchProtocolSnapshotId = null;
    closeSpecificModal('modal-match-protocol');
    window.switchTab(state.activeTab === 'club' ? 'club' : 'matches', { updateHistory: false });
    renderDashboard();
    if (match.delegateAlertRefMgr) {
        renderRefereesTab();
    }
    return true;
}

// ==================== GLOBÁLNÍ REGISTRACE PRO HTML EVENTS ====================
Object.assign(window, {
    onCompetitionFilterChange,
    renderMatches,
    openMatchProtocol,
    closeMatchProtocolWithCheck,
    closeMatchProtocolWithoutSave,
    switchFISTab,
    updateMatchDetails,
    updatePeriodChecks,
    updatePenaltyScores,
    updateMatchChecks,
    toggleSendToDK,
    toggleMatchReady,
    lockMatchRecord,
    unlockMatchRecord,
    renderRosterList,
    updatePlayerJerseyInRoster,
    togglePlayerGKInRoster,
    togglePlayerCaptainInRoster,
    togglePlayerStarterInRoster,
    openAddPlayerToRosterModal,
    addPlayerToRoster,
    removePlayerFromRosterWithConfirm,
    renderStaffList,
    openAddStaffModal,
    submitStaffMember,
    removeStaffMemberWithConfirm,
    renderSubstitutionPlayerOptions,
    submitSubstitution,
    openGoalForm,
    closeGoalForm,
    onGoalTypeChange,
    onGoalTimeChange,
    submitGoal,
    openCardForm,
    closeCardForm,
    onCardTeamChange,
    onCardTimeChange,
    submitCard,
    deleteMatchEvent,
    restoreDisallowedGoal,
    saveDelegateReview,
    saveMatchProtocol,
    markUnsavedChanges,
    cancelForfeitWithConfirm
});
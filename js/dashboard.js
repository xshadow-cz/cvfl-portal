/**
 * CVFL Portál - Přehled a Dashboard Statistiky
 */

import { state, playersData, refereesData, teamsData, matchesData, stadiumsData } from './state.js';
import { getMatchStatusLabel } from './match-status.js';
import { getTeamProfileLinkMarkup, getTeamLogoMarkup, getTeamShortName, escapeTeamName } from './team-logo.js';
import { getDashboardStandings, getCompetitionLogoMarkup } from './competitions.js';
import { getCompetitionLinkMarkup } from './teams.js';
import { getStadiumImageUrl, apiGetRobloxPlayerAvatar } from './api.js';
import { normalizeCardEvents } from './card-stats.js';

// Asistence se značí písmenem A, ostatní statistiky ikonou
const statIconMarkup = (icon, classes = '') => icon === 'A'
    ? `<b class="font-black ${classes}" aria-hidden="true">A</b>`
    : `<i class="fa-solid ${icon} ${classes}" aria-hidden="true"></i>`;

const STAT_CATEGORIES = [
    { key: 'goals', label: 'Góly', icon: 'fa-futbol', color: 'text-[#aefb12]' },
    { key: 'assists', label: 'Asistence', icon: 'A', color: 'text-[#05fda3]' },
    { key: 'cleanSheets', label: 'Čistá konta', icon: 'fa-shield-halved', color: 'text-amber-400' },
    { key: 'yellowCards', label: 'Žluté karty', icon: 'fa-square', color: 'text-yellow-300' },
    { key: 'redCards', label: 'Červené karty', icon: 'fa-square', color: 'text-red-400' }
];

// Stav okna statistik
const statsModalState = {
    selectedCompetition: 'all',
    selectedTeamId: 'all',
    sortKey: 'goals',
    sortAscending: false
};
// Každý žebříček má vlastní filtr soutěže
const dashboardStatsCompetition = { goals: 'all', assists: 'all' };

// Při shodě rozhoduje druhá statistika, pak méně zápasů a nakonec přezdívka podle abecedy
const LEADER_TIEBREAKERS = { goals: 'assists', assists: 'goals' };

function compareLeaders(key) {
    const second = LEADER_TIEBREAKERS[key];
    return (a, b) => b[key] - a[key] ||
        b[second] - a[second] ||
        a.matchesPlayed - b.matchesPlayed ||
        a.player.robloxNick.localeCompare(b.player.robloxNick, 'cs');
}
let nextMatchCountdownInterval = null;

function matchMinute(timeStr) {
    const [minutes, seconds] = String(timeStr || '0:00').split(':').map(value => Number.parseInt(value, 10) || 0);
    return minutes + seconds / 60;
}

function getMatchAppearancePlayerIds(match) {
    const appearances = new Set();
    [...(match.homeRoster || []), ...(match.awayRoster || [])]
        .filter(player => player.isStarter)
        .forEach(player => appearances.add(Number(player.playerId)));
    (Array.isArray(match.events) ? match.events : []).forEach(event => {
        if (event.type === 'Substitution') {
            if (event.playerInId != null) appearances.add(Number(event.playerInId));
            if (event.playerOutId != null) appearances.add(Number(event.playerOutId));
        }
        if (event.targetType !== 'staff' && event.playerId != null) appearances.add(Number(event.playerId));
        if (event.type === 'Goal' && event.goalType === 'Regular' && event.secondaryPlayerId != null) {
            appearances.add(Number(event.secondaryPlayerId));
        }
    });
    return [...appearances].filter(playerId => Number.isFinite(playerId));
}

function getMatchCleanSheetPlayerIds(match) {
    const playerIds = [];
    const events = Array.isArray(match.events) ? match.events : [];

    for (const side of ['home', 'away']) {
        const roster = side === 'home' ? match.homeRoster : match.awayRoster;
        if (!Array.isArray(roster)) continue;

        const goalkeeperIds = new Set(roster.filter(player => player.isGK).map(player => player.playerId));
        const substitutions = events
            .filter(event => event.type === 'Substitution' && event.teamSide === side)
            .sort((a, b) => matchMinute(a.timeStr) - matchMinute(b.timeStr) || (a.id || 0) - (b.id || 0));
        const intervals = [];
        let activeKeeper = roster.find(player => player.isGK && player.isStarter)?.playerId ?? null;
        let intervalStart = 0;

        substitutions.forEach(event => {
            const changeTime = matchMinute(event.timeStr);
            if (event.playerOutId === activeKeeper) {
                if (activeKeeper !== null) intervals.push({ playerId: activeKeeper, start: intervalStart, end: changeTime });
                activeKeeper = goalkeeperIds.has(event.playerInId) ? event.playerInId : null;
                intervalStart = changeTime;
            } else if (event.playerInId === activeKeeper) {
                if (activeKeeper !== null) intervals.push({ playerId: activeKeeper, start: intervalStart, end: changeTime });
                activeKeeper = null;
            } else if (activeKeeper === null && goalkeeperIds.has(event.playerInId)) {
                activeKeeper = event.playerInId;
                intervalStart = changeTime;
            }
        });
        if (activeKeeper !== null) intervals.push({ playerId: activeKeeper, start: intervalStart, end: 20 });

        intervals.forEach(interval => {
            const conceded = events.some(event => {
                if (event.type !== 'Goal' || event.goalType === 'Penalty') return false;
                const scoringSide = event.teamSide ||
                    (match.homeRoster?.some(player => player.playerId === event.playerId) ? 'home' : 'away');
                const minute = matchMinute(event.timeStr || `${event.minute || 0}:00`);
                return scoringSide !== side && minute >= interval.start &&
                    (minute < interval.end || (interval.end === 20 && minute === interval.end));
            });
            if (interval.end - interval.start >= 10 && !conceded) {
                playerIds.push(interval.playerId);
            }
        });
    }

    return playerIds;
}

// Adresy avatarů hráčů v žebříčcích, aby se při překreslení neptaly serveru znovu ani neproblikávaly
const leaderAvatarUrls = new Map();
const leaderAvatarRequests = new Map();

function loadLeaderAvatars(container) {
    container.querySelectorAll('[data-leader-avatar]').forEach(slot => {
        const playerId = Number(slot.dataset.leaderAvatar);
        if (!leaderAvatarRequests.has(playerId)) {
            leaderAvatarRequests.set(playerId, apiGetRobloxPlayerAvatar(playerId).then(url => {
                if (url) leaderAvatarUrls.set(playerId, url);
                return url;
            }).catch(error => {
                leaderAvatarRequests.delete(playerId);
                console.warn(`Roblox avatar pro hráče ${playerId} není dostupný:`, error.message);
                return null;
            }));
        }
        leaderAvatarRequests.get(playerId).then(url => {
            if (url && slot.isConnected) slot.innerHTML = getLeaderAvatarImage(url);
        });
    });
}

function getLeaderAvatarImage(url) {
    return `<img src="${escapeTeamName(url)}" alt="">`;
}

function getLeaderRowMarkup(item, rank, key) {
    const playerId = Number(item.player.id);
    const team = teamsData.find(candidate => Number(candidate.id) === Number(item.player.teamId));
    const avatarUrl = leaderAvatarUrls.get(playerId);
    return `<li class="leader-row${rank === 1 ? ' is-first' : ''}">
        <span class="leader-rank">${rank}</span>
        <span class="leader-avatar" ${avatarUrl ? '' : `data-leader-avatar="${playerId}"`}>${avatarUrl ? getLeaderAvatarImage(avatarUrl) : '<i class="fa-solid fa-user"></i>'}</span>
        <button type="button" onclick="openPlayerCard(${playerId})" class="leader-name">${escapeTeamName(item.player.robloxNick)}</button>
        ${team ? `<button type="button" onclick="openTeamPage(${Number(team.id)})" class="leader-team" title="${escapeTeamName(team.name)}" aria-label="Otevřít profil týmu ${escapeTeamName(team.name)}">${getTeamLogoMarkup(team, '') || escapeTeamName(getTeamShortName(team))}</button>` : '<span></span>'}
        <span class="leader-value">${item[key]}</span>
    </li>`;
}

function renderDashboardLeaderboards() {
    const container = document.getElementById('dashboard-stat-leaders');
    if (!container) return;

    const categories = [
        { key: 'goals', label: 'Nejlepší střelci', icon: 'fa-futbol' },
        { key: 'assists', label: 'Nejlepší nahrávači', icon: 'A' }
    ];
    const competitions = [
        ['all', 'Všechny soutěže'],
        ['CVFL 1. Liga', 'CVFL 1. Liga'],
        ['CVFL 2. Liga', 'CVFL 2. Liga'],
        ['MOL Cup', 'MOL Cup'],
        ['Nadstavba', 'Nadstavba'],
        ['Baráž o 1. Ligu', 'Baráž o 1. Ligu']
    ];

    container.innerHTML = categories.map(({ key, label, icon }) => {
        const selected = dashboardStatsCompetition[key];
        const rows = collectFilteredPlayerStats(selected)
            .filter(item => item[key] > 0)
            .sort(compareLeaders(key))
            .slice(0, 5)
            .map((item, index) => getLeaderRowMarkup(item, index + 1, key))
            .join('');
        return `
            <section class="leader-board">
                <div class="leader-board-header">
                    <h3 class="min-w-0 text-lg font-bold text-[#aefb12]">
                        <button type="button" onclick="openStatsModal('${key}')" class="leader-board-title" aria-label="${label}: celá statistika" title="Celá statistika">${statIconMarkup(icon)}<span>${label}</span></button>
                    </h3>
                    <select data-stat-competition="${key}" aria-label="${label}: soutěž" class="leader-filter text-[11px] text-white">
                        ${competitions.map(([value, name]) => `<option value="${escapeTeamName(value)}" ${selected === value ? 'selected' : ''}>${escapeTeamName(name)}</option>`).join('')}
                    </select>
                </div>
                ${rows ? `<ol>${rows}</ol>` : '<p class="leader-empty">Zatím bez statistik v této soutěži.</p>'}
            </section>`;
    }).join('');

    container.querySelectorAll('[data-stat-competition]').forEach(select => {
        select.addEventListener('change', event => {
            dashboardStatsCompetition[select.dataset.statCompetition] = event.currentTarget.value;
            renderDashboardLeaderboards();
        });
    });
    loadLeaderAvatars(container);
}

/* ==========================================================================
   MODÁLNÍ OKNO PRO STATISTIKY HRÁČŮ
   ========================================================================== */

function collectFilteredPlayerStats(competitionFilter) {
    const completedMatches = matchesData.filter(match => match.status === 'Completed');
    const playerStatsMap = new Map();

    const getOrCreatePlayerStats = playerId => {
        const player = playersData.find(item => Number(item.id) === Number(playerId));
        if (!player) return null;
        if (!playerStatsMap.has(player.id)) {
            playerStatsMap.set(player.id, {
                player,
                matchesPlayed: 0,
                goals: 0,
                assists: 0,
                cleanSheets: 0,
                yellowCards: 0,
                redCards: 0
            });
        }
        return playerStatsMap.get(player.id);
    };

    const addStat = (playerId, key) => {
        const stats = getOrCreatePlayerStats(playerId);
        if (stats) stats[key] += 1;
    };

    completedMatches.forEach(match => {
        if (competitionFilter !== 'all') {
            if (competitionFilter === 'CVFL 1. Liga') {
                if (!['CVFL 1. Liga', 'Nadstavba'].includes(match.competition)) return;
            } else if (match.competition !== competitionFilter) {
                return;
            }
        }

        const events = normalizeCardEvents(match.events);
        getMatchAppearancePlayerIds(match).forEach(playerId => {
            const stats = getOrCreatePlayerStats(playerId);
            if (stats) stats.matchesPlayed++;
        });

        events.forEach(event => {
            if (event.type === 'Goal' && event.goalType !== 'Own') {
                addStat(event.playerId, 'goals');
            }
            if (event.type === 'Goal' && event.goalType === 'Regular' && event.secondaryPlayerId) {
                addStat(event.secondaryPlayerId, 'assists');
            }
            if (event.targetType === 'player' && event.playerId) {
                if (event.type === 'Yellow_Card') {
                    addStat(event.playerId, 'yellowCards');
                }
                if (event.type === 'Red_Card') {
                    addStat(event.playerId, 'redCards');
                }
            }
        });

        getMatchCleanSheetPlayerIds(match).forEach(playerId => {
            addStat(playerId, 'cleanSheets');
        });
    });

    return Array.from(playerStatsMap.values());
}

window.openStatsModal = function(statKey = 'goals', { updateHistory = true } = {}) {
    if (window.location.pathname !== '/statistiky-hracu') {
        if (updateHistory) {
            window.history.pushState({ cvflPlayerStats: true }, '', '/statistiky-hracu');
        } else {
            window.history.replaceState({ cvflPlayerStats: true }, '', '/statistiky-hracu');
        }
    }
    statsModalState.sortKey = statKey;
    statsModalState.sortAscending = false;
    renderStatsModal();
};

window.closeStatsModal = function() {
    if (window.location.pathname === '/statistiky-hracu') {
        if (window.history.state?.cvflDirectStatsEntry) {
            window.history.replaceState(null, '', '/');
            hideStatsPage();
            window.switchTab('dashboard', { updateHistory: false });
            return;
        }
        window.history.back();
        return;
    }
    hideStatsPage();
};

function hideStatsPage() {
    const modal = document.getElementById('stats-modal-overlay');
    if (modal) modal.remove();
}

window.closeStatsPageFromHistory = hideStatsPage;

window.toggleStatsModalSort = function(statKey) {
    if (statsModalState.sortKey === statKey) {
        statsModalState.sortAscending = !statsModalState.sortAscending;
    } else {
        statsModalState.sortKey = statKey;
        statsModalState.sortAscending = false;
    }
    renderStatsModal();
};

window.handleStatsModalFilterChange = function() {
    const compSelect = document.getElementById('stats-modal-comp-filter');
    const teamSelect = document.getElementById('stats-modal-team-filter');
    if (compSelect) statsModalState.selectedCompetition = compSelect.value;
    if (teamSelect) statsModalState.selectedTeamId = teamSelect.value;
    renderStatsModal();
};

function renderStatsModal() {
    let modal = document.getElementById('stats-modal-overlay');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'stats-modal-overlay';
        modal.className = 'fixed inset-0 z-[200] flex items-center justify-center bg-[#0e1a4f]';
        document.body.appendChild(modal);
    }

    const allStats = collectFilteredPlayerStats(statsModalState.selectedCompetition);

    // Include every player who appeared, even without an individual scoring event.
    let filtered = allStats.filter(item => {
        if (item.matchesPlayed < 1) return false;

        if (statsModalState.selectedTeamId !== 'all') {
            if (String(item.player.teamId) !== String(statsModalState.selectedTeamId)) return false;
        }

        return true;
    });

    // Řazení
    const { sortKey, sortAscending } = statsModalState;
    filtered.sort((a, b) => {
        if (LEADER_TIEBREAKERS[sortKey]) {
            return (sortAscending ? -1 : 1) * compareLeaders(sortKey)(a, b);
        }
        const valA = a[sortKey] || 0;
        const valB = b[sortKey] || 0;
        if (valA !== valB) {
            return sortAscending ? valA - valB : valB - valA;
        }
        return a.player.robloxNick.localeCompare(b.player.robloxNick, 'cs');
    });

    const competitions = ['CVFL 1. Liga', 'CVFL 2. Liga', 'MOL Cup', 'Nadstavba', 'Baráž'];
    const activeTeams = teamsData.filter(t => !t.isArchived);

    modal.innerHTML = `
        <div class="relative flex h-full w-full flex-col overflow-hidden bg-[#0e1a4f] p-3 text-white sm:p-6 lg:p-8">
            <!-- Záhlaví -->
            <div class="flex items-center justify-between pb-4 border-b border-[#1e307d]">
                <div class="flex items-center gap-3">
                    <div class="p-2.5 bg-[#13236b] rounded-xl text-[#aefb12] border border-[#1e307d]">
                        <i class="fa-solid fa-chart-column text-xl"></i>
                    </div>
                    <div>
                        <h2 class="text-lg font-black tracking-wide text-white">Přehled Hráčských Statistik</h2>
                        <p class="text-xs text-gray-400">Zobrazeni jsou hráči s alespoň jedním odehraným zápasem</p>
                    </div>
                </div>
                <button onclick="closeStatsModal()" class="flex shrink-0 items-center gap-2 rounded-lg border border-[#1e307d] px-3 py-2 text-sm font-bold text-gray-200 transition hover:bg-[#13236b] hover:text-white">
                    <i class="fa-solid fa-arrow-left"></i><span>Zpět</span>
                </button>
            </div>

            <!-- Filtry -->
            <div class="flex flex-wrap items-center gap-3 border-b border-[#1e307d]/50 bg-[#13236b]/30 py-3 sm:gap-4 sm:px-2">
                <div class="flex items-center gap-2 text-xs">
                    <label class="font-bold text-gray-300"><i class="fa-solid fa-trophy mr-1 text-[#aefb12]"></i> Soutěž:</label>
                    <select id="stats-modal-comp-filter" onchange="handleStatsModalFilterChange()" class="bg-[#0e1a4f] border border-[#1e307d] rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-[#aefb12]">
                        <option value="all" ${statsModalState.selectedCompetition === 'all' ? 'selected' : ''}>Všechny soutěže</option>
                        ${competitions.map(comp => `<option value="${comp}" ${statsModalState.selectedCompetition === comp ? 'selected' : ''}>${comp}</option>`).join('')}
                    </select>
                </div>

                <div class="flex items-center gap-2 text-xs">
                    <label class="font-bold text-gray-300"><i class="fa-solid fa-shield-halved mr-1 text-[#05fda3]"></i> Tým:</label>
                    <select id="stats-modal-team-filter" onchange="handleStatsModalFilterChange()" class="bg-[#0e1a4f] border border-[#1e307d] rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-[#aefb12]">
                        <option value="all" ${statsModalState.selectedTeamId === 'all' ? 'selected' : ''}>Všechny týmy</option>
                        ${activeTeams.map(t => `<option value="${t.id}" ${String(statsModalState.selectedTeamId) === String(t.id) ? 'selected' : ''}>${escapeTeamName(t.name)}</option>`).join('')}
                    </select>
                </div>

            </div>

            <!-- Tabulka statistik -->
            <div class="overflow-auto flex-1 my-2 pr-1">
                <table class="w-full min-w-[46rem] text-left text-xs border-collapse">
                    <thead class="sticky top-0 bg-[#0e1a4f] z-10 border-b border-[#1e307d] text-gray-400 font-bold uppercase text-[11px]">
                        <tr>
                            <th class="py-3 px-2">Hráč</th>
                            <th class="py-3 px-2">Tým</th>
                            <th scope="col" class="cursor-pointer select-none py-3 px-2 text-center hover:text-white" onclick="toggleStatsModalSort('matchesPlayed')">
                                Z ${sortKey === 'matchesPlayed' ? (sortAscending ? '<i class="fa-solid fa-arrow-up text-[#aefb12] ml-1"></i>' : '<i class="fa-solid fa-arrow-down text-[#aefb12] ml-1"></i>') : ''}
                            </th>
                            ${STAT_CATEGORIES.map(cat => {
                                const isActive = sortKey === cat.key;
                                const arrow = isActive ? (sortAscending ? ' <i class="fa-solid fa-arrow-up text-[#aefb12] ml-1"></i>' : ' <i class="fa-solid fa-arrow-down text-[#aefb12] ml-1"></i>') : '';
                                return `
                                    <th scope="col" class="py-3 px-2 text-center cursor-pointer hover:text-white transition select-none ${cat.color} ${isActive ? 'bg-[#13236b]/70 rounded-t-lg' : 'bg-[#13236b]/35'}" onclick="toggleStatsModalSort('${cat.key}')">
                                        ${statIconMarkup(cat.icon, `${cat.color} mr-2`)} ${cat.label}${arrow}
                                    </th>
                                `;
                            }).join('')}
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-[#1e307d]/40">
                        ${filtered.length > 0 ? filtered.map((item, idx) => {
                            const team = teamsData.find(t => t.id === item.player.teamId);
                            return `
                                <tr class="hover:bg-[#13236b]/40 transition">
                                    <td class="py-2.5 px-2 font-bold text-white flex items-center gap-2">
                                        <span class="text-gray-500 font-mono w-5 text-right text-[10px]">${idx + 1}.</span><button type="button" onclick="openPlayerCard(${Number(item.player.id)})" class="text-left hover:underline">${escapeTeamName(item.player.robloxNick)}</button>
                                    </td>
                                    <td class="max-w-0 py-2.5 px-2 text-gray-300">
                                        ${team ? `<div class="max-w-full overflow-hidden">${getTeamProfileLinkMarkup(team, { className: 'gap-1.5' })}</div>` : '<span class="text-gray-500">Bez týmu</span>'}
                                    </td>
                                    <td class="py-2.5 px-2 text-center font-mono text-gray-300">${item.matchesPlayed}</td>
                                    ${STAT_CATEGORIES.map(cat => `
                                        <td class="py-2.5 px-2 text-center font-bold ${cat.color}">
                                            ${item[cat.key]}
                                        </td>
                                    `).join('')}
                                </tr>
                            `;
                        }).join('') : `
                            <tr>
                                <td colspan="8" class="py-10 text-center text-gray-500">
                                    Žádní hráči s odehraným zápasem neodpovídají zvolenému filtru.
                                </td>
                            </tr>
                        `}
                    </tbody>
                </table>
            </div>
        </div>
    `;
}

function renderDashboardLeagueTables() {
    getDashboardStandings().forEach((league, index) => {
        const container = document.getElementById(`dashboard-league-${index + 1}-table`);
        if (!container) return;
        const teams = league.teams;
        container.innerHTML = `
            <section class="h-full rounded-xl border border-[#1e307d] bg-[#0e1a4f] p-4 shadow-md">
                <div class="mb-3 border-b border-[#1e307d] pb-2">
                    <h2 class="font-bold text-lg">
                        <button type="button" aria-label="Otevřít hlavní tabulku" title="Otevřít hlavní tabulku" onclick="switchTab('competitions'); switchCompTab('${league.tab}'); window.scrollTo({ top: 0, behavior: 'instant' })" class="flex max-w-full items-center gap-2 text-left transition hover:underline" style="color:${league.accent}">${league.logo}<span>${league.title}${league.subtitle}</span></button>
                    </h2>
                </div>
                <div class="overflow-x-auto">
                    <table class="league-standings-table text-left text-xs">
                        <colgroup><col style="width:2.5rem"><col><col style="width:3rem"><col style="width:4.5rem"><col style="width:3.5rem"><col style="width:3.5rem"></colgroup>
                        <thead class="text-[10px] uppercase text-gray-400">
                            <tr><th class="p-2 text-center">#</th><th class="p-2 text-left">Tým</th><th class="p-2 text-center">Z</th><th class="p-2 text-center">Skóre</th><th class="p-2 text-center">GD</th><th class="p-2 text-center">Body</th></tr>
                        </thead>
                        <tbody class="divide-y divide-[#1e307d]">
                            ${teams.map((team, index) => `
                                <tr class="hover:bg-[#13236b]/60">
                                    <td class="p-2 text-center font-sans text-gray-400">${(league.firstPlace || 1) + index}.</td>
                                    <td class="p-2 font-bold text-white"><div class="max-w-full overflow-hidden">${getTeamProfileLinkMarkup(team, { logoClassName: 'h-5 w-5' })}</div></td>
                                    <td class="p-2 text-right font-sans text-gray-300">${team.played}</td>
                                    <td class="p-2 text-right font-sans text-gray-300">${team.gf}:${team.ga}</td>
                                    <td class="p-2 text-right font-sans text-gray-300">${team.gf - team.ga > 0 ? `+${team.gf - team.ga}` : team.gf - team.ga}</td>
                                    <td class="p-2 text-center font-black" style="color:${league.accent}">${team.finalPoints}</td>
                                </tr>
                            `).join('') || '<tr><td colspan="6" class="p-3 text-center text-gray-500">Tabulka zatím není k dispozici.</td></tr>'}
                        </tbody>
                    </table>
                </div>
            </section>`;
    });
}

let stadiumBackgroundObserver = null;

// Pozadí se stáhne až ve chvíli, kdy se k němu uživatel doscrolluje.
function setStadiumBackground(container, url) {
    stadiumBackgroundObserver?.disconnect();
    const value = `url("${url}")`;
    if (container.style.getPropertyValue('--dashboard-stadium-image') === value) return;
    container.style.removeProperty('--dashboard-stadium-image');
    stadiumBackgroundObserver = new IntersectionObserver((entries, observer) => {
        if (!entries.some(entry => entry.isIntersecting)) return;
        container.style.setProperty('--dashboard-stadium-image', value);
        observer.disconnect();
    }, { rootMargin: '200px' });
    stadiumBackgroundObserver.observe(container);
}

// Pořadí důležitosti soutěží pro příští utkání (nižší číslo = důležitější).
function getNextMatchPriority(match) {
    const stage = String(match.cupStage || '');
    if (match.competition === 'Skupina o titul' || stage.startsWith('Skupina o titul')) return 0;
    if (match.competition === 'Skupina o udržení' || stage.startsWith('Skupina o udržení')) return 1;
    if (match.competition === 'CVFL 1. Liga') return 2;
    if (match.competition === 'CVFL 2. Liga') return 3;
    if (match.competition === 'MOL Cup') return 4;
    return 5;
}

function renderDashboardNextMatch(match) {
    const container = document.getElementById('dashboard-next-match');
    if (!container) return;
    if (nextMatchCountdownInterval !== null) {
        window.clearInterval(nextMatchCountdownInterval);
        nextMatchCountdownInterval = null;
    }
    if (!match) {
        setStadiumBackground(container, '/assets/juliska.webp');
        container.innerHTML = `
            <div class="dashboard-next-match-empty">
                <div>
                    <p class="dashboard-next-match-kicker">Příští utkání</p>
                    <h2>Momentálně není naplánovaný žádný zápas</h2>
                </div>
            </div>`;
        return;
    }

    const home = teamsData.find(team => team.id === match.homeTeamId);
    const away = teamsData.find(team => team.id === match.awayTeamId);
    const stadium = stadiumsData.find(item => item.name === match.stadium && item.hasImage);
    const backgroundImage = stadium ? getStadiumImageUrl(stadium) : '/assets/juliska.webp';
    setStadiumBackground(container, backgroundImage);
    const matchDate = new Date(match.matchDate);
    const validDate = !Number.isNaN(matchDate.getTime());
    const localizedDate = validDate
        ? matchDate.toLocaleDateString('cs-CZ', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
        : '';
    const capitalizedDate = localizedDate
        ? `${localizedDate.charAt(0).toLocaleUpperCase('cs-CZ')}${localizedDate.slice(1)}`
        : '';
    const dateLabel = validDate
        ? `${capitalizedDate} · ${matchDate.toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' })}`
        : 'Čas utkání bude upřesněn';
    const stadiumLabel = match.stadium && !['TBA', 'TBD'].includes(String(match.stadium).trim().toUpperCase())
        ? match.stadium
        : 'Stadion bude upřesněn';

    container.innerHTML = `
        <article class="dashboard-next-match-hero">
            <div class="dashboard-next-match-content">
                <div>
                    <p class="dashboard-next-match-kicker">${getCompetitionLogoMarkup(match.competition, 'h-6 w-6')}<span>${getCompetitionLinkMarkup(match)}</span><span aria-hidden="true">·</span><span>${escapeTeamName(match.cupStage || `${match.round || 1}. kolo`)}</span></p>
                    <div class="dashboard-next-match-teams">
                        <div>${home ? getTeamProfileLinkMarkup(home, { logoClassName: 'h-12 w-12 sm:h-16 sm:w-16', className: 'gap-5 sm:gap-6', useShortName: true, linkClassName: 'dashboard-next-match-team-link' }) : '<span class="dashboard-next-match-team-link">Domácí tým</span>'}</div>
                        <div>${away ? getTeamProfileLinkMarkup(away, { logoClassName: 'h-12 w-12 sm:h-16 sm:w-16', className: 'gap-5 sm:gap-6', useShortName: true, linkClassName: 'dashboard-next-match-team-link' }) : '<span class="dashboard-next-match-team-link">Hostující tým</span>'}</div>
                    </div>
                    <div class="dashboard-next-match-meta">
                        <span><i class="fa-regular fa-calendar mr-2"></i>${escapeTeamName(dateLabel)}</span>
                        <span><i class="fa-solid fa-location-dot mr-2"></i>${escapeTeamName(stadiumLabel)}</span>
                    </div>
                    <button type="button" data-public-match="${match.id}" class="dashboard-next-match-action">
                        Zápasový přehled <i class="fa-solid fa-arrow-right"></i>
                    </button>
                </div>
                <div class="dashboard-next-match-countdown">
                    <p class="dashboard-next-match-countdown-label">Výkop za</p>
                    <div id="dashboard-match-countdown" class="dashboard-next-match-countdown-units"></div>
                </div>
            </div>
        </article>`;

    if (!validDate) return;
    const countdown = document.getElementById('dashboard-match-countdown');
    if (!countdown) return;
    const targetTime = matchDate.getTime();
    const updateCountdown = () => {
        const remaining = targetTime - Date.now();
        if (remaining <= 0) {
            countdown.textContent = 'Výkop začal';
            return false;
        }
        const days = Math.floor(remaining / 86_400_000);
        const hours = Math.floor((remaining % 86_400_000) / 3_600_000);
        const minutes = Math.floor((remaining % 3_600_000) / 60_000);
        const seconds = Math.floor((remaining % 60_000) / 1_000);
        countdown.innerHTML = [
            [String(days), 'd'],
            [String(hours).padStart(2, '0'), 'h'],
            [String(minutes).padStart(2, '0'), 'm'],
            [String(seconds).padStart(2, '0'), 's']
        ].map(([value, unit]) => `<span class="dashboard-next-match-countdown-unit"><strong>${value}</strong><span>${unit}</span></span>`).join('');
        return true;
    };
    if (updateCountdown()) {
        nextMatchCountdownInterval = window.setInterval(() => {
            if (!updateCountdown() && nextMatchCountdownInterval !== null) {
                window.clearInterval(nextMatchCountdownInterval);
                nextMatchCountdownInterval = null;
            }
        }, 1000);
    }
}

export function renderDashboard() {
    const pStat = document.getElementById('dash-stat-players');
    const rStat = document.getElementById('dash-stat-referees');
    const tStat = document.getElementById('dash-stat-teams');

    if (pStat) pStat.textContent = String(playersData.filter(player => !player.isArchived).length);
    if (rStat) rStat.textContent = String(state.refereeCount || refereesData.length);
    if (tStat) tStat.textContent = String(teamsData.length);

    renderDashboardLeaderboards();
    renderDashboardLeagueTables();

    const now = Date.now();
    const upcomingMatches = matchesData
        .filter(match => match.status === 'Scheduled')
        .filter(match => match.matchDate && !['TBA', 'TBD'].includes(String(match.matchDate).trim().toUpperCase()) &&
            Date.parse(match.matchDate) > now)
        .sort((a, b) => {
            const dateA = Date.parse(a.matchDate);
            const dateB = Date.parse(b.matchDate);
            // Při souběhu více utkání rozhoduje důležitost soutěže.
            return dateA - dateB || getNextMatchPriority(a) - getNextMatchPriority(b) || Number(a.id) - Number(b.id);
        })
        .slice(0, 1);
    renderDashboardNextMatch(upcomingMatches[0] || null);
}
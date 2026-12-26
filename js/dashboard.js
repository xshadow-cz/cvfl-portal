/**
 * CVFL Portál - Přehled a Dashboard Statistiky
 */

import { state, playersData, refereesData, teamsData, matchesData, stadiumsData } from './state.js';
import { getMatchStatusLabel } from './match-status.js';
import { getTeamProfileLinkMarkup, getTeamShortName, escapeTeamName } from './team-logo.js';
import { getBaseLeagueTable, getCompetitionLogoMarkup } from './competitions.js';
import { getStadiumImageUrl } from './api.js';

const STAT_CATEGORIES = [
    { key: 'goals', label: 'Góly', icon: 'fa-futbol', color: 'text-[#aefb12]' },
    { key: 'assists', label: 'Asistence', icon: 'fa-handshake', color: 'text-[#05fda3]' },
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
            // Check for red card (or second yellow) before minute 10 for this keeper
            const redCardBeforeTen = events.some(ev =>
                (ev.type === 'Red_Card' || ev.type === 'Second_Yellow_Card') &&
                Number(ev.playerId) === Number(interval.playerId) &&
                matchMinute(ev.timeStr || `${ev.minute || 0}:00`) < 10
            );
            if (interval.end - interval.start >= 10 && !conceded && !redCardBeforeTen) {
                playerIds.push(interval.playerId);
            }
        });
    }

    return playerIds;
}

function collectLeaderboardStats() {
    const completedMatches = matchesData.filter(match => match.status === 'Completed');

    const DISPLAY_GROUPS = [
        { label: 'CVFL 1. Liga', competitions: ['CVFL 1. Liga', 'Nadstavba'] },
        { label: 'CVFL 2. Liga', competitions: ['CVFL 2. Liga'] },
        { label: 'MOL Cup', competitions: ['MOL Cup'] },
    ];

    const statsByGroup = new Map();
    const overallStats = new Map();

    const addStat = (target, playerId, key) => {
        const player = playersData.find(item => item.id === playerId);
        if (!player) return;
        if (!target.has(playerId)) {
            target.set(playerId, {
                player,
                goals: 0,
                assists: 0,
                cleanSheets: 0,
                yellowCards: 0,
                redCards: 0,
                matchesPlayed: 0
            });
        }
        target.get(playerId)[key] += 1;
    };

    DISPLAY_GROUPS.forEach(g => statsByGroup.set(g.label, new Map()));

    completedMatches.forEach(match => {
        const group = DISPLAY_GROUPS.find(g => g.competitions.includes(match.competition));
        const groupStats = group ? statsByGroup.get(group.label) : null;

        const events = Array.isArray(match.events) ? match.events : [];
        getMatchAppearancePlayerIds(match).forEach(playerId => {
            if (groupStats) addStat(groupStats, playerId, 'matchesPlayed');
            addStat(overallStats, playerId, 'matchesPlayed');
        });

        events.forEach(event => {
            if (event.type === 'Goal' && event.goalType !== 'Own') {
                if (groupStats) addStat(groupStats, event.playerId, 'goals');
                addStat(overallStats, event.playerId, 'goals');
            }
            if (event.type === 'Goal' && event.goalType === 'Regular' && event.secondaryPlayerId) {
                if (groupStats) addStat(groupStats, event.secondaryPlayerId, 'assists');
                addStat(overallStats, event.secondaryPlayerId, 'assists');
            }
            if (event.targetType === 'player' && event.playerId) {
                if (event.type === 'Yellow_Card' || event.type === 'Second_Yellow_Card') {
                    if (groupStats) addStat(groupStats, event.playerId, 'yellowCards');
                    addStat(overallStats, event.playerId, 'yellowCards');
                }
                if (event.type === 'Red_Card' || event.type === 'Second_Yellow_Card') {
                    if (groupStats) addStat(groupStats, event.playerId, 'redCards');
                    addStat(overallStats, event.playerId, 'redCards');
                }
            }
        });

        getMatchCleanSheetPlayerIds(match).forEach(playerId => {
            if (groupStats) addStat(groupStats, playerId, 'cleanSheets');
            addStat(overallStats, playerId, 'cleanSheets');
        });
    });

    return { displayGroups: DISPLAY_GROUPS, statsByGroup, overallStats };
}

function renderDashboardLeaderboards() {
    const container = document.getElementById('dashboard-stat-leaders');
    if (!container) return;

    const { displayGroups, statsByGroup, overallStats } = collectLeaderboardStats();
    const groups = [
        ...displayGroups.map(g => [g.label, statsByGroup.get(g.label)]),
        ['Celá liga · všechny soutěže', overallStats]
    ];

    const appearanceLeaders = collectFilteredPlayerStats('all')
        .filter(item => item.matchesPlayed > 0)
        .sort((a, b) => b.matchesPlayed - a.matchesPlayed ||
            a.player.robloxNick.localeCompare(b.player.robloxNick, 'cs'))
        .slice(0, 5);

    container.innerHTML = `${STAT_CATEGORIES.map(category => `
        <section class="rounded-xl border border-[#1e307d] bg-[#13236b]/40 p-4 space-y-3">
            <h3 class="font-black text-sm ${category.color} cursor-pointer hover:underline flex items-center justify-between group" 
                onclick="openStatsModal('${category.key}')" 
                title="Klikněte pro otevření kompletní tabulky statistik">
                <span><i class="fa-solid ${category.icon} mr-2"></i>${category.label}</span>
                <i class="fa-solid fa-up-right-from-square text-xs opacity-50 group-hover:opacity-100 transition"></i>
            </h3>
            <div class="space-y-3">
                ${groups.map(([groupName, stats]) => {
                    const leaders = [...(stats?.values() || [])]
                        .filter(item => item[category.key] > 0)
                        .sort((a, b) => b[category.key] - a[category.key] ||
                            a.player.robloxNick.localeCompare(b.player.robloxNick, 'cs'))
                        .slice(0, 5);
                    return `
                        <div class="border-t border-[#1e307d] pt-2">
                            <h4 class="flex items-center gap-1.5 text-[11px] font-bold uppercase text-gray-400">${getCompetitionLogoMarkup(groupName, 'h-4 w-4')}<span>${escapeTeamName(groupName)}</span></h4>${leaders.length ? `
                                <ol class="mt-1 space-y-1">
                                    ${leaders.map((item, index) => {
                                        const team = teamsData.find(candidate => candidate.id === item.player.teamId);
                                        return `<li class="flex items-center justify-between gap-3 text-xs">
                                            <span class="min-w-0 truncate text-gray-200">
                                                <span class="mr-1 font-mono text-gray-500">${index + 1}.</span>
                                                ${escapeTeamName(item.player.robloxNick)}${team ? `<span class="text-gray-500">· ${escapeTeamName(getTeamShortName(team))}</span>` : ''}
                                            </span>
                                            <strong class="shrink-0 ${category.color}">${item[category.key]}</strong>
                                        </li>`;
                                    }).join('')}
                                </ol>
                            ` : '<p class="mt-1 text-xs text-gray-500">Zatím bez statistik.</p>'}
                        </div>`;
                }).join('')}
            </div>
        </section>
    `).join('')}
        <section class="rounded-xl border border-[#1e307d] bg-[#13236b]/40 p-4">
            <h3 class="mb-3 flex items-center justify-between gap-3 border-b border-[#1e307d] pb-2 font-black text-sm text-cyan-300">
                <span><i class="fa-solid fa-stopwatch mr-2"></i>Nejvíce odehraných utkání</span>
                <button type="button" aria-label="Otevřít statistiky hráčů" title="Otevřít statistiky hráčů" onclick="openStatsModal('matchesPlayed')" class="shrink-0 rounded-lg p-2 font-normal text-cyan-300 opacity-50 transition hover:bg-white/10 hover:opacity-100">
                    <i class="fa-solid fa-up-right-from-square text-xs"></i>
                </button>
            </h3>
            <div class="overflow-x-auto">
                <table class="w-full text-left text-xs">
                    <thead class="text-[10px] uppercase text-gray-400">
                        <tr><th class="p-2 text-center">#</th><th class="p-2">Hráč</th><th class="p-2">Tým</th><th class="p-2 text-right">Z</th></tr>
                    </thead>
                    <tbody class="divide-y divide-[#1e307d]">
                        ${appearanceLeaders.length ? appearanceLeaders.map((item, index) => {
                            const team = teamsData.find(candidate => candidate.id === item.player.teamId);
                            return `<tr class="hover:bg-[#13236b]/60">
                                <td class="p-2 text-center font-mono text-gray-500">${index + 1}.</td>
                                <td class="p-2 font-bold text-white">${escapeTeamName(item.player.robloxNick)}</td>
                                <td class="p-2 text-gray-300">${team ? getTeamProfileLinkMarkup(team, { logoClassName: 'h-4 w-4' }) : 'Bez klubu'}</td>
                                <td class="p-2 text-right font-black text-cyan-300">${item.matchesPlayed}</td>
                            </tr>`;
                        }).join('') : '<tr><td colspan="4" class="p-3 text-center text-gray-500">Zatím nejsou odehraná utkání.</td></tr>'}
                    </tbody>
                </table>
            </div>
        </section>`;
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

        const events = Array.isArray(match.events) ? match.events : [];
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
                if (event.type === 'Yellow_Card' || event.type === 'Second_Yellow_Card') {
                    addStat(event.playerId, 'yellowCards');
                }
                if (event.type === 'Red_Card' || event.type === 'Second_Yellow_Card') {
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
            window.history.replaceState(null, '', '/statistiky');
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
                                        <i class="fa-solid ${cat.icon} ${cat.color} mr-2"></i> ${cat.label}${arrow}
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
                                        <span class="text-gray-500 font-mono w-5 text-right text-[10px]">${idx + 1}.</span>${escapeTeamName(item.player.robloxNick)}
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
    const leagues = [
        { id: 'dashboard-league-1-table', key: '1_Liga', tab: 'liga1', title: 'CVFL 1. Liga', accent: '#aefb12' },
        { id: 'dashboard-league-2-table', key: '2_Liga', tab: 'liga2', title: 'CVFL 2. Liga', accent: '#05fda3' }
    ];
    leagues.forEach(league => {
        const container = document.getElementById(league.id);
        if (!container) return;
        const teams = getBaseLeagueTable(league.key);
        container.innerHTML = `
            <section class="h-full rounded-xl border border-[#1e307d] bg-[#0e1a4f] p-4 shadow-md">
                <div class="mb-3 flex items-center justify-between gap-3 border-b border-[#1e307d] pb-2">
                    <h2 class="flex items-center gap-2 font-bold text-lg" style="color:${league.accent}">${getCompetitionLogoMarkup(league.title, 'h-6 w-6')}<span>${league.title} · Top 4</span></h2>
                    <button type="button" aria-label="Otevřít hlavní tabulku" title="Otevřít hlavní tabulku" onclick="switchTab('competitions'); switchCompTab('${league.tab}')" class="shrink-0 rounded-lg p-2 transition hover:bg-white/10" style="color:${league.accent}" ><i class="fa-solid fa-up-right-from-square"></i></button>
                </div>
                <div class="overflow-x-auto">
                    <table class="w-full text-left text-xs">
                        <thead class="text-[10px] uppercase text-gray-400">
                            <tr><th class="p-2 text-center">#</th><th class="p-2">Tým</th><th class="p-2 text-center">Z</th><th class="p-2 text-center">Skóre</th><th class="p-2 text-center">GD</th><th class="p-2 text-right">Body</th></tr>
                        </thead>
                        <tbody class="divide-y divide-[#1e307d]">
                            ${teams.slice(0, 4).map((team, index) => `
                                <tr class="hover:bg-[#13236b]/60">
                                    <td class="p-2 text-center font-mono text-gray-400">${index + 1}.</td>
                                    <td class="p-2 font-bold text-white"><div class="max-w-full overflow-hidden">${getTeamProfileLinkMarkup(team, { logoClassName: 'h-5 w-5' })}</div></td>
                                    <td class="p-2 text-center text-gray-300">${team.played}</td>
                                    <td class="p-2 text-center font-mono text-gray-300">${team.gf}:${team.ga}</td>
                                    <td class="p-2 text-center font-mono text-gray-300">${team.gf - team.ga > 0 ? `+${team.gf - team.ga}` : team.gf - team.ga}</td>
                                    <td class="p-2 text-right font-black" style="color:${league.accent}">${team.finalPoints}</td>
                                </tr>
                            `).join('') || '<tr><td colspan="6" class="p-3 text-center text-gray-500">Tabulka zatím není k dispozici.</td></tr>'}
                        </tbody>
                    </table>
                </div>
            </section>`;
    });
}

function renderDashboardMatchCards(matchList) {
    return matchList.map(m => {
        const home = teamsData.find(t => t.id === m.homeTeamId);
        const away = teamsData.find(t => t.id === m.awayTeamId);

        const hasDate = m.matchDate && !['TBA', 'TBD'].includes(String(m.matchDate).trim().toUpperCase());
        const d = hasDate ? new Date(m.matchDate) : null;
        const dateFormatted = d && !Number.isNaN(d.getTime()) ? `${d.getDate()}.${d.getMonth() + 1}.` : 'TBD';
        const timeFormatted = d && !Number.isNaN(d.getTime())
            ? d.toLocaleTimeString('cs-CZ', {hour: '2-digit', minute:'2-digit'})
            : 'TBD';
        const stadiumFormatted = escapeTeamName(m.stadium || 'Stadion neuveden');
        const penaltyResult = m.status === 'Completed' && m.periodChecks?.penaltiesEnded &&
            Number(m.homePenaltyScore) !== Number(m.awayPenaltyScore)
            ? `<span class="mt-1 block text-[9px] font-bold text-amber-300">pen. ${m.homePenaltyScore}:${m.awayPenaltyScore}</span>`
            : '';

        return `
            <div class="bg-[#0e1a4f] p-4 rounded-xl border border-[#1e307d] flex flex-col sm:flex-row justify-between items-center gap-4 shadow-md hover:border-[#aefb12]/50 transition">
                <div class="flex items-center space-x-4 w-full sm:w-auto justify-between sm:justify-start">
                    <div class="w-5/12 min-w-0 overflow-hidden text-right font-bold text-sm text-white sm:w-32"><span class="inline-flex min-w-0 max-w-full items-center justify-end gap-2 whitespace-nowrap">${home ? getTeamProfileLinkMarkup(home, { useShortName: true }) : ''}</span></div>
                    <div class="shrink-0 whitespace-nowrap px-2 py-1 bg-[#13236b] rounded-lg text-[#aefb12] font-mono font-black text-xs sm:px-3 sm:text-sm border border-[#1e307d]">
                        <span class="whitespace-nowrap">${m.status === 'Completed' || m.status === 'In_Progress' ? `${m.homeScore}:${m.awayScore}` : (m.status === 'Postponed' ? 'Odloženo' : 'VS')}</span>
                        ${penaltyResult}
                    </div>
                    <div class="w-5/12 min-w-0 overflow-hidden font-bold text-sm text-white sm:w-32">${away ? getTeamProfileLinkMarkup(away, { useShortName: true }) : ''}</div>
                </div>
                <div class="flex flex-col sm:flex-row items-end sm:items-center space-y-1 sm:space-y-0 sm:space-x-3 text-xs text-right sm:text-left">
                    <div class="text-gray-300 font-medium">
                        <div><i class="fa-regular fa-calendar mr-1 text-[#aefb12]"></i> ${dateFormatted} ${timeFormatted}</div>
                        <div class="text-[11px] text-gray-400"><i class="fa-solid fa-location-dot mr-1 text-[#05fda3]"></i> ${stadiumFormatted}</div>
                    </div>
                    <div class="flex items-center space-x-2">
                        <span class="px-2 py-0.5 rounded text-[10px] font-bold ${m.status === 'Completed' ? 'bg-gray-800 text-gray-300' : (m.status === 'Postponed' ? 'bg-amber-500/20 text-amber-300' : 'bg-[#aefb12]/20 text-[#aefb12]')}">
                            ${getMatchStatusLabel(m.status)}
                        </span>
                        ${(state.currentUserRole || '').startsWith('Team_Manager') &&
                            state.activeTeamManagerTeamId !== m.homeTeamId &&
                            state.activeTeamManagerTeamId !== m.awayTeamId ? '' : `<button onclick="openMatchProtocol(${m.id})" class="px-3 py-1 bg-[#aefb12] hover:bg-opacity-90 text-[#13236b] font-black rounded-lg transition">
                            Zápis Utkání
                        </button>`}
                    </div>
                </div>
            </div>
        `;
    }).join('');
}

function renderDashboardNextMatch(match) {
    const container = document.getElementById('dashboard-next-match');
    if (!container) return;
    const dashboard = document.getElementById('tab-dashboard');
    if (nextMatchCountdownInterval !== null) {
        window.clearInterval(nextMatchCountdownInterval);
        nextMatchCountdownInterval = null;
    }
    if (!match) {
        if (dashboard) dashboard.style.setProperty('--dashboard-stadium-image', 'url("/assets/juliska.webp")');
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
    const backgroundImage = stadium ? getStadiumImageUrl(stadium.id) : '/assets/juliska.webp';
    if (dashboard) dashboard.style.setProperty('--dashboard-stadium-image', `url("${backgroundImage}")`);
    const matchDate = new Date(match.matchDate);
    const validDate = !Number.isNaN(matchDate.getTime());
    const dateLabel = validDate
        ? `${matchDate.toLocaleDateString('cs-CZ', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} · ${matchDate.toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' })}`
        : 'Čas utkání bude upřesněn';
    const stadiumLabel = match.stadium && !['TBA', 'TBD'].includes(String(match.stadium).trim().toUpperCase())
        ? match.stadium
        : 'Stadion bude upřesněn';

    container.innerHTML = `
        <article class="dashboard-next-match-hero">
            <div class="dashboard-next-match-content">
                <div>
                    <p class="dashboard-next-match-kicker">${getCompetitionLogoMarkup(match.competition, 'h-6 w-6')}<span>${escapeTeamName(match.competition)}</span><span aria-hidden="true">·</span><span>${escapeTeamName(match.cupStage || `${match.round || 1}. kolo`)}</span></p>
                    <div class="dashboard-next-match-teams">
                        <div>${home ? getTeamProfileLinkMarkup(home, { logoClassName: 'h-12 w-12 sm:h-16 sm:w-16', useShortName: true, linkClassName: 'dashboard-next-match-team-link' }) : '<span class="dashboard-next-match-team-link">Domácí tým</span>'}</div>
                        <div>${away ? getTeamProfileLinkMarkup(away, { logoClassName: 'h-12 w-12 sm:h-16 sm:w-16', useShortName: true, linkClassName: 'dashboard-next-match-team-link' }) : '<span class="dashboard-next-match-team-link">Hostující tým</span>'}</div>
                    </div>
                    <div class="dashboard-next-match-meta">
                        <span><i class="fa-regular fa-calendar mr-2 text-white"></i>${escapeTeamName(dateLabel)}</span>
                        <span><i class="fa-solid fa-location-dot mr-2 text-white"></i>${escapeTeamName(stadiumLabel)}</span>
                    </div>
                    <button type="button" onclick="switchTab('matches')" class="dashboard-next-match-action">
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
    const list = document.getElementById('dashboard-matches-list');
    const moreMatchesSection = document.getElementById('dashboard-upcoming-more');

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
            return dateA - dateB || Number(a.id) - Number(b.id);
        })
        .slice(0, 3);
    renderDashboardNextMatch(upcomingMatches[0] || null);
    const additionalMatches = upcomingMatches.slice(1);
    if (moreMatchesSection) moreMatchesSection.classList.toggle('hidden', additionalMatches.length === 0);
    if (list) {
        list.innerHTML = renderDashboardMatchCards(additionalMatches);
    }
}
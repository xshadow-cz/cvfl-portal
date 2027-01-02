/**
 * CVFL Portál - Týmy, Soupiska Hráčů a Hráčské Karty
 */

import { state, teamsData, playersData, trainersData, matchesData, suspensionsData } from './state.js';
import { openModal, closeSpecificModal, showToast } from './ui.js';
import {
    getTeamNameMarkup, getTeamProfileLinkMarkup, getTeamShortName, getTeamColor, escapeTeamName
} from './team-logo.js';
import { apiGetRobloxPlayerAvatar } from './api.js';
import { normalizeCardEvents } from './card-stats.js';
import { isRozhodciSite, switchTab } from './navigation.js';
import { teamKitsSection, fillClothing } from './kits.js';

const CURRENT_SEASON = 'S4';
const LEAGUES = {
    '1_Liga': { name: 'CVFL 1. Liga', logo: '/assets/cvfl-1-logo.png' },
    '2_Liga': { name: 'CVFL 2. Liga', logo: '/assets/cvfl-2-logo.png' }
};

/**
 * Spočítá statistiky karet hráče ze všech odehraných zápasů
 */
function getPlayerCardStats(playerId) {
    let yellowCards = 0;
    let redCards = 0;
    const activeMatches = matchesData.filter(m => ['Completed', 'In_Progress'].includes(m.status) && Array.isArray(m.events));
    activeMatches.forEach(m => {
        normalizeCardEvents(m.events).forEach(event => {
            if (event.targetType !== 'staff' && Number(event.playerId) === Number(playerId)) {
                if (event.type === 'Yellow_Card') yellowCards++;
                if (event.type === 'Red_Card') redCards++;
            }
        });
    });
    return { yellowCards, redCards };
}

function getPlayerProfileStats(playerId, matchHistory) {
    const stats = { goals: 0, assists: 0, cleanSheets: 0 };
    matchHistory.forEach(({ match }) => {
        const events = match.events || [];
        events.forEach(event => {
            if (event.type === 'Goal' && event.goalType !== 'Own' && Number(event.playerId) === Number(playerId)) {
                stats.goals++;
            }
            if (event.type === 'Goal' && event.goalType === 'Regular' &&
                Number(event.secondaryPlayerId) === Number(playerId)) {
                stats.assists++;
            }
        });

        if (match.status !== 'Completed') return;
        for (const side of ['home', 'away']) {
            const roster = side === 'home' ? match.homeRoster || [] : match.awayRoster || [];
            const goalkeeperIds = new Set(roster.filter(player => player.isGK).map(player => Number(player.playerId)));
            const substitutions = events
                .filter(event => event.type === 'Substitution' && event.teamSide === side)
                .sort((a, b) => matchMinute(a.timeStr) - matchMinute(b.timeStr) || (a.id || 0) - (b.id || 0));
            const intervals = [];
            let activeKeeper = Number(roster.find(player => player.isGK && player.isStarter)?.playerId) || null;
            let intervalStart = 0;

            substitutions.forEach(event => {
                const changeTime = matchMinute(event.timeStr);
                if (Number(event.playerOutId) === activeKeeper) {
                    if (activeKeeper !== null) intervals.push({ playerId: activeKeeper, start: intervalStart, end: changeTime });
                    activeKeeper = goalkeeperIds.has(Number(event.playerInId)) ? Number(event.playerInId) : null;
                    intervalStart = changeTime;
                } else if (Number(event.playerInId) === activeKeeper) {
                    if (activeKeeper !== null) intervals.push({ playerId: activeKeeper, start: intervalStart, end: changeTime });
                    activeKeeper = null;
                } else if (activeKeeper === null && goalkeeperIds.has(Number(event.playerInId))) {
                    activeKeeper = Number(event.playerInId);
                    intervalStart = changeTime;
                }
            });
            if (activeKeeper !== null) intervals.push({ playerId: activeKeeper, start: intervalStart, end: 20 });

            intervals.forEach(interval => {
                const conceded = events.some(event => {
                    if (event.type !== 'Goal' || event.goalType === 'Penalty') return false;
                    const scoringSide = event.teamSide ||
                        (match.homeRoster?.some(player => Number(player.playerId) === Number(event.playerId)) ? 'home' : 'away');
                    const minute = matchMinute(event.timeStr || `${event.minute || 0}:00`);
                    return scoringSide !== side && minute >= interval.start &&
                        (minute < interval.end || (interval.end === 20 && minute === interval.end));
                });
                if (Number(interval.playerId) === Number(playerId) && interval.end - interval.start >= 10 && !conceded) {
                    stats.cleanSheets++;
                }
            });
        }
    });
    return stats;
}

function matchMinute(timeStr) {
    const [minutes, seconds = '0'] = String(timeStr || '0:00').split(':');
    const parsedMinutes = Number.parseInt(minutes, 10);
    const parsedSeconds = Number.parseInt(seconds, 10);
    return (Number.isFinite(parsedMinutes) ? parsedMinutes : 0) +
        (Number.isFinite(parsedSeconds) ? parsedSeconds / 60 : 0);
}

function getPlayerMatchHistory(playerId) {
    return matchesData
        .filter(match => {
            if (!['Completed', 'In_Progress'].includes(match.status)) return false;
            const started = [...(match.homeRoster || []), ...(match.awayRoster || [])]
                .some(entry => Number(entry.playerId) === Number(playerId) && entry.isStarter);
            const inEvents = (match.events || []).some(event =>
                Number(event.playerId) === Number(playerId) || Number(event.secondaryPlayerId) === Number(playerId) ||
                Number(event.playerInId) === Number(playerId) || Number(event.playerOutId) === Number(playerId)
            );
            return started || inEvents;
        })
        .map(match => {
            const isHome = match.homeRoster?.some(entry => Number(entry.playerId) === Number(playerId)) ||
                match.events?.some(event =>
                    (Number(event.playerId) === Number(playerId) || Number(event.secondaryPlayerId) === Number(playerId) ||
                        Number(event.playerInId) === Number(playerId) || Number(event.playerOutId) === Number(playerId)) &&
                    event.teamSide === 'home'
                );
            const events = normalizeCardEvents(match.events).filter(event => event.targetType !== 'staff');
            const goals = events.filter(event =>
                event.type === 'Goal' && event.goalType !== 'Own' && Number(event.playerId) === Number(playerId)
            ).length;
            const assists = events.filter(event =>
                event.type === 'Goal' && event.goalType === 'Regular' && Number(event.secondaryPlayerId) === Number(playerId)
            ).length;
            const yellowCards = events.filter(event =>
                Number(event.playerId) === Number(playerId) && event.type === 'Yellow_Card'
            ).length;
            const redCards = events.filter(event =>
                Number(event.playerId) === Number(playerId) && event.type === 'Red_Card'
            ).length;
            const date = match.matchDate && !['TBA', 'TBD'].includes(String(match.matchDate).trim().toUpperCase())
                ? new Date(match.matchDate)
                : null;

            return {
                match,
                isHome,
                goals,
                assists,
                yellowCards,
                redCards,
                timestamp: date && !Number.isNaN(date.getTime()) ? date.getTime() : 0
            };
        })
        .sort((a, b) => b.timestamp - a.timestamp || b.match.id - a.match.id);
}

// Adresa profilu týmu je /tym/<id>.
export function getTeamIdFromPath(pathname) {
    const match = /^\/tym\/(\d+)\/?$/.exec(pathname);
    return match ? Number(match[1]) : null;
}

// Otevře profil týmu na adrese /tym/<id>. Na webu rozhodčích se profil otevře na hlavním portálu.
export function openTeamPage(teamId, { updateHistory = true } = {}) {
    const id = Number(teamId);
    if (!teamsData.some(team => Number(team.id) === id)) return false;
    if (isRozhodciSite()) {
        window.location.assign(`https://portal.cvfl.cz/tym/${id}`);
        return false;
    }
    if (!leaveMatchProtocol()) return false;
    window.closeStatsPageFromHistory?.();
    state.activeTeamId = id;
    const teamPath = `/tym/${id}`;
    if (window.location.pathname !== teamPath) {
        if (updateHistory) window.history.pushState(null, '', teamPath);
        else window.history.replaceState(null, '', teamPath);
    }
    return switchTab('teams', { updateHistory: false }) !== false;
}

// Výběr týmu v seznamu (admin web) otevře jeho profil na /tym/<id>.
export function selectTeam(teamId) {
    openTeamPage(teamId);
}

export function renderTeams() {
    // Adresa /tym/<id> určuje, který tým se zobrazí (po obnovení stránky i při zpětném kroku).
    const pathTeamId = getTeamIdFromPath(window.location.pathname);
    if (pathTeamId !== null && teamsData.some(team => Number(team.id) === pathTeamId)) {
        state.activeTeamId = pathTeamId;
    }
    const selector = document.getElementById('teams-selector');
    const sortedTeams = [...teamsData].sort((a, b) =>
        getTeamShortName(a).localeCompare(getTeamShortName(b), 'cs', { sensitivity: 'base' }) ||
        a.name.localeCompare(b.name, 'cs', { sensitivity: 'base' })
    );

    if (!teamsData.some(team => Number(team.id) === Number(state.activeTeamId))) {
        state.activeTeamId = sortedTeams[0]?.id ?? null;
    }

    // Portál seznam týmů nemá (je jen na webu administrace), profil se zobrazí i bez něj.
    if (selector) {
        selector.innerHTML = sortedTeams.map(t => `
            <button onclick="selectTeam(${t.id})" class="inline-flex max-w-[16rem] shrink-0 items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition ${Number(t.id) === Number(state.activeTeamId) ? 'bg-[#aefb12] text-[#13236b] font-black shadow' : 'bg-[#13236b] text-gray-300 hover:bg-[#1e307d]'}">
                ${getTeamNameMarkup(t, { className: 'gap-2', useShortName: true })}
            </button>
        `).join('');
    }

    renderSelectedTeamView();
}

export function renderSelectedTeamView() {
    const container = document.getElementById('team-detail-view');
    const team = teamsData.find(t => Number(t.id) === Number(state.activeTeamId));
    if (!container) return;
    if (!team) {
        container.innerHTML = '<p class="text-center text-sm text-gray-400">V databázi zatím nejsou žádné týmy.</p>';
        return;
    }

    const roster = playersData.filter(p => !p.isArchived && p.teamId === team.id);
    const trainers = trainersData.filter(trainer => trainer.teamId === team.id);
    const teamMatches = matchesData.filter(match =>
        Number(match.homeTeamId) === Number(team.id) || Number(match.awayTeamId) === Number(team.id)
    );
    const matchTimestamp = match => {
        const timestamp = Date.parse(match.matchDate || '');
        return Number.isNaN(timestamp) ? 0 : timestamp;
    };
    const recentMatches = teamMatches
        .filter(match => match.status === 'Completed')
        .sort((a, b) => matchTimestamp(b) - matchTimestamp(a) || Number(b.id) - Number(a.id))
        .slice(0, 1);
    const now = Date.now();
    const upcomingMatches = teamMatches
        .filter(match => match.status === 'Scheduled' && match.matchDate &&
            !['TBA', 'TBD'].includes(String(match.matchDate).trim().toUpperCase()) &&
            !Number.isNaN(Date.parse(match.matchDate)) &&
            matchTimestamp(match) > now)
        .sort((a, b) => matchTimestamp(a) - matchTimestamp(b) || Number(a.id) - Number(b.id))
        .slice(0, 1);
    const renderTeamMatches = (matches, completed) => matches.length ? `
        <div class="space-y-2">
            ${matches.map(match => {
                const isHome = Number(match.homeTeamId) === Number(team.id);
                const opponent = teamsData.find(candidate =>
                    Number(candidate.id) === Number(isHome ? match.awayTeamId : match.homeTeamId)
                );
                const date = new Date(match.matchDate);
                const dateText = Number.isNaN(date.getTime())
                    ? 'Datum neuvedeno'
                    : `${date.toLocaleDateString('cs-CZ')} · ${date.toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' })}`;
                const teamScore = Number(isHome ? match.homeScore : match.awayScore) || 0;
                const opponentScore = Number(isHome ? match.awayScore : match.homeScore) || 0;
                const hasPenaltyWinner = match.status === 'Completed' &&
                    match.periodChecks?.penaltiesEnded &&
                    Number.isInteger(Number(match.homePenaltyScore)) &&
                    Number.isInteger(Number(match.awayPenaltyScore)) &&
                    Number(match.homePenaltyScore) !== Number(match.awayPenaltyScore);
                const teamPenaltyScore = Number(isHome ? match.homePenaltyScore : match.awayPenaltyScore) || 0;
                const opponentPenaltyScore = Number(isHome ? match.awayPenaltyScore : match.homePenaltyScore) || 0;
                const round = match.cupStage || `${match.round}. kolo`;
                return `<article class="flex w-full min-w-0 items-center justify-between gap-3 border-b border-[#1e307d]/60 py-3 last:border-b-0">
                    <div class="min-w-0 flex-1">
                        <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-gray-400">
                            <span>${escapeTeamName(match.competition)}</span><span>${escapeTeamName(round)}</span>
                        </div>
                        <div class="mt-1 flex min-w-0 items-center gap-1.5 text-xs font-bold text-white">
                            <span class="shrink-0">vs</span>
                            <span class="min-w-0 overflow-hidden">${opponent ? getTeamProfileLinkMarkup(opponent, { truncate: true }) : 'Soupeř'}</span>
                        </div>
                        <div class="mt-1 text-[10px] text-gray-400">${completed ? dateText : `<i class="fa-regular fa-calendar mr-1"></i>${dateText}`}</div>
                    </div>
                    <div class="shrink-0 min-w-[3.75rem] px-3 py-2 text-center">
                        <span class="block font-sans text-lg font-black ${completed ? 'text-[#aefb12]' : 'text-gray-400'}">${completed ? `${teamScore}:${opponentScore}` : '-'}</span>
                        ${hasPenaltyWinner ? `<span class="text-[9px] font-bold text-amber-300">pen. ${teamPenaltyScore}:${opponentPenaltyScore}</span>` : ''}
                    </div>
                </article>`;
            }).join('')}
        </div>
    ` : '<p class="py-3 text-center text-xs text-gray-400">Zatím žádná utkání.</p>';

    container.innerHTML = `
        <div class="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border-b border-[#1e307d] pb-4">
            <div class="min-w-0">
                <h2 class="max-w-full overflow-hidden text-5xl font-black text-white">${getTeamNameMarkup(team, { logoClassName: 'h-20 w-20', className: 'gap-3' })}</h2>
                <span class="mt-3 block text-xs font-bold uppercase ${team.league === '1_Liga' ? 'text-[#aefb12]' : 'text-blue-400'}">${team.league === '1_Liga' ? 'CVFL 1. Liga' : 'CVFL 2. Liga'}</span>
            </div>
        </div>

        <section class="grid grid-cols-1 gap-5 xl:grid-cols-2">
            <div class="min-w-0 space-y-3">
                <h3 class="font-bold text-sm text-white"><i class="fa-solid fa-clock-rotate-left mr-2 text-[#aefb12]"></i>Poslední utkání</h3>
                ${renderTeamMatches(recentMatches, true)}
            </div>
            <div class="min-w-0 space-y-3">
                <h3 class="font-bold text-sm text-white"><i class="fa-regular fa-calendar mr-2 text-[#aefb12]"></i>Následující utkání</h3>
                ${renderTeamMatches(upcomingMatches, false)}
            </div>
        </section>

        ${teamKitsSection(team.id)}

        <div>
            <h3 class="font-bold text-sm mb-3 text-white">Realizační tým (${trainers.length})</h3>
            <div class="overflow-x-auto">
                <table class="w-full text-xs text-left">
                    <thead class="bg-[#13236b] text-gray-400 uppercase">
                        <tr><th class="p-2">Pozice</th><th class="p-2">Roblox Username</th><th class="p-2">Discord Username</th></tr>
                    </thead>
                    <tbody class="divide-y divide-[#1e307d]">
                        ${trainers.map(trainer => `
                            <tr class="hover:bg-[#13236b]/60">
                                <td class="p-2 text-gray-400">${{ Owner: 'Majitel', Manager: 'Manažer' }[trainer.role] || 'Manažer'}</td>
                                <td class="p-2 font-bold text-gray-300">${escapeTeamName(trainer.robloxNick)}</td>
                                <td class="p-2 font-sans text-gray-400">${escapeTeamName(trainer.discordNick)}</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
                ${trainers.length === 0 ? '<p class="p-2 text-xs text-gray-400">Tým zatím nemá členy realizačního týmu.</p>' : ''}
            </div>
        </div>

        <div>
            <h3 class="font-bold text-sm mb-3 text-white">Hráčský Kádr (${roster.length} Hráčů)</h3>
            <div class="overflow-x-auto">
                <table class="w-full text-xs text-left">
                    <thead class="bg-[#13236b] text-gray-400 uppercase">
                        <tr>
                            <th class="p-2">Roblox Username</th>
                            <th class="p-2">Discord Username</th>
                            <th class="w-px whitespace-nowrap p-2 text-center">Zápasy</th>
                            <th class="w-px whitespace-nowrap p-2 text-center">Góly</th>
                            <th class="w-px whitespace-nowrap p-2 text-center">Asistence</th>
                            <th class="w-px whitespace-nowrap p-2 text-center">Čistá konta</th>
                            <th class="w-px whitespace-nowrap p-2 text-center">🟨</th>
                            <th class="w-px whitespace-nowrap p-2 text-center">🟥</th>
                            <th class="w-px whitespace-nowrap p-2 text-center">Akce</th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-[#1e307d]">
                        ${roster.map(p => {
                            const cards = getPlayerCardStats(p.id);
                            const playerMatchHistory = getPlayerMatchHistory(p.id);
                            const playerStats = getPlayerProfileStats(p.id, playerMatchHistory);
                            return `
                            <tr class="hover:bg-[#13236b]/60">
                                <td class="p-2 font-bold text-gray-400 cursor-pointer hover:underline" onclick="openPlayerCard(${p.id})">${escapeTeamName(p.robloxNick)}</td>
                                <td class="p-2 font-sans text-gray-400">${escapeTeamName(p.discordNick)}</td>
                                <td class="w-px whitespace-nowrap p-2 text-center font-bold text-gray-400">${playerMatchHistory.length}</td>
                                <td class="w-px whitespace-nowrap p-2 text-center font-bold text-gray-400">${playerStats.goals}</td>
                                <td class="w-px whitespace-nowrap p-2 text-center font-bold text-gray-400">${playerStats.assists}</td>
                                <td class="w-px whitespace-nowrap p-2 text-center font-bold text-gray-400">${playerStats.cleanSheets}</td>
                                <td class="w-px whitespace-nowrap p-2 text-center font-bold text-gray-400">${cards.yellowCards || 0}</td>
                                <td class="w-px whitespace-nowrap p-2 text-center font-bold text-gray-400">${cards.redCards || 0}</td>
                                <td class="w-px whitespace-nowrap p-2 text-center">
                                    <button onclick="openPlayerCard(${p.id})" class="px-2 py-1 bg-[#13236b] hover:bg-[#1e307d] text-gray-200 rounded">Profil</button>
                                </td>
                            </tr>`;
                        }).join('')}
                    </tbody>
                </table>
            </div>
        </div>
    `;
    fillClothing(container);
}

export function getPlayerIdFromPath(pathname) {
    const match = /^\/player\/(\d+)\/?$/.exec(pathname);
    return match ? match[1] : null;
}

export function closePlayerProfile() {
    document.getElementById('tab-player')?.classList.add('hidden');
    document.getElementById('tab-match')?.classList.add('hidden');
}

// Zobrazí stránku mimo navigaci: profil hráče a rozhodčího (tab-player) nebo utkání (tab-match).
export function showPlayerPage(sectionId = 'tab-player') {
    document.querySelectorAll('main > section').forEach(section => {
        if (section.id !== sectionId) section.classList.add('hidden');
    });
    // Profil hráče není záložka v navigaci, proto zrušíme zvýraznění předchozí záložky
    ['dashboard', 'competitions', 'matches', 'teams', 'club', 'career', 'honours', 'store', 'referees', 'disciplinary', 'admin'].forEach(tab => {
        [document.getElementById(`nav-${tab}`), document.getElementById(`bottom-nav-${tab}`)].forEach(nav => {
            nav?.classList.remove('text-[#aefb12]');
            nav?.classList.add('text-gray-300');
        });
    });
    document.getElementById(sectionId)?.classList.remove('hidden');
    document.getElementById('app-header')?.classList.add('page-over-black');
    window.scrollTo({ top: 0, behavior: 'instant' });
}

function formatMatchDateShort(matchDate) {
    const date = matchDate && matchDate !== 'TBA' ? new Date(matchDate) : null;
    if (!date || Number.isNaN(date.getTime())) return '–';
    const pad = value => String(value).padStart(2, '0');
    return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${String(date.getFullYear()).slice(-2)}`;
}

const PLAYOFF_GROUPS = ['Skupina o titul', 'Skupina o udržení'];

// Odkaz na stránku soutěže; skryté části soutěže zůstanou jen jako text
export function getCompetitionLinkMarkup(match) {
    const playoffGroup = PLAYOFF_GROUPS.find(group => match.cupStage?.startsWith(group));
    const competitionTab = match.competition === 'MOL Cup' ? 'molcup'
        : match.competition === 'Baráž o 1. Ligu' ? 'baraz'
            : match.competition === 'CVFL 2. Liga' ? 'liga2'
                : match.competition === 'CVFL 1. Liga' ? (playoffGroup ? 'nadstavba' : 'liga1')
                    : null;
    const isTabVisible = competitionTab &&
        (['liga1', 'liga2'].includes(competitionTab) || state.competitionVisibility?.[competitionTab]);
    return isTabVisible
        ? `<a href="/souteze" onclick="event.preventDefault(); if (switchTab('competitions')) openCompetition('${competitionTab}', '${playoffGroup || ''}');">${escapeTeamName(match.competition)}</a>`
        : escapeTeamName(match.competition);
}

/**
 * Jeden řádek odehraného utkání v profilu hráče (datum, soutěž, týmy, skóre, statistiky a výsledek)
 */
function renderPlayerMatchRow({ match, isHome, goals, assists, yellowCards, redCards }) {
    const ownTeam = teamsData.find(item => item.id === (isHome ? match.homeTeamId : match.awayTeamId));
    const opponent = teamsData.find(item => item.id === (isHome ? match.awayTeamId : match.homeTeamId));
    const homeTeam = isHome ? ownTeam : opponent;
    const awayTeam = isHome ? opponent : ownTeam;
    const homeScore = Number(match.homeScore) || 0;
    const awayScore = Number(match.awayScore) || 0;
    const ownScore = isHome ? homeScore : awayScore;
    const opponentScore = isHome ? awayScore : homeScore;
    const stage = match.competition === 'MOL Cup'
        ? match.cupStage || 'MOL Cup'
        : match.cupStage?.startsWith('Skupina o ')
            ? match.cupStage
            : `${match.round}. kolo`;

    const homeWins = homeScore > awayScore;
    const awayWins = awayScore > homeScore;
    const teamRow = (team, score, isWinner) => `
        <div class="flex min-w-0 items-center justify-between gap-1 text-sm leading-6 sm:gap-2 sm:text-base ${isWinner ? 'font-black text-white' : 'font-semibold text-gray-300'}">
            <div class="flex min-w-0 overflow-hidden">
                ${team ? getTeamProfileLinkMarkup(team, { logoClassName: 'h-4 w-4 sm:h-5 sm:w-5', className: 'gap-1.5 sm:gap-2', useShortName: true }) : 'Soupeř'}
            </div>
            <span class="mr-1 shrink-0 sm:mr-4 font-black tabular-nums text-white">${score}</span>
        </div>`;

    const competitionMarkup = getCompetitionLinkMarkup(match);

    const statCell = (value, activeClass, title) =>
        `<span class="text-center text-base font-black tabular-nums ${value ? activeClass : 'text-gray-600'}" title="${title}">${value}</span>`;

    const outcome = ownScore > opponentScore
        ? { letter: 'V', label: 'Výhra', className: 'bg-emerald-600' }
        : ownScore === opponentScore
            ? { letter: 'R', label: 'Remíza', className: 'bg-amber-500' }
            : { letter: 'P', label: 'Prohra', className: 'bg-red-600' };

    return `
        <article data-public-match="${match.id}" class="player-match-grid cursor-pointer border-t border-[#1e307d]/70 px-3 py-3 transition hover:bg-[#13236b]/40 first:border-t-0">
            <div class="min-w-0 text-xs leading-tight text-gray-400">
                <div class="whitespace-nowrap tabular-nums">${formatMatchDateShort(match.matchDate)}</div>
                <div class="break-words">${competitionMarkup} · ${escapeTeamName(stage)}${match.isForfeited ? ' · Kontumace' : ''}</div>
            </div>
            <div class="min-w-0 space-y-1">
                ${teamRow(homeTeam, homeScore, homeWins)}
                ${teamRow(awayTeam, awayScore, awayWins)}
            </div>
            ${statCell(goals, 'text-white', 'Góly')}
            ${statCell(assists, 'text-white', 'Asistence')}
            ${statCell(yellowCards, 'text-yellow-300', 'Žluté karty')}
            ${statCell(redCards, 'text-red-400', 'Červené karty')}
            <div class="flex justify-center">
                <span class="flex h-6 w-6 items-center sm:h-7 sm:w-7 justify-center rounded text-sm font-black text-white ${outcome.className}" title="${outcome.label}">${outcome.letter}</span>
            </div>
        </article>`;
}

// Zavře otevřený zápis před přechodem na jinou stránku; neuložené změny přechod zastaví.
export function leaveMatchProtocol() {
    const protocolModal = document.getElementById('modal-match-protocol');
    if (protocolModal && !protocolModal.classList.contains('hidden')) {
        if (state.unsavedChangesGuard) {
            showToast('Zápis obsahuje neuložené změny. Nejprve zápis uložte nebo zavřete.', true);
            return false;
        }
        state.matchProtocolSnapshot = null;
        state.matchProtocolSnapshotId = null;
        closeSpecificModal('modal-match-protocol');
    }
    return true;
}

// Když se řádek sezónních statistik nevejde, zůstane z klubu jen logo
const seasonTableObserver = new ResizeObserver(entries => {
    entries.forEach(({ target }) => {
        const name = target.querySelector('.season-team-name');
        if (!name) return;
        name.classList.remove('hidden');
        name.classList.toggle('hidden', target.scrollWidth > target.clientWidth + 1);
    });
});

function fitSeasonTable(root) {
    seasonTableObserver.disconnect();
    const wrapper = root.querySelector('.season-team')?.closest('.overflow-x-auto');
    if (wrapper) seasonTableObserver.observe(wrapper);
}

export function openPlayerCard(playerId, { updateHistory = true } = {}) {
    const player = playersData.find(p => String(p.id) === String(playerId));
    if (!player) return false;

    if (!leaveMatchProtocol()) return false;
    // Hráč se otevře místo přehledu statistik (modální okno nad stránkou).
    window.closeStatsPageFromHistory?.();

    const playerPath = `/player/${encodeURIComponent(player.id)}`;
    if (window.location.pathname !== playerPath) {
        const historyState = { cvflPlayerId: player.id };
        if (updateHistory) window.history.pushState(historyState, '', playerPath);
        else window.history.replaceState(historyState, '', playerPath);
    }

    const team = teamsData.find(t => t.id === player.teamId);
    const matchHistory = getPlayerMatchHistory(player.id);
    // Posledních 5 ukončených utkání ze všech soutěží (rozehraná se nezobrazují)
    const recentMatchHistory = matchHistory.filter(({ match }) => match.status === 'Completed').slice(0, 5);
    // Řádek sezónních statistik počítá jen ligu, ve které hraje aktuální klub
    const league = team ? LEAGUES[team.league] : null;
    const leagueHistory = matchHistory.filter(({ match }) => match.competition === league?.name);
    const profileStats = getPlayerProfileStats(player.id, leagueHistory);
    const total = key => leagueHistory.reduce((sum, item) => sum + item[key], 0);
    const activeSuspensions = suspensionsData.filter(suspension =>
        Number(suspension.playerId) === Number(player.id) && suspension.isActive
    );
    const playerCardBackgroundColor = getTeamColor(team);

    const content = document.getElementById('player-profile-content');
    content.innerHTML = `
        <div class="player-profile-hero flex items-center gap-3 sm:gap-4 sm:px-6" style="--player-team-color:${playerCardBackgroundColor}">
            <div class="relative h-20 w-20 shrink-0 overflow-hidden rounded-2xl bg-white shadow-lg sm:h-24 sm:w-24">
                <img id="player-card-avatar-${player.id}" alt="${escapeTeamName(player.robloxNick)} Roblox avatar" class="hidden h-full w-full bg-white object-cover">
                <div class="flex h-full w-full items-center justify-center bg-white text-3xl text-gray-500"><i class="fa-solid fa-user"></i></div>
            </div>
            <!-- Krajní řádky mají stejnou výšku, takže jméno vychází na střed fotky -->
            <div class="grid min-h-20 min-w-0 grid-rows-[1fr_auto_1fr] sm:min-h-24">
                <div class="max-w-full self-start overflow-x-auto text-xs font-bold uppercase text-white">
                    ${team ? getTeamNameMarkup(team, { logoClassName: 'h-4 w-4', className: 'gap-1.5', textClassName: 'text-white' }) : '<span class="whitespace-nowrap">Bez klubu</span>'}
                </div>
                <h2 class="min-w-0 break-words text-xl font-black leading-none text-white sm:text-5xl">${escapeTeamName(player.robloxNick)}</h2>
                <div class="flex min-w-0 items-center gap-3 self-end">
                    <p class="flex min-w-0 items-center gap-1.5 text-xs text-white"><i class="fa-brands fa-discord text-gray-300"></i><span class="truncate">${escapeTeamName(player.discordNick)}</span></p>
                    ${player.isArchived ? '<span class="inline-flex rounded border border-gray-500/40 bg-gray-500/10 px-2 py-0.5 text-[10px] font-bold uppercase text-gray-300">Archivovaný hráč</span>' : ''}
                </div>
            </div>
        </div>
        ${activeSuspensions.length ? `<section class="player-profile-body space-y-2 p-4 text-xs sm:p-6">
                ${activeSuspensions.map(suspension => {
                    const suspensionEnd = suspension.untilDate ? new Date(suspension.untilDate) : null;
                    const timeLimit = suspensionEnd && !Number.isNaN(suspensionEnd.getTime())
                        ? suspensionEnd.toLocaleDateString('cs-CZ')
                        : 'Neuvedeno';
                    const remainingMatches = Number(suspension.remainingMatches ?? suspension.matchesLeft ?? 0);
                    const matchWord = remainingMatches === 1
                        ? 'zápas zbývá'
                        : remainingMatches >= 2 && remainingMatches <= 4
                            ? 'zápasy zbývají'
                            : 'zápasů zbývá';
                    const duration = suspension.type === 'Match_Count'
                        ? `${remainingMatches} ${matchWord}`
                        : `Do ${timeLimit}`;
                    return `
                        <article class="rounded-xl border border-red-500/30 bg-red-500/10 p-3">
                            <div class="flex flex-wrap items-center justify-between gap-2">
                                <span class="font-black text-red-200">${suspension.type === 'Match_Count' ? 'Zastavení činnosti' : 'Časový trest'}</span>
                                <span class="rounded bg-red-500/20 px-2 py-1 font-bold text-red-200">${escapeTeamName(duration)}</span>
                            </div>
                            <p class="mt-1 text-gray-300">${escapeTeamName(suspension.reason || 'Důvod nebyl uveden.')}</p>
                        </article>
                    `;
                }).join('')}
            </section>` : ''}

        <!-- Poslední utkání jdou přes celou šířku obsahu, stejně jako na domovské stránce -->
        <section class="player-matches space-y-2 pb-6">
                <div class="flex items-center justify-between gap-2">
                    <h3 class="text-xl font-black uppercase tracking-wide text-white sm:text-2xl">Poslední utkání</h3>
                </div>
                ${recentMatchHistory.length ? `
                    <div class="overflow-hidden border-y border-[#1e307d]">
                        <div class="player-match-grid border-b border-[#1e307d] py-1.5 text-sm font-bold uppercase text-gray-400">
                            <span></span>
                            <span></span>
                            <span class="text-center" title="Góly"><i class="fa-solid fa-futbol text-base text-white"></i></span>
                            <span class="text-center" title="Asistence"><b class="text-base font-black text-white">A</b></span>
                            <span class="mx-auto h-4 w-3 rounded-sm bg-yellow-400" title="Žluté karty"></span>
                            <span class="mx-auto h-4 w-3 rounded-sm bg-red-500" title="Červené karty"></span>
                            <span></span>
                        </div>
                        ${recentMatchHistory.map(renderPlayerMatchRow).join('')}
                    </div>
                ` :'<p class="rounded-xl border border-[#1e307d] bg-[#13236b]/50 p-4 text-center text-gray-400">Hráč zatím nezasáhl do žádného evidovaného utkání.</p>'}
        </section>
        <section class="player-matches space-y-2 pb-6">
            <!-- Sezónní statistiky: sezóna, klub, liga a čísla v jednom řádku -->
            <div>
                <h3 class="text-xl font-black uppercase tracking-wide text-white sm:text-2xl">Sezónní statistiky</h3>
            </div>
            <div class="overflow-x-auto border-y border-[#1e307d]">
                <table class="season-table w-full border-collapse whitespace-nowrap text-sm">
                    <thead class="border-b border-[#1e307d] text-xs font-bold uppercase text-gray-400">
                        <tr>
                            <th scope="col" class="py-2 pr-2 text-left sm:pr-3">SSN</th>
                            <th scope="col" class="px-2 py-2 text-left sm:px-3">Tým</th>
                            <th scope="col" class="hidden px-3 py-2 text-left sm:table-cell">Soutěž</th>
                            <th scope="col" class="w-7 py-2 sm:w-12" title="Zápasy"><i class="fa-solid fa-shirt text-base text-white"></i></th>
                            <th scope="col" class="w-7 py-2 sm:w-12" title="Góly"><i class="fa-solid fa-futbol text-base text-white"></i></th>
                            <th scope="col" class="w-7 py-2 sm:w-12 text-base text-white" title="Asistence">A</th>
                            <th scope="col" class="w-7 py-2 sm:w-12" title="Čistá konta"><i class="fa-solid fa-shield-halved text-base text-white"></i></th>
                            <th scope="col" class="w-7 py-2 sm:w-12" title="Žluté karty"><span class="mx-auto block h-4 w-3 rounded-sm bg-yellow-400"></span></th>
                            <th scope="col" class="w-7 py-2 sm:w-12" title="Červené karty"><span class="mx-auto block h-4 w-3 rounded-sm bg-red-500"></span></th>
                        </tr>
                    </thead>
                    <tbody class="text-center font-semibold tabular-nums text-gray-200">
                        <tr>
                            <td class="py-3 pr-2 text-left sm:pr-3">${CURRENT_SEASON}</td>
                            <td class="season-team px-2 py-3 text-left font-black text-white sm:px-3">${team ? getTeamProfileLinkMarkup(team, { logoClassName: 'h-5 w-5', className: 'gap-2', textClassName: 'season-team-name', useShortName: true }) : 'Bez klubu'}</td>
                            <td class="hidden px-3 py-3 text-left sm:table-cell">${league ? `<span class="flex items-center gap-2"><img src="${league.logo}" alt="" class="h-5 w-5 object-contain">${league.name}</span>` : '—'}</td>
                            <td>${leagueHistory.filter(({ match }) => match.status === 'Completed').length}</td>
                            <td>${profileStats.goals}</td>
                            <td>${profileStats.assists}</td>
                            <td>${profileStats.cleanSheets}</td>
                            <td>${total('yellowCards')}</td>
                            <td>${total('redCards')}</td>
                        </tr>
                    </tbody>
                </table>
            </div>
        </section>
    `;

    showPlayerPage();
    fitSeasonTable(content);
    const avatar = document.getElementById(`player-card-avatar-${player.id}`);
    apiGetRobloxPlayerAvatar(player.id).then(avatarUrl => {
        if (!avatar || !avatarUrl || !avatar.isConnected) return;
        avatar.onload = () => {
            avatar.classList.remove('hidden');
            avatar.nextElementSibling?.classList.add('hidden');
        };
        avatar.onerror = () => {
            avatar.classList.add('hidden');
            avatar.nextElementSibling?.classList.remove('hidden');
        };
        avatar.src = avatarUrl;
    }).catch(error => {
        console.warn(`Roblox avatar pro hráče ${player.id} není dostupný:`, error.message);
    });
    return true;
}

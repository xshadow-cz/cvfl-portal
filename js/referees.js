/**
 * CVFL Portál - Rozhodčí, Licence a Nominace na Utkání
 */

import { state, refereesData, matchesData, refereeAssignmentsData, teamsData } from './state.js';
import { openModal, closeSpecificModal, showToast } from './ui.js';
import { getTeamProfileLinkMarkup, escapeTeamName } from './team-logo.js';
import { apiSetRefereeDelegate, apiSaveMatch, apiGetRobloxRefereeAvatar, apiGetRobloxRefereeAvatarByName, apiGetRefereeProfile } from './api.js';
import { isRozhodciSite } from './navigation.js';
import { showPlayerPage, getCompetitionLinkMarkup } from './teams.js';
import { normalizeCardEvents } from './card-stats.js';

function canManageReferees() {
    return isRozhodciSite() && ['Admin', 'Referee_Manager'].includes(state.currentUserRole);
}

function canSeeRefereeDirectory() {
    return isRozhodciSite() && ['Admin', 'Referee_Manager', 'DK'].includes(state.currentUserRole);
}

export function renderRefereesTab() {
    renderDelegateAlerts();
    renderRefereesMainTable();
    renderRefereeAssignments();
}

export function renderDelegateAlerts() {
    const container = document.getElementById('referee-delegate-alerts');
    if (!container) return;

    const canSeeAlerts = canManageReferees();
    if (!canSeeAlerts) {
        container.innerHTML = '';
        container.classList.add('hidden');
        return;
    }

    const matchesWithAlerts = matchesData.filter(m => m.delegateAlertRefMgr && m.delegateReview);
    if (matchesWithAlerts.length === 0) {
        container.innerHTML = '';
        container.classList.add('hidden');
        return;
    }

    container.classList.remove('hidden');
    container.innerHTML = `
        <div class="bg-purple-950/40 border border-purple-500/50 rounded-xl p-4 space-y-3 shadow-lg">
            <div class="flex items-center justify-between">
                <h3 class="font-bold text-sm text-purple-300 flex items-center gap-2">
                    <i class="fa-solid fa-bell text-amber-400"></i> Důvěrná Upozornění od Delegátů Utkání (${matchesWithAlerts.length})
                </h3>
                <span class="text-[10px] text-gray-400">Viditelné pouze pro Vedení Rozhodčích a Vedení Ligy</span>
            </div>
            <div class="space-y-2">
                ${matchesWithAlerts.map(m => {
                    const home = teamsData.find(t => t.id === m.homeTeamId);
                    const away = teamsData.find(t => t.id === m.awayTeamId);
                    return `
                    <div class="p-3 bg-[#13236b] rounded-lg border border-[#1e307d] flex flex-col md:flex-row justify-between items-start md:items-center gap-3">
                        <div class="space-y-1">
                            <div class="flex flex-wrap items-center gap-2 text-xs">
                                <span class="grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 font-bold text-white">
                                    <span class="min-w-0 overflow-hidden">${home ? getTeamProfileLinkMarkup(home, { truncate: true }) : ''}</span>
                                    <span class="text-gray-400 font-normal">vs</span>
                                    <span class="min-w-0 overflow-hidden text-right">${away ? getTeamProfileLinkMarkup(away, { truncate: true, className: 'justify-end' }) : ''}</span>
                                </span>
                                <span class="text-gray-400">| HR: <strong class="text-[#05fda3]">${escapeTeamName(m.referee || 'Nenominován')}</strong></span>
                                <span class="text-gray-400">| Delegát: <strong class="text-purple-300">${escapeTeamName(m.delegate || 'Nenominován')}</strong></span>
                            </div>
                            <p class="text-xs text-gray-300 italic line-clamp-2 bg-[#0e1a4f] p-2 rounded border border-[#1e307d]">
                                "${escapeTeamName(m.delegateReview)}"
                            </p>
                        </div>
                        <div class="flex items-center gap-2 shrink-0">
                            <button onclick="window.openMatchProtocol(${m.id}); setTimeout(() => window.switchFISTab('delegat'), 50);" class="px-3 py-1.5 bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs rounded-lg shadow transition">
                                <i class="fa-solid fa-eye mr-1"></i> Zobrazit Hodnocení
                            </button>
                            <button onclick="dismissDelegateAlert(${m.id})" class="px-2.5 py-1.5 bg-gray-700 hover:bg-gray-600 text-gray-300 hover:text-white font-bold text-xs rounded-lg transition" title="Označit za vyřízené">
                                <i class="fa-solid fa-check"></i>
                            </button>
                        </div>
                    </div>
                `;}).join('')}
            </div>
        </div>
    `;
}

export function dismissDelegateAlert(matchId) {
    const match = matchesData.find(m => m.id === matchId);
    if (match) {
        match.delegateAlertRefMgr = false;
        showToast("Upozornění delegáta bylo označeno za vyřízené.");
        renderDelegateAlerts();
    }
}

export function renderRefereesMainTable() {
    const body = document.getElementById('referees-main-table');
    const directory = document.getElementById('referees-directory-panel');
    const canSeeDirectory = canSeeRefereeDirectory();
    const canManage = canManageReferees();
    if (directory) directory.classList.toggle('hidden', !canSeeDirectory);
    if (!body) return;
    if (!canSeeDirectory) {
        body.innerHTML = '';
        return;
    }

    body.innerHTML = refereesData.map(r => `
        <tr class="hover:bg-[#13236b]/60">
            <td class="p-3 font-bold ${r.isRegistered ? 'text-gray-400' : 'text-red-400'}">
                <button type="button" onclick="openRefereeCard(${r.id})" class="inline-flex max-w-full items-center gap-1.5 text-left hover:underline">
                    <span class="truncate">${escapeTeamName(r.robloxNick)}</span>
                </button>
            </td>
            <td class="p-3 font-sans text-gray-300">${escapeTeamName(r.discordNick)}</td>
            <td class="p-3">${r.isRegistered
                ? '<span class="rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">Přihlášen</span>'
                : '<span class="rounded bg-gray-800 px-2 py-0.5 text-[10px] font-bold text-gray-400">Nepřihlášen</span>'}</td>
            <td class="p-3"><span class="px-2 py-0.5 rounded bg-[#aefb12] text-[#13236b] font-black uppercase text-[10px]">Licence ${r.license}</span></td>
            <td class="p-3">
                ${r.status === 'Suspended' ? 
                    '<span class="px-2 py-0.5 rounded bg-red-500/20 text-red-400 font-black uppercase text-[10px] border border-red-500/40"><i class="fa-solid fa-ban mr-1"></i> Suspendován</span>' : 
                    '<span class="px-2 py-0.5 rounded bg-[#aefb12] text-[#13236b] font-black uppercase text-[10px]">Platná</span>'}
            </td>
            <td class="p-3">
                <label class="inline-flex items-center gap-2 ${canManage ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'}">
                    <input type="checkbox" ${r.isDelegate ? 'checked' : ''} ${canManage ? '' : 'disabled'}
                        onchange="toggleRefereeDelegate(${r.id}, this)"
                        aria-label="Delegát utkání: ${escapeTeamName(r.robloxNick)}"
                        class="h-4 w-4 accent-[#aefb12]">
                    <span class="text-gray-300">Delegát</span>
                </label>
            </td>
        </tr>
    `).join('');
}

function getRefereeMatchHistory(referee) {
    if (Array.isArray(referee.matchHistory)) {
        return referee.matchHistory.map(item => ({
            match: item.match,
            yellowCards: item.yellowCards,
            redCards: item.redCards,
            penalties: item.penalties,
            timestamp: item.match.matchDate &&
                !['TBA', 'TBD'].includes(String(item.match.matchDate).trim().toUpperCase())
                ? Date.parse(item.match.matchDate) || 0
                : 0
        }));
    }
    return matchesData
        .filter(match =>
            ['Completed', 'In_Progress'].includes(match.status) &&
            [match.referee, match.fourthRef, match.var].includes(referee.robloxNick)
        )
        .map(match => {
            const events = normalizeCardEvents(match.events);
            const yellowCards = events.filter(event => event.type === 'Yellow_Card').length;
            const redCards = events.filter(event => event.type === 'Red_Card').length;
            const penalties = events.filter(event =>
                ['Goal', 'Missed_Penalty'].includes(event.type) && event.goalType === 'Penalty'
            ).length;
            const date = match.matchDate && match.matchDate !== 'TBA' ? new Date(match.matchDate) : null;
            return {
                match,
                yellowCards,
                redCards,
                penalties,
                timestamp: date && !Number.isNaN(date.getTime()) ? date.getTime() : 0
            };
        })
        .sort((a, b) => b.timestamp - a.timestamp || b.match.id - a.match.id);
}

export function getRefereeIdFromPath(pathname) {
    const match = /^\/referee\/(\d+)\/?$/.exec(pathname);
    return match ? match[1] : null;
}

export function openRefereeCard(refereeId) {
    void openRefereePage(refereeId);
}

// Kliknutí na nominovaného rozhodčího; nominace zná jen jeho jméno.
export function openNominatedRefereeCard(matchId, role) {
    const match = refereeAssignmentsData.find(item => item.id === matchId) ||
        matchesData.find(item => item.id === matchId);
    if (match?.[role]) void openRefereePage(null, { name: match[role] });
}

// Profil rozhodčího je samostatná stránka /referee/<id>, stejně jako profil hráče.
export async function openRefereePage(refereeId, { name = null, updateHistory = true } = {}) {
    // Portál nemá seznam rozhodčích, profil si proto vyžádá ze serveru.
    let referee = refereesData.find(item => name
        ? item.robloxNick === name
        : String(item.id) === String(refereeId));
    if (!referee) {
        const startPath = window.location.pathname;
        try {
            referee = await apiGetRefereeProfile(name ? { name } : { id: refereeId });
        } catch (error) {
            showToast(`Profil rozhodčího se nepodařilo otevřít: ${error.message}`, true);
            return;
        }
        // Uživatel mezitím odešel jinam.
        if (window.location.pathname !== startPath) return;
    }

    const refereePath = `/referee/${encodeURIComponent(referee.id)}`;
    const historyState = { cvflRefereeId: referee.id, cvflRefereeName: referee.robloxNick };
    if (window.location.pathname === refereePath || !updateHistory) {
        window.history.replaceState(historyState, '', refereePath);
    } else {
        window.history.pushState(historyState, '', refereePath);
    }
    renderRefereePage(referee);
}

function formatShortDate(timestamp) {
    return timestamp ? new Date(timestamp).toLocaleDateString('cs-CZ', {
        day: '2-digit', month: '2-digit', year: '2-digit'
    }) : '–';
}

function renderRefereeMatchRow({ match, yellowCards, redCards, penalties, timestamp }) {
    const homeScore = Number(match.homeScore) || 0;
    const awayScore = Number(match.awayScore) || 0;
    const homeWins = homeScore > awayScore;
    const awayWins = awayScore > homeScore;
    const teamRow = (teamId, fallback, score, isWinner) => {
        const team = teamsData.find(item => Number(item.id) === Number(teamId));
        return `
        <div class="flex min-w-0 items-center justify-between gap-2 text-base leading-6 ${isWinner ? 'font-black text-white' : 'font-semibold text-gray-300'}">
            <div class="flex min-w-0 overflow-hidden">
                ${team ? getTeamProfileLinkMarkup(team, { logoClassName: 'h-5 w-5', className: 'gap-2', useShortName: true }) : fallback}
            </div>
            <span class="mr-4 shrink-0 font-black tabular-nums text-white">${score}</span>
        </div>`;
    };
    const statCell = (value, activeClass, title) =>
        `<span class="text-center text-base font-black tabular-nums ${value ? activeClass : 'text-gray-600'}" title="${title}">${value}</span>`;

    return `
        <article data-public-match="${match.id}" class="referee-match-grid cursor-pointer border-t border-[#1e307d]/70 px-3 py-3 transition hover:bg-[#13236b]/40 first:border-t-0">
            <div class="min-w-0 text-xs leading-tight text-gray-400">
                <div class="whitespace-nowrap tabular-nums">${formatShortDate(timestamp)}</div>
                <div class="truncate">${escapeTeamName(match.competition || 'Soutěž neuvedena')}${match.status === 'In_Progress' ? ' · Probíhá' : ''}</div>
            </div>
            <div class="min-w-0 space-y-1">
                ${teamRow(match.homeTeamId, 'Domácí tým', homeScore, homeWins)}
                ${teamRow(match.awayTeamId, 'Hostující tým', awayScore, awayWins)}
            </div>
            ${statCell(yellowCards, 'text-yellow-300', 'Žluté karty')}
            ${statCell(redCards, 'text-red-400', 'Červené karty')}
            ${statCell(penalties, 'text-white', 'Penalty')}
        </article>`;
}

function renderRefereePage(referee) {
    const content = document.getElementById('player-profile-content');
    if (!content) return;

    const history = getRefereeMatchHistory(referee);
    const appearances = Number(referee.matchStats?.appearances ?? history.length);
    const total = key => Number(referee.matchStats?.[key] ?? history.reduce((sum, item) => sum + item[key], 0));
    const average = key => appearances ? (total(key) / appearances).toFixed(2).replace('.', ',') : '0,00';
    const isSuspended = referee.status === 'Suspended';
    const statBox = (label, value, valueClass) => `
        <div>
            <span class="block text-gray-400">${label}</span>
            <span class="text-lg font-black ${valueClass}">${value}</span>
        </div>`;

    content.innerHTML = `
        <div class="player-profile-hero flex items-center gap-3 sm:gap-4 sm:px-6">
            <div class="relative h-20 w-20 shrink-0 overflow-hidden rounded-2xl bg-white shadow-lg sm:h-24 sm:w-24">
                <img id="referee-card-avatar-${referee.id}" alt="${escapeTeamName(referee.robloxNick)} Roblox avatar" class="hidden h-full w-full bg-white object-cover">
                <div class="flex h-full w-full items-center justify-center bg-white text-3xl text-gray-500"><i class="fa-solid fa-user-ninja"></i></div>
            </div>
            <div class="grid min-h-20 min-w-0 grid-rows-[1fr_auto_1fr] sm:min-h-24">
                <div class="max-w-full self-start overflow-x-auto text-xs font-bold uppercase text-white">Rozhodčí · Licence ${escapeTeamName(referee.license || '—')}</div>
                <h2 class="min-w-0 break-words text-xl font-black leading-none text-white sm:text-5xl">${escapeTeamName(referee.robloxNick)}</h2>
                <div class="flex min-w-0 items-center gap-3 self-end">
                    <p class="flex min-w-0 items-center gap-1.5 text-xs text-white"><i class="fa-brands fa-discord text-gray-300"></i><span class="truncate">${escapeTeamName(referee.discordNick || 'Discord účet není propojen')}</span></p>
                    ${isSuspended ? '<span class="inline-flex rounded border border-red-500/40 bg-red-500/20 px-2 py-0.5 text-[10px] font-bold uppercase text-red-200">Suspendován</span>' : ''}
                </div>
            </div>
        </div>
        ${isSuspended ? `<section class="player-profile-body p-4 text-xs sm:p-6">
            <article class="rounded-xl border border-red-500/30 bg-red-500/10 p-3">
                <span class="font-black text-red-200">Suspendovaný rozhodčí</span>
                <p class="mt-1 text-gray-300">${escapeTeamName(referee.suspensionReason || 'Důvod nebyl uveden.')}</p>
            </article>
        </section>` : ''}

        <section class="player-matches space-y-2 pb-6">
            <div class="flex items-center justify-between gap-2">
                <h3 class="text-xl font-black uppercase tracking-wide text-white sm:text-2xl">Poslední utkání</h3>
            </div>
            ${history.length ? `
                <div class="overflow-hidden border-y border-[#1e307d]">
                    <div class="referee-match-grid border-b border-[#1e307d] py-1.5 text-sm font-bold uppercase text-gray-400">
                        <span></span>
                        <span></span>
                        <span class="text-center" title="Žluté karty"><span class="mx-auto block h-4 w-3 rounded-sm bg-yellow-400"></span></span>
                        <span class="text-center" title="Červené karty"><span class="mx-auto block h-4 w-3 rounded-sm bg-red-500"></span></span>
                        <span class="text-center" title="Penalty">PEN</span>
                    </div>
                    ${history.slice(0, 10).map(renderRefereeMatchRow).join('')}
                </div>
            ` : '<p class="rounded-xl border border-[#1e307d] bg-[#13236b]/50 p-4 text-center text-gray-400">Rozhodčí zatím nemá evidované utkání.</p>'}
        </section>
        <div class="player-profile-body space-y-4 p-4 text-xs sm:p-6">
            <div class="grid grid-cols-2 gap-2 p-3 bg-[#13236b] rounded-xl border border-[#1e307d] text-center">
                ${statBox('Odpískaná utkání', appearances, 'text-[#aefb12]')}
                ${statBox('Stav licence', isSuspended ? 'Suspendován' : 'Aktivní', isSuspended ? 'text-red-300' : 'text-[#05fda3]')}
            </div>
            <h3 class="border-b border-[#1e307d] pb-2 font-black uppercase tracking-wide text-white">Průměr na utkání</h3>
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 p-3 bg-[#13236b] rounded-xl border border-[#1e307d] text-center">
                ${statBox('Hodnocení', '—', 'text-amber-300')}
                ${statBox('Penalty', average('penalties'), 'text-[#aefb12]')}
                ${statBox('Žluté karty', average('yellowCards'), 'text-yellow-300')}
                ${statBox('Červené karty', average('redCards'), 'text-red-400')}
            </div>
            ${isRozhodciSite() ? '<button type="button" onclick="switchTab(\'referees\')" class="font-bold text-gray-300 hover:underline">← Zpět na rozhodčí</button>' : ''}
        </div>
    `;

    showPlayerPage();
    const avatar = document.getElementById(`referee-card-avatar-${referee.id}`);
    apiGetRobloxRefereeAvatar(referee.id).then(avatarUrl => {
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
        console.warn(`Roblox avatar rozhodčího ${referee.id} není dostupný:`, error.message);
    });
}

// Známé oba týmy i stadion a zápas není odložený (termín se kontroluje zvlášť).
function isReadyForNomination(match) {
    return match.status !== 'Postponed' &&
        Boolean(match.homeTeamId && match.awayTeamId) &&
        Boolean(match.stadium) && match.stadium !== 'TBD';
}

// Adresy avatarů nominovaných, aby se při překreslení neptaly serveru znovu ani neproblikávaly
const nominatedAvatarUrls = new Map();
const nominatedAvatarRequests = new Map();

function loadNominatedAvatars(container) {
    container.querySelectorAll('[data-referee-avatar]').forEach(slot => {
        const name = slot.dataset.refereeAvatar;
        if (!nominatedAvatarRequests.has(name)) {
            nominatedAvatarRequests.set(name, apiGetRobloxRefereeAvatarByName(name).then(url => {
                if (url) nominatedAvatarUrls.set(name, url);
                return url;
            }).catch(error => {
                nominatedAvatarRequests.delete(name);
                console.warn(`Roblox avatar rozhodčího ${name} není dostupný:`, error.message);
                return null;
            }));
        }
        nominatedAvatarRequests.get(name).then(url => {
            if (url && slot.isConnected) slot.innerHTML = `<img src="${escapeTeamName(url)}" alt="">`;
        });
    });
}

// Obsazené místo v nominaci bez možnosti úprav: avatar, role a jméno; klik otevře profil rozhodčího.
function getNominatedRefereeMarkup(match, role, label) {
    const name = match[role];
    const url = name ? nominatedAvatarUrls.get(name) : null;
    const avatar = url
        ? `<img src="${escapeTeamName(url)}" alt="">`
        : '<i class="fa-solid fa-user-ninja"></i>';
    const content = `
        <span class="referee-chip-avatar" ${name && !url ? `data-referee-avatar="${escapeTeamName(name)}"` : ''}>${avatar}</span>
        <span class="min-w-0">
            <span class="referee-chip-role">${label}</span>
            <span class="referee-chip-name ${name ? '' : 'is-empty'}">${escapeTeamName(name || 'Nenominován')}</span>
        </span>`;
    return name
        ? `<button type="button" onclick="openNominatedRefereeCard(${match.id}, '${role}')" class="referee-chip">${content}</button>`
        : `<div class="referee-chip">${content}</div>`;
}

export function renderRefereeAssignments() {
    const container = document.getElementById('referee-assignments-list');
    if (!container) return;
    const canManage = canManageReferees();
    // Na portálu (Delegace) sloupec rozhodčích končí na stejné lince jako datum.
    const isPortal = !isRozhodciSite();

    const assignmentSource = canManage ? matchesData : refereeAssignmentsData;
    const unfinishedMatches = assignmentSource.filter(m =>
        m.status !== 'Completed' &&
        m.matchDate &&
        !['TBA', 'TBD'].includes(String(m.matchDate).trim().toUpperCase()) &&
        !Number.isNaN(Date.parse(m.matchDate)) &&
        // Na portálu (Delegace) utkání s nominací a plně naplánovaná utkání, která na ni čekají.
        (isRozhodciSite() || [m.referee, m.delegate, m.fourthRef, m.var].some(Boolean) || isReadyForNomination(m))
    );

    if (unfinishedMatches.length === 0) {
        container.innerHTML = `<div class="p-4 text-center text-gray-400 text-xs">${isRozhodciSite() ? 'Nejsou žádná utkání s určeným termínem, která by čekala na nominaci.' : 'Zatím nejsou naplánovaná žádná utkání ani zveřejněné nominace.'}</div>`;
        return;
    }

    container.innerHTML = unfinishedMatches.map(m => {
        const home = teamsData.find(t => t.id === m.homeTeamId);
        const away = teamsData.find(t => t.id === m.awayTeamId);

        const roundLabel = m.competition === 'MOL Cup' ? m.cupStage :
            m.competition === 'Baráž o 1. Ligu' ? `${Number(m.round) === 2 ? 'Odveta' : '1. zápas'} baráže` :
                `${m.round}. Kolo`;
        const d = (m.matchDate && m.matchDate !== 'TBA') ? new Date(m.matchDate) : null;
        const validDate = d && !Number.isNaN(d.getTime());
        const matchDateFormatted = m.matchDate === 'TBA' ? 'TBA' : validDate
            ? `${d.toLocaleDateString('cs-CZ', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })} · ${d.toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' })}`
            : 'Termín TBD';

        return `
            <div class="border-b border-[#1e307d]/60 py-4 last:border-b-0 space-y-3">
                <div class="flex flex-wrap justify-between items-center gap-2 text-xs">
                    <span class="font-bold text-[#aefb12]">${isPortal ? getCompetitionLinkMarkup(m) : escapeTeamName(m.competition)} - ${escapeTeamName(roundLabel)}</span>
                </div>
                <div class="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] ${isPortal ? 'md:items-stretch' : 'md:items-start'}">
                <div class="min-w-0 space-y-3">
                <div class="min-w-0 space-y-1 font-bold text-white text-sm">
                    <div class="min-w-0 overflow-hidden">${home ? getTeamProfileLinkMarkup(home, { truncate: true }) : ''}</div>
                    <div class="min-w-0 overflow-hidden">${away ? getTeamProfileLinkMarkup(away, { truncate: true }) : ''}</div>
                </div>
                <div class="flex min-w-0 items-center gap-1.5 text-xs text-gray-400">
                    <i class="fa-solid fa-location-dot shrink-0 text-[#aefb12]"></i>
                    <span class="min-w-0 truncate" title="${escapeTeamName(m.stadium && m.stadium !== 'TBD' ? m.stadium : 'Stadion zatím není určen')}">${escapeTeamName(m.stadium && m.stadium !== 'TBD' ? m.stadium : 'Stadion zatím není určen')}</span>
                </div>
                <div class="flex min-w-0 items-center gap-1.5 text-xs text-gray-400">
                    <i class="fa-regular fa-calendar shrink-0 text-[#aefb12]"></i>
                    <span>${escapeTeamName(matchDateFormatted)}</span>
                </div>
                
                </div>
                <div class="grid grid-cols-2 gap-2 ${isPortal ? 'content-between' : ''} text-xs">
                    <div class="min-w-0">
                        ${canManage ? `<span class="text-[10px] text-gray-400 block mb-1">Hlavní Rozhodčí (HR):</span>
                        <button onclick="openSlotPicker(${m.id}, 'referee')" class="w-full text-left p-2 rounded border transition flex justify-between items-center ${m.referee ? 'bg-[#0e1a4f]/50 border-[#1e307d] text-white font-bold' : 'bg-[#0e1a4f]/50 border-[#1e307d] text-gray-400 hover:border-[#aefb12]'}">
                            <span class="truncate">${escapeTeamName(m.referee || '+ Vybrat HR')}</span>
                            <i class="fa-solid fa-chevron-right text-[10px] text-gray-400"></i>
                        </button>` : getNominatedRefereeMarkup(m, 'referee', 'Hlavní rozhodčí')}
                    </div>

                    <div class="min-w-0">
                        ${canManage ? `<span class="text-[10px] text-gray-400 block mb-1">Delegát Utkání:</span>
                        <button onclick="openSlotPicker(${m.id}, 'delegate')" class="w-full text-left p-2 rounded border transition flex justify-between items-center ${m.delegate ? 'bg-[#0e1a4f]/50 border-[#1e307d] text-white font-bold' : 'bg-[#0e1a4f]/50 border-[#1e307d] text-gray-400 hover:border-amber-400'}">
                            <span class="truncate">${escapeTeamName(m.delegate || '+ Vybrat Delegáta')}</span>
                            <i class="fa-solid fa-chevron-right text-[10px]"></i>
                        </button>` : getNominatedRefereeMarkup(m, 'delegate', 'Delegát utkání')}
                    </div>

                    <div class="min-w-0">
                        ${canManage ? `<span class="text-[10px] text-gray-400 block mb-1">Čtvrtý Rozhodčí (4R):</span>
                        <button ${!m.referee && !m.fourthRef ? 'disabled title="Nejprve přiřaďte hlavního rozhodčího."' : ''} onclick="openSlotPicker(${m.id}, 'fourthRef')" class="w-full text-left p-2 rounded border transition flex justify-between items-center disabled:cursor-not-allowed disabled:opacity-40 ${m.fourthRef ? 'bg-[#0e1a4f]/50 border-[#1e307d] text-white font-bold' : 'bg-[#0e1a4f]/50 border-[#1e307d] text-gray-400 hover:border-[#05fda3]'}">
                            <span class="truncate">${escapeTeamName(m.fourthRef || '+ Vybrat 4R')}</span>
                            <i class="fa-solid fa-chevron-right text-[10px]"></i>
                        </button>` : getNominatedRefereeMarkup(m, 'fourthRef', 'Čtvrtý rozhodčí')}
                    </div>

                    <div class="min-w-0">
                        ${canManage ? `<span class="text-[10px] text-gray-400 block mb-1">Videorozhodčí (VAR):</span>
                        <button ${!m.referee && !m.var ? 'disabled title="Nejprve přiřaďte hlavního rozhodčího."' : ''} onclick="openSlotPicker(${m.id}, 'var')" class="w-full text-left p-2 rounded border transition flex justify-between items-center disabled:cursor-not-allowed disabled:opacity-40 ${m.var ? 'bg-[#0e1a4f]/50 border-[#1e307d] text-white font-bold' : 'bg-[#0e1a4f]/50 border-[#1e307d] text-gray-400 hover:border-purple-400'}">
                            <span class="truncate">${escapeTeamName(m.var || '+ Vybrat VAR')}</span>
                            <i class="fa-solid fa-chevron-right text-[10px] text-gray-400"></i>
                        </button>` : getNominatedRefereeMarkup(m, 'var', 'Videorozhodčí (VAR)')}
                    </div>
                </div>

                </div>

                ${canManage ? `<div class="flex justify-end pt-2 border-t border-[#1e307d]">
                    <button onclick="saveRefereeAssignmentsForMatch(${m.id})" class="px-4 py-1.5 bg-[#aefb12] hover:bg-opacity-90 text-[#13236b] font-black rounded-lg text-xs shadow">
                        <i class="fa-solid fa-floppy-disk mr-1"></i> Uložit Nominaci
                    </button>
                </div>` : ''}
            </div>
        `;
    }).join('');

    loadNominatedAvatars(container);
}

export async function saveRefereeAssignmentsForMatch(matchId) {
    if (!canManageReferees()) {
        showToast('Nominace může upravovat pouze vedení ligy nebo vedení rozhodčích.', true);
        return;
    }
    const match = matchesData.find(item => item.id === matchId);
    if (!match) return;
    if (!await apiSaveMatch(match)) {
        showToast('Nominaci se nepodařilo uložit do databáze.', true);
        return;
    }
    showToast("Nominace rozhodčích pro utkání byla úspěšně uložena!");
    renderRefereeAssignments();
}

export function openSlotPicker(matchId, role) {
    const match = matchesData.find(m => m.id === matchId);
    if (!match) return;
    if (!canManageReferees()) {
        showToast('Nominace může upravovat pouze vedení ligy nebo vedení rozhodčích.', true);
        return;
    }
    if (role !== 'referee' && role !== 'delegate' && !match.referee && !match[role]) {
        showToast('Nejprve přiřaďte hlavního rozhodčího.', true);
        return;
    }

    state.activeSlotMatchId = matchId;
    state.activeSlotRole = role;

    const titleEl = document.getElementById('picker-title');
    const listEl = document.getElementById('picker-list');

    const roleNames = { 'referee': 'Hlavního Rozhodčího', 'fourthRef': 'Čtvrtého Rozhodčího', 'var': 'VAR Rozhodčího', 'delegate': 'Delegáta Utkání' };
    const slotLabels = {
        'referee': 'Hlavní Rozhodčí',
        'delegate': 'Delegát Utkání',
        'fourthRef': 'Čtvrtý Rozhodčí',
        'var': 'VAR Rozhodčí'
    };
    titleEl.textContent = `Vybrat ${roleNames[role] || 'Rozhodčího'}`;

    let allowedLicenses = ['A', 'B', 'C'];
    let reqDelegate = (role === 'delegate');

    let eligible = refereesData.filter(r => r.isRegistered && r.status !== 'Suspended' && allowedLicenses.includes(r.license));
    if (reqDelegate) eligible = eligible.filter(r => r.isDelegate);

    // Zjištění, kteří rozhodčí jsou již v tomto zápase přiřazeni do jiné pozice
    const assignedRolesMap = {};
    ['referee', 'delegate', 'fourthRef', 'var'].forEach(rKey => {
        if (rKey !== role && match[rKey]) {
            assignedRolesMap[match[rKey]] = slotLabels[rKey];
        }
    });

    listEl.innerHTML = `
        <div onclick="selectRefereeForSlot(null)" class="p-3 bg-[#13236b] hover:bg-slate-700 rounded-xl cursor-pointer border border-[#1e307d] text-rose-400 font-bold flex justify-between items-center transition">
            <span>Odebrat přiřazení z této pozice</span>
            <i class="fa-solid fa-trash"></i>
        </div>
        ${eligible.length === 0 ? '<div class="p-3 text-center text-gray-400">Žádní dostupní rozhodčí splňující kritéria.</div>' : ''}
        ${eligible.map(r => {
            const alreadyAssignedRole = assignedRolesMap[r.robloxNick];
            if (alreadyAssignedRole) {
                return `
                    <div class="p-3 bg-[#0e1a4f]/70 rounded-xl border border-rose-500/30 flex justify-between items-center opacity-60 cursor-not-allowed">
                        <div>
                            <div class="font-bold text-gray-300 text-sm">${escapeTeamName(r.robloxNick)}</div>
                            <div class="text-[10px] text-rose-400 font-semibold flex items-center gap-1">
                                <i class="fa-solid fa-ban"></i> Již nominován: ${alreadyAssignedRole}
                            </div>
                        </div>
                        <span class="px-2 py-0.5 bg-rose-500/20 text-rose-300 rounded text-[10px] font-bold">Obsazen</span>
                    </div>
                `;
            }

            return `
                <div onclick="selectRefereeForSlotById(${r.id})" class="p-3 bg-[#13236b] hover:bg-[#1e307d] rounded-xl cursor-pointer border border-[#1e307d] flex justify-between items-center transition">
                    <div>
                        <div class="font-bold text-white text-sm">${escapeTeamName(r.robloxNick)}</div>
                        <div class="text-[10px] text-gray-400 font-sans">${escapeTeamName(r.discordNick)}</div>
                    </div>
                    <div class="flex items-center space-x-2">
                        <span class="px-2 py-0.5 bg-[#aefb12]/20 text-[#aefb12] rounded font-bold text-[10px]">Licence ${r.license}</span>
                    </div>
                </div>
            `;
        }).join('')}
    `;

    openModal('modal-referee-picker');
}

export function selectRefereeForSlot(refName) {
    if (!canManageReferees()) {
        showToast('Nominace může upravovat pouze vedení ligy nebo vedení rozhodčích.', true);
        return;
    }
    const match = matchesData.find(m => m.id === state.activeSlotMatchId);
    if (!match || !state.activeSlotRole) return;

    if (refName) {
        const slotLabels = {
            'referee': 'Hlavní Rozhodčí',
            'delegate': 'Delegát Utkání',
            'fourthRef': 'Čtvrtý Rozhodčí',
            'var': 'VAR Rozhodčí'
        };
        const duplicateRoleKey = ['referee', 'delegate', 'fourthRef', 'var'].find(rKey => rKey !== state.activeSlotRole && match[rKey] === refName);
        if (duplicateRoleKey) {
            showToast(`Rozhodčí ${refName} je v tomto utkání již nominován jako ${slotLabels[duplicateRoleKey]}! V jedné nominaci může být rozhodčí pouze jednou.`, true);
            return;
        }

    }

    match[state.activeSlotRole] = refName;
    showToast(`Nominace aktualizována: ${refName || 'odebráno'}.`);
    closeSpecificModal('modal-referee-picker');
    renderRefereeAssignments();
}

export function selectRefereeForSlotById(refereeId) {
    const referee = refereesData.find(item => item.id === Number(refereeId));
    if (referee) selectRefereeForSlot(referee.robloxNick);
}

export async function toggleRefereeDelegate(refereeId, checkbox) {
    const referee = refereesData.find(item => Number(item.id) === Number(refereeId));
    if (!canManageReferees()) {
        checkbox.checked = Boolean(referee?.isDelegate);
        showToast('Oprávnění delegáta může měnit pouze vedení ligy nebo vedení rozhodčích.', true);
        return;
    }
    if (!referee) {
        checkbox.checked = false;
        showToast('Rozhodčí nebyl nalezen. Obnovte seznam a zkuste akci znovu.', true);
        return;
    }

    const previousValue = Boolean(referee.isDelegate);
    const nextValue = checkbox.checked;
    checkbox.disabled = true;
    try {
        await apiSetRefereeDelegate(referee.id, nextValue);
        referee.isDelegate = nextValue;
        showToast(`Oprávnění delegáta pro ${referee.robloxNick} bylo ${nextValue ? 'zapnuto' : 'vypnuto'}.`);
        if (referee.isCurrentUser) window.location.reload();
    } catch (error) {
        checkbox.checked = previousValue;
        showToast(`Oprávnění delegáta se nepodařilo uložit: ${error.message}`, true);
    } finally {
        if (checkbox.isConnected) checkbox.disabled = false;
    }
}

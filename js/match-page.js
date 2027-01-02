/**
 * CVFL Portál - Stránka utkání (/utkani/<id>): souhrn zápasu pro všechny přihlášené role
 * Data vrací /api/match-summary/:id.
 */

import { teamsData, playersData, matchesData, stadiumsData } from './state.js';
import { apiGetMatchSummary, getStadiumImageUrl } from './api.js';
import { getCompetitionLogoMarkup } from './competitions.js';
import { getTeamLogoMarkup, escapeTeamName } from './team-logo.js';
import { isRozhodciSite } from './navigation.js';
import { getCompetitionLinkMarkup, leaveMatchProtocol, showPlayerPage } from './teams.js';
import { openRefereePage } from './referees.js';
import { matchKitsMarkup, fillClothing } from './kits.js';

const esc = value => escapeTeamName(String(value ?? ''));

const pad = value => String(value).padStart(2, '0');

function formatDate(match) {
    const raw = String(match.matchDate || '').trim();
    if (!raw || ['TBA', 'TBD'].includes(raw.toUpperCase())) return 'Termín bude upřesněn';
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) return esc(raw);
    return date.toLocaleDateString('cs-CZ', { day: 'numeric', month: 'long', year: 'numeric' });
}

function formatTime(value) {
    return value ? esc(value) : '—';
}

function eventTime(event) {
    if (event.timeStr) return esc(event.timeStr);
    if (event.minute !== null && event.minute !== undefined) return `${pad(event.minute)}:00`;
    return '—';
}

function teamSideName(match, side) {
    const team = side === 'home' ? match.home : match.away;
    return esc(team?.shortName || team?.name || (side === 'home' ? 'Domácí' : 'Hosté'));
}

// Jméno týmu jako odkaz na jeho profil
function teamLink(match, side, content = teamSideName(match, side), className = '') {
    const team = side === 'home' ? match.home : match.away;
    if (!team) return content;
    return `<a href="/tym/${Number(team.id)}" onclick="event.preventDefault(); openTeamPage(${Number(team.id)});" title="${esc(team.name)}" class="${className}">${content}</a>`;
}

// Rozhodčí v informacích o utkání otevřou profil; souhrn zná jen jméno, profil se hledá podle něj (viz openMatchPage).
function refereeLink(name, fallback) {
    if (!name) return esc(fallback);
    return `<button type="button" data-referee-name="${esc(name)}" class="text-left font-bold text-white hover:underline">${esc(name)}</button>`;
}

// Jméno hráče jako odkaz na jeho profil; souhrn zná jen přezdívku, která je v portálu jedinečná
function playerLink(nick, fallback = 'Hráč') {
    const player = nick ? playersData.find(item => item.robloxNick === nick) : null;
    if (!player) return esc(nick || fallback);
    return `<a href="/player/${Number(player.id)}" onclick="event.preventDefault(); openPlayerCard(${Number(player.id)});">${esc(nick)}</a>`;
}

// Hosté jsou vedle domácích zrcadlově (zarovnaní doprava); na mobilu jsou týmy pod sebou a obojí zůstává vlevo.
const mirrorRow = side => side === 'away' ? 'md:flex-row-reverse' : '';
const alignText = side => side === 'away' ? 'md:text-right' : '';

function teamHeading(match, side, spacing = 'mb-2') {
    return `<h4 class="${spacing} ${mirrorRow(side)} flex items-center gap-2 text-base font-black text-white">${teamLogo(match, side, 'h-6 w-6')}${teamLink(match, side, undefined, 'min-w-0 truncate')}</h4>`;
}

function teamLogo(match, side, className) {
    const summaryTeam = side === 'home' ? match.home : match.away;
    return getTeamLogoMarkup(teamsData.find(team => team.id === summaryTeam?.id), className);
}

function scoreboardTeam(match, side) {
    const content = `
        <span class="flex min-w-0 max-w-full flex-col items-center gap-3">
            ${teamLogo(match, side, 'h-16 w-16 sm:h-28 sm:w-28')}
            <span class="max-w-full break-words text-lg font-black leading-tight text-white sm:text-4xl">${teamSideName(match, side)}</span>
        </span>`;
    return teamLink(match, side, content, 'min-w-0 max-w-full');
}

function section(title, content) {
    return `
        <section class="space-y-4">
            <div class="border-b border-[#1e307d] pb-3">
                <h3 class="text-xl font-black uppercase tracking-wide text-white sm:text-2xl">${title}</h3>
            </div>
            ${content}
        </section>`;
}

// Označení brankáře (G) a kapitána (C): u hostů před jménem, u domácích za jménem.
function rosterNameWithMarks(player, side) {
    const marks = [
        player.isGK ? '<span title="Brankář">(G)</span>' : '',
        player.isCaptain ? '<span title="Kapitán">(C)</span>' : ''
    ].filter(Boolean);
    const name = playerLink(player.nick);
    if (!marks.length) return name;
    return side === 'away'
        ? `${marks.join(' ')} ${name}`
        : `${name} ${marks.join(' ')}`;
}

function rosterList(match, side) {
    const roster = side === 'home' ? match.homeRoster : match.awayRoster;
    if (!roster?.length) return `<p class="text-sm text-gray-400 ${alignText(side)}">Sestava nebyla zveřejněna.</p>`;
    const playerList = players => `<ul class="text-sm">${players.map(player => `
        <li class="${mirrorRow(side)} flex items-center gap-3 border-t border-[#1e307d]/70 px-3 py-2.5 first:border-t-0">
            <span class="w-8 shrink-0 text-center font-bold text-gray-400">${player.jersey ?? '—'}</span>
            <span class="min-w-0 break-words font-bold text-white">${rosterNameWithMarks(player, side)}</span>
        </li>`).join('')}</ul>`;
    const starters = roster.filter(player => player.isStarter);
    const substitutes = roster.filter(player => !player.isStarter);
    // Bez označeného základu není co rozdělovat.
    if (!starters.length) return playerList(roster);
    const group = (title, players) => players.length ? `
        <div>
            <h5 class="${alignText(side)} mb-1 text-xs font-bold uppercase tracking-wide text-gray-400">${title}</h5>
            ${playerList(players)}
        </div>` : '';
    return `<div class="space-y-5">${group('Základní sestava', starters)}${group('Střídačka', substitutes)}</div>`;
}

function staffList(match, side) {
    const staff = side === 'home' ? match.homeStaff : match.awayStaff;
    if (!staff?.length) return `<p class="text-sm text-gray-400 ${alignText(side)}">Realizační tým nebyl zveřejněn.</p>`;
    // Vedoucí týmu je samostatná role, člen s další rolí je proto v seznamu dvakrát.
    const rows = staff.flatMap(member => [
        ...(member.role || !member.isTeamLeader ? [{ name: member.name, role: member.role }] : []),
        ...(member.isTeamLeader && member.role !== 'Vedoucí týmu' ? [{ name: member.name, role: 'Vedoucí týmu' }] : [])
    ]);
    return `<ul class="text-sm">${rows.map(({ name, role }) => `
        <li class="${alignText(side)} border-t border-[#1e307d]/70 px-3 py-2.5 font-bold text-white first:border-t-0">
            ${esc(name || 'Neuvedeno')}${role ? ` <span class="text-gray-400">${esc(role)}</span>` : ''}
        </li>`).join('')}</ul>`;
}

function table(headers, rows, emptyText) {
    if (!rows.length) return `<p class="text-sm text-gray-400">${emptyText}</p>`;
    return `
        <div class="overflow-x-auto">
            <table class="w-full min-w-[28rem] text-left text-sm">
                <thead class="text-xs uppercase text-gray-400">
                    <tr>${headers.map(header => `<th class="p-2">${header}</th>`).join('')}</tr>
                </thead>
                <tbody class="divide-y divide-[#1e307d]">${rows.join('')}</tbody>
            </table>
        </div>`;
}

// Dresy se ukazují jen u neodehraných zápasů, u starých by mohly být už jiné.
function kitsSection(match) {
    const stored = matchesData.find(item => item.id === match.id);
    if (stored?.status === 'Completed') return '';
    const team = side => teamsData.find(item => item.id === match[side]?.id);
    const content = matchKitsMarkup(team('home'), team('away'));
    return content ? section('Dresy', `<div class="space-y-4">${content}</div>`) : '';
}

function renderMatch(match) {
    const homeScore = match.isPlayed ? match.homeScore : '—';
    const awayScore = match.isPlayed ? match.awayScore : '—';
    const stage = match.cupStage || (match.round ? `${match.round}. kolo` : '');
    const hasPenalties = Number(match.homePenaltyScore) || Number(match.awayPenaltyScore);

    const scoreboard = `
        <div class="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 text-center sm:gap-8">
            ${scoreboardTeam(match, 'home')}
            <div>
                <strong class="block whitespace-nowrap text-4xl font-black tabular-nums text-white sm:text-7xl">${homeScore} : ${awayScore}</strong>
                ${hasPenalties ? `<p class="mt-2 text-sm font-bold text-amber-300">Penalty ${match.homePenaltyScore}:${match.awayPenaltyScore}</p>` : ''}
                ${match.isForfeited ? `<p class="mt-2 text-xs font-bold text-red-300">Kontumace${match.forfeitReason ? ` – ${esc(match.forfeitReason)}` : ''}</p>` : ''}
            </div>
            ${scoreboardTeam(match, 'away')}
        </div>`;

    const info = [
        ['Datum', formatDate(match)],
        ['Začátek', formatTime(match.startTime)],
        ['Konec', formatTime(match.endTime)],
        ['Stadion', esc(match.stadium && match.stadium !== 'TBD' ? match.stadium : '—')],
        ['Diváci', match.spectators ?? '—'],
        ['Hlavní rozhodčí', refereeLink(match.referee, 'Nenominován')],
        ['4. rozhodčí', refereeLink(match.fourthRef, '—')],
        ['VAR', refereeLink(match.var, '—')],
        ['Delegát', refereeLink(match.delegate, '—')]
    ];

    const events = match.events || [];
    const goals = events.filter(event => ['Goal', 'Disallowed_Goal', 'Missed_Penalty'].includes(event.type));
    const subs = events.filter(event => event.type === 'Substitution');
    const cards = events.filter(event => event.type?.includes?.('Card') || ['Yellow', 'Red', 'Second_Yellow'].includes(event.type));
    const kicks = events.filter(event => event.type === 'Penalty_Kick');

    const goalRows = goals.map(event => {
        const isDisallowed = event.type === 'Disallowed_Goal';
        const isMissed = event.type === 'Missed_Penalty';
        const typeLabel = isDisallowed ? 'Neuznáno (VAR)' : isMissed ? 'Neproměněná penalta'
            : event.goalType === 'Penalty' ? 'Penalta' : event.goalType === 'Own' ? 'Vlastní' : 'Běžný';
        return `<tr>
            <td class="p-2 font-bold text-white">${teamLink(match, event.teamSide)}</td>
            <td class="p-2 text-gray-300">${eventTime(event)}</td>
            <td class="p-2 ${isDisallowed || isMissed ? 'font-bold text-red-300' : 'text-gray-300'}">${typeLabel}</td>
            <td class="p-2 font-bold text-white"><span class="${isDisallowed ? 'text-gray-400 line-through' : ''}">${playerLink(event.scorer, 'Hráč')}</span>${event.goalType === 'Own' ? ' <span class="text-xs font-normal text-purple-400">(vlastní gól)</span>' : ''}
                ${isDisallowed && event.reason ? `<span class="block text-xs font-normal text-gray-400">Důvod: ${esc(event.reason)}</span>` : ''}</td>
            <td class="p-2 text-gray-300">${playerLink(event.assist, event.goalType === 'Regular' && !isDisallowed ? 'Bez asistence' : '—')}</td>
        </tr>`;
    });

    const subRows = subs.map(event => `<tr>
        <td class="p-2 font-bold text-white">${teamLink(match, event.teamSide)}</td>
        <td class="p-2 text-gray-300">${eventTime(event)}</td>
        <td class="p-2 text-white">${playerLink(event.playerOut, '—')}</td>
        <td class="p-2 text-white">${playerLink(event.playerIn, '—')}</td>
    </tr>`);

    const cardRows = cards.map(event => {
        const kind = event.cardKind === 'Second_Yellow' || event.type === 'Second_Yellow_Card' ? '2. žlutá'
            : event.cardKind === 'Yellow' || event.type === 'Yellow_Card' ? 'Žlutá'
                : 'Červená';
        const kindClass = kind === 'Žlutá' ? 'text-yellow-300' : kind === '2. žlutá' ? 'text-amber-400' : 'text-[#f33332]';
        return `<tr>
            <td class="p-2 font-bold text-white">${teamLink(match, event.teamSide)}</td>
            <td class="p-2 text-gray-300">${eventTime(event)}</td>
            <td class="p-2 text-white">${event.isStaff ? esc(event.person) : playerLink(event.person)}${event.isStaff ? ' <span class="text-xs text-amber-300">(RT)</span>' : ''}</td>
            <td class="p-2 font-bold ${kindClass}">${kind}</td>
            <td class="p-2 text-gray-300">${esc(event.reason || '—')}</td>
        </tr>`;
    });

    const kickRows = kicks.map(event => `<tr>
        <td class="p-2 font-bold text-white">${teamLink(match, event.teamSide)}</td>
        <td class="p-2 text-white">${playerLink(event.kicker, 'Hráč')}</td>
        <td class="p-2 text-gray-300">${playerLink(event.goalkeeper, 'Neuveden')}</td>
        <td class="p-2 font-bold ${event.scored ? 'text-[#aefb12]' : 'text-red-300'}">${event.scored ? 'Proměněna' : 'Neúspěšná'}</td>
    </tr>`);

    return `
        <div class="space-y-6 pb-6 pt-4 sm:pb-10">
            <p class="flex items-center justify-center gap-2 text-center text-sm font-black uppercase tracking-wider text-[#aefb12]">${getCompetitionLogoMarkup(match.competition, 'h-6 w-6')}<span>${isRozhodciSite() ? esc(match.competition) : getCompetitionLinkMarkup(match)}${stage ? ` · ${esc(stage)}` : ''}</span></p>
            ${scoreboard}
        </div>

        ${section('Informace o utkání', `
            <dl class="grid grid-cols-2 gap-x-6 gap-y-5 text-base sm:grid-cols-3">
                ${info.map(([label, value]) => `
                    <div class="min-w-0">
                        <dt class="text-xs text-gray-400">${label}</dt>
                        <dd class="mt-1 break-words font-bold text-white">${value}</dd>
                    </div>`).join('')}
            </dl>`)}

        ${kitsSection(match)}

        ${section('Sestavy týmů', `
            <div class="grid grid-cols-1 gap-6 md:grid-cols-2 md:gap-x-12">
                <div>
                    ${teamHeading(match, 'home', 'mb-6')}
                    ${rosterList(match, 'home')}
                </div>
                <div>
                    ${teamHeading(match, 'away', 'mb-6')}
                    ${rosterList(match, 'away')}
                </div>
            </div>`)}

        ${section('Realizační tým', `
            <div class="grid grid-cols-1 gap-6 md:grid-cols-2 md:gap-x-12">
                <div>
                    ${teamHeading(match, 'home')}
                    ${staffList(match, 'home')}
                </div>
                <div>
                    ${teamHeading(match, 'away')}
                    ${staffList(match, 'away')}
                </div>
            </div>`)}

        ${kicks.length ? section('Penaltový rozstřel', table(['Tým', 'Hráč', 'Brankář', 'Výsledek'], kickRows, '')) : ''}
        ${section('Střídání', table(['Tým', 'Čas', 'Odchází', 'Nastupuje'], subRows, 'Žádná střídání nebyla zaznamenána.'))}
        ${section('Branky a asistence', table(['Tým', 'Čas', 'Typ', 'Střelec', 'Asistence'], goalRows, 'Zatím nejsou zaznamenané žádné branky.'))}
        ${section('Karty', table(['Tým', 'Čas', 'Osoba', 'Karta', 'Důvod'], cardRows, 'Zatím nejsou zaznamenané žádné karty.'))}
    `;
}

// Pozadí hlavičky je fotka stadionu utkání; bez fotky zůstane výchozí pozadí z CSS.
function setMatchBackground(stadiumName) {
    const page = document.getElementById('tab-match');
    const stadium = stadiumsData.find(item => item.name === stadiumName && item.hasImage);
    if (stadium) page?.style.setProperty('--tab-page-background', `url("${getStadiumImageUrl(stadium)}")`);
    else page?.style.removeProperty('--tab-page-background');
}

export function getMatchSummaryIdFromPath(pathname) {
    const match = /^\/utkani\/(\d+)\/?$/.exec(pathname);
    return match ? match[1] : null;
}

export async function openMatchPage(matchId, { updateHistory = true } = {}) {
    const content = document.getElementById('match-page-content');
    if (!content || !leaveMatchProtocol()) return;

    const matchPath = `/utkani/${encodeURIComponent(matchId)}`;
    if (window.location.pathname !== matchPath) {
        if (updateHistory) window.history.pushState(null, '', matchPath);
        else window.history.replaceState(null, '', matchPath);
    }
    content.innerHTML = '<p class="py-16 text-center text-gray-400">Načítám utkání…</p>';
    setMatchBackground(matchesData.find(match => String(match.id) === String(matchId))?.stadium);
    showPlayerPage('tab-match');

    let html;
    let summary = null;
    try {
        summary = await apiGetMatchSummary(matchId);
        html = renderMatch(summary);
    } catch (error) {
        html = `<p class="py-16 text-center text-gray-400">${esc(error.message || 'Souhrn utkání se nepodařilo načíst.')}</p>`;
    }
    // Uživatel mezitím mohl odejít jinam.
    if (window.location.pathname !== matchPath) return;
    if (summary) setMatchBackground(summary.stadium);
    // Jeden posluchač na celý obsah; klik na jméno rozhodčího otevře jeho profil.
    content.onclick = event => {
        const button = event.target.closest('[data-referee-name]');
        if (button) void openRefereePage(null, { name: button.dataset.refereeName });
    };
    content.innerHTML = html;
    fillClothing(content);
}

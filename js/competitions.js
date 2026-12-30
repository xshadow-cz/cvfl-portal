/**
 * CVFL Portál - Soutěže, Tabulky a Pravidla Pořadí
 */

import { state, teamsData, matchesData } from './state.js';
import { getTeamProfileLinkMarkup, getTeamShortName, getTeamLogoMarkup, escapeTeamName } from './team-logo.js';
import { getMatchStatusLabel } from './match-status.js';

const selectedLeagueFixtureRounds = new Map();

// Názvy týmů v tabulce: celý název -> zkratka -> jen logo. Úroveň se volí pro celou tabulku:
// pokud se jeden tým nevejde, všechny týmy v tabulce se zobrazí ve stejné (menší) úrovni.
function fitStandingsTeamNames(root = document) {
    const tables = [
        ...(root.matches?.('table.standings-table') ? [root] : []),
        ...root.querySelectorAll('table.standings-table')
    ];
    tables.forEach(fitStandingsTable);
}

function fitStandingsTable(table) {
    const names = [...table.querySelectorAll('[data-team-full]')];
    if (!names.length) return;
    const hasLogo = name => Boolean(name.parentElement?.querySelector('img'));
    const fits = name => name.scrollWidth <= name.clientWidth + 1;

    // 0 = celý název, 1 = zkratka, 2 = jen logo
    let level = 0;
    names.forEach(name => {
        name.classList.remove('hidden');
        name.textContent = name.dataset.teamFull;
        if (fits(name)) return;
        name.textContent = name.dataset.teamShort;
        level = Math.max(level, fits(name) ? 1 : (hasLogo(name) ? 2 : 1));
    });

    names.forEach(name => {
        name.textContent = level >= 1 ? name.dataset.teamShort : name.dataset.teamFull;
        name.classList.toggle('hidden', level === 2 && hasLogo(name));
    });
}

// Přepočet při změně šířky tabulky (změna okna, přepnutí na záložku, která byla skrytá)
const standingsResizeObserver = new ResizeObserver(entries => {
    entries.forEach(entry => fitStandingsTeamNames(entry.target));
});

function observeStandingsTables(root) {
    standingsResizeObserver.disconnect();
    root.querySelectorAll('table.standings-table').forEach(table => standingsResizeObserver.observe(table));
}
const selectedPlayoffFixtureRounds = new Map();
// Pevné šířky sloupců; null = sloupec týmu, který zabere zbývající místo a ostatní sloupce tlačí doprava.
const standingsColumnWidths = ['3rem', null, '3rem', '3rem', '3rem', '3rem', '4.5rem', '3.5rem', '11rem', '4rem'];

function renderStandingsColgroup() {
    return `<colgroup>${standingsColumnWidths.map(width => `<col${width ? ` style="width:${width}"` : ''}>`).join('')}</colgroup>`;
}

function getRegularLeagueMatches(competition) {
    return matchesData.filter(match =>
        match.competition === competition &&
        !String(match.cupStage || '').startsWith('Skupina o ') &&
        Number.isInteger(Number(match.round)) &&
        Number(match.round) > 0
    );
}

function getLeagueFixtureRounds(competition) {
    return [...new Set(getRegularLeagueMatches(competition).map(match => Number(match.round)))]
        .sort((a, b) => a - b);
}

function formatLeagueFixtureDate(match) {
    const rawDate = String(match.matchDate || '').trim();
    if (!rawDate || ['TBA', 'TBD'].includes(rawDate.toUpperCase())) return 'Termín bude upřesněn';
    const date = new Date(rawDate);
    if (Number.isNaN(date.getTime())) return escapeTeamName(rawDate);
    return `${date.toLocaleDateString('cs-CZ', { day: 'numeric', month: 'short' })} · ${date.toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' })}`;
}

function renderLeagueFixtureMatch(match, { compact = false } = {}) {
    const home = teamsData.find(team => String(team.id) === String(match.homeTeamId));
    const away = teamsData.find(team => String(team.id) === String(match.awayTeamId));
    const hasScore = ['Completed', 'In_Progress'].includes(match.status) &&
        match.homeScore !== null && match.homeScore !== undefined && match.homeScore !== '' &&
        match.awayScore !== null && match.awayScore !== undefined && match.awayScore !== '';
    const score = hasScore
        ? `${match.homeScore}:${match.awayScore}`
        : match.status === 'Postponed' ? 'Odloženo' : '—';
    // Celý zápas vede na souhrn utkání; odkazy na týmy zůstávají na profilech týmů
    return `<article data-public-match="${match.id}" class="grid cursor-pointer grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 py-4 transition hover:bg-[#13236b]/40 sm:gap-x-6">
        <div class="min-w-0 justify-self-end text-right">
            ${home ? getTeamProfileLinkMarkup(home, { useShortName: true, logoClassName: 'h-6 w-6 sm:h-7 sm:w-7' }) : `<span class="text-sm text-gray-300">${compact ? 'TBD' : 'Domácí'}</span>`}
        </div>
        <strong class="whitespace-nowrap rounded-lg bg-[#13236b] px-3 py-2 text-center text-base font-black text-white sm:px-4 sm:text-lg">${score}</strong>
        <div class="min-w-0 justify-self-start">
            ${away ? getTeamProfileLinkMarkup(away, { useShortName: true, logoClassName: 'h-6 w-6 sm:h-7 sm:w-7' }) : `<span class="text-sm text-gray-300">${compact ? 'TBD' : 'Hosté'}</span>`}
        </div>
        <div class="col-span-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-gray-400">
            <span>${formatLeagueFixtureDate(match)}</span>
            ${match.stadium && !['TBA', 'TBD'].includes(String(match.stadium).trim().toUpperCase()) ? `<span><i class="fa-solid fa-location-dot mr-1" aria-hidden="true"></i>${escapeTeamName(match.stadium)}</span>` : ''}
        </div>
    </article>`;
}

function renderLeagueFixtures(competition) {
    const matches = getRegularLeagueMatches(competition);
    const rounds = getLeagueFixtureRounds(competition);
    if (!rounds.length) {
        return `<section class="mt-8 border-t border-[#1e307d] pt-5">
            <h3 class="text-lg font-black text-white">Program soutěže</h3>
            <p class="mt-3 text-sm text-gray-400">Zatím nejsou naplánována žádná utkání této soutěže.</p>
        </section>`;
    }

    let selectedRound = selectedLeagueFixtureRounds.get(competition);
    if (!rounds.includes(selectedRound)) {
        const now = Date.now();
        const scheduled = matches
            .filter(match => match.status === 'Scheduled')
            .sort((a, b) => {
                const aTime = Date.parse(a.matchDate);
                const bTime = Date.parse(b.matchDate);
                const aFuture = Number.isFinite(aTime) && aTime > now;
                const bFuture = Number.isFinite(bTime) && bTime > now;
                if (aFuture && bFuture) return aTime - bTime;
                if (aFuture !== bFuture) return aFuture ? -1 : 1;
                return Number(a.round) - Number(b.round);
            })[0];
        selectedRound = scheduled ? Number(scheduled.round) : rounds[rounds.length - 1];
        selectedLeagueFixtureRounds.set(competition, selectedRound);
    }

    const roundIndex = rounds.indexOf(selectedRound);
    const roundMatches = matches
        .filter(match => Number(match.round) === selectedRound)
        .sort((a, b) => {
            const aTime = Date.parse(a.matchDate);
            const bTime = Date.parse(b.matchDate);
            const aValid = Number.isFinite(aTime);
            const bValid = Number.isFinite(bTime);
            if (aValid && bValid) return aTime - bTime;
            if (aValid !== bValid) return aValid ? -1 : 1;
            return Number(a.id) - Number(b.id);
        });

    return `<section class="mt-8 border-t border-[#1e307d] pt-5">
        <div class="flex flex-wrap items-center justify-between gap-3">
            <h3 class="text-lg font-black text-white">Program soutěže</h3>
            <div class="flex items-center gap-3">
                <button type="button" data-fixture-round-step="-1" data-fixture-competition="${competition}" data-fixture-round="${selectedRound}" aria-label="Zobrazit předchozí kolo" ${roundIndex === 0 ? 'disabled' : ''} class="inline-flex items-center gap-2 rounded-lg border border-[#1e307d] px-3 py-2 text-sm font-bold text-gray-200 transition hover:bg-[#13236b] disabled:cursor-not-allowed disabled:opacity-40">
                    <i class="fa-solid fa-arrow-left" aria-hidden="true"></i><span>Předchozí kolo</span>
                </button>
                <strong class="whitespace-nowrap text-sm text-white">${selectedRound}. kolo</strong>
                <button type="button" data-fixture-round-step="1" data-fixture-competition="${competition}" data-fixture-round="${selectedRound}" aria-label="Zobrazit následující kolo" ${roundIndex === rounds.length - 1 ? 'disabled' : ''} class="inline-flex items-center gap-2 rounded-lg border border-[#1e307d] px-3 py-2 text-sm font-bold text-gray-200 transition hover:bg-[#13236b] disabled:cursor-not-allowed disabled:opacity-40">
                    <span>Další kolo</span><i class="fa-solid fa-arrow-right" aria-hidden="true"></i>
                </button>
            </div>
        </div>
        <div class="mt-4 divide-y divide-[#1e307d]">
            ${roundMatches.length ? roundMatches.map(renderLeagueFixtureMatch).join('') : '<p class="py-5 text-sm text-gray-400">Pro toto kolo zatím nejsou evidována žádná utkání.</p>'}
        </div>
    </section>`;
}

function getPlayoffGroupMatches(groupName) {
    const stagePrefix = `${groupName} — `;
    return matchesData.filter(match =>
        match.competition === 'CVFL 1. Liga' &&
        String(match.cupStage || '').startsWith(stagePrefix)
    );
}

function getPlayoffMatchRound(match) {
    const round = /\u2014\s*(\d+)\.\s*kolo$/i.exec(String(match.cupStage || ''));
    return round ? Number(round[1]) : null;
}

// Sekce soutěží a jejich záložky; sekce řídí viditelnost v administraci
export const COMPETITION_SECTION_TABS = {
    nadstavba: ['titul', 'udrzeni'],
    baraz: ['baraz'],
    molcup: ['molcup']
};
// Skupina o titul a skupina o udržení mají každá vlastní záložku, tabulku a program
const PLAYOFF_TAB_GROUPS = { titul: 'Skupina o titul', udrzeni: 'Skupina o udržení' };

function renderPlayoffFixtures(groupName) {
    const matches = getPlayoffGroupMatches(groupName);
    const rounds = [...new Set(matches.map(getPlayoffMatchRound).filter(Number.isInteger))]
        .sort((a, b) => a - b);

    if (!rounds.length) {
        return `<section class="mt-8 border-t border-[#1e307d] pt-5">
            <h3 class="text-lg font-black text-white">Program skupiny</h3>
            <p class="mt-3 text-sm text-gray-400">Zatím nejsou naplánována žádná utkání této skupiny.</p>
        </section>`;
    }

    let selectedRound = selectedPlayoffFixtureRounds.get(groupName);
    if (!rounds.includes(selectedRound)) {
        const now = Date.now();
        const scheduled = matches
            .filter(match => match.status === 'Scheduled')
            .sort((a, b) => {
                const aTime = Date.parse(a.matchDate);
                const bTime = Date.parse(b.matchDate);
                const aFuture = Number.isFinite(aTime) && aTime > now;
                const bFuture = Number.isFinite(bTime) && bTime > now;
                if (aFuture && bFuture) return aTime - bTime;
                if (aFuture !== bFuture) return aFuture ? -1 : 1;
                return Number(a.id) - Number(b.id);
            })[0];
        const scheduledRound = scheduled ? getPlayoffMatchRound(scheduled) : null;
        selectedRound = Number.isInteger(scheduledRound) ? scheduledRound : rounds[0];
        selectedPlayoffFixtureRounds.set(groupName, selectedRound);
    }
    const roundIndex = rounds.indexOf(selectedRound);
    const roundMatches = matches
        .filter(match => getPlayoffMatchRound(match) === selectedRound)
        .sort((a, b) => {
            const aTime = Date.parse(a.matchDate);
            const bTime = Date.parse(b.matchDate);
            const aValid = Number.isFinite(aTime);
            const bValid = Number.isFinite(bTime);
            if (aValid && bValid) return aTime - bTime;
            if (aValid !== bValid) return aValid ? -1 : 1;
            return Number(a.id) - Number(b.id);
        });

    return `<section class="mt-8 border-t border-[#1e307d] pt-5">
        <div class="flex flex-wrap items-center justify-between gap-3">
            <h3 class="text-lg font-black text-white">Program skupiny</h3>
            <div class="flex items-center gap-3">
                <button type="button" data-playoff-round-step="-1" data-playoff-group="${escapeTeamName(groupName)}" aria-label="Zobrazit předchozí kolo" ${roundIndex === 0 ? 'disabled' : ''} class="inline-flex items-center gap-2 rounded-lg border border-[#1e307d] px-3 py-2 text-sm font-bold text-gray-200 transition hover:bg-[#13236b] disabled:cursor-not-allowed disabled:opacity-40">
                    <i class="fa-solid fa-arrow-left" aria-hidden="true"></i><span>Předchozí kolo</span>
                </button>
                <strong class="whitespace-nowrap text-sm text-white">${selectedRound}. kolo</strong>
                <button type="button" data-playoff-round-step="1" data-playoff-group="${escapeTeamName(groupName)}" aria-label="Zobrazit následující kolo" ${roundIndex === rounds.length - 1 ? 'disabled' : ''} class="inline-flex items-center gap-2 rounded-lg border border-[#1e307d] px-3 py-2 text-sm font-bold text-gray-200 transition hover:bg-[#13236b] disabled:cursor-not-allowed disabled:opacity-40">
                    <span>Další kolo</span><i class="fa-solid fa-arrow-right" aria-hidden="true"></i>
                </button>
            </div>
        </div>
        <div class="mt-4 divide-y divide-[#1e307d]">
            ${roundMatches.length ? roundMatches.map(match => renderLeagueFixtureMatch(match, { compact: true })).join('') : '<p class="py-5 text-sm text-gray-400">Pro toto kolo zatím nejsou evidována žádná utkání.</p>'}
        </div>
    </section>`;
}

// Týmy, které do skupiny postupují z tabulky 1. Ligy (používá i administrace při tvorbě zápasů)
export function getPlayoffGroupStartingTeams(groupName) {
    const leagueTeams = getBaseLeagueTable('1_Liga');
    if (groupName === 'Skupina o titul') return leagueTeams.slice(0, 4);
    return leagueTeams.length > 8 ? leagueTeams.slice(-4) : leagueTeams.slice(4, 8);
}

export function getCompetitionLogoMarkup(competition, className = 'h-5 w-5') {
    const name = String(competition || '');
    const logo = name.includes('CVFL 1. Liga')
        ? '/assets/cvfl-1-logo.png'
        : name.includes('CVFL 2. Liga')
            ? '/assets/cvfl-2-logo.png'
            : name.includes('MOL Cup')
                ? '/assets/mol-cup-logo.png'
                : name.includes('Baráž')
                    ? '/assets/baraz-logo.webp'
                    : '';
    return logo
        ? `<img src="${logo}" alt="" aria-hidden="true" class="${className} shrink-0 object-contain">`
        : '';
}

function renderTeamFormGuide(team, competition, playoffGroup = null) {
    const timestamp = match => {
        const parsed = Date.parse(match.matchDate);
        return Number.isFinite(parsed) ? parsed : Number(match.id) || 0;
    };
    const recentMatches = matchesData
        .filter(match =>
            match.status === 'Completed' &&
            match.competition === competition &&
            (playoffGroup === null || String(match.cupStage || '').startsWith(`${playoffGroup} — `)) &&
            (match.homeTeamId === team.id || match.awayTeamId === team.id)
        )
        .sort((a, b) => timestamp(b) - timestamp(a) || Number(b.id) - Number(a.id))
        .slice(0, 5)
        .reverse();

    const blankCount = 5 - recentMatches.length;
    const blankBoxes = Array.from({ length: blankCount }, (_, index) => {
        const isLatest = recentMatches.length === 0 && index === blankCount - 1;
        return `<span class="form-guide-result form-guide-result--empty ${isLatest ? 'form-guide-result--latest' : ''}" aria-hidden="true"></span>`;
    }).join('');

    return `<div class="form-guide" role="group" aria-label="${recentMatches.length ? `Forma za posledních ${recentMatches.length} utkání` : 'Forma, bez odehraných utkání'}">
        ${blankBoxes}
        ${recentMatches.map((match, index) => {
            const isHome = match.homeTeamId === team.id;
            const scored = Number(isHome ? match.homeScore : match.awayScore) || 0;
            const conceded = Number(isHome ? match.awayScore : match.homeScore) || 0;
            const outcome = scored > conceded ? 'win' : scored < conceded ? 'loss' : 'draw';
            const label = outcome === 'win' ? 'Výhra' : outcome === 'loss' ? 'Prohra' : 'Remíza';
            const opponentId = isHome ? match.awayTeamId : match.homeTeamId;
            const opponent = teamsData.find(item => item.id === opponentId);
            const opponentName = opponent ? opponent.name : 'soupeři';
            const latestClass = index === recentMatches.length - 1 ? ' form-guide-result--latest' : '';
            return `<span class="form-guide-result form-guide-result--${outcome}${latestClass}" title="${label} ${scored}:${conceded} proti ${escapeTeamName(opponentName)}" aria-label="${label} ${scored}:${conceded} proti ${escapeTeamName(opponentName)}">${label === 'Výhra' ? 'V' : label === 'Remíza' ? 'R' : 'P'}</span>`;
        }).join('')}
    </div>`;
}

function getPlayoffGroupLogoMarkup(groupName, className = 'h-5 w-5') {
    const logo = groupName === 'Skupina o titul'
        ? '/assets/o-titul-logo.webp'
        : groupName === 'Skupina o udržení'
            ? '/assets/o-udrzeni-logo.webp'
            : '';
    return logo
        ? `<img src="${logo}" alt="" aria-hidden="true" class="${className} shrink-0 object-contain">`
        : '';
}

// Adresy jednotlivých soutěží (/souteze/<název>), podle nich se po obnovení stránky otevře stejná soutěž
const COMPETITION_PATH_SLUGS = {
    liga1: 'cvfl-1-liga',
    liga2: 'cvfl-2-liga',
    titul: 'skupina-o-titul',
    udrzeni: 'skupina-o-udrzeni',
    baraz: 'baraz-o-1-ligu',
    molcup: 'mol-cup'
};
const COMPETITION_TABS_BY_SLUG = Object.fromEntries(
    Object.entries(COMPETITION_PATH_SLUGS).map(([tab, slug]) => [slug, tab])
);

export function getCompetitionTabFromPath(pathname) {
    const match = /^\/souteze\/([^/]+)\/?$/.exec(pathname);
    return match ? (COMPETITION_TABS_BY_SLUG[match[1]] || null) : null;
}

function setCompetitionPath(path, { updateHistory = true } = {}) {
    if (window.location.pathname === path) return;
    if (updateHistory) window.history.pushState(null, '', path);
    else window.history.replaceState(null, '', path);
}

export function switchCompTab(comp, { updateHistory = true } = {}) {
    state.activeCompTab = comp;
    molCupMobileStageIndex = null;
    state.competitionView = 'detail';
    if (COMPETITION_PATH_SLUGS[comp]) {
        setCompetitionPath(`/souteze/${COMPETITION_PATH_SLUGS[comp]}`, { updateHistory });
    }
    renderCompetitions();
    window.scrollTo({ top: 0, behavior: 'instant' });
}

// Návrat na přehled všech soutěží (klik na záložku Soutěže nebo tlačítko zpět)
export function showCompetitionOverview() {
    state.competitionView = 'overview';
    setCompetitionPath('/souteze');
    renderCompetitions();
    window.scrollTo({ top: 0, behavior: 'instant' });
}

// Otevře konkrétní soutěž (u nadstavby i správnou skupinu), používá profil hráče
export function openCompetition(comp, playoffGroup = '') {
    // Odkaz z profilu týmu/zápasu posílá sekci nadstavby a název skupiny
    const tab = comp === 'nadstavba'
        ? (playoffGroup === PLAYOFF_TAB_GROUPS.udrzeni ? 'udrzeni' : 'titul')
        : comp;
    switchCompTab(tab);
}

export function compareTeams1Liga(a, b, {
    competition = 'CVFL 1. Liga',
    headToHeadMatches = null
} = {}) {
    if (b.finalPoints !== a.finalPoints) return b.finalPoints - a.finalPoints;

    // Vyšší počet bodů získaný v základní části
    if (b.basePoints !== a.basePoints) return b.basePoints - a.basePoints;

    // Vzájemná utkání v příslušné části soutěže
    let aHeadPoints = 0, bHeadPoints = 0;
    let aHeadGf = 0, bHeadGf = 0;
    let aHeadGa = 0, bHeadGa = 0;

    (headToHeadMatches || matchesData).filter(m =>
        m.status === 'Completed' &&
        m.competition === competition &&
        (headToHeadMatches || !isPostseasonMatch(m))
    ).forEach(m => {
        if ((m.homeTeamId === a.id && m.awayTeamId === b.id) || (m.homeTeamId === b.id && m.awayTeamId === a.id)) {
            let aScore = m.homeTeamId === a.id ? m.homeScore : m.awayScore;
            let bScore = m.homeTeamId === b.id ? m.homeScore : m.awayScore;

            aHeadGf += aScore; aHeadGa += bScore;
            bHeadGf += bScore; bHeadGa += aScore;

            if (aScore > bScore) aHeadPoints += 3;
            else if (bScore > aScore) bHeadPoints += 3;
            else { aHeadPoints += 1; bHeadPoints += 1; }
        }
    });

    // Vyšší počet bodů ze vzájemných utkání
    if (bHeadPoints !== aHeadPoints) return bHeadPoints - aHeadPoints;

    // Brankový rozdíl ze vzájemných utkání
    let aHeadDiff = aHeadGf - aHeadGa;
    let bHeadDiff = bHeadGf - bHeadGa;
    if (bHeadDiff !== aHeadDiff) return bHeadDiff - aHeadDiff;

    // Vyšší počet vstřelených branek ve vzájemných utkáních
    if (bHeadGf !== aHeadGf) return bHeadGf - aHeadGf;

    // Vyšší brankový rozdíl ze všech utkání v celé soutěži
    let aDiff = a.gf - a.ga;
    let bDiff = b.gf - b.ga;
    if (bDiff !== aDiff) return bDiff - aDiff;

    // Vyšší počet vstřelených branek v celé soutěži
    if (b.gf !== a.gf) return b.gf - a.gf;

    return 0;
}

function isPostseasonMatch(match) {
    return String(match.cupStage || '').startsWith('Skupina o ');
}

export function getBaseLeagueTable(leagueKey) {
    const competition = leagueKey === '1_Liga' ? 'CVFL 1. Liga' : 'CVFL 2. Liga';
    const table = new Map(teamsData
        .filter(team => team.league === leagueKey)
        .map(team => [team.id, {
            ...team,
            played: 0,
            won: 0,
            drawn: 0,
            lost: 0,
            gf: 0,
            ga: 0,
            ...(leagueKey === '1_Liga' ? { basePoints: 0 } : {})
        }]));
    const baseMatches = matchesData.filter(match =>
        match.competition === competition &&
        (leagueKey !== '1_Liga' || !isPostseasonMatch(match)) &&
        match.status === 'Completed' &&
        table.has(match.homeTeamId) &&
        table.has(match.awayTeamId)
    );

    for (const match of baseMatches) {
        const home = table.get(match.homeTeamId);
        const away = table.get(match.awayTeamId);
        const homeScore = Number(match.homeScore) || 0;
        const awayScore = Number(match.awayScore) || 0;
        home.played++;
        away.played++;
        home.gf += homeScore;
        home.ga += awayScore;
        away.gf += awayScore;
        away.ga += homeScore;
        if (homeScore > awayScore) {
            home.won++;
            away.lost++;
            if (leagueKey === '1_Liga') home.basePoints += 3;
        } else if (awayScore > homeScore) {
            away.won++;
            home.lost++;
            if (leagueKey === '1_Liga') away.basePoints += 3;
        } else {
            home.drawn++;
            away.drawn++;
            if (leagueKey === '1_Liga') {
                home.basePoints++;
                away.basePoints++;
            }
        }
    }

    const sortedTeams = [...table.values()].map(team => ({
        ...team,
        finalPoints: (Number(team.basePoints) || 0) - (Number(team.deducted) || 0)
    })).sort((a, b) => compareTeams1Liga(a, b, {
        competition,
        headToHeadMatches: leagueKey === '1_Liga' ? baseMatches : null
    }));

    sortedTeams.forEach((team, index) => {
        team.basePosition = index + 1;
    });
    return sortedTeams;
}

function getPlayoffGroupTable(groupName, startingTeams) {
    const table = new Map(startingTeams.map((team, index) => [team.id, {
        ...team,
        basePosition: team.basePosition ?? index + 1,
        played: Number(team.played) || 0,
        won: Number(team.won) || 0,
        drawn: Number(team.drawn) || 0,
        lost: Number(team.lost) || 0,
        gf: Number(team.gf) || 0,
        ga: Number(team.ga) || 0,
        finalPoints: (Number(team.basePoints) || 0) - (Number(team.deducted) || 0)
    }]));
    const groupMatches = matchesData.filter(match =>
        match.competition === 'CVFL 1. Liga' &&
        String(match.cupStage || '').startsWith(groupName) &&
        table.has(match.homeTeamId) && table.has(match.awayTeamId)
    );

    for (const match of groupMatches) {
        const home = table.get(match.homeTeamId);
        const away = table.get(match.awayTeamId);
        if (!home || !away || match.status !== 'Completed') continue;
        const homeScore = Number(match.homeScore) || 0;
        const awayScore = Number(match.awayScore) || 0;
        home.played++;
        away.played++;
        home.gf += homeScore;
        home.ga += awayScore;
        away.gf += awayScore;
        away.ga += homeScore;
        if (homeScore > awayScore) {
            home.won++;
            away.lost++;
            home.finalPoints += 3;
        } else if (awayScore > homeScore) {
            away.won++;
            home.lost++;
            away.finalPoints += 3;
        } else {
            home.drawn++;
            away.drawn++;
            home.finalPoints++;
            away.finalPoints++;
        }
    }

    const sortedTeams = [...table.values()].sort((a, b) => {
        if (b.finalPoints !== a.finalPoints) return b.finalPoints - a.finalPoints;
        return a.basePosition - b.basePosition;
    });

    const titleFixturesScheduled = groupMatches.length >= 8 &&
        [...table.keys()].every(teamId =>
            groupMatches.filter(match => match.homeTeamId === teamId || match.awayTeamId === teamId).length >= 4
        );
    const remainingMatches = groupMatches.filter(match => match.status !== 'Completed');
    let titleClinchedTeamId = null;
    if (titleFixturesScheduled && sortedTeams.length) {
        for (const candidate of sortedTeams) {
            const startingPoints = new Map([...table].map(([id, team]) => [id, team.finalPoints]));
            const canStillLose = (index, points) => {
                if (index === remainingMatches.length) {
                    return [...points].some(([teamId, total]) => {
                        if (teamId === candidate.id) return false;
                        if (total > points.get(candidate.id)) return true;
                        const opponent = table.get(teamId);
                        return total === points.get(candidate.id) &&
                            opponent && opponent.basePosition < candidate.basePosition;
                    });
                }
                const match = remainingMatches[index];
                const homeTeam = table.get(match.homeTeamId);
                const awayTeam = table.get(match.awayTeamId);
                if (!homeTeam || !awayTeam) return canStillLose(index + 1, points);
                for (const [homePoints, awayPoints] of [[3, 0], [1, 1], [0, 3]]) {
                    const nextPoints = new Map(points);
                    nextPoints.set(homeTeam.id, nextPoints.get(homeTeam.id) + homePoints);
                    nextPoints.set(awayTeam.id, nextPoints.get(awayTeam.id) + awayPoints);
                    if (canStillLose(index + 1, nextPoints)) return true;
                }
                return false;
            };
            if (!canStillLose(0, startingPoints)) {
                titleClinchedTeamId = candidate.id;
                break;
            }
        }
    }

    return { teams: sortedTeams, titleClinchedTeamId };
}

// Odečty bodů se vykreslují uvnitř legendy pozic (pod ní bez vlastní linky)
function renderDeductionItems(teams) {
    const deductedTeams = teams.filter(t => t.deducted > 0);
    if (deductedTeams.length === 0) return '';
    return `
        <div class="mt-3 space-y-1.5 text-xs">
            ${deductedTeams.map(dt => `
                <div class="flex items-center justify-between text-gray-300">
                    <div class="flex items-center space-x-2">
                        <i class="fa-regular fa-circle-question text-gray-400"></i>
                        <span class="font-bold text-white">${escapeTeamName(dt.name)}: <span class="text-[#f33332]">-${dt.deducted} bodů</span> <span class="text-gray-400 font-normal">(${escapeTeamName(dt.deductionReason || 'Rozhodnutí svazu')})</span></span>
                    </div>
                    ${['Admin', 'DK'].includes(state.currentUserRole) ? `
                    <button onclick="cancelPointsDeductionWithConfirm(${dt.id})" class="px-2 py-0.5 bg-[#f33332]/20 hover:bg-[#f33332] text-[#f33332] hover:text-white rounded text-[10px] font-bold border border-[#f33332]/30 transition">Zrušit odečet</button>` : ''}
                </div>
            `).join('')}
        </div>
    `;
}

function getClubsLabel(count) {
    if (count === 1) return 'klub';
    return count >= 2 && count <= 4 ? 'kluby' : 'klubů';
}

function countClubs(matches) {
    return new Set(matches
        .flatMap(match => [match.homeTeamId, match.awayTeamId])
        .filter(id => id !== null && id !== undefined)).size;
}

// Hlavička detailu soutěže: logo, název, počet klubů a odehrané zápasy
function renderCompetitionHeader({ logo = '', title, clubCount, matches }) {
    const progress = getMatchProgress(matches);
    return `<div data-comp-header class="flex items-center gap-6 pb-4">
        ${logo}
        <div class="min-w-0">
            <h3 class="text-4xl font-bold text-white">${title}</h3>
            <p class="mt-2 text-sm text-gray-400">${clubCount} ${getClubsLabel(clubCount)} · ${progress.done} z ${progress.total} zápasů odehráno</p>
        </div>
    </div>`;
}

// Hlavička a zpětný odkaz jsou mimo tabulku s přetečením, aby pozadí mohlo sahat až k ní
function getDetailHeaderElement(container) {
    let element = document.getElementById('comp-detail-header');
    if (!element) {
        element = document.createElement('div');
        element.id = 'comp-detail-header';
        container.before(element);
    }
    return element;
}

function getMatchProgress(matches) {
    const total = matches.length;
    const done = matches.filter(match => match.status === 'Completed').length;
    return { done, total, percent: total ? Math.round((done / total) * 100) : 0 };
}

function getFirstTeamEntries(teams) {
    return teams.slice(0, 3).map(team => ({
        logo: getTeamLogoMarkup(team, 'h-10 w-10'),
        name: escapeTeamName(getTeamShortName(team)),
        value: `${team.finalPoints} b.`
    }));
}

function renderOverviewEntries(entries, numbered, firstPlace = 1) {
    if (!entries.length) return '<p class="min-w-0 flex-1 text-sm text-gray-400">Zatím bez dat.</p>';
    // Pořadí, logo a název jsou pohromadě vlevo; body jsou vždy zarovnané na pravý okraj sloupce
    return `<ol class="grid min-w-0 flex-1 grid-cols-3 gap-x-8">${entries.map((entry, index) => `
        <li class="flex min-w-0 items-center justify-between gap-3 text-base">
            <span class="flex min-w-0 items-center gap-2">
                ${numbered ? `<span class="w-5 shrink-0 text-center font-bold text-gray-400">${firstPlace + index}</span>` : ''}
                ${entry.logo || '<span class="h-10 w-10 shrink-0" aria-hidden="true"></span>'}
                <span class="min-w-0 break-words font-bold text-white">${entry.name}</span>
            </span>
            <span class="shrink-0 font-black text-gray-300">${entry.value}</span>
        </li>`).join('')}</ol>`;
}

// Výsledek soutěže v pravém sloupci přehledu (volitelně s logem vítěze), na stejné řádce jako název
function renderOverviewResult(text, team = null) {
    return `<div class="flex min-w-0 flex-1 items-center gap-3 whitespace-nowrap text-base font-black text-white">${team ? getTeamLogoMarkup(team, 'h-10 w-10') : ''}<span>${text}</span></div>`;
}

// Soutěž je dohraná, když má aspoň jeden zápas a všechny jsou odehrané
function isEveryMatchPlayed(matches) {
    return matches.length > 0 && matches.every(match => match.status === 'Completed');
}

// MOL Cup má vždy 15 zápasů (osmifinále 8, čtvrtfinále 4, semifinále 2, finále 1), i když ještě nejsou vytvořené
const MOL_CUP_MATCH_COUNT = 15;
const MOL_CUP_STAGES = [
    { name: 'Osmifinále', size: 8 },
    { name: 'Čtvrtfinále', size: 4 },
    { name: 'Semifinále', size: 2 },
    { name: 'Finále', size: 1 }
];

// Fáze MOL Cupu zobrazená na mobilu (index v MOL_CUP_STAGES); null = aktuální fáze
let molCupMobileStageIndex = null;

// Aktuální fáze MOL Cupu je první fáze, která ještě nemá všechny zápasy odehrané; po finále vrací vítěze
function getMolCupStatus(cupMatches) {
    const final = cupMatches.find(match => match.cupStage === 'Finále' && match.status === 'Completed');
    if (final) {
        const homeWon = Number(final.homeScore) !== Number(final.awayScore)
            ? Number(final.homeScore) > Number(final.awayScore)
            : Number(final.homePenaltyScore) > Number(final.awayPenaltyScore);
        const winnerId = homeWon ? final.homeTeamId : final.awayTeamId;
        return { winner: teamsData.find(team => team.id === winnerId) || null, stage: 'Finále' };
    }
    const current = MOL_CUP_STAGES.find(({ name, size }) => {
        const matches = cupMatches.filter(match => match.cupStage === name);
        return !(matches.length === size && matches.every(match => match.status === 'Completed'));
    });
    return { winner: null, stage: current ? current.name : 'Finále' };
}

// Přehled soutěží: každá soutěž je řádek s postupem, nejlepšími týmy a odkazem do detailu
function renderCompetitionOverview() {
    const leagueTeams = getBaseLeagueTable('1_Liga');
    const titleTeams = getPlayoffGroupTable('Skupina o titul', leagueTeams.slice(0, 4)).teams;
    const relegationTeams = getPlayoffGroupTable('Skupina o udržení', getPlayoffGroupStartingTeams('Skupina o udržení')).teams;

    const barazMatches = matchesData.filter(match => match.competition === 'Baráž o 1. Ligu');
    const barazEntries = [...new Map(barazMatches.map(match => [
        [match.homeTeamId, match.awayTeamId].sort((a, b) => a - b).join(':'), match
    ])).values()].slice(0, 2).map(match => {
        const home = teamsData.find(team => team.id === match.homeTeamId);
        const away = teamsData.find(team => team.id === match.awayTeamId);
        return {
            logo: '',
            name: `${escapeTeamName(getTeamShortName(home) || 'TBD')} – ${escapeTeamName(getTeamShortName(away) || 'TBD')}`,
            value: ''
        };
    });

    const molMatches = matchesData.filter(match => match.competition === 'MOL Cup');
    const molDone = molMatches.filter(match => match.status === 'Completed').length;
    const molStatus = getMolCupStatus(molMatches);
    const molEntries = molStatus.winner ? [] : [{ logo: '', name: 'Aktuální fáze', value: molStatus.stage }];
    const molWinnerEntry = molStatus.winner
        ? renderOverviewResult(`Vítěz poháru - ${escapeTeamName(getTeamShortName(molStatus.winner))}`, molStatus.winner)
        : '';

    // Když jsou všechny zápasy soutěže odehrané, místo tabulky se ukáže výsledek stejným způsobem jako u MOL Cupu
    const league1Result = isEveryMatchPlayed(getRegularLeagueMatches('CVFL 1. Liga'))
        ? renderOverviewResult('Základní část dohrána')
        : '';
    const league2Teams = getBaseLeagueTable('2_Liga');
    const league2Result = isEveryMatchPlayed(getRegularLeagueMatches('CVFL 2. Liga')) && league2Teams[0]
        ? renderOverviewResult(`Vítěz CVFL 2. Ligy - ${escapeTeamName(getTeamShortName(league2Teams[0]))}`, league2Teams[0])
        : '';
    const titleResult = isEveryMatchPlayed(getPlayoffGroupMatches('Skupina o titul')) && titleTeams[0]
        ? renderOverviewResult(`Mistr ligy - ${escapeTeamName(titleTeams[0].name)}`, titleTeams[0])
        : '';
    const relegationResult = isEveryMatchPlayed(getPlayoffGroupMatches('Skupina o udržení'))
        ? renderOverviewResult('Skupina o udržení dohrána')
        : '';
    const barazResult = isEveryMatchPlayed(barazMatches)
        ? renderOverviewResult('Baráž dohrána')
        : '';

    const tiles = [
        { tab: 'liga1', section: null, title: 'CVFL 1. Liga', logo: getCompetitionLogoMarkup('CVFL 1. Liga', 'h-10 w-10'), accent: '#aefb12', progress: getMatchProgress(getRegularLeagueMatches('CVFL 1. Liga')), winnerEntry: league1Result, entries: getFirstTeamEntries(leagueTeams), numbered: true },
        { tab: 'liga2', section: null, title: 'CVFL 2. Liga', logo: getCompetitionLogoMarkup('CVFL 2. Liga', 'h-10 w-10'), accent: '#05fda3', progress: getMatchProgress(getRegularLeagueMatches('CVFL 2. Liga')), winnerEntry: league2Result, entries: getFirstTeamEntries(league2Teams), numbered: true },
        { tab: 'titul', section: 'nadstavba', title: 'Skupina o titul', logo: getPlayoffGroupLogoMarkup('Skupina o titul', 'h-10 w-10'), accent: '#aefb12', progress: getMatchProgress(getPlayoffGroupMatches('Skupina o titul')), winnerEntry: titleResult, entries: getFirstTeamEntries(titleTeams), numbered: true },
        { tab: 'udrzeni', section: 'nadstavba', title: 'Skupina o udržení', logo: getPlayoffGroupLogoMarkup('Skupina o udržení', 'h-10 w-10'), accent: '#ee5538', progress: getMatchProgress(getPlayoffGroupMatches('Skupina o udržení')), winnerEntry: relegationResult, entries: getFirstTeamEntries(relegationTeams.slice(-3)), numbered: true, firstPlace: 5 + Math.max(0, relegationTeams.length - 3) },
        { tab: 'baraz', section: 'baraz', title: 'Baráž o 1. Ligu', logo: getCompetitionLogoMarkup('Baráž o 1. Ligu', 'h-10 w-10'), accent: '#4dcdff', progress: getMatchProgress(barazMatches), winnerEntry: barazResult, entries: barazEntries, numbered: false },
        { tab: 'molcup', section: 'molcup', title: 'MOL Cup', logo: getCompetitionLogoMarkup('MOL Cup', 'h-10 w-10'), accent: '#f33332', progress: { done: molDone, total: MOL_CUP_MATCH_COUNT, percent: Math.round((molDone / MOL_CUP_MATCH_COUNT) * 100) }, entries: molEntries, winnerEntry: molWinnerEntry, numbered: false }
    ].filter(tile => !tile.section || state.competitionVisibility?.[tile.section]);

    return `<div class="flex flex-col gap-2">${tiles.map(tile => `
        <button type="button" data-comp-open="${tile.tab}" aria-label="Otevřít soutěž ${escapeTeamName(tile.title)}" class="group flex w-full flex-col gap-3 rounded-lg px-2 py-4 text-left lg:flex-row lg:items-center lg:gap-6">
            <div class="flex w-full min-w-0 items-center gap-4 lg:w-80 lg:shrink-0">
                ${tile.logo}
                <div class="min-w-0 flex-1">
                    <h3 class="truncate text-lg font-black text-white">${escapeTeamName(tile.title)}</h3>
                    <p class="text-xs text-gray-400">${tile.progress.done} z ${tile.progress.total} zápasů odehráno</p>
                    <div class="mt-2 h-1 w-full max-w-[16rem] overflow-hidden rounded-full bg-[#25282e]">
                        <div class="h-full rounded-full" style="width: ${tile.progress.percent}%; background-color: ${tile.accent}"></div>
                    </div>
                </div>
            </div>
            ${tile.winnerEntry || renderOverviewEntries(tile.entries, tile.numbered, tile.firstPlace)}
            <i class="fa-solid fa-arrow-right hidden shrink-0 text-gray-400 transition group-hover:text-white lg:block" aria-hidden="true"></i>
        </button>`).join('<div class="border-t border-[#1e307d]" aria-hidden="true"></div>')}</div>`;
}

// Tabulky na úvodní stránce: 1. a 2. liga, nebo po zviditelnění nadstavby skupina o titul a skupina o udržení
export function getDashboardStandings() {
    if (state.competitionVisibility?.nadstavba) {
        const leagueTeams = getBaseLeagueTable('1_Liga');
        const titleTeams = getPlayoffGroupTable('Skupina o titul', leagueTeams.slice(0, 4)).teams;
        const relegationTeams = getPlayoffGroupTable('Skupina o udržení', getPlayoffGroupStartingTeams('Skupina o udržení')).teams;
        return [
            { tab: 'titul', title: 'Skupina o titul', subtitle: '',logo: getPlayoffGroupLogoMarkup('Skupina o titul', 'h-6 w-6'), accent: '#aefb12', teams: titleTeams.slice(0, 4) },
            { tab: 'udrzeni', title: 'Skupina o udržení', subtitle: '', firstPlace: 5, logo: getPlayoffGroupLogoMarkup('Skupina o udržení', 'h-6 w-6'), accent: '#ee5538', teams: relegationTeams }
        ];
    }
    return [
        { tab: 'liga1', title: 'CVFL 1. Liga', subtitle: ' · Top 4', logo: getCompetitionLogoMarkup('CVFL 1. Liga', 'h-6 w-6'), accent: '#aefb12', teams: getBaseLeagueTable('1_Liga').slice(0, 4) },
        { tab: 'liga2', title: 'CVFL 2. Liga', subtitle: ' · Top 4', logo: getCompetitionLogoMarkup('CVFL 2. Liga', 'h-6 w-6'), accent: '#05fda3', teams: getBaseLeagueTable('2_Liga').slice(0, 4) }
    ];
}

export function renderCompetitions() {
    const container = document.getElementById('comp-view-container');
    if (!container) return;

    if (state.competitionView === 'overview') {
        // Nadpis přehledu má stejné provedení jako nadpis Zápasů (panel nad obsahem)
        getDetailHeaderElement(container).innerHTML = `
            <div class="mb-6 flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-[#0e1a4f] p-4 rounded-xl border border-[#1e307d]">
                <div>
                    <h2 class="text-4xl font-bold text-white">Soutěže</h2>
                </div>
            </div>`;
        container.innerHTML = renderCompetitionOverview();
        container.querySelectorAll('[data-comp-open]').forEach(button => {
            button.addEventListener('click', () => switchCompTab(button.dataset.compOpen));
        });
        return;
    }

    if (state.activeCompTab === 'liga1' || state.activeCompTab === 'liga2') {
        const targetLeague = state.activeCompTab === 'liga1' ? '1_Liga' : '2_Liga';
        const accentColor = state.activeCompTab === 'liga1' ? '#aefb12' : '#05fda3';
        
        let teams = getBaseLeagueTable(targetLeague);

        if (state.activeCompTab === 'liga1') {
            teams.sort(compareTeams1Liga);
        } else {
            teams.sort((a, b) => compareTeams1Liga(a, b, { competition: 'CVFL 2. Liga' }));
        }

        container.innerHTML = `
            ${renderCompetitionHeader({
                logo: getCompetitionLogoMarkup(targetLeague === '1_Liga' ? 'CVFL 1. Liga' : 'CVFL 2. Liga', 'h-[5.625rem] w-[5.625rem]'),
                title: targetLeague === '1_Liga' ? 'CVFL 1. Liga' : 'CVFL 2. Liga',
                clubCount: teams.length,
                matches: getRegularLeagueMatches(targetLeague === '1_Liga' ? 'CVFL 1. Liga' : 'CVFL 2. Liga')
            })}
            <div class="overflow-x-auto">
            <table class="league-standings-table standings-table text-xs text-left">
                ${renderStandingsColgroup()}
                <thead class="bg-[#13236b] text-gray-300 uppercase">
                    <tr>
                        <th class="p-2.5 text-center">#</th>
                        <th class="p-2.5 text-left">Tým</th>
                        <th class="p-2.5 text-right">Z</th>
                        <th class="p-2.5 text-right">V</th>
                        <th class="p-2.5 text-right">R</th>
                        <th class="p-2.5 text-right">P</th>
                        <th class="p-2.5 text-right">Skóre</th>
                        <th class="p-2.5 text-right">GD</th>
                        <th class="p-2.5 text-right">Forma</th>
                        <th class="p-2.5 text-right font-black" style="color: ${accentColor}">Body</th>
                    </tr>
                </thead>
                <tbody class="divide-y divide-[#1e307d]">
                    ${Array.from({ length: Math.max(8, teams.length) }, (_, index) => teams[index] || null).map((t, idx) => {
                        let badgeStyle = '';
                        if (t && state.activeCompTab === 'liga1' && idx < 4) {
                            badgeStyle = 'background-color: #aefb12; color: #13236b;';
                        } else if (t && state.activeCompTab === 'liga1' && idx >= 4) {
                            badgeStyle = 'background-color: #f33332; color: #ffffff;';
                        } else if (t && state.activeCompTab === 'liga2' && idx === 0) {
                            badgeStyle = 'background-color: #aefb12; color: #13236b;';
                        } else if (t && state.activeCompTab === 'liga2' && idx < 3) {
                            badgeStyle = 'background-color: #05fda3; color: #13236b;';
                        }
                        return `
                        <tr class="hover:bg-[#13236b]/60 ${t ? '' : 'h-11'}">
                            <td class="p-2.5 text-center font-bold">
                                <span class="inline-flex min-w-6 h-6 items-center justify-center gap-0.5 rounded-full bg-[#13236b] px-1 text-center text-gray-300" style="${badgeStyle}">
                                    ${idx + 1}
                                </span>
                            </td>
                            <td class="max-w-0 p-2.5 font-bold text-white">
                                ${t ? `<div class="max-w-full overflow-hidden">${getTeamProfileLinkMarkup(t, { fitShortName: true })}</div>` : '<span class="text-gray-700">—</span>'}
                            </td>
                            <td class="p-2.5 text-right text-gray-400">${t?.played ?? ''}</td>
                            <td class="p-2.5 text-right text-gray-400">${t?.won ?? ''}</td>
                            <td class="p-2.5 text-right text-gray-400">${t?.drawn ?? ''}</td>
                            <td class="p-2.5 text-right text-gray-400">${t?.lost ?? ''}</td>
                            <td class="p-2.5 text-right text-gray-400">${t ? `${t.gf}:${t.ga}` : ''}</td>
                            <td class="p-2.5 text-right text-gray-400">${t ? (t.gf - t.ga > 0 ? `+${t.gf - t.ga}` : t.gf - t.ga) : ''}</td>
                            <td class="p-2.5"><div class="flex justify-center">${t ? renderTeamFormGuide(t, targetLeague === '1_Liga' ? 'CVFL 1. Liga' : 'CVFL 2. Liga') : ''}</div></td>
                            <td class="p-2.5 text-right font-black text-sm" style="color: ${accentColor}">${t?.finalPoints ?? ''}</td>
                        </tr>
                        `;
                    }).join('')}
                </tbody>
            </table>
            </div>

            ${state.activeCompTab === 'liga1' ? `
                <div class="mt-4 pt-3 border-t border-[#1e307d] space-y-1 text-xs">
                    <div class="flex items-center space-x-2 text-gray-300">
                        ${getPlayoffGroupLogoMarkup('Skupina o titul')}
                        <span>Skupina o titul</span>
                    </div>
                    <div class="flex items-center space-x-2 text-gray-300">
                        ${getPlayoffGroupLogoMarkup('Skupina o udržení')}
                        <span>Skupina o udržení</span>
                    </div>
                    ${renderDeductionItems(teams)}
                </div>
            ` : ''}

            ${state.activeCompTab === 'liga2' ? `
                <div class="mt-4 pt-3 border-t border-[#1e307d] space-y-1 text-xs">
                    <div class="flex items-center space-x-2 text-gray-300">
                        <span class="w-5 h-5 rounded-full bg-[#aefb12] inline-block shrink-0"></span>
                        <span>Postup</span>
                    </div>
                    <div class="flex items-center space-x-2 text-gray-300">
                        <span class="w-5 h-5 rounded-full bg-[#05fda3] inline-block shrink-0"></span>
                        <span>Baráž o postup</span>
                    </div>
                    ${renderDeductionItems(teams)}
                </div>
            ` : ''}

            ${renderLeagueFixtures(targetLeague === '1_Liga' ? 'CVFL 1. Liga' : 'CVFL 2. Liga')}
        `;
        fitStandingsTeamNames(container);
        observeStandingsTables(container);
        container.querySelectorAll('[data-fixture-round-step]').forEach(button => {
            button.addEventListener('click', () => {
                const competition = button.dataset.fixtureCompetition;
                const rounds = getLeagueFixtureRounds(competition);
                const currentIndex = rounds.indexOf(Number(button.dataset.fixtureRound));
                const nextRound = rounds[currentIndex + Number(button.dataset.fixtureRoundStep)];
                if (nextRound === undefined) return;
                selectedLeagueFixtureRounds.set(competition, nextRound);
                renderCompetitions();
            });
        });
    } else if (state.activeCompTab === 'titul' || state.activeCompTab === 'udrzeni') {
        const leagueTeams = getBaseLeagueTable('1_Liga');
        const titleGroup = getPlayoffGroupTable('Skupina o titul', leagueTeams.slice(0, 4));
        const relegationTeams = getPlayoffGroupStartingTeams('Skupina o udržení');
        const relegationGroup = getPlayoffGroupTable('Skupina o udržení', relegationTeams);
        const renderGroup = (title, group, { titleGroup = false, relegation = false, deductionTeams = [] } = {}) => `
            <div>
                ${renderCompetitionHeader({
                    logo: getPlayoffGroupLogoMarkup(title, 'h-[5.625rem] w-[5.625rem]'),
                    title,
                    clubCount: group.teams.length,
                    matches: getPlayoffGroupMatches(title)
                })}
                <div class="overflow-x-auto">
                    <table class="league-standings-table standings-table text-xs text-left">
                        ${renderStandingsColgroup()}
                        <thead class="bg-[#13236b] text-gray-300 uppercase"><tr>
                            <th class="p-2.5 text-center">#</th><th class="p-2.5 text-left">Tým</th>
                            <th class="p-2.5 text-right">Z</th><th class="p-2.5 text-right">V</th>
                            <th class="p-2.5 text-right">R</th><th class="p-2.5 text-right">P</th>
                            <th class="p-2.5 text-right">Skóre</th><th class="p-2.5 text-right">GD</th>
                            <th class="p-2.5 text-right">Forma</th><th class="p-2.5 text-right font-black" style="color: #aefb12">Body</th>
                        </tr></thead>
                        <tbody class="divide-y divide-[#1e307d]">
                            ${Array.from({ length: 4 }, (_, index) => {
                                const team = group.teams[index];
                                const isConfirmedChampion = team && group.titleClinchedTeamId === team.id;
                                const badgeStyle = titleGroup && index === 0
                                    ? 'background-color: #fbbf24; color: #13236b;'
                                    : relegation && index === 3
                                        ? 'background-color: #991b1b; color: #ffffff;'
                                        : relegation && index > 0
                                            ? 'background-color: #ef4444; color: #ffffff;'
                                            : '';
                                return `
                                    <tr class="hover:bg-[#13236b]/60">
                                        <td class="p-2.5 text-center font-bold">
                                            <span class="inline-flex min-w-6 h-6 items-center justify-center gap-0.5 rounded-full bg-[#13236b] px-1 text-center ${isConfirmedChampion ? 'text-amber-300' : 'text-gray-300'}" style="${badgeStyle}">
                                                ${index + (relegation ? 5 : 1)}
                                            </span>
                                        </td>
                                        <td class="max-w-0 p-2.5 font-bold text-white">
                                            ${team ? `<div class="flex max-w-full items-center overflow-hidden">${getTeamProfileLinkMarkup(team, { fitShortName: true })}</div>` : '—'}
                                        </td>
                                        <td class="p-2.5 text-right text-gray-400">${team?.played ?? ''}</td>
                                        <td class="p-2.5 text-right text-gray-400">${team?.won ?? ''}</td>
                                        <td class="p-2.5 text-right text-gray-400">${team?.drawn ?? ''}</td>
                                        <td class="p-2.5 text-right text-gray-400">${team?.lost ?? ''}</td>
                                        <td class="p-2.5 text-right text-gray-400">${team ? `${team.gf}:${team.ga}` : ''}</td>
                                        <td class="p-2.5 text-right text-gray-400">${team ? (team.gf - team.ga > 0 ? `+${team.gf - team.ga}` : team.gf - team.ga) : ''}</td>
                                        <td class="p-2.5"><div class="flex justify-center">${team ? renderTeamFormGuide(team, 'CVFL 1. Liga', title) : ''}</div></td>
                                        <td class="p-2.5 text-right font-black text-sm text-[#aefb12]">
                                            ${team ? `${team.finalPoints}<span class="sr-only"> bodů</span>` : ''}
                                        </td>
                                    </tr>`;
                            }).join('')}
                        </tbody>
                    </table>
                </div>
                <div class="mt-4 pt-3 border-t border-[#1e307d] space-y-1 text-xs">
                    ${titleGroup ? '<div class="flex items-center space-x-2 text-gray-300"><span class="w-5 h-5 rounded-full bg-[#fbbf24] inline-block shrink-0"></span><span>Mistr ligy</span></div>' : ''}
                    ${relegation ? '<div class="flex items-center space-x-2 text-gray-300"><span class="w-5 h-5 rounded-full bg-[#ef4444] inline-block shrink-0"></span><span>Baráž o sestup</span></div>' : ''}
                    ${relegation ? '<div class="flex items-center space-x-2 text-gray-300"><span class="w-5 h-5 rounded-full bg-[#991b1b] inline-block shrink-0"></span><span>Sestup</span></div>' : ''}
                    ${renderDeductionItems(deductionTeams)}
                </div>
                ${renderPlayoffFixtures(title)}
            </div>`;
        const isTitleTab = state.activeCompTab === 'titul';
        container.innerHTML = isTitleTab
            ? renderGroup('Skupina o titul', titleGroup, { titleGroup: true, deductionTeams: leagueTeams.slice(0, 4) })
            : renderGroup('Skupina o udržení', relegationGroup, { relegation: true, deductionTeams: relegationTeams });
        fitStandingsTeamNames(container);
        observeStandingsTables(container);
        container.querySelectorAll('[data-playoff-round-step]').forEach(button => {
            button.addEventListener('click', () => {
                const groupName = button.dataset.playoffGroup;
                const rounds = [...new Set(getPlayoffGroupMatches(groupName).map(getPlayoffMatchRound).filter(Number.isInteger))]
                    .sort((a, b) => a - b);
                const currentIndex = rounds.indexOf(selectedPlayoffFixtureRounds.get(groupName));
                const nextRound = rounds[currentIndex + Number(button.dataset.playoffRoundStep)];
                if (nextRound === undefined) return;
                selectedPlayoffFixtureRounds.set(groupName, nextRound);
                renderCompetitions();
            });
        });
    } else if (state.activeCompTab === 'baraz') {
        const playoffMatches = matchesData.filter(match =>
            match.competition === 'Baráž o 1. Ligu' && match.cupStage === 'Semifinále'
        );
        const ties = new Map();
        playoffMatches.forEach(match => {
            const key = [match.homeTeamId, match.awayTeamId].sort((a, b) => a - b).join(':');
            if (!ties.has(key)) ties.set(key, []);
            ties.get(key).push(match);
        });
        const fixtures = [...ties.values()].slice(0, 2);
        while (fixtures.length < 2) fixtures.push([]);
        const renderLeg = (leg, legNumber) => {
            if (!leg) return `<div class="text-gray-600">${legNumber}. zápas —</div>`;
            const home = teamsData.find(team => team.id === leg.homeTeamId);
            const away = teamsData.find(team => team.id === leg.awayTeamId);
            const played = ['Completed', 'In_Progress'].includes(leg.status);
            return `<div class="flex items-center justify-between gap-2 text-[11px] ${played ? 'text-gray-200' : 'text-gray-500'}">
                <span class="flex min-w-0 items-center gap-1"><span class="truncate">${legNumber}.</span>${home ? getTeamProfileLinkMarkup(home, { logoClassName: 'h-4 w-4', useShortName: true }) : '<span>Čeká se na tým</span>'}<span>–</span>${away ? getTeamProfileLinkMarkup(away, { logoClassName: 'h-4 w-4', useShortName: true }) : '<span>Čeká se na tým</span>'}</span>
                <strong class="shrink-0 whitespace-nowrap">${played ? `${leg.homeScore}:${leg.awayScore}` : '—'}</strong>
            </div>`;
        };
        container.innerHTML = `
            <div class="space-y-5">
                ${renderCompetitionHeader({
                    logo: getCompetitionLogoMarkup('Baráž o 1. Ligu', 'h-[5.625rem] w-[5.625rem]'),
                    title: 'Baráž o 1. Ligu',
                    clubCount: countClubs(matchesData.filter(match => match.competition === 'Baráž o 1. Ligu')),
                    matches: matchesData.filter(match => match.competition === 'Baráž o 1. Ligu')
                })}
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    ${fixtures.map((tie, index) => {
                        const firstLeg = tie.find(match => Number(match.round) === 1);
                        const secondLeg = tie.find(match => Number(match.round) === 2);
                        const ids = tie[0] ? [tie[0].homeTeamId, tie[0].awayTeamId] : [];
                        const homeId = firstLeg?.homeTeamId ?? ids[0];
                        const awayId = firstLeg?.awayTeamId ?? ids[1];
                        const home = teamsData.find(team => team.id === homeId);
                        const away = teamsData.find(team => team.id === awayId);
                        const firstCompleted = firstLeg?.status === 'Completed';
                        const secondCompleted = secondLeg?.status === 'Completed';
                        const aggregateVisible = [firstLeg, secondLeg].some(leg =>
                            leg && ['Completed', 'In_Progress'].includes(leg.status)
                        );
                        const aggregateHome =
                            (firstLeg ? (firstLeg.homeTeamId === homeId ? firstLeg.homeScore : firstLeg.awayScore) : 0) +
                            (secondLeg ? (secondLeg.homeTeamId === homeId ? secondLeg.homeScore : secondLeg.awayScore) : 0);
                        const aggregateAway =
                            (firstLeg ? (firstLeg.homeTeamId === awayId ? firstLeg.homeScore : firstLeg.awayScore) : 0) +
                            (secondLeg ? (secondLeg.homeTeamId === awayId ? secondLeg.homeScore : secondLeg.awayScore) : 0);
                        const penaltiesDecide = secondCompleted && aggregateHome === aggregateAway &&
                            Number.isInteger(secondLeg?.homePenaltyScore) && Number.isInteger(secondLeg?.awayPenaltyScore) &&
                            secondLeg.homePenaltyScore !== secondLeg.awayPenaltyScore;
                        const penaltyWinnerIsHome = secondLeg?.homePenaltyScore > secondLeg?.awayPenaltyScore;
                        const penaltyWinner = teamsData.find(team => team.id === (penaltyWinnerIsHome ? secondLeg?.homeTeamId : secondLeg?.awayTeamId));
                        const penaltyWinnerName = getTeamShortName(penaltyWinner) || (penaltyWinnerIsHome ? 'domácí tým' : 'hostující tým');
                        return `<section class="rounded-xl border border-[#4dcdff]/30 bg-[#131c70]/60 p-4 space-y-3">
                            <h4 class="text-center text-xs font-black uppercase tracking-wide text-[#4dcdff]">Baráž ${index + 1}</h4>
                            <div class="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 rounded-lg bg-[#0e1a4f] p-3 text-white">
                                <div class="min-w-0 text-center">
                                    <div class="overflow-hidden text-sm font-black">${home ? getTeamProfileLinkMarkup(home, { useShortName: true }) : '<span class="whitespace-nowrap">Čeká se na tým</span>'}</div>
                                    <strong class="mt-1 block text-2xl font-black text-[#4dcdff]">${aggregateVisible ? aggregateHome : '—'}</strong>
                                </div>
                                <span class="text-xs font-black text-gray-500">:</span>
                                <div class="min-w-0 text-center">
                                    <div class="overflow-hidden text-sm font-black">${away ? getTeamProfileLinkMarkup(away, { useShortName: true }) : '<span class="whitespace-nowrap">Čeká se na tým</span>'}</div>
                                    <strong class="mt-1 block text-2xl font-black text-[#4dcdff]">${aggregateVisible ? aggregateAway : '—'}</strong>
                                </div>
                            </div>
                            <div class="space-y-2">${renderLeg(firstLeg, 1)}${renderLeg(secondLeg, 2)}</div>
                            ${penaltiesDecide ? `<div class="text-center text-xs font-bold text-amber-300"><i class="fa-solid fa-bullseye mr-1"></i> Rozhodly penalty ${secondLeg.homePenaltyScore}:${secondLeg.awayPenaltyScore} · Postupuje ${escapeTeamName(penaltyWinnerName)}</div>` : ''}
                            ${secondCompleted && aggregateHome === aggregateAway && !penaltiesDecide ? '<div class="text-center text-[10px] text-amber-300">Součet je nerozhodný — čeká se na penalty v odvetě.</div>' : ''}
                        </section>`;
                    }).join('')}
                </div>
            </div>`;
    } else if (state.activeCompTab === 'molcup') {
        const stages = [
            { name: 'Osmifinále', size: 8 },
            { name: 'Čtvrtfinále', size: 4 },
            { name: 'Semifinále', size: 2 },
            { name: 'Finále', size: 1 }
        ];
        const cupMatches = matchesData
            .filter(match => match.competition === 'MOL Cup')
            .sort((a, b) => a.id - b.id);
        const stageMatches = new Map(stages.map(stage => [
            stage.name,
            cupMatches.filter(match => match.cupStage === stage.name)
        ]));
        // Na mobilu se ukazuje jen jedna fáze; bez výběru se otevře poslední fáze s nedohraným zápasem
        const lastUnfinishedStageIndex = stages.reduce((found, stage, index) =>
            (stageMatches.get(stage.name).some(match => match.status !== 'Completed') ? index : found), -1);
        const defaultStageIndex = lastUnfinishedStageIndex >= 0 ? lastUnfinishedStageIndex : stages.length - 1;
        const activeStageIndex = molCupMobileStageIndex ?? defaultStageIndex;

        container.innerHTML = `
            <div class="space-y-5">
                ${renderCompetitionHeader({
                    logo: getCompetitionLogoMarkup('MOL Cup', 'h-[5.625rem] w-[5.625rem]'),
                    title: 'MOL Cup',
                    clubCount: countClubs(cupMatches),
                    matches: cupMatches
                })}
                <div class="mol-stage-nav">
                    <button type="button" data-mol-stage-step="-1" ${activeStageIndex === 0 ? 'disabled' : ''}><i class="fa-solid fa-arrow-left" aria-hidden="true"></i> Předchozí fáze</button>
                    <button type="button" data-mol-stage-step="1" ${activeStageIndex === stages.length - 1 ? 'disabled' : ''}>Další fáze <i class="fa-solid fa-arrow-right" aria-hidden="true"></i></button>
                </div>
                <div class="overflow-x-auto">
                <div class="mol-cup-grid grid min-w-[64rem] grid-cols-4 gap-4 items-stretch">
                    ${stages.map((stage, stageIndex) => {
                        const matches = stageMatches.get(stage.name);
                        const rowsPerMatch = 8 / stage.size;
                        return `
                            <section class="mol-stage${stageIndex === activeStageIndex ? ' is-active' : ''} min-w-0 flex flex-col rounded-xl border border-[#f33332]/30 bg-[#13236b]/60 p-3">
                                <h4 class="mb-3 text-center text-sm font-bold text-white">${stage.name}</h4>
                                <div class="grid h-[38rem] flex-1 grid-cols-1 gap-y-2" style="grid-template-rows: repeat(8, minmax(0, 1fr));">
                                    ${Array.from({ length: stage.size }, (_, index) => {
                                        const match = matches[index];
                                        const home = match && teamsData.find(team => team.id === match.homeTeamId);
                                        const away = match && teamsData.find(team => team.id === match.awayTeamId);
                                        const score = match && ['Completed', 'In_Progress'].includes(match.status);
                                        return `
                                            <div ${match ? `data-public-match="${match.id}"` : ''} class="self-center rounded-lg border border-[#1e307d] bg-[#0e1a4f] p-2 text-xs ${match ? 'cursor-pointer transition hover:border-[#f33332]/60' : ''}" style="grid-row: ${index * rowsPerMatch + 1} / span ${rowsPerMatch};">
                                                <div class="flex justify-between gap-2 ${match ? 'text-white' : 'text-gray-600'}">
                                                    <div class="max-w-[80%] min-w-0 overflow-hidden">${home ? getTeamProfileLinkMarkup(home, { logoClassName: 'h-5 w-5', useShortName: true }) : '<span class="whitespace-nowrap">TBD</span>'}</div>
                                                    ${match ? `<button type="button" data-public-match="${match.id}" title="Otevřít souhrn utkání" class="w-6 shrink-0 text-center font-bold text-white transition hover:text-[#aefb12]">${score ? match.homeScore : '—'}</button>` : '<strong class="w-6 shrink-0 text-center">—</strong>'}
                                                </div>
                                                <div class="my-1 border-t border-[#1e307d]"></div>
                                                <div class="flex justify-between gap-2 ${match ? 'text-white' : 'text-gray-600'}">
                                                    <div class="max-w-[80%] min-w-0 overflow-hidden">${away ? getTeamProfileLinkMarkup(away, { logoClassName: 'h-5 w-5', useShortName: true }) : '<span class="whitespace-nowrap">TBD</span>'}</div>
                                                    ${match ? `<button type="button" data-public-match="${match.id}" title="Otevřít souhrn utkání" class="w-6 shrink-0 text-center font-bold text-white transition hover:text-[#aefb12]">${score ? match.awayScore : '—'}</button>` : '<strong class="w-6 shrink-0 text-center">—</strong>'}
                                                </div>
                                                ${match ? `
                                                    ${match.status === 'Completed' && match.periodChecks?.penaltiesEnded && Number(match.homePenaltyScore) !== Number(match.awayPenaltyScore) ? `<div class="mt-1 text-[10px] font-bold text-amber-300">Rozhodly penalty ${match.homePenaltyScore}:${match.awayPenaltyScore} · postupuje ${escapeTeamName(getTeamShortName(match.homePenaltyScore > match.awayPenaltyScore ? home : away) || (match.homePenaltyScore > match.awayPenaltyScore ? 'domácí tým' : 'hostující tým'))}</div>` : ''}` : ''}
                                            </div>`;
                                    }).join('')}
                                </div>
                            </section>`;
                    }).join('')}
                </div>
                </div>
            </div>`;
        container.querySelectorAll('[data-mol-stage-step]').forEach(button => {
            button.addEventListener('click', () => {
                molCupMobileStageIndex = Math.min(stages.length - 1, Math.max(0, activeStageIndex + Number(button.dataset.molStageStep)));
                renderCompetitions();
            });
        });
    }

    // Hlavička soutěže a zpětný odkaz jdou nad tabulku; detail se otevírá jen z přehledu
    const detailHeader = getDetailHeaderElement(container);
    detailHeader.innerHTML = '<button type="button" data-comp-back class="mb-4 inline-flex items-center gap-2 text-sm font-bold text-gray-300 transition hover:text-white"><i class="fa-solid fa-arrow-left" aria-hidden="true"></i><span>Všechny soutěže</span></button>';
    const headerContent = container.querySelector('[data-comp-header]');
    if (headerContent) detailHeader.append(headerContent);
    detailHeader.querySelector('[data-comp-back]').addEventListener('click', showCompetitionOverview);
}

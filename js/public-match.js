/**
 * CVFL Portál - Veřejný souhrn utkání (zapas.html)
 * Nevyžaduje přihlášení; zobrazuje jen data z /api/public/matches/:id.
 */

const root = document.getElementById('public-match-root');

// Stejná volba serveru jako v js/api.js: na localhostu místní server, jinak produkční API
const API_ORIGIN = ['localhost', '127.0.0.1'].includes(window.location.hostname)
    ? window.location.origin
    : 'https://api.portal.cvfl.cz';

const esc = value => String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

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

function teamSideClass(side) {
    return side === 'home' ? 'text-[#aefb12]' : 'text-[#05fda3]';
}

function teamLogo(team, className) {
    if (!team?.logo) return '';
    return `<img src="${esc(API_ORIGIN + team.logo)}" alt="" class="${className} shrink-0 object-contain">`;
}

function section(title, body) {
    return `
        <section class="mt-6 rounded-xl border border-[#1e307d] bg-[#13236b] p-4 sm:p-5">
            <h2 class="mb-4 border-b border-[#1e307d] pb-2 text-base font-black uppercase tracking-wide text-white">${title}</h2>
            ${body}
        </section>`;
}

function rosterList(match, side) {
    const roster = side === 'home' ? match.homeRoster : match.awayRoster;
    if (!roster?.length) return '<p class="text-sm text-gray-400">Sestava nebyla zveřejněna.</p>';
    return `<ul class="space-y-1.5 text-sm">${roster.map(player => `
        <li class="flex items-center gap-3 rounded-lg border border-[#1e307d] bg-[#0e1a4f] px-3 py-2">
            <span class="w-8 shrink-0 text-center font-mono font-bold text-gray-400">${player.jersey ?? '—'}</span>
            <span class="font-bold text-white">${esc(player.nick)}</span>
        </li>`).join('')}</ul>`;
}

function staffList(match, side) {
    const staff = side === 'home' ? match.homeStaff : match.awayStaff;
    if (!staff?.length) return '<p class="text-sm text-gray-400">Realizační tým nebyl zveřejněn.</p>';
    return `<ul class="space-y-1.5 text-sm">${staff.map(member => `
        <li class="flex flex-wrap items-center gap-2 rounded-lg border border-[#1e307d] bg-[#0e1a4f] px-3 py-2">
            <span class="font-bold text-white">${esc(member.name || 'Neuvedeno')}</span>
            <span class="rounded bg-[#aefb12]/20 px-1.5 py-0.5 text-[11px] font-bold text-[#aefb12]">${esc(member.role)}</span>
            ${member.isTeamLeader ? '<span class="rounded bg-amber-500/20 px-1.5 py-0.5 text-[11px] font-bold text-amber-300">Vedoucí týmu</span>' : ''}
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

function renderMatch(match) {
    const homeScore = match.isPlayed ? match.homeScore : '—';
    const awayScore = match.isPlayed ? match.awayScore : '—';
    const stage = match.cupStage || (match.round ? `${match.round}. kolo` : '');
    const hasPenalties = Number(match.homePenaltyScore) || Number(match.awayPenaltyScore);

    const scoreboard = `
        <div class="grid grid-cols-[1fr_auto_1fr] items-center gap-3 sm:gap-6">
            <div class="flex min-w-0 flex-col items-center gap-2 text-center">
                ${teamLogo(match.home, 'h-16 w-16 sm:h-20 sm:w-20')}
                <span class="break-words text-base font-black text-[#aefb12] sm:text-xl">${teamSideName(match, 'home')}</span>
            </div>
            <div class="text-center">
                <strong class="block whitespace-nowrap text-4xl font-black text-white sm:text-5xl">${homeScore} : ${awayScore}</strong>
                ${hasPenalties ? `<p class="mt-2 text-sm font-bold text-amber-300">Penalty ${match.homePenaltyScore}:${match.awayPenaltyScore}</p>` : ''}
                ${match.isForfeited ? `<p class="mt-2 text-xs font-bold text-red-300">Kontumace${match.forfeitReason ? ` – ${esc(match.forfeitReason)}` : ''}</p>` : ''}
            </div>
            <div class="flex min-w-0 flex-col items-center gap-2 text-center">
                ${teamLogo(match.away, 'h-16 w-16 sm:h-20 sm:w-20')}
                <span class="break-words text-base font-black text-[#05fda3] sm:text-xl">${teamSideName(match, 'away')}</span>
            </div>
        </div>`;

    const info = [
        ['Datum', formatDate(match)],
        ['Začátek', formatTime(match.startTime)],
        ['Konec', formatTime(match.endTime)],
        ['Stadion', esc(match.stadium && match.stadium !== 'TBD' ? match.stadium : '—')],
        ['Diváci', match.spectators ?? '—'],
        ['Hlavní rozhodčí', esc(match.referee || 'Nenominován')],
        ['4. rozhodčí', esc(match.fourthRef || '—')],
        ['VAR', esc(match.var || '—')],
        ['Delegát', esc(match.delegate || '—')]
    ];

    const events = match.events || [];
    const goals = events.filter(event => event.type === 'Goal');
    const subs = events.filter(event => event.type === 'Substitution');
    const cards = events.filter(event => event.type?.includes?.('Card') || ['Yellow', 'Red', 'Second_Yellow'].includes(event.type));
    const kicks = events.filter(event => event.type === 'Penalty_Kick');

    const goalRows = goals.map(event => {
        const typeLabel = event.goalType === 'Penalty' ? 'Penalta' : event.goalType === 'Own' ? 'Vlastní' : 'Běžný';
        return `<tr>
            <td class="p-2 font-bold ${teamSideClass(event.teamSide)}">${teamSideName(match, event.teamSide)}</td>
            <td class="p-2 font-mono text-gray-300">${eventTime(event)}</td>
            <td class="p-2 text-gray-300">${typeLabel}</td>
            <td class="p-2 font-bold text-white">${esc(event.scorer || 'Hráč')}${event.goalType === 'Own' ? ' <span class="text-xs font-normal text-purple-400">(vlastní gól)</span>' : ''}</td>
            <td class="p-2 text-gray-300">${esc(event.assist || (event.goalType === 'Regular' ? 'Bez asistence' : '—'))}</td>
        </tr>`;
    });

    const subRows = subs.map(event => `<tr>
        <td class="p-2 font-bold ${teamSideClass(event.teamSide)}">${teamSideName(match, event.teamSide)}</td>
        <td class="p-2 font-mono text-gray-300">${eventTime(event)}</td>
        <td class="p-2 text-white">${esc(event.playerOut || '—')}</td>
        <td class="p-2 text-white">${esc(event.playerIn || '—')}</td>
    </tr>`);

    const cardRows = cards.map(event => {
        const kind = event.cardKind === 'Second_Yellow' || event.type === 'Second_Yellow_Card' ? '2. žlutá'
            : event.cardKind === 'Yellow' || event.type === 'Yellow_Card' ? 'Žlutá'
                : 'Červená';
        const kindClass = kind === 'Žlutá' ? 'text-yellow-300' : kind === '2. žlutá' ? 'text-amber-400' : 'text-[#f33332]';
        return `<tr>
            <td class="p-2 font-bold ${teamSideClass(event.teamSide)}">${teamSideName(match, event.teamSide)}</td>
            <td class="p-2 font-mono text-gray-300">${eventTime(event)}</td>
            <td class="p-2 text-white">${esc(event.person)}${event.isStaff ? ' <span class="text-xs text-amber-300">(RT)</span>' : ''}</td>
            <td class="p-2 font-bold ${kindClass}">${kind}</td>
            <td class="p-2 text-gray-300">${esc(event.reason || '—')}</td>
        </tr>`;
    });

    const kickRows = kicks.map(event => `<tr>
        <td class="p-2 font-bold ${teamSideClass(event.teamSide)}">${teamSideName(match, event.teamSide)}</td>
        <td class="p-2 text-white">${esc(event.kicker || 'Hráč')}</td>
        <td class="p-2 text-gray-300">${esc(event.goalkeeper || 'Neuveden')}</td>
        <td class="p-2 font-bold ${event.scored ? 'text-[#aefb12]' : 'text-red-300'}">${event.scored ? 'Proměněna' : 'Neúspěšná'}</td>
    </tr>`);

    const periodsBody = `
        <dl class="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <div class="rounded-lg border border-[#1e307d] bg-[#0e1a4f] p-3"><dt class="text-xs text-gray-400">Začátek utkání</dt><dd class="font-mono font-bold text-white">${formatTime(match.startTime)}</dd></div>
            <div class="rounded-lg border border-[#1e307d] bg-[#0e1a4f] p-3"><dt class="text-xs text-gray-400">Konec utkání</dt><dd class="font-mono font-bold text-white">${formatTime(match.endTime)}</dd></div>
        </dl>
        ${kicks.length ? `
            <h3 class="mb-2 mt-5 text-sm font-black uppercase text-white">Penaltový rozstřel</h3>
            ${table(['Tým', 'Hráč', 'Brankář', 'Výsledek'], kickRows, '')}` : ''}`;

    return `
        <p class="text-center text-xs font-bold uppercase tracking-wider text-[#aefb12]">${esc(match.competition)}${stage ? ` · ${esc(stage)}` : ''}</p>
        <div class="mt-4 rounded-xl border border-[#1e307d] bg-[#13236b] p-4 sm:p-6">
            ${scoreboard}
        </div>

        ${section('Informace o utkání', `
            <dl class="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
                ${info.map(([label, value]) => `
                    <div class="rounded-lg border border-[#1e307d] bg-[#0e1a4f] p-3">
                        <dt class="text-xs text-gray-400">${label}</dt>
                        <dd class="mt-1 break-words font-bold text-white">${value}</dd>
                    </div>`).join('')}
            </dl>`)}

        ${section('Sestavy týmů', `
            <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                    <h3 class="mb-2 text-sm font-black ${teamSideClass('home')}">${teamSideName(match, 'home')}</h3>
                    ${rosterList(match, 'home')}
                </div>
                <div>
                    <h3 class="mb-2 text-sm font-black ${teamSideClass('away')}">${teamSideName(match, 'away')}</h3>
                    ${rosterList(match, 'away')}
                </div>
            </div>`)}

        ${section('Realizační tým', `
            <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                    <h3 class="mb-2 text-sm font-black ${teamSideClass('home')}">${teamSideName(match, 'home')}</h3>
                    ${staffList(match, 'home')}
                </div>
                <div>
                    <h3 class="mb-2 text-sm font-black ${teamSideClass('away')}">${teamSideName(match, 'away')}</h3>
                    ${staffList(match, 'away')}
                </div>
            </div>`)}

        ${section('Hrací části', periodsBody)}
        ${section('Střídání', table(['Tým', 'Čas', 'Odchází', 'Nastupuje'], subRows, 'Žádná střídání nebyla zaznamenána.'))}
        ${section('Branky a asistence', table(['Tým', 'Čas', 'Typ', 'Střelec', 'Asistence'], goalRows, 'Zatím nejsou zaznamenané žádné branky.'))}
        ${section('Karty', table(['Tým', 'Čas', 'Osoba', 'Karta', 'Důvod'], cardRows, 'Zatím nejsou zaznamenané žádné karty.'))}
    `;
}

async function loadMatch() {
    const id = new URLSearchParams(window.location.search).get('id');
    if (!id || !/^\d+$/.test(id)) {
        root.innerHTML = '<p class="py-16 text-center text-gray-400">Zápas nebyl nalezen.</p>';
        return;
    }
    try {
        const response = await fetch(`${API_ORIGIN}/api/match-summary/${encodeURIComponent(id)}`, { credentials: 'include' });
        if (response.status === 401) {
            root.innerHTML = `<div class="py-16 text-center">
                <p class="text-gray-300">Souhrn utkání si mohou prohlédnout přihlášení uživatelé portálu.</p>
                <a href="/" class="mt-5 inline-flex items-center gap-2 rounded-lg bg-[#aefb12] px-5 py-3 font-black text-[#13236b]"><i class="fa-brands fa-discord" aria-hidden="true"></i>Přihlásit se na portálu</a>
            </div>`;
            return;
        }
        const data = await response.json();
        if (!response.ok || !data.success) {
            root.innerHTML = '<p class="py-16 text-center text-gray-400">Zápas nebyl nalezen.</p>';
            return;
        }
        document.title = `${data.match.home?.shortName || 'Domácí'} – ${data.match.away?.shortName || 'Hosté'} | CVFL Portál`;
        root.innerHTML = renderMatch(data.match);
    } catch (error) {
        root.innerHTML = '<p class="py-16 text-center text-gray-400">Souhrn utkání se nepodařilo načíst. Zkuste to později.</p>';
    }
}

loadMatch();

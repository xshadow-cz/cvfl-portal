/**
 * CVFL Portál - Můj klub: pro majitele a trenéry. Trenéry a Discord klubu spravuje jen majitel.
 */

import { state, teamsData, playersData, trainersData, matchesData } from './state.js';
import { openConfirmModal, showToast } from './ui.js';
import { getCompetitionLogoMarkup } from './competitions.js';
import { getTeamColor, getTeamLogoMarkup, escapeTeamName as escapeHtml } from './team-logo.js';
import {
    apiAppointManager, apiSackManager, apiSetClubDiscord, apiGetRobloxAvatarByName, loadInitialStateFromAPI,
    apiGetClothing, apiSubmitKit, apiRemoveKit
} from './api.js';
import {
    KIT_SLOTS, findKit, clothingSlot, kitImages, fillClothing, copyButtons, catalogLink, catalogLinks
} from './kits.js';
import { clubFinanceMarkup } from './finance.js';
import { openMatchProtocol, getMatchIdFromPath } from './matches.js';
import { getMatchStatusLabel } from './match-status.js';
import { getMatchRoundLabel } from './match-rounds.js';

const MAX_MANAGERS = 3;
const STATUS = {
    pending: ['Čeká na schválení', 'bg-amber-400/15 text-amber-200'],
    rejected: ['Zamítnuto', 'bg-red-500/15 text-red-300']
};
const LEAGUE_NAMES = { '1_Liga': 'CVFL 1. Liga', '2_Liga': 'CVFL 2. Liga' };

// Podstránky Mého klubu; vybraná je v adrese za #, aby vydržela obnovení stránky.
const PAGES = [
    ['funkcionari', 'Funkcionáři'],
    ['kadr', 'Kádr'],
    ['zapasy', 'Zápasy'],
    ['prestupy', 'Přestupy'],
    ['prestupovy-trh', 'Přestupový trh'],
    ['volni-hraci', 'Volní hráči'],
    ['finance', 'Finance'],
    ['dresy', 'Dresy'],
    ['discord', 'Discord server']
];
const pageFromHash = () => PAGES.find(([id]) => `#${id}` === window.location.hash)?.[0];

let page = pageFromHash() || PAGES[0][0];
let selectedTeamId = null;
let busy = false;
// Výsledek poslední akce; zůstává na stránce, aby šel celý přečíst (chybějící role).
let notice = null;
// Rozepsané hodnoty formulářů, aby je nepřepsalo obnovení dat.
let form = {};

const nameKey = value => String(value || '').trim().toLowerCase();

// Avatary podle Roblox jména; dotaz na každé jméno jde jen jednou.
const avatarRequests = new Map();
let previewTimer = null;
const kitTimers = new Map();

const avatarSlot = (name, extra = '') => `
    <span data-avatar="${escapeHtml(name)}" class="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-white text-gray-500 ${extra}"><i class="fa-solid fa-user"></i></span>`;

function fillAvatar(slot) {
    const name = slot.dataset.avatar.trim();
    const key = nameKey(name);
    slot.innerHTML = '<i class="fa-solid fa-user"></i>';
    // Roblox jméno má 3 až 20 písmen, číslic nebo podtržítek.
    if (!/^\w{3,20}$/.test(name)) return;
    if (!avatarRequests.has(key)) {
        avatarRequests.set(key, apiGetRobloxAvatarByName(name).catch(error => {
            avatarRequests.delete(key);
            console.warn(`Roblox avatar pro ${name} není dostupný:`, error.message);
            return null;
        }));
    }
    avatarRequests.get(key).then(url => {
        // Mezitím se mohlo v poli napsat jiné jméno.
        if (!url || !slot.isConnected || nameKey(slot.dataset.avatar) !== key) return;
        const image = new Image();
        image.alt = `${name} Roblox avatar`;
        image.className = 'h-full w-full object-cover';
        image.src = url;
        slot.replaceChildren(image);
    });
}

// Kluby, kde je přihlášený uživatel majitelem nebo trenérem (podle propojeného Roblox účtu).
export function getMyClubs() {
    const name = nameKey(state.currentUser?.robloxUsername);
    if (!name) return [];
    // Každý klub jen jednou, i když v něm má uživatel víc záznamů; majitel má přednost.
    const roles = new Map();
    for (const person of trainersData) {
        if (nameKey(person.robloxNick) === name && roles.get(person.teamId) !== 'Owner') roles.set(person.teamId, person.role);
    }
    return [...roles]
        .map(([teamId, role]) => ({ team: teamsData.find(team => team.id === teamId), role }))
        .filter(club => club.team);
}

// Záložku vidí každý přihlášený; kdo klub nevede, dozví se proč.
export function updateClubNavigation() {
    const visible = Boolean(state.currentUser);
    for (const id of ['nav-club', 'bottom-nav-club']) {
        const item = document.getElementById(id);
        if (item) item.style.display = visible ? '' : 'none';
    }
}

const card = (icon, title, body, extra = '') => `
    <section class="space-y-4 rounded-2xl border border-white/10 bg-[#0d0f13] p-5 ${extra}">
        <h3 class="text-sm font-black uppercase tracking-wider text-gray-400"><i class="${icon} mr-2"></i>${title}</h3>
        ${body}
    </section>`;

const input = (name, label, extra = '') => `
    <input data-field="${name}" value="${escapeHtml(form[name] ?? '')}" placeholder="${label}" aria-label="${label}" ${extra}
        class="w-full min-w-0 rounded-lg border border-[#1e307d] bg-[#13236b] p-2.5 text-sm text-white">`;

const button = (action, label, extra = '') => `
    <button type="button" data-action="${action}" ${busy ? 'disabled' : ''} ${extra}
        class="rounded-lg bg-[#aefb12] px-4 py-2.5 text-sm font-black text-[#0d0f13] disabled:opacity-50">${label}</button>`;

const personLine = (person, action = '') => `
    <li class="flex items-center gap-3 rounded-xl bg-white/5 p-3">
        ${avatarSlot(person.robloxNick)}
        <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-bold text-white">${escapeHtml(person.robloxNick)}</span>
            <span class="block truncate text-xs text-gray-400"><i class="fa-brands fa-discord mr-1"></i>${escapeHtml(person.discordNick)}</span>
        </span>
        ${person.role === 'Owner' && person.percent != null ? `<span class="shrink-0 text-sm font-black text-[#aefb12]" title="Podíl v klubu">${person.percent.toLocaleString('cs-CZ')} %</span>` : ''}
        ${action}
    </li>`;

const list = (people, render, empty) => people.length
    ? `<ul class="space-y-2">${people.map(render).join('')}</ul>`
    : `<p class="text-sm text-gray-500">${empty}</p>`;

// Čekající a poslední zamítnuté žádosti klubu; schválený trenér je už v seznamu.
function requestList(teamId) {
    const all = state.managerRequests.filter(request => request.teamId === teamId);
    const shown = [...all.filter(request => request.status === 'pending'),
        ...all.filter(request => request.status === 'rejected').slice(-3)];
    if (!shown.length) return '';
    return `<ul class="space-y-2">${shown.map(request => `
        <li class="rounded-xl border border-white/10 p-3 text-xs">
            <div class="flex items-center justify-between gap-2">
                <span class="flex min-w-0 items-center gap-2">${avatarSlot(request.robloxNick)}<span class="truncate font-bold text-white">${escapeHtml(request.robloxNick)}</span></span>
                <span class="shrink-0 rounded-full px-2 py-1 font-bold ${STATUS[request.status][1]}">${STATUS[request.status][0]}</span>
            </div>
            ${request.reason ? `<p class="mt-1 text-gray-400">Důvod: ${escapeHtml(request.reason)}</p>` : ''}
        </li>`).join('')}</ul>`;
}

function managersCard(teamId, people, isOwner) {
    const managers = people.filter(person => person.role === 'Manager');
    const rows = list(managers, person => personLine(person, isOwner
        ? `<button type="button" data-action="sack" data-id="${person.id}" ${busy ? 'disabled' : ''} class="rounded-lg border border-red-500/40 px-3 py-1.5 text-xs font-bold text-red-400 hover:bg-red-500/10 disabled:opacity-50">Odvolat</button>`
        : ''), 'Klub zatím nemá žádného trenéra.');
    const waiting = state.managerRequests.filter(request => request.teamId === teamId && request.status === 'pending');
    let appoint = '';
    if (isOwner && managers.length + waiting.length < MAX_MANAGERS) {
        appoint = `
            <div class="grid gap-2 border-t border-white/10 pt-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
                <div class="flex min-w-0 items-center gap-2">
                    ${avatarSlot(form.robloxNick || '', 'form-avatar')}
                    ${input('robloxNick', 'Roblox username', 'maxlength="100"')}
                </div>
                ${input('discordNick', 'Discord username nebo ID', 'maxlength="100"')}
                ${button('appoint', busy ? 'Ověřuji…' : 'Požádat')}
            </div>
            <p class="text-xs text-gray-500">Žádost schvaluje vedení ligy. Trenér musí být na CVFL Discordu, v Roblox skupině a mít na portálu propojený Roblox účet.</p>`;
    }
    return card('fa-solid fa-clipboard-user', `Trenéři ${managers.length}/${MAX_MANAGERS}`, rows + requestList(teamId) + appoint);
}

function discordCard(team, isOwner) {
    const link = /^https?:\/\//.test(team.discordServer || '') ? team.discordServer : '';
    const join = link
        ? `<a href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-2 rounded-lg bg-[#5865f2] px-4 py-2.5 text-sm font-black text-white no-underline hover:brightness-110"><i class="fa-brands fa-discord"></i> Otevřít Discord klubu</a>`
        : '<p class="text-sm text-gray-500">Klub zatím nemá nastavený Discord server.</p>';
    const edit = isOwner ? `
        <div class="grid gap-2 border-t border-white/10 pt-4 sm:grid-cols-[minmax(0,1fr)_auto]">
            ${input('link', 'https://discord.gg/…', 'maxlength="200" type="url"')}
            ${button('discord', 'Uložit')}
        </div>
        <p class="text-xs text-gray-500">Pozvánka se ukáže i v seznamu týmů na Discordu. Prázdné pole ji odstraní.</p>` : '';
    return card('fa-brands fa-discord', 'Discord klubu', join + edit);
}

// ID z čísla nebo z celé adresy z Roblox katalogu.
const parseAssetId = value => /^\s*(?:https?:\/\/\S*?\/(?:catalog|library)\/)?(\d{4,20})(?:[/?#]\S*)?\s*$/.exec(value || '')?.[1] || '';

// Pole formuláře dresu: tričko a kalhoty.
const KIT_FIELDS = [['shirt', 'ID trička nebo odkaz', 'Tričko'], ['pants', 'ID kalhot nebo odkaz', 'Kalhoty']];

const removeButton = (slot, part, entry, label) => `
    <button type="button" data-action="kit-remove" data-slot="${slot}" data-part="${part}" data-id="${escapeHtml(entry.createdAt)}" ${busy ? 'disabled' : ''} class="text-xs font-bold text-gray-500 hover:text-red-400 disabled:opacity-50">${label}</button>`;

const badge = (text, style) => `<span class="shrink-0 rounded-full px-2 py-1 text-xs font-bold ${style}">${text}</span>`;

// Žádost vedle schváleného dresu: čekající nebo zamítnutá náhrada.
function kitRequest(slot, request, replaces) {
    const pending = request.status === 'pending';
    return `
        <div class="space-y-2 rounded-xl border p-3 ${pending ? 'border-amber-400/30 bg-amber-400/5' : 'border-red-500/30 bg-red-500/5'}">
            <p class="text-xs font-bold ${pending ? 'text-amber-200' : 'text-red-300'}">${pending ? (replaces ? 'Nový dres čeká na schválení' : 'Čeká na schválení vedením ligy') : 'Zamítnuto'}</p>
            ${replaces ? kitImages(request) : ''}
            ${request.reason ? `<p class="text-xs text-gray-300">Důvod: ${escapeHtml(request.reason)}</p>` : ''}
            ${removeButton(slot, 'request', request, pending ? 'Stáhnout žádost' : 'Skrýt')}
        </div>`;
}

function kitCard(team, slot, label) {
    const { approved, request } = findKit(team.id, slot) || {};
    const pending = request?.status === 'pending' ? request : null;
    // Velký náhled ukazuje platný dres, a dokud žádný není, ten čekající.
    const shown = approved || pending;
    const status = approved ? badge('Schváleno', 'bg-emerald-400/15 text-emerald-300')
        : request ? badge(...(pending ? STATUS.pending : STATUS.rejected))
            : badge('Chybí', 'bg-white/5 text-gray-400');
    // Barva se nabízí z posledního dresu, jinak klubová.
    const color = form[`color_${slot}`] || (pending || approved)?.color || getTeamColor(team);
    return `
        <section class="flex flex-col gap-3 rounded-2xl border border-white/10 bg-[#0d0f13] p-4">
            <header class="flex items-center justify-between gap-2">
                <h3 class="text-sm font-black uppercase tracking-wider text-white">${label}</h3>
                ${status}
            </header>
            ${kitImages(shown)}
            ${shown ? catalogLinks(shown) : ''}
            ${approved ? `${copyButtons(approved)}${removeButton(slot, 'approved', approved, 'Odstranit dres')}` : ''}
            ${request ? kitRequest(slot, request, Boolean(approved)) : ''}
            <div class="mt-auto space-y-2 border-t border-white/10 pt-3">
                ${shown ? '<p class="text-xs text-gray-500">Změna dresu (prázdné pole zůstane, jak je):</p>' : ''}
                ${KIT_FIELDS.map(([part, placeholder]) => `
                    ${input(`${part}_${slot}`, placeholder, `maxlength="200" data-kit-input="${slot}"`)}
                    <div data-kit-preview="${part}_${slot}" class="space-y-2"></div>`).join('')}
                <label class="flex items-center justify-between gap-2 text-xs font-bold text-gray-300">
                    Hlavní barva dresu
                    <input type="color" data-field="color_${slot}" value="${escapeHtml(color.toLowerCase())}" class="h-9 w-14 cursor-pointer rounded-lg border border-white/10 bg-transparent">
                </label>
                ${button('kit-submit', 'Odeslat ke schválení', `data-slot="${slot}" data-color="${escapeHtml(color.toLowerCase())}" style="width:100%"`)}
            </div>
        </section>`;
}

function kitsPage(team) {
    return `
        <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            ${KIT_SLOTS.map(([slot, label]) => kitCard(team, slot, label)).join('')}
        </div>
        <p class="text-xs text-gray-500">Zadejte ID trička (Shirt) a kalhot (Pants) z Roblox katalogu. Hlavní barva slouží rozhodčím k odhalení podobných dresů. Nový dres platí až po schválení vedením ligy, do té doby zůstává ten dosavadní.</p>`;
}

// Náhled rozepsaného ID: ověří, že jde o tričko nebo kalhoty.
async function showKitPreview(panel, field) {
    const box = panel.querySelector(`[data-kit-preview="${field}"]`);
    const value = form[field] || '';
    const assetId = parseAssetId(value);
    if (!box) return;
    const hint = (text, style = 'text-gray-500') => { box.innerHTML = text ? `<p class="text-xs ${style}">${escapeHtml(text)}</p>` : ''; };
    if (!value.trim()) return hint('');
    if (!assetId) return hint('Zadejte číselné ID nebo odkaz z katalogu.', 'text-red-300');
    hint('Načítám náhled…');
    // Mezitím se mohlo napsat jiné ID nebo překreslit stránka.
    const current = () => box.isConnected && parseAssetId(form[field]) === assetId;
    const part = field.split('_')[0];
    try {
        const item = await apiGetClothing(part, assetId);
        if (!current()) return;
        box.innerHTML = `${clothingSlot(assetId, part, 'w-full')}<div>${catalogLink({ ...item, assetId })}</div>`;
        fillClothing(box);
    } catch (error) {
        if (current()) hint(error.message, 'text-red-300');
    }
}

// Text pro ty, kdo žádný klub nevedou.
function emptyState() {
    const name = nameKey(state.currentUser?.robloxUsername);
    const player = name && playersData.find(item => !item.isArchived && nameKey(item.robloxNick) === name);
    const team = player && teamsData.find(item => item.id === player.teamId);
    const linkUrl = document.getElementById('account-roblox')?.href;
    let title = 'Nejste součástí žádného klubu';
    let text = 'Až vás vedení ligy zapíše jako majitele klubu nebo vám schválí funkci trenéra, uvidíte tady svůj klub.';
    let action = '';
    if (!name) {
        title = 'Nemáte propojený Roblox účet';
        text = 'Klub se pozná podle Roblox účtu. Propojte ho a pokud nějaký klub vedete, uvidíte ho tady.';
        action = linkUrl ? `<a href="${escapeHtml(linkUrl)}" class="inline-block rounded-lg bg-[#aefb12] px-4 py-2 text-xs font-black text-[#13236b] no-underline shadow">Propojit Roblox účet</a>` : '';
    } else if (team) {
        title = `Hrajete za ${team.name}`;
        text = 'Tuhle stránku ale spravují jen majitelé a trenéři klubu.';
    }
    return `
        <div class="space-y-3 py-12 text-center">
            <i class="fa-solid fa-shield-halved text-4xl text-gray-500"></i>
            <h2 class="text-2xl font-black text-white">${escapeHtml(title)}</h2>
            <p class="mx-auto max-w-md text-sm text-gray-400">${text}</p>
            ${action}
        </div>`;
}

const kickoff = match => Date.parse(match.matchDate) || null;

function matchRow(match) {
    const side = teamId => {
        const team = teamsData.find(item => item.id === teamId);
        return team ? `${getTeamLogoMarkup(team, 'h-8 w-8 shrink-0') || ''}<span class="truncate">${escapeHtml(team.name)}</span>` : '<span>?</span>';
    };
    const time = kickoff(match);
    const date = time ? new Date(time).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Termín neurčen';
    const played = match.status === 'Completed' || match.status === 'In_Progress';
    return `
        <li class="space-y-3 rounded-2xl border border-white/10 bg-[#0d0f13] p-4">
            <div class="flex flex-wrap justify-between gap-2 text-xs text-gray-400">
                <span class="font-bold text-[#aefb12]">${escapeHtml(match.competition)} · ${escapeHtml(getMatchRoundLabel(match))}</span>
                <span>${escapeHtml(date)}${match.stadium && match.stadium !== 'TBD' ? ` · ${escapeHtml(match.stadium)}` : ''}</span>
            </div>
            <div class="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 text-sm font-black text-white">
                <div class="flex min-w-0 items-center gap-2">${side(match.homeTeamId)}</div>
                <div class="text-center">
                    <span class="block text-xl">${played ? `${match.homeScore}:${match.awayScore}` : 'vs'}</span>
                    <span class="block text-[10px] font-bold uppercase text-gray-500">${escapeHtml(getMatchStatusLabel(match.status))}</span>
                </div>
                <div class="flex min-w-0 flex-row-reverse items-center gap-2 text-right">${side(match.awayTeamId)}</div>
            </div>
            <div class="flex flex-wrap justify-end gap-2 border-t border-white/10 pt-3">
                <button type="button" data-public-match="${match.id}" class="rounded-lg border border-white/10 px-4 py-2 text-xs font-bold text-gray-300 hover:bg-white/5">Stránka utkání</button>
                <button type="button" data-action="protocol" data-id="${match.id}" class="rounded-lg bg-[#aefb12] px-4 py-2 text-xs font-black text-[#0d0f13]">Zápis o utkání</button>
            </div>
        </li>`;
}

function matchesPage(team) {
    const own = matchesData.filter(match => match.homeTeamId === team.id || match.awayTeamId === team.id);
    const done = match => match.status === 'Completed';
    // Nadcházející od nejbližšího (bez termínu na konci), odehrané od nejnovějšího.
    const upcoming = own.filter(match => !done(match)).sort((a, b) => (kickoff(a) || Infinity) - (kickoff(b) || Infinity));
    const played = own.filter(done).sort((a, b) => (kickoff(b) || 0) - (kickoff(a) || 0));
    const section = (title, matches, empty) => `
        <section class="space-y-3">
            <h3 class="text-sm font-black uppercase tracking-wider text-gray-400">${title}</h3>
            ${matches.length ? `<ul class="grid gap-3 xl:grid-cols-2">${matches.map(matchRow).join('')}</ul>` : `<p class="text-sm text-gray-500">${empty}</p>`}
        </section>`;
    return section('Nadcházející', upcoming, 'Žádné naplánované zápasy.') + section('Odehrané', played, 'Zatím žádný odehraný zápas.');
}

// Přestupy, přestupový trh a volní hráči zatím obsah nemají.
function pageContent(team, people, isOwner) {
    if (page === 'funkcionari') {
        return `
        <div class="grid gap-4 lg:grid-cols-2">
            ${card('fa-solid fa-user-tie', 'Majitelé', list(people.filter(person => person.role === 'Owner'), person => personLine(person), 'Klub zatím nemá majitele.'))}
            ${managersCard(team.id, people, isOwner)}
        </div>`;
    }
    if (page === 'zapasy') return matchesPage(team);
    if (page === 'dresy') return kitsPage(team);
    if (page === 'finance') return clubFinanceMarkup(team.id);
    return page === 'discord' ? discordCard(team, isOwner) : '';
}

function draw(panel) {
    const clubs = getMyClubs();
    if (!clubs.length) {
        panel.innerHTML = emptyState();
        return;
    }
    const club = clubs.find(item => item.team.id === selectedTeamId) || clubs[0];
    const { team } = club;
    if (team.id !== selectedTeamId) {
        selectedTeamId = team.id;
        form = {};
        notice = null;
    }
    form.link ??= team.discordServer || '';
    const isOwner = club.role === 'Owner';
    const people = trainersData.filter(person => person.teamId === team.id);
    const color = getTeamColor(team);
    const logo = getTeamLogoMarkup(team, 'h-20 w-20') || '<i class="fa-solid fa-shield-halved text-4xl text-gray-300"></i>';
    const switcher = clubs.length > 1 ? `
        <div class="flex gap-2 overflow-x-auto pb-1">
            ${clubs.map(item => `<button type="button" data-action="team" data-id="${item.team.id}" class="shrink-0 rounded-full border px-4 py-2 text-xs font-bold ${item.team.id === team.id ? 'border-[#aefb12] text-[#aefb12]' : 'border-white/10 text-gray-300'}">${escapeHtml(item.team.name)}</button>`).join('')}
        </div>` : '';

    panel.innerHTML = `
        ${switcher}
        <header class="flex flex-wrap items-center gap-5 overflow-hidden rounded-2xl p-6" style="background:linear-gradient(120deg, ${color} 0%, ${color}99 45%, #0d0f13 100%)">
            <span class="flex h-28 w-28 shrink-0 items-center justify-center rounded-2xl bg-black/40">${logo}</span>
            <div class="flex min-h-28 min-w-0 flex-1 flex-col justify-between py-2">
                <p class="flex items-center gap-0.5 text-xs font-black uppercase leading-none tracking-[0.12em] ${team.league === '2_Liga' ? 'text-[#05fda3]' : 'text-[#aefb12]'}">${getCompetitionLogoMarkup(LEAGUE_NAMES[team.league], '-my-1 h-5 w-5')}${LEAGUE_NAMES[team.league] || 'CVFL'}</p>
                <h2 class="break-words text-4xl font-black leading-none text-white sm:text-6xl">${escapeHtml(team.name)}</h2>
                <span class="text-sm font-bold leading-none text-gray-300">${isOwner ? 'Majitel klubu' : 'Trenér'}</span>
            </div>
        </header>
        ${notice ? `<p role="alert" class="rounded-xl border p-4 text-sm font-bold ${notice.error ? 'border-red-500/50 bg-red-500/10 text-red-300' : 'border-amber-400/50 bg-amber-400/10 text-amber-200'}">${escapeHtml(notice.text)}</p>` : ''}
        <nav aria-label="Podstránky klubu" class="flex gap-6 overflow-x-auto border-b border-white/10">
            ${PAGES.map(([id, label]) => `<button type="button" data-action="page" data-id="${id}" ${id === page ? 'aria-current="page"' : ''} class="fis-tab-btn ${id === page ? 'active' : 'text-gray-400 hover:text-white'} shrink-0 whitespace-nowrap py-3 text-sm font-bold">${label}</button>`).join('')}
        </nav>
        ${pageContent(team, people, isOwner)}`;
    panel.querySelectorAll('[data-avatar]').forEach(fillAvatar);
    fillClothing(panel);
    if (page === 'dresy') {
        KIT_SLOTS.flatMap(([slot]) => KIT_FIELDS.map(([part]) => `${part}_${slot}`))
            .filter(field => form[field]).forEach(field => showKitPreview(panel, field));
    }
}

async function run(panel, action, successMessage, onSuccess) {
    if (busy) return;
    busy = true;
    notice = null;
    draw(panel);
    try {
        const warnings = (await action())?.warnings || [];
        onSuccess?.();
        await loadInitialStateFromAPI();
        if (warnings.length) notice = { text: warnings.join(' ') };
        showToast(successMessage);
    } catch (error) {
        notice = { text: error.message, error: true };
    }
    busy = false;
    draw(panel);
}

function bind(panel) {
    panel.addEventListener('input', event => {
        const { field } = event.target.dataset;
        if (field) form[field] = event.target.value;
        const { kitInput } = event.target.dataset;
        if (kitInput) {
            clearTimeout(kitTimers.get(field));
            kitTimers.set(field, setTimeout(() => showKitPreview(panel, field), 600));
        }
        if (field === 'robloxNick') {
            // Náhled avatara až po dopsání, ať se neptá na každé písmeno.
            clearTimeout(previewTimer);
            const value = event.target.value;
            previewTimer = setTimeout(() => {
                const slot = panel.querySelector('.form-avatar');
                if (!slot) return;
                slot.dataset.avatar = value;
                fillAvatar(slot);
            }, 600);
        }
    });
    panel.addEventListener('click', event => {
        const target = event.target.closest('button[data-action]');
        if (!target) return;
        const { action, id } = target.dataset;
        const teamId = selectedTeamId;
        if (action === 'page') {
            page = id;
            notice = null;
            window.history.replaceState(window.history.state, '', `#${id}`);
            draw(panel);
        } else if (action === 'protocol') {
            openMatchProtocol(Number(id));
        } else if (action === 'team') {
            selectedTeamId = Number(id);
            form = {};
            notice = null;
            draw(panel);
        } else if (action === 'appoint') {
            const robloxNick = (form.robloxNick || '').trim();
            const discordNick = (form.discordNick || '').trim();
            if (!robloxNick || !discordNick) {
                showToast('Vyplňte Roblox i Discord username.', true);
                return;
            }
            run(panel, () => apiAppointManager(teamId, { robloxNick, discordNick }), 'Žádost byla odeslána vedení ligy.', () => {
                delete form.robloxNick;
                delete form.discordNick;
            });
        } else if (action === 'sack') {
            const person = trainersData.find(item => item.id === Number(id));
            if (!person) return;
            openConfirmModal('Odvolat trenéra?', `${person.robloxNick} přijde o funkci i o role na Discordu a Robloxu.`,
                () => run(panel, () => apiSackManager(teamId, person.id), 'Trenér byl odvolán.'), false);
        } else if (action === 'kit-submit') {
            const { slot } = target.dataset;
            const typed = KIT_FIELDS.map(([part, , label]) => [label, (form[`${part}_${slot}`] || '').trim()]);
            const invalid = typed.find(([, value]) => value && !parseAssetId(value));
            if (invalid) {
                showToast(`${invalid[0]}: zadejte číselné ID nebo odkaz z katalogu.`, true);
                return;
            }
            const [assetId, pantsId] = typed.map(([, value]) => parseAssetId(value));
            const color = form[`color_${slot}`] || target.dataset.color;
            run(panel, () => apiSubmitKit(teamId, slot, { assetId, pantsId, color }), 'Dres byl odeslán ke schválení.', () => {
                for (const part of ['shirt', 'pants', 'color']) delete form[`${part}_${slot}`];
            });
        } else if (action === 'kit-remove') {
            const { slot, part } = target.dataset;
            const remove = () => run(panel, () => apiRemoveKit(teamId, slot, part, id), 'Hotovo.');
            if (part !== 'approved') remove();
            else openConfirmModal('Odstranit schválený dres?', 'Nový dres bude muset vedení ligy znovu schválit.', remove, false);
        } else if (action === 'discord') {
            run(panel, () => apiSetClubDiscord(teamId, (form.link || '').trim()), 'Discord klubu byl uložen.');
        }
    });
}

export function renderClub() {
    const panel = document.getElementById('club-content');
    if (!panel) return;
    page = pageFromHash() || page;
    // Obnovená stránka se zápisem: pod ním zůstanou zápasy klubu, který v něm hraje.
    const openedId = getMatchIdFromPath(window.location.pathname);
    if (openedId !== null) {
        page = 'zapasy';
        const match = matchesData.find(item => item.id === openedId);
        const club = match && getMyClubs().find(({ team }) => team.id === match.homeTeamId || team.id === match.awayTeamId);
        if (club) selectedTeamId ??= club.team.id;
    }
    if (!panel.dataset.bound) {
        panel.dataset.bound = '1';
        bind(panel);
    } else if (panel.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') {
        return; // Nepřekreslovat pole, do kterého se zrovna píše.
    }
    draw(panel);
}

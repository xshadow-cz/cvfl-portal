/**
 * CVFL Portál - Dresy: společné prvky, dresy u zápasu a schvalování na webu administrace
 */

import { state, teamsData, hasRole } from './state.js';
import { showToast, openConfirmModal } from './ui.js';
import { getTeamLogoMarkup, escapeTeamName as escapeHtml } from './team-logo.js';
import { apiGetClothingImage, apiDecideKit, apiDeleteKit, loadInitialStateFromAPI } from './api.js';
import { planMatchKits } from './kit-colors.js';

export const KIT_SLOTS = [
    ['home', 'Domácí'],
    ['away', 'Venkovní'],
    ['third', 'Třetí'],
    ['goalkeeper', 'Brankářský']
];
export const slotLabel = slot => KIT_SLOTS.find(([id]) => id === slot)?.[1] || slot;

export const findKit = (teamId, slot) => state.kits.find(kit => kit.teamId === teamId && kit.slot === slot);

// Trenýrky ve Font Awesome zdarma nejsou, proto vlastní kresba.
const ICONS = {
    shirt: '<i class="fa-solid fa-shirt text-3xl"></i>',
    pants: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" class="h-9 w-9"><path d="M5 3h14l.3 2.6H4.7zM4.5 7h15L22 20.2l-7.6.9L12 13l-2.4 8.1-7.6-.9z"/></svg>'
};
const placeholder = part => ICONS[part];

// Místo pro obrázek trička nebo kalhot; doplní ho fillClothing.
export const clothingSlot = (assetId, part = 'shirt', extra = '') => `
    <span data-clothing="${escapeHtml(assetId || '')}" data-part="${part}" class="flex aspect-square min-w-0 items-center justify-center overflow-hidden rounded-xl bg-white/5 text-gray-600 ${extra}">${placeholder(part)}</span>`;

// Tričko a kalhoty vedle sebe.
export const kitImages = (kit, extra = '') => `
    <div class="grid grid-cols-2 gap-1 ${extra}">
        ${clothingSlot(kit?.assetId, 'shirt')}
        ${clothingSlot(kit?.pants?.assetId, 'pants')}
    </div>`;

// Každý obrázek se z portálu stahuje jen jednou.
const imageRequests = new Map();

function fillSlot(slot) {
    const assetId = slot.dataset.clothing;
    if (!assetId) return;
    if (!imageRequests.has(assetId)) {
        imageRequests.set(assetId, apiGetClothingImage(assetId).then(url => {
            // Náhled, který Roblox teprve generuje, se příště zkusí znovu.
            if (!url) imageRequests.delete(assetId);
            return url;
        }).catch(error => {
            imageRequests.delete(assetId);
            console.warn(`Náhled ${assetId} není dostupný:`, error.message);
            return null;
        }));
    }
    imageRequests.get(assetId).then(url => {
        if (!url || !slot.isConnected || slot.dataset.clothing !== assetId) return;
        const image = new Image();
        image.alt = slot.dataset.part === 'pants' ? 'Náhled kalhot' : 'Náhled dresu';
        image.className = 'h-full w-full object-contain';
        image.src = url;
        slot.replaceChildren(image);
    });
}

export const fillClothing = root => root.querySelectorAll('[data-clothing]').forEach(fillSlot);

const colorDot = kit => (kit?.color
    ? `<span class="inline-block h-3 w-3 shrink-0 rounded-full border border-white/30" style="background:${escapeHtml(kit.color)}" title="Hlavní barva ${escapeHtml(kit.color)}"></span>`
    : '');

// compact: do úzkého sloupce se celé ID vejde jen bez popisku.
const copyButton = (assetId, label, compact) => `
    <button type="button" data-copy="${escapeHtml(assetId)}" title="Zkopírovat ID (${label.toLowerCase()})" class="flex w-full items-center justify-between rounded-lg border border-white/10 bg-white/5 py-2 font-bold text-white hover:border-[#aefb12] ${compact ? 'gap-1 px-2 text-[10px]' : 'gap-2 px-3 text-xs'}">
        <span class="truncate">${compact ? '' : `${label} `}${escapeHtml(assetId)}</span><i class="fa-solid fa-copy text-[#aefb12]"></i>
    </button>`;

export const copyButtons = (kit, compact = false) => `
    <div class="space-y-1">
        ${copyButton(kit.assetId, 'Tričko', compact)}
        ${kit.pants ? copyButton(kit.pants.assetId, 'Kalhoty', compact) : ''}
    </div>`;

export const catalogLink = (item, dot = '') => `
    <a href="https://www.roblox.com/catalog/${encodeURIComponent(item.assetId)}" target="_blank" rel="noopener noreferrer" class="flex min-w-0 items-center gap-2 text-sm font-bold text-white no-underline hover:underline" title="${escapeHtml(item.name)}">${dot}<span class="truncate">${escapeHtml(item.name || 'Bez názvu')}</span><i class="fa-solid fa-arrow-up-right-from-square text-[10px] text-gray-500"></i></a>
    ${item.creator ? `<p class="truncate text-xs text-gray-500">Autor: ${escapeHtml(item.creator)}</p>` : ''}`;

export const catalogLinks = kit => `
    <div>${catalogLink(kit, colorDot(kit))}</div>
    ${kit.pants ? `<div>${catalogLink(kit.pants)}</div>` : ''}`;

// Kopírování funguje všude, kde se tlačítko s data-copy objeví.
document.addEventListener('click', async event => {
    const button = event.target.closest('button[data-copy]');
    if (!button) return;
    const assetId = button.dataset.copy;
    try {
        await navigator.clipboard.writeText(assetId);
        showToast(`ID ${assetId} bylo zkopírováno.`);
    } catch {
        showToast('Kopírování se nezdařilo, ID označte a zkopírujte ručně.', true);
    }
});

// ----- Dresy na profilu týmu a u zápasu -----

const approvedKits = teamId => Object.fromEntries(
    KIT_SLOTS.map(([slot]) => [slot, findKit(teamId, slot)?.approved]).filter(([, kit]) => kit)
);

const kitTile = (label, kit, withIds) => `
    <div class="min-w-0 space-y-2">
        <p class="flex items-center gap-2 text-xs font-bold text-gray-300">${colorDot(kit)}${label}</p>
        ${kitImages(kit)}
        ${withIds && kit ? copyButtons(kit, true) : ''}
    </div>`;

// Schválené dresy týmu; bez nich se sekce neukáže.
export function teamKitsSection(teamId) {
    const kits = approvedKits(teamId);
    const tiles = KIT_SLOTS.filter(([slot]) => kits[slot]).map(([slot, label]) => kitTile(label, kits[slot], true));
    return tiles.length ? `
        <div>
            <h3 class="mb-3 text-sm font-bold text-white"><i class="fa-solid fa-shirt mr-2 text-[#aefb12]"></i>Dresy</h3>
            <div class="grid grid-cols-2 gap-4 lg:grid-cols-4">${tiles.join('')}</div>
        </div>` : '';
}

const OFFICIAL_ROLES = ['Admin', 'Referee_Manager', 'DK', 'Delegate', 'Referee'];

/**
 * V čem mají týmy k zápasu nastoupit. Kolizi barev vidí rozhodčí, delegát a vedení.
 * Vrací '' , když ani jeden tým nemá schválený dres.
 */
export function matchKitsMarkup(home, away) {
    if (!home || !away) return '';
    const homeKits = approvedKits(home.id);
    const awayKits = approvedKits(away.id);
    if (!Object.keys(homeKits).length && !Object.keys(awayKits).length) return '';
    const plan = planMatchKits(homeKits, awayKits, home.shortName || home.name, away.shortName || away.name);
    const warnings = hasRole(...OFFICIAL_ROLES) && plan.warnings.length ? `
        <div role="alert" class="space-y-1 rounded-xl border border-amber-400/50 bg-amber-400/10 p-4 text-sm text-amber-200">
            <p class="font-black"><i class="fa-solid fa-triangle-exclamation mr-1"></i> Pozor na barvy dresů</p>
            ${plan.warnings.map(text => `<p>${escapeHtml(text)}</p>`).join('')}
        </div>` : '';
    const side = (team, kits, slot) => `
        <div class="min-w-0 space-y-2">
            <p class="truncate text-sm font-black text-white">${escapeHtml(team.name)}</p>
            <div class="grid grid-cols-2 gap-3">
                ${kitTile(`${slotLabel(slot)}${kits[slot] ? '' : ' (chybí)'}`, kits[slot])}
                ${kitTile(`Brankář${kits.goalkeeper ? '' : ' (chybí)'}`, kits.goalkeeper)}
            </div>
        </div>`;
    return `
        ${warnings}
        <div class="grid gap-6 md:grid-cols-2 md:gap-x-12">
            ${side(home, homeKits, 'home')}
            ${side(away, awayKits, plan.awaySlot)}
        </div>`;
}

// ----- Schvalování (admin.cvfl.cz/dresy) -----

// Nadpis části stránky s počtem vedle.
const heading = (title, count, style = 'bg-white/10 text-gray-300') => `
    <h2 class="flex items-center gap-3 border-b border-white/10 pb-3">${title}<span class="rounded-full px-2.5 py-0.5 text-xs font-black ${style}">${count}</span></h2>`;

let notice = null;

const formatTime = value => new Date(value).toLocaleString('cs-CZ', { dateStyle: 'short', timeStyle: 'short' });
const teamLogo = (team, size) => getTeamLogoMarkup(team, size) || '<i class="fa-solid fa-shield-halved text-gray-400"></i>';
const decisionButton = (kit, part, decision, label, style) => `
    <button type="button" data-team="${kit.teamId}" data-slot="${kit.slot}" data-part="${part}" data-version="${escapeHtml(kit[part].createdAt)}" data-decision="${decision}" class="rounded-lg px-3 py-2 text-xs font-bold disabled:opacity-50 ${style}">${label}</button>`;

function pendingCard(kit) {
    const team = teamsData.find(item => item.id === kit.teamId);
    const { request, approved } = kit;
    return `
        <article class="space-y-3 rounded-2xl border border-amber-400/30 bg-[#0d0f13] p-4">
            <header class="flex items-center gap-3">
                ${teamLogo(team, 'h-10 w-10')}
                <div class="min-w-0">
                    <h3 class="truncate text-sm font-black text-white">${escapeHtml(team.name)}</h3>
                    <p class="text-xs font-bold text-amber-300">${slotLabel(kit.slot)} dres${approved ? ' · náhrada' : ''}</p>
                </div>
            </header>
            ${kitImages(request)}
            ${approved ? `<div class="flex items-center gap-2 text-xs text-gray-400">${kitImages(approved, 'w-28 shrink-0')}<span>${colorDot(approved)} Dosud platný dres</span></div>` : ''}
            ${catalogLinks(request)}
            ${copyButtons(request)}
            <p class="text-xs text-gray-500">Poslal ${escapeHtml(request.submittedBy)} · ${formatTime(request.createdAt)}</p>
            <div class="grid grid-cols-2 gap-2">
                ${decisionButton(kit, 'request', 'approve', 'Schválit', 'bg-[#aefb12] text-[#0d0f13]')}
                ${decisionButton(kit, 'request', 'reject', 'Zamítnout', 'border border-red-500/40 text-red-400')}
            </div>
        </article>`;
}

function teamRow(team) {
    const cells = KIT_SLOTS.map(([slot, label]) => {
        const kit = findKit(team.id, slot);
        const approved = kit?.approved;
        return `
            <div class="min-w-0 space-y-2">
                <p class="flex items-center gap-2 text-xs font-bold text-gray-400">${colorDot(approved)}${label}</p>
                ${kitImages(approved)}
                ${approved ? `${copyButtons(approved, true)}${decisionButton(kit, 'approved', 'delete', 'Smazat dres', 'w-full text-red-400 hover:bg-red-500/10')}` : ''}
            </div>`;
    }).join('');
    const count = state.kits.filter(kit => kit.teamId === team.id && kit.approved).length;
    return `
        <article class="space-y-3 rounded-2xl border border-white/10 bg-[#0d0f13] p-4">
            <header class="flex items-center gap-3">
                ${teamLogo(team, 'h-9 w-9')}
                <h3 class="min-w-0 flex-1 truncate text-sm font-black text-white">${escapeHtml(team.name)}</h3>
                <span class="shrink-0 rounded-full px-2 py-1 text-xs font-bold ${count === KIT_SLOTS.length ? 'bg-emerald-400/15 text-emerald-300' : 'bg-white/5 text-gray-400'}">${count}/${KIT_SLOTS.length}</span>
            </header>
            <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">${cells}</div>
        </article>`;
}

function draw(panel) {
    const teams = [...teamsData].sort((a, b) => a.name.localeCompare(b.name, 'cs'));
    const pending = state.kits.filter(kit => kit.request?.status === 'pending' && teams.some(team => team.id === kit.teamId))
        .sort((a, b) => a.request.createdAt.localeCompare(b.request.createdAt));
    panel.innerHTML = `
        ${notice ? `<p role="alert" class="rounded-xl bg-red-500/10 p-4 text-sm font-bold text-red-300">${escapeHtml(notice)}</p>` : ''}
        <div class="space-y-4">
            ${heading('Čeká na schválení', pending.length, pending.length ? 'bg-amber-400/20 text-amber-300' : undefined)}
            ${pending.length
        ? `<div class="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">${pending.map(pendingCard).join('')}</div>`
        : '<p class="rounded-2xl border border-dashed border-white/10 p-6 text-center text-sm text-gray-400">Nic nečeká na schválení.</p>'}
        </div>
        <div class="space-y-4">
            ${heading('Schválené dresy', state.kits.filter(kit => kit.approved && teams.some(team => team.id === kit.teamId)).length)}
            <div class="grid items-start gap-3 xl:grid-cols-2">${teams.map(teamRow).join('')}</div>
        </div>`;
    fillClothing(panel);
}

async function decide(panel, { team, slot, version, decision }, reason) {
    notice = null;
    panel.querySelectorAll('[data-decision]').forEach(item => { item.disabled = true; });
    try {
        if (decision === 'delete') await apiDeleteKit(team, slot, version);
        else await apiDecideKit(team, slot, decision, { version, reason });
        showToast(decision === 'approve' ? 'Dres byl schválen.' : decision === 'reject' ? 'Dres byl zamítnut.' : 'Dres byl smazán.');
        await loadInitialStateFromAPI();
    } catch (error) {
        notice = error.message;
    }
    draw(panel);
}

function bind(panel) {
    panel.addEventListener('click', event => {
        const button = event.target.closest('button[data-decision]');
        if (!button) return;
        const data = { ...button.dataset };
        if (data.decision === 'approve') decide(panel, data);
        else if (data.decision === 'reject') openConfirmModal('Zamítnout dres?', 'Klub uvidí důvod.', reason => decide(panel, data, reason), true);
        else openConfirmModal('Smazat dres?', 'Klub o schválený dres přijde a bude ho muset poslat znovu.', () => decide(panel, data), false);
    });
}

export function renderKits() {
    const panel = document.getElementById('admin-kits-list');
    if (!panel) return;
    if (!panel.dataset.bound) {
        panel.dataset.bound = '1';
        bind(panel);
    }
    draw(panel);
}

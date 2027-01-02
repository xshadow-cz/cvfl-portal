/**
 * CVFL Portál - Dresy: společné prvky a schvalování na webu administrace
 */

import { state, teamsData } from './state.js';
import { showToast, openConfirmModal } from './ui.js';
import { getTeamLogoMarkup, escapeTeamName as escapeHtml } from './team-logo.js';
import { apiGetShirtImage, apiDecideKit, loadInitialStateFromAPI } from './api.js';

export const KIT_SLOTS = [
    ['home', 'Domácí'],
    ['away', 'Venkovní'],
    ['third', 'Třetí'],
    ['goalkeeper', 'Brankářský']
];
const slotLabel = slot => KIT_SLOTS.find(([id]) => id === slot)?.[1] || slot;

export const findKit = (teamId, slot) => state.kits.find(kit => kit.teamId === teamId && kit.slot === slot);

// Místo pro obrázek trička; doplní ho fillShirts. Bez ID zůstane prázdné tričko.
export const shirtSlot = (assetId, extra = '') => `
    <span data-shirt="${escapeHtml(assetId || '')}" class="flex aspect-square items-center justify-center overflow-hidden rounded-xl bg-white/5 text-gray-600 ${extra}"><i class="fa-solid fa-shirt text-4xl"></i></span>`;

// Každý obrázek se z portálu stahuje jen jednou.
const imageRequests = new Map();

export function fillShirt(slot) {
    const assetId = slot.dataset.shirt;
    slot.innerHTML = '<i class="fa-solid fa-shirt text-4xl"></i>';
    if (!assetId) return;
    if (!imageRequests.has(assetId)) {
        imageRequests.set(assetId, apiGetShirtImage(assetId).then(url => {
            // Náhled, který Roblox teprve generuje, se příště zkusí znovu.
            if (!url) imageRequests.delete(assetId);
            return url;
        }).catch(error => {
            imageRequests.delete(assetId);
            console.warn(`Náhled trička ${assetId} není dostupný:`, error.message);
            return null;
        }));
    }
    imageRequests.get(assetId).then(url => {
        if (!url || !slot.isConnected || slot.dataset.shirt !== assetId) return;
        const image = new Image();
        image.alt = 'Náhled dresu';
        image.className = 'h-full w-full object-contain';
        image.src = url;
        slot.replaceChildren(image);
    });
}

export const fillShirts = root => root.querySelectorAll('[data-shirt]').forEach(fillShirt);

// compact: do úzkého sloupce se celé ID vejde jen bez popisku.
export const copyButton = (assetId, compact = false) => `
    <button type="button" data-copy="${escapeHtml(assetId)}" title="Zkopírovat ID trička" class="flex w-full items-center justify-between rounded-lg border border-white/10 bg-white/5 py-2 ${compact ? 'gap-1 px-2 text-[10px]' : 'gap-2 px-3 text-xs'} font-bold text-white hover:border-[#aefb12]">
        <span class="truncate">${compact ? '' : 'ID '}${escapeHtml(assetId)}</span><i class="fa-solid fa-copy text-[#aefb12]"></i>
    </button>`;

export async function copyAssetId(assetId) {
    try {
        await navigator.clipboard.writeText(assetId);
        showToast(`ID ${assetId} bylo zkopírováno.`);
    } catch {
        showToast('Kopírování se nezdařilo, ID označte a zkopírujte ručně.', true);
    }
}

export const catalogLink = kit => `
    <a href="https://www.roblox.com/catalog/${encodeURIComponent(kit.assetId)}" target="_blank" rel="noopener noreferrer" class="block truncate text-sm font-bold text-white no-underline hover:underline" title="${escapeHtml(kit.name)}">${escapeHtml(kit.name || 'Bez názvu')} <i class="fa-solid fa-arrow-up-right-from-square text-[10px] text-gray-500"></i></a>
    ${kit.creator ? `<p class="truncate text-xs text-gray-500">Autor: ${escapeHtml(kit.creator)}</p>` : ''}`;

// ----- Schvalování (admin.cvfl.cz/dresy) -----

let notice = null;

const formatTime = value => new Date(value).toLocaleString('cs-CZ', { dateStyle: 'short', timeStyle: 'short' });
const teamLogo = (team, size) => getTeamLogoMarkup(team, size) || '<i class="fa-solid fa-shield-halved text-gray-400"></i>';
const decisionButton = (kit, assetId, decision, label, style) => `
    <button type="button" data-team="${kit.teamId}" data-slot="${kit.slot}" data-asset="${escapeHtml(assetId)}" data-decision="${decision}" class="rounded-lg px-3 py-2 text-xs font-bold disabled:opacity-50 ${style}">${label}</button>`;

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
            ${shirtSlot(request.assetId, 'w-full')}
            ${approved ? `<div class="flex items-center gap-2 text-xs text-gray-400">${shirtSlot(approved.assetId, 'w-14 shrink-0')}<span>Dosud platný dres</span></div>` : ''}
            <div>${catalogLink(request)}</div>
            ${copyButton(request.assetId)}
            <p class="text-xs text-gray-500">Poslal ${escapeHtml(request.submittedBy)} · ${formatTime(request.createdAt)}</p>
            <div class="grid grid-cols-2 gap-2">
                ${decisionButton(kit, request.assetId, 'approve', 'Schválit', 'bg-[#aefb12] text-[#0d0f13]')}
                ${decisionButton(kit, request.assetId, 'reject', 'Zamítnout', 'border border-red-500/40 text-red-400')}
            </div>
        </article>`;
}

function teamRow(team) {
    const cells = KIT_SLOTS.map(([slot, label]) => {
        const kit = findKit(team.id, slot);
        const approved = kit?.approved;
        return `
            <div class="space-y-2">
                <p class="text-xs font-bold text-gray-400">${label}</p>
                ${shirtSlot(approved?.assetId, `w-full ${approved ? '' : 'border border-dashed border-white/10'}`)}
                ${approved ? `${copyButton(approved.assetId, true)}${decisionButton(kit, approved.assetId, 'revoke', 'Zrušit schválení', 'w-full text-red-400 hover:bg-red-500/10')}` : ''}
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
        <div class="space-y-3">
            <h2>Čeká na schválení${pending.length ? ` (${pending.length})` : ''}</h2>
            ${pending.length
        ? `<div class="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">${pending.map(pendingCard).join('')}</div>`
        : '<p class="text-xs text-gray-400">Nic nečeká na schválení.</p>'}
        </div>
        <div class="space-y-3">
            <h2>Schválené dresy</h2>
            <div class="grid items-start gap-3 xl:grid-cols-2">${teams.map(teamRow).join('')}</div>
        </div>`;
    fillShirts(panel);
}

async function decide(panel, { team, slot, asset, decision }, reason) {
    notice = null;
    panel.querySelectorAll('[data-decision]').forEach(item => { item.disabled = true; });
    try {
        await apiDecideKit(team, slot, decision === 'approve' ? 'approve' : 'reject', { assetId: asset, reason });
        showToast(decision === 'approve' ? 'Dres byl schválen.' : decision === 'reject' ? 'Dres byl zamítnut.' : 'Schválení bylo zrušeno.');
        await loadInitialStateFromAPI();
    } catch (error) {
        notice = error.message;
    }
    draw(panel);
}

function bind(panel) {
    panel.addEventListener('click', event => {
        const copy = event.target.closest('button[data-copy]');
        if (copy) {
            copyAssetId(copy.dataset.copy);
            return;
        }
        const button = event.target.closest('button[data-decision]');
        if (!button) return;
        const data = { ...button.dataset };
        if (data.decision === 'approve') decide(panel, data);
        else openConfirmModal(data.decision === 'reject' ? 'Zamítnout dres?' : 'Zrušit schválení dresu?',
            'Klub uvidí důvod.', reason => decide(panel, data, reason), true);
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

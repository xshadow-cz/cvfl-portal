/**
 * CVFL Portál - Administrace: majitelé a manažeři týmů
 */

import { teamsData, trainersData } from './state.js';
import { showToast } from './ui.js';
import { apiSaveTeamManagement, loadInitialStateFromAPI } from './api.js';

const MAX_MANAGERS = 3;
// Rozepsané úpravy podle týmu, aby je nepřepsalo obnovení dat.
const drafts = new Map();
const openTeams = new Set();

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);

function savedTeam(teamId) {
    const people = role => trainersData
        .filter(person => person.teamId === teamId && person.role === role)
        .map(person => ({ robloxNick: person.robloxNick, discordNick: person.discordNick, percent: person.percent ?? '' }));
    return { owners: people('Owner'), managers: people('Manager') };
}

const teamDraft = teamId => drafts.get(teamId) || savedTeam(teamId);

// Součet v setinách procenta, stejně jako na serveru.
const totalShare = owners => owners.reduce((sum, owner) => sum + Math.round((Number(owner.percent) || 0) * 100), 0) / 100;

function shareStatus(owners) {
    if (!owners.length) return { text: 'Bez majitele', color: 'text-gray-400' };
    const total = totalShare(owners);
    return {
        text: `Součet podílů: ${total.toLocaleString('cs-CZ')} %`,
        color: total === 100 ? 'text-emerald-300' : 'text-red-400'
    };
}

function personRow(list, person, index) {
    const input = (field, placeholder, extra = '') => `
        <input data-list="${list}" data-index="${index}" data-field="${field}" value="${escapeHtml(person[field])}"
            placeholder="${placeholder}" aria-label="${placeholder}" ${extra}
            class="min-w-0 bg-[#13236b] border border-[#1e307d] rounded p-2 text-white">`;
    return `
        <div class="grid gap-2 ${list === 'owners' ? 'grid-cols-[minmax(0,1fr)_minmax(0,1fr)_5rem_auto]' : 'grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]'}">
            ${input('robloxNick', 'Roblox username', 'maxlength="100"')}
            ${input('discordNick', 'Discord username', 'maxlength="100"')}
            ${list === 'owners' ? input('percent', '%', 'type="number" min="0.01" max="100" step="0.01" inputmode="decimal"') : ''}
            <button type="button" data-action="remove" data-list="${list}" data-index="${index}" aria-label="Odebrat" class="px-3 text-red-400"><i class="fa-solid fa-trash"></i></button>
        </div>`;
}

function teamBlock(team) {
    const draft = teamDraft(team.id);
    const status = shareStatus(draft.owners);
    const button = (action, list, label) => `<button type="button" data-action="${action}" data-list="${list}" class="px-3 py-1.5 bg-[#1e307d] text-white font-bold rounded"><i class="fa-solid fa-plus mr-1"></i> ${label}</button>`;
    return `
        <details class="admin-data-row text-xs" data-team="${team.id}" ${openTeams.has(team.id) ? 'open' : ''}>
            <summary class="cursor-pointer">
                <strong class="text-white text-sm">${escapeHtml(team.name)}</strong>
                <span class="ml-2 text-gray-400">majitelé: ${draft.owners.length} · manažeři: ${draft.managers.length}/${MAX_MANAGERS}${drafts.has(team.id) ? ' · neuloženo' : ''}</span>
            </summary>
            <div class="space-y-4 pt-3">
                <div class="space-y-2">
                    <h3 class="font-bold text-white">Majitelé</h3>
                    ${draft.owners.map((person, index) => personRow('owners', person, index)).join('')}
                    <p data-share class="font-bold ${status.color}">${status.text}</p>
                    ${button('add', 'owners', 'Přidat majitele')}
                </div>
                <div class="space-y-2">
                    <h3 class="font-bold text-white">Manažeři</h3>
                    ${draft.managers.map((person, index) => personRow('managers', person, index)).join('')}
                    ${draft.managers.length < MAX_MANAGERS ? button('add', 'managers', 'Přidat manažera') : ''}
                </div>
                <button type="button" data-action="save" class="px-4 py-2 bg-[#aefb12] text-[#13236b] font-black rounded-lg"><i class="fa-solid fa-floppy-disk mr-1"></i> Uložit tým</button>
            </div>
        </details>`;
}

function editDraft(teamId) {
    if (!drafts.has(teamId)) drafts.set(teamId, savedTeam(teamId));
    return drafts.get(teamId);
}

function draw(panel) {
    panel.innerHTML = teamsData.length
        ? [...teamsData].sort((a, b) => a.name.localeCompare(b.name, 'cs')).map(teamBlock).join('')
        : '<p class="text-xs text-gray-400">Zatím nejsou žádné týmy.</p>';
}

async function saveTeam(panel, teamId, button) {
    const draft = teamDraft(teamId);
    if (draft.owners.length && totalShare(draft.owners) !== 100) {
        showToast('Podíly majitelů musí dát dohromady přesně 100 %.', true);
        return;
    }
    button.disabled = true;
    try {
        await apiSaveTeamManagement(teamId, {
            owners: draft.owners.map(owner => ({ ...owner, percent: Number(owner.percent) })),
            managers: draft.managers.map(({ robloxNick, discordNick }) => ({ robloxNick, discordNick }))
        });
        showToast('Majitelé a manažeři byli uloženi.');
        if (await loadInitialStateFromAPI()) drafts.delete(teamId);
        draw(panel);
    } catch (error) {
        showToast(`Uložení se nezdařilo: ${error.message}`, true);
        button.disabled = false;
    }
}

function bind(panel) {
    panel.addEventListener('toggle', event => {
        const teamId = Number(event.target.dataset.team);
        if (event.target.open) openTeams.add(teamId);
        else openTeams.delete(teamId);
    }, true);
    panel.addEventListener('input', event => {
        const { list, index, field } = event.target.dataset;
        if (!field) return;
        const block = event.target.closest('[data-team]');
        const draft = editDraft(Number(block.dataset.team));
        draft[list][Number(index)][field] = event.target.value;
        const status = shareStatus(draft.owners);
        const label = block.querySelector('[data-share]');
        label.textContent = status.text;
        label.className = `font-bold ${status.color}`;
    });
    panel.addEventListener('click', event => {
        const button = event.target.closest('button[data-action]');
        if (!button) return;
        const teamId = Number(button.closest('[data-team]').dataset.team);
        const { action, list, index } = button.dataset;
        if (action === 'save') {
            saveTeam(panel, teamId, button);
            return;
        }
        const draft = editDraft(teamId);
        if (action === 'add') draft[list].push({ robloxNick: '', discordNick: '', percent: '' });
        else draft[list].splice(Number(index), 1);
        draw(panel);
    });
}

export function renderOwners() {
    const panel = document.getElementById('admin-owners-list');
    if (!panel) return;
    if (!panel.dataset.bound) {
        panel.dataset.bound = '1';
        bind(panel);
    } else if (panel.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') {
        return; // Nepřekreslovat pole, do kterého se zrovna píše.
    }
    draw(panel);
}

export function switchAdminView(view) {
    document.querySelectorAll('[data-admin-view]').forEach(element => {
        element.classList.toggle('hidden', element.dataset.adminView !== view);
    });
    document.querySelectorAll('[data-admin-view-button]').forEach(button => {
        const active = button.dataset.adminViewButton === view;
        button.setAttribute('aria-pressed', String(active));
        button.classList.toggle('bg-[#aefb12]', active);
        button.classList.toggle('text-[#13236b]', active);
        button.classList.toggle('bg-[#1e307d]', !active);
        button.classList.toggle('text-white', !active);
    });
}

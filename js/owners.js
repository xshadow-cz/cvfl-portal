/**
 * CVFL Portál - Administrace: majitelé a trenéři týmů
 */

import { state, teamsData, trainersData } from './state.js';
import { showToast, openConfirmModal } from './ui.js';
import { getTeamColor, getTeamLogoMarkup } from './team-logo.js';
import { apiSaveTeamManagement, apiSyncTeamRoles, apiDecideManagerRequest, loadInitialStateFromAPI } from './api.js';

const MAX_MANAGERS = 3;
// Rozepsané úpravy podle týmu, aby je nepřepsalo obnovení dat.
const drafts = new Map();
// Výsledek poslední akce podle týmu; zůstává na kartě, aby šel celý přečíst (chybějící role).
const notices = new Map();
const LEAGUES = [['1_Liga', 'CVFL 1. Liga'], ['2_Liga', 'CVFL 2. Liga']];
// Barvy dílů v pruhu s podíly majitelů.
const SHARE_COLORS = ['#aefb12', '#38bdf8', '#fbbf24', '#f472b6', '#a78bfa', '#34d399'];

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
    if (!owners.length) return { text: 'Bez majitele', color: 'text-gray-500' };
    const total = totalShare(owners);
    return {
        text: `Součet podílů: ${total.toLocaleString('cs-CZ')} %`,
        color: total === 100 ? 'text-emerald-300' : 'text-red-400'
    };
}

const shareBar = owners => owners.map((owner, index) => {
    const width = Math.min(Math.max(Number(owner.percent) || 0, 0), 100);
    return `<span style="width:${width}%;background:${SHARE_COLORS[index % SHARE_COLORS.length]}"></span>`;
}).join('');

// Rozepsaná verze, která se liší od uložené.
function isDirty(teamId) {
    const text = team => JSON.stringify([team.owners, team.managers].map(list =>
        list.map(person => [person.robloxNick, person.discordNick, String(person.percent ?? '')])));
    return drafts.has(teamId) && text(drafts.get(teamId)) !== text(savedTeam(teamId));
}

// Na světlé barvě týmu tmavé písmo, na tmavé bílé.
function textColorOn(color) {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
    return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? '#0d0f13' : '#ffffff';
}

function personRow(list, person, index) {
    const input = (field, placeholder, extra = '') => `
        <input data-list="${list}" data-index="${index}" data-field="${field}" value="${escapeHtml(person[field])}"
            placeholder="${placeholder}" aria-label="${placeholder}" ${extra}
            class="w-full min-w-0 bg-[#13236b] border border-[#1e307d] rounded-lg p-2 text-white">`;
    const owner = list === 'owners';
    const marker = owner
        ? `<span class="h-2.5 w-2.5 rounded-full" style="background:${SHARE_COLORS[index % SHARE_COLORS.length]}"></span>`
        : '<i class="fa-solid fa-user w-2.5 text-center text-gray-500"></i>';
    return `
        <div class="grid items-center gap-2 ${owner ? 'grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)_4.5rem_auto]' : 'grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)_auto]'}">
            ${marker}
            ${input('robloxNick', 'Roblox username', 'maxlength="100"')}
            ${input('discordNick', 'Discord username nebo ID', 'maxlength="100"')}
            ${owner ? input('percent', '%', 'type="number" min="0.01" max="100" step="0.01" inputmode="decimal"') : ''}
            <button type="button" data-action="remove" data-list="${list}" data-index="${index}" aria-label="Odebrat" class="px-2 py-2 text-gray-500 hover:text-red-400"><i class="fa-solid fa-trash"></i></button>
        </div>`;
}

// Co denní kontrola našla u lidí, kteří v týmu pořád jsou.
function roleProblems(teamId) {
    return (state.roleCheck?.problems || []).filter(problem => problem.teamId === teamId &&
        trainersData.some(person => person.teamId === teamId && person.role === problem.role &&
            person.robloxNick === problem.robloxNick));
}

function problemBox(teamId) {
    const problems = roleProblems(teamId);
    if (!problems.length) return '';
    return `
        <div class="space-y-1 border-b border-white/10 bg-amber-400/10 p-4 text-amber-200">
            <p class="font-black"><i class="fa-solid fa-triangle-exclamation mr-1"></i> Kontrola rolí našla problém</p>
            ${problems.map(problem => `<p><b>${escapeHtml(problem.robloxNick)}</b>: ${escapeHtml(problem.issues.join(', '))}</p>`).join('')}
        </div>`;
}

function checkedText() {
    const checkedAt = Date.parse(state.roleCheck?.checkedAt || '');
    return checkedAt
        ? `Poslední denní kontrola rolí: ${new Date(checkedAt).toLocaleString('cs-CZ')}`
        : 'Denní kontrola rolí zatím neproběhla.';
}

let feedNotice = null;

const formatTime = value => new Date(value).toLocaleString('cs-CZ', { dateStyle: 'short', timeStyle: 'short' });

// Žádosti majitelů o trenéry: nahoře čekající, pod nimi poslední vyřízené.
function requestFeed() {
    const teamName = id => teamsData.find(team => team.id === id)?.name || 'Smazaný tým';
    const pending = state.managerRequests.filter(request => request.status === 'pending');
    const done = state.managerRequests.filter(request => request.status !== 'pending')
        .sort((a, b) => b.decidedAt.localeCompare(a.decidedAt)).slice(0, 10);
    const who = request => `<b class="text-white">${escapeHtml(request.robloxNick)}</b> (${escapeHtml(request.discordNick)}) → ${escapeHtml(teamName(request.teamId))}`;
    const waiting = pending.map(request => `
        <li class="flex flex-wrap items-center gap-3 rounded-xl border border-amber-400/30 bg-amber-400/5 p-3">
            <div class="min-w-[12rem] flex-1">
                <p>${who(request)}</p>
                <p class="text-gray-500">Požádal ${escapeHtml(request.requestedByName)} · ${formatTime(request.createdAt)}</p>
            </div>
            <button type="button" data-request="${request.id}" data-decision="approve" class="rounded-lg bg-[#aefb12] px-4 py-2 font-black text-[#0d0f13] disabled:opacity-50">Schválit</button>
            <button type="button" data-request="${request.id}" data-decision="reject" class="rounded-lg border border-red-500/40 px-4 py-2 font-bold text-red-400 disabled:opacity-50">Zamítnout</button>
        </li>`).join('');
    const history = done.map(request => `
        <li class="flex flex-wrap justify-between gap-2 border-t border-white/5 py-2">
            <span>${who(request)}</span>
            <span class="${request.status === 'approved' ? 'text-emerald-300' : 'text-red-300'}">${request.status === 'approved' ? 'Schválil' : 'Zamítl'} ${escapeHtml(request.decidedBy)} · ${formatTime(request.decidedAt)}${request.reason ? ` · ${escapeHtml(request.reason)}` : ''}</span>
        </li>`).join('');
    return `
        <div class="space-y-3 rounded-2xl border border-white/10 bg-[#0d0f13] p-4 text-xs text-gray-300">
            <h2>Žádosti o trenéry${pending.length ? ` (${pending.length})` : ''}</h2>
            ${feedNotice ? `<p role="alert" class="rounded-lg bg-red-500/10 p-3 font-bold text-red-300">${escapeHtml(feedNotice)}</p>` : ''}
            ${pending.length ? `<ul class="space-y-2">${waiting}</ul>` : '<p class="text-gray-500">Nic nečeká na schválení.</p>'}
            ${done.length ? `<ul>${history}</ul>` : ''}
        </div>`;
}

async function decide(panel, requestId, decision, reason) {
    feedNotice = null;
    panel.querySelectorAll('[data-request]').forEach(item => { item.disabled = true; });
    try {
        const { warnings = [] } = await apiDecideManagerRequest(requestId, decision, reason);
        if (warnings.length) feedNotice = warnings.join(' ');
        showToast(decision === 'approve' ? 'Trenér byl schválen a dostal role.' : 'Žádost byla zamítnuta.');
        await loadInitialStateFromAPI();
    } catch (error) {
        feedNotice = error.message;
    }
    draw(panel);
}

function teamCard(team) {
    const draft = teamDraft(team.id);
    const status = shareStatus(draft.owners);
    const dirty = isDirty(team.id);
    const color = getTeamColor(team);
    const addButton = (list, label) => `<button type="button" data-action="add" data-list="${list}" class="w-full rounded-lg border border-dashed border-gray-600 py-2 font-bold text-gray-300 hover:border-[#aefb12] hover:text-[#aefb12]"><i class="fa-solid fa-plus mr-1"></i> ${label}</button>`;
    const logo = getTeamLogoMarkup(team, 'h-12 w-12') || '<i class="fa-solid fa-shield-halved text-2xl text-gray-400"></i>';
    return `
        <article class="overflow-hidden rounded-2xl border border-white/10 bg-[#0d0f13] text-xs" data-team="${team.id}">
            <header class="flex flex-wrap items-center gap-3 border-b border-white/10 p-4" style="background:${color};color:${textColorOn(color)}">
                <span class="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl bg-black/40">${logo}</span>
                <div class="min-w-0 flex-1">
                    <h3 class="truncate text-base font-black" style="color:inherit">${escapeHtml(team.name)}</h3>
                    <p data-counts class="opacity-80">majitelé: ${draft.owners.length} · trenéři: ${draft.managers.length}/${MAX_MANAGERS}</p>
                </div>
                <span data-dirty class="rounded-full bg-black/60 px-2 py-1 font-bold text-amber-300 ${dirty ? '' : 'hidden'}">Neuloženo</span>
                <button type="button" data-action="roles" title="Přidělí chybějící role na Discordu a Robloxu zapsaným lidem" class="rounded-lg bg-black/40 px-4 py-2 font-bold text-white disabled:opacity-50"><i class="fa-solid fa-user-check mr-1"></i> Doplnit role</button>
                <button type="button" data-action="save" ${dirty ? '' : 'disabled'} class="rounded-lg bg-[#0d0f13] px-4 py-2 font-black text-[#aefb12] disabled:opacity-50"><i class="fa-solid fa-floppy-disk mr-1"></i> Uložit</button>
            </header>
            ${problemBox(team.id)}
            ${notices.has(team.id) ? `<p role="alert" class="border-b border-white/10 p-4 font-bold ${notices.get(team.id).error ? 'bg-red-500/10 text-red-300' : 'bg-amber-400/10 text-amber-200'}">${escapeHtml(notices.get(team.id).text)}</p>` : ''}
            <div class="grid gap-6 p-4 xl:grid-cols-2">
                <section class="space-y-2">
                    <div class="flex items-center justify-between gap-2">
                        <h4 class="font-black uppercase tracking-wider text-gray-400">Majitelé</h4>
                        <span data-share class="font-bold ${status.color}">${status.text}</span>
                    </div>
                    <div data-bar class="flex h-2 gap-px overflow-hidden rounded-full bg-white/10">${shareBar(draft.owners)}</div>
                    ${draft.owners.map((person, index) => personRow('owners', person, index)).join('')}
                    ${addButton('owners', 'Přidat majitele')}
                </section>
                <section class="space-y-2">
                    <h4 class="font-black uppercase tracking-wider text-gray-400">Trenéři</h4>
                    ${draft.managers.map((person, index) => personRow('managers', person, index)).join('')}
                    ${draft.managers.length < MAX_MANAGERS ? addButton('managers', 'Přidat trenéra') : ''}
                </section>
            </div>
        </article>`;
}

// Týmy po ligách, uvnitř podle názvu.
function teamList() {
    const sorted = [...teamsData].sort((a, b) => a.name.localeCompare(b.name, 'cs'));
    const known = LEAGUES.map(([league]) => league);
    const groups = [
        ...LEAGUES.map(([league, label]) => [label, sorted.filter(team => team.league === league)]),
        ['Ostatní týmy', sorted.filter(team => !known.includes(team.league))]
    ];
    return groups.filter(([, teams]) => teams.length).map(([label, teams]) => `
        <div class="space-y-3">
            <h2>${label}</h2>
            ${teams.map(teamCard).join('')}
        </div>`).join('');
}

function editDraft(teamId) {
    if (!drafts.has(teamId)) drafts.set(teamId, savedTeam(teamId));
    return drafts.get(teamId);
}

function draw(panel) {
    panel.innerHTML = teamsData.length
        ? `${requestFeed()}<p class="text-xs text-gray-400">${checkedText()}</p>${teamList()}`
        : '<p class="text-xs text-gray-400">Zatím nejsou žádné týmy.</p>';
}

async function saveTeam(panel, teamId, button) {
    const draft = teamDraft(teamId);
    if (draft.owners.length && totalShare(draft.owners) !== 100) {
        showToast('Podíly majitelů musí dát dohromady přesně 100 %.', true);
        return;
    }
    button.disabled = true;
    notices.delete(teamId);
    try {
        const { warnings = [] } = await apiSaveTeamManagement(teamId, {
            owners: draft.owners.map(owner => ({ ...owner, percent: Number(owner.percent) })),
            managers: draft.managers.map(({ robloxNick, discordNick }) => ({ robloxNick, discordNick }))
        });
        showToast('Majitelé a trenéři byli uloženi.');
        if (warnings.length) notices.set(teamId, { text: warnings.join(' ') });
        if (await loadInitialStateFromAPI()) drafts.delete(teamId);
        draw(panel);
    } catch (error) {
        notices.set(teamId, { text: error.message, error: true });
        showToast('Uložení se nezdařilo, podrobnosti jsou na kartě týmu.', true);
        draw(panel);
    }
}

async function syncRoles(panel, teamId, button) {
    button.disabled = true;
    notices.delete(teamId);
    try {
        const { warnings = [] } = await apiSyncTeamRoles(teamId);
        if (warnings.length) notices.set(teamId, { text: warnings.join(' '), error: true });
        else showToast('Všichni zapsaní mají všechny role.');
        await loadInitialStateFromAPI();
    } catch (error) {
        notices.set(teamId, { text: error.message, error: true });
    }
    draw(panel);
}

function bind(panel) {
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
        block.querySelector('[data-bar]').innerHTML = shareBar(draft.owners);
        const dirty = isDirty(Number(block.dataset.team));
        block.querySelector('[data-dirty]').classList.toggle('hidden', !dirty);
        block.querySelector('[data-action="save"]').disabled = !dirty;
    });
    panel.addEventListener('click', event => {
        const requestButton = event.target.closest('button[data-request]');
        if (requestButton) {
            const { request, decision } = requestButton.dataset;
            if (decision === 'approve') decide(panel, request, decision);
            else openConfirmModal('Zamítnout žádost?', 'Majitel klubu uvidí důvod zamítnutí.',
                reason => decide(panel, request, decision, reason), true);
            return;
        }
        const button = event.target.closest('button[data-action]');
        if (!button) return;
        const teamId = Number(button.closest('[data-team]').dataset.team);
        const { action, list, index } = button.dataset;
        if (action === 'save') {
            saveTeam(panel, teamId, button);
            return;
        }
        if (action === 'roles') {
            syncRoles(panel, teamId, button);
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

/**
 * CVFL Portál - Finance: rozpočet v Mém klubu, správa na webu administrace a pokuty DK.
 */

import { state, teamsData, hasRole } from './state.js';
import { showToast, openConfirmModal } from './ui.js';
import { getTeamLogoMarkup, escapeTeamName as escapeHtml } from './team-logo.js';
import { apiFinance, apiLogDKAction, loadInitialStateFromAPI } from './api.js';

const TYPES = {
    opening: 'Počáteční stav',
    import: 'Převod',
    adjustment: 'Úprava vedením',
    fine: 'Pokuta DK',
    fine_cancelled: 'Zrušená pokuta DK',
    net_reset: 'Vynulování bilance'
};

const money = value => `${value.toLocaleString('cs-CZ')} TF`;
const signed = value => `${value > 0 ? '+' : ''}${money(value)}`;
const tone = value => (value > 0 ? 'text-emerald-300' : value < 0 ? 'text-red-300' : 'text-gray-400');
const formatTime = value => new Date(value).toLocaleString('cs-CZ', { dateStyle: 'short', timeStyle: 'short' });
const findClub = teamId => state.finance.find(club => club.id === teamId);
const sortedTeams = () => [...teamsData].sort((a, b) => a.name.localeCompare(b.name, 'cs'));

// action: tlačítko k záznamu (rušení pokut).
const historyList = (entries, withTeam = false, action = () => '') => entries.length ? `
    <ul class="divide-y divide-white/10">
        ${entries.map(entry => `
        <li class="flex items-start justify-between gap-3 py-2.5">
            <span class="min-w-0">
                <span class="block break-words text-sm font-bold text-white">${withTeam ? `${escapeHtml(entry.team)} · ` : ''}${escapeHtml(entry.reason)}</span>
                <span class="block text-xs text-gray-500">${TYPES[entry.type] || ''} · ${escapeHtml(entry.actor)} · ${formatTime(entry.createdAt)}</span>
            </span>
            <span class="flex shrink-0 items-center gap-3">
                <span class="text-sm font-black ${entry.type === 'fine_cancelled' ? 'text-gray-500 line-through' : tone(entry.amount)}">${entry.type === 'net_reset' ? '—' : signed(entry.amount)}</span>
                ${action(entry)}
            </span>
        </li>`).join('')}
    </ul>` : '<p class="text-sm text-gray-500">Zatím žádné záznamy.</p>';

const box = (title, body) => `
    <section class="space-y-3 rounded-2xl border border-white/10 bg-[#0d0f13] p-5">
        <h3 class="text-sm font-black uppercase tracking-wider text-gray-400">${title}</h3>
        ${body}
    </section>`;

// Podstránka Finance v Mém klubu.
export function clubFinanceMarkup(teamId) {
    const club = findClub(teamId);
    if (!club) return '<p class="text-sm text-gray-500">Finance klubu se zatím nenačetly.</p>';
    const figure = (label, value, style) => box(label, `<p class="text-3xl font-black ${style}">${value}</p>`);
    return `
        <div class="grid gap-4 sm:grid-cols-2">
            ${figure('Rozpočet', money(club.balance), club.balance < 0 ? 'text-red-300' : 'text-white')}
            ${figure('Bilance sezóny (net spend)', signed(club.net), tone(club.net))}
        </div>
        ${box('Historie transakcí', historyList(club.history))}`;
}

// ----- Formuláře -----

// Rozepsané hodnoty, aby je nepřepsalo obnovení dat.
const form = {};
let openTeamId = null;
let busy = false;

const field = (name, label, extra = '') => `
    <input data-field="${name}" value="${escapeHtml(form[name] ?? '')}" placeholder="${label}" aria-label="${label}" ${extra}
        class="w-full min-w-0 rounded-lg border border-[#1e307d] bg-[#13236b] p-2.5 text-sm text-white">`;

const button = (action, label, style, extra = '') => `
    <button type="button" data-finance="${action}" ${busy ? 'disabled' : ''} ${extra}
        class="rounded-lg px-3 py-2.5 text-xs font-black disabled:opacity-50 ${style}">${label}</button>`;

async function send(panel, draw, path, body, message, onSuccess) {
    if (busy) return;
    busy = true;
    draw(panel);
    try {
        await apiFinance(path, body);
        onSuccess?.();
        showToast(message);
        await loadInitialStateFromAPI();
    } catch (error) {
        showToast(error.message, true);
    }
    busy = false;
    draw(panel);
}

// Částka a důvod z formuláře s daným klíčem; při chybě upozorní a vrátí null.
function readForm(key) {
    const amount = Number(String(form[`amount_${key}`] || '').replace(/\s/g, ''));
    const reason = (form[`reason_${key}`] || '').trim();
    if (!Number.isInteger(amount) || amount <= 0 || !reason) {
        showToast('Zadejte kladnou celou částku a důvod.', true);
        return null;
    }
    return { amount, reason };
}

const clearForm = key => {
    delete form[`amount_${key}`];
    delete form[`reason_${key}`];
};

function render(panelId, draw, onClick) {
    const panel = document.getElementById(panelId);
    if (!panel) return;
    if (!panel.dataset.bound) {
        panel.dataset.bound = '1';
        panel.addEventListener('input', event => {
            if (event.target.dataset.field) form[event.target.dataset.field] = event.target.value;
        });
        panel.addEventListener('click', event => {
            const target = event.target.closest('button[data-finance]');
            if (target) onClick(panel, target.dataset);
        });
    } else if (panel.contains(document.activeElement) && ['INPUT', 'SELECT'].includes(document.activeElement.tagName)) {
        return; // Nepřekreslovat pole, do kterého se zrovna píše.
    }
    draw(panel);
}

// ----- Web administrace (admin.cvfl.cz/finance) -----

function teamCard(team) {
    const club = findClub(team.id) || { balance: 0, net: 0, history: [] };
    const open = openTeamId === team.id;
    return `
        <article class="space-y-3 rounded-2xl border border-white/10 bg-[#0d0f13] p-4">
            <header class="flex items-center gap-3">
                ${getTeamLogoMarkup(team, 'h-9 w-9') || '<i class="fa-solid fa-shield-halved text-gray-400"></i>'}
                <h3 class="min-w-0 flex-1 truncate text-sm font-black text-white">${escapeHtml(team.name)}</h3>
                <span class="shrink-0 text-right">
                    <span class="block text-base font-black ${club.balance < 0 ? 'text-red-300' : 'text-white'}">${money(club.balance)}</span>
                    <span class="block text-xs font-bold ${tone(club.net)}" title="Bilance sezóny">${signed(club.net)}</span>
                </span>
            </header>
            <div class="grid gap-2 sm:grid-cols-[8rem_minmax(0,1fr)]">
                ${field(`amount_${team.id}`, 'Částka (TF)', 'type="number" min="1" step="1" inputmode="numeric"')}
                ${field(`reason_${team.id}`, 'Důvod', 'maxlength="300"')}
            </div>
            <div class="flex flex-wrap gap-2">
                ${button('add', 'Přidat', 'bg-[#aefb12] text-[#0d0f13]', `data-team="${team.id}"`)}
                ${button('remove', 'Odebrat', 'border border-red-500/40 text-red-400', `data-team="${team.id}"`)}
                ${button('reset', 'Vynulovat bilanci', 'border border-white/10 text-gray-300', `data-team="${team.id}"`)}
                ${button('history', open ? 'Skrýt historii' : 'Historie', 'ml-auto border border-white/10 text-gray-300', `data-team="${team.id}"`)}
            </div>
            ${open ? historyList(club.history) : ''}
        </article>`;
}

function drawAdmin(panel) {
    panel.innerHTML = `
        <div class="flex justify-end">${button('reset-all', 'Vynulovat bilanci všem týmům', 'border border-red-500/40 text-red-400')}</div>
        <div class="grid items-start gap-3 xl:grid-cols-2">${sortedTeams().map(teamCard).join('')}</div>`;
}

function onAdminClick(panel, { finance: action, team }) {
    const teamId = Number(team);
    const name = teamsData.find(item => item.id === teamId)?.name;
    if (action === 'history') {
        openTeamId = openTeamId === teamId ? null : teamId;
        drawAdmin(panel);
    } else if (action === 'add' || action === 'remove') {
        const values = readForm(teamId);
        if (!values) return;
        const amount = action === 'add' ? values.amount : -values.amount;
        const submit = () => send(panel, drawAdmin, `/${teamId}/adjust`, { amount, reason: values.reason },
            'Rozpočet byl upraven.', () => clearForm(teamId));
        openConfirmModal(action === 'add' ? 'Přidat peníze?' : 'Odebrat peníze?', `${name}: ${signed(amount)}`, submit, false);
    } else if (action === 'reset') {
        openConfirmModal('Vynulovat bilanci sezóny?', `${name}: rozpočet a historie zůstanou.`,
            () => send(panel, drawAdmin, `/${teamId}/reset-net`, {}, 'Bilance byla vynulována.'), false);
    } else if (action === 'reset-all') {
        openConfirmModal('Vynulovat bilanci všem týmům?', 'Rozpočty a historie zůstanou.',
            () => send(panel, drawAdmin, '/reset-net', {}, 'Bilance všech týmů byla vynulována.'), false);
    }
}

export const renderFinance = () => render('admin-finance-list', drawAdmin, onAdminClick);

// ----- Pokuty na záložce Disciplinární komise -----

function drawFines(panel) {
    if (!hasRole('Admin', 'DK')) {
        panel.innerHTML = '';
        return;
    }
    const fines = teamsData
        .flatMap(team => (findClub(team.id)?.history || [])
            .filter(entry => ['fine', 'fine_cancelled'].includes(entry.type))
            .map(entry => ({ ...entry, team: team.name })))
        .sort((a, b) => b.id - a.id)
        .slice(0, 20);
    panel.innerHTML = box('<i class="fa-solid fa-money-bill-wave mr-2"></i>Pokuty klubům', `
        <div class="grid gap-2 lg:grid-cols-[minmax(0,1fr)_8rem_minmax(0,2fr)_auto]">
            <select data-field="fineTeam" aria-label="Tým" class="w-full min-w-0 rounded-lg border border-[#1e307d] bg-[#13236b] p-2.5 text-sm text-white">
                <option value="">Vyberte tým</option>
                ${sortedTeams().map(team => `<option value="${team.id}" ${String(team.id) === form.fineTeam ? 'selected' : ''}>${escapeHtml(team.name)} (${money(findClub(team.id)?.balance || 0)})</option>`).join('')}
            </select>
            ${field('amount_fine', 'Pokuta (TF)', 'type="number" min="1" step="1" inputmode="numeric"')}
            ${field('reason_fine', 'Důvod pokuty', 'maxlength="300"')}
            ${button('fine', 'Udělit pokutu', 'bg-[#f33332] text-white')}
        </div>
        ${historyList(fines, true, entry => entry.type === 'fine'
        ? button('cancel-fine', 'Zrušit', 'border border-red-500/40 text-red-400', `data-id="${entry.id}"`)
        : '')}`);
}

function cancelFine(panel, fineId) {
    const team = teamsData.find(item => findClub(item.id)?.history.some(entry => entry.id === fineId));
    const fine = team && findClub(team.id).history.find(entry => entry.id === fineId);
    if (!fine) return;
    openConfirmModal('Zrušit pokutu?', `${team.name}: ${money(-fine.amount)} se klubu vrátí.`,
        reason => send(panel, drawFines, `/fines/${fineId}/cancel`, { reason }, 'Pokuta byla zrušena.', () => {
            apiLogDKAction('ZRUŠENÍ_POKUTY', team.name, `Pokuta ${money(-fine.amount)} byla zrušena. Důvod: ${reason}`)
                .catch(error => showToast(`Auditní záznam se nepodařilo odeslat: ${error.message}`, true));
        }), true);
}

function onFineClick(panel, { finance: action, id }) {
    if (action === 'cancel-fine') return cancelFine(panel, Number(id));
    const team = teamsData.find(item => String(item.id) === form.fineTeam);
    if (!team) return showToast('Vyberte tým.', true);
    const values = readForm('fine');
    if (!values) return;
    openConfirmModal('Udělit pokutu?', `${team.name}: ${money(values.amount)}. Důvod: ${values.reason}`,
        () => send(panel, drawFines, `/${team.id}/fine`, values, 'Pokuta byla udělena.', () => {
            clearForm('fine');
            delete form.fineTeam;
            apiLogDKAction('POKUTA_KLUBU', team.name, `Pokuta ${money(values.amount)}. Důvod: ${values.reason}`)
                .catch(error => showToast(`Auditní záznam se nepodařilo odeslat: ${error.message}`, true));
        }), false);
}

export const renderFines = () => render('dk-fines', drawFines, onFineClick);

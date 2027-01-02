/**
 * CVFL Portál - Administrace: blacklist (zákaz funkce nebo přístupu na portál)
 */

import { state } from './state.js';
import { showToast, openConfirmModal } from './ui.js';
import { apiAddBlacklist, apiRemoveBlacklist, loadInitialStateFromAPI } from './api.js';

const SCOPES = { referee: 'Rozhodčí', manager: 'Trenér', owner: 'Majitel', portal: 'Celý portál' };

// Upozornění a chyby poslední akce; zůstávají na stránce, aby šly celé přečíst.
let notice = null;
let busy = false;

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);
const formatTime = value => new Date(value).toLocaleString('cs-CZ', { dateStyle: 'short', timeStyle: 'short' });
const element = id => document.getElementById(id);
const nameOf = entry => [entry.robloxNick, entry.discordNick].filter(Boolean).join(' / ');

function card(entry) {
    const names = [
        entry.robloxNick ? `<p class="truncate text-base font-black text-white">${escapeHtml(entry.robloxNick)}</p>` : '',
        entry.discordNick ? `<p class="truncate text-gray-400"><i class="fa-brands fa-discord mr-1"></i>${escapeHtml(entry.discordNick)}</p>` : ''
    ].join('');
    return `
        <article class="space-y-3 rounded-2xl border border-red-500/30 bg-[#0d0f13] p-4">
            <div class="min-w-0">${names}</div>
            <div class="flex flex-wrap gap-1.5">
                ${entry.scopes.map(scope => `<span class="rounded-full bg-red-500/20 px-2.5 py-1 text-[10px] font-black uppercase text-red-300">${SCOPES[scope] || escapeHtml(scope)}</span>`).join('')}
            </div>
            <div class="rounded-xl bg-red-500/10 p-3">
                <p class="font-bold text-red-200">${entry.until ? `Do ${formatTime(entry.until)}` : 'Natrvalo'}</p>
                <p class="break-words text-gray-400">${escapeHtml(entry.reason)}</p>
            </div>
            <div class="flex flex-wrap items-center justify-between gap-2">
                <p class="text-[10px] text-gray-500">Zapsal ${escapeHtml(entry.createdBy)} · ${formatTime(entry.createdAt)}</p>
                <button type="button" data-remove="${escapeHtml(entry.id)}" ${busy ? 'disabled' : ''} class="font-bold text-red-400 hover:underline disabled:opacity-50">Zrušit blacklist</button>
            </div>
        </article>`;
}

function draw() {
    element('blacklist-form').querySelector('[type="submit"]').disabled = busy;
    element('blacklist-notice').innerHTML = notice
        ? `<p role="alert" class="rounded-xl p-3 font-bold ${notice.error ? 'bg-red-500/10 text-red-300' : 'bg-amber-400/10 text-amber-200'}">${escapeHtml(notice.text)}</p>`
        : '';
    const search = element('blacklist-search').value.trim().toLowerCase();
    const now = Date.now();
    // Prošlé záznamy se neukazují, i kdyby je server ještě poslal.
    const active = state.blacklist.filter(entry => !entry.until || Date.parse(entry.until) > now);
    const shown = active
        .filter(entry => nameOf(entry).toLowerCase().includes(search))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    element('blacklist-list').innerHTML = shown.length
        ? shown.map(card).join('')
        : `<p class="col-span-full rounded-2xl border border-dashed border-white/10 p-8 text-center text-gray-500">${active.length ? 'Nikdo neodpovídá hledání.' : 'Na blacklistu nikdo není.'}</p>`;
}

// Provede akci, obnoví data a ukáže výsledek. Vrací true, když se povedla.
async function run(task, success) {
    if (busy) return false;
    busy = true;
    notice = null;
    draw();
    let done = false;
    try {
        const { warnings = [] } = await task() || {};
        done = true;
        if (warnings.length) notice = { text: warnings.join(' ') };
        showToast(success);
        await loadInitialStateFromAPI();
    } catch (error) {
        notice = { text: error.message, error: true };
        showToast('Akce se nezdařila, podrobnosti jsou na stránce.', true);
    }
    busy = false;
    draw();
    return done;
}

function bind(panel) {
    panel.addEventListener('click', event => {
        const button = event.target.closest('button[data-remove]');
        const entry = button && state.blacklist.find(item => item.id === button.dataset.remove);
        if (!entry) return;
        openConfirmModal('Zrušit blacklist?', `${nameOf(entry)} už nebude mít žádný zákaz z tohoto záznamu.`,
            () => run(() => apiRemoveBlacklist(entry.id), 'Blacklist byl zrušen.'), false);
    });
    panel.addEventListener('input', event => {
        if (event.target.id === 'blacklist-search') draw();
    });
    panel.addEventListener('change', event => {
        if (event.target.name === 'unit') event.target.form.elements.amount.disabled = event.target.value === 'perm';
    });
    panel.addEventListener('submit', event => {
        event.preventDefault();
        const form = event.target;
        const data = new FormData(form);
        const values = { ...Object.fromEntries(data), scopes: data.getAll('scopes') };
        const submit = async () => {
            if (await run(() => apiAddBlacklist(values), 'Blacklist byl zapsán.')) {
                form.reset();
                form.elements.amount.disabled = true;
            }
        };
        const name = nameOf({ robloxNick: values.robloxNick.trim(), discordNick: values.discordNick.trim() });
        // Bez jména nebo rozsahu nic neodebere, chybu ukáže server.
        if (!name || !values.scopes.length) return void submit();
        const lost = values.scopes.map(scope => SCOPES[scope]).join(', ');
        openConfirmModal('Přidat na blacklist?',
            `${name} (${lost}): funkce, které teď má, se hned odeberou i s rolemi na Discordu a Robloxu. Zrušením blacklistu se nevrátí.`,
            submit, false);
    });
}

export function renderBlacklist() {
    const panel = element('tab-blacklist');
    if (!panel) return;
    if (!panel.dataset.bound) {
        panel.dataset.bound = '1';
        bind(panel);
    }
    draw();
}

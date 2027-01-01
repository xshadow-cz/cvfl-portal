/**
 * CVFL Portál - Vedení rozhodčích: licence, suspendace a role
 */

import { state, refereesData, hasRole } from './state.js';
import { showToast, openConfirmModal } from './ui.js';
import { escapeTeamName as escapeHtml } from './team-logo.js';
import { isRozhodciSite } from './navigation.js';
import {
    loadInitialStateFromAPI, apiSetRefereeDelegate, apiRegisterReferee, apiChangeRefereeLicense,
    apiRemoveReferee, apiSuspendReferee, apiUnsuspendReferee, apiSyncRefereeRoles
} from './api.js';

const LICENSES = ['A', 'B', 'C'];
// Upozornění a chyby poslední akce; zůstávají na stránce, aby šly celé přečíst.
let notice = null;
let suspendingId = null;
let busy = false;

const canManage = () => isRozhodciSite() && hasRole('Admin', 'Referee_Manager');
const canSee = () => isRozhodciSite() && hasRole('Admin', 'Referee_Manager', 'DK');
const formatTime = value => new Date(value).toLocaleString('cs-CZ', { dateStyle: 'short', timeStyle: 'short' });
const byId = id => refereesData.find(referee => referee.id === Number(id));

function statusMarkup(referee) {
    if (referee.status !== 'Suspended') {
        return '<span class="rounded bg-[#aefb12] px-2 py-0.5 text-[10px] font-black uppercase text-[#13236b]">Platná</span>';
    }
    const until = referee.suspendedUntil ? `do ${formatTime(referee.suspendedUntil)}` : 'bez data konce';
    return `<span class="inline-block whitespace-nowrap rounded border border-red-500/40 bg-red-500/20 px-2 py-0.5 text-[10px] font-black uppercase text-red-400"><i class="fa-solid fa-ban mr-1"></i> Suspendován</span>
        <span class="mt-1 block text-gray-400">${until}</span>
        <span class="block max-w-[16rem] break-words text-gray-500">${escapeHtml(referee.suspensionReason)}</span>`;
}

function row(referee, manage) {
    const disabled = busy ? 'disabled' : '';
    const button = (action, label, classes) =>
        `<button type="button" data-action="${action}" data-id="${referee.id}" ${disabled} class="rounded-lg border px-2 py-1 font-bold disabled:opacity-50 ${classes}">${label}</button>`;
    const license = manage
        ? `<select data-license="${referee.id}" ${disabled} aria-label="Licence: ${escapeHtml(referee.robloxNick)}" class="rounded-lg border border-[#1e307d] bg-[#13236b] p-1 font-bold text-white">
            ${LICENSES.map(item => `<option value="${item}" ${item === referee.license ? 'selected' : ''}>Licence ${item}</option>`).join('')}
        </select>`
        : `<span class="rounded bg-[#aefb12] px-2 py-0.5 text-[10px] font-black uppercase text-[#13236b]">Licence ${escapeHtml(referee.license)}</span>`;
    const registered = referee.registeredAt || referee.registeredBy
        ? `<span class="block text-[10px] font-normal text-gray-500">Zapsal ${escapeHtml(referee.registeredBy || 'neznámo')}${referee.registeredAt ? ` · ${formatTime(referee.registeredAt)}` : ''}</span>`
        : '';
    return `
        <tr class="hover:bg-[#13236b]/60">
            <td class="p-3 font-bold ${referee.isRegistered ? 'text-gray-400' : 'text-red-400'}">
                <button type="button" data-action="open" data-id="${referee.id}" class="inline-flex max-w-full items-center text-left hover:underline">
                    <span class="truncate">${escapeHtml(referee.robloxNick)}</span>
                </button>
                ${registered}
            </td>
            <td class="p-3 font-sans text-gray-300">${escapeHtml(referee.discordNick)}</td>
            <td class="p-3">${referee.isRegistered
                ? '<span class="rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">Přihlášen</span>'
                : '<span class="rounded bg-gray-800 px-2 py-0.5 text-[10px] font-bold text-gray-400">Nepřihlášen</span>'}</td>
            <td class="p-3">${license}</td>
            <td class="p-3">${statusMarkup(referee)}</td>
            <td class="p-3">
                <label class="inline-flex items-center gap-2 ${manage ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'}">
                    <input type="checkbox" data-delegate="${referee.id}" ${referee.isDelegate ? 'checked' : ''} ${manage && !busy ? '' : 'disabled'}
                        aria-label="Delegát utkání: ${escapeHtml(referee.robloxNick)}" class="h-4 w-4 accent-[#aefb12]">
                    <span class="text-gray-300">Delegát</span>
                </label>
            </td>
            ${manage ? `<td class="p-3"><div class="flex flex-wrap gap-1.5">
                ${referee.status === 'Suspended'
                    ? button('unsuspend', 'Zrušit suspendaci', 'border-emerald-500/40 text-emerald-300')
                    : button('suspend', 'Suspendovat', 'border-amber-400/40 text-amber-300')}
                ${button('roles', 'Doplnit role', 'border-[#1e307d] text-gray-300')}
                ${button('remove', 'Odebrat', 'border-red-500/40 text-red-400')}
            </div></td>` : ''}
        </tr>`;
}

// Co denní kontrola našla u lidí, kteří licenci pořád mají.
function problemBox() {
    const problems = (state.refereeRoleCheck?.problems || []).filter(problem => byId(problem.refereeId));
    if (!problems.length) return '';
    return `
        <div class="space-y-1 rounded-lg bg-amber-400/10 p-3 text-amber-200">
            <p class="font-black"><i class="fa-solid fa-triangle-exclamation mr-1"></i> Kontrola rolí našla problém</p>
            ${problems.map(problem => `<p><b>${escapeHtml(problem.robloxNick)}</b>: ${escapeHtml(problem.issues.join(', '))}</p>`).join('')}
        </div>`;
}

function draw() {
    const manage = canManage();
    const table = document.getElementById('referees-main-table');
    const registerForm = document.getElementById('referee-register-form');
    const suspendForm = document.getElementById('referee-suspend-form');
    registerForm.classList.toggle('hidden', !manage);
    registerForm.querySelector('[type="submit"]').disabled = busy;
    suspendForm.querySelector('[type="submit"]').disabled = busy;
    const suspended = manage ? byId(suspendingId) : null;
    suspendForm.classList.toggle('hidden', !suspended);
    if (suspended) suspendForm.querySelector('[data-name]').textContent = suspended.robloxNick;
    document.querySelector('#referees-directory-panel [data-manage]').classList.toggle('hidden', !manage);
    document.getElementById('referee-admin-notices').innerHTML =
        `${notice ? `<p role="alert" class="rounded-lg p-3 font-bold ${notice.error ? 'bg-red-500/10 text-red-300' : 'bg-amber-400/10 text-amber-200'}">${escapeHtml(notice.text)}</p>` : ''}${problemBox()}`;
    const checkedAt = Date.parse(state.refereeRoleCheck?.checkedAt || '');
    document.getElementById('referee-check-time').textContent = checkedAt
        ? `Poslední denní kontrola rolí: ${new Date(checkedAt).toLocaleString('cs-CZ')}`
        : 'Denní kontrola rolí zatím neproběhla.';
    table.innerHTML = refereesData.map(referee => row(referee, manage)).join('');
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
        showToast('Akce se nezdařila, podrobnosti jsou nad seznamem rozhodčích.', true);
    }
    busy = false;
    draw();
    return done;
}

const actions = {
    open: referee => window.openRefereeCard(referee.id),
    suspend: referee => {
        suspendingId = referee.id;
        draw();
        document.getElementById('referee-suspend-form').scrollIntoView({ block: 'nearest' });
    },
    unsuspend: referee => run(() => apiUnsuspendReferee(referee.id), 'Suspendace byla zrušena.'),
    roles: referee => run(() => apiSyncRefereeRoles(referee.id), 'Role byly srovnány.'),
    remove: referee => openConfirmModal(
        'Odebrat licenci?',
        `${referee.robloxNick} přijde o licenci a všechny role rozhodčího.`,
        () => run(() => apiRemoveReferee(referee.id), 'Licence byla odebrána.'),
        false
    )
};

function bind(panel) {
    panel.addEventListener('click', event => {
        if (event.target.closest('[data-cancel]')) {
            suspendingId = null;
            draw();
            return;
        }
        const button = event.target.closest('button[data-action]');
        const referee = button && byId(button.dataset.id);
        if (referee) actions[button.dataset.action](referee);
    });
    panel.addEventListener('change', event => {
        const { license, delegate } = event.target.dataset;
        const referee = byId(license || delegate);
        if (!referee) return;
        const control = event.target;
        control.blur();
        if (license) {
            const next = control.value;
            control.value = referee.license;
            openConfirmModal('Změnit licenci?', `${referee.robloxNick}: Licence ${referee.license} → Licence ${next}`,
                () => run(() => apiChangeRefereeLicense(referee.id, next), 'Licence byla změněna.'), false);
            return;
        }
        const next = control.checked;
        run(() => apiSetRefereeDelegate(referee.id, next), `Delegát pro ${referee.robloxNick} byl ${next ? 'zapnut' : 'vypnut'}.`)
            .then(done => { if (done && referee.isCurrentUser) window.location.reload(); });
    });
    panel.addEventListener('submit', async event => {
        event.preventDefault();
        const form = event.target;
        const values = Object.fromEntries(new FormData(form));
        if (form.id === 'referee-register-form') {
            if (await run(() => apiRegisterReferee(values), 'Licence byla udělena.')) form.reset();
            return;
        }
        const id = suspendingId;
        const done = await run(
            () => apiSuspendReferee(id, { ...values, amount: Number(values.amount) }),
            'Rozhodčí byl suspendován.'
        );
        if (done) {
            suspendingId = null;
            form.reset();
            draw();
        }
    });
    panel.querySelector('[name="unit"]').addEventListener('change', event => {
        const amount = panel.querySelector('[name="amount"]');
        amount.disabled = event.target.value === 'perm';
    });
    panel.querySelector('#referee-suspend-form').addEventListener('reset', () => {
        panel.querySelector('[name="amount"]').disabled = false;
    });
}

export function renderRefereeDirectory() {
    const panel = document.getElementById('referees-directory-panel');
    if (!panel) return;
    const visible = canSee();
    panel.classList.toggle('hidden', !visible);
    if (!visible) {
        document.getElementById('referees-main-table').innerHTML = '';
        return;
    }
    if (!panel.dataset.bound) {
        panel.dataset.bound = '1';
        bind(panel);
    } else if (panel.contains(document.activeElement) && document.activeElement.tagName === 'SELECT') {
        return; // Nepřekreslovat rozbalený výběr.
    }
    draw();
}

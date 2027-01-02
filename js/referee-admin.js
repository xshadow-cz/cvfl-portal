/**
 * CVFL Portál - Správa rozhodčích: licence, suspendace a role
 */

import { state, refereesData, hasRole } from './state.js';
import { showToast, openConfirmModal } from './ui.js';
import { escapeTeamName as escapeHtml } from './team-logo.js';
import { isRozhodciSite } from './navigation.js';
import {
    loadInitialStateFromAPI, apiGetRobloxRefereeAvatar, apiSetRefereeDelegate, apiRegisterReferee, apiChangeRefereeLicense,
    apiRemoveReferee, apiSuspendReferee, apiUnsuspendReferee, apiSyncRefereeRoles
} from './api.js';

const LICENSES = ['A', 'B', 'C'];
// Stejný text jako na serveru (lib/club-routes.js); s tímhle problémem doplnění rolí nepomůže.
const NOT_LINKED = 'nemá na portálu propojený Roblox účet';
const FILTERS = [
    ['all', 'Rozhodčích', 'text-white', () => true],
    ['active', 'Aktivních', 'text-[#aefb12]', referee => referee.status !== 'Suspended'],
    ['suspended', 'Suspendovaných', 'text-red-400', referee => referee.status === 'Suspended'],
    ['delegates', 'Delegátů', 'text-purple-300', referee => referee.isDelegate],
    ['problems', 'S problémem', 'text-amber-300', referee => issuesOf(referee).length > 0]
];
let filter = 'all';
// Upozornění a chyby poslední akce; zůstávají na stránce, aby šly celé přečíst.
let notice = null;
let suspendingId = null;
let busy = false;
const avatarUrls = new Map();
const avatarRequests = new Set();

const canManage = () => isRozhodciSite() && hasRole('Admin', 'Referee_Manager');
const canSee = () => isRozhodciSite() && hasRole('Admin', 'Referee_Manager', 'DK');
const formatTime = value => new Date(value).toLocaleString('cs-CZ', { dateStyle: 'short', timeStyle: 'short' });
const byId = id => refereesData.find(referee => referee.id === Number(id));
const element = id => document.getElementById(id);
// Co u rozhodčího našla denní kontrola rolí.
const issuesOf = referee => (state.refereeRoleCheck?.problems || [])
    .find(problem => problem.refereeId === referee.id)?.issues || [];

// Karta má tři úrovně: kdo to je a jakou má licenci, potom nastavení a dole akce.
function card(referee, manage) {
    const suspended = referee.status === 'Suspended';
    const issues = issuesOf(referee);
    const disabled = busy ? 'disabled' : '';
    const button = (action, label, classes) =>
        `<button type="button" data-action="${action}" data-id="${referee.id}" ${disabled} class="rounded-lg font-bold disabled:opacity-50 ${classes}">${label}</button>`;
    const avatar = avatarUrls.get(referee.id);
    const pill = (text, classes) => `<span class="rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${classes}">${text}</span>`;
    const pills = [
        suspended ? pill('<i class="fa-solid fa-ban mr-1"></i>Suspendován', 'bg-red-500/20 text-red-300') : '',
        referee.isRegistered ? '' : pill('Nepřihlášen na portálu', 'bg-amber-400/10 text-amber-300'),
        referee.isDelegate ? pill('Delegát', 'bg-purple-500/20 text-purple-300') : ''
    ].join('');
    const registered = referee.registeredAt || referee.registeredBy
        ? `Zapsal ${escapeHtml(referee.registeredBy || 'neznámo')}${referee.registeredAt ? ` · ${formatTime(referee.registeredAt)}` : ''}`
        : '';
    // Při nalezeném problému je oprava rolí hlavní akcí karty, jinak jen vedlejší.
    const onlyUnlinked = issues.length > 0 && issues.every(issue => issue === NOT_LINKED);
    const roles = !manage || onlyUnlinked ? '' : issues.length
        ? button('roles', 'Doplnit role', 'mt-2 w-full bg-amber-300 px-3 py-2 text-[#0d0f13] hover:bg-amber-200')
        : button('roles', 'Doplnit role', 'px-3 py-2 text-gray-400 hover:bg-white/5 hover:text-white');
    return `
        <article class="flex flex-col gap-4 rounded-2xl border ${suspended ? 'border-red-500/40' : 'border-white/10'} bg-[#0d0f13] p-4">
            <div class="flex items-center gap-3">
                <span data-avatar="${referee.id}" class="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white/10 text-xl text-gray-500">
                    ${avatar ? `<img src="${escapeHtml(avatar)}" alt="" class="h-full w-full bg-white object-cover">` : '<i class="fa-solid fa-user-ninja"></i>'}
                </span>
                <div class="min-w-0 flex-1">
                    <button type="button" data-action="open" data-id="${referee.id}" class="block max-w-full truncate text-left text-lg font-black leading-tight text-white hover:underline">${escapeHtml(referee.robloxNick)}</button>
                    <p class="truncate text-gray-500"><i class="fa-brands fa-discord mr-1"></i>${escapeHtml(referee.discordNick)}</p>
                    ${pills ? `<div class="mt-1.5 flex flex-wrap gap-1">${pills}</div>` : ''}
                </div>
                <span title="Licence ${escapeHtml(referee.license)}" class="flex h-16 w-16 shrink-0 flex-col items-center justify-center rounded-xl ${suspended ? 'bg-white/10 text-gray-400' : 'bg-[#aefb12] text-[#0d0f13]'}">
                    <span class="text-2xl font-black leading-none">${escapeHtml(referee.license)}</span>
                    <span class="text-[8px] font-black uppercase">licence</span>
                </span>
            </div>
            ${suspended ? `<div class="rounded-xl bg-red-500/10 p-3">
                <p class="font-bold text-red-200">${referee.suspendedUntil ? `Do ${formatTime(referee.suspendedUntil)}` : 'Bez data konce'}</p>
                <p class="break-words text-gray-400">${escapeHtml(referee.suspensionReason || 'Důvod nebyl uveden.')}</p>
            </div>` : ''}
            ${issues.length ? `<div class="rounded-xl bg-amber-400/10 p-3 text-amber-200">
                <p><i class="fa-solid fa-triangle-exclamation mr-1"></i> ${escapeHtml(issues.join(', '))}</p>
                ${roles}
            </div>` : ''}
            ${manage ? `
            <div class="divide-y divide-white/5 rounded-xl bg-white/[0.03] px-3 text-gray-400">
                <label class="flex items-center justify-between gap-3 py-2">
                    Licence
                    <select data-license="${referee.id}" ${disabled} aria-label="Licence: ${escapeHtml(referee.robloxNick)}" class="rounded-lg border border-white/10 bg-[#16181d] px-2 py-1 font-bold text-white">
                        ${LICENSES.map(item => `<option value="${item}" ${item === referee.license ? 'selected' : ''}>${item}</option>`).join('')}
                    </select>
                </label>
                <label class="flex cursor-pointer items-center justify-between gap-3 py-2">
                    Delegát utkání
                    <input type="checkbox" role="switch" data-delegate="${referee.id}" ${referee.isDelegate ? 'checked' : ''} ${disabled} aria-label="Delegát utkání: ${escapeHtml(referee.robloxNick)}" class="peer sr-only">
                    <span class="relative h-6 w-11 rounded-full bg-white/15 after:absolute after:left-0.5 after:top-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:transition-transform peer-checked:bg-[#aefb12] peer-checked:after:translate-x-5 peer-focus-visible:ring-2 peer-focus-visible:ring-white"></span>
                </label>
            </div>` : ''}
            <div class="mt-auto space-y-2">
                ${manage ? `
                <div class="flex flex-wrap items-center gap-2 border-t border-white/10 pt-3">
                    ${suspended
                        ? button('unsuspend', 'Zrušit suspendaci', 'bg-emerald-400 px-4 py-2 text-[#0d0f13] hover:bg-emerald-300')
                        : button('suspend', 'Suspendovat', 'border border-red-500/50 px-4 py-2 text-red-400 hover:bg-red-500/10')}
                    ${issues.length ? '' : roles}
                    ${button('remove', '<i class="fa-solid fa-trash mr-1"></i>Odebrat licenci', 'ml-auto py-2 text-[11px] text-red-400/70 hover:text-red-300 hover:underline')}
                </div>` : ''}
                ${registered ? `<p class="text-[10px] text-gray-600">${registered}</p>` : ''}
            </div>
        </article>`;
}

// Avatary se načtou jednou a zůstanou v paměti, takže překreslení neproblikává.
function loadAvatars() {
    for (const slot of element('referee-cards').querySelectorAll('[data-avatar]')) {
        const id = Number(slot.dataset.avatar);
        if (avatarRequests.has(id)) continue;
        avatarRequests.add(id);
        apiGetRobloxRefereeAvatar(id).then(url => {
            if (!url) return;
            avatarUrls.set(id, url);
            const current = document.querySelector(`[data-avatar="${id}"]`);
            if (current) current.innerHTML = `<img src="${escapeHtml(url)}" alt="" class="h-full w-full bg-white object-cover">`;
        }).catch(error => {
            avatarRequests.delete(id);
            console.warn(`Roblox avatar rozhodčího ${id} není dostupný:`, error.message);
        });
    }
}

function draw() {
    const manage = canManage();
    const registerToggle = element('referee-register-toggle');
    registerToggle.classList.toggle('hidden', !manage);
    if (!manage) element('referee-register-form').classList.add('hidden');
    element('referee-register-form').querySelector('[type="submit"]').disabled = busy;
    element('referee-suspend-form').querySelector('[type="submit"]').disabled = busy;

    element('referee-filters').innerHTML = FILTERS.map(([key, label, color, matches]) => `
        <button type="button" data-filter="${key}" aria-pressed="${filter === key}" class="rounded-2xl border p-3 text-left ${key === 'all' ? 'col-span-2 sm:col-span-1' : ''} ${filter === key ? 'border-[#aefb12] bg-[#aefb12]/10' : 'border-white/10 bg-[#0d0f13] hover:border-white/30'}">
            <span class="block text-2xl font-black ${color}">${refereesData.filter(matches).length}</span>
            <span class="text-gray-400">${label}</span>
        </button>`).join('');
    element('referee-admin-notices').innerHTML = notice
        ? `<p role="alert" class="rounded-xl p-3 font-bold ${notice.error ? 'bg-red-500/10 text-red-300' : 'bg-amber-400/10 text-amber-200'}">${escapeHtml(notice.text)}</p>`
        : '';

    const search = element('referee-search').value.trim().toLowerCase();
    const license = element('referee-license-filter').value;
    const matches = FILTERS.find(([key]) => key === filter)[3];
    const shown = refereesData
        .filter(referee => matches(referee) && (!license || referee.license === license) &&
            `${referee.robloxNick} ${referee.discordNick}`.toLowerCase().includes(search))
        .sort((a, b) => a.robloxNick.localeCompare(b.robloxNick, 'cs'));
    element('referee-cards').innerHTML = shown.length
        ? shown.map(referee => card(referee, manage)).join('')
        : `<p class="col-span-full rounded-2xl border border-dashed border-white/10 p-8 text-center text-gray-500">${refereesData.length ? 'Nikdo neodpovídá hledání.' : 'Zatím není zapsaný žádný rozhodčí.'}</p>`;
    loadAvatars();

    const checkedAt = Date.parse(state.refereeRoleCheck?.checkedAt || '');
    element('referee-check-time').textContent = checkedAt
        ? `Poslední denní kontrola rolí: ${new Date(checkedAt).toLocaleString('cs-CZ')}`
        : 'Denní kontrola rolí zatím neproběhla.';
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

const dialog = () => element('referee-suspend-dialog');

const actions = {
    open: referee => window.openRefereeCard(referee.id),
    suspend: referee => {
        suspendingId = referee.id;
        const form = element('referee-suspend-form');
        form.reset();
        form.querySelector('[data-name]').textContent = referee.robloxNick;
        form.querySelector('[data-error]').classList.add('hidden');
        form.elements.amount.disabled = false;
        dialog().showModal();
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

function showRegisterForm(visible) {
    element('referee-register-form').classList.toggle('hidden', !visible);
    element('referee-register-toggle').setAttribute('aria-expanded', String(visible));
}

function bind(panel) {
    panel.addEventListener('click', event => {
        if (event.target.closest('#referee-register-toggle')) {
            const visible = element('referee-register-form').classList.contains('hidden');
            showRegisterForm(visible);
            if (visible) element('referee-register-form').elements.robloxNick.focus();
            return;
        }
        if (event.target.closest('[data-cancel]')) {
            dialog().close();
            return;
        }
        const tile = event.target.closest('button[data-filter]');
        if (tile) {
            filter = tile.dataset.filter;
            draw();
            return;
        }
        const button = event.target.closest('button[data-action]');
        const referee = button && byId(button.dataset.id);
        if (referee) actions[button.dataset.action](referee);
    });
    panel.addEventListener('input', event => {
        if (['referee-search', 'referee-license-filter'].includes(event.target.id)) draw();
    });
    panel.addEventListener('change', event => {
        const control = event.target;
        if (control.name === 'unit') {
            control.form.elements.amount.disabled = control.value === 'perm';
            return;
        }
        const { license, delegate } = control.dataset;
        const referee = byId(license || delegate);
        if (!referee) return;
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
            if (await run(() => apiRegisterReferee(values), 'Licence byla udělena.')) {
                form.reset();
                showRegisterForm(false);
            }
            return;
        }
        const id = suspendingId;
        const done = await run(
            () => apiSuspendReferee(id, { ...values, amount: Number(values.amount) }),
            'Rozhodčí byl suspendován.'
        );
        if (done) {
            dialog().close();
        } else {
            // Dialog zakrývá stránku, proto se chyba ukáže i v něm.
            const error = form.querySelector('[data-error]');
            error.textContent = notice?.text || 'Akci se nepodařilo dokončit.';
            error.classList.remove('hidden');
        }
    });
}

export function renderRefereeDirectory() {
    const panel = element('tab-referee-admin');
    if (!panel || !canSee()) return;
    if (!panel.dataset.bound) {
        panel.dataset.bound = '1';
        bind(panel);
    } else if (document.activeElement?.tagName === 'SELECT' && element('referee-cards').contains(document.activeElement)) {
        return; // Nepřekreslovat rozbalený výběr.
    }
    draw();
}

/**
 * CVFL Portál - Boční menu účtu
 */

import { state } from './state.js';
import { switchTab, isSectionSite } from './navigation.js';
import { showToast, openConfirmModal } from './ui.js';
import { getApiOrigin, apiUnlinkRoblox, storeCachedSession } from './api.js';

const byId = id => document.getElementById(id);

// Kolečko účtu: avatar z Robloxu, jinak iniciály z Discord jména.
function fillAvatar(element, initials, imageUrl) {
    element.replaceChildren();
    if (imageUrl) {
        const image = document.createElement('img');
        image.src = imageUrl;
        image.alt = '';
        image.referrerPolicy = 'no-referrer';
        element.appendChild(image);
    } else {
        element.textContent = initials;
    }
}

export function renderAccountButton() {
    const initials = Array.from(state.currentUser?.username || '').slice(0, 2).join('').toUpperCase();
    const imageUrl = state.currentUser?.robloxAvatarUrl;
    fillAvatar(byId('account-button'), initials, imageUrl);
    fillAvatar(byId('account-initials'), initials, imageUrl);
}

function renderRobloxAccount() {
    const username = state.currentUser?.robloxUsername;
    byId('account-roblox-label').textContent = username ? 'Změnit účet' : 'Propojit účet';
    byId('account-roblox-name').textContent = username || 'Nepropojen';
    byId('account-roblox-profile-name').textContent = username || 'Roblox účet nepropojen';
    byId('account-roblox-unlink').classList.toggle('hidden', !username);
}

function unlinkRoblox() {
    openConfirmModal('Odpojit Roblox účet?', 'Z portálu se smaže Roblox ID, jméno a avatar propojeného účtu. Účet můžete kdykoli propojit znovu.', async () => {
        try {
            await apiUnlinkRoblox();
            state.currentUser.robloxUsername = null;
            state.currentUser.robloxAvatarUrl = null;
            storeCachedSession(state.currentUser, state.availableRoles);
            renderAccountButton();
            renderRobloxAccount();
            showToast('Roblox účet byl odpojen.');
        } catch (error) {
            showToast(`Roblox účet se nepodařilo odpojit: ${error.message}`, true);
        }
    }, false);
}

// Po návratu z Robloxu přijde výsledek v adrese (?roblox=...).
const robloxResults = {
    linked: ['Roblox účet je propojený.', false],
    cancelled: ['Propojení s Robloxem bylo zrušeno.', true],
    unavailable: ['Propojení s Robloxem zatím není nastavené.', true],
    error: ['Roblox účet se nepodařilo propojit. Zkuste to znovu.', true]
};

function showRobloxResult() {
    const url = new URL(window.location.href);
    const result = robloxResults[url.searchParams.get('roblox')];
    if (!result) return;
    url.searchParams.delete('roblox');
    window.history.replaceState(window.history.state, '', url);
    showToast(...result);
}

function openAccountMenu() {
    byId('account-name').textContent = state.currentUser?.username || '';
    renderAccountButton();
    renderRobloxAccount();
    byId('account-overlay').classList.remove('hidden');
    byId('account-button').setAttribute('aria-expanded', 'true');
    document.body.style.overflow = 'hidden';
    byId('account-close').focus();
}

export function closeAccountMenu() {
    const overlay = byId('account-overlay');
    if (!overlay || overlay.classList.contains('hidden')) return;
    overlay.classList.add('hidden');
    byId('account-button').setAttribute('aria-expanded', 'false');
    document.body.style.overflow = '';
}

export function setupAccountMenu() {
    byId('account-button').addEventListener('click', openAccountMenu);
    byId('account-close').addEventListener('click', closeAccountMenu);
    const returnTo = window.location.hostname.split('.')[0];
    byId('account-roblox').href = `${getApiOrigin()}/api/account/roblox/connect?returnTo=${encodeURIComponent(returnTo)}`;
    byId('account-roblox-unlink').addEventListener('click', unlinkRoblox);
    showRobloxResult();
    byId('account-logout').addEventListener('click', () => window.logoutDiscord());
    byId('account-overlay').addEventListener('click', event => {
        if (event.target === event.currentTarget) closeAccountMenu();
        const link = event.target.closest('a');
        if (!link) return;
        const tab = link.dataset.accountPage;
        if (tab && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
            event.preventDefault();
            // Ocenění a obchod jsou jen na portálu.
            if (isSectionSite()) window.location.assign(`https://portal.cvfl.cz${link.getAttribute('href')}`);
            else switchTab(tab);
        }
        closeAccountMenu();
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') closeAccountMenu();
    });
    window.addEventListener('popstate', closeAccountMenu);
}

/**
 * CVFL Portál - Boční menu účtu
 */

import { state, playersData, trainersData, refereesData } from './state.js';
import { switchTab, isSectionSite } from './navigation.js';
import { openConfirmModal } from './ui.js';

// Prohlížeč nabídne instalaci jen jednou a brzy po načtení, proto se událost musí uložit.
let installPrompt = null;
window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installPrompt = event;
});

const byId = id => document.getElementById(id);

export function renderAccountButton() {
    const initials = Array.from(state.currentUser?.username || '').slice(0, 2).join('').toUpperCase();
    byId('account-button').textContent = initials;
    byId('account-initials').textContent = initials;
}

function findRobloxNick() {
    const username = String(state.currentUser?.username || '').toLowerCase();
    return [...playersData, ...refereesData, ...trainersData]
        .find(person => person.robloxNick && String(person.discordNick || '').toLowerCase() === username)?.robloxNick;
}

function openAccountMenu() {
    byId('account-name').textContent = state.currentUser?.username || '';
    byId('account-roblox-name').textContent = findRobloxNick() || 'Nepropojen';
    byId('account-install-help').classList.add('hidden');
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

async function installPortal() {
    if (installPrompt) {
        const prompt = installPrompt;
        installPrompt = null;
        await prompt.prompt();
        return;
    }
    const help = byId('account-install-help');
    const isApple = /iphone|ipad|ipod/i.test(navigator.userAgent);
    help.textContent = window.matchMedia('(display-mode: standalone)').matches
        ? 'CVFL Portal už máte nainstalovaný.'
        : isApple
            ? 'V Safari klepněte na tlačítko Sdílet a zvolte „Přidat na plochu“.'
            : 'Otevřete nabídku prohlížeče a zvolte „Přidat na plochu“ nebo „Nainstalovat aplikaci“.';
    help.classList.remove('hidden');
}

export function setupAccountMenu() {
    byId('account-button').addEventListener('click', openAccountMenu);
    byId('account-close').addEventListener('click', closeAccountMenu);
    byId('account-install').addEventListener('click', installPortal);
    // Jiný účet = odhlásit a přihlásit se přes Discord znovu.
    byId('account-switch').addEventListener('click', () => {
        closeAccountMenu();
        openConfirmModal('Změnit účet', 'Budete odhlášeni a můžete se přihlásit jiným Discord účtem.',
            () => window.logoutDiscord(), false);
    });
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

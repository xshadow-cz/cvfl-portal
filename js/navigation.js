/**
 * CVFL Portál - Navigace a Správa Uživatelských Rolí
 */

import { state, teamsData, matchesData } from './state.js';
import { closeSpecificModal, showToast } from './ui.js';
import { renderDashboard } from './dashboard.js';
import { renderCompetitions, getCompetitionTabFromPath, switchCompTab } from './competitions.js';
import { renderMatches, onCompetitionFilterChange } from './matches.js';
import { renderTeams, getTeamIdFromPath } from './teams.js';
import { renderRefereesTab } from './referees.js';
import { renderDisciplinary } from './disciplinary.js';
import { renderAdmin } from './admin.js';
import { renderOwners } from './owners.js';
import { renderClub, updateClubNavigation } from './club.js';

const tabPaths = {
    dashboard: '/',
    competitions: '/souteze',
    matches: '/zapasy',
    teams: '/tymy',
    club: '/muj-klub',
    career: '/kariera',
    honours: '/oceneni',
    store: '/obchod',
    referees: '/delegace',
    disciplinary: '/komise',
    admin: '/admin',
    owners: '/majitele'
};

const pathTabs = Object.fromEntries(
    Object.entries(tabPaths).flatMap(([tab, path]) => [
        [path, tab],
        ...(tab === 'referees' ? [['/rozhodci', tab]] : []),
        ...(tab === 'disciplinary' ? [['/disciplinarka', tab]] : []),
        ...(tab === 'admin' ? [['/administrace', tab]] : [])
    ])
);

export function isAdminSite() {
    return window.location.hostname.toLowerCase() === 'admin.cvfl.cz';
}

export function isKomiseSite() {
    return window.location.hostname.toLowerCase() === 'komise.cvfl.cz';
}

export function isRozhodciSite() {
    return window.location.hostname.toLowerCase() === 'rozhodci.cvfl.cz';
}

// Samostatné weby sekcí (admin, komise, rozhodčí) zobrazují jen svou jednu záložku.
export function isSectionSite() {
    return isAdminSite() || isKomiseSite() || isRozhodciSite();
}

export function isPortalSite() {
    return window.location.hostname.toLowerCase() === 'portal.cvfl.cz';
}

// Role, které smějí otevřít záložku Zápasy (na webu rozhodčích).
const MATCHES_ROLES = ['Admin', 'Referee_Manager', 'DK', 'Delegate', 'Referee'];
// Role, které vidí záložku Vedení (správa rozhodčích) na webu rozhodčích.
const REFEREE_MANAGEMENT_ROLES = ['Admin', 'Referee_Manager', 'DK'];

export function getTabFromPath(pathname) {
    const normalizedPath = pathname.replace(/\/+$/, '') || '/';
    // Týmy a Majitelé jsou na webu administrace vedle záložky Admin; profil týmu je na /tym/<id>.
    const isTeamPath = normalizedPath === '/tymy' || getTeamIdFromPath(normalizedPath) !== null;
    if (isAdminSite()) {
        if (normalizedPath === tabPaths.owners) return 'owners';
        return isTeamPath ? 'teams' : 'admin';
    }
    if (isKomiseSite()) return 'disciplinary';
    if (isRozhodciSite()) {
        if (normalizedPath.startsWith('/zapasy')) return 'matches';
        // Bez přístupu k Vedení (např. rozhodčí nebo delegát) se web otevře na Zápasech.
        return canAccessTab('referees') ? 'referees' : 'matches';
    }
    if (normalizedPath.startsWith('/souteze/')) return 'competitions';
    if (getTeamIdFromPath(normalizedPath) !== null) return 'teams';
    return pathTabs[normalizedPath] || 'dashboard';
}

function getTabPath(tabId) {
    if (isAdminSite() && tabId === 'admin') return '/';
    if (isKomiseSite() && tabId === 'disciplinary') return '/';
    if (isRozhodciSite() && tabId === 'referees') return '/';
    return tabPaths[tabId];
}

function canAccessTab(tabId) {
    const roles = state.availableRoles;
    if (tabId === 'matches') return roles.some(role => MATCHES_ROLES.includes(role));
    if (tabId === 'club') return Boolean(state.currentUser);
    if (['dashboard', 'competitions', 'teams', 'career', 'honours', 'store'].includes(tabId)) return true;
    if (tabId === 'referees') {
        return isRozhodciSite()
            ? roles.some(role => REFEREE_MANAGEMENT_ROLES.includes(role))
            : roles.length > 0;
    }
    if (tabId === 'disciplinary') return roles.includes('Admin') || roles.includes('DK');
    if (tabId === 'admin' || tabId === 'owners') return roles.includes('Admin');
    return false;
}

export function switchTab(tabId, { updateHistory = true } = {}) {
    if (isPortalSite() && tabId === 'admin') {
        window.location.assign('https://admin.cvfl.cz/');
        return false;
    }
    if (isPortalSite() && tabId === 'owners') {
        window.location.assign('https://admin.cvfl.cz/majitele');
        return false;
    }
    if (isPortalSite() && tabId === 'disciplinary') {
        window.location.assign('https://komise.cvfl.cz/');
        return false;
    }
    if (isPortalSite() && tabId === 'matches') {
        window.location.assign('https://rozhodci.cvfl.cz/zapasy');
        return false;
    }
    // Na webu rozhodčích se odkazy na týmy otevírají na hlavním portálu.
    if (isRozhodciSite() && tabId === 'teams') {
        window.location.assign('https://portal.cvfl.cz/tymy');
        return false;
    }
    // Web rozhodčích má jen záložky Zápasy a Vedení.
    if (isRozhodciSite() && !['matches', 'referees'].includes(tabId)) {
        tabId = 'matches';
    }
    // Web administrace má jen záložky Admin, Týmy a Majitelé.
    if (isAdminSite() && !['admin', 'teams', 'owners'].includes(tabId)) {
        tabId = 'admin';
    }
    if (isKomiseSite() && tabId !== 'disciplinary') {
        tabId = 'disciplinary';
    }

    if (!canAccessTab(tabId)) {
        const sectionNames = {
            club: 'Můj klub',
            referees: 'Delegace',
            disciplinary: 'Disciplinárka',
            admin: 'Administrace',
            owners: 'Majitelé'
        };
        showToast(
            `K sekci ${sectionNames[tabId] || 'portálu'} nemáte přidělený přístup.`,
            true
        );
        const activeTabPath = getTabPath(state.activeTab) || tabPaths.dashboard;
        if (window.location.pathname !== activeTabPath) {
            window.history.replaceState(null, '', activeTabPath);
        }
        return false;
    }

    const protocolModal = document.getElementById('modal-match-protocol');
    if (protocolModal && !protocolModal.classList.contains('hidden')) {
        if (state.unsavedChangesGuard && !window.confirm(
            'Zápis obsahuje neuložené změny. Opravdu chcete odejít bez uložení?'
        )) {
            if (!updateHistory) {
                const matchId = state.matchProtocolSnapshotId;
                const matchPath = matchId === null || matchId === undefined
                    ? getTabPath(state.activeTab) || tabPaths.dashboard
                    : `/zapasy/${encodeURIComponent(matchId)}`;
                window.history.pushState(matchId ? { cvflMatchId: matchId } : null, '', matchPath);
            }
            return false;
        }
        const match = matchesData.find(item => item.id === state.matchProtocolSnapshotId);
        if (match && state.matchProtocolSnapshot) Object.assign(match, state.matchProtocolSnapshot);
        state.unsavedChangesGuard = false;
        state.matchProtocolSnapshot = null;
        state.matchProtocolSnapshotId = null;
        closeSpecificModal('modal-match-protocol');
    }
    state.activeTab = tabId;
    const header = document.getElementById('app-header');
    if (header) header.classList.toggle('page-over-black', tabId !== 'dashboard');
    const tabPath = getTabPath(tabId);
    // Při obnovení stránky nebo zpětném kroku zůstává adresa konkrétní soutěže (/souteze/<název>)
    const keepsCompetitionPath = tabId === 'competitions' && !updateHistory;
    // Profil týmu zůstane na adrese /tym/<id>, dokud se nepřepne jinam.
    const keepsTeamPath = tabId === 'teams' && getTeamIdFromPath(window.location.pathname) !== null;
    if (tabPath && window.location.pathname !== tabPath && !keepsCompetitionPath && !keepsTeamPath) {
        if (updateHistory) {
            window.history.pushState(null, '', tabPath);
        } else {
            window.history.replaceState(null, '', tabPath);
        }
    }

    ['dashboard', 'competitions', 'matches', 'teams', 'club', 'career', 'honours', 'store', 'referees', 'disciplinary', 'admin', 'owners', 'player', 'match'].forEach(tab => {
        const el = document.getElementById(`tab-${tab}`);
        const navItems = [document.getElementById(`nav-${tab}`), document.getElementById(`bottom-nav-${tab}`)];
        if (el) el.classList.add('hidden');
        navItems.forEach(nav => {
            if (!nav) return;
            nav.classList.remove('text-[#aefb12]');
            nav.classList.add('text-gray-300');
        });
    });

    const activeEl = document.getElementById(`tab-${tabId}`);
    const activeNavItems = [document.getElementById(`nav-${tabId}`), document.getElementById(`bottom-nav-${tabId}`)];
    if (activeEl) activeEl.classList.remove('hidden');
    activeNavItems.forEach(activeNav => {
        if (!activeNav) return;
        activeNav.classList.add('text-[#aefb12]');
        activeNav.classList.remove('text-gray-300');
    });

    if (tabId === 'dashboard') renderDashboard();
    if (tabId === 'competitions') {
        // Kliknutí na záložku Soutěže vždy ukáže přehled; odkazy na konkrétní soutěž přepnou detail až po switchTab.
        // Obnovení stránky a zpětný krok otevřou soutěž podle adresy.
        const pathCompTab = updateHistory ? null : getCompetitionTabFromPath(window.location.pathname);
        if (pathCompTab) {
            switchCompTab(pathCompTab, { updateHistory: false });
        } else {
            state.competitionView = 'overview';
            renderCompetitions();
        }
    }
    if (tabId === 'matches') { onCompetitionFilterChange(); renderMatches(); }
    if (tabId === 'teams') renderTeams();
    if (tabId === 'club') renderClub();
    if (tabId === 'referees') renderRefereesTab();
    if (tabId === 'disciplinary') renderDisciplinary();
    if (tabId === 'admin') renderAdmin();
    if (tabId === 'owners') renderOwners();
    // Po kliknutí na tlačítko nebo odkaz se stránka vždy otevře od začátku
    window.scrollTo({ top: 0, behavior: 'instant' });
    return true;
}

// Na webu administrace zůstávají jen záložky Admin, Týmy a Majitelé.
// Na webu rozhodčích skryje záložky, ke kterým účet nemá přístup, a přejmenuje Delegace na Vedení.
export function setupSectionNavigation() {
    updateClubNavigation();
    if (isAdminSite()) {
        ['nav-competitions', 'bottom-nav-competitions', 'nav-matches', 'bottom-nav-matches',
            'nav-referees', 'bottom-nav-referees', 'bottom-nav-dashboard',
            'nav-club', 'bottom-nav-club', 'nav-career', 'bottom-nav-career'].forEach(id => {
            document.getElementById(id)?.remove();
        });
        document.getElementById('nav-admin')?.classList.remove('hidden');
        document.getElementById('nav-owners')?.classList.remove('hidden');
        return;
    }
    if (!isRozhodciSite()) {
        // Delegace vidí jen účty s přidělenou rolí.
        if (!state.availableRoles.length) {
            document.getElementById('nav-referees')?.remove();
            document.getElementById('bottom-nav-referees')?.remove();
        }
        return;
    }
    ['nav-competitions', 'bottom-nav-competitions', 'nav-teams', 'bottom-nav-teams',
        'nav-club', 'bottom-nav-club', 'nav-career', 'bottom-nav-career'].forEach(id => {
        document.getElementById(id)?.remove();
    });
    const referees = document.getElementById('nav-referees');
    if (referees) {
        referees.innerHTML = '<i class="fa-solid fa-user-ninja mr-2"></i>Vedení';
        referees.classList.toggle('hidden', !canAccessTab('referees'));
    }
    document.getElementById('nav-matches')?.classList.toggle('hidden', !canAccessTab('matches'));
    // Kdo vidí jen své nominace, má záložku pojmenovanou podle toho.
    if (!state.availableRoles.some(role => ['Admin', 'Referee_Manager', 'DK'].includes(role))) {
        const desktop = document.getElementById('nav-matches');
        if (desktop) desktop.innerHTML = '<i class="fa-solid fa-calendar-days mr-2"></i>Moje zápasy';
        const mobile = document.querySelector('#bottom-nav-matches span');
        if (mobile) mobile.textContent = 'Moje zápasy';
        const heading = document.getElementById('matches-heading');
        if (heading) heading.textContent = 'Moje zápasy';
    }
}

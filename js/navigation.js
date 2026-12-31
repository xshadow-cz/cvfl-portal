/**
 * CVFL Portál - Navigace a Správa Uživatelských Rolí
 */

import { state, teamsData, matchesData } from './state.js';
import { applyRBACPermissions, applyMaintenanceVisibility, closeSpecificModal, showToast } from './ui.js';
import { renderDashboard } from './dashboard.js';
import { renderCompetitions, getCompetitionTabFromPath, switchCompTab } from './competitions.js';
import { renderMatches, onCompetitionFilterChange } from './matches.js';
import { renderTeams, getTeamIdFromPath } from './teams.js';
import { renderRefereesTab } from './referees.js';
import { renderDisciplinary } from './disciplinary.js';
import { renderAdmin } from './admin.js';
import { getTeamShortName, escapeTeamName } from './team-logo.js';

const tabPaths = {
    dashboard: '/',
    competitions: '/souteze',
    matches: '/zapasy',
    teams: '/tymy',
    club: '/muj-klub',
    career: '/kariera',
    referees: '/delegace',
    disciplinary: '/komise',
    admin: '/admin'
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
    // Týmy jsou na webu administrace vedle záložky Admin; profil týmu je na /tym/<id>.
    const isTeamPath = normalizedPath === '/tymy' || getTeamIdFromPath(normalizedPath) !== null;
    if (isAdminSite()) return isTeamPath ? 'teams' : 'admin';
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
    if (['dashboard', 'competitions', 'teams', 'club', 'career'].includes(tabId)) return roles.length > 0;
    if (tabId === 'referees') {
        return isRozhodciSite()
            ? roles.some(role => REFEREE_MANAGEMENT_ROLES.includes(role))
            : roles.length > 0;
    }
    if (tabId === 'disciplinary') return roles.includes('Admin') || roles.includes('DK');
    if (tabId === 'admin') return roles.includes('Admin');
    return false;
}

export function switchTab(tabId, { updateHistory = true } = {}) {
    if (isPortalSite() && tabId === 'admin') {
        window.location.assign('https://admin.cvfl.cz/');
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
    // Web administrace má jen záložky Admin a Týmy.
    if (isAdminSite() && !['admin', 'teams'].includes(tabId)) {
        tabId = 'admin';
    }
    if (isKomiseSite() && tabId !== 'disciplinary') {
        tabId = 'disciplinary';
    }

    if (!canAccessTab(tabId)) {
        const sectionNames = {
            referees: 'Delegace',
            disciplinary: 'Disciplinárka',
            admin: 'Administrace'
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

    ['dashboard', 'competitions', 'matches', 'teams', 'club', 'career', 'referees', 'disciplinary', 'admin', 'player', 'match'].forEach(tab => {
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
    if (tabId === 'referees') renderRefereesTab();
    if (tabId === 'disciplinary') renderDisciplinary();
    if (tabId === 'admin') renderAdmin();
    // Po kliknutí na tlačítko nebo odkaz se stránka vždy otevře od začátku
    window.scrollTo({ top: 0, behavior: 'instant' });
    return true;
}

// Na webu rozhodčích se role vedoucích mužstev v přepínači nezobrazují.
export function renderTeamManagersDropdown() {
    const container = document.getElementById('team-managers-dropdown-list');
    if (!container) return;

    const section = document.getElementById('team-managers-role-section');
    const hasTeamManagerRoles = state.availableRoles.some(role => role.startsWith('Team_Manager_'));
    const canManageTeams = state.availableRoles.includes('Admin');
    const showTeamRoles = !isRozhodciSite();
    if (section) section.classList.toggle('hidden', !showTeamRoles || (!hasTeamManagerRoles && !canManageTeams));
    const teamManagerTeams = showTeamRoles
        ? teamsData.filter(t => state.availableRoles.includes(`Team_Manager_${t.id}`))
        : [];
    container.innerHTML = teamManagerTeams.map(t => `
        <button onclick="setUserRole('Team_Manager', ${t.id})" class="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-xs text-gray-200 transition hover:bg-[#11806a]/20 hover:text-[#11806a]">
            <span class="min-w-0 truncate">${escapeTeamName(t.name)}</span>
            <span class="text-[10px] text-gray-400 font-mono ml-1">${t.league === '1_Liga' ? '1.L' : '2.L'}</span>
        </button>
    `).join('');
}

// Na webu administrace zůstávají jen záložky Admin a Týmy.
// Na webu rozhodčích skryje záložky, ke kterým účet nemá přístup, a přejmenuje Delegace na Vedení.
export function setupSectionNavigation() {
    if (isAdminSite()) {
        ['nav-competitions', 'bottom-nav-competitions', 'nav-matches', 'bottom-nav-matches',
            'nav-referees', 'bottom-nav-referees', 'bottom-nav-dashboard',
            'nav-club', 'bottom-nav-club', 'nav-career', 'bottom-nav-career'].forEach(id => {
            document.getElementById(id)?.remove();
        });
        document.getElementById('nav-admin')?.classList.remove('hidden');
        return;
    }
    if (!isRozhodciSite()) return;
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
}

export function setUserRole(role, teamId = null, { silent = false, skipTabSwitch = false } = {}) {
    const badge = document.getElementById('active-role-badge');
    const selectedRole = role === 'Team_Manager' ? `Team_Manager_${teamId}` : role;
    if (!state.availableRoles.includes(selectedRole)) {
        if (!silent) showToast('Tato role není vašemu Discord účtu přidělena.', true);
        return;
    }
    
    // Barvy dle zadání:
    // Vedení Ligy = e91e63
    // Vedení Rozhodčích = 7f7f7f
    // Disciplinární Komise = ffffff
    // Delegát Utkání = 71368a
    // Rozhodčí = 607d8b
    // Vedoucí Mužstva = 11806a

    const baseConfig = {
        'Admin': { label: 'Vedení Ligy', color: '#e91e63' },
        'Referee_Manager': { label: 'Vedení Rozhodčích', color: '#9e9e9e' },
        'DK': { label: 'Disciplinární komise', color: '#ffffff' },
        'Delegate': { label: 'Delegát Utkání', color: '#b07cc6' },
        'Referee': { label: 'Rozhodčí', color: '#90a4ae' },
        'Team_Manager': { label: 'Vedoucí Mužstva', color: '#2ec4a6' }
    };

    let cfg;
    if (role === 'Team_Manager') {
        const targetTeamId = teamId || state.activeTeamManagerTeamId || 1;
        state.activeTeamManagerTeamId = targetTeamId;
        state.currentUserRole = `Team_Manager_${targetTeamId}`;
        const team = teamsData.find(t => t.id === targetTeamId);
        const teamName = getTeamShortName(team) || `Klub #${targetTeamId}`;
        cfg = {
            label: `Vedoucí: ${teamName}`,
            color: '#2ec4a6'
        };
    } else {
        state.currentUserRole = role;
        cfg = baseConfig[role] || { label: role, color: '#e91e63' };
    }

    if (badge) {
        badge.textContent = cfg.label;
        badge.className = 'text-xs uppercase font-black';
        badge.style.color = cfg.color;
    }

    document.querySelectorAll('[data-role-option]').forEach(option => {
        option.classList.toggle('hidden', !state.availableRoles.includes(option.dataset.roleOption));
    });
    
    applyRBACPermissions();
    applyMaintenanceVisibility();
    if (!silent) showToast(`Uživatelská role přepnuta na: ${cfg.label}`);
    
    const dropdown = document.getElementById('role-dropdown');
    if (dropdown) dropdown.classList.add('hidden');

    if (!skipTabSwitch) {
        if (state.currentUserRole !== 'Admin' && state.activeTab === 'admin') {
            switchTab('dashboard');
        } else {
            switchTab(state.activeTab);
        }
    }
}

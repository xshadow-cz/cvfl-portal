/**
 * CVFL Portál - Hlavní Vstupní Bod Aplikace (ES Module Entrypoint)
 */

import {
    state,
    teamsData,
    playersData,
    trainersData,
    refereesData,
    suspensionsData,
    matchesData,
    stadiumsData
} from './state.js';

import { updatePageTitle } from './page-title.js';

import {
    openModal,
    closeSpecificModal,
    handleModalPopState,
    showToast,
    getFriendlyErrorMessage,
    openConfirmModal,
    closeConfirmModal,
    toggleMaintenance,
    saveMaintenanceNotice,
    applyMaintenanceVisibility,
    toggleRoleSelector,
    applyRBACPermissions,
    handleGlobalSearch
} from './ui.js';

import {
    switchTab,
    getTabFromPath,
    isAdminSite,
    isKomiseSite,
    isRozhodciSite,
    isSectionSite,
    isPortalSite,
    setUserRole,
    renderTeamManagersDropdown,
    setupSectionNavigation
} from './navigation.js';

import {
    renderDashboard
} from './dashboard.js';

import {
    switchCompTab,
    openCompetition,
    compareTeams1Liga,
    renderCompetitions
} from './competitions.js';

import {
    onCompetitionFilterChange,
    renderMatches,
    openMatchProtocol,
    openDelegateComingSoon,
    closeDelegateComingSoon,
    getMatchIdFromPath,
    getFISTabFromPath,
    toggleSendToDK,
    toggleMatchReady,
    lockMatchRecord,
    unlockMatchRecord,
    updateMatchDetails,
    renderRosterList,
    updatePlayerJerseyInRoster,
    togglePlayerGKInRoster,
    togglePlayerCaptainInRoster,
    togglePlayerStarterInRoster,
    updatePeriodChecks,
    updatePenaltyScores,
    renderStaffList,
    openAddPlayerToRosterModal,
    addPlayerToRoster,
    removePlayerFromRosterWithConfirm,
    openAddStaffModal,
    submitStaffMember,
    removeStaffMemberWithConfirm,
    toggleStaffTeamLeader,
    deleteMatchEvent,
    restoreDisallowedGoal,
    updateMatchChecks,
    switchFISTab,
    openGoalForm,
    closeGoalForm,
    onGoalTypeChange,
    renderGoalForm,
    onGoalTimeChange,
    submitGoal,
    renderSubstitutionPlayerOptions,
    submitSubstitution,
    renderPenaltyKickOptions,
    submitPenaltyKick,
    openCardForm,
    closeCardForm,
    onCardTeamChange,
    onCardTimeChange,
    renderCardForm,
    submitCard,
    closeMatchProtocolWithCheck,
    closeMatchProtocolWithoutSave,
    markUnsavedChanges,
    saveDelegateReview,
    saveMatchProtocol
} from './matches.js';

import {
    openForfeitModal,
    onForfeitCompChange,
    onForfeitRoundChange,
    updateForfeitTeamsOptions,
    executeForfeit,
    cancelForfeitWithConfirm,
    openPostponeModal,
    onPostponeCompChange,
    onPostponeRoundChange,
    executePostpone,
    openRescheduleModal,
    onRescheduleCompChange,
    onRescheduleRoundChange,
    executeReschedule
} from './match-operations.js';

import {
    renderRefereesTab,
    renderDelegateAlerts,
    dismissDelegateAlert,
    renderRefereesMainTable,
    openRefereeCard,
    openNominatedRefereeCard,
    toggleRefereeDelegate,
    renderRefereeAssignments,
    saveRefereeAssignmentsForMatch,
    openSlotPicker,
    selectRefereeForSlot,
    selectRefereeForSlotById,
    openRefereePage,
    getRefereeIdFromPath
} from './referees.js';

import { openMatchPage, getMatchSummaryIdFromPath } from './match-page.js';

import {
    logDKAction,
    renderDisciplinary,
    renderFanIssueReports,
    resolveFanIssueReport,
    cancelSuspensionWithConfirm,
    openDeductPointsModal,
    submitPointsDeduction,
    cancelPointsDeductionWithConfirm,
    toggleSuspensionInputs,
    openAddSuspensionModal,
    updateSuspensionPlayers,
    submitNewSuspension,
    openSuspensionMatchesModal,
    toggleSuspensionMatch
} from './disciplinary.js';

import {
    renderTeams,
    selectTeam,
    openTeamPage,
    renderSelectedTeamView,
    openPlayerCard,
    closePlayerProfile,
    getPlayerIdFromPath
} from './teams.js';

import {
    updateCreateMatchTeams,
    submitCreateMatch,
    submitAdminAddTrainer,
    toggleExtraSection,
    renderAdmin,
    renderAdminMatchesDeleteList,
    onAdminMatchFilterChange,
    deleteMatchFromAdmin,
    submitAdminAddTeam,
    renderAdminTeamsList,
    saveAdminTeam,
    deleteAdminTeam,
    submitAdminAddStadium,
    deleteAdminStadiumWithConfirm,
    prepareStadiumImageUpload,
    renderAdminStadiumsList,
    renderDiscordRoleManagement,
    editDiscordUserRoles,
    lookupDiscordUserRoles,
    handleDiscordUserIdKeydown,
    invalidateDiscordUserLookup,
    deleteDiscordUserFromDatabase,
    saveDiscordUserRoles,
    createDiscordInvite,
    copyDiscordInviteLink,
    revokeDiscordInvite,
    filterDiscordUsers,
    refreshDiscordInvites,
    revokeDiscordUserAccess,
    updateAdminStats
} from './admin.js';

import {
    loadInitialStateFromAPI,
    clearStateCache,
    syncStateFromAPIIfChanged,
    isApiOnline,
    loadDiscordSession,
    apiLogoutDiscord,
    getApiOrigin,
    readCachedSession,
    storeCachedSession,
    loadCachedState
} from './api.js';

// Globální vystavení dat a stavu
window.cvflState = state;
window.teamsData = teamsData;
window.playersData = playersData;
window.trainersData = trainersData;
window.refereesData = refereesData;
window.suspensionsData = suspensionsData;
window.matchesData = matchesData;
window.stadiumsData = stadiumsData;

window.addEventListener('beforeunload', event => {
    if (!state.unsavedChangesGuard) return;
    event.preventDefault();
    event.returnValue = '';
});

document.addEventListener('click', event => {
    const button = event.target instanceof Element ? event.target.closest('button') : null;
    if (!(button instanceof HTMLButtonElement) || button.disabled) return;

    window.__cvflActionButton = button;
    window.setTimeout(() => {
        if (window.__cvflActionButton === button) window.__cvflActionButton = null;
        if (button.dataset.cvflPendingRequests !== undefined) return;
        button.disabled = true;
        window.setTimeout(() => {
            if (button.dataset.cvflActionLocked === 'true') return;
            button.disabled = false;
        }, 350);
    }, 0);
}, true);

// Kliknutí na zápas kdekoli v portálu otevře souhrn utkání (zápis se otevírá jen z tlačítka v záložce Zápasy).
// Odkazy a jiná tlačítka uvnitř řádku si zachovají vlastní akci.
// Výjimka: příští utkání na úvodní stránce otevírá souhrn jen svým tlačítkem.
document.addEventListener('click', event => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const row = target.closest('[data-public-match]');
    if (!row) return;
    const control = target.closest('a, button, input, select, textarea, label');
    if (control && control !== row && !control.hasAttribute('data-public-match')) return;
    void openMatchPage(row.dataset.publicMatch);
});

window.addEventListener('error', event => {
    if (event.target !== window) return;
    console.error('Chyba aplikace:', event.error || event.message);
    showToast('Na stránce došlo k chybě. Zkuste akci znovu nebo obnovte stránku.', true);
});

window.addEventListener('unhandledrejection', event => {
    console.error('Nezpracovaná chyba aplikace:', event.reason);
    showToast('Operaci se nepodařilo dokončit. Zkuste to znovu.', true);
});

window.addEventListener('popstate', () => {
    if (handleModalPopState()) return;
    const popRefereeId = getRefereeIdFromPath(window.location.pathname);
    if (popRefereeId !== null) {
        void openRefereePage(popRefereeId, { updateHistory: false });
        return;
    }
    const popSummaryId = getMatchSummaryIdFromPath(window.location.pathname);
    if (popSummaryId !== null) {
        window.closeStatsPageFromHistory?.();
        void openMatchPage(popSummaryId, { updateHistory: false });
        return;
    }
    // Na webu rozhodčích zůstává funkční otevření zápisu (z upozornění delegáta).
    if (isAdminSite() || isKomiseSite() || (isRozhodciSite() && getMatchIdFromPath(window.location.pathname) === null)) {
        switchTab(getTabFromPath(window.location.pathname), { updateHistory: false });
        return;
    }
    if (window.location.pathname === '/statistiky-hracu') {
        window.openStatsModal('goals', { updateHistory: false });
        return;
    }
    window.closeStatsPageFromHistory?.();
    const popPlayerId = getPlayerIdFromPath(window.location.pathname);
    if (popPlayerId !== null) {
        if (!openPlayerCard(popPlayerId, { updateHistory: false })) {
            window.history.replaceState(null, '', '/tymy');
            switchTab('teams', { updateHistory: false });
        }
        return;
    }
    closePlayerProfile();
    const delegateReview = /\/hodnoceni-delegata\/?$/.test(window.location.pathname);
    const matchId = getMatchIdFromPath(window.location.pathname);
    if (matchId !== null) {
        const matchPath = window.location.pathname;
        if (state.activeTab !== 'matches' && !switchTab('matches', { updateHistory: false })) return;
        if (window.location.pathname !== matchPath) {
            window.history.replaceState(window.history.state, '', matchPath);
        }
        openMatchProtocol(matchId, { updateHistory: false });
        if (delegateReview) {
            openDelegateComingSoon(matchId);
        } else {
            document.getElementById('delegate-coming-soon-page')?.remove();
            const fisTab = getFISTabFromPath(window.location.pathname);
            if (fisTab) switchFISTab(fisTab, { updateHistory: false });
        }
        return;
    }
    document.getElementById('delegate-coming-soon-page')?.remove();
    switchTab(getTabFromPath(window.location.pathname), { updateHistory: false });
});

// Globální vystavení funkcí pro kompatibilitu s HTML inline handlery (onclick, onchange atd.)
Object.assign(window, {
    // UI & Modals & Search
    openModal,
    closeSpecificModal,
    showToast,
    openConfirmModal,
    closeConfirmModal,
    toggleMaintenance,
    saveMaintenanceNotice,
    applyMaintenanceVisibility,
    toggleRoleSelector,
    applyRBACPermissions,
    handleGlobalSearch,

    // Navigation & Roles
    switchTab,
    setUserRole,
    renderTeamManagersDropdown,

    // Dashboard
    renderDashboard,

    // Competitions
    switchCompTab,
    openCompetition,
    compareTeams1Liga,
    renderCompetitions,

    // Matches & FIS ZOU Protocol
    onCompetitionFilterChange,
    renderMatches,
    openMatchProtocol,
    openDelegateComingSoon,
    closeDelegateComingSoon,
    toggleSendToDK,
    toggleMatchReady,
    lockMatchRecord,
    unlockMatchRecord,
    updateMatchDetails,
    renderRosterList,
    updatePlayerJerseyInRoster,
    togglePlayerGKInRoster,
    togglePlayerCaptainInRoster,
    togglePlayerStarterInRoster,
    updatePeriodChecks,
    updatePenaltyScores,
    renderStaffList,
    openAddPlayerToRosterModal,
    addPlayerToRoster,
    removePlayerFromRosterWithConfirm,
    openAddStaffModal,
    submitStaffMember,
    removeStaffMemberWithConfirm,
    toggleStaffTeamLeader,
    deleteMatchEvent,
    restoreDisallowedGoal,
    updateMatchChecks,
    switchFISTab,
    openGoalForm,
    closeGoalForm,
    onGoalTypeChange,
    renderGoalForm,
    onGoalTimeChange,
    submitGoal,
    renderSubstitutionPlayerOptions,
    submitSubstitution,
    renderPenaltyKickOptions,
    submitPenaltyKick,
    openCardForm,
    closeCardForm,
    onCardTeamChange,
    onCardTimeChange,
    renderCardForm,
    submitCard,
    closeMatchProtocolWithCheck,
    closeMatchProtocolWithoutSave,
    markUnsavedChanges,
    saveDelegateReview,
    saveMatchProtocol,

    // Match Operations
    openForfeitModal,
    onForfeitCompChange,
    onForfeitRoundChange,
    updateForfeitTeamsOptions,
    executeForfeit,
    cancelForfeitWithConfirm,
    openPostponeModal,
    onPostponeCompChange,
    onPostponeRoundChange,
    executePostpone,
    openRescheduleModal,
    onRescheduleCompChange,
    onRescheduleRoundChange,
    executeReschedule,

    // Referees
    renderRefereesTab,
    renderDelegateAlerts,
    dismissDelegateAlert,
    renderRefereesMainTable,
    openRefereeCard,
    openNominatedRefereeCard,
    toggleRefereeDelegate,
    renderRefereeAssignments,
    saveRefereeAssignmentsForMatch,
    openSlotPicker,
    selectRefereeForSlot,
    selectRefereeForSlotById,

    // Disciplinary (DK)
    logDKAction,
    renderDisciplinary,
    renderFanIssueReports,
    resolveFanIssueReport,
    cancelSuspensionWithConfirm,
    openDeductPointsModal,
    submitPointsDeduction,
    cancelPointsDeductionWithConfirm,
    toggleSuspensionInputs,
    openAddSuspensionModal,
    updateSuspensionPlayers,
    submitNewSuspension,
    openSuspensionMatchesModal,
    toggleSuspensionMatch,

    // Teams & Players
    renderTeams,
    selectTeam,
    openTeamPage,
    renderSelectedTeamView,
    openPlayerCard,

    // Admin
    updateCreateMatchTeams,
    submitCreateMatch,
    submitAdminAddTrainer,
    toggleExtraSection,
    renderAdmin,
    renderAdminMatchesDeleteList,
    onAdminMatchFilterChange,
    deleteMatchFromAdmin,
    submitAdminAddTeam,
    renderAdminTeamsList,
    saveAdminTeam,
    deleteAdminTeam,
    submitAdminAddStadium,
    deleteAdminStadiumWithConfirm,
    prepareStadiumImageUpload,
    renderAdminStadiumsList,
    renderDiscordRoleManagement,
    editDiscordUserRoles,
    lookupDiscordUserRoles,
    handleDiscordUserIdKeydown,
    invalidateDiscordUserLookup,
    deleteDiscordUserFromDatabase,
    saveDiscordUserRoles,
    createDiscordInvite,
    copyDiscordInviteLink,
    revokeDiscordInvite,
    filterDiscordUsers,
    refreshDiscordInvites,
    revokeDiscordUserAccess,
    updateAdminStats
});

async function logoutDiscord() {
    try {
        await apiLogoutDiscord();
        clearStateCache();
        sessionStorage.removeItem('cvfl_invite_code');
        window.location.reload();
    } catch (error) {
        showToast(`Odhlášení se nepodařilo: ${error.message}`, true);
    }
}

window.logoutDiscord = logoutDiscord;

let sessionMonitorInterval = null;
let sessionMonitorListenersAttached = false;

function handleSessionRevoked() {
    if (sessionMonitorInterval) {
        clearInterval(sessionMonitorInterval);
        sessionMonitorInterval = null;
    }
    clearStateCache();
    if (!state.currentUser) return;
    state.currentUser = null;
    state.availableRoles = [];
    state.currentUserRole = null;
    state.unsavedChangesGuard = false;
    sessionStorage.removeItem('cvfl_invite_code');

    const authGate = document.getElementById('auth-gate-overlay');
    const authError = document.getElementById('auth-gate-error');
    const loginLink = document.getElementById('discord-login-link');
    const retryButton = document.getElementById('auth-retry-button');
    const logoutButton = document.getElementById('discord-logout-button');
    const headerLogoutButton = document.getElementById('header-discord-logout-button');
    const authTitle = document.getElementById('auth-gate-title');
    const authMessage = document.getElementById('auth-gate-message');

    document.body.classList.add('auth-gated');
    authGate?.classList.remove('hidden');
    authError?.classList.add('hidden');
    retryButton?.classList.add('hidden');
    logoutButton?.classList.add('hidden');
    headerLogoutButton?.classList.add('hidden');
    if (loginLink) {
        loginLink.href = getLoginUrl();
        loginLink.classList.remove('hidden');
    }
    if (authTitle) authTitle.textContent = 'Přístup byl odebrán';
    if (authMessage) authMessage.textContent = 'Váš přístup k portálu byl odebrán nebo relace vypršela.';
}

window.handleSessionRevoked = handleSessionRevoked;

// Přihlašovací odkaz; returnTo vrátí uživatele na subdoménu, ze které přišel
function getLoginUrl(inviteCode = null) {
    const params = new URLSearchParams();
    if (isAdminSite()) params.set('returnTo', 'admin');
    if (isKomiseSite()) params.set('returnTo', 'komise');
    if (isRozhodciSite()) params.set('returnTo', 'rozhodci');
    if (inviteCode) params.set('invite', inviteCode);
    const query = params.toString();
    return `${getApiOrigin()}/api/auth/discord${query ? `?${query}` : ''}`;
}

// Během zápasu se data kontrolují každých 30 s, jinak stačí jednou za 2 minuty (šetří přenesená data).
const LIVE_SYNC_MS = 30000;
const IDLE_SYNC_MS = 120000;
let lastSyncAt = Date.now();
let stateSyncInFlight = false;

function hasLiveMatch() {
    const now = Date.now();
    return matchesData.some(match => {
        if (match.status === 'In_Progress') return true;
        if (match.status === 'Completed') return false;
        const kickoff = Date.parse(match.matchDate);
        return now > kickoff - 15 * 60000 && now < kickoff + 3 * 3600000;
    });
}

function renderActiveSectionAfterSync() {
    applyMaintenanceVisibility();
    updateAdminStats();

    switch (state.activeTab) {
        case 'dashboard':
            renderDashboard();
            break;
        case 'competitions':
            renderCompetitions();
            break;
        case 'matches':
            renderMatches();
            break;
        case 'teams':
            renderTeams();
            break;
        case 'club':
        case 'career':
            break;
        case 'referees':
            renderRefereesTab();
            break;
        case 'disciplinary':
            renderDisciplinary();
            break;
        case 'admin':
            renderAdmin();
            break;
        default:
            renderDashboard();
    }

    const protocolModal = document.getElementById('modal-match-protocol');
    if (protocolModal && !protocolModal.classList.contains('hidden') && !state.unsavedChangesGuard && state.matchProtocolSnapshotId != null) {
        openMatchProtocol(state.matchProtocolSnapshotId, { updateHistory: false });
    }
}

async function syncPortalStateNow() {
    if (!state.currentUser || stateSyncInFlight || state.unsavedChangesGuard) return;
    const activeTag = document.activeElement?.tagName;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(activeTag)) return;

    stateSyncInFlight = true;
    lastSyncAt = Date.now();
    try {
        const result = await syncStateFromAPIIfChanged();
        if (result.ok && result.changed) {
            renderActiveSectionAfterSync();
        }
    } catch {
        // Ignorujeme dočasné síťové výpadky při kontrole na pozadí
    } finally {
        stateSyncInFlight = false;
    }
}

function startSessionMonitor() {
    if (!sessionMonitorInterval) {
        sessionMonitorInterval = setInterval(() => {
            // Rezerva 1 s, aby kontrolu neposunulo nepřesné časování.
            const due = Date.now() - lastSyncAt >= (hasLiveMatch() ? LIVE_SYNC_MS : IDLE_SYNC_MS) - 1000;
            if (document.visibilityState === 'visible' && due) void syncPortalStateNow();
        }, LIVE_SYNC_MS);
    }
    if (!sessionMonitorListenersAttached) {
        sessionMonitorListenersAttached = true;
        // Po návratu na kartu zkontrolovat hned, ale ne víckrát za 10 s (focus a visibilitychange chodí spolu).
        const syncOnReturn = () => {
            if (document.visibilityState === 'visible' && Date.now() - lastSyncAt >= 10000) void syncPortalStateNow();
        };
        window.addEventListener('focus', syncOnReturn);
        document.addEventListener('visibilitychange', syncOnReturn);
    }
}

let appInitializationPromise = null;

function retryPortalConnection() {
    return initApp();
}

window.retryPortalConnection = retryPortalConnection;

function setupResponsiveNavigation() {
    const header = document.getElementById('app-header');
    const headerContent = document.getElementById('header-content');
    const brand = document.getElementById('header-brand');
    const nav = document.getElementById('nav-links');
    const headerRow = nav?.parentElement;
    const tools = document.getElementById('header-tools');
    const search = document.getElementById('header-search');
    const roleControl = document.getElementById('role-dropdown')?.parentElement;
    const toggle = document.getElementById('mobile-nav-toggle');
    const backdrop = document.getElementById('mobile-nav-backdrop');
    if (!header || !headerContent || !brand || !nav || !headerRow || !tools || !search || !roleControl || !toggle || !backdrop) return;

    const updateScrollState = () => header.classList.toggle('page-scrolled', window.scrollY > 8);
    window.addEventListener('scroll', updateScrollState, { passive: true });
    updateScrollState();

    let updateScheduled = false;
    let compactLayout = false;
    const tightClasses = ['nav-tight', 'nav-tighter', 'nav-tightest', 'nav-mini'];
    const updateLayout = () => {
        updateScheduled = false;
        const wasOpen = nav.classList.contains('mobile-nav-open');
        if (compactLayout) {
            tools.insertBefore(search, roleControl);
            headerRow.insertBefore(nav, tools);
            nav.classList.remove('mobile-nav-panel');
            nav.classList.remove('mobile-nav-open');
            header.classList.remove('nav-compact');
            compactLayout = false;
        }
        header.classList.remove(...tightClasses);
        const headerFits = () => brand.getBoundingClientRect().width + nav.getBoundingClientRect().width +
            tools.getBoundingClientRect().width + 40 <= headerRow.clientWidth;
        let shouldUseMenu = window.innerWidth < 640;
        if (!shouldUseMenu) {
            // Na počítači a tabletu se horní menu postupně zmenšuje, dokud se nevejde
            for (const tightClass of tightClasses) {
                if (headerFits()) break;
                header.classList.add(tightClass);
            }
            // Spodní menu je jen pro mobily, od 768 px se nezobrazí nikdy
            shouldUseMenu = window.innerWidth < 768 && !headerFits();
            if (shouldUseMenu) header.classList.remove(...tightClasses);
        }
        header.classList.toggle('nav-compact', shouldUseMenu);
        document.body.classList.toggle('bottom-nav-active', shouldUseMenu);
        if (shouldUseMenu) {
            compactLayout = true;
            document.body.append(nav);
            nav.classList.add('mobile-nav-panel');
            nav.prepend(search);
            if (wasOpen) {
                nav.inert = false;
                nav.setAttribute('aria-hidden', 'false');
                nav.classList.add('mobile-nav-open');
            } else {
                closeMenu();
            }
        } else {
            closeMenu();
        }
    };
    const scheduleUpdate = () => {
        if (updateScheduled) return;
        updateScheduled = true;
        window.requestAnimationFrame(updateLayout);
    };
    const closeMenu = () => {
        nav.classList.remove('mobile-nav-open');
        backdrop.classList.remove('mobile-nav-backdrop-open');
        nav.inert = header.classList.contains('nav-compact');
        nav.setAttribute('aria-hidden', String(nav.inert));
        toggle.setAttribute('aria-expanded', 'false');
        toggle.setAttribute('aria-label', 'Otevřít navigaci');
        toggle.innerHTML = '<i class="fa-solid fa-bars text-lg"></i>';
        document.body.classList.remove('mobile-nav-visible');
    };
    const openMenu = () => {
        nav.inert = false;
        nav.setAttribute('aria-hidden', 'false');
        nav.classList.add('mobile-nav-open');
        backdrop.classList.add('mobile-nav-backdrop-open');
        toggle.setAttribute('aria-expanded', 'true');
        toggle.setAttribute('aria-label', 'Zavřít navigaci');
        toggle.innerHTML = '<i class="fa-solid fa-xmark text-lg"></i>';
        document.body.classList.add('mobile-nav-visible');
    };

    toggle.addEventListener('click', () => {
        if (toggle.getAttribute('aria-expanded') === 'true') closeMenu();
        else openMenu();
    });
    backdrop.addEventListener('click', closeMenu);
    const searchResults = document.getElementById('search-results');
    document.addEventListener('pointerdown', event => {
        const target = event.target;
        if (!(target instanceof Node)) return;
        if (toggle.getAttribute('aria-expanded') === 'true' &&
            !nav.contains(target) && !toggle.contains(target)) closeMenu();
        if (!search.contains(target) && !searchResults?.contains(target)) {
            searchResults?.classList.add('hidden');
        }
    }, true);
    nav.addEventListener('click', event => {
        if (event.target instanceof Element && event.target.closest('a')) closeMenu();
    });
    searchResults?.addEventListener('click', event => {
        if (event.target instanceof Element && event.target.closest('[onclick]')) closeMenu();
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') {
            closeMenu();
            toggle.focus();
        }
    });
    window.addEventListener('resize', scheduleUpdate, { passive: true });
    if ('ResizeObserver' in window) {
        const resizeObserver = new ResizeObserver(scheduleUpdate);
        resizeObserver.observe(headerContent);
        resizeObserver.observe(brand);
        resizeObserver.observe(tools);
    }
    const navObserver = new MutationObserver(records => {
        if (records.some(record => record.target !== nav &&
            record.target instanceof Element && record.target.closest('a'))) {
            scheduleUpdate();
        }
    });
    navObserver.observe(nav, { attributes: true, childList: true, subtree: true, attributeFilter: ['class'] });
    document.fonts?.ready.then(scheduleUpdate);
    scheduleUpdate();
}

// Inicializace aplikace po načtení DOM
async function initApp() {
    if (appInitializationPromise) return appInitializationPromise;
    appInitializationPromise = initializeApp().finally(() => {
        appInitializationPromise = null;
        window.hideSplash?.();
    });
    return appInitializationPromise;
}

async function initializeApp() {
    window.__cvflStarted = true;
    // Zápasy se přesunuly na web rozhodčích; stará adresa na portálu přesměruje na stejnou cestu tam.
    if (isPortalSite() && /^\/zapasy(\/|$)/.test(window.location.pathname)) {
        window.location.replace(`https://rozhodci.cvfl.cz${window.location.pathname}${window.location.search}${window.location.hash}`);
        return;
    }
    const authGate = document.getElementById('auth-gate-overlay');
    const authError = document.getElementById('auth-gate-error');
    const loginLink = document.getElementById('discord-login-link');
    const retryButton = document.getElementById('auth-retry-button');
    const logoutButton = document.getElementById('discord-logout-button');
    const headerLogoutButton = document.getElementById('header-discord-logout-button');
    const authTitle = document.getElementById('auth-gate-title');
    const authMessage = document.getElementById('auth-gate-message');
    document.body.classList.add('auth-gated');
    if (isSectionSite()) {
        document.body.classList.add(isAdminSite() ? 'admin-site' : isKomiseSite() ? 'komise-site' : 'rozhodci-site');
        // Web rozhodčích má horní menu (Zápasy, Vedení) a přepínač účtu, ostatní admin/komise weby ne.
        // Web administrace má horní menu (Admin, Týmy), web rozhodčích má horní menu také.
        if (!isRozhodciSite() && !isAdminSite()) {
            document.getElementById('mobile-nav-toggle')?.classList.add('hidden');
            document.getElementById('mobile-nav-backdrop')?.classList.add('hidden');
            document.getElementById('nav-links')?.classList.add('hidden');
        }
        if (!isRozhodciSite()) {
            document.querySelector('#header-tools button[onclick="toggleRoleSelector()"]')?.classList.add('hidden');
            document.getElementById('role-dropdown')?.classList.add('hidden');
        }
        document.getElementById('header-search')?.classList.add('hidden');
        const brand = document.getElementById('header-brand');
        if (brand) {
            // Na admin/komise hostu logo vede zpět na hlavní portál (switchTab by na těchto hostech nic neudělal).
            brand.href = 'https://portal.cvfl.cz/';
            brand.removeAttribute('onclick');
        }
        // Na admin/komise hostu se v hlavičce místo loga portálu zobrazí logo dané sekce.
        const headerLogo = document.getElementById('header-logo');
        if (headerLogo) {
            headerLogo.src = isAdminSite() ? '/assets/cvfl-admin-logo.webp' : isKomiseSite() ? '/assets/cvfl-komise-logo.webp' : '/assets/cvfl-rozhodci-logo.png';
            headerLogo.alt = isAdminSite() ? 'CVFL Administrace' : isKomiseSite() ? 'CVFL Disciplinární komise' : 'CVFL Rozhodčí';
        }
        // Na portálu se záložka jmenuje Delegace, na webu rozhodčích Správa Rozhodčích.
        const refereesHeading = document.getElementById('referees-heading');
        if (isRozhodciSite() && refereesHeading) refereesHeading.textContent = 'Správa Rozhodčích';
        // Tlačítko PORTAL vedle odhlášení – návrat na portal.cvfl.cz.
        document.getElementById('header-portal-link')?.classList.replace('hidden', 'inline-flex');
        const footerBrand = document.getElementById('site-footer-brand');
        if (footerBrand) footerBrand.href = '/';
    } else if (isPortalSite()) {
        document.body.classList.add('portal-site');
        document.getElementById('tab-admin')?.remove();
        document.getElementById('tab-disciplinary')?.remove();
        document.getElementById('nav-matches')?.remove();
        document.getElementById('bottom-nav-matches')?.remove();
        // Týmy jsou na webu administrace; portál zobrazuje jen profil týmu na /tym/<id>, bez seznamu a nadpisu.
        document.getElementById('nav-teams')?.remove();
        document.getElementById('bottom-nav-teams')?.remove();
        document.getElementById('teams-selector')?.remove();
        document.getElementById('teams-page-heading')?.remove();
    }
    // Záložka Admin v horním menu patří jen na web administrace.
    if (!isAdminSite()) {
        document.getElementById('nav-admin')?.remove();
        document.getElementById('bottom-nav-admin')?.remove();
    }
    authGate.classList.remove('hidden');
    authError.classList.add('hidden');
    loginLink.classList.add('hidden');
    retryButton.classList.add('hidden');
    logoutButton.classList.add('hidden');
    authTitle.textContent = 'Ověřuji přihlášení';
    authMessage.textContent = 'Kontroluji bezpečné připojení k portálu.';
    loginLink.href = getLoginUrl();
    const authErrors = {
        invite_invalid: 'Odkaz na pozvánku není platný.',
        invite_expired: 'Tato pozvánka již není platná nebo už byla použita.',
        discord_already_registered: 'Tento Discord účet už je v portálu zaregistrován.',
        invite_required: 'Nový účet lze zaregistrovat pouze přes jednorázový odkaz od vedení ligy.',
        invite_roles_invalid: 'Pozvánka obsahuje neplatné role. Požádejte o nový odkaz.',
        access_revoked: 'Tomuto Discord účtu byl odebrán přístup.',
        discord_state: 'Ověření přihlášení se nezdařilo. Zkuste odkaz otevřít znovu.',
        discord_login: 'Přihlášení přes Discord se nezdařilo. Zkuste to znovu.'
    };
    const urlParams = new URLSearchParams(window.location.search);
    const authErrorCode = urlParams.get('authError');
    if (authErrorCode) {
        authError.textContent = authErrors[authErrorCode] || authErrors.discord_login;
        authError.classList.remove('hidden');
        if (['invite_invalid', 'invite_expired', 'discord_already_registered', 'invite_roles_invalid'].includes(authErrorCode)) {
            sessionStorage.removeItem('cvfl_invite_code');
        }
    }

    // --- OPRAVA PRO POZVÁNKY ---
    // Zjištění, zda je v URL kód pozvánky (?invite=...) a uložení do sessionStorage
    let inviteCode = urlParams.get('invite');
    if (inviteCode) {
        sessionStorage.setItem('cvfl_invite_code', inviteCode);
    } else {
        inviteCode = sessionStorage.getItem('cvfl_invite_code');
    }

    // Sestavení správného přihlašovacího odkazu včetně pozvánky, pokud existuje
    loginLink.href = getLoginUrl(inviteCode);
    // ---------------------------

    // Uložené přihlášení: portál se ukáže hned a ověří se až na pozadí.
    const cached = authErrorCode || inviteCode ? null : readCachedSession();
    if (cached && !getAccessDeniedMessage(cached.roles)) {
        state.currentUser = cached.user;
        state.availableRoles = cached.roles;
        if (loadCachedState() && isPathInLoadedData()) {
            logoutButton.classList.remove('hidden');
            headerLogoutButton.classList.remove('hidden');
            startPortal();
            void verifyCachedSession(cached);
            return;
        }
        state.currentUser = null;
        state.availableRoles = [];
    }

    // Když se server probouzí, nabídnout přihlášení dřív, než ověření doběhne.
    const slowTimer = setTimeout(() => {
        authMessage.textContent = 'Server se probouzí, může to chvíli trvat.';
        loginLink.classList.remove('hidden');
    }, 4000);
    let session;
    try {
        session = await loadDiscordSession();
    } catch (error) {
        authTitle.textContent = 'Portál je dočasně nedostupný';
        authMessage.textContent = 'Přihlášení zůstává zachováno. Zkuste se znovu připojit; není potřeba znovu ověřovat Discord.';
        authError.textContent = getFriendlyErrorMessage(error);
        authError.classList.remove('hidden');
        loginLink.classList.remove('hidden');
        retryButton.classList.remove('hidden');
        return;
    } finally {
        clearTimeout(slowTimer);
    }
    if (!session.authenticated) {
        clearStateCache();
        authTitle.textContent = 'Přihlášení do CVFL portálu';
        authMessage.textContent = 'Pro pokračování se přihlaste svým Discord účtem.';
        loginLink.classList.remove('hidden');
        return;
    }

    loginLink.classList.add('hidden');
    state.currentUser = session.user;
    state.availableRoles = session.roles;
    sessionStorage.removeItem('cvfl_invite_code');
    urlParams.delete('authError');
    urlParams.delete('invite');
    const remainingQuery = urlParams.toString();
    window.history.replaceState(
        window.history.state,
        '',
        `${window.location.pathname}${remainingQuery ? `?${remainingQuery}` : ''}${window.location.hash}`
    );
    logoutButton.classList.remove('hidden');
    headerLogoutButton.classList.remove('hidden');
    if (state.availableRoles.length === 0) {
        clearStateCache();
        authTitle.textContent = 'Přístup čeká na schválení';
        authMessage.textContent =
            `Účet ${session.user.username} (${session.user.discordId}) zatím nemá přidělenou žádnou roli. Požádejte vedení ligy o přístup.`;
        return;
    }
    const denied = getAccessDeniedMessage(state.availableRoles);
    if (denied) {
        clearStateCache();
        authTitle.textContent = 'Přístup odepřen';
        authMessage.textContent = denied;
        return;
    }

    authMessage.textContent = 'Načítám data portálu.';
    const connected = await loadInitialStateFromAPI();
    if (!connected) {
        authTitle.textContent = 'Portál je dočasně nedostupný';
        authMessage.textContent = 'Přihlášení zůstává zachováno, ale data portálu se nepodařilo načíst. Zkuste připojení znovu.';
        authError.textContent = 'Databázi se nepodařilo načíst.';
        authError.classList.remove('hidden');
        retryButton.classList.remove('hidden');
        return;
    }

    storeCachedSession(session.user, session.roles);
    startPortal();
}

// Proč tento web uživateli s danými rolemi nepatří (null = smí dovnitř).
function getAccessDeniedMessage(roles) {
    if (isAdminSite() && !roles.includes('Admin')) {
        return 'Portál administrace je dostupný pouze účtům s rolí Admin.';
    }
    if (isKomiseSite() && !roles.some(role => ['Admin', 'DK'].includes(role))) {
        return 'Disciplinární komise je dostupná pouze členům komise a vedení ligy.';
    }
    if (isRozhodciSite() && !roles.some(role => ['Admin', 'Referee_Manager', 'DK', 'Delegate', 'Referee'].includes(role))) {
        return 'Web rozhodčích je dostupný pouze vedení ligy, vedení rozhodčích, disciplinární komisi, delegátům a rozhodčím.';
    }
    return null;
}

// Odkaz na zápas, hráče nebo tým novější než uložená data musí počkat na server.
function isPathInLoadedData() {
    const path = window.location.pathname;
    const matchId = getMatchIdFromPath(path);
    const playerId = getPlayerIdFromPath(path);
    const teamId = /^\/tym\/(\d+)/.exec(path)?.[1];
    return (matchId === null || matchesData.some(match => match.id === matchId)) &&
        (playerId === null || playersData.some(player => player.id === playerId)) &&
        (!teamId || teamsData.some(team => team.id === Number(teamId)));
}

async function verifyCachedSession(cached) {
    let session;
    try {
        session = await loadDiscordSession();
    } catch {
        lastSyncAt = 0;
        showToast('Server neodpovídá, zobrazuji naposledy uložená data.', true);
        return;
    }
    if (!session.authenticated) {
        handleSessionRevoked();
        return;
    }
    const rolesKey = roles => [...roles].sort().join();
    if (session.user.discordId !== cached.user.discordId || rolesKey(session.roles) !== rolesKey(cached.roles)) {
        // Jiný účet nebo jiná práva: začít znovu bez uložených dat.
        clearStateCache();
        window.location.reload();
        return;
    }
    state.currentUser = session.user;
    storeCachedSession(session.user, session.roles);
    lastSyncAt = 0;
    await syncPortalStateNow();
}

function startPortal() {
    const authGate = document.getElementById('auth-gate-overlay');
    authGate.classList.add('hidden');
    document.body.classList.remove('auth-gated');
    const fallbackRole = isKomiseSite() ? 'DK'
        : isRozhodciSite() ? ['Referee_Manager', 'DK', 'Delegate', 'Referee'].find(role => state.availableRoles.includes(role))
        : state.availableRoles[0];
    const preferredRole = state.availableRoles.includes('Admin') ? 'Admin' : fallbackRole;
    if (preferredRole.startsWith('Team_Manager_')) {
        setUserRole('Team_Manager', Number(preferredRole.slice('Team_Manager_'.length)), { silent: true, skipTabSwitch: true });
    } else {
        setUserRole(preferredRole, null, { silent: true, skipTabSwitch: true });
    }
    renderTeamManagersDropdown();
    setupSectionNavigation();
    applyRBACPermissions();
    applyMaintenanceVisibility();
    const delegateReview = /\/hodnoceni-delegata\/?$/.test(window.location.pathname);
    const directPlayerId = getPlayerIdFromPath(window.location.pathname);
    const directRefereeId = getRefereeIdFromPath(window.location.pathname);
    const directSummaryId = getMatchSummaryIdFromPath(window.location.pathname);
    const playerStatsPage = window.location.pathname === '/statistiky-hracu';
    const matchId = isAdminSite() || isKomiseSite() ? null : getMatchIdFromPath(window.location.pathname);
    if (matchId !== null) {
        const matchPath = window.location.pathname;
        switchTab('matches', { updateHistory: false });
        if (window.location.pathname !== matchPath) {
            window.history.replaceState(window.history.state, '', matchPath);
        }
        openMatchProtocol(matchId, { updateHistory: false });
        if (delegateReview) {
            openDelegateComingSoon(matchId, { updateHistory: false });
        } else {
            const fisTab = getFISTabFromPath(window.location.pathname);
            if (fisTab) switchFISTab(fisTab, { updateHistory: false });
        }
    } else {
        switchTab(getTabFromPath(window.location.pathname), { updateHistory: false });
        if (playerStatsPage && !isSectionSite()) {
            window.history.replaceState({ cvflPlayerStats: true, cvflDirectStatsEntry: true }, '', '/statistiky-hracu');
            window.openStatsModal('goals', { updateHistory: false });
        }
    }
    if (directPlayerId !== null && !isSectionSite() && matchId === null) {
        switchTab('teams', { updateHistory: false });
        if (!openPlayerCard(directPlayerId, { updateHistory: false })) {
            window.history.replaceState(null, '', '/tymy');
        }
    }
    if (directRefereeId !== null && !isAdminSite() && !isKomiseSite()) {
        window.history.replaceState(null, '', `/referee/${directRefereeId}`);
        void openRefereePage(directRefereeId, { updateHistory: false });
    }
    if (directSummaryId !== null && !isAdminSite() && !isKomiseSite()) {
        void openMatchPage(directSummaryId, { updateHistory: false });
    }
    renderDashboard();
    updateAdminStats();
    // Po načtení dat doplní do titulku jméno hráče nebo týmy zápasu.
    updatePageTitle();
    startSessionMonitor();
}

if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', () => {
        setupResponsiveNavigation();
        initApp();
    });
} else {
    setupResponsiveNavigation();
    initApp();
}
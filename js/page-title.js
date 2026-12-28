/**
 * CVFL Portál - Titulek záložky prohlížeče podle aktuální adresy
 */

import { matchesData, playersData, teamsData } from './state.js';
import { getTeamShortName } from './team-logo.js';

const SITE_NAME = 'CVFL Portal';

const pageNames = {
    '/souteze': 'Soutěže',
    '/zapasy': 'Zápasy',
    '/tymy': 'Týmy',
    '/rozhodci': 'Rozhodčí',
    '/komise': 'Disciplinárka',
    '/admin': 'Administrace',
    '/statistiky-hracu': 'Statistiky hráčů'
};

function getPageName(pathname) {
    const path = pathname.replace(/\/+$/, '') || '/';

    const playerId = path.match(/^\/player\/(\d+)$/)?.[1];
    if (playerId) {
        return playersData.find(p => String(p.id) === playerId)?.robloxNick || 'Hráč';
    }

    const [, matchId, subPage] = path.match(/^\/zapasy\/(\d+)(?:\/([^/]+))?$/) || [];
    if (matchId) {
        if (subPage === 'hodnoceni-delegata') return 'Hodnocení delegáta';
        const match = matchesData.find(m => String(m.id) === matchId);
        const home = getTeamShortName(teamsData.find(t => t.id === match?.homeTeamId));
        const away = getTeamShortName(teamsData.find(t => t.id === match?.awayTeamId));
        return home && away ? `${home} – ${away}` : 'Zápis o utkání';
    }

    return pageNames[path] || null;
}

export function updatePageTitle() {
    const hostname = window.location.hostname.toLowerCase();
    if (hostname === 'admin.cvfl.cz') {
        document.title = 'CVFL Admin';
    } else if (hostname === 'komise.cvfl.cz') {
        document.title = 'CVFL Komise';
    } else {
        const pageName = getPageName(window.location.pathname);
        document.title = pageName ? `${pageName} | ${SITE_NAME}` : SITE_NAME;
    }
}

// Adresa se mění na mnoha místech, proto se titulek přepočítá po každé změně historie.
['pushState', 'replaceState'].forEach(method => {
    const original = window.history[method].bind(window.history);
    window.history[method] = (...args) => {
        original(...args);
        updatePageTitle();
    };
});
window.addEventListener('popstate', updatePageTitle);
updatePageTitle();

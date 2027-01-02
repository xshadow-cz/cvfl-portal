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
    '/muj-klub': 'Můj klub',
    '/kariera': 'Kariéra',
    '/oceneni': 'Ocenění',
    '/obchod': 'Obchod',
    '/delegace': 'Delegace',
    '/rozhodci': 'Delegace',
    '/komise': 'Disciplinárka',
    '/admin': 'Administrace',
    '/majitele': 'Majitelé',
    '/dresy': 'Dresy',
    '/finance': 'Finance',
    '/statistiky-hracu': 'Statistiky hráčů'
};

const competitionNames = {
    'cvfl-1-liga': 'CVFL 1. Liga',
    'cvfl-2-liga': 'CVFL 2. Liga',
    'skupina-o-titul': 'Skupina o titul',
    'skupina-o-udrzeni': 'Skupina o udržení',
    'baraz-o-1-ligu': 'Baráž o 1. Ligu',
    'mol-cup': 'MOL Cup'
};

function getPageName(pathname) {
    const path = pathname.replace(/\/+$/, '') || '/';

    const competitionSlug = path.match(/^\/souteze\/([^/]+)$/)?.[1];
    if (competitionSlug) return competitionNames[competitionSlug] || 'Soutěže';

    const playerId = path.match(/^\/player\/(\d+)$/)?.[1];
    if (playerId) {
        return playersData.find(p => String(p.id) === playerId)?.robloxNick || 'Hráč';
    }

    if (/^\/referee\/\d+$/.test(path)) return window.history.state?.cvflRefereeName || 'Rozhodčí';

    const teamId = path.match(/^\/tym\/(\d+)$/)?.[1];
    if (teamId) {
        const team = teamsData.find(t => String(t.id) === teamId);
        return team ? getTeamShortName(team) : 'Tým';
    }

    const [, section, matchId, subPage] = path.match(/^\/(zapasy|muj-klub\/zapis|utkani)\/(\d+)(?:\/([^/]+))?$/) || [];
    if (matchId) {
        if (subPage === 'hodnoceni-delegata') return 'Hodnocení delegáta';
        const match = matchesData.find(m => String(m.id) === matchId);
        const home = getTeamShortName(teamsData.find(t => t.id === match?.homeTeamId));
        const away = getTeamShortName(teamsData.find(t => t.id === match?.awayTeamId));
        return home && away ? `${home} – ${away}` : section === 'utkani' ? 'Souhrn utkání' : 'Zápis o utkání';
    }

    return pageNames[path] || null;
}

export function updatePageTitle() {
    const hostname = window.location.hostname.toLowerCase();
    if (hostname === 'admin.cvfl.cz') {
        document.title = 'CVFL Admin';
    } else if (hostname === 'komise.cvfl.cz') {
        document.title = 'CVFL Komise';
    } else if (hostname === 'rozhodci.cvfl.cz') {
        document.title = 'CVFL Rozhodčí';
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

/**
 * CVFL Portál - Kontumace, Odložení a Přeložení Utkání
 */

import { teamsData, matchesData } from './state.js';
import { openModal, closeSpecificModal, showToast, openConfirmModal } from './ui.js';
import { logDKAction } from './disciplinary.js';
import { renderMatches } from './matches.js';
import { renderDashboard } from './dashboard.js';
import { renderCompetitions } from './competitions.js';
import { renderTeams } from './teams.js';
import { apiForfeitMatch, apiCancelMatchForfeit, apiSaveMatch } from './api.js';
import { getTeamShortName, escapeTeamName } from './team-logo.js';
import { getRoundFilterOptions, matchesRoundFilter } from './match-rounds.js';

function getRoundOptions(comp) {
    return getRoundFilterOptions(comp, { includeAll: false })
        .map(option => `<option value="${escapeTeamName(option.value)}">${escapeTeamName(option.label)}</option>`)
        .join('');
}

function matchesForRound(comp, round) {
    return matchesData.filter(match =>
        match.competition === comp && matchesRoundFilter(match, round)
    );
}

export function openForfeitModal() {
    onForfeitCompChange();
    openModal('modal-forfeit');
}

export function onForfeitCompChange() {
    const compEl = document.getElementById('forfeit-comp-select');
    if (!compEl) return;
    const comp = compEl.value;
    const roundSelect = document.getElementById('forfeit-round-select');

    roundSelect.innerHTML = getRoundOptions(comp);
    onForfeitRoundChange();
}

export function onForfeitRoundChange() {
    const comp = document.getElementById('forfeit-comp-select').value;
    const roundVal = document.getElementById('forfeit-round-select').value;
    const matchSelect = document.getElementById('forfeit-match-select');

    const filtered = matchesForRound(comp, roundVal).filter(match => !match.isForfeited);

    if (filtered.length === 0) {
        matchSelect.innerHTML = `<option value="">Žádné zápasy pro toto kolo</option>`;
    } else {
        matchSelect.innerHTML = filtered.map(m => {
            const home = teamsData.find(t => t.id === m.homeTeamId);
            const away = teamsData.find(t => t.id === m.awayTeamId);
            return `<option value="${m.id}">${escapeTeamName(getTeamShortName(home))} vs ${escapeTeamName(getTeamShortName(away))}</option>`;
        }).join('');
    }
    updateForfeitTeamsOptions();
}

export function updateForfeitTeamsOptions() {
    const selectEl = document.getElementById('forfeit-match-select');
    if (!selectEl) return;
    const matchId = parseInt(selectEl.value);
    const winnerSelect = document.getElementById('forfeit-winner-team');

    const match = matchesData.find(m => m.id === matchId);
    if (match) {
        const home = teamsData.find(t => t.id === match.homeTeamId);
        const away = teamsData.find(t => t.id === match.awayTeamId);

        winnerSelect.innerHTML = `
            <option value="home">${escapeTeamName(getTeamShortName(home) || 'Domácí')}</option>
            <option value="away">${escapeTeamName(getTeamShortName(away) || 'Hosté')}</option>
        `;
    } else {
        winnerSelect.innerHTML = `<option value="">Vyberte zápas</option>`;
    }
}

export async function executeForfeit() {
    const matchId = Number(document.getElementById('forfeit-match-select').value);
    const winner = document.getElementById('forfeit-winner-team').value;
    const reason = document.getElementById('forfeit-reason-input').value.trim();

    if (!Number.isSafeInteger(matchId) || matchId < 1 || !['home', 'away'].includes(winner)) {
        showToast('Vyberte platný zápas a vítězný tým.', true);
        return;
    }
    if (!reason) {
        showToast("Pro kontumaci zápasu musíte zadat odůvodnění!", true);
        return;
    }

    const match = matchesData.find(m => m.id === matchId);
    if (!match) {
        showToast('Vybraný zápas už není dostupný.', true);
        return;
    }

    let result;
    try {
        result = await apiForfeitMatch(matchId, winner, reason);
    } catch (error) {
        showToast(`Kontumaci se nepodařilo uložit: ${error.message}`, true);
        return;
    }
    Object.assign(match, result.match);
    logDKAction("KONTUMACE_UTKÁNÍ", `Zápas #${matchId}`, `Kontumováno (3:0 pro ${winner === 'home' ? 'domácí' : 'hosty'}). Zápis byl automaticky uzamčen. Důvod: ${reason}`);
    showToast("Utkání úspěšně skontumováno (3:0); soupiska a statistiky zůstaly zachovány.");
    closeSpecificModal('modal-forfeit');
    renderMatches();
    renderDashboard();
    renderCompetitions();
    renderTeams();
}

export function cancelForfeitWithConfirm(matchId) {
    const match = matchesData.find(m => m.id === matchId);
    if (!match) return;

    const home = teamsData.find(t => t.id === match.homeTeamId);
    const away = teamsData.find(t => t.id === match.awayTeamId);
    const matchName = `${getTeamShortName(home)} vs ${getTeamShortName(away)}`;

    openConfirmModal("Zrušit Kontumaci Utkání?", `Opravdu chcete zrušit kontumaci utkání ${escapeTeamName(matchName)} a obnovit původní výsledek?`, async (reason) => {
        let result;
        try {
            result = await apiCancelMatchForfeit(matchId);
        } catch (error) {
            showToast(`Kontumaci se nepodařilo zrušit: ${error.message}`, true);
            return;
        }
        Object.assign(match, result.match);
        logDKAction("ZRUŠENÍ_KONTUMACE", matchName, `Kontumace utkání byla zrušena. Důvod: ${reason}`);
        showToast(`Kontumace utkání ${matchName} byla zrušena a původní výsledek obnoven.`);
        renderMatches();
        renderDashboard();
        renderCompetitions();
        renderTeams();
    }, true);
}

export function openPostponeModal() {
    onPostponeCompChange();
    openModal('modal-postpone');
}

export function onPostponeCompChange() {
    const compEl = document.getElementById('postpone-comp-select');
    if (!compEl) return;
    const comp = compEl.value;
    const roundSelect = document.getElementById('postpone-round-select');

    roundSelect.innerHTML = getRoundOptions(comp);
    onPostponeRoundChange();
}

export function onPostponeRoundChange() {
    const comp = document.getElementById('postpone-comp-select').value;
    const roundVal = document.getElementById('postpone-round-select').value;
    const matchSelect = document.getElementById('postpone-match-select');

    const filtered = matchesForRound(comp, roundVal);

    if (filtered.length === 0) {
        matchSelect.innerHTML = `<option value="">Žádné zápasy pro toto kolo</option>`;
    } else {
        matchSelect.innerHTML = filtered.map(m => {
            const home = teamsData.find(t => t.id === m.homeTeamId);
            const away = teamsData.find(t => t.id === m.awayTeamId);
            return `<option value="${m.id}">${escapeTeamName(getTeamShortName(home))} vs ${escapeTeamName(getTeamShortName(away))}</option>`;
        }).join('');
    }
}

export function executePostpone() {
    const matchId = parseInt(document.getElementById('postpone-match-select').value);
    const reason = document.getElementById('postpone-reason-input').value.trim();

    if (!reason) {
        showToast("Pro odložení zápasu musíte zadat odůvodnění!", true);
        return;
    }

    const match = matchesData.find(m => m.id === matchId);

    if (match) {
        match.status = 'Postponed';
        match.matchDate = 'TBA';

        logDKAction("ODLOŽENÍ_UTKÁNÍ", `Zápas #${matchId}`, `Utkání odloženo. Důvod: ${reason}`);
        showToast("Utkání bylo úspěšně odloženo.");
        closeSpecificModal('modal-postpone');
        renderMatches();
        renderDashboard();
    }
}

export function openRescheduleModal() {
    onRescheduleCompChange();
    openModal('modal-reschedule');
}

export function onRescheduleCompChange() {
    const compEl = document.getElementById('reschedule-comp-select');
    if (!compEl) return;
    const comp = compEl.value;
    const roundSelect = document.getElementById('reschedule-round-select');

    roundSelect.innerHTML = getRoundOptions(comp);
    onRescheduleRoundChange();
}

export function onRescheduleRoundChange() {
    const comp = document.getElementById('reschedule-comp-select').value;
    const roundVal = document.getElementById('reschedule-round-select').value;
    const matchSelect = document.getElementById('reschedule-match-select');

    const filtered = matchesForRound(comp, roundVal);

    if (filtered.length === 0) {
        matchSelect.innerHTML = `<option value="">Žádné zápasy pro toto kolo</option>`;
    } else {
        matchSelect.innerHTML = filtered.map(m => {
            const home = teamsData.find(t => t.id === m.homeTeamId);
            const away = teamsData.find(t => t.id === m.awayTeamId);
            return `<option value="${m.id}">${escapeTeamName(getTeamShortName(home))} vs ${escapeTeamName(getTeamShortName(away))}</option>`;
        }).join('');
    }
}

export async function executeReschedule() {
    const matchId = Number(document.getElementById('reschedule-match-select').value);
    const newDateVal = document.getElementById('reschedule-new-date-input').value;
    const reason = document.getElementById('reschedule-reason-input').value.trim();

    if (!Number.isSafeInteger(matchId) || matchId < 1) {
        showToast('Vyberte platný zápas.', true);
        return;
    }

    if (!newDateVal) {
        showToast("Musíte vybrat nové datum a čas konání utkání!", true);
        return;
    }

    if (!reason) {
        showToast("Pro přeložení zápasu musíte zadat odůvodnění!", true);
        return;
    }

    const match = matchesData.find(m => m.id === matchId);

    if (!match) {
        showToast('Vybraný zápas už není dostupný.', true);
        return;
    }

    const updatedMatch = { ...match, status: 'Scheduled', matchDate: newDateVal };
    try {
        await apiSaveMatch(updatedMatch);
    } catch (error) {
        showToast(`Zápas se nepodařilo přeložit: ${error.message}`, true);
        return;
    }

    Object.assign(match, updatedMatch);
    const formattedDate = new Date(newDateVal).toLocaleString('cs-CZ');
    logDKAction("PŘELOŽENÍ_UTKÁNÍ", `Zápas #${matchId}`, `Utkání přeloženo na ${formattedDate}. Důvod: ${reason}`);
    showToast(`Utkání bylo úspěšně přeloženo na ${formattedDate}.`);
    closeSpecificModal('modal-reschedule');
    renderMatches();
    renderDashboard();
}

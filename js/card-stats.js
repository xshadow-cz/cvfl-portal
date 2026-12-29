/**
 * CVFL Portál - Přepočet karet pro statistiky
 * Zrcadlí normalizeCardEvents v server.js.
 */

// Druhá žlutá karta se ve statistikách počítá jen jako červená a žluté karty téhož hráče
// v daném zápase se ruší. V zápisu zůstávají beze změny.
export function normalizeCardEvents(events) {
    const list = Array.isArray(events) ? events : [];
    const secondYellowPlayers = new Set(list
        .filter(event => event.type === 'Second_Yellow_Card' && event.targetType !== 'staff' && event.playerId)
        .map(event => Number(event.playerId)));
    return list
        .filter(event => !(event.type === 'Yellow_Card' && event.targetType !== 'staff' && secondYellowPlayers.has(Number(event.playerId))))
        .map(event => event.type === 'Second_Yellow_Card' ? { ...event, type: 'Red_Card' } : event);
}

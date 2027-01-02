/**
 * CVFL Portál - Aplikační Stav a Data
 */

export const state = {
    availableRoles: [],
    currentUser: null,
    activeTab: 'dashboard',
    activeCompTab: 'liga1',
    competitionView: 'overview', // 'overview' = přehled soutěží, 'detail' = jedna soutěž
    activeTeamId: 1,
    isMaintenanceMode: false,
    maintenanceMode: false,
    maintenanceNotice: '',
    playerSyncEnabled: false,
    roleCheck: null,
    managerRequests: [],
    blacklist: [],
    kits: [],
    finance: [],
    refereeRoleCheck: null,
    refereeCount: 0,
    competitionVisibility: {
        nadstavba: false,
        baraz: false,
        molcup: false
    },
    unsavedChangesGuard: false,
    activeSlotMatchId: null,
    activeSlotRole: null,
    activeStaffTeamSide: 'home',
    activeRosterMatchId: null,
    activeRosterSide: 'home',
    activeFISTab: 'sestavy',
    pendingConfirmCallback: null
};

export const teamsData = [];

export const playersData = [];

export const trainersData = [];

export const refereesData = [];

export const suspensionsData = [];

export const matchesData = [];

export const stadiumsData = [];

export const refereeAssignmentsData = [];

// Oprávnění všech přidělených rolí se sčítají, mezi rolemi se nepřepíná.
// Smějí upravit každý zápas; rozhodčí a delegát jen ten, na který jsou nominovaní.
export const MATCH_EDITOR_ROLES = ['Admin', 'DK', 'Referee_Manager'];
export const hasRole = (...roles) => roles.some(role => state.availableRoles.includes(role));
export const getManagedTeamIds = () => state.availableRoles
    .filter(role => role.startsWith('Team_Manager_'))
    .map(role => Number(role.slice('Team_Manager_'.length)));

const ownName = () => String(state.currentUser?.robloxUsername || '').trim().toLowerCase();
const isOwnName = name => Boolean(name) && String(name).trim().toLowerCase() === ownName();

export const isNominatedReferee = match => hasRole('Referee') && [match.referee, match.fourthRef, match.var].some(isOwnName);
export const isNominatedDelegate = match => hasRole('Delegate') && isOwnName(match.delegate);
export const isNominated = match => isNominatedReferee(match) || isNominatedDelegate(match);

export const canEditMatch = match => hasRole(...MATCH_EDITOR_ROLES) || isNominatedReferee(match);
// Uzamknout a potvrdit připravenost smí nominovaný rozhodčí a vedení.
export const canOfficiate = match => hasRole('Admin', 'Referee_Manager') || isNominatedReferee(match);
export const canEditTeam = (match, teamId) => canEditMatch(match) || getManagedTeamIds().includes(Number(teamId));

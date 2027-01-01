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
export const MATCH_EDITOR_ROLES = ['Admin', 'DK', 'Referee_Manager', 'Referee'];
export const hasRole = (...roles) => roles.some(role => state.availableRoles.includes(role));
export const getManagedTeamIds = () => state.availableRoles
    .filter(role => role.startsWith('Team_Manager_'))
    .map(role => Number(role.slice('Team_Manager_'.length)));
export const canEditTeam = teamId => hasRole(...MATCH_EDITOR_ROLES) || getManagedTeamIds().includes(Number(teamId));

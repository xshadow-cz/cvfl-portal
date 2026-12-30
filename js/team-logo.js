export function getTeamLogoMarkup(team, className = 'h-6 w-6') {
    if (!team?.logo) return '';
    return `<img src="${team.logo}" alt="" class="inline-block ${className} shrink-0 object-contain align-middle">`;
}

export function getTeamShortName(team) {
    if (!team) return '';
    const shortName = String(team.shortName || '').trim();
    return shortName || String(team.name || '').trim();
}

export function getTeamColor(team) {
    const color = String(team?.color || '').trim();
    return /^#[0-9a-f]{6}$/i.test(color) ? color.toUpperCase() : '#13236B';
}

export function getTeamNameMarkup(team, {
    logoClassName = 'h-6 w-6',
    className = '',
    textClassName = '',
    useShortName = false,
    fitShortName = false
} = {}) {
    if (!team) return '';
    const displayName = useShortName ? getTeamShortName(team) : (team.name || '');
    // fitShortName: názvy se podle šířky přepínají na zkratku a pak na samotné logo (viz fitStandingsTeamNames)
    const fitAttributes = fitShortName
        ? ` data-team-full="${escapeTeamName(team.name)}" data-team-short="${escapeTeamName(getTeamShortName(team))}"`
        : '';
    return `<span class="inline-flex min-w-0 max-w-full flex-nowrap items-center gap-2 whitespace-nowrap ${className}">
        ${getTeamLogoMarkup(team, logoClassName)}
        <span class="min-w-0 truncate ${textClassName}" title="${escapeTeamName(team.name)}"${fitAttributes}>${escapeTeamName(displayName)}</span>
    </span>`;
}

export function getTeamProfileLinkMarkup(team, options = {}) {
    if (!team) return '';
    const { linkClassName = '', ...nameOptions } = options;
    return `<a href="/tymy" onclick="event.preventDefault(); if (switchTab('teams')) selectTeam(${Number(team.id)});" aria-label="Otevřít profil týmu ${escapeTeamName(team.name)}" title="${escapeTeamName(team.name)}" class="inline-flex min-w-0 max-w-full items-center no-underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#aefb12] ${linkClassName}">
        ${getTeamNameMarkup(team, nameOptions)}
    </a>`;
}

export function escapeTeamName(name) {
    return String(name || '').replace(/[&<>"']/g, char => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[char]);
}

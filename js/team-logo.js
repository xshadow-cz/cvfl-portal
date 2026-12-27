export function getTeamLogoMarkup(team, className = 'h-6 w-6') {
    if (!team?.logo) return '';
    return `<img src="${team.logo}" alt="" class="inline-block ${className} shrink-0 rounded-md object-contain align-middle">`;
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

export function getContrastTextColor(color) {
    const channels = color.slice(1).match(/.{2}/g)?.map(channel => Number.parseInt(channel, 16) / 255);
    if (!channels || channels.length !== 3 || channels.some(channel => !Number.isFinite(channel))) return '#FFFFFF';
    const luminance = channels
        .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
        .reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
    return luminance > 0.179 ? '#000000' : '#FFFFFF';
}

export function getTeamNameMarkup(team, {
    logoClassName = 'h-6 w-6',
    className = '',
    textClassName = '',
    useShortName = false
} = {}) {
    if (!team) return '';
    const displayName = useShortName ? getTeamShortName(team) : (team.name || '');
    return `<span class="inline-flex min-w-0 max-w-full flex-nowrap items-center gap-2 whitespace-nowrap ${className}">
        ${getTeamLogoMarkup(team, logoClassName)}
        <span class="min-w-0 truncate ${textClassName}" title="${escapeTeamName(team.name)}">${escapeTeamName(displayName)}</span>
    </span>`;
}

export function getTeamProfileLinkMarkup(team, options = {}) {
    if (!team) return '';
    const { linkClassName = '', ...nameOptions } = options;
    return `<a href="/tymy" onclick="event.preventDefault(); if (switchTab('teams')) selectTeam(${Number(team.id)});" aria-label="Otevřít profil týmu ${escapeTeamName(team.name)}" title="${escapeTeamName(team.name)}" class="inline-flex min-w-0 max-w-full items-center no-underline hover:no-underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#aefb12] ${linkClassName}">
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

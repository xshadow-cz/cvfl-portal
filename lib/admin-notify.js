/**
 * Upozornění pro vedení ligy: bot portálu napíše do kanálu, co je potřeba udělat, a přidá odkaz.
 * Bez DISCORD_BOT_TOKEN se nic neposílá.
 */

const { createDiscordClubs } = require('./discord-clubs');

const LINKS = {
    managers: ['https://admin.cvfl.cz/majitele', 'Otevřít Majitele'],
    kits: ['https://admin.cvfl.cz/dresy', 'Otevřít Dresy'],
    referees: ['https://rozhodci.cvfl.cz/sprava', 'Otevřít Správu rozhodčích']
};

function createAdminNotifier(env = process.env) {
    const clubs = createDiscordClubs(env);
    const channelId = env.ADMIN_CHANNEL_ID || '1588895380651638926';

    // Na odeslání se nečeká; chybu jen zapíše sendEmbed, akce na portálu tím nespadne.
    return (area, title, todo) => {
        const [url, label] = LINKS[area];
        let text = `**Co je potřeba udělat:** ${todo}`;
        if (text.length > 3900) text = `${text.slice(0, 3900)}…`;
        void clubs.sendEmbed(channelId, {
            title: `🔔 ${title}`,
            url,
            description: `${text}\n\n**[${label}](${url})**`,
            color: 0xf1c40f
        });
    };
}

module.exports = { createAdminNotifier };

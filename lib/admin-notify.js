/**
 * Upozornění pro vedení ligy: bot portálu napíše do kanálu, co je potřeba udělat, a přidá odkaz.
 * Až je věc vyřízená, stejnou zprávu přepíše na vyřešenou. Otevřené zprávy si pamatuje
 * v site_settings.admin_notices. Bez DISCORD_BOT_TOKEN se nic neposílá.
 */

const { createDiscordClubs } = require('./discord-clubs');

const LINKS = {
    managers: ['https://admin.cvfl.cz/majitele', 'Otevřít Majitele'],
    kits: ['https://admin.cvfl.cz/dresy', 'Otevřít Dresy'],
    referees: ['https://rozhodci.cvfl.cz/sprava', 'Otevřít Správu rozhodčích']
};
const SETTING = 'admin_notices';

const shorten = text => (text.length > 3500 ? `${text.slice(0, 3500)}…` : text);

function openEmbed({ area, title, todo }) {
    const [url, label] = LINKS[area];
    return {
        title: `🔔 ${title}`,
        url,
        description: `**Co je potřeba udělat:** ${shorten(todo)}\n\n**[${label}](${url})**`,
        color: 0xf1c40f
    };
}

const doneEmbed = ({ area, title, todo }, outcome) => ({
    title: `✅ Vyřešeno: ${title}`,
    url: LINKS[area][0],
    description: `~~${shorten(todo)}~~\n\n**${outcome}**`,
    color: 0x2ecc71,
    timestamp: new Date().toISOString()
});

function createAdminNotifier({ dbRun, loadRows, env = process.env }) {
    const clubs = createDiscordClubs(env);
    const channelId = env.ADMIN_CHANNEL_ID || '1588895380651638926';

    // Po jedné a na pozadí: vyřešení nesmí předběhnout odeslání a akce na portálu na Discord nečeká.
    let queue = Promise.resolve();
    const enqueue = task => {
        queue = queue.then(task).catch(error => console.error('[CVFL Upozornění] Zprávu se nepodařilo zpracovat:', error.message));
    };

    const load = async () => JSON.parse((await loadRows('settingsRaw')).find(row => row.key === SETTING)?.value || '{}');
    const save = notices => dbRun(
        'INSERT INTO site_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value',
        [SETTING, JSON.stringify(notices)]
    );

    async function send(notices, key, notice) {
        const messageId = await clubs.sendEmbed(channelId, openEmbed(notice));
        if (!messageId) return;
        notices[key] = { ...notice, messageId };
        await save(notices);
    }

    // Přepíše zprávu na vyřešenou. Když to nejde, zůstane otevřená a zkusí se to příště.
    async function close(notices, key, outcome) {
        const notice = notices[key];
        if (!notice || !await clubs.editEmbed(channelId, notice.messageId, doneEmbed(notice, outcome))) return;
        delete notices[key];
        await save(notices);
    }

    return {
        // Nová věc k vyřízení = nová zpráva; starší se stejným klíčem se uzavře.
        post: (key, area, title, todo) => enqueue(async () => {
            const notices = await load();
            await close(notices, key, 'Nahrazeno novějším upozorněním.');
            await send(notices, key, { area, title, todo });
        }),
        // Trvající stav (kontrola rolí): otevřená zpráva se jen upraví. onlyOpen novou nezakládá.
        update: (key, area, title, todo, { onlyOpen = false } = {}) => enqueue(async () => {
            const notices = await load();
            const open = notices[key];
            if (!open) {
                if (!onlyOpen) await send(notices, key, { area, title, todo });
                return;
            }
            if (open.title === title && open.todo === todo) return;
            const notice = { area, title, todo, messageId: open.messageId };
            if (!await clubs.editEmbed(channelId, open.messageId, openEmbed(notice))) return;
            notices[key] = notice;
            await save(notices);
        }),
        resolve: (key, outcome) => enqueue(async () => close(await load(), key, outcome))
    };
}

module.exports = { createAdminNotifier };

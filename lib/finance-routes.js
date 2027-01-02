/**
 * Rozpočty klubů: každá změna je záznam v budget_transactions. Zůstatek je jejich součet,
 * sezónní bilance součet změn od posledního vynulování (bez počátečního stavu).
 */

const { ClubError } = require('./discord-clubs');

const MAX_AMOUNT = 10_000_000;
const HISTORY_LIMIT = 100;
const SEEDED_KEY = 'finance_seeded';

// Jednorázové převzetí stavu z bota Player Management: [tým, zůstatek, bilance sezóny].
const SEED = [
    ['1.FC Slovácko', 37200, 31200],
    ['AC Sparta Praha', 7500, -5000],
    ['Bohemians Praha 1905', -14500, -64500],
    ['FC Baník Ostrava', 19500, 5500],
    ['FC Hradec Králové', 10000, 0],
    ['FC Sellier & Bellot Vlašim', 30000, 30000],
    ['FC Silon Táborsko', 9500, 9500],
    ['FC Slovan Liberec', 73500, 99000],
    ['FC Viktoria Plzeň', 15400, -57500],
    ['FC Zbrojovka Brno', 12067, -41933],
    ['FK Baník Most 1909', 17800, -28500],
    ['FK Dukla Praha', 39500, 16500],
    ['FK Mladá Boleslav', 10000, -12000],
    ['FK Viagem Ústí nad Labem', 0, 0],
    ['MFK Vyškov', 10200, 0],
    ['SK Artis Brno', 76400, 11000],
    ['SK Hanácká Slavia Kroměříž', 20500, -6000],
    ['SK Kladno', 22500, 22500],
    ['SK Sigma Olomouc', 105633, 78933],
    ['SK Slavia Praha', 8500, 1500]
];

const nameKey = value => String(value || '').trim().toLowerCase();

const INSERT = 'INSERT INTO budget_transactions (team_id, type, amount, reason, actor, created_at) VALUES (?, ?, ?, ?, ?, ?)';

function createFinanceFeature({ dbRun, dbGet, loadRows, withDatabaseTransaction }) {
    const add = (teamId, type, amount, reason, actor, client) =>
        dbRun(INSERT, [teamId, type, amount, reason, actor, new Date().toISOString()], client);

    async function seed() {
        if (await dbGet('SELECT value FROM site_settings WHERE key = ?', [SEEDED_KEY])) return;
        const teams = await loadRows('teamsRaw');
        if (!teams.length) return;
        const byName = new Map(teams.map(team => [nameKey(team.name), team.id]));
        const missing = SEED.filter(([name]) => !byName.has(nameKey(name))).map(([name]) => name);
        // Žádný shodný název (třeba testovací databáze): nic se nezapíše a zkusí se to příště.
        if (missing.length === SEED.length) return;
        await withDatabaseTransaction(async client => {
            for (const [name, balance, net] of SEED) {
                const teamId = byName.get(nameKey(name));
                if (!teamId) continue;
                await add(teamId, 'opening', balance - net, 'Počáteční stav', 'Systém', client);
                if (net) await add(teamId, 'import', net, 'Dosavadní bilance sezóny', 'Systém', client);
            }
            await dbRun('INSERT INTO site_settings (key, value) VALUES (?, ?)', [SEEDED_KEY, new Date().toISOString()], client);
        });
        if (missing.length) console.warn(`Rozpočty: tyto týmy z převodu v databázi nejsou: ${missing.join(', ')}`);
    }

    // Vedení a DK vidí všechny kluby, majitel a trenér jen svůj.
    function financeFor(auth, rows, teams) {
        const all = auth.roles.some(role => ['Admin', 'DK'].includes(role));
        const byTeam = new Map(teams
            .filter(team => all || auth.roles.includes(`Team_Manager_${team.id}`))
            .map(team => [team.id, { id: team.id, balance: 0, net: 0, history: [] }]));
        for (const row of rows) {
            const club = byTeam.get(row.team_id);
            if (!club) continue;
            // Zrušená pokuta zůstává v historii, ale do peněz se nepočítá.
            if (row.type !== 'fine_cancelled') {
                club.balance += row.amount;
                if (row.type === 'net_reset') club.net = 0;
                else if (row.type !== 'opening') club.net += row.amount;
            }
            club.history.push({
                id: row.id, type: row.type, amount: row.amount,
                reason: row.reason, actor: row.actor, createdAt: row.created_at
            });
        }
        // Nejnovější nahoře; starší než limit se neposílají.
        for (const club of byTeam.values()) club.history = club.history.slice(-HISTORY_LIMIT).reverse();
        return [...byTeam.values()];
    }

    function registerRoutes(app, requireRoles) {
        const handle = task => async (req, res) => {
            try {
                await task(req);
                res.json({ success: true });
            } catch (error) {
                if (error instanceof ClubError) return res.status(error.status).json({ success: false, error: error.message });
                console.error('Rozpočet se nepodařilo upravit:', error.message);
                res.status(500).json({ success: false, error: 'Rozpočet se nepodařilo upravit.' });
            }
        };

        const teamId = async req => {
            const id = Number(req.params.teamId);
            if (!(await loadRows('teamsRaw')).some(team => team.id === id)) throw new ClubError('Tým nebyl nalezen.', 404);
            return id;
        };

        const input = req => {
            const amount = req.body?.amount;
            const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
            if (!Number.isInteger(amount) || !amount || Math.abs(amount) > MAX_AMOUNT) {
                throw new ClubError(`Zadejte celou částku od 1 do ${MAX_AMOUNT.toLocaleString('cs-CZ')} TF.`, 400);
            }
            if (!reason || reason.length > 300) throw new ClubError('Napište důvod (do 300 znaků).', 400);
            return { amount, reason };
        };

        app.post('/api/finance/:teamId/adjust', requireRoles('Admin'), handle(async req => {
            const { amount, reason } = input(req);
            await add(await teamId(req), 'adjustment', amount, reason, req.auth.username);
        }));

        app.post('/api/finance/:teamId/fine', requireRoles('Admin', 'DK'), handle(async req => {
            const { amount, reason } = input(req);
            if (amount < 0) throw new ClubError('Výši pokuty zadejte jako kladné číslo.', 400);
            await add(await teamId(req), 'fine', -amount, reason, req.auth.username);
        }));

        app.post('/api/finance/fines/:id/cancel', requireRoles('Admin', 'DK'), handle(async req => {
            const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
            if (!reason || reason.length > 300) throw new ClubError('Napište důvod (do 300 znaků).', 400);
            // Podmínka na typ zaručí, že se pokuta nezruší dvakrát.
            const { changes } = await dbRun(
                "UPDATE budget_transactions SET type = 'fine_cancelled', reason = reason || CAST(? AS TEXT) WHERE id = ? AND type = 'fine'",
                [` (zrušil ${req.auth.username}: ${reason})`, Number(req.params.id) || 0]
            );
            if (!changes) throw new ClubError('Pokuta nebyla nalezena nebo už je zrušená.', 404);
        }));

        app.post('/api/finance/:teamId/reset-net', requireRoles('Admin'), handle(async req => {
            await add(await teamId(req), 'net_reset', 0, 'Vynulování sezónní bilance', req.auth.username);
        }));

        app.post('/api/finance/reset-net', requireRoles('Admin'), handle(async req => {
            await dbRun(
                `INSERT INTO budget_transactions (team_id, type, amount, reason, actor, created_at)
                 SELECT id, 'net_reset', 0, 'Vynulování sezónní bilance', CAST(? AS TEXT), CAST(? AS TEXT) FROM teams`,
                [req.auth.username, new Date().toISOString()]
            );
        }));
    }

    return { seed, financeFor, registerRoutes };
}

module.exports = { createFinanceFeature };

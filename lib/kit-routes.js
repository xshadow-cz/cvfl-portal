/**
 * Dresy klubů: majitel nebo trenér zadá ID Roblox trička, platit začne po schválení vedením ligy.
 * Ukládá se do site_settings.team_kits; dokud nový dres čeká, platí dál ten schválený.
 */

const { ClubError } = require('./discord-clubs');

const KIT_SLOTS = { home: 'domácí', away: 'venkovní', third: 'třetí', goalkeeper: 'brankářský' };
const SETTING = 'team_kits';
const SHIRT_ASSET_TYPE = 11;
const CACHE_MS = 6 * 60 * 60 * 1000;
const CACHE_LIMIT = 500;

const nameKey = value => String(value || '').trim().toLowerCase();
const isAssetId = value => /^[1-9]\d{3,19}$/.test(value);

// Úspěšné odpovědi Robloxu se pamatují, ať se neptá pořád dokola.
function remember(load) {
    const cache = new Map();
    return async id => {
        const cached = cache.get(id);
        if (cached && cached.expiresAt > Date.now()) return cached.value;
        const value = await load(id);
        if (value === null) return value;
        if (cache.size >= CACHE_LIMIT) cache.clear();
        cache.set(id, { value, expiresAt: Date.now() + CACHE_MS });
        return value;
    };
}

// Obrázek trička na figuríně. Než ho Roblox vygeneruje (nebo když ho zablokuje), je null.
const shirtImage = remember(async id => {
    const response = await fetch(
        `https://thumbnails.roblox.com/v1/assets?assetIds=${id}&size=420x420&format=Png`,
        { signal: AbortSignal.timeout(10000) }
    );
    if (!response.ok) throw new Error(`Roblox náhled: HTTP ${response.status}`);
    const item = (await response.json()).data?.[0];
    if (item?.state !== 'Completed') return null;
    const url = new URL(item.imageUrl);
    return url.protocol === 'https:' && url.hostname.endsWith('.rbxcdn.com') ? url.href : null;
});

const shirtInfo = remember(async id => {
    const response = await fetch(`https://economy.roblox.com/v2/assets/${id}/details`, { signal: AbortSignal.timeout(10000) });
    if (response.status === 400 || response.status === 404) {
        throw new ClubError(`Na Robloxu nic s ID ${id} není.`, 404);
    }
    if (!response.ok) throw new ClubError('Roblox teď neodpovídá, zkuste to za chvíli.', 502);
    const data = await response.json();
    if (data.AssetTypeId !== SHIRT_ASSET_TYPE) {
        throw new ClubError(`ID ${id} není tričko (Shirt). Zadejte ID z adresy trička v Roblox katalogu.`, 400);
    }
    return { name: String(data.Name || '').slice(0, 100), creator: String(data.Creator?.Name || '').slice(0, 100) };
});

function createKitFeature({ dbRun, loadRows }) {
    // Změny běží po jedné, aby se dvě najednou nepřepsaly.
    let queue = Promise.resolve();
    const withLock = task => {
        const run = queue.then(task);
        queue = run.catch(() => {});
        return run;
    };

    const parseKits = value => (value ? JSON.parse(value) : []);
    const loadKits = async () => parseKits((await loadRows('settingsRaw')).find(row => row.key === SETTING)?.value);

    // Upraví jeden dres týmu; prázdné záznamy se neukládají.
    const updateKit = (teamId, slot, change) => withLock(async () => {
        if (!KIT_SLOTS[slot]) throw new ClubError('Neznámý typ dresu.', 400);
        const kits = await loadKits();
        const kit = kits.find(item => item.teamId === teamId && item.slot === slot) ||
            { id: `${teamId}-${slot}`, teamId, slot, approved: null, request: null };
        change(kit, kits);
        const rest = kits.filter(item => item.id !== kit.id);
        await dbRun(
            'INSERT INTO site_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value',
            [SETTING, JSON.stringify(kit.approved || kit.request ? [...rest, kit] : rest)]
        );
    });

    async function submit(teamId, slot, assetId, username) {
        if (!isAssetId(assetId)) throw new ClubError('Zadejte ID trička (jen číslice).', 400);
        const info = await shirtInfo(assetId);
        const teams = await loadRows('teamsRaw');
        await updateKit(teamId, slot, (kit, kits) => {
            if (kit.approved?.assetId === assetId) throw new ClubError('Tohle tričko už je jako tento dres schválené.');
            if (kit.request?.status === 'pending' && kit.request.assetId === assetId) {
                throw new ClubError('Tohle tričko už na schválení čeká.');
            }
            // Jedno tričko smí být jen jedním dresem v celé lize.
            const used = kits.find(item => item.id !== kit.id && teams.some(team => team.id === item.teamId) &&
                (item.approved?.assetId === assetId || (item.request?.status === 'pending' && item.request.assetId === assetId)));
            if (used) {
                const team = teams.find(item => item.id === used.teamId);
                throw new ClubError(`Tohle tričko už používá ${team.name} jako ${KIT_SLOTS[used.slot]} dres.`);
            }
            kit.request = { assetId, ...info, status: 'pending', submittedBy: username, createdAt: new Date().toISOString() };
        });
    }

    // Vedení vidí všechny dresy, ostatní jen dresy klubu, který vedou.
    function kitsFor(auth, settings, teams, trainers) {
        const name = nameKey(auth.robloxUsername);
        const mine = new Set(trainers.filter(row => name && nameKey(row.roblox_nick) === name).map(row => row.team_id));
        const existing = new Set(teams.map(team => team.id));
        return parseKits(settings.get(SETTING))
            .filter(kit => existing.has(kit.teamId) && (auth.roles.includes('Admin') || mine.has(kit.teamId)))
            .sort((a, b) => a.id.localeCompare(b.id));
    }

    const fail = (res, error, fallback) => {
        if (error instanceof ClubError) return res.status(error.status).json({ success: false, error: error.message });
        console.error(`${fallback}:`, error.message);
        res.status(500).json({ success: false, error: `${fallback}.` });
    };

    // Majitel nebo trenér daného klubu (podle propojeného Roblox účtu).
    async function requireClubMember(req, res, next) {
        try {
            const teamId = Number(req.params.teamId);
            const name = nameKey(req.auth.robloxUsername);
            const member = name && (await loadRows('trainersRaw')).some(row =>
                row.team_id === teamId && nameKey(row.roblox_nick) === name);
            if (!member) return res.status(403).json({ success: false, error: 'Dresy smí měnit jen majitel a trenéři klubu.' });
            req.teamId = teamId;
            next();
        } catch (error) {
            fail(res, error, 'Oprávnění se nepodařilo ověřit');
        }
    }

    function registerRoutes(app, requireRoles) {
        const requireAnyRole = (req, res, next) => (req.auth.roles.length
            ? next()
            : res.status(403).json({ success: false, error: 'Nemáte přístup k dresům.' }));

        // Jen obrázek: pro dresy, jejichž název už portál má uložený.
        app.get('/api/roblox/shirt-image/:assetId', requireAnyRole, async (req, res) => {
            try {
                if (!isAssetId(req.params.assetId)) throw new ClubError('Neplatné ID trička.', 400);
                res.json({ success: true, imageUrl: await shirtImage(req.params.assetId) });
            } catch (error) {
                fail(res, error, 'Náhled dresu se nepodařilo načíst');
            }
        });

        // Náhled při zadávání: ověří, že ID je tričko.
        app.get('/api/roblox/shirt/:assetId', requireAnyRole, async (req, res) => {
            try {
                const { assetId } = req.params;
                if (!isAssetId(assetId)) throw new ClubError('Neplatné ID trička.', 400);
                const info = await shirtInfo(assetId);
                const imageUrl = await shirtImage(assetId).catch(() => null);
                res.json({ success: true, ...info, imageUrl });
            } catch (error) {
                fail(res, error, 'Tričko se nepodařilo ověřit');
            }
        });

        app.put('/api/club/:teamId/kits/:slot', requireClubMember, async (req, res) => {
            try {
                await submit(req.teamId, req.params.slot, String(req.body?.assetId || '').trim(), req.auth.username);
                res.json({ success: true });
            } catch (error) {
                fail(res, error, 'Dres se nepodařilo odeslat ke schválení');
            }
        });

        // Stažení žádosti, skrytí zamítnuté nebo odstranění schváleného dresu.
        app.delete('/api/club/:teamId/kits/:slot/:assetId', requireClubMember, async (req, res) => {
            try {
                await updateKit(req.teamId, req.params.slot, kit => {
                    if (kit.request?.assetId === req.params.assetId) kit.request = null;
                    else if (kit.approved?.assetId === req.params.assetId) kit.approved = null;
                    else throw new ClubError('Dres se mezitím změnil.', 404);
                });
                res.json({ success: true });
            } catch (error) {
                fail(res, error, 'Dres se nepodařilo odstranit');
            }
        });

        // assetId v těle: vedení nesmí schválit nic jiného, než co vidělo.
        app.post('/api/admin/kits/:teamId/:slot/approve', requireRoles('Admin'), async (req, res) => {
            try {
                await updateKit(Number(req.params.teamId), req.params.slot, kit => {
                    const { request } = kit;
                    if (request?.status !== 'pending' || request.assetId !== req.body?.assetId) {
                        throw new ClubError('Žádost se mezitím změnila.', 404);
                    }
                    const { status, ...shirt } = request;
                    kit.approved = { ...shirt, decidedBy: req.auth.username, decidedAt: new Date().toISOString() };
                    kit.request = null;
                });
                res.json({ success: true });
            } catch (error) {
                fail(res, error, 'Dres se nepodařilo schválit');
            }
        });

        // Zamítne čekající dres, nebo zruší už schválený. Klub uvidí důvod.
        app.post('/api/admin/kits/:teamId/:slot/reject', requireRoles('Admin'), async (req, res) => {
            try {
                const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 300) : '';
                if (!reason) throw new ClubError('Napište důvod zamítnutí.', 400);
                await updateKit(Number(req.params.teamId), req.params.slot, kit => {
                    const decision = { status: 'rejected', reason, decidedBy: req.auth.username, decidedAt: new Date().toISOString() };
                    if (kit.request?.status === 'pending' && kit.request.assetId === req.body?.assetId) {
                        Object.assign(kit.request, decision);
                    } else if (kit.approved?.assetId === req.body?.assetId) {
                        // Čekající náhradu zrušení starého dresu nepřepíše.
                        if (kit.request?.status !== 'pending') kit.request = { ...kit.approved, ...decision };
                        kit.approved = null;
                    } else {
                        throw new ClubError('Dres se mezitím změnil.', 404);
                    }
                });
                res.json({ success: true });
            } catch (error) {
                fail(res, error, 'Dres se nepodařilo zamítnout');
            }
        });
    }

    return { registerRoutes, kitsFor };
}

module.exports = { createKitFeature, KIT_SLOTS };

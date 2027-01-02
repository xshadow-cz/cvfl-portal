/**
 * Dresy klubů: majitel nebo trenér zadá ID Roblox trička a kalhot a hlavní barvu, platit začne po schválení vedením ligy.
 * Ukládá se do site_settings.team_kits; dokud nový dres čeká, platí dál ten schválený.
 */

const { ClubError } = require('./discord-clubs');

const KIT_SLOTS = { home: 'domácí', away: 'venkovní', third: 'třetí', goalkeeper: 'brankářský' };
const SETTING = 'team_kits';
// Číslo typu na Robloxu a hláška pro ID, které je něco jiného.
const CLOTHING = { shirt: [11, 'není tričko (Shirt)'], pants: [12, 'nejsou kalhoty (Pants)'] };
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

// Obrázek oblečení na figuríně. Než ho Roblox vygeneruje (nebo když ho zablokuje), je null.
const clothingImage = remember(async id => {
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

const assetInfo = remember(async id => {
    const response = await fetch(`https://economy.roblox.com/v2/assets/${id}/details`, { signal: AbortSignal.timeout(10000) });
    if (response.status === 400 || response.status === 404) {
        throw new ClubError(`Na Robloxu nic s ID ${id} není.`, 404);
    }
    if (!response.ok) throw new ClubError('Roblox teď neodpovídá, zkuste to za chvíli.', 502);
    const data = await response.json();
    return { type: data.AssetTypeId, name: String(data.Name || '').slice(0, 100), creator: String(data.Creator?.Name || '').slice(0, 100) };
});

async function clothingInfo(kind, id) {
    const [typeId, wrong] = CLOTHING[kind];
    const { type, ...info } = await assetInfo(id);
    if (type !== typeId) throw new ClubError(`ID ${id} ${wrong}. Zadejte ID z adresy v Roblox katalogu.`, 400);
    return info;
}

function createKitFeature({ dbRun, loadRows, adminNotices }) {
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

    // Nevyplněné pole znamená „nechat, jak je“ (podle čekající žádosti, jinak schváleného dresu).
    const noticeKey = (teamId, slot) => `kit:${teamId}:${slot}`;

    async function submit(teamId, slot, { assetId, pantsId, color }, username) {
        if (assetId && !isAssetId(assetId)) throw new ClubError('Zadejte ID trička (jen číslice).', 400);
        if (pantsId && !isAssetId(pantsId)) throw new ClubError('Zadejte ID kalhot (jen číslice).', 400);
        if (!/^#[0-9a-f]{6}$/.test(color)) throw new ClubError('Vyberte hlavní barvu dresu.', 400);
        const shirt = assetId ? await clothingInfo('shirt', assetId) : null;
        const pants = pantsId ? await clothingInfo('pants', pantsId) : null;
        const teams = await loadRows('teamsRaw');
        await updateKit(teamId, slot, (kit, kits) => {
            const pending = kit.request?.status === 'pending' ? kit.request : null;
            const base = pending || kit.approved;
            const next = {
                ...(shirt ? { assetId, ...shirt } : base && { assetId: base.assetId, name: base.name, creator: base.creator }),
                pants: pants ? { assetId: pantsId, ...pants } : base?.pants || null,
                color
            };
            if (!next.assetId) throw new ClubError('Zadejte ID trička.', 400);
            const same = other => other && other.assetId === next.assetId && other.color === color &&
                other.pants?.assetId === next.pants?.assetId;
            if (same(pending)) throw new ClubError('Tenhle dres už na schválení čeká.');
            if (same(kit.approved)) throw new ClubError('Přesně tenhle dres už je schválený.');
            // Jedno tričko smí být jen jedním dresem v celé lize. Kalhoty (trenýrky) se sdílet mohou.
            const used = kits.find(item => item.id !== kit.id && teams.some(team => team.id === item.teamId) &&
                (item.approved?.assetId === next.assetId || (item.request?.status === 'pending' && item.request.assetId === next.assetId)));
            if (used) {
                const team = teams.find(item => item.id === used.teamId);
                throw new ClubError(`Tohle tričko už používá ${team.name} jako ${KIT_SLOTS[used.slot]} dres.`);
            }
            kit.request = { ...next, status: 'pending', submittedBy: username, createdAt: new Date().toISOString() };
        });
        const team = teams.find(item => item.id === teamId);
        adminNotices.post(noticeKey(teamId, slot), 'kits', 'Nový dres čeká na schválení', `Schválit nebo zamítnout ${KIT_SLOTS[slot]} dres klubu ${team?.name}.`);
    }

    // Schválené dresy jsou veřejné; žádosti a kdo je poslal vidí jen vedení a daný klub.
    function kitsFor(auth, settings, teams, trainers) {
        const name = nameKey(auth.robloxUsername);
        const mine = new Set(trainers.filter(row => name && nameKey(row.roblox_nick) === name).map(row => row.team_id));
        const existing = new Set(teams.map(team => team.id));
        const publicPart = ({ submittedBy, decidedBy, ...shirt }) => shirt;
        return parseKits(settings.get(SETTING))
            .filter(kit => existing.has(kit.teamId))
            .flatMap(kit => {
                if (auth.roles.includes('Admin') || mine.has(kit.teamId)) return [kit];
                return kit.approved ? [{ ...kit, approved: publicPart(kit.approved), request: null }] : [];
            })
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
        // Obrázek k uloženému dresu. Účet bez role dostane jen to, co patří ke schváleným dresům.
        app.get('/api/roblox/clothing-image/:assetId', async (req, res) => {
            try {
                const { assetId } = req.params;
                if (!isAssetId(assetId)) throw new ClubError('Neplatné ID.', 400);
                if (!req.auth.roles.length && !(await loadKits()).some(kit =>
                    [kit.approved?.assetId, kit.approved?.pants?.assetId].includes(assetId))) {
                    return res.status(403).json({ success: false, error: 'Nemáte přístup k dresům.' });
                }
                res.json({ success: true, imageUrl: await clothingImage(assetId) });
            } catch (error) {
                fail(res, error, 'Náhled dresu se nepodařilo načíst');
            }
        });

        // Náhled při zadávání: ověří, že ID je tričko nebo kalhoty.
        app.get('/api/roblox/clothing/:kind/:assetId', async (req, res) => {
            try {
                const { kind, assetId } = req.params;
                if (!req.auth.roles.length) throw new ClubError('Nemáte přístup k dresům.', 403);
                if (!CLOTHING[kind] || !isAssetId(assetId)) throw new ClubError('Neplatné ID.', 400);
                const info = await clothingInfo(kind, assetId);
                const imageUrl = await clothingImage(assetId).catch(() => null);
                res.json({ success: true, ...info, imageUrl });
            } catch (error) {
                fail(res, error, 'Oblečení se nepodařilo ověřit');
            }
        });

        app.put('/api/club/:teamId/kits/:slot', requireClubMember, async (req, res) => {
            try {
                const text = value => String(value || '').trim();
                await submit(req.teamId, req.params.slot, {
                    assetId: text(req.body?.assetId), pantsId: text(req.body?.pantsId), color: text(req.body?.color).toLowerCase()
                }, req.auth.username);
                res.json({ success: true });
            } catch (error) {
                fail(res, error, 'Dres se nepodařilo odeslat ke schválení');
            }
        });

        // version je čas odeslání: nikdo nesmí zasáhnout do něčeho jiného, než co viděl.
        const assertVersion = (entry, version) => {
            if (!entry || entry.createdAt !== version) throw new ClubError('Dres se mezitím změnil.', 404);
        };

        // Stažení žádosti, skrytí zamítnuté nebo odstranění schváleného dresu.
        app.delete('/api/club/:teamId/kits/:slot/:part/:version', requireClubMember, async (req, res) => {
            try {
                const { slot, part, version } = req.params;
                if (!['request', 'approved'].includes(part)) throw new ClubError('Neplatný požadavek.', 400);
                let withdrawn = false;
                await updateKit(req.teamId, slot, kit => {
                    assertVersion(kit[part], version);
                    withdrawn = part === 'request' && kit.request.status === 'pending';
                    kit[part] = null;
                });
                if (withdrawn) adminNotices.resolve(noticeKey(req.teamId, slot), `Klub žádost stáhl (${req.auth.username}).`);
                res.json({ success: true });
            } catch (error) {
                fail(res, error, 'Dres se nepodařilo odstranit');
            }
        });

        app.post('/api/admin/kits/:teamId/:slot/approve', requireRoles('Admin'), async (req, res) => {
            try {
                await updateKit(Number(req.params.teamId), req.params.slot, kit => {
                    assertVersion(kit.request?.status === 'pending' ? kit.request : null, req.body?.version);
                    const { status, ...shirt } = kit.request;
                    kit.approved = { ...shirt, decidedBy: req.auth.username, decidedAt: new Date().toISOString() };
                    kit.request = null;
                });
                adminNotices.resolve(noticeKey(Number(req.params.teamId), req.params.slot), `Dres schválil ${req.auth.username}.`);
                res.json({ success: true });
            } catch (error) {
                fail(res, error, 'Dres se nepodařilo schválit');
            }
        });

        // Smaže schválený dres beze stopy; čekající náhrada zůstane.
        app.delete('/api/admin/kits/:teamId/:slot/:version', requireRoles('Admin'), async (req, res) => {
            try {
                await updateKit(Number(req.params.teamId), req.params.slot, kit => {
                    assertVersion(kit.approved, req.params.version);
                    kit.approved = null;
                });
                res.json({ success: true });
            } catch (error) {
                fail(res, error, 'Dres se nepodařilo smazat');
            }
        });

        // Zamítne čekající dres. Klub uvidí důvod.
        app.post('/api/admin/kits/:teamId/:slot/reject', requireRoles('Admin'), async (req, res) => {
            try {
                const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 300) : '';
                if (!reason) throw new ClubError('Napište důvod zamítnutí.', 400);
                await updateKit(Number(req.params.teamId), req.params.slot, kit => {
                    const decision = { status: 'rejected', reason, decidedBy: req.auth.username, decidedAt: new Date().toISOString() };
                    assertVersion(kit.request?.status === 'pending' ? kit.request : null, req.body?.version);
                    Object.assign(kit.request, decision);
                });
                adminNotices.resolve(noticeKey(Number(req.params.teamId), req.params.slot), `Dres zamítl ${req.auth.username}: ${reason}`);
                res.json({ success: true });
            } catch (error) {
                fail(res, error, 'Dres se nepodařilo zamítnout');
            }
        });
    }

    return { registerRoutes, kitsFor };
}

module.exports = { createKitFeature, KIT_SLOTS };

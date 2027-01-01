/**
 * ====================================================================
 * CVFL Portál - Backend Server (Node.js + Express + PostgreSQL / SQLite)
 * ====================================================================
 */

const express = require('express');
const cors = require('cors');
const compression = require('compression');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { isDeepStrictEqual } = require('util');
require('dotenv').config();

const app = express();

app.set('trust proxy', 1);

const PORT = process.env.PORT || 3000;
const DB_PATH = process.env.DATABASE_FILE ? path.resolve(__dirname, process.env.DATABASE_FILE) : path.join(__dirname, 'cvfl.db');
const SCHEMA_PATH = path.join(__dirname, 'schema.sql');
const OWNER_DISCORD_ID = process.env.OWNER_DISCORD_ID || '928288966162141194';
const PLAYER_BOT_API_URL = (process.env.PLAYER_BOT_API_URL || '').trim();
const PLAYER_BOT_API_TOKEN = (process.env.PLAYER_BOT_API_TOKEN || '').trim();
const PLAYER_BOT_SYNC_INTERVAL_MS = Number(process.env.PLAYER_BOT_SYNC_INTERVAL_MS || 60000);
const REFEREE_BOT_API_URL = (process.env.REFEREE_BOT_API_URL || '').trim();
const REFEREE_BOT_API_TOKEN = (process.env.REFEREE_BOT_API_TOKEN || '').trim();
const REFEREE_BOT_SYNC_INTERVAL_MS = Number(process.env.REFEREE_BOT_SYNC_INTERVAL_MS || 60000);

if (!Number.isInteger(PLAYER_BOT_SYNC_INTERVAL_MS) ||
    PLAYER_BOT_SYNC_INTERVAL_MS < 10000 || PLAYER_BOT_SYNC_INTERVAL_MS > 86400000) {
    throw new Error('PLAYER_BOT_SYNC_INTERVAL_MS musí být celé číslo mezi 10000 a 86400000.');
}
if (!Number.isInteger(REFEREE_BOT_SYNC_INTERVAL_MS) ||
    REFEREE_BOT_SYNC_INTERVAL_MS < 10000 || REFEREE_BOT_SYNC_INTERVAL_MS > 86400000) {
    throw new Error('REFEREE_BOT_SYNC_INTERVAL_MS musí být celé číslo mezi 10000 a 86400000.');
}

function getDiscordApiOrigin() {
    return new URL(
        process.env.DISCORD_REDIRECT_URI || 'https://portal.cvfl.cz/api/auth/discord/callback'
    ).origin;
}

const playerSyncStatus = {
    enabled: Boolean(PLAYER_BOT_API_URL && PLAYER_BOT_API_TOKEN),
    lastAttemptAt: null,
    lastSuccessAt: null,
    lastError: null,
    syncedPlayers: 0,
    archivedPlayers: 0
};
let playerSyncInProgress = false;
const refereeSyncStatus = {
    enabled: Boolean(REFEREE_BOT_API_URL && REFEREE_BOT_API_TOKEN),
    lastAttemptAt: null,
    lastSuccessAt: null,
    lastError: null,
    syncedReferees: 0,
    removedReferees: 0
};
let refereeSyncInProgress = false;
let lastLoggedRefereeSyncError = null;

const allowedOrigins = [
    'https://portal.cvfl.cz',
    'https://admin.cvfl.cz',
    'https://komise.cvfl.cz',
    'https://rozhodci.cvfl.cz',
    process.env.APP_ORIGIN
].filter(Boolean);

// Komprese odpovědí šetří přenesená data na Renderu
app.use(compression());

app.use(cors({
    origin(origin, callback) {
        if (!origin) return callback(null, true);
        if (allowedOrigins.includes(origin)) {
            return callback(null, origin);
        }
        callback(null, false);
    },
    credentials: true
}));

// Cookie relace se posílá i z ostatních subdomén cvfl.cz, proto změny smí přijít jen z vlastních webů.
app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || !origin || allowedOrigins.includes(origin)) return next();
    try {
        if (new URL(origin).host === req.headers.host) return next();
    } catch {
        // Neplatná hlavička Origin se odmítne níže.
    }
    res.status(403).json({ success: false, error: 'Požadavek z nepovoleného webu.' });
});

app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true, limit: '15mb' }));

const normalizeStaticPath = value => {
    const normalized = value.replace(/\\/g, '/').replace(/^\/+/, '');
    return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
};
const protectedDatabaseRelativePaths = [DB_PATH]
    .filter(Boolean)
    .map(databasePath => normalizeStaticPath(path.relative(__dirname, databasePath)));
app.use((req, res, next) => {
    let requestedPath;
    try {
        requestedPath = normalizeStaticPath(decodeURIComponent(req.path));
    } catch {
        return res.sendStatus(400);
    }
    const isDatabaseFile = protectedDatabaseRelativePaths.some(databaseRelativePath =>
        databaseRelativePath !== '..' &&
        (requestedPath === databaseRelativePath || requestedPath.startsWith(`${databaseRelativePath}-`))
    );
    if (isDatabaseFile || ['schema.sql', 'server.js'].includes(requestedPath)) {
        return res.sendStatus(404);
    }
    next();
});

app.use(express.static(__dirname, { dotfiles: 'deny' }));

app.get([
    '/statistiky',
    '/statistiky-hracu',
    '/souteze',
    '/souteze/:competition',
    '/zapasy',
    '/tymy',
    '/muj-klub',
    '/kariera',
    '/oceneni',
    '/obchod',
    '/delegace',
    '/rozhodci'
], (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/admin', (req, res) => {
    const redirectedPath = `/${req.url.slice('/admin'.length).replace(/^\/+/, '')}`;
    if (req.hostname.toLowerCase() === 'portal.cvfl.cz') {
        return res.redirect(302, `https://admin.cvfl.cz${redirectedPath}`);
    }
    if (req.hostname.toLowerCase() === 'admin.cvfl.cz') {
        return res.redirect(301, redirectedPath);
    }
    res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/komise', (req, res) => {
    const redirectedPath = `/${req.url.slice('/komise'.length).replace(/^\/+/, '')}`;
    if (req.hostname.toLowerCase() === 'portal.cvfl.cz') {
        return res.redirect(302, `https://komise.cvfl.cz${redirectedPath}`);
    }
    if (req.hostname.toLowerCase() === 'komise.cvfl.cz') {
        return res.redirect(301, redirectedPath);
    }
    res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/zapasy/:matchId', (req, res) => {
    if (!/^\d+$/.test(req.params.matchId)) return res.sendStatus(404);
    res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/utkani/:matchId', (req, res) => {
    if (!/^\d+$/.test(req.params.matchId)) return res.sendStatus(404);
    res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/player/:playerId', (req, res) => {
    if (!/^\d+$/.test(req.params.playerId)) return res.sendStatus(404);
    res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/tym/:teamId', (req, res) => {
    if (!/^\d+$/.test(req.params.teamId)) return res.sendStatus(404);
    res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/referee/:refereeId', (req, res) => {
    if (!/^\d+$/.test(req.params.refereeId)) return res.sendStatus(404);
    res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/zapasy/:matchId/hodnoceni-delegata', (req, res) => {
    if (!/^\d+$/.test(req.params.matchId)) return res.sendStatus(404);
    res.sendFile(path.join(__dirname, 'index.html'));
});

app.get(['/disciplinarka', '/administrace'], (req, res) => {
    const newPath = req.path === '/disciplinarka' ? '/komise' : '/admin';
    res.redirect(301, `${newPath}${req.url.slice(req.path.length)}`);
});

let isPostgres = false;
let dbClient = null;
let isDatabaseReady = false;
let configuredSyncsStarted = false;

if (process.env.DATABASE_URL) {
    const { Pool } = require('pg');
    isPostgres = true;
    dbClient = new Pool({
        connectionString: process.env.DATABASE_URL,
        ssl: { rejectUnauthorized: false }
    });
    console.log('✅ Připojování k PostgreSQL databázi (Supabase)...');
    initPostgresDatabase();
} else {
    const Database = require('better-sqlite3');
    try {
        dbClient = new Database(DB_PATH);
        dbClient.pragma('foreign_keys = ON');
        console.log(`✅ SQLite databáze úspěšně připojena: ${DB_PATH}`);
        initSqliteDatabase();
    } catch (err) {
        console.error('❌ Chyba při otevírání SQLite databáze:', err.message);
    }
}

async function dbAll(sql, params = [], transactionClient = null) {
    if (isPostgres) {
        let paramIndex = 1;
        const pgSql = sql.replace(/\?/g, () => `$${paramIndex++}`)
                         .replace(/datetime\('now'\)/gi, 'CURRENT_TIMESTAMP')
                         .replace(/COLLATE NOCASE/gi, '');
        const res = await (transactionClient || dbClient).query(pgSql, params);
        return res.rows;
    } else {
        return dbClient.prepare(sql).all(params);
    }
}

async function dbGet(sql, params = [], transactionClient = null) {
    const rows = await dbAll(sql, params, transactionClient);
    return rows[0] || null;
}

// Cache dat pro /api/state, aby otevřené karty nečetly databázi stále dokola (Supabase egress).
// Předpokládá jedinou instanci serveru.
// Pojistka pro ruční úpravy přímo v databázi. Každé vypršení znovu načte všechny tabulky
// (včetně zápasů), proto je delší; po restartu serveru se cache načte hned.
const STATE_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
// Každý dotaz má vlastní cache a načte se znovu, jen když se zapíše do některé z jeho tabulek.
const tableVersions = new Map();
let allTablesVersion = 0;
const queryCache = new Map();
const dirtyMatchIds = new Set();
// Tabulky, které databáze změní sama při mazání (ON DELETE CASCADE / SET NULL).
const DELETE_CASCADES = {
    teams: ['players', 'trainers', 'matches', 'suspensions', 'suspension_served_matches', 'points_deductions'],
    players: ['suspensions', 'suspension_served_matches'],
    matches: ['suspension_served_matches'],
    suspensions: ['suspension_served_matches'],
    discord_users: ['discord_user_roles', 'discord_invites']
};
const teamLogoCache = new Map();

// Přihlášení a role: bez cache by každý požadavek stál 5 dotazů do databáze.
const AUTH_CACHE_TTL_MS = 5 * 60 * 1000;
const TABLES_AFFECTING_AUTH = new Set(['discord_users', 'discord_user_roles', 'referees', 'teams']);
let authVersion = 0;
const authCache = new Map();

// Po zápisu mimo dbRun: zahodí všechny cache.
function invalidateStateCache() {
    allTablesVersion++;
}

function touchTable(table) {
    tableVersions.set(table, (tableVersions.get(table) || 0) + 1);
}

function versionOf(tables) {
    return `${allTablesVersion}:${tables.map(table => tableVersions.get(table) || 0).join(',')}`;
}

// Souběžné požadavky sdílejí jedno načtení.
function cachedQuery(key, tables, load) {
    const version = versionOf(tables);
    const cached = queryCache.get(key);
    if (cached && cached.version === version && cached.expiresAt > Date.now()) return cached.rows;
    const entry = { version, expiresAt: Date.now() + STATE_CACHE_TTL_MS };
    queryCache.set(key, entry);
    entry.rows = load().catch(error => {
        if (queryCache.get(key) === entry) queryCache.delete(key);
        throw error;
    });
    return entry.rows;
}

async function dbRun(sql, params = [], transactionClient = null) {
    const result = await executeWrite(sql, params, transactionClient);
    const table = /^\s*(?:INSERT\s+(?:OR\s+IGNORE\s+)?INTO|UPDATE|DELETE\s+FROM)\s+([a-z_]+)/i.exec(sql)?.[1];
    if (result.changes) {
        const name = table?.toLowerCase();
        if (!name) {
            invalidateStateCache();
        } else if (!transactionClient && /^\s*UPDATE\s+matches\s[\s\S]*\sWHERE\s+id\s*=\s*\?\s*$/i.test(sql)) {
            // Úprava jednoho zápasu: znovu se načte jen jeho řádek.
            dirtyMatchIds.add(Number(params[params.length - 1]));
        } else {
            touchTable(name);
            if (/^\s*DELETE/i.test(sql)) DELETE_CASCADES[name]?.forEach(touchTable);
        }
        // Prodloužení relace (UPDATE) oprávnění nemění, její smazání ano.
        if (TABLES_AFFECTING_AUTH.has(name) || (name === 'auth_sessions' && /^\s*DELETE/i.test(sql))) authVersion++;
    }
    return result;
}

async function executeWrite(sql, params, transactionClient) {
    if (isPostgres) {
        let paramIndex = 1;
        let pgSql = sql.replace(/\?/g, () => `$${paramIndex++}`)
                       .replace(/datetime\('now'\)/gi, 'CURRENT_TIMESTAMP');

        const tablesWithId = ['teams', 'players', 'referees', 'trainers', 'matches', 'suspensions', 'points_deductions', 'dk_audit_logs', 'audit_logs'];
        const isInsert = /^\s*INSERT\s+INTO\s+([a-z_]+)/i.exec(pgSql);

        if (isInsert && tablesWithId.includes(isInsert[1].toLowerCase()) && !/RETURNING/i.test(pgSql)) {
            pgSql += ' RETURNING id';
        }

        const res = await (transactionClient || dbClient).query(pgSql, params);
        return {
            lastID: res.rows[0]?.id || null,
            changes: res.rowCount
        };
    } else {
        const info = dbClient.prepare(sql).run(params.map(value => typeof value === 'boolean' ? Number(value) : value));
        return { lastID: info.lastInsertRowid, changes: info.changes };
    }
}

async function withDatabaseTransaction(callback) {
    const versionsBefore = new Map(tableVersions);
    // Po COMMITu zneplatnit znovu: souběžné čtení mohlo mezitím uložit ještě starý stav.
    const authVersionBefore = authVersion;
    const invalidateIfWritten = () => {
        for (const [table, version] of tableVersions) {
            if (versionsBefore.get(table) !== version) touchTable(table);
        }
        if (authVersion !== authVersionBefore) authVersion++;
    };
    if (isPostgres) {
        const client = await dbClient.connect();
        try {
            await client.query('BEGIN');
            const result = await callback(client);
            await client.query('COMMIT');
            invalidateIfWritten();
            return result;
        } catch (err) {
            await client.query('ROLLBACK');
            throw err;
        } finally {
            client.release();
        }
    } else {
        dbClient.exec('BEGIN');
        try {
            const result = await callback(null);
            dbClient.exec('COMMIT');
            invalidateIfWritten();
            return result;
        } catch (err) {
            try { dbClient.exec('ROLLBACK'); } catch (_) {}
            throw err;
        }
    }
}

async function initPostgresDatabase() {
    try {
        await dbClient.query(`
            CREATE TABLE IF NOT EXISTS teams (
                id SERIAL PRIMARY KEY,
                name TEXT UNIQUE NOT NULL,
                short_name TEXT NOT NULL DEFAULT '',
                league TEXT NOT NULL,
                logo TEXT,
                color TEXT NOT NULL DEFAULT '#13236b',
                base_points INT DEFAULT 0,
                deducted_points INT DEFAULT 0,
                deduction_reason TEXT DEFAULT '',
                played INT DEFAULT 0,
                won INT DEFAULT 0,
                drawn INT DEFAULT 0,
                lost INT DEFAULT 0,
                gf INT DEFAULT 0,
                ga INT DEFAULT 0,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS players (
                id SERIAL PRIMARY KEY,
                team_id INT REFERENCES teams(id) ON DELETE SET NULL,
                roblox_nick TEXT NOT NULL,
                discord_nick TEXT NOT NULL,
                discord_id TEXT UNIQUE,
                roblox_id TEXT UNIQUE,
                goals INT DEFAULT 0,
                assists INT DEFAULT 0,
                clean_sheets INT DEFAULT 0,
                motm INT DEFAULT 0,
                is_transfer_banned BOOLEAN DEFAULT FALSE,
                transfer_ban_until TEXT,
                is_archived BOOLEAN DEFAULT FALSE,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS referees (
                id SERIAL PRIMARY KEY,
                roblox_nick TEXT UNIQUE NOT NULL,
                discord_nick TEXT NOT NULL,
                license TEXT DEFAULT 'C',
                status TEXT DEFAULT 'Active',
                suspension_reason TEXT DEFAULT '',
                is_delegate BOOLEAN DEFAULT FALSE,
                discord_id TEXT UNIQUE,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS trainers (
                id SERIAL PRIMARY KEY,
                team_id INT REFERENCES teams(id) ON DELETE CASCADE,
                roblox_nick TEXT NOT NULL,
                discord_nick TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'Coach'
            );
            CREATE TABLE IF NOT EXISTS matches (
                id SERIAL PRIMARY KEY,
                round INT DEFAULT 1,
                competition TEXT DEFAULT 'CVFL 1. Liga',
                cup_stage TEXT,
                home_team_id INT REFERENCES teams(id) ON DELETE CASCADE,
                away_team_id INT REFERENCES teams(id) ON DELETE CASCADE,
                home_score INT DEFAULT 0,
                away_score INT DEFAULT 0,
                home_penalty_score INT DEFAULT 0,
                away_penalty_score INT DEFAULT 0,
                stadium TEXT DEFAULT 'TBD',
                match_date TEXT DEFAULT 'TBA',
                status TEXT DEFAULT 'Scheduled',
                referee TEXT,
                delegate TEXT,
                fourth_ref TEXT,
                var TEXT,
                recorder TEXT,
                spectators INT,
                start_time TEXT,
                end_time TEXT,
                is_ready BOOLEAN DEFAULT FALSE,
                is_locked BOOLEAN DEFAULT FALSE,
                is_forfeited BOOLEAN DEFAULT FALSE,
                forfeit_winner TEXT,
                forfeit_reason TEXT,
                forfeit_previous_home_score INT,
                forfeit_previous_away_score INT,
                forfeit_previous_status TEXT,
                forfeit_previous_is_locked BOOLEAN,
                delegate_review TEXT,
                delegate_alert_ref_mgr BOOLEAN DEFAULT FALSE,
                punishment_statement TEXT,
                send_statement_to_dk BOOLEAN DEFAULT FALSE,
                checks_json TEXT DEFAULT '{}',
                period_checks_json TEXT DEFAULT '{}',
                home_roster_json TEXT DEFAULT '[]',
                away_roster_json TEXT DEFAULT '[]',
                home_staff_json TEXT DEFAULT '[]',
                away_staff_json TEXT DEFAULT '[]',
                events_json TEXT DEFAULT '[]',
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS suspensions (
                id SERIAL PRIMARY KEY,
                player_id INT REFERENCES players(id) ON DELETE CASCADE,
                team_id INT REFERENCES teams(id) ON DELETE CASCADE,
                player_nick TEXT NOT NULL,
                team_name TEXT NOT NULL,
                type TEXT NOT NULL,
                matches_count INT DEFAULT 0,
                duration_time TEXT,
                reason TEXT NOT NULL,
                is_active BOOLEAN DEFAULT TRUE,
                match_id INT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS suspension_served_matches (
                suspension_id INT REFERENCES suspensions(id) ON DELETE CASCADE,
                match_id INT REFERENCES matches(id) ON DELETE CASCADE,
                PRIMARY KEY (suspension_id, match_id)
            );
            CREATE TABLE IF NOT EXISTS points_deductions (
                id SERIAL PRIMARY KEY,
                team_id INT REFERENCES teams(id) ON DELETE CASCADE,
                points INT NOT NULL,
                reason TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS dk_audit_logs (
                id SERIAL PRIMARY KEY,
                time TEXT NOT NULL,
                type TEXT NOT NULL,
                target TEXT NOT NULL,
                details TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS audit_logs (
                id SERIAL PRIMARY KEY,
                action TEXT NOT NULL,
                method TEXT NOT NULL,
                resource TEXT NOT NULL,
                actor_discord_id TEXT,
                actor_username TEXT NOT NULL,
                details TEXT NOT NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at);
            CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action);
            CREATE TABLE IF NOT EXISTS site_settings (
                key TEXT PRIMARY KEY,
                value TEXT
            );
            CREATE TABLE IF NOT EXISTS discord_users (
                discord_id TEXT PRIMARY KEY,
                username TEXT NOT NULL,
                avatar_hash TEXT,
                roblox_id TEXT,
                roblox_username TEXT,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS discord_user_roles (
                discord_id TEXT REFERENCES discord_users(discord_id) ON DELETE CASCADE,
                role TEXT NOT NULL,
                PRIMARY KEY (discord_id, role)
            );
            CREATE TABLE IF NOT EXISTS discord_invites (
                token_hash TEXT PRIMARY KEY,
                token_encrypted TEXT,
                roles_json TEXT NOT NULL,
                expires_at TIMESTAMP NOT NULL,
                created_by TEXT REFERENCES discord_users(discord_id) ON DELETE SET NULL,
                used_by TEXT REFERENCES discord_users(discord_id) ON DELETE SET NULL,
                used_at TIMESTAMP,
                revoked_at TIMESTAMP,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS auth_sessions (
                token_hash TEXT PRIMARY KEY,
                discord_id TEXT REFERENCES discord_users(discord_id) ON DELETE CASCADE,
                expires_at TIMESTAMP NOT NULL
            );
        `);
        await dbClient.query('ALTER TABLE discord_users ADD COLUMN IF NOT EXISTS roblox_id TEXT');
        await dbClient.query('ALTER TABLE discord_users ADD COLUMN IF NOT EXISTS roblox_username TEXT');
        await dbClient.query('ALTER TABLE matches ADD COLUMN IF NOT EXISTS forfeit_previous_home_score INT');
        await dbClient.query('ALTER TABLE matches ADD COLUMN IF NOT EXISTS forfeit_previous_away_score INT');
        await dbClient.query('ALTER TABLE matches ADD COLUMN IF NOT EXISTS forfeit_previous_status TEXT');
        await dbClient.query('ALTER TABLE matches ADD COLUMN IF NOT EXISTS forfeit_previous_is_locked BOOLEAN');
        await dbClient.query("ALTER TABLE teams ADD COLUMN IF NOT EXISTS short_name TEXT NOT NULL DEFAULT ''");
        await dbClient.query("ALTER TABLE teams ADD COLUMN IF NOT EXISTS color TEXT NOT NULL DEFAULT '#13236b'");
        await dbClient.query("UPDATE teams SET short_name = name WHERE trim(short_name) = ''");
        await dbClient.query(`
            CREATE TABLE IF NOT EXISTS stadiums (
                id SERIAL PRIMARY KEY,
                name TEXT UNIQUE NOT NULL,
                image_data TEXT,
                image_file TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        `);
        await dbClient.query('ALTER TABLE stadiums ADD COLUMN IF NOT EXISTS image_file TEXT');
        // Obrázky dříve uložené přímo v databázi se mažou.
        await dbClient.query('UPDATE stadiums SET image_data = NULL WHERE image_data IS NOT NULL');
        await dbClient.query(`
            INSERT INTO stadiums (name)
            SELECT DISTINCT trim(stadium)
            FROM matches
            WHERE stadium IS NOT NULL
              AND trim(stadium) <> ''
              AND upper(trim(stadium)) NOT IN ('TBD', 'TBA')
            ON CONFLICT (name) DO NOTHING
        `);
        await dbClient.query('ALTER TABLE discord_invites ADD COLUMN IF NOT EXISTS token_encrypted TEXT');
        await dbClient.query('ALTER TABLE suspensions ADD COLUMN IF NOT EXISTS match_id INT');

        await dbClient.query(
            `INSERT INTO site_settings (key, value) VALUES
                ('competition_visibility_nadstavba', '0'),
                ('competition_visibility_baraz', '0'),
                ('competition_visibility_molcup', '0')
             ON CONFLICT DO NOTHING`
        );
        console.log('✅ PostgreSQL databáze na Supabase byla úspěšně inicializována.');
        isDatabaseReady = true;
        scheduleAuditLogCleanup();
        startConfiguredSyncs();
    } catch (err) {
        console.error('❌ Chyba při inicializaci Supabase databáze:', err.message);
    }
}

function initSqliteDatabase() {
    if (!fs.existsSync(SCHEMA_PATH)) {
        console.warn(`⚠️ Soubor schema.sql nebyl nalezen na cestě: ${SCHEMA_PATH}`);
        return;
    }

    try {
        const schemaSql = fs.readFileSync(SCHEMA_PATH, 'utf8');
        dbClient.exec(schemaSql);

        const legacyStadiums = dbClient.prepare(`
            SELECT DISTINCT trim(stadium) AS name
            FROM matches
            WHERE stadium IS NOT NULL
              AND trim(stadium) <> ''
              AND upper(trim(stadium)) NOT IN ('TBD', 'TBA')
        `).all();
        const insertLegacyStadium = dbClient.prepare('INSERT OR IGNORE INTO stadiums (name) VALUES (?)');
        legacyStadiums.forEach(stadium => insertLegacyStadium.run(stadium.name));
        ensureDatabaseColumn('stadiums', 'image_file', 'TEXT');
        // Obrázky dříve uložené přímo v databázi se mažou.
        dbClient.prepare('UPDATE stadiums SET image_data = NULL WHERE image_data IS NOT NULL').run();
        ensureDatabaseColumn('teams', 'short_name', "TEXT NOT NULL DEFAULT ''");
        dbClient.prepare("UPDATE teams SET short_name = name WHERE trim(short_name) = ''").run();
        ensureDatabaseColumn('teams', 'logo', 'TEXT');
        ensureDatabaseColumn('teams', 'color', "TEXT NOT NULL DEFAULT '#13236b'");
        ensureDatabaseColumn('players', 'is_transfer_banned', 'BOOLEAN DEFAULT 0');
        ensureDatabaseColumn('players', 'discord_id', 'TEXT');
        ensureDatabaseColumn('players', 'roblox_id', 'TEXT');
        ensureDatabaseColumn('players', 'transfer_ban_until', 'TEXT');
        ensureDatabaseColumn('players', 'is_archived', 'BOOLEAN NOT NULL DEFAULT 0');
        
        dbClient.prepare('CREATE UNIQUE INDEX IF NOT EXISTS idx_players_discord_id ON players(discord_id) WHERE discord_id IS NOT NULL').run();
        dbClient.prepare('CREATE UNIQUE INDEX IF NOT EXISTS idx_players_roblox_id ON players(roblox_id) WHERE roblox_id IS NOT NULL').run();
        
        dbClient.prepare("INSERT OR IGNORE INTO site_settings (key, value) VALUES ('competition_visibility_nadstavba', '0')").run();
        dbClient.prepare("INSERT OR IGNORE INTO site_settings (key, value) VALUES ('competition_visibility_baraz', '0')").run();
        dbClient.prepare("INSERT OR IGNORE INTO site_settings (key, value) VALUES ('competition_visibility_molcup', '0')").run();
        ensureDatabaseColumn('matches', 'home_penalty_score', 'INTEGER DEFAULT 0');
        ensureDatabaseColumn('matches', 'away_penalty_score', 'INTEGER DEFAULT 0');
        ensureDatabaseColumn('matches', 'forfeit_previous_home_score', 'INTEGER');
        ensureDatabaseColumn('matches', 'forfeit_previous_away_score', 'INTEGER');
        ensureDatabaseColumn('matches', 'forfeit_previous_status', 'TEXT');
        ensureDatabaseColumn('matches', 'forfeit_previous_is_locked', 'BOOLEAN');
        ensureDatabaseColumn('discord_users', 'roblox_id', 'TEXT');
        ensureDatabaseColumn('discord_users', 'roblox_username', 'TEXT');
        ensureDatabaseColumn('discord_invites', 'revoked_at', 'DATETIME');
        ensureDatabaseColumn('discord_invites', 'token_encrypted', 'TEXT');
        ensureDatabaseColumn('trainers', 'role', "TEXT NOT NULL DEFAULT 'Coach'");
        ensureDatabaseColumn('referees', 'discord_id', 'TEXT');
        ensureDatabaseColumn('suspensions', 'match_id', 'INTEGER');
        dbClient.prepare('CREATE UNIQUE INDEX IF NOT EXISTS idx_referees_discord_id ON referees(discord_id)').run();
        
        console.log('✅ Schéma SQLite databáze bylo ověřeno a inicializováno.');
        isDatabaseReady = true;
        scheduleAuditLogCleanup();
        startConfiguredSyncs();
    } catch (migrationError) {
        console.error('❌ Nepodařilo se aktualizovat schéma SQLite databáze:', migrationError.message);
    }
}

function ensureDatabaseColumn(table, column, declaration) {
    if (isPostgres) return;
    const columns = dbClient.prepare(`PRAGMA table_info(${table})`).all();
    if (!columns.some(item => item.name === column)) {
        dbClient.prepare(`ALTER TABLE ${table} ADD COLUMN ${column} ${declaration}`).run();
    }
}

function scheduleAuditLogCleanup() {
    const cleanup = async () => {
        const retentionCutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
            .toISOString().slice(0, 19).replace('T', ' ');
        try {
            // Staré záznamy z doby před webhookem se postupně mažou.
            await dbRun('DELETE FROM audit_logs WHERE created_at < ?', [retentionCutoff]);
            await dbRun('DELETE FROM dk_audit_logs WHERE created_at < ?', [retentionCutoff]);
        } catch (error) {
            console.error('Nepodařilo se odstranit auditní záznamy starší 30 dní:', error.message);
        }
    };
    void cleanup();
    const cleanupTimer = setInterval(cleanup, 24 * 60 * 60 * 1000);
    cleanupTimer.unref?.();
}

function validateTeamLogo(logo) {
    if (logo === undefined || logo === null || logo === '') return { valid: true, value: null };
    if (typeof logo !== 'string' || logo.length > 1_400_000) return { valid: false };
    const match = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(logo);
    if (!match) return { valid: false };
    const image = Buffer.from(match[1], 'base64');
    const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    if (image.length > 1_000_000 || image.length < 24 || !image.subarray(0, 8).equals(pngSignature) ||
        image.toString('ascii', 12, 16) !== 'IHDR') return { valid: false };
    const width = image.readUInt32BE(16);
    const height = image.readUInt32BE(20);
    if (!width || width !== height || width > 1024) return { valid: false };
    return { valid: true, value: logo };
}

// Obrázky stadionů jsou soubory v repozitáři, do databáze se ukládá jen jejich název.
const STADIUM_IMAGES_DIR = path.join(__dirname, 'assets', 'stadiums');

function listStadiumImages() {
    try {
        return fs.readdirSync(STADIUM_IMAGES_DIR)
            .filter(file => /\.(webp|png|jpe?g)$/i.test(file))
            .sort((a, b) => a.localeCompare(b, 'cs'));
    } catch (error) {
        if (error.code === 'ENOENT') return [];
        throw error;
    }
}

function normalizeTeamName(name) {
    return String(name || '').trim().toLocaleLowerCase('cs-CZ');
}

function normalizeDiscordUsername(username) {
    return String(username ?? '').replace(/\\/g, '').trim();
}

function parseTransferBanExpiry(value) {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value !== 'number' && typeof value !== 'string') {
        throw new Error('expires_at musí být datum, časová značka nebo null.');
    }
    const numericValue = typeof value === 'number' || /^\d+$/.test(value) ? Number(value) : null;
    const timestamp = numericValue === null
        ? Date.parse(value)
        : numericValue > 100000000000 ? numericValue : numericValue * 1000;
    if (!Number.isFinite(timestamp)) throw new Error('Hráč má neplatné expires_at.');
    return new Date(timestamp).toISOString();
}

function validateBotPlayers(payload) {
    if (!payload || payload.complete !== true || !Array.isArray(payload.players)) {
        throw new Error('Bot musí vrátit úplný snapshot ve tvaru { complete: true, players: [...] }.');
    }

    const discordIds = new Set();
    const robloxNames = new Set();
    const robloxIds = new Set();
    return payload.players.map((player, index) => {
        if (!player || typeof player !== 'object') {
            throw new Error(`Záznam hráče č. ${index + 1} není platný objekt.`);
        }
        const discordId = String(player.discord_id || '').trim();
        const discordNick = normalizeDiscordUsername(player.discord_username);
        const robloxNick = String(player.roblox_username || '').trim();
        if (!/^\d{17,20}$/.test(discordId) || !discordNick || !robloxNick) {
            throw new Error(`Hráč č. ${index + 1} nemá platné discord_id, discord_username nebo roblox_username.`);
        }
        const normalizedRobloxName = robloxNick.toLocaleLowerCase('cs-CZ');
        if (discordIds.has(discordId) || robloxNames.has(normalizedRobloxName)) {
            throw new Error(`Bot vrátil duplicitního hráče: ${robloxNick}.`);
        }
        discordIds.add(discordId);
        robloxNames.add(normalizedRobloxName);
        if (!Object.prototype.hasOwnProperty.call(player, 'current_team') ||
            (player.current_team !== null &&
                (typeof player.current_team !== 'string' || !player.current_team.trim()))) {
            throw new Error(`Hráč ${robloxNick} má neplatné current_team.`);
        }
        if (!Object.prototype.hasOwnProperty.call(player, 'expires_at')) {
            throw new Error(`Hráč ${robloxNick} nemá pole expires_at.`);
        }
        const robloxId = player.roblox_id === null || player.roblox_id === undefined || player.roblox_id === ''
            ? null
            : String(player.roblox_id).trim();
        if (robloxId && !/^\d+$/.test(robloxId)) {
            throw new Error(`Hráč ${robloxNick} má neplatné roblox_id.`);
        }
        if (robloxId && robloxIds.has(robloxId)) {
            throw new Error(`Bot vrátil duplicitní Roblox ID: ${robloxId}.`);
        }
        if (robloxId) robloxIds.add(robloxId);
        const transferBanUntil = parseTransferBanExpiry(player.expires_at);
        return {
            discordId,
            discordNick,
            robloxNick,
            robloxId,
            currentTeam: String(player.current_team || '').trim(),
            transferBanUntil,
            isTransferBanned: Boolean(transferBanUntil && Date.parse(transferBanUntil) > Date.now())
        };
    });
}

// Když bot pošle totéž a v portálu se nic nezměnilo, databáze se vůbec nečte.
// Jednou za čas se přesto projde celá tabulka (pojistka pro ruční úpravy).
const SYNC_RECONCILE_MS = 6 * 60 * 60 * 1000;

function createSyncGuard(tables) {
    let last = null;
    return data => {
        const key = crypto.createHash('sha1').update(JSON.stringify(data)).digest('hex') + versionOf(tables);
        return {
            previous: last && last.key === key && Date.now() - last.at < SYNC_RECONCILE_MS ? last.result : null,
            remember: result => { last = { key, result, at: Date.now() }; }
        };
    };
}

const checkPlayerSync = createSyncGuard(['players', 'teams']);
const checkRefereeSync = createSyncGuard(['referees', 'discord_users', 'discord_user_roles']);

async function synchronizePlayersFromBot() {
    playerSyncStatus.lastAttemptAt = new Date().toISOString();
    if (!playerSyncStatus.enabled) throw new Error('Hráčská synchronizace není nakonfigurována.');
    
    const apiUrl = new URL(PLAYER_BOT_API_URL);
    if (apiUrl.username || apiUrl.password || apiUrl.search || apiUrl.hash) {
        throw new Error('PLAYER_BOT_API_URL nesmí obsahovat přihlašovací údaje, query parametry ani fragment.');
    }
    
    if (apiUrl.protocol !== 'https:') {
        throw new Error('PLAYER_BOT_API_URL musí používat HTTPS.');
    }
    const response = await fetch(apiUrl, {
        headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${PLAYER_BOT_API_TOKEN}`
        },
        redirect: 'error',
        signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error(`Hráčský bot vrátil HTTP ${response.status}.`);
    if (!response.headers.get('content-type')?.includes('application/json')) {
        throw new Error('Hráčský bot nevrátil JSON.');
    }
    const responseSize = Number(response.headers.get('content-length'));
    if (Number.isFinite(responseSize) && responseSize > 10_000_000) {
        throw new Error('Snapshot hráčů překročil limit 10 MB.');
    }
    const reader = response.body?.getReader();
    if (!reader) throw new Error('Odpověď hráčského bota nemá čitelné tělo.');
    const responseChunks = [];
    let totalBytes = 0;
    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > 10_000_000) {
            await reader.cancel();
            throw new Error('Snapshot hráčů překročil limit 10 MB.');
        }
        responseChunks.push(Buffer.from(value));
    }
    const responseText = Buffer.concat(responseChunks).toString('utf8');
    let payload;
    try {
        payload = JSON.parse(responseText);
    } catch {
        throw new Error('Hráčský bot vrátil neplatný JSON.');
    }
    const players = validateBotPlayers(payload);
    const guard = checkPlayerSync(players);
    const result = guard.previous || await withDatabaseTransaction(async () => {
        const teams = await dbAll('SELECT id, name FROM teams');
        const teamsByName = new Map();
        for (const team of teams) {
            const key = normalizeTeamName(team.name);
            if (teamsByName.has(key)) throw new Error(`Názvy týmů jsou nejednoznačné: ${team.name}.`);
            teamsByName.set(key, team.id);
        }
        const existingPlayers = await dbAll(
            'SELECT id, discord_id, roblox_id, roblox_nick, is_archived FROM players'
        );
        const byDiscordId = new Map(existingPlayers.filter(player => player.discord_id)
            .map(player => [player.discord_id, player]));
        const byRobloxId = new Map(existingPlayers.filter(player => player.roblox_id)
            .map(player => [player.roblox_id, player]));
        const legacyByRobloxName = new Map(existingPlayers
            .filter(player => !player.is_archived && !player.discord_id && !player.roblox_id)
            .map(player => [
            player.roblox_nick.toLocaleLowerCase('cs-CZ'), player
            ]));
        const activePlayerIds = new Set();
        const updates = [];

        for (const player of players) {
            const teamKey = normalizeTeamName(player.currentTeam);
            const teamId = teamKey ? teamsByName.get(teamKey) : null;
            if (teamKey && teamId === undefined) {
                throw new Error(`Tým „${player.currentTeam}“ hráče ${player.robloxNick} v portálu neexistuje.`);
            }
            const existing = byDiscordId.get(player.discordId) ||
                (player.robloxId ? byRobloxId.get(player.robloxId) : null) ||
                legacyByRobloxName.get(player.robloxNick.toLocaleLowerCase('cs-CZ'));
            if (existing) {
                activePlayerIds.add(existing.id);
                updates.push({ ...player, teamId: teamId ?? null, id: existing.id });
            } else {
                updates.push({ ...player, teamId: teamId ?? null, id: null });
            }
        }

        const incomingNames = new Set(players.map(player => player.robloxNick.toLocaleLowerCase('cs-CZ')));
        for (const player of existingPlayers) {
            if (!activePlayerIds.has(player.id) &&
                incomingNames.has(player.roblox_nick.toLocaleLowerCase('cs-CZ'))) {
                throw new Error(`Roblox username ${player.roblox_nick} je již používán archivovaným záznamem.`);
            }
        }

        for (const player of updates) {
            if (player.id) {
                const current = existingPlayers.find(existing => existing.id === player.id);
                if (current && current.roblox_nick !== player.robloxNick) {
                    await dbRun('UPDATE players SET roblox_nick = ? WHERE id = ?', [
                        `__cvfl_sync_pending_${player.id}_${crypto.randomUUID()}`, player.id
                    ]);
                }
            }
        }

        for (const player of updates) {
            if (player.id) {
                await dbRun(
                    `UPDATE players SET team_id = ?, roblox_nick = ?, discord_nick = ?, discord_id = ?,
                        roblox_id = ?, is_transfer_banned = ?, transfer_ban_until = ?, is_archived = FALSE,
                        updated_at = CURRENT_TIMESTAMP
                     WHERE id = ? AND (team_id IS DISTINCT FROM ? OR roblox_nick IS DISTINCT FROM ?
                        OR discord_nick IS DISTINCT FROM ? OR discord_id IS DISTINCT FROM ?
                        OR roblox_id IS DISTINCT FROM ? OR is_transfer_banned IS DISTINCT FROM ?
                        OR transfer_ban_until IS DISTINCT FROM ? OR is_archived IS DISTINCT FROM FALSE)`,
                    [player.teamId, player.robloxNick, player.discordNick, player.discordId,
                        player.robloxId, player.isTransferBanned, player.transferBanUntil, player.id,
                        player.teamId, player.robloxNick, player.discordNick, player.discordId,
                        player.robloxId, player.isTransferBanned, player.transferBanUntil]
                );
            } else {
                const inserted = await dbRun(
                    `INSERT INTO players
                        (team_id, roblox_nick, discord_nick, discord_id, roblox_id,
                         is_transfer_banned, transfer_ban_until, is_archived)
                     VALUES (?, ?, ?, ?, ?, ?, ?, FALSE)`,
                    [player.teamId, player.robloxNick, player.discordNick, player.discordId,
                        player.robloxId, player.isTransferBanned, player.transferBanUntil]
                );
                activePlayerIds.add(inserted.lastID);
            }
        }

        let archivedPlayers = 0;
        for (const player of existingPlayers) {
            if (!activePlayerIds.has(player.id)) {
                const archived = await dbRun(
                    `UPDATE players SET team_id = NULL, is_transfer_banned = FALSE,
                        transfer_ban_until = NULL, is_archived = TRUE, updated_at = CURRENT_TIMESTAMP
                     WHERE id = ? AND is_archived = FALSE`,
                    [player.id]
                );
                archivedPlayers += archived.changes;
            }
        }
        return { syncedPlayers: players.length, archivedPlayers };
    });
    if (!guard.previous) guard.remember(result);

    playerSyncStatus.lastSuccessAt = new Date().toISOString();
    playerSyncStatus.lastError = null;
    playerSyncStatus.syncedPlayers = result.syncedPlayers;
    playerSyncStatus.archivedPlayers = result.archivedPlayers;
    return result;
}

async function runPlayerSync() {
    if (playerSyncInProgress) return null;
    playerSyncInProgress = true;
    try {
        return await synchronizePlayersFromBot();
    } catch (error) {
        playerSyncStatus.lastError = error.message;
        console.error(`[CVFL Player Sync] Synchronizace selhala: ${error.message}`);
        throw error;
    } finally {
        playerSyncInProgress = false;
    }
}

function validateBotReferees(payload) {
    if (!payload || payload.complete !== true || !Array.isArray(payload.referees)) {
        throw new Error('Bot rozhodčích musí vrátit úplný snapshot ve tvaru { complete: true, referees: [...] }.');
    }
    const discordIds = new Set();
    const robloxNames = new Set();

    return payload.referees.map((row, index) => {
        const discordId = typeof row.discord_id === 'string' ? row.discord_id.trim() : '';
        const discordNick = normalizeDiscordUsername(row.discord_name);
        const robloxNick = String(row.roblox_name ?? '').trim();
        const licenseMatch = /^(?:Licence\s*)?([ABC])$/i.exec(String(row.license_type ?? '').trim());
        const suspendedValue = Number(row.is_suspended);
        if (!/^\d{17,20}$/.test(discordId) || !discordNick || !robloxNick || !licenseMatch ||
            ![0, 1].includes(suspendedValue)) {
            throw new Error(`Záznam rozhodčího č. ${index + 1} v databázi bota není platný.`);
        }

        const normalizedRobloxName = robloxNick.toLocaleLowerCase('cs-CZ');
        if (discordIds.has(discordId) || robloxNames.has(normalizedRobloxName)) {
            throw new Error(`Databáze bota obsahuje duplicitní účet rozhodčího: ${robloxNick}.`);
        }
        discordIds.add(discordId);
        robloxNames.add(normalizedRobloxName);

        return {
            discordId,
            discordNick,
            robloxNick,
            license: licenseMatch[1].toUpperCase(),
            status: suspendedValue === 1 ? 'Suspended' : 'Active',
            suspensionReason: String(row.suspension_reason ?? '').trim() || null
        };
    });
}

function createRefereeSyncPlan(referees, existingReferees) {
    if (existingReferees.length > 0 && referees.length === 0) {
        throw new Error('Prázdný seznam rozhodčích nebyl synchronizován, aby nedošlo k odebrání všech licencí.');
    }

    const byDiscordId = new Map(existingReferees
        .filter(referee => referee.discord_id)
        .map(referee => [referee.discord_id, referee]));
    const byRobloxName = new Map(existingReferees.map(referee => [
        referee.roblox_nick.toLocaleLowerCase('cs-CZ'),
        referee
    ]));
    const activeIds = new Set();
    const updates = referees.map(referee => {
        const byDiscord = byDiscordId.get(referee.discordId);
        const byRoblox = byRobloxName.get(referee.robloxNick.toLocaleLowerCase('cs-CZ'));
        if (byDiscord && byRoblox && byDiscord.id !== byRoblox.id) {
            throw new Error(`Discord ID a Roblox účet ${referee.robloxNick} patří v portálu různým záznamům.`);
        }
        const existing = byDiscord || byRoblox || null;
        if (!existing) return { referee, id: null, oldDiscordId: null, isDelegate: false };
        activeIds.add(existing.id);
        return {
            referee,
            id: existing.id,
            oldDiscordId: existing.discord_id,
            isDelegate: Boolean(existing.is_delegate)
        };
    });
    const removed = existingReferees.filter(referee => !activeIds.has(referee.id));
    return { updates, removed };
}

async function applyRefereeSyncPlanPostgres(plan, transactionClient) {
    for (const item of plan.updates) {
        const referee = item.referee;
        if (item.id) {
            await dbRun(
                `UPDATE referees SET
                    roblox_nick = ?, discord_nick = ?, license = ?, status = ?,
                    suspension_reason = ?, discord_id = ?, updated_at = CURRENT_TIMESTAMP
                 WHERE id = ? AND (roblox_nick IS DISTINCT FROM ? OR discord_nick IS DISTINCT FROM ?
                    OR license IS DISTINCT FROM ? OR status IS DISTINCT FROM ?
                    OR suspension_reason IS DISTINCT FROM ? OR discord_id IS DISTINCT FROM ?)`,
                [referee.robloxNick, referee.discordNick, referee.license, referee.status,
                    referee.suspensionReason, referee.discordId, item.id,
                    referee.robloxNick, referee.discordNick, referee.license, referee.status,
                    referee.suspensionReason, referee.discordId],
                transactionClient
            );
            if (item.oldDiscordId && item.oldDiscordId !== referee.discordId) {
                await removeRefereeRoles(item.oldDiscordId, transactionClient);
            }
        } else {
            await dbRun(
                `INSERT INTO referees
                    (roblox_nick, discord_nick, license, status, suspension_reason, discord_id, is_delegate)
                 VALUES (?, ?, ?, ?, ?, ?, FALSE)`,
                [referee.robloxNick, referee.discordNick, referee.license, referee.status,
                    referee.suspensionReason, referee.discordId],
                transactionClient
            );
        }
        await syncRegisteredRefereeRole(referee.discordId, true, transactionClient);
        await syncRegisteredDelegateRole(referee.discordId, item.isDelegate, transactionClient);
    }

    for (const referee of plan.removed) {
        await dbRun('DELETE FROM referees WHERE id = ?', [referee.id], transactionClient);
        await removeRefereeRoles(referee.discord_id, transactionClient);
    }
}

function applyRefereeSyncPlanSqlite(referees) {
    const run = (sql, params = []) => dbClient.prepare(sql).run(
        params.map(value => typeof value === 'boolean' ? Number(value) : value)
    );
    const get = (sql, params = []) => dbClient.prepare(sql).get(params);
    const all = (sql, params = []) => dbClient.prepare(sql).all(params);
    const transaction = dbClient.transaction(() => {
        const plan = createRefereeSyncPlan(referees, all(
            'SELECT id, discord_id, roblox_nick, is_delegate FROM referees'
        ));

        for (const item of plan.updates) {
            const referee = item.referee;
            if (item.id) {
                run(
                    `UPDATE referees SET
                        roblox_nick = ?, discord_nick = ?, license = ?, status = ?,
                        suspension_reason = ?, discord_id = ?, updated_at = CURRENT_TIMESTAMP
                     WHERE id = ?`,
                    [referee.robloxNick, referee.discordNick, referee.license, referee.status,
                        referee.suspensionReason, referee.discordId, item.id]
                );
                if (item.oldDiscordId && item.oldDiscordId !== referee.discordId) {
                    run(
                        "DELETE FROM discord_user_roles WHERE discord_id = ? AND role IN ('Referee', 'Delegate')",
                        [item.oldDiscordId]
                    );
                    pruneRolelessAccount(item.oldDiscordId);
                }
            } else {
                run(
                    `INSERT INTO referees
                        (roblox_nick, discord_nick, license, status, suspension_reason, discord_id, is_delegate)
                     VALUES (?, ?, ?, ?, ?, ?, FALSE)`,
                    [referee.robloxNick, referee.discordNick, referee.license, referee.status,
                        referee.suspensionReason, referee.discordId]
                );
            }
            const account = get('SELECT discord_id FROM discord_users WHERE discord_id = ?', [referee.discordId]);
            if (account) {
                run(
                    'INSERT INTO discord_user_roles (discord_id, role) VALUES (?, ?) ON CONFLICT DO NOTHING',
                    [referee.discordId, 'Referee']
                );
                if (item.isDelegate) {
                    run(
                        'INSERT INTO discord_user_roles (discord_id, role) VALUES (?, ?) ON CONFLICT DO NOTHING',
                        [referee.discordId, 'Delegate']
                    );
                } else {
                    run('DELETE FROM discord_user_roles WHERE discord_id = ? AND role = ?', [
                        referee.discordId, 'Delegate'
                    ]);
                }
            }
        }

        for (const referee of plan.removed) {
            run('DELETE FROM referees WHERE id = ?', [referee.id]);
            if (!referee.discord_id) continue;
            run(
                "DELETE FROM discord_user_roles WHERE discord_id = ? AND role IN ('Referee', 'Delegate')",
                [referee.discord_id]
            );
            pruneRolelessAccount(referee.discord_id);
        }

        return { syncedReferees: plan.updates.length, removedReferees: plan.removed.length };
    });
    const result = transaction();
    invalidateStateCache();
    authVersion++;
    return result;

    function pruneRolelessAccount(discordId) {
        if (!discordId || discordId === OWNER_DISCORD_ID) return;
        const remainingRoles = get(
            'SELECT COUNT(*) AS count FROM discord_user_roles WHERE discord_id = ?',
            [discordId]
        );
        if (Number(remainingRoles.count) === 0) {
            run('DELETE FROM auth_sessions WHERE discord_id = ?', [discordId]);
            run('UPDATE referees SET discord_id = NULL WHERE discord_id = ?', [discordId]);
            run('DELETE FROM discord_users WHERE discord_id = ?', [discordId]);
        }
    }
}

async function synchronizeRefereesFromBot() {
    refereeSyncStatus.lastAttemptAt = new Date().toISOString();
    if (!REFEREE_BOT_API_URL || !REFEREE_BOT_API_TOKEN) {
        throw new Error('Nastavte REFEREE_BOT_API_URL a REFEREE_BOT_API_TOKEN v prostředí backendu.');
    }
    if (!isDatabaseReady) throw new Error('Databáze portálu ještě není připravena.');

    let apiUrl;
    try {
        apiUrl = new URL(REFEREE_BOT_API_URL);
    } catch {
        throw new Error('REFEREE_BOT_API_URL není platná URL.');
    }
    if (apiUrl.username || apiUrl.password || apiUrl.search || apiUrl.hash) {
        throw new Error('REFEREE_BOT_API_URL nesmí obsahovat přihlašovací údaje, query parametry ani fragment.');
    }
    if (!['http:', 'https:'].includes(apiUrl.protocol)) {
        throw new Error('REFEREE_BOT_API_URL musí používat HTTP nebo HTTPS.');
    }

    let response;
    try {
        response = await fetch(apiUrl, {
            headers: {
                Accept: 'application/json',
                Authorization: `Bearer ${REFEREE_BOT_API_TOKEN}`
            },
            redirect: 'manual',
            signal: AbortSignal.timeout(15000)
        });
    } catch (error) {
        const cause = error.cause;
        const reason = cause?.code
            ? `${cause.code}${cause.message ? `: ${cause.message}` : ''}`
            : error.message;
        throw new Error(
            `Nepodařilo se připojit k API rozhodčích ${apiUrl.origin}${apiUrl.pathname}: ${reason}. ` +
            'Ověřte, že je endpoint dostupný z backend hostingu, URL obsahuje správný port/cestu a služba přijímá HTTP(S) spojení.'
        );
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location');
        let redirectUrl;
        try {
            redirectUrl = location ? new URL(location, apiUrl) : null;
        } catch {
            redirectUrl = null;
        }
        if (!redirectUrl ||
            apiUrl.protocol !== 'http:' ||
            redirectUrl.protocol !== 'https:' ||
            redirectUrl.hostname !== apiUrl.hostname ||
            redirectUrl.port) {
            throw new Error('API rozhodčích přesměrovalo na nepovolenou adresu. Je povoleno pouze přesměrování HTTP na HTTPS na stejném hostu.');
        }
        try {
            response = await fetch(redirectUrl, {
                headers: {
                    Accept: 'application/json',
                    Authorization: `Bearer ${REFEREE_BOT_API_TOKEN}`
                },
                redirect: 'error',
                signal: AbortSignal.timeout(15000)
            });
        } catch (error) {
            const cause = error.cause;
            const reason = cause?.code
                ? `${cause.code}${cause.message ? `: ${cause.message}` : ''}`
                : error.message;
            throw new Error(`Nepodařilo se připojit k HTTPS API rozhodčích ${redirectUrl.origin}${redirectUrl.pathname}: ${reason}.`);
        }
    }
    if (!response.ok) throw new Error(`Bot rozhodčích vrátil HTTP ${response.status}.`);
    if (!response.headers.get('content-type')?.includes('application/json')) {
        throw new Error('Bot rozhodčích nevrátil JSON.');
    }
    const responseSize = Number(response.headers.get('content-length'));
    if (Number.isFinite(responseSize) && responseSize > 2_000_000) {
        throw new Error('Snapshot rozhodčích překročil limit 2 MB.');
    }
    const reader = response.body?.getReader();
    if (!reader) throw new Error('Odpověď bota rozhodčích nemá čitelné tělo.');
    const responseChunks = [];
    let totalBytes = 0;
    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > 2_000_000) {
            await reader.cancel();
            throw new Error('Snapshot rozhodčích překročil limit 2 MB.');
        }
        responseChunks.push(Buffer.from(value));
    }
    let payload;
    try {
        payload = JSON.parse(Buffer.concat(responseChunks).toString('utf8'));
    } catch {
        throw new Error('Bot rozhodčích vrátil neplatný JSON.');
    }
    const referees = validateBotReferees(payload);
    const guard = checkRefereeSync(referees);
    const result = guard.previous || (isPostgres
        ? await withDatabaseTransaction(async transactionClient => {
            const existingReferees = await dbAll(
                'SELECT id, discord_id, roblox_nick, is_delegate FROM referees',
                [],
                transactionClient
            );
            const plan = createRefereeSyncPlan(referees, existingReferees);
            await applyRefereeSyncPlanPostgres(plan, transactionClient);
            return { syncedReferees: plan.updates.length, removedReferees: plan.removed.length };
        })
        : applyRefereeSyncPlanSqlite(referees));
    if (!guard.previous) guard.remember(result);
    refereeSyncStatus.lastSuccessAt = new Date().toISOString();
    refereeSyncStatus.lastError = null;
    refereeSyncStatus.syncedReferees = result.syncedReferees;
    refereeSyncStatus.removedReferees = result.removedReferees;
    return result;
}

async function runRefereeSync() {
    if (refereeSyncInProgress) return null;
    refereeSyncInProgress = true;
    try {
        const result = await synchronizeRefereesFromBot();
        lastLoggedRefereeSyncError = null;
        return result;
    } catch (error) {
        refereeSyncStatus.lastError = error.message;
        if (lastLoggedRefereeSyncError !== error.message) {
            console.error(`[CVFL Referee Sync] Synchronizace selhala: ${error.message}`);
            lastLoggedRefereeSyncError = error.message;
        }
        throw error;
    } finally {
        refereeSyncInProgress = false;
    }
}

function parseCookies(req) {
    return Object.fromEntries((req.headers.cookie || '').split(';').map(cookie => {
        const separator = cookie.indexOf('=');
        if (separator < 0) return ['', ''];
        return [cookie.slice(0, separator).trim(), cookie.slice(separator + 1).trim()];
    }).filter(([key]) => key));
}

function authCookieOptions(maxAge, req) {
    const isSecure = req?.secure || req?.headers?.['x-forwarded-proto'] === 'https' ||
        process.env.NODE_ENV === 'production' || process.env.DISCORD_REDIRECT_URI?.startsWith('https://');
    const cookieDomain = req ? getOAuthStateCookieDomain(req) : null;
    return [
        'Path=/',
        'HttpOnly',
        'SameSite=Lax',
        isSecure ? 'Secure' : '',
        cookieDomain ? `Domain=${cookieDomain}` : '',
        `Max-Age=${maxAge}`
    ].filter(Boolean).join('; ');
}

function getOAuthCallbackHost() {
    return new URL(
        process.env.DISCORD_REDIRECT_URI || 'https://portal.cvfl.cz/api/auth/discord/callback'
    ).hostname;
}

function getOAuthStateCookieDomain(req) {
    const callbackHost = getOAuthCallbackHost();
    const requestHost = req.hostname.toLowerCase();
    if (requestHost === callbackHost || requestHost.endsWith(`.${callbackHost}`)) return callbackHost;
    if (callbackHost.endsWith(`.${requestHost}`)) return requestHost;
    return null;
}

function oauthStateCookieOptions(maxAge, req) {
    const isSecure = req?.secure || req?.headers?.['x-forwarded-proto'] === 'https' ||
        process.env.NODE_ENV === 'production' || process.env.DISCORD_REDIRECT_URI?.startsWith('https://');
    const cookieDomain = getOAuthStateCookieDomain(req);
    return [
        'Path=/',
        'HttpOnly',
        isSecure ? 'SameSite=None' : 'SameSite=Lax',
        isSecure ? 'Secure' : '',
        cookieDomain ? `Domain=${cookieDomain}` : '',
        `Max-Age=${maxAge}`
    ].filter(Boolean).join('; ');
}

function getFrontendOrigin() {
    const callbackOrigin = new URL(
        process.env.DISCORD_REDIRECT_URI || 'https://portal.cvfl.cz/api/auth/discord/callback'
    ).origin;
    const configuredOrigin = process.env.APP_ORIGIN;
    const frontendUrl = new URL(configuredOrigin || callbackOrigin);
    if (frontendUrl.hostname.toLowerCase().startsWith('api.')) {
        frontendUrl.hostname = frontendUrl.hostname.slice('api.'.length);
    }
    return frontendUrl.origin;
}

const AUTH_RETURN_ORIGINS = new Map([
    ['admin', 'https://admin.cvfl.cz'],
    ['komise', 'https://komise.cvfl.cz'],
    ['rozhodci', 'https://rozhodci.cvfl.cz']
]);

function parseReturnTo(value) {
    return AUTH_RETURN_ORIGINS.has(value) ? value : undefined;
}

function getAuthReturnOrigin(returnTo) {
    return AUTH_RETURN_ORIGINS.get(returnTo) || getFrontendOrigin();
}

function authErrorUrl(code, returnTo) {
    return `${getAuthReturnOrigin(returnTo)}/?authError=${encodeURIComponent(code)}`;
}

function getSessionSecret() {
    return process.env.SESSION_SECRET || 'cvfl_portal_fallback_secret_key_32bytes_long!';
}

function encryptInviteToken(token) {
    const key = crypto.createHash('sha256').update(getSessionSecret()).digest();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
    return [iv, cipher.getAuthTag(), ciphertext].map(part => part.toString('hex')).join(':');
}

function decryptInviteToken(encryptedToken) {
    const [ivHex, tagHex, ciphertextHex] = String(encryptedToken).split(':');
    if (!/^[a-f0-9]{24}$/.test(ivHex || '') ||
        !/^[a-f0-9]{32}$/.test(tagHex || '') ||
        !/^[a-f0-9]{128}$/.test(ciphertextHex || '')) {
        throw new Error('Uložená pozvánka má neplatný formát.');
    }
    const key = crypto.createHash('sha256').update(getSessionSecret()).digest();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    return Buffer.concat([
        decipher.update(Buffer.from(ciphertextHex, 'hex')),
        decipher.final()
    ]).toString('utf8');
}

// Po změně SESSION_SECRET staré pozvánky rozšifrovat nejdou; seznam se kvůli nim nesmí rozbít.
function readInviteUrl(encryptedToken) {
    if (!encryptedToken) return null;
    try {
        return new URL(`/api/auth/discord?invite=${decryptInviteToken(encryptedToken)}`, getDiscordApiOrigin()).toString();
    } catch {
        return null;
    }
}

function createSignedState(stateValue) {
    const signature = crypto.createHmac('sha256', getSessionSecret()).update(stateValue).digest('hex');
    return `${stateValue}.${signature}`;
}

function isValidSignedState(value, expected) {
    if (!value || !expected) return false;
    const signatureSeparator = value.lastIndexOf('.');
    if (signatureSeparator < 0) return false;
    const stateValue = value.slice(0, signatureSeparator);
    const signature = value.slice(signatureSeparator + 1);
    if (stateValue !== expected || !signature) return false;
    const expectedSignature = crypto.createHmac('sha256', getSessionSecret()).update(stateValue).digest();
    let receivedSignature;
    try {
        receivedSignature = Buffer.from(signature, 'hex');
    } catch {
        return false;
    }
    return receivedSignature.length === expectedSignature.length &&
        crypto.timingSafeEqual(receivedSignature, expectedSignature);
}

function hasDiscordOAuthConfig() {
    return Boolean(process.env.DISCORD_CLIENT_ID && process.env.DISCORD_CLIENT_SECRET &&
        process.env.DISCORD_REDIRECT_URI);
}

async function getAssignableRoles() {
    const baseRoles = ['Admin', 'Referee_Manager', 'DK', 'Delegate', 'Referee'];
    const teams = await loadRows('teamsRaw');
    return new Set([...baseRoles, ...teams.map(team => `Team_Manager_${team.id}`)]);
}

async function validateAssignedRoles(roles) {
    if (!Array.isArray(roles) || roles.length > 100 || roles.some(role => typeof role !== 'string')) return null;
    const validRoles = await getAssignableRoles();
    if (roles.some(role => !validRoles.has(role))) return null;
    return [...new Set(roles)];
}

async function availableRolesFor(discordId) {
    const validRoles = await getAssignableRoles();
    if (discordId === OWNER_DISCORD_ID) return [...validRoles];
    const assigned = await dbAll('SELECT role FROM discord_user_roles WHERE discord_id = ?', [discordId]);
    const referee = (await loadRows('refereesRaw')).find(row => row.discord_id === discordId);
    return resolveRoles(validRoles, assigned, referee);
}

function resolveRoles(validRoles, assigned, referee) {
    const roles = assigned.map(row => row.role).filter(role => validRoles.has(role));
    if (referee && validRoles.has('Referee') && !roles.includes('Referee')) roles.push('Referee');
    if (!referee) return roles.filter(role => !['Referee', 'Delegate'].includes(role));
    if (referee?.is_delegate && validRoles.has('Delegate') && !roles.includes('Delegate')) roles.push('Delegate');
    if (!referee.is_delegate) return roles.filter(role => role !== 'Delegate');
    return roles;
}

async function pruneRolelessDiscordAccount(discordId, transactionClient = null) {
    if (!discordId || discordId === OWNER_DISCORD_ID) return;
    const remainingRoles = await dbGet(
        'SELECT COUNT(*) AS count FROM discord_user_roles WHERE discord_id = ?',
        [discordId],
        transactionClient
    );
    if (Number(remainingRoles.count) === 0) {
        await dbRun('DELETE FROM auth_sessions WHERE discord_id = ?', [discordId], transactionClient);
        await dbRun('UPDATE referees SET discord_id = NULL WHERE discord_id = ?', [discordId], transactionClient);
        await dbRun('DELETE FROM discord_users WHERE discord_id = ?', [discordId], transactionClient);
    }
}

async function syncRegisteredDelegateRole(discordId, isDelegate, transactionClient = null) {
    if (!discordId) return;
    const account = await dbGet(
        'SELECT discord_id FROM discord_users WHERE discord_id = ?',
        [discordId],
        transactionClient
    );
    if (!account) return;
    if (isDelegate) {
        await dbRun(
            'INSERT INTO discord_user_roles (discord_id, role) VALUES (?, ?) ON CONFLICT DO NOTHING',
            [discordId, 'Delegate'],
            transactionClient
        );
        return;
    }
    await dbRun(
        'DELETE FROM discord_user_roles WHERE discord_id = ? AND role = ?',
        [discordId, 'Delegate'],
        transactionClient
    );
    await pruneRolelessDiscordAccount(discordId, transactionClient);
}

async function syncRegisteredRefereeRole(discordId, isRegistered, transactionClient = null) {
    if (!discordId) return;
    const account = await dbGet(
        'SELECT discord_id FROM discord_users WHERE discord_id = ?',
        [discordId],
        transactionClient
    );
    if (!account) return;
    if (isRegistered) {
        await dbRun(
            'INSERT INTO discord_user_roles (discord_id, role) VALUES (?, ?) ON CONFLICT DO NOTHING',
            [discordId, 'Referee'],
            transactionClient
        );
        return;
    }
    await dbRun(
        'DELETE FROM discord_user_roles WHERE discord_id = ? AND role = ?',
        [discordId, 'Referee'],
        transactionClient
    );
    await pruneRolelessDiscordAccount(discordId, transactionClient);
}

async function removeRefereeRoles(discordId, transactionClient = null) {
    if (!discordId) return;
    await dbRun(
        "DELETE FROM discord_user_roles WHERE discord_id = ? AND role IN ('Referee', 'Delegate')",
        [discordId],
        transactionClient
    );
    await pruneRolelessDiscordAccount(discordId, transactionClient);
}

async function resolveAuthenticatedUser(req) {
    if (!isDatabaseReady || !hasDiscordOAuthConfig()) return null;
    const cookies = parseCookies(req);
    const token = cookies.cvfl_session_v2 || cookies.cvfl_session;
    if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    return await dbGet(
        `SELECT auth_sessions.discord_id, auth_sessions.expires_at, discord_users.username, discord_users.avatar_hash, discord_users.roblox_username
         FROM auth_sessions
         JOIN discord_users ON discord_users.discord_id = auth_sessions.discord_id
         WHERE auth_sessions.token_hash = ? AND auth_sessions.expires_at > CURRENT_TIMESTAMP`,
        [tokenHash]
    );
}

function setSessionCookies(req, res, token) {
    res.setHeader('Set-Cookie', [
        `cvfl_session_v2=${token}; ${authCookieOptions(30 * 24 * 60 * 60, req)}`,
        `cvfl_session=; ${authCookieOptions(0, req)}`,
        `cvfl_session=; ${authCookieOptions(0, req).replace(/;\s*Domain=[^;]+/, '')}`
    ]);
}

async function requireAuthenticated(req, res, next) {
    try {
        res.set('Cache-Control', 'no-store');
        if (!isDatabaseReady) {
            return res.status(503).json({ success: false, error: 'Databáze není připravena.' });
        }
        if (!hasDiscordOAuthConfig()) {
            return res.status(503).json({ success: false, error: 'Discord OAuth není nakonfigurován.' });
        }
        const cookies = parseCookies(req);
        const token = cookies.cvfl_session_v2 || cookies.cvfl_session;
        const tokenHash = crypto.createHash('sha256').update(token || '').digest('hex');
        let session = authCache.get(tokenHash);
        if (!session || session.version !== authVersion || session.validUntil <= Date.now()) {
            const version = authVersion;
            const user = await resolveAuthenticatedUser(req);
            if (!user) {
                authCache.delete(tokenHash);
                return res.status(401).json({ success: false, error: 'Přihlášení přes Discord je vyžadováno.' });
            }
            const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
                .toISOString().replace('T', ' ').slice(0, 19);
            // Platnost se prodlužuje nejvýš jednou denně.
            const storedExpiry = user.expires_at instanceof Date
                ? user.expires_at
                : new Date(`${String(user.expires_at).replace(' ', 'T')}Z`);
            if (!(storedExpiry.getTime() > Date.now() + 29 * 24 * 60 * 60 * 1000)) {
                await dbRun('UPDATE auth_sessions SET expires_at = ? WHERE token_hash = ?', [expiresAt, tokenHash]);
                setSessionCookies(req, res, token);
            }
            session = {
                version,
                validUntil: Date.now() + AUTH_CACHE_TTL_MS,
                user,
                roles: await availableRolesFor(user.discord_id)
            };
            if (authCache.size >= 5000) authCache.clear();
            authCache.set(tokenHash, session);
        }
        const { user } = session;
        // Cookie se neposílá s každou odpovědí (šetří data), jen při prodloužení a přechodu ze starého názvu.
        if (!cookies.cvfl_session_v2) setSessionCookies(req, res, token);
        req.auth = {
            discordId: user.discord_id,
            username: user.username,
            avatarHash: user.avatar_hash,
            robloxUsername: user.roblox_username,
            roles: [...session.roles]
        };
        next();
    } catch (err) {
        console.error('Chyba při ověřování Discord relace:', err);
        res.status(500).json({ success: false, error: 'Přihlášení se nepodařilo ověřit.' });
    }
}

function requireRoles(...roles) {
    return (req, res, next) => {
        if (roles.some(role => req.auth.roles.includes(role))) return next();
        return res.status(403).json({ success: false, error: 'Pro tuto akci nemáte přidělenou roli.' });
    };
}

// ZDE JE DEFINICE FUNKCE REQUIREMATCHEDITOR (která dříve chyběla):
async function requireMatchEditor(req, res, next) {
    const privilegedRoles = ['Admin', 'DK', 'Referee_Manager', 'Referee'];
    if (req.auth.roles.some(role => privilegedRoles.includes(role))) return next();

    let match;
    try {
        match = await dbGet('SELECT * FROM matches WHERE id = ?', [req.params.id]);
    } catch (err) {
        console.error('Chyba při ověřování oprávnění k zápasu:', err);
        return res.status(500).json({ success: false, error: 'Oprávnění k zápasu se nepodařilo ověřit.' });
    }
    if (!match) return res.status(404).json({ success: false, error: 'Zápas nebyl nalezen.' });
    if (req.auth.roles.some(role => ['Referee', 'Delegate'].includes(role))) {
        try {
            const assignedReferee = await dbGet(
                "SELECT roblox_nick, is_delegate FROM referees WHERE discord_id = ? AND status = 'Active'",
                [req.auth.discordId]
            );
            if (assignedReferee) {
                const isAssignedReferee = req.auth.roles.includes('Referee') &&
                    [match.referee, match.fourth_ref, match.var].includes(assignedReferee.roblox_nick);
                const isAssignedDelegate = req.auth.roles.includes('Delegate') && assignedReferee.is_delegate &&
                    match.delegate === assignedReferee.roblox_nick;
                if (isAssignedReferee || isAssignedDelegate) {
                    req.assignedOfficialMatch = true;
                    req.matchRecord = match;
                    return next();
                }
            }
        } catch (err) {
            console.error('Chyba při ověřování nominovaného rozhodčího:', err);
            return res.status(500).json({ success: false, error: 'Oprávnění k zápasu se nepodařilo ověřit.' });
        }
    }
    const managedTeamIds = req.auth.roles
        .filter(role => role.startsWith('Team_Manager_'))
        .map(role => Number(role.slice('Team_Manager_'.length)));
    if (managedTeamIds.length === 0) {
        return res.status(403).json({ success: false, error: 'Pro úpravu zápasů nemáte přidělenou roli.' });
    }
    try {
        const canManageMatch = managedTeamIds.includes(match.home_team_id) || managedTeamIds.includes(match.away_team_id);
        const body = req.body || {};
        const teamsUnchanged = Number(body.homeTeamId) === match.home_team_id &&
            Number(body.awayTeamId) === match.away_team_id;
        if (!canManageMatch || !teamsUnchanged) {
            return res.status(403).json({ success: false, error: 'Vedoucí mužstva může upravovat pouze zápasy svého týmu.' });
        }

        req.teamManagerTeamIds = managedTeamIds;
        req.matchRecord = match;
        next();
    } catch (err) {
        console.error('Chyba při ověřování oprávnění k zápasu:', err);
        res.status(500).json({ success: false, error: 'Oprávnění k zápasu se nepodařilo ověřit.' });
    }
}

app.get('/api/auth/discord', async (req, res) => {
    const returnTo = parseReturnTo(req.query.returnTo);
    if (!hasDiscordOAuthConfig()) {
        return res.status(503).json({ success: false, error: 'Nastavte Discord OAuth proměnné v .env.' });
    }
    if (!isDatabaseReady) return res.status(503).json({ success: false, error: 'Databáze není připravena.' });
    if (!getOAuthStateCookieDomain(req)) {
        return res.status(500).json({
            success: false,
            error: 'Doména Discord callbacku se musí shodovat s doménou API, aby šlo bezpečně ověřit přihlášení.'
        });
    }
    const inviteToken = typeof req.query.invite === 'string' ? req.query.invite : '';
    if (inviteToken && !/^[a-f0-9]{64}$/.test(inviteToken)) {
        return res.redirect(authErrorUrl('invite_invalid', returnTo));
    }
    if (inviteToken) {
        try {
            const invite = await dbGet(
                "SELECT token_hash FROM discord_invites WHERE token_hash = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > CURRENT_TIMESTAMP",
                [crypto.createHash('sha256').update(inviteToken).digest('hex')]
            );
            if (!invite) return res.redirect(authErrorUrl('invite_expired', returnTo));
        } catch (err) {
            console.error('Pozvánku se nepodařilo ověřit:', err);
            return res.redirect(authErrorUrl('discord_login', returnTo));
        }
    }
    const oauthState = `${crypto.randomBytes(32).toString('hex')}~${inviteToken}~${returnTo || ''}`;
    res.setHeader('Set-Cookie', `cvfl_oauth_state_v2=${createSignedState(oauthState)}; ${oauthStateCookieOptions(600, req)}`);
    const authorizeUrl = new URL('https://discord.com/oauth2/authorize');
    authorizeUrl.search = new URLSearchParams({
        client_id: process.env.DISCORD_CLIENT_ID,
        redirect_uri: process.env.DISCORD_REDIRECT_URI,
        response_type: 'code',
        scope: 'identify',
        state: oauthState
    }).toString();
    res.redirect(authorizeUrl.toString());
});

app.get('/api/auth/discord/callback', async (req, res) => {
    const cookies = parseCookies(req);
    res.setHeader('Set-Cookie', `cvfl_oauth_state_v2=; ${oauthStateCookieOptions(0, req)}`);
    const validState = isValidSignedState(cookies.cvfl_oauth_state_v2, req.query.state);
    const stateParts = validState ? req.query.state.split('~') : [];
    const returnTo = parseReturnTo(stateParts[2]);
    if (!hasDiscordOAuthConfig()) {
        return res.redirect(authErrorUrl('discord_login', returnTo));
    }
    if (req.query.error || !req.query.code) {
        return res.redirect(authErrorUrl('discord_login', returnTo));
    }
    if (!validState) {
        return res.redirect(authErrorUrl('discord_state'));
    }
    const inviteToken = stateParts[1] || '';
    try {
        const tokenResponse = await fetch('https://discord.com/api/oauth2/token', {
            method: 'POST',
            signal: AbortSignal.timeout(10000),
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                client_id: process.env.DISCORD_CLIENT_ID,
                client_secret: process.env.DISCORD_CLIENT_SECRET,
                grant_type: 'authorization_code',
                code: req.query.code,
                redirect_uri: process.env.DISCORD_REDIRECT_URI
            })
        });
        const tokenData = await tokenResponse.json();
        if (!tokenResponse.ok || !tokenData.access_token) {
            throw new Error(tokenData.error_description || 'Discord OAuth token exchange failed.');
        }
        const profileResponse = await fetch('https://discord.com/api/users/@me', {
            headers: { Authorization: `Bearer ${tokenData.access_token}` },
            signal: AbortSignal.timeout(10000)
        });
        const profile = await profileResponse.json();
        if (!profileResponse.ok || !/^\d{17,20}$/.test(profile.id || '')) {
            throw new Error('Discord did not return a valid user profile.');
        }

        const discordUsername = normalizeDiscordUsername(profile.global_name || profile.username);
        const existingUser = profile.id === OWNER_DISCORD_ID
            ? { discord_id: profile.id, username: discordUsername }
            : await dbGet('SELECT discord_id, username FROM discord_users WHERE discord_id = ?', [profile.id]);
            
        const refereeRegistration = await dbGet(
            'SELECT is_delegate FROM referees WHERE discord_id = ?',
            [profile.id]
        );
        const isUnclaimedPlaceholder = existingUser?.username === `Discord user ${profile.id}`;
        if (inviteToken && existingUser && !isUnclaimedPlaceholder) throw new Error('discord_already_registered');
        if (!inviteToken && (!existingUser || isUnclaimedPlaceholder) && !refereeRegistration) {
            throw new Error('invite_required');
        }
        
        const userRoles = await availableRolesFor(profile.id);
        if (!inviteToken && profile.id !== OWNER_DISCORD_ID && userRoles.length === 0 && !refereeRegistration) {
            throw new Error('access_revoked');
        }

        if (inviteToken) {
            const inviteHash = crypto.createHash('sha256').update(inviteToken).digest('hex');
            const invite = await dbGet(
                "SELECT roles_json FROM discord_invites WHERE token_hash = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > CURRENT_TIMESTAMP",
                [inviteHash]
            );
            if (!invite) throw new Error('invite_expired');
            const roles = JSON.parse(invite.roles_json);
            const assignableRoles = await getAssignableRoles();
            const rolesToAssign = [...new Set(roles)].filter(
                role => assignableRoles.has(role) && !['Delegate', 'Referee'].includes(role)
            );
            const currentRefereeRegistration = await dbGet('SELECT is_delegate FROM referees WHERE discord_id = ?', [profile.id]);
            if (currentRefereeRegistration && assignableRoles.has('Referee')) rolesToAssign.push('Referee');
            if (currentRefereeRegistration?.is_delegate && assignableRoles.has('Delegate')) rolesToAssign.push('Delegate');
            if (!rolesToAssign.length) throw new Error('invite_roles_invalid');

            await withDatabaseTransaction(async transactionClient => {
                const claimedInvite = await dbRun(
                    "UPDATE discord_invites SET used_at = CURRENT_TIMESTAMP WHERE token_hash = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > CURRENT_TIMESTAMP",
                    [inviteHash],
                    transactionClient
                );
                if (!claimedInvite.changes) throw new Error('invite_expired');
                if (isUnclaimedPlaceholder) {
                    await dbRun(
                        `UPDATE discord_users SET username = ?, avatar_hash = ?, updated_at = CURRENT_TIMESTAMP
                         WHERE discord_id = ?`,
                        [discordUsername, profile.avatar || null, profile.id],
                        transactionClient
                    );
                    await dbRun('DELETE FROM discord_user_roles WHERE discord_id = ?', [profile.id], transactionClient);
                } else {
                    await dbRun(
                        `INSERT INTO discord_users (discord_id, username, avatar_hash)
                         VALUES (?, ?, ?)`,
                        [profile.id, discordUsername, profile.avatar || null],
                        transactionClient
                    );
                }
                await dbRun(
                    'UPDATE discord_invites SET used_by = ? WHERE token_hash = ?',
                    [profile.id, inviteHash],
                    transactionClient
                );
                for (const role of rolesToAssign) {
                    await dbRun('INSERT INTO discord_user_roles (discord_id, role) VALUES (?, ?)', [profile.id, role], transactionClient);
                }
            });
        } else {
            await withDatabaseTransaction(async transactionClient => {
                await dbRun(
                    `INSERT INTO discord_users (discord_id, username, avatar_hash)
                     VALUES (?, ?, ?)
                     ON CONFLICT(discord_id) DO UPDATE SET
                        username = EXCLUDED.username,
                        avatar_hash = EXCLUDED.avatar_hash,
                        updated_at = CURRENT_TIMESTAMP`,
                    [profile.id, discordUsername, profile.avatar || null],
                    transactionClient
                );
                const currentRefereeRegistration = await dbGet(
                    'SELECT is_delegate FROM referees WHERE discord_id = ?',
                    [profile.id],
                    transactionClient
                );
                if ((!existingUser || isUnclaimedPlaceholder) && !currentRefereeRegistration) {
                    throw new Error('invite_required');
                }
                if (currentRefereeRegistration) {
                    await syncRegisteredRefereeRole(profile.id, true, transactionClient);
                    await syncRegisteredDelegateRole(profile.id, Boolean(currentRefereeRegistration.is_delegate), transactionClient);
                }
            });
        }
        await dbRun('DELETE FROM auth_sessions WHERE expires_at <= CURRENT_TIMESTAMP');
        const sessionToken = crypto.randomBytes(32).toString('hex');
        const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
            .toISOString().replace('T', ' ').slice(0, 19);
        await dbRun(
            'INSERT INTO auth_sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)',
            [crypto.createHash('sha256').update(sessionToken).digest('hex'), profile.id, expiresAt]
        );
        queueAuditEntry({ title: 'Uživatel se přihlásil do portálu', description: 'Přihlášení přes Discord', actor: discordUsername });
        res.setHeader('Set-Cookie', [
            `cvfl_oauth_state=; ${oauthStateCookieOptions(0, req)}`,
            `cvfl_session_v2=${sessionToken}; ${authCookieOptions(30 * 24 * 60 * 60, req)}`,
            `cvfl_session=; ${authCookieOptions(0, req)}`,
            `cvfl_session=; ${authCookieOptions(0, req).replace(/;\s*Domain=[^;]+/, '')}`
        ]);
        res.redirect(`${getAuthReturnOrigin(returnTo)}/`);
    } catch (err) {
        console.error('Chyba během Discord OAuth přihlášení:', err);
        const supportedErrors = new Set([
            'discord_already_registered', 'invite_required', 'invite_expired',
            'invite_roles_invalid', 'access_revoked'
        ]);
        const code = supportedErrors.has(err.message) ? err.message : 'discord_login';
        res.redirect(authErrorUrl(code, returnTo));
    }
});

// Testovací přihlášení bez Discordu: jen vývoj, jen lokální SQLite a jen z tohoto počítače.
if (process.env.NODE_ENV === 'development' && !process.env.DATABASE_URL) {
    app.get('/api/auth/dev', async (req, res) => {
        const isLocal = ['localhost', '127.0.0.1'].includes(req.hostname) &&
            ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) &&
            !req.headers['x-forwarded-for'];
        if (!isLocal) return res.sendStatus(404);
        try {
            const token = crypto.randomBytes(32).toString('hex');
            await dbRun('INSERT OR IGNORE INTO discord_users (discord_id, username) VALUES (?, ?)', [OWNER_DISCORD_ID, 'Test']);
            await dbRun(
                "INSERT INTO auth_sessions (token_hash, discord_id, expires_at) VALUES (?, ?, datetime('now', '+30 days'))",
                [crypto.createHash('sha256').update(token).digest('hex'), OWNER_DISCORD_ID]
            );
            // Bez Secure a Domain, lokálně běží jen HTTP.
            res.setHeader('Set-Cookie', `cvfl_session_v2=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`);
            res.redirect('/');
        } catch (error) {
            console.error('Testovací přihlášení selhalo:', error.message);
            res.status(500).send('Testovací přihlášení selhalo.');
        }
    });
}

app.get('/api/auth/me', requireAuthenticated, (req, res) => {
    res.json({
        success: true,
        user: {
            discordId: req.auth.discordId,
            username: req.auth.username,
            avatarHash: req.auth.avatarHash,
            robloxUsername: req.auth.robloxUsername,
            isOwner: req.auth.discordId === OWNER_DISCORD_ID
        },
        roles: req.auth.roles
    });
});

app.post('/api/auth/logout', requireAuthenticated, async (req, res) => {
    try {
        const cookies = parseCookies(req);
        const token = cookies.cvfl_session_v2 || cookies.cvfl_session;
        await dbRun('DELETE FROM auth_sessions WHERE token_hash = ?', [
            crypto.createHash('sha256').update(token).digest('hex')
        ]);
        queueAuditEntry({ title: 'Uživatel se odhlásil z portálu', actor: req.auth.username });
        const cookieOptions = authCookieOptions(0, req);
        res.setHeader('Set-Cookie', [
            `cvfl_session_v2=; ${cookieOptions}`,
            `cvfl_session=; ${cookieOptions}`,
            `cvfl_session=; ${cookieOptions.replace(/;\s*Domain=[^;]+/, '')}`
        ]);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, error: 'Odhlášení se nepodařilo.' });
    }
});

app.get('/api/health', (req, res) => {
    res.json({
        status: 'ok',
        dbType: isPostgres ? 'PostgreSQL (Supabase)' : 'SQLite',
        isReady: isDatabaseReady,
        timestamp: new Date().toISOString()
    });
});

// Souhrn utkání pro všechny přihlášené role (zápis se neotevírá). Vrací jen vybraná pole.
function publicCompetitionTab(row) {
    if (row.competition === 'MOL Cup') return 'molcup';
    if (row.competition === 'Baráž o 1. Ligu') return 'baraz';
    if (row.competition === 'CVFL 2. Liga') return 'liga2';
    if (row.competition === 'CVFL 1. Liga') {
        return String(row.cup_stage || '').startsWith('Skupina o ') ? 'nadstavba' : 'liga1';
    }
    return null;
}

app.get('/api/match-summary/:id', requireAuthenticated, async (req, res) => {
    try {
        const matchId = Number(req.params.id);
        const { allMatchesRaw, teamsRaw, playersRaw, settingsRaw } = await loadStateSnapshot();
        const row = Number.isInteger(matchId) ? allMatchesRaw.find(item => Number(item.id) === matchId) : null;
        const tab = row ? publicCompetitionTab(row) : null;
        const isVisible = tab && (['liga1', 'liga2'].includes(tab) ||
            settingsRaw.some(setting => setting.key === `competition_visibility_${tab}` && setting.value === '1'));
        if (!row || !isVisible) {
            return res.status(404).json({ success: false, error: 'Zápas nebyl nalezen.' });
        }

        const teamsById = new Map(teamsRaw.map(team => [Number(team.id), team]));
        const playersById = new Map(playersRaw.map(player => [Number(player.id), player]));
        const parseList = value => {
            try {
                const parsed = JSON.parse(value || '[]');
                return Array.isArray(parsed) ? parsed : [];
            } catch (error) {
                return [];
            }
        };
        const teamInfo = id => {
            const team = teamsById.get(Number(id));
            if (!team) return null;
            return {
                id: team.id,
                name: team.name,
                shortName: team.short_name || team.name,
                logo: team.has_logo ? `/api/teams/${team.id}/logo?v=${encodeURIComponent(imageVersion(team))}` : null
            };
        };
        const nickOf = id => playersById.get(Number(id))?.roblox_nick || null;
        const rosterOf = list => parseList(list)
            .map(item => ({
                jersey: item.jersey ?? null,
                nick: nickOf(item.playerId),
                isStarter: Boolean(item.isStarter),
                isGK: Boolean(item.isGK),
                isCaptain: Boolean(item.isCaptain)
            }))
            .filter(item => item.nick)
            .sort((a, b) => (Number(a.jersey) || 99) - (Number(b.jersey) || 99));
        const staffOf = list => parseList(list).map(staff => ({
            name: staff.robloxNick || null,
            role: staff.role || '',
            isTeamLeader: Boolean(staff.isTeamLeader)
        }));
        const events = parseList(row.events_json).flatMap(event => {
            const base = {
                type: event.type,
                teamSide: event.teamSide || null,
                timeStr: event.timeStr || null,
                minute: event.minute ?? null
            };
            if (event.type === 'Goal') {
                return [{ ...base, goalType: event.goalType || 'Regular', scorer: nickOf(event.playerId), assist: nickOf(event.secondaryPlayerId) }];
            }
            if (event.type === 'Disallowed_Goal') {
                return [{ ...base, goalType: event.goalType || 'Regular', scorer: nickOf(event.playerId), reason: event.varReason || '' }];
            }
            if (event.type === 'Missed_Penalty') {
                return [{ ...base, goalType: 'Penalty', scorer: nickOf(event.playerId) }];
            }
            if (event.type === 'Substitution') {
                return [{ ...base, playerOut: nickOf(event.playerOutId), playerIn: nickOf(event.playerInId) }];
            }
            if (event.type === 'Penalty_Kick') {
                return [{
                    ...base,
                    kicker: nickOf(event.playerId),
                    goalkeeper: nickOf(event.opposingGoalkeeperId),
                    against: teamInfo(event.opposingTeamId)?.name || null,
                    scored: Boolean(event.scored)
                }];
            }
            if (String(event.type || '').includes('Card') || ['Yellow', 'Red', 'Second_Yellow'].includes(event.type)) {
                const isStaff = event.targetType === 'staff';
                return [{
                    ...base,
                    cardKind: event.cardKind || null,
                    person: isStaff
                        ? (event.staffName || 'Člen realizačního týmu')
                        : (nickOf(event.playerId) || event.playerName || 'Hráč'),
                    isStaff,
                    reason: event.reason || ''
                }];
            }
            return [];
        });

        const homeScore = Number.isInteger(Number(row.home_score)) ? Number(row.home_score) : null;
        const awayScore = Number.isInteger(Number(row.away_score)) ? Number(row.away_score) : null;
        const isPlayed = ['Completed', 'In_Progress'].includes(row.status) && homeScore !== null && awayScore !== null;
        res.json({
            success: true,
            match: {
                id: row.id,
                competition: row.competition,
                cupStage: row.cup_stage || null,
                round: row.round ?? null,
                stadium: row.stadium || null,
                matchDate: row.match_date || null,
                startTime: row.start_time || null,
                endTime: row.end_time || null,
                referee: row.referee || null,
                fourthRef: row.fourth_ref || null,
                var: row.var || null,
                delegate: row.delegate || null,
                spectators: row.spectators ?? null,
                isForfeited: Boolean(row.is_forfeited),
                forfeitReason: row.forfeit_reason || null,
                isPlayed,
                homeScore: isPlayed ? homeScore : null,
                awayScore: isPlayed ? awayScore : null,
                homePenaltyScore: Number(row.home_penalty_score) || 0,
                awayPenaltyScore: Number(row.away_penalty_score) || 0,
                home: teamInfo(row.home_team_id),
                away: teamInfo(row.away_team_id),
                homeRoster: rosterOf(row.home_roster_json),
                awayRoster: rosterOf(row.away_roster_json),
                homeStaff: staffOf(row.home_staff_json),
                awayStaff: staffOf(row.away_staff_json),
                events
            }
        });
    } catch (error) {
        console.error('Souhrn utkání se nepodařilo načíst:', error.message);
        res.status(500).json({ success: false, error: 'Souhrn utkání se nepodařilo načíst.' });
    }
});

app.use('/api', requireAuthenticated);

// Auditní zprávy: co se stalo lidskou řečí, kdo to udělal a jestli se to povedlo.
const auditText = (value, max = 150) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const AUDIT_ROLE_LABELS = {
    Admin: 'Admin',
    Referee_Manager: 'Vedoucí rozhodčích',
    DK: 'Disciplinární komise',
    Delegate: 'Delegát',
    Referee: 'Rozhodčí'
};
const AUDIT_MATCH_STATUS = { Scheduled: 'naplánováno', In_Progress: 'probíhá', Completed: 'dokončeno', Postponed: 'odloženo' };
const AUDIT_COMPETITIONS = { nadstavba: 'Nadstavba', baraz: 'Baráž o 1. ligu', molcup: 'MOL Cup' };
const AUDIT_MANUAL_LABELS = {
    'VYŘEŠEN PROBLÉM S FANOUŠKY': 'Vyřešen problém s fanoušky',
    'ZRUŠENÍ_TRESTU': 'Zrušen disciplinární trest',
    'ZRUŠENÍ_ODEČTU_BODŮ': 'Zrušen odečet bodů',
    'ODEČET_BODŮ': 'Odečet bodů',
    'UDĚLENÍ_TRESTU': 'Udělen disciplinární trest',
    'ODSTRANĚNÍ_STADIONU': 'Odstraněn stadion',
    'SMAZÁNÍ_ZÁPASU': 'Smazáno utkání',
    'KONTUMACE_UTKÁNÍ': 'Utkání kontumováno',
    'ZRUŠENÍ_KONTUMACE': 'Zrušena kontumace utkání',
    'ODLOŽENÍ_UTKÁNÍ': 'Utkání odloženo',
    'PŘELOŽENÍ_UTKÁNÍ': 'Utkání přeloženo',
    'ODEBRÁNÍ_HRÁČE': 'Hráč odebrán ze sestavy',
    'ODEBRÁNÍ_STAFFU': 'Člen týmu odebrán',
    'SMAZÁNÍ_UDÁLOSTI': 'Událost smazána z protokolu',
    'ODESLANÉ_VYJÁDŘENÍ': 'Vyjádření odesláno DK'
};

// Jména z posledního načtení stavu, aby zpráva ukazovala názvy týmů a hráčů místo čísel.
const auditNames = { teams: new Map(), players: new Map(), referees: new Map(), matches: new Map() };
function rememberAuditNames({ teamsRaw, playersRaw, refereesRaw, allMatchesRaw }) {
    auditNames.teams = new Map(teamsRaw.map(team => [Number(team.id), team.name]));
    auditNames.players = new Map(playersRaw.map(player => [Number(player.id), player.roblox_nick]));
    auditNames.referees = new Map(refereesRaw.map(referee => [Number(referee.id), referee.roblox_nick]));
    auditNames.matches = new Map(allMatchesRaw.map(match => [Number(match.id),
        `„${auditNames.teams.get(Number(match.home_team_id)) || '?'} – ${auditNames.teams.get(Number(match.away_team_id)) || '?'}“`]));
}
const nameOf = (kind, id, fallback) => auditNames[kind].get(Number(id)) || fallback;
const teamName = id => nameOf('teams', id, `ID ${id}`);
const playerName = id => nameOf('players', id, `ID ${id}`);
const refereeName = id => nameOf('referees', id, `ID ${id}`);
const matchName = id => nameOf('matches', id, `č. ${id}`);
const rolesText = roles => Array.isArray(roles)
    ? roles.map(role => AUDIT_ROLE_LABELS[role] || auditText(role, 60)).filter(Boolean).join(', ')
    : '';

// [metoda, cesta, funkce(tělo, shody v cestě) → [nadpis, popis]]
const AUDIT_ROUTES = [
    ['POST', /^\/api\/teams$/, body => [`Přidán tým „${auditText(body.name)}“`]],
    ['PUT', /^\/api\/teams\/(\d+)$/, (body, [, id]) => [`Upraven tým „${auditText(body.name) || teamName(id)}“`]],
    ['DELETE', /^\/api\/teams\/(\d+)$/, (body, [, id]) => [`Smazán tým „${teamName(id)}“`]],
    ['POST', /^\/api\/players$/, body => [`Přidán hráč „${auditText(body.robloxNick)}“`]],
    ['PUT', /^\/api\/players\/(\d+)$/, (body, [, id]) => [`Upraven hráč „${auditText(body.robloxNick) || playerName(id)}“`]],
    ['DELETE', /^\/api\/players\/(\d+)$/, (body, [, id]) => [`Odebrán hráč „${playerName(id)}“`]],
    ['POST', /^\/api\/trainers$/, body => [`Přidán člen realizačního týmu „${auditText(body.robloxNick)}“`]],
    ['POST', /^\/api\/stadiums$/, body => [`Přidán stadion „${auditText(body.name)}“`]],
    ['DELETE', /^\/api\/stadiums\/(\d+)$/, (body, [, id]) => [`Odebrán stadion (ID ${id})`]],
    ['POST', /^\/api\/referees$/, body => [`Přidán rozhodčí „${auditText(body.robloxNick)}“`]],
    ['PUT', /^\/api\/referees\/(\d+)$/, (body, [, id]) => typeof body.isDelegate === 'boolean'
        ? [body.isDelegate
            ? `Rozhodčí „${refereeName(id)}“ byl jmenován delegátem`
            : `Rozhodčímu „${refereeName(id)}“ byla odebrána role delegáta`]
        : [`Upraven profil rozhodčího „${refereeName(id)}“`]],
    ['DELETE', /^\/api\/referees\/(\d+)$/, (body, [, id]) => [`Odebrán rozhodčí „${refereeName(id)}“`]],
    ['POST', /^\/api\/matches$/, body => [`Vytvořeno nové utkání${body.competition ? ` (${auditText(body.competition)})` : ''}`]],
    ['PUT', /^\/api\/matches\/(\d+)$/, (body, [, id]) => {
        const details = [];
        if (body.homeScore !== undefined && body.awayScore !== undefined) {
            details.push(`Skóre: ${auditText(body.homeScore, 3)}:${auditText(body.awayScore, 3)}`);
        }
        if (body.status) details.push(`Stav utkání: ${AUDIT_MATCH_STATUS[body.status] || auditText(body.status, 40)}`);
        if (body.isReady === true) details.push('Zápis byl připraven ke kontrole');
        if (body.isLocked === true) details.push('Zápis byl uzamčen');
        return [`Uložen zápis utkání ${matchName(id)}`, details.join('\n')];
    }],
    ['POST', /^\/api\/matches\/(\d+)\/forfeit$/, (body, [, id]) => [`Utkání ${matchName(id)} bylo kontumováno`, auditText(body.reason, 500)]],
    ['DELETE', /^\/api\/matches\/(\d+)\/forfeit$/, (body, [, id]) => [`Zrušeno kontumační rozhodnutí utkání ${matchName(id)}`]],
    ['DELETE', /^\/api\/matches\/(\d+)$/, (body, [, id]) => [`Smazáno utkání ${matchName(id)}`]],
    ['POST', /^\/api\/suspensions$/, body => [
        `Udělen trest hráči „${auditText(body.playerNick)}“${body.teamName ? ` (tým ${auditText(body.teamName)})` : ''}`,
        body.reason ? `Důvod: ${auditText(body.reason, 1000)}` : ''
    ]],
    ['DELETE', /^\/api\/suspensions\/(\d+)$/, (body, [, id]) => [`Zrušen disciplinární trest (č. ${id})`]],
    ['POST', /^\/api\/suspensions\/(\d+)\/matches$/, (body, [, id]) => [`Zápas ${matchName(body.matchId)} přiřazen k trestu (č. ${id})`]],
    ['DELETE', /^\/api\/suspensions\/(\d+)\/matches\/(\d+)$/, (body, [, id, matchId]) => [`Zápas ${matchName(matchId)} odebrán z trestu (č. ${id})`]],
    ['POST', /^\/api\/deductions$/, body => [
        `Odečet bodů týmu „${teamName(body.teamId)}“: ${auditText(body.points, 4)}`,
        body.reason ? `Důvod: ${auditText(body.reason, 1000)}` : ''
    ]],
    ['DELETE', /^\/api\/deductions\/team\/(\d+)$/, (body, [, id]) => [`Zrušeny všechny odečty bodů týmu „${teamName(id)}“`]],
    ['DELETE', /^\/api\/deductions\/(\d+)$/, () => ['Zrušen jeden odečet bodů']],
    ['PUT', /^\/api\/competition-visibility$/, body => [
        `Soutěž „${AUDIT_COMPETITIONS[body.section] || auditText(body.section, 40)}“ je nyní ${body.visible ? 'viditelná' : 'skrytá'} na portálu`
    ]],
    ['PUT', /^\/api\/maintenance$/, body => [`Režim údržby ${body.enabled ? 'zapnut' : 'vypnut'}`, auditText(body.notice, 500)]],
    ['POST', /^\/api\/admin\/discord-invites$/, body => ['Vytvořena pozvánka do portálu', rolesText(body.roles) ? `Role: ${rolesText(body.roles)}` : '']],
    ['DELETE', /^\/api\/admin\/discord-invites\/[^/]+$/, () => ['Zrušena nepoužitá pozvánka do portálu']],
    ['PUT', /^\/api\/admin\/discord-users\/([^/]+)\/roles$/, (body, [, discordId]) => [
        `Změněna oprávnění účtu (Discord ID ${discordId})`,
        rolesText(body.roles) ? `Nová oprávnění: ${rolesText(body.roles)}` : 'Účet nemá žádná oprávnění'
    ]],
    ['DELETE', /^\/api\/admin\/discord-users\/([^/]+)$/, (body, [, discordId]) => [`Odebrán přístup účtu (Discord ID ${discordId})`]]
];

function describeAuditEvent(req, statusCode, payload) {
    const path = req.originalUrl.split('?')[0];
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    let title = 'Upraven nastavení portálu';
    let description = '';
    if (path === '/api/audit-logs') {
        const label = AUDIT_MANUAL_LABELS[body.action] || auditText(body.action, 120).replace(/_/g, ' ') || 'Záznam';
        title = `${label}${body.target ? ` — ${auditText(body.target, 160)}` : ''}`;
        description = auditText(body.details, 1000);
    } else {
        const route = AUDIT_ROUTES.find(([method, pattern]) => req.method === method && pattern.test(path));
        if (route) [title, description = ''] = route[2](body, path.match(route[1]));
    }
    const failed = statusCode >= 400;
    const error = payload && typeof payload === 'object' && payload.success === false ? payload.error : '';
    return {
        title,
        description,
        failed,
        result: failed ? `❌ Nepodařilo se: ${auditText(error || 'neznámá chyba', 300)}` : '✅ Provedeno'
    };
}

// Auditní log se neukládá do databáze ani se nezobrazuje na webu. Jdou do dvou Discord webhooků:
// hlavní audit (AUDIT_WEBHOOK_URL) a disciplinární log (DK_AUDIT_WEBHOOK_URL).
// Odesílání je dávkové (nejvýš 10 záznamů ve zprávě) a respektuje limit Discordu; selhaná dávka se zahodí.
const AUDIT_WEBHOOK_PATTERN = /^https:\/\/discord\.com\/api\/webhooks\/\d+\/[\w-]+$/;
const AUDIT_BATCH_SIZE = 10;
const AUDIT_FLUSH_MS = 2000;
const AUDIT_QUEUE_LIMIT = 500;

function createAuditSink(label, url, username) {
    const enabled = AUDIT_WEBHOOK_PATTERN.test(url);
    const queue = [];
    let timer = null;
    let flushing = false;

    function scheduleFlush() {
        if (!timer) {
            timer = setTimeout(() => {
                timer = null;
                void flush();
            }, AUDIT_FLUSH_MS);
        }
    }

    async function flush() {
        if (flushing) return;
        flushing = true;
        try {
            while (queue.length) {
                const batch = queue.splice(0, AUDIT_BATCH_SIZE);
                let retryAfterMs = 0;
                try {
                    const response = await fetch(url, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        // Texty z formuláře nesmí pingnout @everyone ani role.
                        body: JSON.stringify({
                            username,
                            allowed_mentions: { parse: [] },
                            embeds: batch.map(auditEmbed)
                        }),
                        signal: AbortSignal.timeout(10000)
                    });
                    if (response.status === 429) {
                        const body = await response.json().catch(() => ({}));
                        retryAfterMs = Math.ceil((Number(body.retry_after) || 1) * 1000);
                        queue.unshift(...batch);
                        if (queue.length > AUDIT_QUEUE_LIMIT) queue.length = AUDIT_QUEUE_LIMIT;
                    } else if (!response.ok) {
                        console.error(`[CVFL Audit ${label}] Discord odmítl auditní zprávu (HTTP ${response.status}).`);
                    }
                } catch (error) {
                    console.error(`[CVFL Audit ${label}] Auditní zprávu se nepodařilo odeslat:`,
                        error.name === 'TimeoutError' ? 'vypršel čas' : 'síťová chyba');
                }
                if (retryAfterMs) await new Promise(resolve => setTimeout(resolve, retryAfterMs));
            }
        } finally {
            flushing = false;
            if (queue.length) scheduleFlush();
        }
    }

    function enqueue(entry) {
        if (!enabled) return;
        // Když Discord nestíhá, nejstarší záznamy se zahodí, aby paměť nerostla.
        if (queue.length >= AUDIT_QUEUE_LIMIT) queue.shift();
        queue.push({ ...entry, at: new Date().toISOString() });
        if (queue.length >= AUDIT_BATCH_SIZE) {
            clearTimeout(timer);
            timer = null;
            void flush();
        } else {
            scheduleFlush();
        }
    }

    return { enabled, enqueue };
}

const adminAuditSink = createAuditSink('admin', process.env.AUDIT_WEBHOOK_URL || '', 'CVFL Audit');
// Bez vlastního webhooku jde disciplinární log do hlavního kanálu.
const dkAuditSink = createAuditSink('DK',
    process.env.DK_AUDIT_WEBHOOK_URL || process.env.AUDIT_WEBHOOK_URL || '', 'CVFL DK Audit');
if (!adminAuditSink.enabled) {
    console.warn('[CVFL Audit] AUDIT_WEBHOOK_URL není nastaven nebo je neplatný; auditní záznamy se neodesílají.');
}
if (!process.env.DK_AUDIT_WEBHOOK_URL && adminAuditSink.enabled) {
    console.warn('[CVFL Audit] DK_AUDIT_WEBHOOK_URL není nastaven; disciplinární log jde do hlavního auditního kanálu.');
}

function queueAuditEntry({ title, description = '', actor, result = '✅ Provedeno', failed = false }, sink = adminAuditSink) {
    sink.enqueue({ title, description, actor, result, failed });
}

function auditEmbed(entry) {
    return {
        title: auditText(entry.title, 256) || 'Akce v portálu',
        description: auditText(entry.description, 1000) || undefined,
        color: entry.failed ? 0xe74c3c : 0x57f287,
        fields: [
            { name: 'Kdo', value: auditText(entry.actor, 1024) || 'Neznámý uživatel', inline: true },
            { name: 'Výsledek', value: auditText(entry.result, 1024), inline: true }
        ],
        timestamp: entry.at
    };
}

app.use('/api', (req, res, next) => {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();

    const originalJson = res.json.bind(res);
    res.json = (payload) => {
        let described;
        try {
            described = describeAuditEvent(req, res.statusCode, payload);
        } catch {
            described = { title: 'Upraven nastavení portálu', description: '', failed: res.statusCode >= 400, result: '✅ Provedeno' };
        }
        const sink = req.originalUrl.split('?')[0] === '/api/audit-logs' ? dkAuditSink : adminAuditSink;
        queueAuditEntry({
            title: described.title,
            description: described.description,
            actor: req.auth?.username || 'Neznámý uživatel',
            result: described.result,
            failed: described.failed
        }, sink);
        return originalJson(payload);
    };
    next();
});

const robloxAvatarCache = new Map();
const robloxAvatarRequests = new Map();
const ROBLOX_AVATAR_CACHE_MS = 6 * 60 * 60 * 1000;

async function getRobloxAvatarUrl(player, persistRobloxId = true) {
    const cacheKey = String(player.roblox_id || player.roblox_nick).toLowerCase();
    const cached = robloxAvatarCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.avatarUrl;
    if (robloxAvatarRequests.has(cacheKey)) return robloxAvatarRequests.get(cacheKey);

    const request = (async () => {
        let robloxUserId = /^\d+$/.test(String(player.roblox_id || ''))
            ? String(player.roblox_id)
            : null;
        if (!robloxUserId) {
            const userResponse = await fetch('https://users.roblox.com/v1/usernames/users', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ usernames: [player.roblox_nick], excludeBannedUsers: false }),
                signal: AbortSignal.timeout(10000)
            });
            if (!userResponse.ok) {
                throw new Error(`Roblox uživatele se nepodařilo vyhledat (HTTP ${userResponse.status}).`);
            }
            const userData = await userResponse.json();
            robloxUserId = String(userData.data?.[0]?.id || '') || null;
            if (robloxUserId && !/^\d+$/.test(robloxUserId)) {
                throw new Error('Roblox vrátil neplatné ID uživatele.');
            }
            if (robloxUserId && !player.roblox_id && persistRobloxId) {
                await dbRun('UPDATE players SET roblox_id = ? WHERE id = ? AND roblox_id IS NULL', [
                    robloxUserId,
                    player.id
                ]);
            }
        }

        let avatarUrl = null;
        if (robloxUserId) {
            const thumbnailResponse = await fetch(
                `https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${encodeURIComponent(robloxUserId)}&size=420x420&format=Png&isCircular=false`,
                { signal: AbortSignal.timeout(10000) }
            );
            if (!thumbnailResponse.ok) {
                throw new Error(`Roblox avatar se nepodařilo načíst (HTTP ${thumbnailResponse.status}).`);
            }
            const thumbnailData = await thumbnailResponse.json();
            const imageUrl = thumbnailData.data?.[0]?.imageUrl;
            if (typeof imageUrl === 'string') {
                const parsedUrl = new URL(imageUrl);
                if (parsedUrl.protocol === 'https:' &&
                    (parsedUrl.hostname === 'rbxcdn.com' || parsedUrl.hostname.endsWith('.rbxcdn.com'))) {
                    avatarUrl = parsedUrl.href;
                }
            }
        }

        robloxAvatarCache.set(cacheKey, { avatarUrl, expiresAt: Date.now() + ROBLOX_AVATAR_CACHE_MS });
        return avatarUrl;
    })();

    robloxAvatarRequests.set(cacheKey, request);
    try {
        return await request;
    } finally {
        robloxAvatarRequests.delete(cacheKey);
    }
}

app.get('/api/players/:id/avatar', async (req, res) => {
    if (!/^\d+$/.test(req.params.id)) {
        return res.status(400).json({ success: false, error: 'Neplatné ID hráče.' });
    }
    try {
        const player = (await loadRows('playersRaw')).find(row => row.id === Number(req.params.id));
        if (!player) return res.status(404).json({ success: false, error: 'Hráč nebyl nalezen.' });
        const avatarUrl = await getRobloxAvatarUrl(player);
        res.set('Cache-Control', 'private, max-age=21600');
        res.json({ success: true, avatarUrl });
    } catch (err) {
        console.error(`Roblox avatar hráče ${req.params.id} se nepodařilo načíst:`, err.message);
        res.status(502).json({ success: false, error: 'Avatar Roblox se nepodařilo načíst.' });
    }
});

// Avatar podle jména: nominace na portálu znají jen jméno rozhodčího.
app.get('/api/referees/avatar', async (req, res) => {
    if (!req.auth.roles.length) {
        return res.status(403).json({ success: false, error: 'Nemáte přístup k profilům rozhodčích.' });
    }
    try {
        const referee = (await loadRows('refereesRaw')).find(row => row.roblox_nick === req.query.name);
        if (!referee) return res.status(404).json({ success: false, error: 'Rozhodčí nebyl nalezen.' });
        const avatarUrl = await getRobloxAvatarUrl(referee, false);
        res.set('Cache-Control', 'private, max-age=21600');
        res.json({ success: true, avatarUrl });
    } catch (err) {
        console.error('Roblox avatar rozhodčího se nepodařilo načíst:', err.message);
        res.status(502).json({ success: false, error: 'Avatar Roblox se nepodařilo načíst.' });
    }
});

app.get('/api/referees/:id/avatar', async (req, res) => {
    if (!/^\d+$/.test(req.params.id)) {
        return res.status(400).json({ success: false, error: 'Neplatné ID rozhodčího.' });
    }
    try {
        const referee = (await loadRows('refereesRaw')).find(row => row.id === Number(req.params.id));
        if (!referee) return res.status(404).json({ success: false, error: 'Rozhodčí nebyl nalezen.' });
        const avatarUrl = await getRobloxAvatarUrl(referee, false);
        res.set('Cache-Control', 'private, max-age=21600');
        res.json({ success: true, avatarUrl });
    } catch (err) {
        console.error(`Roblox avatar rozhodčího ${req.params.id} se nepodařilo načíst:`, err.message);
        res.status(502).json({ success: false, error: 'Avatar Roblox se nepodařilo načíst.' });
    }
});

// Propojení účtu s Robloxem: uživatel se přihlásí přímo na Robloxu (OAuth 2.0 s PKCE).
const ROBLOX_CLIENT_ID = (process.env.ROBLOX_CLIENT_ID || '').trim();
const ROBLOX_CLIENT_SECRET = (process.env.ROBLOX_CLIENT_SECRET || '').trim();
const ROBLOX_REDIRECT_URI = (process.env.ROBLOX_REDIRECT_URI || '').trim();
const ROBLOX_OAUTH_URL = 'https://apis.roblox.com/oauth/v1';
// Rozpracovaná propojení, nejvýš jedno na uživatele (server běží v jedné instanci).
const robloxLinkRequests = new Map();

function robloxResultUrl(result, returnTo) {
    return `${getAuthReturnOrigin(returnTo)}/?roblox=${result}`;
}

app.get('/api/account/roblox/connect', (req, res) => {
    const returnTo = parseReturnTo(req.query.returnTo);
    if (!ROBLOX_CLIENT_ID || !ROBLOX_CLIENT_SECRET || !ROBLOX_REDIRECT_URI) {
        return res.redirect(robloxResultUrl('unavailable', returnTo));
    }
    const state = crypto.randomBytes(24).toString('hex');
    const verifier = crypto.randomBytes(48).toString('base64url');
    robloxLinkRequests.set(req.auth.discordId, { state, verifier, returnTo, expiresAt: Date.now() + 10 * 60 * 1000 });
    const url = new URL(`${ROBLOX_OAUTH_URL}/authorize`);
    url.search = new URLSearchParams({
        client_id: ROBLOX_CLIENT_ID,
        redirect_uri: ROBLOX_REDIRECT_URI,
        response_type: 'code',
        scope: 'openid profile',
        // Umožní vybrat jiný Roblox účet při jeho změně.
        prompt: 'select_account consent',
        state,
        code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256'
    });
    res.redirect(url.toString());
});

app.get('/api/account/roblox/callback', async (req, res) => {
    const { discordId, username } = req.auth;
    const pending = robloxLinkRequests.get(discordId);
    if (!pending || pending.state !== req.query.state || pending.expiresAt < Date.now()) {
        return res.redirect(robloxResultUrl('error'));
    }
    robloxLinkRequests.delete(discordId);
    if (req.query.error || !req.query.code) return res.redirect(robloxResultUrl('cancelled', pending.returnTo));
    try {
        const tokenResponse = await fetch(`${ROBLOX_OAUTH_URL}/token`, {
            method: 'POST',
            signal: AbortSignal.timeout(10000),
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                client_id: ROBLOX_CLIENT_ID,
                client_secret: ROBLOX_CLIENT_SECRET,
                grant_type: 'authorization_code',
                code: String(req.query.code),
                code_verifier: pending.verifier
            })
        });
        const token = await tokenResponse.json();
        if (!tokenResponse.ok || !token.access_token) throw new Error(`Token: stav ${tokenResponse.status}.`);
        const profileResponse = await fetch(`${ROBLOX_OAUTH_URL}/userinfo`, {
            headers: { Authorization: `Bearer ${token.access_token}` },
            signal: AbortSignal.timeout(10000)
        });
        const profile = await profileResponse.json();
        const robloxId = String(profile.sub || '');
        const robloxUsername = String(profile.preferred_username || '');
        if (!profileResponse.ok || !/^\d+$/.test(robloxId) || !robloxUsername) {
            throw new Error(`Profil: stav ${profileResponse.status}.`);
        }
        await dbRun('UPDATE discord_users SET roblox_id = ?, roblox_username = ? WHERE discord_id = ?',
            [robloxId, robloxUsername, discordId]);
        queueAuditEntry({ title: `Propojen Roblox účet „${auditText(robloxUsername)}“`, actor: username });
        res.redirect(robloxResultUrl('linked', pending.returnTo));
    } catch (err) {
        console.error('Propojení s Robloxem selhalo:', err.message);
        res.redirect(robloxResultUrl('error', pending.returnTo));
    }
});

app.put('/api/competition-visibility', requireRoles('Admin'), async (req, res) => {
    try {
        const { section, visible } = req.body || {};
        if (!['nadstavba', 'baraz', 'molcup'].includes(section) || typeof visible !== 'boolean') {
            return res.status(400).json({ success: false, error: 'Vyberte platnou soutěž a hodnotu viditelnosti.' });
        }
        await dbRun(
            'INSERT INTO site_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value',
            [`competition_visibility_${section}`, visible ? '1' : '0']
        );
        res.json({ success: true, section, visible });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.get('/api/admin/discord-users', requireRoles('Admin'), async (req, res) => {
    try {
        const users = await cachedQuery('discordUsers', ['discord_users', 'discord_user_roles'], () => dbAll(`
            SELECT discord_users.discord_id AS "discordId", discord_users.username,
                   discord_user_roles.role
            FROM discord_users
            LEFT JOIN discord_user_roles ON discord_user_roles.discord_id = discord_users.discord_id
            ORDER BY discord_users.username ASC
        `));
        const accounts = new Map();
        users.forEach(user => {
            if (!accounts.has(user.discordId)) {
                accounts.set(user.discordId, {
                    discordId: user.discordId,
                    username: user.username,
                    isOwner: user.discordId === OWNER_DISCORD_ID,
                    roles: []
                });
            }
            if (user.role) accounts.get(user.discordId).roles.push(user.role);
        });
        const validRoles = await getAssignableRoles();
        const referees = new Map((await loadRows('refereesRaw')).map(referee => [referee.discord_id, referee]));
        for (const account of accounts.values()) {
            const referee = referees.get(account.discordId);
            account.roles = account.isOwner
                ? [...validRoles]
                : resolveRoles(validRoles, account.roles.map(role => ({ role })), referee);
            account.isRegisteredReferee = Boolean(referee);
            account.isRegisteredDelegate = Boolean(referee?.is_delegate);
        }
        res.json({ success: true, data: [...accounts.values()] });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.get('/api/admin/discord-users/:discordId', requireRoles('Admin'), async (req, res) => {
    try {
        const { discordId } = req.params;
        if (!/^\d{17,20}$/.test(discordId)) {
            return res.status(400).json({ success: false, error: 'Zadejte platné Discord ID.' });
        }
        const account = await dbGet(
            'SELECT discord_id AS "discordId", username FROM discord_users WHERE discord_id = ?',
            [discordId]
        );
        if (!account) return res.status(404).json({ success: false, error: 'Discord účet v databázi nebyl nalezen.' });
        const referee = await dbGet('SELECT is_delegate FROM referees WHERE discord_id = ?', [discordId]);
        res.json({
            success: true,
            data: {
                ...account,
                isOwner: discordId === OWNER_DISCORD_ID,
                isRegisteredReferee: Boolean(referee),
                isRegisteredDelegate: Boolean(referee?.is_delegate),
                roles: await availableRolesFor(discordId)
            }
        });
    } catch (err) {
        res.status(500).json({ success: false, error: 'Discord účet se nepodařilo načíst.' });
    }
});

app.post('/api/admin/discord-invites', requireRoles('Admin'), async (req, res) => {
    try {
        const roles = await validateAssignedRoles(req.body.roles);
        if (!roles || roles.length === 0 || roles.some(role => ['Delegate', 'Referee'].includes(role))) {
            return res.status(400).json({ success: false, error: 'Vyberte alespoň jednu platnou roli.' });
        }
        const token = crypto.randomBytes(32).toString('hex');
        const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
        const encryptedToken = encryptInviteToken(token);
        const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
            .toISOString().replace('T', ' ').slice(0, 19);
        await dbRun(
            'INSERT INTO discord_invites (token_hash, token_encrypted, roles_json, expires_at, created_by) VALUES (?, ?, ?, ?, ?)',
            [tokenHash, encryptedToken, JSON.stringify(roles), expiresAt, req.auth.discordId]
        );
        
        const baseUrl = getDiscordApiOrigin();
        const inviteUrl = new URL(`/api/auth/discord?invite=${token}`, baseUrl).toString();

        res.status(201).json({ success: true, inviteUrl, expiresAt });
    } catch (err) {
        res.status(500).json({ success: false, error: 'Pozvánku se nepodařilo vytvořit.' });
    }
});

app.get('/api/admin/discord-invites', requireRoles('Admin'), async (req, res) => {
    try {
        const invites = await cachedQuery('discordInvites', ['discord_invites'], () => dbAll(
            `SELECT token_hash AS id, token_encrypted AS "tokenEncrypted", roles_json AS "rolesJson",
                    expires_at AS "expiresAt", created_at AS "createdAt"
             FROM discord_invites
             WHERE used_at IS NULL AND revoked_at IS NULL
             ORDER BY created_at DESC`
        ));
        res.json({
            success: true,
            // Vypršené pozvánky maže hodinový úklid, do té doby se jen nezobrazují.
            data: invites.map(invite => ({
                id: invite.id,
                expiresAt: invite.expiresAt,
                createdAt: invite.createdAt,
                roles: JSON.parse(invite.rolesJson),
                inviteUrl: readInviteUrl(invite.tokenEncrypted),
                expired: (invite.expiresAt instanceof Date
                    ? invite.expiresAt
                    : new Date(`${String(invite.expiresAt).replace(' ', 'T')}Z`)) <= new Date()
            })).filter(invite => !invite.expired)
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.delete('/api/admin/discord-invites/:id', requireRoles('Admin'), async (req, res) => {
    try {
        const inviteId = req.params.id;
        if (!/^[a-f0-9]{64}$/.test(inviteId)) {
            return res.status(400).json({ success: false, error: 'Pozvánka nebyla nalezena.' });
        }
        const result = await dbRun(
            `UPDATE discord_invites SET revoked_at = CURRENT_TIMESTAMP
             WHERE token_hash = ? AND used_at IS NULL AND revoked_at IS NULL`,
            [inviteId]
        );
        if (!result.changes) {
            return res.status(404).json({ success: false, error: 'Nepoužitá pozvánka nebyla nalezena.' });
        }
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, error: 'Pozvánku se nepodařilo zrušit.' });
    }
});

app.put('/api/admin/discord-users/:discordId/roles', requireRoles('Admin'), async (req, res) => {
    try {
        const { discordId } = req.params;
        const roles = await validateAssignedRoles(req.body.roles);
        if (!/^\d{17,20}$/.test(discordId) || !roles) {
            return res.status(400).json({ success: false, error: 'Zadejte platné Discord ID a seznam rolí.' });
        }
        if (discordId === OWNER_DISCORD_ID) {
            return res.status(400).json({ success: false, error: 'Role vlastníka nelze upravit.' });
        }
        const account = await dbGet('SELECT discord_id FROM discord_users WHERE discord_id = ?', [discordId]);
        if (!account) return res.status(404).json({ success: false, error: 'Discord účet nebyl nalezen.' });
        const referee = await dbGet('SELECT is_delegate FROM referees WHERE discord_id = ?', [discordId]);
        const effectiveRoles = new Set(roles.filter(role => !['Referee', 'Delegate'].includes(role)));
        if (referee) effectiveRoles.add('Referee');
        if (referee?.is_delegate) effectiveRoles.add('Delegate');
        
        await withDatabaseTransaction(async transactionClient => {
            await dbRun('DELETE FROM discord_user_roles WHERE discord_id = ?', [discordId], transactionClient);
            for (const role of effectiveRoles) {
                await dbRun('INSERT INTO discord_user_roles (discord_id, role) VALUES (?, ?)', [discordId, role], transactionClient);
            }
            if (effectiveRoles.size === 0) {
                await dbRun('DELETE FROM auth_sessions WHERE discord_id = ?', [discordId], transactionClient);
                await dbRun('UPDATE referees SET discord_id = NULL WHERE discord_id = ?', [discordId], transactionClient);
                await dbRun('DELETE FROM discord_users WHERE discord_id = ?', [discordId], transactionClient);
            }
        });
        res.json({ success: true, deleted: effectiveRoles.size === 0, roles: [...effectiveRoles] });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.delete('/api/admin/discord-users/:discordId', requireRoles('Admin'), async (req, res) => {
    try {
        const { discordId } = req.params;
        if (!/^\d{17,20}$/.test(discordId)) {
            return res.status(400).json({ success: false, error: 'Zadejte platné Discord ID.' });
        }
        if (discordId === OWNER_DISCORD_ID) {
            return res.status(400).json({ success: false, error: 'Přístup vlastníka nelze odebrat.' });
        }
        const account = await dbGet('SELECT discord_id FROM discord_users WHERE discord_id = ?', [discordId]);
        if (!account) return res.status(404).json({ success: false, error: 'Discord účet nebyl nalezen.' });
        await withDatabaseTransaction(async transactionClient => {
            await dbRun('DELETE FROM auth_sessions WHERE discord_id = ?', [discordId], transactionClient);
            await dbRun('DELETE FROM discord_user_roles WHERE discord_id = ?', [discordId], transactionClient);
            await dbRun('UPDATE referees SET discord_id = NULL WHERE discord_id = ?', [discordId], transactionClient);
            await dbRun('DELETE FROM discord_users WHERE discord_id = ?', [discordId], transactionClient);
        });
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, error: 'Přístup se nepodařilo odebrat.' });
    }
});

const STATE_QUERIES = {
    teamsRaw: [['teams'], () => dbAll(
        `SELECT id, name, short_name, league, color, base_points, deducted_points, deduction_reason,
                played, won, drawn, lost, gf, ga, updated_at, logo IS NOT NULL AS has_logo
         FROM teams ORDER BY id ASC`
    )],
    stadiumsRaw: [['stadiums'], () => dbAll('SELECT id, name, image_file FROM stadiums ORDER BY name ASC')],
    playersRaw: [['players'], () => dbAll('SELECT * FROM players ORDER BY id ASC')],
    trainersRaw: [['trainers'], () => dbAll('SELECT * FROM trainers ORDER BY id ASC')],
    refereesRaw: [['referees', 'discord_user_roles'], () => dbAll(
        `SELECT referees.*,
                (referees.discord_id = ? OR EXISTS (
                    SELECT 1 FROM discord_user_roles
                    WHERE discord_user_roles.discord_id = referees.discord_id
                )) AS has_active_account
         FROM referees ORDER BY id ASC`,
        [OWNER_DISCORD_ID]
    )],
    suspensionsRaw: [['suspensions'], () => dbAll('SELECT * FROM suspensions ORDER BY id DESC')],
    servedRaw: [['suspension_served_matches'], () => dbAll(
        'SELECT suspension_id, match_id FROM suspension_served_matches ORDER BY match_id ASC'
    )],
    deductionsRaw: [['points_deductions', 'teams'], () => dbAll(`
        SELECT points_deductions.*, teams.name AS team_name
        FROM points_deductions
        LEFT JOIN teams ON teams.id = points_deductions.team_id
        ORDER BY points_deductions.id DESC
    `)],
    settingsRaw: [['site_settings'], () => dbAll('SELECT key, value FROM site_settings')]
};

function loadRows(key) {
    const [tables, load] = STATE_QUERIES[key];
    return cachedQuery(key, tables, load);
}

// Zápasy jsou největší tabulka, proto se po úpravě zápasu dočtou jen změněné řádky.
function loadMatchRows() {
    const previous = queryCache.get('allMatchesRaw');
    const rows = cachedQuery('allMatchesRaw', ['matches'], () => {
        dirtyMatchIds.clear();
        return dbAll('SELECT * FROM matches ORDER BY round ASC, id ASC');
    });
    const entry = queryCache.get('allMatchesRaw');
    if (entry !== previous || !dirtyMatchIds.size) return rows;

    const ids = [...dirtyMatchIds];
    dirtyMatchIds.clear();
    entry.rows = Promise.all([
        rows,
        dbAll(`SELECT * FROM matches WHERE id IN (${ids.map(() => '?').join(', ')})`, ids)
    ]).then(([current, changed]) => {
        const byId = new Map(changed.map(match => [match.id, match]));
        return current
            .filter(match => !ids.includes(match.id) || byId.has(match.id))
            .map(match => byId.get(match.id) || match);
    }).catch(error => {
        if (queryCache.get('allMatchesRaw') === entry) queryCache.delete('allMatchesRaw');
        throw error;
    });
    return entry.rows;
}

async function loadStateSnapshot() {
    const keys = Object.keys(STATE_QUERIES);
    const [allMatchesRaw, ...results] = await Promise.all([loadMatchRows(), ...keys.map(loadRows)]);
    const snapshot = { allMatchesRaw, ...Object.fromEntries(keys.map((key, index) => [key, results[index]])) };
    rememberAuditNames(snapshot);
    return snapshot;
}

function imageVersion(row) {
    return String(new Date(row.updated_at).getTime() || 0);
}

// Obrázek z databáze přečte jen jednou pro každou verzi a prohlížeči dovolí si ho ponechat.
async function sendCachedImage(req, res, { cache, id, row, sql, decode, type }) {
    const version = imageVersion(row);
    let cached = cache.get(id);
    if (cached?.version !== version) {
        const stored = await dbGet(sql, [id]);
        if (!stored?.data) return res.status(404).send('Obrázek nebyl nalezen.');
        cached = { version, image: decode(stored.data) };
        cache.set(id, cached);
    }
    res.set('Content-Type', type);
    // Adresa s aktuální verzí se nikdy nemění, prohlížeč ji nemusí stahovat znovu.
    res.set('Cache-Control', req.query.v === version
        ? 'private, max-age=31536000, immutable'
        : 'private, no-cache');
    res.send(cached.image);
}

// Historie odeslaných verzí stavu (jen otisky), aby klient dostal pouze to, co se od jeho verze změnilo.
// Po restartu serveru je prázdná a klient jednou stáhne všechno.
const STATE_HISTORY_LIMIT = 200;
const stateHistory = new Map();
const sectionManifests = new Map();

const hashOf = text => crypto.createHash('sha1').update(text).digest('base64');

function buildStateManifest(payload) {
    return Object.fromEntries(Object.entries(payload).map(([key, value]) => {
        const hash = hashOf(JSON.stringify(value));
        const cacheKey = `${key}:${hash}`;
        let section = sectionManifests.get(cacheKey);
        if (!section) {
            // Po položkách lze posílat jen pole, kde má každá položka jedinečné id.
            let items = null;
            if (Array.isArray(value) && value.every(item => item?.id != null)) {
                items = new Map(value.map(item => [item.id, hashOf(JSON.stringify(item))]));
                if (items.size !== value.length) items = null;
            }
            section = { hash, items };
            if (sectionManifests.size >= 1000) sectionManifests.clear();
            sectionManifests.set(cacheKey, section);
        }
        return [key, section];
    }));
}

function rememberStateVersion(version, manifest) {
    stateHistory.delete(version);
    stateHistory.set(version, manifest);
    if (stateHistory.size > STATE_HISTORY_LIMIT) stateHistory.delete(stateHistory.keys().next().value);
}

function buildStateDelta(previous, current, payload) {
    const set = {};
    const patch = {};
    for (const [key, section] of Object.entries(current)) {
        const old = previous[key];
        if (old?.hash === section.hash) continue;
        if (!old?.items || !section.items) {
            set[key] = payload[key];
            continue;
        }
        const kept = [...old.items.keys()].filter(id => section.items.has(id));
        const added = [...section.items.keys()].filter(id => !old.items.has(id));
        const order = [...section.items.keys()];
        patch[key] = {
            upsert: payload[key].filter(item => old.items.get(item.id) !== section.items.get(item.id)),
            remove: [...old.items.keys()].filter(id => !section.items.has(id)),
            // Pořadí se posílá jen tehdy, když ho klient neodvodí sám.
            ...(isDeepStrictEqual([...kept, ...added], order) ? {} : { order })
        };
    }
    return { set, patch };
}

// Zrcadlí js/card-stats.js: druhá žlutá se ve statistikách počítá jen jako červená
// a žluté karty téhož hráče v zápase se ruší.
function normalizeCardEvents(events) {
    const list = Array.isArray(events) ? events : [];
    const secondYellowPlayers = new Set(list
        .filter(event => event.type === 'Second_Yellow_Card' && event.targetType !== 'staff' && event.playerId)
        .map(event => Number(event.playerId)));
    return list
        .filter(event => !(event.type === 'Yellow_Card' && event.targetType !== 'staff' && secondYellowPlayers.has(Number(event.playerId))))
        .map(event => event.type === 'Second_Yellow_Card' ? { ...event, type: 'Red_Card' } : event);
}

function buildRefereeMatchStats(allMatchesRaw) {
    const refereeMatchStats = new Map();
    for (const match of allMatchesRaw) {
        if (!['Completed', 'In_Progress'].includes(match.status)) continue;
        const assignedReferees = [...new Set([match.referee, match.fourth_ref, match.var].filter(Boolean))];
        if (!assignedReferees.length) continue;

        let events = [];
        try {
            events = JSON.parse(match.events_json || '[]');
        } catch (error) {
            console.warn(`Události zápasu ${match.id} nelze načíst pro profil rozhodčího:`, error.message);
        }
        if (!Array.isArray(events)) events = [];
        events = normalizeCardEvents(events);
        const matchStats = {
            match: {
                id: match.id,
                homeTeamId: match.home_team_id,
                awayTeamId: match.away_team_id,
                homeScore: match.home_score,
                awayScore: match.away_score,
                status: match.status,
                competition: match.competition,
                matchDate: match.match_date
            },
            yellowCards: events.filter(event => event.type === 'Yellow_Card').length,
            redCards: events.filter(event => event.type === 'Red_Card').length,
            penalties: events.filter(event =>
                ['Goal', 'Missed_Penalty'].includes(event.type) && event.goalType === 'Penalty'
            ).length
        };
        const timestamp = match.match_date && match.match_date !== 'TBA'
            ? Date.parse(match.match_date)
            : 0;
        matchStats.timestamp = Number.isFinite(timestamp) ? timestamp : 0;

        for (const refereeName of assignedReferees) {
            const profile = refereeMatchStats.get(refereeName) || {
                appearances: 0,
                yellowCards: 0,
                redCards: 0,
                penalties: 0,
                matches: []
            };
            profile.appearances++;
            profile.yellowCards += matchStats.yellowCards;
            profile.redCards += matchStats.redCards;
            profile.penalties += matchStats.penalties;
            profile.matches.push(matchStats);
            refereeMatchStats.set(refereeName, profile);
        }
    }
    for (const profile of refereeMatchStats.values()) {
        profile.matches.sort((a, b) => b.timestamp - a.timestamp || b.match.id - a.match.id);
        profile.matches = profile.matches.slice(0, 10).map(({ timestamp, ...item }) => item);
    }
    return refereeMatchStats;
}

function toRefereeProfile(r, refereeMatchStats, viewerDiscordId) {
    const matchStats = refereeMatchStats.get(r.roblox_nick) || {
        appearances: 0,
        yellowCards: 0,
        redCards: 0,
        penalties: 0,
        matches: []
    };
    return {
        id: r.id,
        robloxNick: r.roblox_nick,
        discordNick: r.discord_nick,
        license: r.license,
        status: r.status,
        suspensionReason: r.suspension_reason || '',
        isDelegate: Boolean(r.is_delegate),
        isRegistered: Boolean(r.has_active_account),
        isCurrentUser: r.discord_id === viewerDiscordId,
        matchStats: {
            appearances: matchStats.appearances,
            yellowCards: matchStats.yellowCards,
            redCards: matchStats.redCards,
            penalties: matchStats.penalties
        },
        matchHistory: matchStats.matches
    };
}

// Profil jednoho rozhodčího z nominace; dostupný každé roli (celý seznam ne).
app.get('/api/referees/profile', async (req, res) => {
    if (!req.auth.roles.length) {
        return res.status(403).json({ success: false, error: 'Nemáte přístup k profilům rozhodčích.' });
    }
    try {
        const { refereesRaw, allMatchesRaw } = await loadStateSnapshot();
        const referee = refereesRaw.find(row => req.query.id !== undefined
            ? row.id === Number(req.query.id)
            : row.roblox_nick === req.query.name);
        if (!referee) return res.status(404).json({ success: false, error: 'Rozhodčí nebyl nalezen.' });
        res.json({
            success: true,
            referee: toRefereeProfile(referee, buildRefereeMatchStats(allMatchesRaw), req.auth.discordId)
        });
    } catch (err) {
        console.error('Profil rozhodčího se nepodařilo načíst:', err.message);
        res.status(500).json({ success: false, error: 'Profil rozhodčího se nepodařilo načíst.' });
    }
});

app.get('/api/state', async (req, res) => {
    // Uživatel bez role nemá přístup; klient podle 401 ukončí relaci.
    if (!req.auth.roles.length) {
        return res.status(401).json({ success: false, error: 'Přístup k portálu byl odebrán.' });
    }
    try {
        const {
            teamsRaw, stadiumsRaw, playersRaw, trainersRaw, refereesRaw, allMatchesRaw,
            suspensionsRaw, servedRaw, deductionsRaw, settingsRaw
        } = await loadStateSnapshot();
        const matchesRaw = allMatchesRaw;
        const refereeMatchStats = buildRefereeMatchStats(allMatchesRaw);
        const settings = new Map(settingsRaw.map(setting => [setting.key, setting.value]));
        const competitionVisibilitySettings = settingsRaw.filter(setting => setting.key.startsWith('competition_visibility_'));
        const servedMatchIdsBySuspension = new Map();
        for (const row of servedRaw) {
            if (!servedMatchIdsBySuspension.has(row.suspension_id)) servedMatchIdsBySuspension.set(row.suspension_id, []);
            servedMatchIdsBySuspension.get(row.suspension_id).push(Number(row.match_id));
        }
        const competitionVisibility = Object.fromEntries(competitionVisibilitySettings.map(setting => [
            setting.key.replace('competition_visibility_', ''),
            setting.value === '1'
        ]));

        const teams = teamsRaw.map(t => ({
            id: t.id,
            name: t.name,
            shortName: t.short_name || t.name,
            league: t.league,
            logo: null,
            logoVersion: t.has_logo ? imageVersion(t) : null,
            color: t.color || '#13236b',
            basePoints: t.base_points,
            deducted: t.deducted_points,
            deductionReason: t.deduction_reason || '',
            played: t.played,
            won: t.won,
            drawn: t.drawn,
            lost: t.lost,
            gf: t.gf,
            ga: t.ga
        }));
        const stadiums = stadiumsRaw.map(stadium => ({
            id: stadium.id,
            name: stadium.name,
            hasImage: Boolean(stadium.image_file),
            imageFile: stadium.image_file || null
        }));

        const players = playersRaw.map(p => ({
            id: p.id,
            teamId: p.team_id,
            robloxNick: p.roblox_nick,
            discordNick: p.discord_nick,
            discordId: p.discord_id,
            robloxId: p.roblox_id,
            goals: p.goals,
            assists: p.assists,
            cleanSheets: p.clean_sheets,
            motm: p.motm,
            isTransferBanned: Boolean(p.is_transfer_banned),
            transferBanUntil: p.transfer_ban_until,
            isArchived: Boolean(p.is_archived)
        }));

        const referees = refereesRaw.map(r => toRefereeProfile(r, refereeMatchStats, req.auth.discordId));
        const canViewRefereeDirectory = req.auth.roles.some(role =>
            ['Admin', 'Referee_Manager', 'DK', 'Delegate'].includes(role)
        );

        const trainers = trainersRaw.map(t => ({
            id: t.id,
            teamId: t.team_id,
            robloxNick: t.roblox_nick,
            discordNick: t.discord_nick,
            role: t.role || 'Coach'
        }));

        const matches = matchesRaw.map(m => {
            let checks = {}, periodChecks = {}, homeRoster = [], awayRoster = [], homeStaff = [], awayStaff = [], events = [];
            try { checks = JSON.parse(m.checks_json || '{}'); } catch (e) {}
            try { periodChecks = JSON.parse(m.period_checks_json || '{}'); } catch (e) {}
            try { homeRoster = JSON.parse(m.home_roster_json || '[]'); } catch (e) {}
            try { awayRoster = JSON.parse(m.away_roster_json || '[]'); } catch (e) {}
            try { homeStaff = JSON.parse(m.home_staff_json || '[]'); } catch (e) {}
            try { awayStaff = JSON.parse(m.away_staff_json || '[]'); } catch (e) {}
            try { events = JSON.parse(m.events_json || '[]'); } catch (e) {}

            return {
                id: m.id,
                round: m.round,
                competition: m.competition,
                cupStage: m.cup_stage,
                homeTeamId: m.home_team_id,
                awayTeamId: m.away_team_id,
                homeScore: m.home_score,
                awayScore: m.away_score,
                homePenaltyScore: m.home_penalty_score || 0,
                awayPenaltyScore: m.away_penalty_score || 0,
                stadium: m.stadium || 'TBD',
                matchDate: m.match_date || 'TBA',
                status: m.status,
                referee: m.referee,
                delegate: m.delegate,
                fourthRef: m.fourth_ref,
                var: m.var,
                recorder: m.recorder,
                spectators: m.spectators,
                startTime: m.start_time,
                endTime: m.end_time,
                isReady: Boolean(m.is_ready),
                isLocked: Boolean(m.is_locked),
                isForfeited: Boolean(m.is_forfeited),
                forfeitWinner: m.forfeit_winner,
                forfeitReason: m.forfeit_reason,
                delegateReview: m.delegate_review,
                delegateAlertRefMgr: Boolean(m.delegate_alert_ref_mgr),
                punishmentStatement: m.punishment_statement,
                sendStatementToDK: Boolean(m.send_statement_to_dk),
                checks,
                periodChecks,
                homeRoster,
                awayRoster,
                homeStaff,
                awayStaff,
                events
            };
        });

        const suspensions = suspensionsRaw.map(s => {
            const servedMatchIds = servedMatchIdsBySuspension.get(s.id) || [];
            const remainingMatches = s.type === 'Match_Count'
                ? Math.max(0, (s.matches_count || 0) - servedMatchIds.length)
                : null;
            const isActive = s.type === 'Match_Count'
                ? remainingMatches > 0
                : Boolean(s.duration_time && new Date(s.duration_time) > new Date());
            return {
                id: s.id,
                playerId: s.player_id,
                teamId: s.team_id,
                playerName: s.player_nick,
                playerNick: s.player_nick,
                teamName: s.team_name,
                type: s.type,
                matchesTotal: s.type === 'Match_Count' ? (s.matches_count || 0) : null,
                servedMatchIds,
                remainingMatches,
                matchesLeft: remainingMatches,
                matchId: s.match_id ?? null,
                untilDate: s.duration_time,
                reason: s.reason,
                isActive,
                dateAdded: s.created_at
            };
        });

        const pointsDeductions = deductionsRaw.map(d => ({
            id: d.id,
            teamId: d.team_id,
            teamName: d.team_name,
            points: d.points,
            reason: d.reason,
            dateAdded: d.created_at
        }));

        const payload = {
            teams,
            stadiums,
            players,
            trainers,
            referees: canViewRefereeDirectory ? referees : [],
            refereeCount: referees.length,
            matches,
            refereeAssignments: allMatchesRaw.map(match => ({
                id: match.id,
                competition: match.competition,
                round: match.round,
                cupStage: match.cup_stage,
                matchDate: match.match_date,
                stadium: match.stadium,
                homeTeamId: match.home_team_id,
                awayTeamId: match.away_team_id,
                status: match.status,
                referee: match.referee,
                delegate: match.delegate,
                fourthRef: match.fourth_ref,
                var: match.var
            })),
            suspensions,
            pointsDeductions,
            playerSyncEnabled: playerSyncStatus.enabled,
            maintenanceMode: settings.get('maintenance_mode') === '1',
            maintenanceNotice: settings.get('maintenance_notice') || '',
            competitionVisibility: {
                nadstavba: Boolean(competitionVisibility.nadstavba),
                baraz: Boolean(competitionVisibility.baraz),
                molcup: Boolean(competitionVisibility.molcup)
            }
        };
        const body = JSON.stringify(payload);
        const version = crypto.createHash('sha1').update(body).digest('hex');
        const manifest = stateHistory.get(version) || buildStateManifest(payload);
        rememberStateVersion(version, manifest);
        if (req.query.since === version) return res.json({ success: true, unchanged: true });
        const previous = req.query.delta === '1' && stateHistory.get(req.query.since);
        if (previous) {
            return res.json({ success: true, version, delta: buildStateDelta(previous, manifest, payload) });
        }
        res.type('json').send(`{"success":true,"version":"${version}","data":${body}}`);
    } catch (err) {
        console.error('Chyba při načítání stavu:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

app.get('/api/teams/:id/logo', sendTeamLogo);

async function sendTeamLogo(req, res) {
    try {
        const id = Number(req.params.id);
        const row = (await loadRows('teamsRaw')).find(team => team.id === id);
        if (!row?.has_logo) return res.status(404).send('Logo týmu nebylo nalezeno.');
        await sendCachedImage(req, res, {
            cache: teamLogoCache, id, row, type: 'image/png',
            sql: 'SELECT logo AS data FROM teams WHERE id = ?',
            decode: data => Buffer.from(data.slice(data.indexOf(',') + 1), 'base64')
        });
    } catch (error) {
        console.error('Logo týmu se nepodařilo načíst:', error.message);
        res.status(500).send('Logo týmu se nepodařilo načíst.');
    }
}

app.put('/api/maintenance', requireRoles('Admin'), async (req, res) => {
    try {
        if (typeof req.body.enabled !== 'boolean') {
            return res.status(400).json({ success: false, error: 'Pole enabled musí být boolean.' });
        }
        if (req.body.notice !== undefined &&
            (typeof req.body.notice !== 'string' || req.body.notice.length > 500)) {
            return res.status(400).json({ success: false, error: 'Poznámka k údržbě musí být text do 500 znaků.' });
        }
        await dbRun(
            "INSERT INTO site_settings (key, value) VALUES ('maintenance_mode', ?) ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value",
            [req.body.enabled ? '1' : '0']
        );
        if (req.body.notice !== undefined) {
            await dbRun(
                "INSERT INTO site_settings (key, value) VALUES ('maintenance_notice', ?) ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value",
                [req.body.notice.trim()]
            );
        }
        res.json({ success: true, enabled: req.body.enabled });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/trainers', requireRoles('Admin'), async (req, res) => {
    try {
        const robloxNick = typeof req.body.robloxNick === 'string' ? req.body.robloxNick.trim() : '';
        const discordNick = normalizeDiscordUsername(req.body.discordNick);
        const teamId = Number(req.body.teamId);
        const role = req.body.role || 'Coach';
        if (!robloxNick || !discordNick || !Number.isInteger(teamId) || !['Owner', 'Coach'].includes(role)) {
            return res.status(400).json({ success: false, error: 'Vyplňte platný Roblox/Discord username, tým a roli.' });
        }
        
        const count = await dbGet('SELECT COUNT(*) AS count FROM trainers WHERE team_id = ? AND role = \'Coach\'', [teamId]);
        if (role === 'Coach' && Number(count.count) >= 3) {
            return res.status(409).json({ success: false, error: 'Tým může mít nejvýše 3 trenéry.' });
        }

        const result = await dbRun(
            `INSERT INTO trainers (team_id, roblox_nick, discord_nick, role) VALUES (?, ?, ?, ?)`,
            [teamId, robloxNick, discordNick, role]
        );
        res.status(201).json({ success: true, id: result.lastID });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.get('/api/stadium-images', requireRoles('Admin'), (req, res) => {
    try {
        res.json({ success: true, images: listStadiumImages() });
    } catch (error) {
        console.error('Obrázky stadionů se nepodařilo vypsat:', error.message);
        res.status(500).json({ success: false, error: 'Obrázky stadionů se nepodařilo vypsat.' });
    }
});

app.post('/api/stadiums', requireRoles('Admin'), async (req, res) => {
    try {
        const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
        if (!name || name.length > 100) {
            return res.status(400).json({ success: false, error: 'Zadejte název stadionu do 100 znaků.' });
        }
        const imageFile = req.body?.imageFile;
        if (!listStadiumImages().includes(imageFile)) {
            return res.status(400).json({ success: false, error: 'Vyberte obrázek ze složky assets/stadiums.' });
        }
        const existing = await dbGet('SELECT id FROM stadiums WHERE name = ?', [name]);
        if (existing) {
            await dbRun(
                'UPDATE stadiums SET image_file = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
                [imageFile, existing.id]
            );
            return res.json({ success: true, id: existing.id, updated: true });
        }
        const result = await dbRun(
            'INSERT INTO stadiums (name, image_file) VALUES (?, ?)',
            [name, imageFile]
        );
        res.status(201).json({ success: true, id: result.lastID, updated: false });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.delete('/api/stadiums/:id', requireRoles('Admin'), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) {
        return res.status(400).json({ success: false, error: 'Neplatné ID stadionu.' });
    }
    try {
        const deletedName = await withDatabaseTransaction(async transactionClient => {
            const stadium = await dbGet('SELECT name FROM stadiums WHERE id = ?', [id], transactionClient);
            if (!stadium) return null;
            await dbRun(
                "UPDATE matches SET stadium = 'TBD', updated_at = CURRENT_TIMESTAMP WHERE trim(stadium) = ?",
                [stadium.name],
                transactionClient
            );
            await dbRun('DELETE FROM stadiums WHERE id = ?', [id], transactionClient);
            return stadium.name;
        });
        if (deletedName === null) {
            return res.status(404).json({ success: false, error: 'Stadion nebyl nalezen.' });
        }
        res.json({ success: true, name: deletedName });
    } catch (error) {
        console.error('Stadion se nepodařilo smazat:', error.message);
        res.status(500).json({ success: false, error: 'Stadion se nepodařilo smazat.' });
    }
});

app.post('/api/teams', requireRoles('Admin'), async (req, res) => {
    try {
        const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
        if (req.body.shortName !== undefined && typeof req.body.shortName !== 'string') {
            return res.status(400).json({ success: false, error: 'Krátký název týmu musí být text.' });
        }
        const shortName = typeof req.body.shortName === 'string' ? req.body.shortName.trim() : '';
        const finalShortName = shortName || name;
        const league = req.body.league;
        const color = req.body.color === undefined ? '#13236b' : req.body.color;
        const logo = validateTeamLogo(req.body.logo);
        if (!name || name.length > 100 || !finalShortName || finalShortName.length > 40 || !['1_Liga', '2_Liga'].includes(league)) {
            return res.status(400).json({ success: false, error: 'Zadejte celý název, krátký název do 40 znaků a platnou ligu.' });
        }
        if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) {
            return res.status(400).json({ success: false, error: 'Barva týmu musí být platná hexadecimální barva.' });
        }
        if (!logo.valid) return res.status(400).json({ success: false, error: 'Logo musí být čtvercový obrázek.' });
        const result = await dbRun(
            'INSERT INTO teams (name, short_name, league, logo, color) VALUES (?, ?, ?, ?, ?)',
            [name, finalShortName, league, logo.value, color.toUpperCase()]
        );
        res.status(201).json({ success: true, id: result.lastID });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.put('/api/teams/:id', requireRoles('Admin'), async (req, res) => {
    try {
        const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
        const existingTeam = await dbGet('SELECT short_name, color FROM teams WHERE id = ?', [req.params.id]);
        if (!existingTeam) return res.status(404).json({ success: false, error: 'Tým nebyl nalezen.' });
        const shortName = req.body.shortName === undefined
            ? (existingTeam?.short_name || name)
            : (typeof req.body.shortName === 'string' ? req.body.shortName.trim() : '');
        const league = req.body.league;
        const color = req.body.color === undefined ? existingTeam.color || '#13236b' : req.body.color;
        if (!name || name.length > 100 || !shortName || shortName.length > 40 || !['1_Liga', '2_Liga'].includes(league)) {
            return res.status(400).json({ success: false, error: 'Zadejte celý název, krátký název do 40 znaků a platnou ligu.' });
        }
        if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) {
            return res.status(400).json({ success: false, error: 'Barva týmu musí být platná hexadecimální barva.' });
        }
        let result;
        if (req.body.logo !== undefined) {
            const logo = validateTeamLogo(req.body.logo);
            if (!logo.valid) return res.status(400).json({ success: false, error: 'Logo musí být čtvercový obrázek.' });
            result = await dbRun(
                'UPDATE teams SET name = ?, short_name = ?, league = ?, logo = ?, color = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
                [name, shortName, league, logo.value, color.toUpperCase(), req.params.id]
            );
        } else {
            result = await dbRun(
                // updated_at určuje verzi loga, proto se bez nového loga nemění.
                'UPDATE teams SET name = ?, short_name = ?, league = ?, color = ? WHERE id = ?',
                [name, shortName, league, color.toUpperCase(), req.params.id]
            );
        }
        if (!result.changes) return res.status(404).json({ success: false, error: 'Tým nebyl nalezen.' });
        if (req.body.logo !== undefined) teamLogoCache.delete(Number(req.params.id));
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.delete('/api/teams/:id', requireRoles('Admin'), async (req, res) => {
    try {
        const teamId = req.params.id;
        const matches = await dbGet(
            'SELECT COUNT(*) AS count FROM matches WHERE home_team_id = ? OR away_team_id = ?',
            [teamId, teamId]
        );
        if (Number(matches.count) > 0) {
            return res.status(409).json({ success: false, error: 'Tým nelze smazat, dokud má naplánované nebo odehrané zápasy.' });
        }
        await dbRun('UPDATE players SET team_id = NULL WHERE team_id = ?', [teamId]);
        const result = await dbRun('DELETE FROM teams WHERE id = ?', [teamId]);
        if (!result.changes) return res.status(404).json({ success: false, error: 'Tým nebyl nalezen.' });
        await dbRun('DELETE FROM discord_user_roles WHERE role = ?', [`Team_Manager_${teamId}`]);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.get('/api/players', async (req, res) => {
    try {
        const rows = await cachedQuery('playersByNick', ['players'], () =>
            dbAll('SELECT * FROM players ORDER BY roblox_nick ASC'));
        res.json({ success: true, data: rows });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/players', requireRoles('Admin'), async (req, res) => {
    try {
        if (playerSyncStatus.enabled) {
            return res.status(409).json({ success: false, error: 'Hráčská data spravuje Discord bot; upravte hráče přímo v botovi.' });
        }
        const { teamId, robloxNick, discordNick, isTransferBanned } = req.body;
        const normalizedDiscordNick = normalizeDiscordUsername(discordNick);
        if (!robloxNick || !normalizedDiscordNick) {
            return res.status(400).json({ success: false, error: 'Roblox Nick i Discord Nick jsou povinné!' });
        }
        const result = await dbRun(
            `INSERT INTO players (team_id, roblox_nick, discord_nick, is_transfer_banned) VALUES (?, ?, ?, ?)`,
            [teamId || null, robloxNick.trim(), normalizedDiscordNick, isTransferBanned ? true : false]
        );
        res.status(201).json({ success: true, id: result.lastID });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.put('/api/players/:id', requireRoles('Admin'), async (req, res) => {
    try {
        const id = req.params.id;
        const { teamId, isTransferBanned, goals, assists, cleanSheets, motm } = req.body;
        if (playerSyncStatus.enabled &&
            (teamId !== undefined || isTransferBanned !== undefined)) {
            return res.status(409).json({ success: false, error: 'Tým a Transfer Ban spravuje Discord bot.' });
        }
        const transferBanned = isTransferBanned !== undefined ? (isTransferBanned ? true : false) : null;
        await dbRun(
            `UPDATE players SET 
                team_id = COALESCE(?, team_id),
                is_transfer_banned = COALESCE(?, is_transfer_banned),
                goals = COALESCE(?, goals),
                assists = COALESCE(?, assists),
                clean_sheets = COALESCE(?, clean_sheets),
                motm = COALESCE(?, motm),
                updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
            [teamId, transferBanned, goals, assists, cleanSheets, motm, id]
        );
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.delete('/api/players/:id', requireRoles('Admin'), async (req, res) => {
    try {
        if (playerSyncStatus.enabled) {
            return res.status(409).json({ success: false, error: 'Hráčský seznam spravuje Discord bot.' });
        }
        await dbRun('DELETE FROM players WHERE id = ?', [req.params.id]);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.get('/api/referees', requireRoles('Admin', 'Referee_Manager', 'DK', 'Delegate'), async (req, res) => {
    try {
        const rows = await cachedQuery('refereeDirectoryRows', ['referees', 'discord_user_roles'], () => dbAll(
            `SELECT id, roblox_nick AS "robloxNick", discord_nick AS "discordNick",
                    license, status, suspension_reason AS "suspensionReason", is_delegate AS "isDelegate",
                    (discord_id = ? OR EXISTS (
                        SELECT 1 FROM discord_user_roles
                        WHERE discord_user_roles.discord_id = referees.discord_id
                    )) AS "isRegistered"
             FROM referees ORDER BY roblox_nick ASC`,
            [OWNER_DISCORD_ID]
        ));
        res.json({ success: true, data: rows });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/referees', requireRoles('Admin', 'Referee_Manager'), async (req, res) => {
    res.status(409).json({
        success: false,
        error: 'Rozhodčí se registrují výhradně přes Discord bota.'
    });
});

app.put('/api/referees/:id', requireRoles('Admin', 'Referee_Manager'), async (req, res) => {
    try {
        const id = req.params.id;
        const { isDelegate } = req.body;
        if (typeof isDelegate !== 'boolean') {
            return res.status(400).json({ success: false, error: 'Pole isDelegate musí být boolean.' });
        }
        const existing = await dbGet('SELECT discord_id FROM referees WHERE id = ?', [id]);
        if (!existing) return res.status(404).json({ success: false, error: 'Profil rozhodčího nebyl nalezen.' });
        await withDatabaseTransaction(async transactionClient => {
            await dbRun(
                'UPDATE referees SET is_delegate = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
                [isDelegate, id],
                transactionClient
            );
            await syncRegisteredRefereeRole(existing.discord_id, true, transactionClient);
            await syncRegisteredDelegateRole(existing.discord_id, isDelegate, transactionClient);
        });
        res.json({ success: true, isDelegate });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.delete('/api/referees/:id', requireRoles('Admin', 'Referee_Manager'), async (req, res) => {
    res.status(409).json({
        success: false,
        error: 'Licence rozhodčích spravuje Discord bot.'
    });
});

app.get('/api/matches', async (req, res) => {
    try {
        const rows = await loadMatchRows();
        res.json({ success: true, data: rows });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/matches', requireRoles('Admin'), async (req, res) => {
    try {
        const m = req.body || {};
        const stadiumName = typeof m.stadium === 'string' ? m.stadium.trim() : '';
        if (!stadiumName || !await dbGet('SELECT id FROM stadiums WHERE name = ? AND image_file IS NOT NULL', [stadiumName])) {
            return res.status(400).json({ success: false, error: 'Vyberte stadion s obrázkem.' });
        }
        const result = await dbRun(
            `INSERT INTO matches (
                round, competition, cup_stage, home_team_id, away_team_id,
                home_score, away_score, stadium, match_date, status, recorder,
                checks_json, period_checks_json, home_roster_json, away_roster_json,
                home_staff_json, away_staff_json, events_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                m.round || 1,
                m.competition || 'CVFL 1. Liga',
                m.cupStage || null,
                m.homeTeamId,
                m.awayTeamId,
                m.homeScore || 0,
                m.awayScore || 0,
                m.stadium || 'TBD',
                m.matchDate || 'TBD',
                m.status || 'Scheduled',
                m.recorder || '',
                JSON.stringify(m.checks || {}),
                JSON.stringify(m.periodChecks || {}),
                JSON.stringify(m.homeRoster || []),
                JSON.stringify(m.awayRoster || []),
                JSON.stringify(m.homeStaff || []),
                JSON.stringify(m.awayStaff || []),
                JSON.stringify(m.events || [])
            ]
        );
        res.status(201).json({ success: true, id: result.lastID });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.put('/api/matches/:id', requireMatchEditor, async (req, res) => {
    try {
        const id = req.params.id;
        const m = req.body || {};
        const currentMatch = req.matchRecord || await dbGet('SELECT * FROM matches WHERE id = ?', [id]);
        if (!currentMatch) return res.status(404).json({ success: false, error: 'Zápas nebyl nalezen.' });
        if (m.stadium !== undefined && m.stadium !== (currentMatch.stadium || 'TBD')) {
            const stadiumName = typeof m.stadium === 'string' ? m.stadium.trim() : '';
            if (!stadiumName || !await dbGet('SELECT id FROM stadiums WHERE name = ? AND image_file IS NOT NULL', [stadiumName])) {
                return res.status(400).json({ success: false, error: 'Vyberte stadion s obrázkem.' });
            }
            m.stadium = stadiumName;
        }

        const roles = req.auth.roles;
        const nominationFields = [
            ['referee', 'referee'],
            ['delegate', 'delegate'],
            ['fourthRef', 'fourth_ref'],
            ['var', 'var']
        ];
        const changedNomination = nominationFields.some(([field, column]) =>
            m[field] !== undefined && !isDeepStrictEqual(m[field], currentMatch[column])
        );
        if (changedNomination && !roles.some(role => ['Admin', 'Referee_Manager'].includes(role))) {
            return res.status(403).json({ success: false, error: 'Nominace může upravovat pouze vedení ligy nebo vedení rozhodčích.' });
        }
        const canSetOfficialState = roles.some(role => ['Admin', 'DK', 'Referee_Manager', 'Referee'].includes(role));
        const canSetReady = canSetOfficialState;
        if (m.isReady !== undefined && Boolean(m.isReady) !== Boolean(currentMatch.is_ready) && !canSetReady) {
            return res.status(403).json({ success: false, error: 'Zápis může připravit ke kontrole pouze rozhodčí.' });
        }

        const storedChecks = JSON.parse(currentMatch.checks_json || '{}');
        const defaults = {
            fansIssue: false, systemIssue: false, playersIssue: false, staffIssue: false,
            homeStaffReviewed: false, awayStaffReviewed: false
        };
        const nextChecks = { ...defaults, ...storedChecks, ...(m.checks || {}) };
        const reviewKeys = ['homeStaffReviewed', 'awayStaffReviewed'];
        const managedTeamIds = roles
            .filter(role => role.startsWith('Team_Manager_'))
            .map(role => Number(role.slice('Team_Manager_'.length)));
        const reviewTeamIds = {
            homeStaffReviewed: currentMatch.home_team_id,
            awayStaffReviewed: currentMatch.away_team_id
        };
        for (const key of reviewKeys) {
            if (m.checks?.[key] === undefined || Boolean(m.checks[key]) === Boolean(({ ...defaults, ...storedChecks })[key])) continue;
            if (!managedTeamIds.includes(reviewTeamIds[key])) {
                return res.status(403).json({ success: false, error: 'Kontrolu může potvrdit pouze vedoucí příslušného týmu.' });
            }
            if (!currentMatch.is_ready || currentMatch.is_locked) {
                return res.status(403).json({ success: false, error: 'Kontrolu týmu lze potvrdit až po přípravě zápisu.' });
            }
        }

        if (req.teamManagerTeamIds) {
            const allowedReviewKeys = new Set([
                ...(req.teamManagerTeamIds.includes(currentMatch.home_team_id) ? ['homeStaffReviewed'] : []),
                ...(req.teamManagerTeamIds.includes(currentMatch.away_team_id) ? ['awayStaffReviewed'] : [])
            ]);
            const requestedChecks = { ...defaults, ...storedChecks, ...(m.checks || {}) };
            for (const key of reviewKeys) {
                if (!allowedReviewKeys.has(key)) requestedChecks[key] = Boolean(({ ...defaults, ...storedChecks })[key]);
            }
            const hasOtherCheckChanges = Object.keys({ ...defaults, ...storedChecks, ...(m.checks || {}) })
                .some(key => !allowedReviewKeys.has(key) && !reviewKeys.includes(key) &&
                    !isDeepStrictEqual(requestedChecks[key], { ...defaults, ...storedChecks }[key]));
            if (hasOtherCheckChanges || reviewKeys.some(key => !allowedReviewKeys.has(key) &&
                requestedChecks[key] !== Boolean(({ ...defaults, ...storedChecks })[key]))) {
                return res.status(403).json({ success: false, error: 'Vedoucí týmu může potvrdit pouze kontrolu svého týmu.' });
            }
            if (m.checks && reviewKeys.some(key => allowedReviewKeys.has(key) && m.checks[key] !== undefined &&
                Boolean(m.checks[key]) !== Boolean(({ ...defaults, ...storedChecks })[key])) &&
                (!currentMatch.is_ready || currentMatch.is_locked)) {
                return res.status(403).json({ success: false, error: 'Kontrolu týmu lze potvrdit až po přípravě zápisu.' });
            }
            m.checks = requestedChecks;
            Object.assign(nextChecks, requestedChecks);
        }

        const changedProtocolFields = [
            ['homeScore', 'home_score'],
            ['awayScore', 'away_score'],
            ['homePenaltyScore', 'home_penalty_score'],
            ['awayPenaltyScore', 'away_penalty_score'],
            ['homeRoster', 'home_roster_json'],
            ['awayRoster', 'away_roster_json'],
            ['homeStaff', 'home_staff_json'],
            ['awayStaff', 'away_staff_json'],
            ['events', 'events_json'],
            ['periodChecks', 'period_checks_json']
        ].some(([field, column]) => m[field] !== undefined &&
            !isDeepStrictEqual(m[field], typeof currentMatch[column] === 'string' && currentMatch[column].startsWith('[')
                ? JSON.parse(currentMatch[column])
                : typeof currentMatch[column] === 'string' && currentMatch[column].startsWith('{')
                    ? JSON.parse(currentMatch[column])
                    : currentMatch[column]));
        const changedIssueChecks = ['fansIssue', 'systemIssue', 'playersIssue', 'staffIssue'].some(key =>
            nextChecks[key] !== Boolean(({ ...defaults, ...storedChecks })[key]));
        const resetReviewRequired = currentMatch.is_ready && (changedProtocolFields || changedIssueChecks);

        if (req.teamManagerTeamIds) {
            const immutableFields = [
                ['homeScore', 'home_score'],
                ['awayScore', 'away_score'],
                ['stadium', 'stadium'],
                ['matchDate', 'match_date'],
                ['status', 'status'],
                ['referee', 'referee'],
                ['delegate', 'delegate'],
                ['fourthRef', 'fourth_ref'],
                ['var', 'var'],
                ['isReady', 'is_ready', Boolean],
                ['isLocked', 'is_locked', Boolean],
                ['isForfeited', 'is_forfeited', Boolean],
                ['forfeitWinner', 'forfeit_winner'],
                ['forfeitReason', 'forfeit_reason'],
                ['delegateReview', 'delegate_review'],
                ['delegateAlertRefMgr', 'delegate_alert_ref_mgr', Boolean],
                ['punishmentStatement', 'punishment_statement'],
                ['sendStatementToDK', 'send_statement_to_dk', Boolean]
            ];
            for (const [field, column, normalize] of immutableFields) {
                if (m[field] !== undefined) {
                    const storedValue = normalize ? normalize(req.matchRecord[column]) : req.matchRecord[column];
                    if (!isDeepStrictEqual(m[field], storedValue)) {
                        return res.status(403).json({ success: false, error: 'Vedoucí mužstva nemůže měnit údaje zápasu.' });
                    }
                }
            }
            for (const [field, column, teamColumn] of [
                ['homeRoster', 'home_roster_json', 'home_team_id'],
                ['awayRoster', 'away_roster_json', 'away_team_id'],
                ['homeStaff', 'home_staff_json', 'home_team_id'],
                ['awayStaff', 'away_staff_json', 'away_team_id']
            ]) {
                if (m[field] !== undefined && !req.teamManagerTeamIds.includes(req.matchRecord[teamColumn])) {
                    if (!isDeepStrictEqual(m[field], JSON.parse(req.matchRecord[column] || '[]'))) {
                        return res.status(403).json({ success: false, error: 'Vedoucí mužstva nemůže měnit sestavu soupeře.' });
                    }
                }
            }
            for (const [field, column] of [['periodChecks', 'period_checks_json'], ['events', 'events_json']]) {
                if (m[field] !== undefined) {
                    const defaults = field === 'periodChecks'
                        ? { h1Started: false, h1Ended: false, h2Started: false, h2Ended: false }
                        : [];
                    const storedValue = JSON.parse(req.matchRecord[column] || (field === 'events' ? '[]' : '{}'));
                    const comparableStored = Array.isArray(defaults) ? storedValue : { ...defaults, ...storedValue };
                    const comparableRequest = Array.isArray(defaults) ? m[field] : { ...defaults, ...m[field] };
                    if (!isDeepStrictEqual(comparableRequest, comparableStored)) {
                        return res.status(403).json({ success: false, error: 'Vedoucí mužstva nemůže měnit protokol zápasu.' });
                    }
                }
            }
        }
        if (resetReviewRequired || m.isReady === false) {
            m.isReady = false;
            nextChecks.homeStaffReviewed = false;
            nextChecks.awayStaffReviewed = false;
            m.checks = nextChecks;
        }

        if (m.isLocked === true && !currentMatch.is_locked) {
            if (!canSetOfficialState) return res.status(403).json({ success: false, error: 'Zápis může uzamknout pouze rozhodčí.' });
            if (!currentMatch.is_ready || !nextChecks.homeStaffReviewed || !nextChecks.awayStaffReviewed) {
                return res.status(400).json({ success: false, error: 'Oba týmy musí nejprve potvrdit kontrolu zápisu.' });
            }
        }
        const penaltyError = await validateMatchPenalties(m, id, currentMatch);
        if (penaltyError) return res.status(400).json({ success: false, error: penaltyError });
        const effectiveHomeScore = Number(m.homeScore ?? currentMatch.home_score);
        const effectiveAwayScore = Number(m.awayScore ?? currentMatch.away_score);
        const effectivePeriodChecks = { ...JSON.parse(currentMatch.period_checks_json || '{}'), ...(m.periodChecks || {}) };
        const effectivePenaltyHome = Number(m.homePenaltyScore ?? currentMatch.home_penalty_score ?? 0);
        const effectivePenaltyAway = Number(m.awayPenaltyScore ?? currentMatch.away_penalty_score ?? 0);
        if ((m.status ?? currentMatch.status) === 'Completed' &&
            currentMatch.competition === 'MOL Cup' &&
            !Boolean(m.isForfeited ?? currentMatch.is_forfeited) &&
            effectiveHomeScore === effectiveAwayScore &&
            !(effectivePeriodChecks.penaltiesEnded && effectivePenaltyHome !== effectivePenaltyAway)) {
            return res.status(400).json({
                success: false,
                error: 'Utkání MOL Cupu nelze ukončit remízou. Zaznamenejte vítězný penaltový rozstřel.'
            });
        }
        if (m.status === 'Completed' && !m.isForfeited || m.periodChecks && m.periodChecks.h1Started) {
            const lineupError = await validateMatchLineups(m, id);
            if (lineupError) return res.status(400).json({ success: false, error: lineupError });
        } else if (m.homeRoster !== undefined || m.awayRoster !== undefined) {
            const suspensionError = await validateMatchSuspensions(m, id);
            if (suspensionError) return res.status(400).json({ success: false, error: suspensionError });
        }
        const previousMatch = currentMatch;

        const updateFields = [];
        const params = [];

        if (m.homeScore !== undefined) { updateFields.push('home_score = ?'); params.push(m.homeScore); }
        if (m.awayScore !== undefined) { updateFields.push('away_score = ?'); params.push(m.awayScore); }
        if (m.homePenaltyScore !== undefined) { updateFields.push('home_penalty_score = ?'); params.push(m.homePenaltyScore); }
        if (m.awayPenaltyScore !== undefined) { updateFields.push('away_penalty_score = ?'); params.push(m.awayPenaltyScore); }
        if (m.stadium !== undefined) { updateFields.push('stadium = ?'); params.push(m.stadium); }
        if (m.matchDate !== undefined) { updateFields.push('match_date = ?'); params.push(m.matchDate); }
        if (m.recorder !== undefined) { updateFields.push('recorder = ?'); params.push(m.recorder); }
        if (m.status !== undefined) { updateFields.push('status = ?'); params.push(m.status); }
        if (m.referee !== undefined) { updateFields.push('referee = ?'); params.push(m.referee); }
        if (m.delegate !== undefined) { updateFields.push('delegate = ?'); params.push(m.delegate); }
        if (m.fourthRef !== undefined) { updateFields.push('fourth_ref = ?'); params.push(m.fourthRef); }
        if (m.var !== undefined) { updateFields.push('var = ?'); params.push(m.var); }
        if (m.isReady !== undefined) { updateFields.push('is_ready = ?'); params.push(Boolean(m.isReady)); }
        if (m.isLocked !== undefined) { updateFields.push('is_locked = ?'); params.push(Boolean(m.isLocked)); }
        if (m.isForfeited !== undefined) { updateFields.push('is_forfeited = ?'); params.push(Boolean(m.isForfeited)); }
        if (m.forfeitWinner !== undefined) { updateFields.push('forfeit_winner = ?'); params.push(m.forfeitWinner); }
        if (m.forfeitReason !== undefined) { updateFields.push('forfeit_reason = ?'); params.push(m.forfeitReason); }
        if (m.delegateReview !== undefined) { updateFields.push('delegate_review = ?'); params.push(m.delegateReview); }
        if (m.delegateAlertRefMgr !== undefined) { updateFields.push('delegate_alert_ref_mgr = ?'); params.push(Boolean(m.delegateAlertRefMgr)); }
        if (m.punishmentStatement !== undefined) { updateFields.push('punishment_statement = ?'); params.push(m.punishmentStatement); }
        if (m.sendStatementToDK !== undefined) { updateFields.push('send_statement_to_dk = ?'); params.push(Boolean(m.sendStatementToDK)); }

        if (m.checks !== undefined) { updateFields.push('checks_json = ?'); params.push(JSON.stringify(m.checks)); }
        if (m.periodChecks !== undefined) { updateFields.push('period_checks_json = ?'); params.push(JSON.stringify(m.periodChecks)); }
        if (m.homeRoster !== undefined) { updateFields.push('home_roster_json = ?'); params.push(JSON.stringify(m.homeRoster)); }
        if (m.awayRoster !== undefined) { updateFields.push('away_roster_json = ?'); params.push(JSON.stringify(m.awayRoster)); }
        if (m.homeStaff !== undefined) { updateFields.push('home_staff_json = ?'); params.push(JSON.stringify(m.homeStaff)); }
        if (m.awayStaff !== undefined) { updateFields.push('away_staff_json = ?'); params.push(JSON.stringify(m.awayStaff)); }
        if (m.events !== undefined) { updateFields.push('events_json = ?'); params.push(JSON.stringify(m.events)); }

        updateFields.push('updated_at = CURRENT_TIMESTAMP');
        params.push(id);

        if (updateFields.length > 1) {
            const result = await dbRun(`UPDATE matches SET ${updateFields.join(', ')} WHERE id = ?`, params);
            if (m.status === 'Completed' && !m.isForfeited && previousMatch && previousMatch.status !== 'Completed' && result.changes) {
                await recordSuspensionMatches(id, m.homeTeamId, m.homeRoster || []);
                await recordSuspensionMatches(id, m.awayTeamId, m.awayRoster || []);
            }
            if (m.events !== undefined) {
                await syncRedCardSuspensions(id, previousMatch, m.events);
            }
        }
        res.json({ success: true, isReady: Boolean(m.isReady ?? currentMatch.is_ready), checks: m.checks || nextChecks });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/matches/:id/forfeit', requireRoles('Admin', 'DK'), async (req, res) => {
    const id = Number(req.params.id);
    const winner = req.body?.winner;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (!Number.isSafeInteger(id) || id < 1) {
        return res.status(400).json({ success: false, error: 'Neplatné ID zápasu.' });
    }
    if (!['home', 'away'].includes(winner)) {
        return res.status(400).json({ success: false, error: 'Vyberte tým, který vyhrává kontumačně.' });
    }
    if (!reason || reason.length > 500) {
        return res.status(400).json({ success: false, error: 'Zadejte důvod kontumace do 500 znaků.' });
    }

    try {
        const result = await withDatabaseTransaction(async transactionClient => {
            const currentMatch = await dbGet('SELECT * FROM matches WHERE id = ?', [id], transactionClient);
            if (!currentMatch) return { error: 'Zápas nebyl nalezen.', status: 404 };
            if (Boolean(currentMatch.is_forfeited)) {
                return { error: 'Tento zápas už je kontumován.', status: 409 };
            }
            const homeScore = winner === 'home' ? 3 : 0;
            const awayScore = winner === 'away' ? 3 : 0;
            const update = await dbRun(
                `UPDATE matches
                 SET home_score = ?, away_score = ?, status = 'Completed', is_locked = TRUE,
                     is_forfeited = TRUE, forfeit_winner = ?, forfeit_reason = ?,
                     forfeit_previous_home_score = ?, forfeit_previous_away_score = ?,
                     forfeit_previous_status = ?, forfeit_previous_is_locked = ?,
                     updated_at = CURRENT_TIMESTAMP
                 WHERE id = ? AND is_forfeited = FALSE`,
                [
                    homeScore, awayScore, winner, reason,
                    currentMatch.home_score, currentMatch.away_score,
                    currentMatch.status, Boolean(currentMatch.is_locked), id
                ],
                transactionClient
            );
            if (!update.changes) return { error: 'Kontumaci se nepodařilo uložit.', status: 409 };
            return {
                match: {
                    homeScore, awayScore, status: 'Completed', isLocked: true,
                    isForfeited: true, forfeitWinner: winner, forfeitReason: reason
                }
            };
        });
        if (result.error) return res.status(result.status).json({ success: false, error: result.error });
        res.json({ success: true, ...result });
    } catch (error) {
        console.error(`Kontumaci zápasu #${id} se nepodařilo uložit:`, error.message);
        res.status(500).json({ success: false, error: 'Kontumaci se nepodařilo uložit.' });
    }
});

app.delete('/api/matches/:id/forfeit', requireRoles('Admin', 'DK'), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) {
        return res.status(400).json({ success: false, error: 'Neplatné ID zápasu.' });
    }

    try {
        const result = await withDatabaseTransaction(async transactionClient => {
            const currentMatch = await dbGet('SELECT * FROM matches WHERE id = ?', [id], transactionClient);
            if (!currentMatch) return { error: 'Zápas nebyl nalezen.', status: 404 };
            if (!Boolean(currentMatch.is_forfeited)) {
                return { error: 'Tento zápas není kontumován.', status: 409 };
            }
            const homeScore = currentMatch.forfeit_previous_home_score ?? 0;
            const awayScore = currentMatch.forfeit_previous_away_score ?? 0;
            const status = currentMatch.forfeit_previous_status || 'Scheduled';
            const isLocked = Boolean(currentMatch.forfeit_previous_is_locked);
            const update = await dbRun(
                `UPDATE matches
                 SET home_score = ?, away_score = ?, status = ?, is_locked = ?,
                     is_forfeited = FALSE, forfeit_winner = NULL, forfeit_reason = NULL,
                     forfeit_previous_home_score = NULL, forfeit_previous_away_score = NULL,
                     forfeit_previous_status = NULL, forfeit_previous_is_locked = NULL,
                     updated_at = CURRENT_TIMESTAMP
                 WHERE id = ? AND is_forfeited = TRUE`,
                [homeScore, awayScore, status, isLocked, id],
                transactionClient
            );
            if (!update.changes) return { error: 'Kontumaci se nepodařilo zrušit.', status: 409 };
            return {
                match: {
                    homeScore, awayScore, status, isLocked, isForfeited: false,
                    forfeitWinner: null, forfeitReason: null
                }
            };
        });
        if (result.error) return res.status(result.status).json({ success: false, error: result.error });
        res.json({ success: true, ...result });
    } catch (error) {
        console.error(`Kontumaci zápasu #${id} se nepodařilo zrušit:`, error.message);
        res.status(500).json({ success: false, error: 'Kontumaci se nepodařilo zrušit.' });
    }
});

async function validateMatchPenalties(match, matchId, current) {

    const isSecondLeg = current.competition === 'Baráž o 1. Ligu' &&
        current.cup_stage === 'Semifinále' && Number(current.round) === 2;
    const periodChecks = match.periodChecks || {};
    const homeRoster = match.homeRoster ?? JSON.parse(current.home_roster_json || '[]');
    const awayRoster = match.awayRoster ?? JSON.parse(current.away_roster_json || '[]');
    const penaltyKicks = Array.isArray(match.events)
        ? match.events.filter(event => event.type === 'Penalty_Kick')
        : [];
    if (penaltyKicks.length && !periodChecks.penaltiesStarted) {
        return 'Kopy lze zaznamenat pouze během penaltového rozstřelu.';
    }
    for (const kick of penaltyKicks) {
        const kickingRoster = kick.teamSide === 'home' ? homeRoster : kick.teamSide === 'away' ? awayRoster : null;
        const opposingRoster = kick.teamSide === 'home' ? awayRoster : kick.teamSide === 'away' ? homeRoster : null;
        const expectedOpponentId = kick.teamSide === 'home' ? current.away_team_id : current.home_team_id;
        if (!kickingRoster || !opposingRoster ||
            !Number.isInteger(Number(kick.playerId)) ||
            !kickingRoster.some(player => Number(player.playerId) === Number(kick.playerId)) ||
            Number(kick.opposingTeamId) !== Number(expectedOpponentId) ||
            typeof kick.scored !== 'boolean') {
            return 'Záznam kopu penalty obsahuje neplatný tým, hráče nebo výsledek.';
        }
        if (kick.opposingGoalkeeperId != null &&
            !opposingRoster.some(player =>
                player.isGK && Number(player.playerId) === Number(kick.opposingGoalkeeperId)
            )) {
            return 'Brankář u kopu penalty musí být v soupisce soupeře označen jako brankář.';
        }
    }
    const homePenalties = match.homePenaltyScore ?? 0;
    const awayPenalties = match.awayPenaltyScore ?? 0;
    const penaltyActivity = periodChecks.penaltiesStarted || periodChecks.penaltiesEnded ||
        homePenalties > 0 || awayPenalties > 0;
    if (![homePenalties, awayPenalties].every(score => Number.isInteger(score) && score >= 0 && score <= 99)) {
        return 'Výsledek penalt musí být celé číslo od 0 do 99.';
    }
    if ((homePenalties > 0 || awayPenalties > 0) && !periodChecks.penaltiesStarted) {
        return 'Výsledek penalt lze zadat až po zahájení penaltového rozstřelu.';
    }
    if (periodChecks.penaltiesEnded && !periodChecks.penaltiesStarted) {
        return 'Penaltový rozstřel nelze ukončit před jeho zahájením.';
    }
    if (!penaltyActivity) return null;

    const regulationHasEnded = current.status === 'Completed' ||
        match.status === 'Completed' || periodChecks.h2Ended;
    if (!regulationHasEnded) return 'Penaltový rozstřel lze zahájit až po skončení druhého poločasu.';
    if (periodChecks.et1Started && !periodChecks.et2Ended) {
        return 'Penaltový rozstřel lze zahájit až po skončení prodloužení.';
    }

    const currentHomeScore = match.homeScore ?? current.home_score;
    const currentAwayScore = match.awayScore ?? current.away_score;
    if (isSecondLeg) {
        const priorLegs = await dbAll(
            `SELECT round, home_team_id, away_team_id, home_score, away_score, status
             FROM matches
             WHERE competition = ? AND cup_stage = ? AND id != ?
               AND home_team_id IN (?, ?) AND away_team_id IN (?, ?)`,
            [
                'Baráž o 1. Ligu', 'Semifinále', matchId,
                current.home_team_id, current.away_team_id,
                current.home_team_id, current.away_team_id
            ]
        );
        const firstLeg = priorLegs.find(leg => Number(leg.round) === 1 &&
            new Set([leg.home_team_id, leg.away_team_id]).size === 2 &&
            [leg.home_team_id, leg.away_team_id].includes(current.home_team_id) &&
            [leg.home_team_id, leg.away_team_id].includes(current.away_team_id));
        if (!firstLeg || firstLeg.status !== 'Completed') {
            return 'Penalty lze zahájit až po odehrání obou zápasů semifinále.';
        }
        const homeAggregate = (firstLeg.home_team_id === current.home_team_id ? firstLeg.home_score : firstLeg.away_score) +
            currentHomeScore;
        const awayAggregate = (firstLeg.home_team_id === current.away_team_id ? firstLeg.home_score : firstLeg.away_score) +
            currentAwayScore;
        if (homeAggregate !== awayAggregate) return 'Penalty lze zahrát pouze při shodném součtu skóre obou utkání.';
    } else if (currentHomeScore !== currentAwayScore) {
        return 'Penalty lze zahrát pouze při nerozhodném výsledku.';
    }
    if (periodChecks.penaltiesEnded && homePenalties === awayPenalties) {
        return 'Penaltový rozstřel musí mít vítěze.';
    }
    return null;
}

async function validateMatchLineups(match, matchId) {
    for (const roster of [match.homeRoster, match.awayRoster]) {
        if (!Array.isArray(roster) || roster.length > 10) {
            return 'Zápasová soupiska může obsahovat nejvýše 10 hráčů.';
        }
        const playerIds = roster.map(item => Number(item.playerId)).filter(Number.isInteger);
        if (playerIds.length !== roster.length || new Set(playerIds).size !== roster.length) {
            return 'Sestava obsahuje neplatného nebo duplicitního hráče.';
        }
    }
    return await validateMatchSuspensions(match, matchId);
}

const RED_CARD_EVENT_TYPES = ['Red_Card', 'Second_Yellow_Card'];

function isRedCardPlayerEvent(event) {
    return Boolean(event) && RED_CARD_EVENT_TYPES.includes(event.type) &&
        event.targetType !== 'staff' && Number(event.playerId) > 0;
}

// Červená karta (i druhá žlutá) hráči automaticky udělí stopku na 1 zápas.
// Stopka vzniká jen při přidání nové karty a zanikne, když je karta z zápisu odebrána.
async function syncRedCardSuspensions(matchId, previousMatch, events) {
    let previousEvents = [];
    try {
        previousEvents = JSON.parse(previousMatch?.events_json || '[]');
    } catch (error) {
        previousEvents = [];
    }
    const previousReds = (Array.isArray(previousEvents) ? previousEvents : []).filter(isRedCardPlayerEvent);
    const newReds = (Array.isArray(events) ? events : []).filter(isRedCardPlayerEvent);
    const previousIds = new Set(previousReds.map(event => String(event.id)));
    const newIds = new Set(newReds.map(event => String(event.id)));

    for (const event of newReds) {
        if (previousIds.has(String(event.id))) continue;
        const teamId = event.teamSide === 'away' ? previousMatch.away_team_id : previousMatch.home_team_id;
        const player = await dbGet('SELECT id, roblox_nick FROM players WHERE id = ? AND team_id = ?', [Number(event.playerId), teamId]);
        const team = await dbGet('SELECT name FROM teams WHERE id = ?', [teamId]);
        if (!player || !team) continue;
        await dbRun(
            `INSERT INTO suspensions (player_id, team_id, player_nick, team_name, type, matches_count, duration_time, reason, match_id)
             VALUES (?, ?, ?, ?, 'Match_Count', 1, NULL, ?, ?)`,
            [player.id, teamId, player.roblox_nick, team.name,
                `Automatická stopka na 1 zápas za červenou kartu (zápas #${matchId})`, matchId]
        );
    }

    for (const event of previousReds) {
        if (newIds.has(String(event.id))) continue;
        const playerStillSentOff = newReds.some(item => Number(item.playerId) === Number(event.playerId));
        if (playerStillSentOff) continue;
        await dbRun(
            `DELETE FROM suspensions WHERE match_id = ? AND player_id = ? AND type = 'Match_Count'`,
            [matchId, Number(event.playerId)]
        );
    }
}

async function validateMatchSuspensions(match, matchId) {
    for (const [teamId, roster] of [[match.homeTeamId, match.homeRoster || []], [match.awayTeamId, match.awayRoster || []]]) {
        if (!Array.isArray(roster) || roster.length > 10) {
            return 'Zápasová soupiska může obsahovat nejvýše 10 hráčů.';
        }
        const playerIds = roster.map(item => Number(item.playerId)).filter(Number.isInteger);
        if (playerIds.length !== roster.length || new Set(playerIds).size !== roster.length) {
            return 'Sestava obsahuje neplatného nebo duplicitního hráče.';
        }
        if (roster.filter(player => player.isStarter).length > 5) {
            return 'V základní sestavě může být nejvýše 5 hráčů.';
        }
        if (roster.filter(player => player.isCaptain).length > 1) {
            return 'Tým může mít nejvýše jednoho kapitána.';
        }
        if (playerIds.length) {
            const registeredPlayers = await dbGet(
                `SELECT COUNT(*) AS count FROM players WHERE team_id = ? AND id IN (${playerIds.map(() => '?').join(', ')})`,
                [teamId, ...playerIds]
            );
            if (Number(registeredPlayers.count) !== playerIds.length) {
                return 'Sestava obsahuje hráče, který není registrován za daný tým.';
            }
        }
        if (playerIds.length && await dbGet(
            `SELECT id FROM suspensions
             WHERE is_active = TRUE AND team_id = ? AND player_id IN (${playerIds.map(() => '?').join(', ')})
             AND COALESCE(match_id, -1) <> ?
             AND (
                 (type = 'Match_Count' AND matches_count > (
                     SELECT COUNT(*) FROM suspension_served_matches WHERE suspension_id = suspensions.id
                 ))
                 OR (type = 'Time_Period' AND duration_time::timestamp > CURRENT_TIMESTAMP)
             ) LIMIT 1`,
            [teamId, ...playerIds, Number(matchId) || -1]
        )) {
            return 'Hráč s aktivní stopkou nemůže nastoupit.';
        }
    }
    return null;
}

async function recordSuspensionMatches(matchId, teamId, roster) {
    const playerIds = roster.map(player => Number(player.playerId)).filter(Number.isInteger);
    const exclusion = playerIds.length
        ? `AND player_id NOT IN (${playerIds.map(() => '?').join(', ')})`
        : '';
    await dbRun(
        `INSERT INTO suspension_served_matches (suspension_id, match_id)
         SELECT id, ? FROM suspensions
         WHERE is_active = TRUE AND team_id = ? AND type = 'Match_Count' AND matches_count > 0 ${exclusion}
         ON CONFLICT DO NOTHING`,
        [matchId, teamId, ...playerIds]
    );
}

app.delete('/api/matches/:id', requireRoles('Admin'), async (req, res) => {
    try {
        await dbRun('DELETE FROM matches WHERE id = ?', [req.params.id]);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/suspensions', requireRoles('Admin', 'DK'), async (req, res) => {
    try {
        const { playerId, teamId, playerNick, teamName, type, matchesLeft, untilDate, reason } = req.body;
        if (!playerId || !teamId || !playerNick || !reason ||
            !['Match_Count', 'Time_Period'].includes(type) ||
            (type === 'Match_Count' && (!Number.isInteger(matchesLeft) || matchesLeft < 1)) ||
            (type === 'Time_Period' && (!untilDate || Number.isNaN(Date.parse(untilDate))))) {
            return res.status(400).json({ success: false, error: 'Vyplňte platné údaje pro udělení trestu.' });
        }
        const upcomingMatches = await dbAll(
            `SELECT id, home_team_id, away_team_id, home_roster_json, away_roster_json
             FROM matches WHERE status != 'Completed' AND (home_team_id = ? OR away_team_id = ?)`,
            [teamId, teamId]
        );
        const affectedMatches = upcomingMatches.map(match => {
            const isHome = match.home_team_id === teamId;
            const rosterColumn = isHome ? 'home_roster_json' : 'away_roster_json';
            const roster = JSON.parse(match[rosterColumn] || '[]');
            return { id: match.id, rosterColumn, roster: roster.filter(item => item.playerId !== playerId) };
        }).filter((match, index) => {
            const source = upcomingMatches[index];
            return match.roster.length !== JSON.parse(source[match.rosterColumn] || '[]').length;
        });
        const result = await dbRun(
            `INSERT INTO suspensions (player_id, team_id, player_nick, team_name, type, matches_count, duration_time, reason) 
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [playerId || null, teamId || null, playerNick, teamName, type, matchesLeft || 0, untilDate || null, reason]
        );
        for (const match of affectedMatches) {
            await dbRun(
                `UPDATE matches SET ${match.rosterColumn} = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
                [JSON.stringify(match.roster), match.id]
            );
        }
        res.status(201).json({ success: true, id: result.lastID });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.delete('/api/suspensions/:id', requireRoles('Admin', 'DK'), async (req, res) => {
    try {
        await dbRun('DELETE FROM suspensions WHERE id = ?', [req.params.id]);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// DK přidá zápas týmu hráče do odslouženého trestu (stopka na zápasy).
app.post('/api/suspensions/:id/matches', requireRoles('Admin', 'DK'), async (req, res) => {
    try {
        const suspensionId = Number(req.params.id);
        const matchId = Number(req.body?.matchId);
        if (!Number.isInteger(suspensionId) || !Number.isInteger(matchId) || matchId < 1) {
            return res.status(400).json({ success: false, error: 'Neplatný trest nebo zápas.' });
        }
        const suspension = await dbGet('SELECT id, type, team_id, matches_count FROM suspensions WHERE id = ?', [suspensionId]);
        if (!suspension) return res.status(404).json({ success: false, error: 'Trest nebyl nalezen.' });
        if (suspension.type !== 'Match_Count') {
            return res.status(400).json({ success: false, error: 'Časovou stopku nelze přiřadit k zápasům.' });
        }
        const match = await dbGet('SELECT id, home_team_id, away_team_id FROM matches WHERE id = ?', [matchId]);
        if (!match) return res.status(404).json({ success: false, error: 'Zápas nebyl nalezen.' });
        if (![match.home_team_id, match.away_team_id].includes(suspension.team_id)) {
            return res.status(400).json({ success: false, error: 'Zápas nehraje tým hráče s tímto trestem.' });
        }
        const existing = await dbGet(
            'SELECT 1 AS found FROM suspension_served_matches WHERE suspension_id = ? AND match_id = ?',
            [suspensionId, matchId]
        );
        if (!existing) {
            const served = await dbGet(
                'SELECT COUNT(*) AS count FROM suspension_served_matches WHERE suspension_id = ?',
                [suspensionId]
            );
            if (Number(served.count) >= Number(suspension.matches_count || 0)) {
                return res.status(409).json({ success: false, error: 'Trest už má všechny zápasy přiřazené. Nejdříve některý odeberte.' });
            }
        }
        await dbRun(
            'INSERT INTO suspension_served_matches (suspension_id, match_id) VALUES (?, ?) ON CONFLICT DO NOTHING',
            [suspensionId, matchId]
        );
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// DK odebere zápas z odslouženého trestu.
app.delete('/api/suspensions/:id/matches/:matchId', requireRoles('Admin', 'DK'), async (req, res) => {
    try {
        const suspensionId = Number(req.params.id);
        const matchId = Number(req.params.matchId);
        if (!Number.isInteger(suspensionId) || !Number.isInteger(matchId)) {
            return res.status(400).json({ success: false, error: 'Neplatný trest nebo zápas.' });
        }
        await dbRun('DELETE FROM suspension_served_matches WHERE suspension_id = ? AND match_id = ?', [suspensionId, matchId]);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/deductions', requireRoles('Admin', 'DK'), async (req, res) => {
    try {
        const teamId = Number(req.body.teamId);
        const points = Number(req.body.points);
        const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
        if (!Number.isInteger(teamId) || teamId <= 0 || !Number.isInteger(points) || points <= 0 || reason.length > 500) {
            return res.status(400).json({ success: false, error: 'Zadejte platný tým, kladný počet bodů a důvod do 500 znaků.' });
        }
        const result = await withDatabaseTransaction(async () => {
            const team = await dbGet('SELECT id FROM teams WHERE id = ?', [teamId]);
            if (!team) {
                const error = new Error('Tým nebyl nalezen.');
                error.status = 404;
                throw error;
            }
            const deduction = await dbRun(
                'INSERT INTO points_deductions (team_id, points, reason) VALUES (?, ?, ?)',
                [teamId, points, reason || 'Rozhodnutí svazu']
            );
            await dbRun(
                'UPDATE teams SET deducted_points = COALESCE(deducted_points, 0) + ?, deduction_reason = ? WHERE id = ?',
                [points, reason || 'Rozhodnutí svazu', teamId]
            );
            return deduction;
        });
        res.status(201).json({ success: true, id: result.lastID });
    } catch (err) {
        res.status(err.status || 500).json({ success: false, error: err.message });
    }
});

app.delete('/api/deductions/team/:teamId', requireRoles('Admin', 'DK'), async (req, res) => {
    try {
        const teamId = Number(req.params.teamId);
        if (!Number.isInteger(teamId) || teamId <= 0) {
            return res.status(400).json({ success: false, error: 'Neplatné ID týmu.' });
        }
        await withDatabaseTransaction(async () => {
            const team = await dbGet('SELECT id FROM teams WHERE id = ?', [teamId]);
            if (!team) {
                const error = new Error('Tým nebyl nalezen.');
                error.status = 404;
                throw error;
            }
            await dbRun('DELETE FROM points_deductions WHERE team_id = ?', [teamId]);
            await dbRun("UPDATE teams SET deducted_points = 0, deduction_reason = '' WHERE id = ?", [teamId]);
        });
        res.json({ success: true });
    } catch (err) {
        res.status(err.status || 500).json({ success: false, error: err.message });
    }
});

app.delete('/api/deductions/:id', requireRoles('Admin', 'DK'), async (req, res) => {
    try {
        const deduction = await dbGet('SELECT * FROM points_deductions WHERE id = ?', [req.params.id]);
        if (deduction) {
            await withDatabaseTransaction(async () => {
                await dbRun('DELETE FROM points_deductions WHERE id = ?', [req.params.id]);
                const remaining = await dbGet(
                    'SELECT COALESCE(SUM(points), 0) AS points FROM points_deductions WHERE team_id = ?',
                    [deduction.team_id]
                );
                const latest = await dbGet(
                    'SELECT reason FROM points_deductions WHERE team_id = ? ORDER BY id DESC LIMIT 1',
                    [deduction.team_id]
                );
                await dbRun(
                    'UPDATE teams SET deducted_points = ?, deduction_reason = ? WHERE id = ?',
                    [remaining.points, latest?.reason || '', deduction.team_id]
                );
            });
        }
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/audit-logs', requireRoles('Admin', 'DK'), async (req, res) => {
    try {
        const { action, target, details } = req.body;
        // Záznam se neukládá do databáze; odešle ho do Discord webhooku auditní middleware.
        res.status(201).json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.get('/api/admin/player-sync-status', requireRoles('Admin'), (req, res) => {
    res.json({
        success: true,
        data: {
            ...playerSyncStatus,
            intervalMs: PLAYER_BOT_SYNC_INTERVAL_MS
        }
    });
});

app.get('/api/admin/referee-sync-status', requireRoles('Admin'), (req, res) => {
    res.json({
        success: true,
        data: {
            ...refereeSyncStatus,
            intervalMs: REFEREE_BOT_SYNC_INTERVAL_MS
        }
    });
});

app.use('/api', (req, res) => {
    res.status(404).json({
        success: false,
        error: 'API endpoint nebyl nalezen. Ověřte verzi backendu a případně jej restartujte.'
    });
});

function startConfiguredSyncs() {
    if (configuredSyncsStarted) return;
    configuredSyncsStarted = true;

    if (PLAYER_BOT_API_URL && PLAYER_BOT_API_TOKEN) {
        runPlayerSync().catch(() => {});
        const syncTimer = setInterval(() => runPlayerSync().catch(() => {}), PLAYER_BOT_SYNC_INTERVAL_MS);
        syncTimer.unref();
    }

    if (REFEREE_BOT_API_URL && REFEREE_BOT_API_TOKEN) {
        runRefereeSync().catch(() => {});
        const refereeSyncTimer = setInterval(() => runRefereeSync().catch(() => {}), REFEREE_BOT_SYNC_INTERVAL_MS);
        refereeSyncTimer.unref();
    } else {
        console.warn('[CVFL Referee Sync] Synchronizace je vypnutá: nastavte REFEREE_BOT_API_URL a REFEREE_BOT_API_TOKEN.');
    }
}

const inviteCleanupTimer = setInterval(() => {
    if (!isDatabaseReady) return;
    dbRun('DELETE FROM discord_invites WHERE expires_at <= CURRENT_TIMESTAMP')
        .catch(error => console.error('Vypršené pozvánky se nepodařilo odebrat:', error.message));
}, 60 * 60 * 1000);
inviteCleanupTimer.unref();

app.listen(PORT, () => {
    if (hasDiscordOAuthConfig() && !process.env.SESSION_SECRET) {
        console.warn('⚠️ SESSION_SECRET není nastaven, používá se veřejně známá náhradní hodnota. Nastavte ho v prostředí serveru.');
    }
    const publicUrl = process.env.APP_ORIGIN || 'https://portal.cvfl.cz';
    console.log(`====================================================`);
    console.log(`🚀 CVFL Web Backend úspěšně běží na portu: ${PORT}`);
    console.log(`🌐 Produkční adresa: ${publicUrl}`);
    console.log(`📂 Databáze: ${isPostgres ? 'PostgreSQL (Supabase)' : DB_PATH}`);
    console.log(`====================================================`);
});
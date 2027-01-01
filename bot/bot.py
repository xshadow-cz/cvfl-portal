"""
CVFL bot: správa capo (ultras). Majitele, trenéry, odkazy na Discord klubů a seznam týmů
obsluhuje web https://portal.cvfl.cz. Týmy si bot načítá z webu.

Prostředí (.env): DISCORD_BOT_TOKEN, ROBLOX_API_KEY, SITE_BOT_TOKEN, volitelně SITE_URL.
"""
import asyncio
import os
import sqlite3

import aiohttp
import discord
from discord import app_commands
from discord.ext import commands, tasks
from dotenv import load_dotenv

load_dotenv()

# --- 1. CONFIGURATION ---
DB_NAME = 'game.db'
OWNER_ID = 928288966162141194
STAFF_ROLE_ID = 1492811961946079414
MANAGEMENT_ROLE_ID = 1492808039244496961
CAPO_MANAGER_ROLE_ID = 1538940322758008852
CLUB_CAPO_ROLE_ID = 1548346216939782174
LOG_CHANNEL_ID = 1547349496718032956

ROBLOX_GROUP_ID = 12047135
TARGET_ROBLOX_CAPO_ROLE_ID = 843230020

MAX_CAPOS_PER_TEAM = 3

SITE_URL = os.getenv("SITE_URL", "https://api.portal.cvfl.cz").rstrip("/")
SITE_BOT_TOKEN = os.getenv("SITE_BOT_TOKEN", "")


class BotError(Exception):
    """Chyba, jejíž text se ukáže uživateli."""


# --- 2. DATABASE ---
def db():
    return sqlite3.connect(DB_NAME)


def table_exists(conn, name):
    return conn.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", (name,)).fetchone() is not None


def init_db():
    conn = db()
    # team_id je ID týmu na webu. Původní tabulky zůstávají beze změny obsahu.
    conn.execute("""
        CREATE TABLE IF NOT EXISTS capos (
            discord_id INTEGER PRIMARY KEY,
            discord_name TEXT NOT NULL,
            roblox_name TEXT NOT NULL,
            team_id INTEGER NOT NULL
        )
    """)
    conn.execute("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)")
    if table_exists(conn, "team_capos"):
        columns = [column[1] for column in conn.execute("PRAGMA table_info(team_capos)")]
        if "migrated" not in columns:
            conn.execute("ALTER TABLE team_capos ADD COLUMN migrated INTEGER DEFAULT 0")
    conn.commit()
    conn.close()


init_db()


def all_capos():
    conn = db()
    rows = conn.execute("SELECT discord_id, discord_name, roblox_name, team_id FROM capos").fetchall()
    conn.close()
    return rows


# --- 3. WEB ---
async def site_request(method, path, body=None):
    if len(SITE_BOT_TOKEN) < 32:
        raise BotError("SITE_BOT_TOKEN chybí nebo je kratší než 32 znaků.")
    headers = {"Authorization": f"Bearer {SITE_BOT_TOKEN}"}
    try:
        # Web na Renderu se může chvíli probouzet.
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=60)) as session:
            async with session.request(method, f"{SITE_URL}/api/bot{path}", json=body, headers=headers) as response:
                data = await response.json(content_type=None)
                if response.status != 200 or not data.get("success"):
                    raise BotError(f"Web odmítl požadavek: {data.get('error', response.status)}")
                return data
    except BotError:
        raise
    except Exception as e:
        raise BotError(f"Web neodpovídá: {e}")


team_cache = []


async def fetch_teams():
    global team_cache
    team_cache = (await site_request("GET", "/teams"))["teams"]
    return team_cache


async def send_legacy_data():
    """Jednou přenese odkazy, majitele a trenéry z původní databáze na web."""
    conn = db()
    done = conn.execute("SELECT 1 FROM meta WHERE key = 'legacy_sent'").fetchone()
    if done or not table_exists(conn, "teams"):
        conn.close()
        return
    teams = []
    for team_id, name, server, role_id in conn.execute("SELECT id, name, discord_server, discord_role_id FROM teams").fetchall():
        owners = conn.execute(
            "SELECT discord_id, MAX(discord_name), MAX(roblox_name), SUM(percentage) FROM team_owners WHERE team_id = ? GROUP BY discord_id",
            (team_id,)).fetchall()
        managers = conn.execute(
            "SELECT discord_id, discord_name, roblox_name FROM team_managers WHERE team_id = ?", (team_id,)).fetchall()
        teams.append({
            "name": name,
            "discordRoleId": str(role_id or ""),
            "discordServer": server,
            "owners": [{"discordId": str(i), "discordName": d, "robloxNick": r, "percent": p} for i, d, r, p in owners],
            "managers": [{"discordId": str(i), "discordName": d, "robloxNick": r} for i, d, r in managers],
        })
    conn.close()
    await site_request("POST", "/legacy", {"teams": teams})
    conn = db()
    conn.execute("INSERT OR IGNORE INTO meta (key, value) VALUES ('legacy_sent', '1')")
    conn.commit()
    conn.close()


def migrate_capos(teams):
    """Převede capo z původní tabulky na ID týmů z webu (podle Discord role, jinak názvu)."""
    conn = db()
    if not table_exists(conn, "team_capos"):
        conn.close()
        return
    rows = conn.execute("""
        SELECT c.id, c.discord_id, c.discord_name, c.roblox_name, t.name, t.discord_role_id
        FROM team_capos c JOIN teams t ON t.id = c.team_id WHERE c.migrated = 0
    """).fetchall()
    for row_id, discord_id, discord_name, roblox_name, team_name, role_id in rows:
        team = (next((t for t in teams if role_id and t["discordRoleId"] == str(role_id)), None)
                or next((t for t in teams if t["name"].casefold() == team_name.casefold()), None))
        if not team:
            print(f"Capo {roblox_name}: tým {team_name} na webu není, zatím nepřeneseno.")
            continue
        conn.execute("INSERT OR IGNORE INTO capos (discord_id, discord_name, roblox_name, team_id) VALUES (?, ?, ?, ?)",
                     (discord_id, discord_name, roblox_name, team["id"]))
        conn.execute("UPDATE team_capos SET migrated = 1 WHERE id = ?", (row_id,))
    conn.commit()
    conn.close()


async def push_capos():
    """Pošle webu celý seznam capo; web podle něj upraví kanál se seznamem týmů."""
    await site_request("PUT", "/capos", {"capos": [
        {"discordId": str(d), "discordName": n, "robloxNick": r, "teamId": t} for d, n, r, t in all_capos()
    ]})


# --- 4. ROBLOX ---
def roblox_headers():
    api_key = os.getenv("ROBLOX_API_KEY")
    if not api_key:
        raise BotError("ROBLOX_API_KEY chybí!")
    return {"x-api-key": api_key.strip()}


async def get_roblox_user_id(session, username):
    async with session.post("https://users.roblox.com/v1/usernames/users",
                            json={"usernames": [username], "excludeBannedUsers": True}) as response:
        data = await response.json(content_type=None)
        return data["data"][0]["id"] if response.status == 200 and data.get("data") else None


async def roblox_membership(session, user_id):
    """Vrátí (ID členství, množina ID rolí), nebo None, když uživatel není ve skupině."""
    url = f"https://apis.roblox.com/cloud/v2/groups/{ROBLOX_GROUP_ID}/memberships"
    params = {"maxPageSize": "1", "filter": f"user == 'users/{user_id}'"}
    async with session.get(url, params=params, headers=roblox_headers()) as response:
        if response.status != 200:
            raise BotError(f"Roblox role nešlo ověřit (HTTP {response.status}). API klíč potřebuje čtení skupiny.")
        memberships = (await response.json(content_type=None)).get("groupMemberships") or []
    if not memberships:
        return None
    item = memberships[0]
    roles = {role.split("/")[-1] for role in [item.get("role"), *item.get("roles", [])] if role}
    return item["path"].split("/")[-1], roles


async def change_roblox_role(session, membership_id, action, role_id):
    url = f"https://apis.roblox.com/cloud/v2/groups/{ROBLOX_GROUP_ID}/memberships/{membership_id}:{action}"
    async with session.post(url, json={"role": f"groups/{ROBLOX_GROUP_ID}/roles/{role_id}"}, headers=roblox_headers()) as response:
        if response.status not in (200, 204):
            print(f"Roblox {action} selhalo: HTTP {response.status} {await response.text()}")


# --- 5. ROLE: všechno, nebo nic ---
ROBLOX_ROLE_NAME = "Roblox role capo ve skupině"


async def discord_role_ids(guild, user_id):
    member = await guild.fetch_member(user_id)
    return {role.id for role in member.roles}


async def grant_capo_roles(guild, member, roblox_name, team_role_id):
    """Přidělí a ověří všechny role. Když některá chybí, přidané zase odebere a vyhodí BotError."""
    discord_roles = {CLUB_CAPO_ROLE_ID: "Discord role capo", team_role_id: "Discord týmová role"}
    async with aiohttp.ClientSession() as session:
        user_id = await get_roblox_user_id(session, roblox_name)
        if not user_id:
            raise BotError(f"Roblox účet **{discord.utils.escape_markdown(roblox_name)}** nenalezen!")
        before_discord = await discord_role_ids(guild, member.id)
        before_roblox = await roblox_membership(session, user_id)
        added_discord = [role_id for role_id in discord_roles if role_id not in before_discord]
        added_roblox = bool(before_roblox) and str(TARGET_ROBLOX_CAPO_ROLE_ID) not in before_roblox[1]

        for role_id in added_discord:
            try:
                await member.add_roles(discord.Object(id=role_id), reason="Jmenování capo")
            except discord.HTTPException as e:
                print(f"Chyba při přidání Discord role {role_id}: {e}")
        if added_roblox:
            await change_roblox_role(session, before_roblox[0], "assignRole", TARGET_ROBLOX_CAPO_ROLE_ID)

        async def missing_roles():
            missing = []
            try:
                current = await discord_role_ids(guild, member.id)
            except discord.HTTPException:
                current = set()
            missing += [name for role_id, name in discord_roles.items() if role_id not in current]
            try:
                membership = await roblox_membership(session, user_id)
            except BotError:
                membership = None
            if not membership or str(TARGET_ROBLOX_CAPO_ROLE_ID) not in membership[1]:
                missing.append(ROBLOX_ROLE_NAME)
            return missing

        missing = await missing_roles()
        for _ in range(2):
            if not missing:
                break
            await asyncio.sleep(1.5)
            missing = await missing_roles()
        if not missing:
            return lambda: remove_roles(guild, member.id, roblox_name, added_discord, added_roblox)

        stuck = await remove_roles(guild, member.id, roblox_name, added_discord, added_roblox)
        note = " Uživatel není členem Roblox skupiny." if not before_roblox else ""
        cleanup = f" Pozor, ručně odeberte: {', '.join(stuck)}." if stuck else " Přidané role byly odebrány."
        raise BotError(f"Capo nebyl jmenován. Nedostal: {', '.join(missing)}.{note}{cleanup}")


async def remove_roles(guild, discord_id, roblox_name, discord_role_list, remove_roblox):
    """Odebere role a vrátí názvy těch, které se odebrat nepodařilo."""
    failed = []
    if discord_role_list:
        try:
            member = await guild.fetch_member(discord_id)
            await member.remove_roles(*[discord.Object(id=i) for i in discord_role_list], reason="Odvolání capo")
            remaining = await discord_role_ids(guild, discord_id)
            failed += [f"Discord role <@&{i}>" for i in discord_role_list if i in remaining]
        except discord.NotFound:
            pass  # Na serveru už není, role nemá.
        except discord.HTTPException as e:
            print(f"Chyba při odebrání Discord rolí: {e}")
            failed.append("Discord role")
    if remove_roblox:
        try:
            async with aiohttp.ClientSession() as session:
                user_id = await get_roblox_user_id(session, roblox_name)
                membership = await roblox_membership(session, user_id) if user_id else None
                if not user_id:
                    failed.append(ROBLOX_ROLE_NAME)
                elif membership:
                    await change_roblox_role(session, membership[0], "unassignRole", TARGET_ROBLOX_CAPO_ROLE_ID)
                    after = await roblox_membership(session, user_id)
                    if after and str(TARGET_ROBLOX_CAPO_ROLE_ID) in after[1]:
                        failed.append(ROBLOX_ROLE_NAME)
        except Exception as e:
            print(f"Chyba při odebrání Roblox role: {e}")
            failed.append(ROBLOX_ROLE_NAME)
    return failed


# --- 6. BOT ---
def has_capo_management_privileges(interaction):
    if interaction.user.id == OWNER_ID:
        return True
    if interaction.guild:
        allowed = (MANAGEMENT_ROLE_ID, STAFF_ROLE_ID, CAPO_MANAGER_ROLE_ID)
        return any(role.id in allowed for role in interaction.user.roles)
    return False


def team_display(team):
    name = f"[{team['name']}]({team['discordServer']})" if team.get("discordServer") else team["name"]
    return f"{team.get('emoji', '')} {name}".strip()


async def send_log_embed(title, member, roblox_name, team, registrar):
    try:
        channel = bot.get_channel(LOG_CHANNEL_ID) or await bot.fetch_channel(LOG_CHANNEL_ID)
        description = "\n".join([
            f"**Discord username:** {member.mention}",
            f"**Roblox username:** {discord.utils.escape_markdown(roblox_name)}",
            f"**Tým:** {team_display(team) if team else 'Neznámý'}",
            "------------------------------------",
            f"**Registroval:** {registrar.mention}",
        ])
        await channel.send(embed=discord.Embed(title=title, description=description, color=1254251))
    except Exception as e:
        print(f"Chyba při odesílání logu do Discordu: {e}")


intents = discord.Intents.default()
intents.guilds = True
intents.members = True
# Jmenování a odvolání běží po jednom, aby dvě najednou neobešly limit.
capo_lock = asyncio.Lock()


class CvflBot(commands.Bot):
    async def setup_hook(self):
        # Synchronizace zároveň odstraní z Discordu všechny zrušené příkazy.
        await self.tree.sync()
        site_sync.start()


bot = CvflBot(command_prefix=commands.when_mentioned, intents=intents, help_command=None)


@tasks.loop(minutes=5)
async def site_sync():
    try:
        await send_legacy_data()
        migrate_capos(await fetch_teams())
        await push_capos()
    except Exception as e:
        print(f"Chyba synchronizace s webem: {e}")


@bot.event
async def on_ready():
    print(f"⚡ Success! Bot is online as: {bot.user}")


async def team_autocomplete(interaction: discord.Interaction, current: str):
    # Jen z paměti: na našeptávání má Discord limit 3 sekundy.
    return [app_commands.Choice(name=team["name"][:100], value=str(team["id"]))
            for team in team_cache if current.casefold() in team["name"].casefold()][:25]


@bot.tree.command(name="appoint-capo", description="Jmenuje capo týmu a nastaví Roblox jméno.")
@app_commands.default_permissions(administrator=True)
@app_commands.describe(discord_user="Discord mention uživatele", roblox_name="Roblox jméno uživatele", team="Vyberte tým")
@app_commands.autocomplete(team=team_autocomplete)
async def appoint_capo(interaction: discord.Interaction, discord_user: discord.Member, roblox_name: str, team: str):
    await interaction.response.defer(ephemeral=True)
    if not has_capo_management_privileges(interaction):
        await interaction.followup.send("❌ Chybí oprávnění!", ephemeral=True)
        return

    roblox_name = roblox_name.strip()
    try:
        async with capo_lock:
            teams = await fetch_teams()
            selected = next((t for t in teams if str(t["id"]) == team), None)
            if not selected:
                raise BotError("Tým nenalezen. Vyberte ho z nabídky.")
            if not selected["discordRoleId"]:
                raise BotError("Tým nemá na webu nastavenou Discord roli (Administrace → Týmy a ligy).")
            for other in teams:
                for person in other["people"]:
                    if person["discordId"] == str(discord_user.id) or person["robloxNick"].casefold() == roblox_name.casefold():
                        position = "majitelem" if person["role"] == "Owner" else "trenérem"
                        raise BotError(f"Uživatel je již {position} v **{team_display(other)}**! Nemůže být capo.")
            capos = all_capos()
            if any(d == discord_user.id or r.casefold() == roblox_name.casefold() for d, _, r, _ in capos):
                raise BotError("Uživatel už capo je!")
            if sum(1 for capo in capos if capo[3] == selected["id"]) >= MAX_CAPOS_PER_TEAM:
                raise BotError(f"Tým již má maximální počet capo ({MAX_CAPOS_PER_TEAM})!")

            undo = await grant_capo_roles(interaction.guild, discord_user, roblox_name, int(selected["discordRoleId"]))
            try:
                conn = db()
                conn.execute("INSERT INTO capos (discord_id, discord_name, roblox_name, team_id) VALUES (?, ?, ?, ?)",
                             (discord_user.id, str(discord_user), roblox_name, selected["id"]))
                conn.commit()
                conn.close()
            except Exception:
                await undo()
                raise
    except BotError as e:
        await interaction.followup.send(f"❌ {e}", ephemeral=True)
        return
    except Exception as e:
        print(f"Chyba při jmenování capo: {e}")
        await interaction.followup.send("❌ Jmenování se nepodařilo.", ephemeral=True)
        return

    note = ""
    try:
        await push_capos()
    except BotError as e:
        note = f"\n⚠️ Seznam týmů se upraví později: {e}"
    await interaction.followup.send(
        f"✅ Capo týmu **{team_display(selected)}** ({discord_user.mention}) úspěšně jmenován a dostal všechny role!{note}",
        ephemeral=True)
    await send_log_embed("Nový capo", discord_user, roblox_name, selected, interaction.user)


@bot.tree.command(name="sack-capo", description="Propustí capo a odebere mu role.")
@app_commands.default_permissions(administrator=True)
@app_commands.describe(discord_user="Discord mention uživatele, kterého chcete propustit")
async def sack_capo(interaction: discord.Interaction, discord_user: discord.Member):
    await interaction.response.defer(ephemeral=True)
    if not has_capo_management_privileges(interaction):
        await interaction.followup.send("❌ Chybí oprávnění!", ephemeral=True)
        return

    async with capo_lock:
        conn = db()
        row = conn.execute("SELECT roblox_name, team_id FROM capos WHERE discord_id = ?", (discord_user.id,)).fetchone()
        if not row:
            conn.close()
            await interaction.followup.send("❌ Uživatel není capo žádného týmu!", ephemeral=True)
            return
        roblox_name, team_id = row
        conn.execute("DELETE FROM capos WHERE discord_id = ?", (discord_user.id,))
        conn.commit()
        conn.close()

        selected = None
        try:
            selected = next((t for t in await fetch_teams() if t["id"] == team_id), None)
        except BotError:
            selected = next((t for t in team_cache if t["id"] == team_id), None)
        roles = [CLUB_CAPO_ROLE_ID]
        if selected and selected["discordRoleId"]:
            roles.append(int(selected["discordRoleId"]))
        failed = await remove_roles(interaction.guild, discord_user.id, roblox_name, roles, True)

    notes = f"\n⚠️ Ručně odeberte: {', '.join(failed)}." if failed else ""
    try:
        await push_capos()
    except BotError as e:
        notes += f"\n⚠️ Seznam týmů se upraví později: {e}"
    await interaction.followup.send(f"✅ Capo {discord_user.mention} byl propuštěn.{notes}", ephemeral=True)
    await send_log_embed("Propuštění capo", discord_user, roblox_name, selected, interaction.user)


if __name__ == "__main__":
    bot.run(os.getenv("DISCORD_BOT_TOKEN"))

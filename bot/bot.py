"""
CVFL bot ligy: správa capo (ultras) a zobrazení licence rozhodčího (/check-license).
Majitele, trenéry, odkazy na Discord klubů, seznam týmů a licence rozhodčích
obsluhuje web https://portal.cvfl.cz. Týmy a licence si bot načítá z webu.

Prostředí (.env): DISCORD_BOT_TOKEN, ROBLOX_API_KEY, SITE_BOT_TOKEN, volitelně SITE_URL.
"""
import asyncio
import os
import sqlite3
from datetime import datetime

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

MAIN_GUILD_ID = 1447642641629184134
REF_DEPT_GUILD_ID = 1493962643411570830
# Kdo vidí u licence i důvod suspendace a registraci (vedení rozhodčích a ligy na obou serverech).
REFEREE_STAFF_ROLE_IDS = {
    MAIN_GUILD_ID: (1492808039244496961, 1449313230043349042),
    REF_DEPT_GUILD_ID: (1493962643449450504, 1493962643449450505),
}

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


def init_db():
    conn = db()
    # team_id je ID týmu na webu.
    conn.execute("""
        CREATE TABLE IF NOT EXISTS capos (
            discord_id INTEGER PRIMARY KEY,
            discord_name TEXT NOT NULL,
            roblox_name TEXT NOT NULL,
            team_id INTEGER NOT NULL
        )
    """)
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


async def grant_capo_roles(guild, member, roblox_name):
    """Přidělí a ověří všechny role. Když některá chybí, přidané zase odebere a vyhodí BotError."""
    # Týmovou roli bot capo nepřidává ani neodebírá.
    discord_roles = {CLUB_CAPO_ROLE_ID: "Discord role capo"}
    async with aiohttp.ClientSession() as session:
        user_id = await get_roblox_user_id(session, roblox_name)
        if not user_id:
            raise BotError(f"Roblox účet **{discord.utils.escape_markdown(roblox_name)}** nenalezen!")
        # Web ověří, že Roblox účet patří tomuto Discord uživateli.
        await site_request("POST", "/verify-link",
                           {"discordId": str(member.id), "robloxUserId": str(user_id), "robloxNick": roblox_name})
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
    # Role capo existují jen na hlavním serveru.
    if interaction.guild_id != MAIN_GUILD_ID:
        return False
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
        await fetch_teams()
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

            undo = await grant_capo_roles(interaction.guild, discord_user, roblox_name)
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
        failed = await remove_roles(interaction.guild, discord_user.id, roblox_name, [CLUB_CAPO_ROLE_ID], True)

    notes = f"\n⚠️ Ručně odeberte: {', '.join(failed)}." if failed else ""
    try:
        await push_capos()
    except BotError as e:
        notes += f"\n⚠️ Seznam týmů se upraví později: {e}"
    await interaction.followup.send(f"✅ Capo {discord_user.mention} byl propuštěn.{notes}", ephemeral=True)
    await send_log_embed("Propuštění capo", discord_user, roblox_name, selected, interaction.user)


def is_referee_staff(interaction):
    if interaction.user.id == OWNER_ID:
        return True
    allowed = REFEREE_STAFF_ROLE_IDS.get(interaction.guild_id, ())
    return any(role.id in allowed for role in getattr(interaction.user, "roles", []))


async def roblox_avatar_url(roblox_name):
    """Adresa avatara, nebo None; zpráva se pošle i bez obrázku."""
    try:
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=10)) as session:
            user_id = await get_roblox_user_id(session, roblox_name)
            if not user_id:
                return None
            url = "https://thumbnails.roblox.com/v1/users/avatar-headshot"
            params = {"userIds": str(user_id), "size": "150x150", "format": "Png", "isCircular": "false"}
            async with session.get(url, params=params) as response:
                data = await response.json(content_type=None)
                return data["data"][0].get("imageUrl") if response.status == 200 and data.get("data") else None
    except Exception as e:
        print(f"Chyba při načítání Roblox avataru: {e}")
        return None


def discord_time(value, style):
    return f"<t:{int(datetime.fromisoformat(value.replace('Z', '+00:00')).timestamp())}:{style}>"


@bot.tree.command(name="check-license", description="Zobrazí informace o licenci rozhodčího.")
@app_commands.describe(discord_user="Discord mention rozhodčího")
async def check_license(interaction: discord.Interaction, discord_user: discord.Member):
    await interaction.response.defer()
    try:
        referee = (await site_request("GET", f"/referees/{discord_user.id}"))["referee"]
    except BotError as e:
        await interaction.followup.send(f"❌ {e}")
        return
    if not referee:
        await interaction.followup.send(f"❌ Uživatel {discord_user.mention} nemá zapsanou žádnou licenci rozhodčího!")
        return

    suspended = referee["suspended"]
    until = referee["suspendedUntil"]
    end = f"{discord_time(until, 'R')} ({discord_time(until, 'F')})" if until else "Bez data konce"
    staff = is_referee_staff(interaction)

    lines = [
        f"**Licence:** Licence {referee['license']}",
        f"**Stav licence:** {'Suspendovaný' if suspended else 'Aktivní'}",
    ]
    if suspended:
        if staff:
            lines.append(f"**Důvod suspendace:** {discord.utils.escape_markdown(referee['suspensionReason'] or 'Neuveden')}")
        lines.append(f"**Konec suspendace:** {end}")
    if staff:
        registrar = f"<@{referee['registeredBy']}>" if referee["registeredBy"] else "Neznámo"
        created = discord_time(referee["createdAt"], "F") if referee["createdAt"] else "Neznámo"
        lines += ["-----------------------------------------",
                  f"**Registraci provedl:** {registrar}",
                  f"**Datum registrace:** {created}"]

    embed = discord.Embed(title=f"{discord_user.name} - {referee['robloxNick']}",
                          description="\n".join(lines),
                          color=0xFF0000 if suspended else 1254251)
    avatar = await roblox_avatar_url(referee["robloxNick"])
    if avatar:
        embed.set_thumbnail(url=avatar)
    if staff:
        embed.set_footer(text="Staff Verze")
    await interaction.followup.send(embed=embed)


if __name__ == "__main__":
    bot.run(os.getenv("DISCORD_BOT_TOKEN"))

// Self-hosted mode (2026-11-14): someone runs this worker on their own Cloudflare account for a bingo of their own,
// with nothing of the site. The owner makes the bingo in the Cabbingo plugin's side panel (PUT /self, owner passcode),
// players post to their Team URL as usual (/plugin/<key>), and captains approve or deny their team's drops in the
// panel (/self/review, captain passcode). Kill count and skilling count at once, as on the site.
// On when OWNER_PASSCODE is set (wrangler secret put OWNER_PASSCODE); MAIN_URL is unused then.
// A worker holds any number of bingos (user, 2026-11-14): each one's id is its board id in the teams table. Progress
// and drops go by team id, which is random and never shared between bingos.
import { Board, Progress, Tile, emptyProgress, isSkill, rsnKey, sameName, sideDone, tilesForItem, TOTAL_ENTRY } from './app/models/bingo';
// the site's own lists (npm run items, scripts/drops.mjs): item names with their ids, and the bosses and monsters
import ITEMS from '../public/osrs-items.json';
import DROP_TABLES from '../public/drop-tables.json';
import { discordImageLink, discordWebhookOk } from './app/models/dink';
import { PluginConfig, pluginTeams, withWaiting, WaitingSub } from './app/models/plugin-teams';
import { RAID_MODES, TEMPLE_SKILLS } from './app/models/temple';
import { secretOk } from './secret';
import { saveTeams, type Env } from './index';

// The bingo as the side panel edits it. tiles: row-major, size * size, null for an empty slot.
export type SelfTile = { type: 'drops' | 'kc' | 'skill' | 'xp'; title: string; items?: string[]; monster?: string; skill?: string; count: number; points: number; img?: string };
export type SelfTeam = { id: string; name: string; players: string[]; webhook?: string };
// temple: a TempleOSRS competition id. With one, XP tiles count from TempleOSRS only; without, from the plugin only
// (user, 2026-11-15: never both at once).
export type SelfForm = { name: string; size: number; start: number; end: number; rowBonus: number; columnBonus: number; temple?: string; skillShots?: boolean; kcShots?: boolean; tiles: (SelfTile | null)[]; teams: SelfTeam[] };
// the skills an XP tile can count, by TempleOSRS number (Overall too)
const XP_SKILLS = new Map(TEMPLE_SKILLS.filter(([, , group]) => group === 'Skills').map(([n, name]) => [name, n]));
const GAINED = 'Gained'; // an XP tile's one count, as the site names a TempleOSRS side's
// a team's Team URL key and captain passcode, made by the worker; kept when the bingo is saved again
type Link = { teamId: string; key: string; passcode: string };
type Stored = { id: number; form: SelfForm; links: Link[] };
type DropRow = { id: number; team_id: string; rsn: string; items: string; source: string | null; image_url: string | null; created: number; status: 'pending' | 'approved' | 'denied'; applied: string | null; reviewed_at: number | null };
type Applied = { tileId: string; name: string; quantity: number };
type Drop = { name: string; quantity: number };

const json = (data: unknown, status = 200) => Response.json(data, { status });
const token = (bytes: number) => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const selfMode = (env: Env) => !!env.OWNER_PASSCODE;

// The site's board for the form: only items, kc and Skilling sides, no flips, no tiles of the day
export function toConfig(f: SelfForm): PluginConfig {
  const tiles: Tile[] = f.tiles.map((t, i) => {
    const base = { id: `t${i}`, points: t?.points ?? 0, rules: [], tileImg: t?.img ?? '', bossSrc: '' };
    if (!t) return { ...base, title: '', type: 'custom', amount: 1 };
    if (t.type === 'kc') return { ...base, title: t.title, type: 'kc', amount: t.count, killsFrom: t.monster };
    if (t.type === 'xp') return { ...base, title: t.title, type: 'temple', amount: t.count, templeSkill: XP_SKILLS.get(t.skill!) };
    return { ...base, title: t.title, type: 'items', amount: t.count, items: t.items ?? [], ...(t.type === 'skill' && { itemsFrom: [t.skill!] }) };
  });
  return {
    title: f.name, description: '', rules: [], size: f.size, startDate: new Date(f.start).toISOString(), endDate: new Date(f.end).toISOString(),
    rowBonus: f.rowBonus, columnBonus: f.columnBonus, flipEnabled: false, flipMode: 'keep', plugin: true, ...(f.skillShots === true && { skillShots: true as const }), ...(f.kcShots === false && { kcShots: false as const }), tiles,
    teams: f.teams.map((t) => ({ id: t.id, name: t.name, players: t.players })),
  } satisfies Omit<Board, 'teams'> & Pick<PluginConfig, 'teams'>;
}

// What the panel sent, checked; a message for the owner when something is wrong
export function formError(f: any): string | null {
  const text = (v: unknown, max: number) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
  const int = (v: unknown, min: number, max: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
  const names = (v: unknown, max: number, len: number) => Array.isArray(v) && v.length <= max && v.every((n) => text(n, len));
  if (!f || typeof f !== 'object') return 'No bingo';
  if (!text(f.name, 100)) return 'Name is required';
  if (!int(f.size, 3, 7)) return 'Board size must be 3 to 7';
  if (!Number.isFinite(f.start) || !Number.isFinite(f.end) || f.end <= f.start) return 'End must be after start';
  if (!int(f.rowBonus, 0, 1000) || !int(f.columnBonus, 0, 1000)) return 'Bonus must be 0 to 1000';
  if (!Array.isArray(f.tiles) || f.tiles.length !== f.size * f.size) return 'Every slot of the board needs a tile or nothing';
  for (const [i, t] of f.tiles.entries()) {
    if (t === null) continue;
    const at = `Tile ${i + 1}: `;
    if (!['drops', 'kc', 'skill', 'xp'].includes(t?.type)) return at + 'unknown type';
    if (!text(t.title, 100)) return at + 'title is required';
    if (!int(t.count, 1, 1_000_000_000) || !int(t.points, 0, 1000)) return at + 'count or points out of range';
    if (t.img !== undefined && !(typeof t.img === 'string' && /^(item-images\/\d{1,6}\.png|hiscore:[A-Za-z' -]{1,40})$/.test(t.img))) return at + 'unknown picture';
    if (t.type === 'kc' && !text(t.monster, 100)) return at + 'monster is required';
    if ((t.type === 'drops' || t.type === 'skill') && !(names(t.items, 50, 100) && t.items.length)) return at + 'add at least one item';
    if (t.type === 'skill' && !isSkill(t.skill)) return at + 'unknown skill';
    if (t.type === 'xp' && !XP_SKILLS.has(t.skill)) return at + 'unknown skill';
  }
  if (f.temple !== undefined && f.temple !== '' && !(typeof f.temple === 'string' && /^\d{1,10}$/.test(f.temple.trim()))) return 'A TempleOSRS competition id is a number';
  if (!Array.isArray(f.teams) || !f.teams.length || f.teams.length > 20) return 'Add 1 to 20 teams';
  for (const t of f.teams) {
    if (!text(t?.name, 50) || !names(t.players, 50, 12)) return 'Every team needs a name; player names are at most 12 characters';
    if (t.webhook !== undefined && t.webhook !== '' && !discordWebhookOk(t.webhook)) return `${t.name}: not a Discord webhook`;
    if (t.id !== undefined && !(typeof t.id === 'string' && /^[\w-]{1,40}$/.test(t.id))) return 'Unknown team';
  }
  return null;
}

type Row = { id: number; form: string; links: string };
const parse = (row: Row): Stored => ({ id: row.id, form: JSON.parse(row.form), links: JSON.parse(row.links) });

async function stored(env: Env, id: number): Promise<Stored | null> {
  const row = await env.DB.prepare('SELECT id, form, links FROM self_bingos WHERE id = ?').bind(id).first<Row>();
  return row && parse(row);
}

const all = async (env: Env) => (await env.DB.prepare('SELECT id, form, links FROM self_bingos ORDER BY id DESC').all<Row>()).results.map(parse);

// the progress of the given teams (one bingo's)
const progressOf = async (env: Env, teamIds: string[]) => {
  const { results } = await env.DB.prepare(`SELECT team_id, tile_id, data FROM self_progress WHERE team_id IN (SELECT value FROM json_each(?))`)
    .bind(JSON.stringify(teamIds))
    .all<{ team_id: string; tile_id: string; data: string }>();
  const out: Record<string, Record<string, Progress>> = {};
  for (const r of results) (out[r.team_id] ??= {})[r.tile_id] = JSON.parse(r.data);
  return out;
};
const progressSave = (env: Env, teamId: string, tileId: string, p: Progress) =>
  env.DB.prepare('INSERT OR REPLACE INTO self_progress (team_id, tile_id, data) VALUES (?, ?, ?)').bind(teamId, tileId, JSON.stringify(p));

// Works the teams out again and writes them where the plugin routes read them (teams table), as a sync from the
// site would: after every save, count and review.
export async function selfSync(env: Env, ctx: ExecutionContext, id: number) {
  const s = await stored(env, id);
  if (!s) return;
  const config = toConfig(s.form);
  const teamIds = s.links.map((l) => l.teamId);
  const progress = await progressOf(env, teamIds);
  // A competition: an XP tile is what its team's players gained in it (the worker's copy, selfTemple), and nothing the
  // plugin sent (it is not asked, selfXpGoals, and refused, selfXp)
  const xpTiles = config.tiles.filter((t) => t.type === 'temple');
  if (s.form.temple && xpTiles.length) {
    const rows = (await env.DB.prepare('SELECT skill, data FROM self_temple WHERE bingo_id = ?').bind(id).all<{ skill: number; data: string }>()).results;
    const gains = new Map(rows.map((r) => [r.skill, JSON.parse(r.data) as Record<string, number>]));
    for (const team of s.form.teams) {
      const players = new Set(team.players.map(rsnKey));
      for (const t of xpTiles) {
        const sum = Object.entries(gains.get(t.templeSkill!) ?? {}).reduce((all, [name, n]) => (players.has(rsnKey(name)) ? all + (Number(n) || 0) : all), 0);
        (progress[team.id] ??= {})[t.id] = { ...emptyProgress(), front: { obtained: [{ name: GAINED, obtained: Math.floor(sum) }] } };
      }
    }
  }
  const { results } = await env.DB.prepare(`SELECT team_id, items, NULL AS value, source, created FROM self_drops WHERE status = 'pending' AND team_id IN (SELECT value FROM json_each(?))`)
    .bind(JSON.stringify(teamIds))
    .all<WaitingSub>();
  const links = s.links.map((l) => ({ key: l.key, team_id: l.teamId, webhook: s.form.teams.find((t) => t.id === l.teamId)?.webhook ?? '', log_webhook: null }));
  await saveTeams(env, ctx, id, pluginTeams(config, s.form.end, progress, withWaiting(config, progress, results), [], links));
}

// A drop on one of the team's tiles (report in index.ts). auto: the plugin's skilling count, which counts at once
// on the one Skilling side of that skill that takes it; everything else waits for a captain.
export async function selfReport(env: Env, ctx: ExecutionContext, boardId: number, teamId: string, rsn: string, items: Drop[], source: string | undefined, message: any, auto: boolean) {
  const s = await stored(env, boardId);
  if (!s || !items.length) return;
  const config = toConfig(s.form);
  const now = Date.now();
  const insert = (list: Drop[], status: string) =>
    env.DB.prepare('INSERT INTO self_drops (team_id, rsn, items, source, image_url, created, status) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id')
      .bind(teamId, rsn.slice(0, 12), JSON.stringify(list), source ?? null, discordImageLink(message) ?? null, now, status);
  if (auto && source && isSkill(source)) {
    const progress = (await progressOf(env, [teamId]))[teamId] ?? {};
    const writes: D1PreparedStatement[] = [];
    const applied: Applied[] = [];
    for (const item of items) {
      const fits = tilesForItem(config, progress, item.name, now, source);
      if (fits.length !== 1) continue; // (two Skilling sides take it: it waits for a captain's pick)
      const name = fits[0].items!.find((i) => sameName(i, item.name))!;
      const p = (progress[fits[0].id] ??= emptyProgress());
      add(p, name, item.quantity);
      applied.push({ tileId: fits[0].id, name, quantity: item.quantity });
      writes.push(progressSave(env, teamId, fits[0].id, p));
    }
    const rest = items.filter((i) => !applied.some((a) => sameName(a.name, i.name)));
    if (applied.length) writes.push(await counted(env, teamId, rsn, source, items.filter((i) => !rest.includes(i)), applied, discordImageLink(message) ?? null, now));
    if (rest.length) writes.push(insert(rest, 'pending'));
    if (writes.length) await env.DB.batch(writes);
  } else await insert(items, 'pending').run();
  await selfSync(env, ctx, boardId);
}

// An approved entry for what the plugin counted at once (skilling, XP), for Reviewed. One entry per session (user,
// 2026-11-15: the plugin's batch every 5 minutes cluttered Reviewed): a batch joins the player's last one for the same
// tile when that one is under 30 minutes old and has no screenshot (a screenshot is the tile's proof at 25/50/75/100%
// and stays its own entry). Undo then takes the whole session off.
async function counted(env: Env, teamId: string, rsn: string, source: string, shown: Drop[], applied: Applied[], image: string | null, now: number) {
  const tileId = applied[0].tileId;
  const session =
    !image && applied.every((a) => a.tileId === tileId)
      ? await env.DB.prepare(
          `SELECT * FROM self_drops WHERE team_id = ? AND rsn = ? AND source = ? AND status = 'approved' AND image_url IS NULL AND reviewed_at > ?
           AND json_extract(applied, '$[0].tileId') = ? ORDER BY reviewed_at DESC LIMIT 1`
        )
          .bind(teamId, rsn.slice(0, 12), source, now - 30 * 60_000, tileId)
          .first<DropRow>()
      : null;
  const before = session?.applied ? (JSON.parse(session.applied) as Applied[]) : [];
  if (session && before.length && before.every((a) => a.tileId === tileId)) {
    const sum = <T extends { name: string; quantity: number }>(list: T[], more: T[]) =>
      more.reduce((all, m) => {
        const had = all.find((x) => x.name === m.name);
        return had ? all.map((x) => (x === had ? { ...x, quantity: x.quantity + m.quantity } : x)) : [...all, m];
      }, list);
    return env.DB.prepare(`UPDATE self_drops SET items = ?, applied = ?, reviewed_at = ? WHERE id = ? AND status = 'approved'`)
      .bind(JSON.stringify(sum(JSON.parse(session.items) as Drop[], shown)), JSON.stringify(sum(before, applied)), now, session.id);
  }
  return env.DB.prepare(`INSERT INTO self_drops (team_id, rsn, items, source, image_url, created, status, applied, reviewed_at) VALUES (?, ?, ?, ?, ?, ?, 'approved', ?, ?)`)
    .bind(teamId, rsn.slice(0, 12), JSON.stringify(shown), source, image, now, JSON.stringify(applied), now);
}

// XP the plugin measured (type XP, skill name -> XP gained), counted at once on the XP tiles of those skills. Never
// for a bingo with a TempleOSRS competition: that one counts its XP from TempleOSRS only.
export async function selfXp(env: Env, ctx: ExecutionContext, boardId: number, teamId: string, rsn: string, gains: Record<string, number>) {
  const s = await stored(env, boardId);
  if (!s || s.form.temple) return;
  const config = toConfig(s.form);
  const progress = (await progressOf(env, [teamId]))[teamId] ?? {};
  const now = Date.now();
  const writes: D1PreparedStatement[] = [];
  for (const tile of config.tiles) {
    const skill = tile.type === 'temple' ? [...XP_SKILLS].find(([, n]) => n === tile.templeSkill)?.[0] : undefined;
    const n = skill ? Math.floor(gains[skill] ?? 0) : 0;
    if (!skill || n < 1) continue;
    const p = (progress[tile.id] ??= emptyProgress());
    if (sideDone(tile, p.front)) continue;
    add(p, GAINED, n);
    writes.push(progressSave(env, teamId, tile.id, p));
    writes.push(await counted(env, teamId, rsn, 'XP', [{ name: `${skill} XP`, quantity: n }], [{ tileId: tile.id, name: GAINED, quantity: n }], null, now));
  }
  if (!writes.length) return;
  await env.DB.batch(writes);
  await selfSync(env, ctx, boardId);
}

// The team's XP tiles the plugin counts (GET /plugin/<key>): each open one's id, skill and XP still to go, for its
// board window to show XP as it comes and send at once when a tile is done. None while TempleOSRS counts its XP.
export async function selfXpGoals(env: Env, boardId: number, teamId: string): Promise<{ id: string; skill: string; left: number }[]> {
  const s = await stored(env, boardId);
  if (!s || s.form.temple || !s.form.tiles.some((t) => t?.type === 'xp')) return [];
  const progress = (await progressOf(env, [teamId]))[teamId] ?? {};
  return toConfig(s.form).tiles.flatMap((t, i) => {
    const skill = s.form.tiles[i]?.type === 'xp' ? s.form.tiles[i]!.skill! : undefined;
    const left = t.amount - (Number(progress[t.id]?.front.obtained.find((o) => o.name === GAINED)?.obtained) || 0);
    return skill && left > 0 ? [{ id: t.id, skill, left }] : [];
  });
}

// Once a minute (wrangler.self.toml's cron): the TempleOSRS gains of every running bingo's XP tile skills, at most
// three a run, each at most once a minute; a bingo whose numbers changed is synced
export async function selfTemple(env: Env, ctx: ExecutionContext) {
  const now = Date.now();
  const wanted: { bingo: number; skill: number; competition: string }[] = [];
  for (const s of await all(env))
    if (s.form.temple && now >= s.form.start - 3_600_000 && now <= s.form.end + 86_400_000)
      for (const skill of new Set(s.form.tiles.filter((t) => t?.type === 'xp').map((t) => XP_SKILLS.get(t!.skill!)!)))
        wanted.push({ bingo: s.id, skill, competition: s.form.temple });
  if (!wanted.length) return;
  const rows = (await env.DB.prepare('SELECT bingo_id, skill, data, fetched FROM self_temple').all<{ bingo_id: number; skill: number; data: string; fetched: number }>()).results;
  const row = (w: (typeof wanted)[number]) => rows.find((r) => r.bingo_id === w.bingo && r.skill === w.skill);
  const due = wanted.filter((w) => (row(w)?.fetched ?? 0) <= now - 60_000).sort((a, b) => (row(a)?.fetched ?? 0) - (row(b)?.fetched ?? 0)).slice(0, 3);
  const changed = new Set<number>();
  for (const w of due) {
    let data: string | null = null;
    try {
      const r = await fetch(`https://templeosrs.com/api/competition_info_v2.php?id=${encodeURIComponent(w.competition)}&skill=${w.skill}`);
      const body = await r.json<any>();
      // TempleOSRS answers a skill it does not track with the competition's own skill: never stored as this one
      if (body.data.info.skill_index !== w.skill) throw new Error(`no skill ${w.skill}`);
      data = JSON.stringify(Object.fromEntries((body.data.participants as any[]).filter((p) => Number(p.gain) > 0).map((p) => [String(p.username), Number(p.gain)])));
    } catch (e) {
      console.error('TempleOSRS failed', w.competition, w.skill, e);
    }
    // a failed fetch keeps the last numbers; its time moves it to the back of the line
    await env.DB.prepare(
      `INSERT INTO self_temple (bingo_id, skill, data, fetched) VALUES (?, ?, ?, ?)
       ON CONFLICT (bingo_id, skill) DO UPDATE SET data = COALESCE(excluded.data, data), fetched = excluded.fetched`
    ).bind(w.bingo, w.skill, data, now).run();
    if (data !== null && data !== row(w)?.data) changed.add(w.bingo);
  }
  for (const bingo of changed) await selfSync(env, ctx, bingo);
}

// Kill count sides (/dink/kc in the main worker): kills per side id, counted at once
export async function selfKc(env: Env, ctx: ExecutionContext, boardId: number, teamId: string, kills: Record<string, number>) {
  const s = await stored(env, boardId);
  if (!s) return;
  const config = toConfig(s.form);
  const progress = (await progressOf(env, [teamId]))[teamId] ?? {};
  const writes: D1PreparedStatement[] = [];
  for (const [id, n] of Object.entries(kills)) {
    const tile = config.tiles.find((t) => t.id === id);
    if (!tile || tile.type !== 'kc' || !(n >= 1)) continue;
    const p = (progress[tile.id] ??= emptyProgress());
    if (sideDone(tile, p.front)) continue;
    add(p, TOTAL_ENTRY, Math.min(100, Math.floor(n)));
    writes.push(progressSave(env, teamId, tile.id, p));
  }
  if (!writes.length) return;
  await env.DB.batch(writes);
  await selfSync(env, ctx, boardId);
}

// a removed team's progress and drops
const forget = (env: Env, teamIds: string[]) =>
  ['self_progress', 'self_drops'].map((table) => env.DB.prepare(`DELETE FROM ${table} WHERE team_id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(teamIds)));

function add(p: Progress, name: string, quantity: number) {
  const entry = p.front.obtained.find((o) => o.name === name);
  if (entry) entry.obtained = Math.max(0, (Number(entry.obtained) || 0) + quantity);
  else if (quantity > 0) p.front.obtained.push({ name, obtained: quantity });
}

export const selfNames = () => Response.json({ items: ITEMS, monsters: [...Object.keys(DROP_TABLES), ...RAID_MODES].sort() }, { headers: { 'Cache-Control': 'public, max-age=86400' } });

// The owner's and captains' routes; null when the path is not one of them
export async function selfRoute(req: Request, env: Env, ctx: ExecutionContext, p: string): Promise<Response | null> {
  const one = /^\/self\/(\d+)$/.exec(p);
  const id = one ? Number(one[1]) : null;
  if ((p === '/self' || one) && !(await secretOk(req, env.OWNER_PASSCODE))) return json({ error: 'Wrong owner passcode' }, 401);

  // the owner's bingos, newest first
  if (p === '/self' && req.method === 'GET')
    return json({
      bingos: (await all(env)).map((b) => ({ id: b.id, name: b.form.name, size: b.form.size, start: b.form.start, end: b.form.end, teams: b.form.teams.length })),
    });

  if (one && req.method === 'GET') {
    const s = await stored(env, id!);
    return s ? json(s) : json({ error: 'No such bingo' }, 404);
  }

  // Makes a bingo (POST /self) or saves one (PUT /self/<id>). A team keeps its Team URL and passcode while its id stays.
  if ((p === '/self' && req.method === 'POST') || (one && req.method === 'PUT')) {
    const input = await req.json<{ form: SelfForm }>().catch(() => null);
    const err = formError(input?.form);
    if (err) return json({ error: err }, 400);
    const before = id === null ? null : await stored(env, id);
    if (id !== null && !before) return json({ error: 'No such bingo' }, 404);
    const temple = typeof input!.form.temple === 'string' && input!.form.temple.trim() ? input!.form.temple.trim() : undefined;
    const form: SelfForm = {
      ...input!.form,
      temple,
      name: input!.form.name.trim(),
      teams: input!.form.teams.map((t) => ({
        id: t.id && before?.form.teams.some((b) => b.id === t.id) ? t.id : token(6),
        name: t.name.trim(),
        players: t.players.map((n) => n.trim()),
        ...(t.webhook && { webhook: t.webhook }),
      })),
    };
    const links: Link[] = form.teams.map((t) => before?.links.find((l) => l.teamId === t.id) ?? { teamId: t.id, key: token(24), passcode: token(9) });
    const gone = (before?.links ?? []).filter((l) => !links.some((k) => k.teamId === l.teamId)).map((l) => l.teamId);
    const row =
      id === null
        ? await env.DB.prepare('INSERT INTO self_bingos (form, links, updated) VALUES (?, ?, ?) RETURNING id').bind(JSON.stringify(form), JSON.stringify(links), Date.now()).first<{ id: number }>()
        : await env.DB.prepare('UPDATE self_bingos SET form = ?, links = ?, updated = ? WHERE id = ? RETURNING id').bind(JSON.stringify(form), JSON.stringify(links), Date.now(), id).first<{ id: number }>();
    if (gone.length) await env.DB.batch(forget(env, gone));
    // TempleOSRS on, off or another competition: only the old competition's copies go. What the plugin counted stays
    // in self_progress (selfSync lays TempleOSRS over it, never adds), so turning TempleOSRS off brings the XP tiles
    // back to the plugin's values (user, 2026-11-15)
    if (before && (before.form.temple ?? '') !== (temple ?? '')) await env.DB.prepare('DELETE FROM self_temple WHERE bingo_id = ?').bind(id).run();
    await selfSync(env, ctx, row!.id);
    return json({ id: row!.id, form, links });
  }

  // Removes a bingo: its form, Team URLs, progress and drops (the plugins of its teams find their key gone)
  if (one && req.method === 'DELETE') {
    const s = await stored(env, id!);
    if (!s) return json({ error: 'No such bingo' }, 404);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM self_bingos WHERE id = ?').bind(id),
      env.DB.prepare('DELETE FROM self_temple WHERE bingo_id = ?').bind(id),
      ...forget(env, s.links.map((l) => l.teamId)),
    ]);
    await saveTeams(env, ctx, id!, []);
    return json({ ok: true });
  }

  // The names the side panel suggests, the same lists as the site's tile editor: items (name -> id) and the bosses,
  // raids and monsters a Kill count tile can count. Public data, read once per panel.
  if (p === '/self/names' && req.method === 'GET') return selfNames();

  // A captain's proof for one of the team's tiles (a player on mobile has no plugin): a screenshot link and what it
  // shows, counted at once like an approval. It lands under Reviewed, where Undo takes it off again.
  if (p === '/self/proof' && req.method === 'POST') {
    const who = await captain(req, env);
    if (who instanceof Response) return who;
    const { s, link } = who;
    const input = await req.json<{ tileId: string; link: string; rsn?: string; counts: Record<string, number> }>().catch(() => null);
    const config = toConfig(s.form);
    const tile = config.tiles.find((t) => t.id === input?.tileId && t.type !== 'custom');
    if (!input || !tile) return json({ error: 'Pick a tile' }, 400);
    if (tile.type === 'temple' && s.form.temple) return json({ error: 'TempleOSRS counts the XP of this bingo' }, 400);
    if (typeof input.link !== 'string' || !/^https?:\/\/\S{1,500}$/.test(input.link.trim())) return json({ error: 'Paste a link to the screenshot' }, 400);
    const team = s.form.teams.find((t) => t.id === link.teamId)!;
    const rsn = typeof input.rsn === 'string' ? team.players.find((n) => rsnKey(n) === rsnKey(input.rsn!)) ?? null : null;
    if (input.rsn && !rsn) return json({ error: `${input.rsn} is not on ${team.name}` }, 400);
    const entries = Object.entries(input.counts ?? {}).filter(([, n]) => n !== 0);
    if (!entries.length || entries.some(([, n]) => !Number.isInteger(n) || n < 1 || n > 1_000_000_000)) return json({ error: 'Add a count' }, 400);
    const changes: Applied[] = [];
    for (const [name, quantity] of entries) {
      const own =
        tile.type === 'kc' ? (name === TOTAL_ENTRY ? TOTAL_ENTRY : undefined)
        : tile.type === 'temple' ? (name === GAINED ? GAINED : undefined)
        : tile.items?.find((i) => sameName(i, name));
      if (!own) return json({ error: `${name} is not on ${tile.title}` }, 400);
      changes.push({ tileId: tile.id, name: own, quantity });
    }
    const progress = (await progressOf(env, [link.teamId]))[link.teamId] ?? {};
    const sp = (progress[tile.id] ??= emptyProgress());
    for (const c of changes) add(sp, c.name, c.quantity);
    const xpName = [...XP_SKILLS].find(([, n]) => n === tile.templeSkill)?.[0];
    const shown = changes.map((c) => ({ name: c.name === TOTAL_ENTRY ? `${tile.killsFrom} kills` : c.name === GAINED ? `${xpName} XP` : c.name, quantity: c.quantity }));
    const now = Date.now();
    await env.DB.batch([
      progressSave(env, link.teamId, tile.id, sp),
      env.DB.prepare(`INSERT INTO self_drops (team_id, rsn, items, source, image_url, created, status, applied, reviewed_at) VALUES (?, ?, ?, 'proof', ?, ?, 'approved', ?, ?)`)
        .bind(link.teamId, rsn ?? '', JSON.stringify(shown), input.link.trim(), now, JSON.stringify(changes), now),
    ]);
    await selfSync(env, ctx, s.id);
    return json({ ok: true });
  }

  // A captain's drops: the team's waiting ones, each with the tiles it fits, and the last 200 decisions, each with the
  // tile it went to (tileId: the one it counted for, else the first it fits; null for none) for the panel's rows per tile
  if (p === '/self/review' && req.method === 'GET') {
    const who = await captain(req, env);
    if (who instanceof Response) return who;
    const { s, link } = who;
    const config = toConfig(s.form);
    const progress = (await progressOf(env, [link.teamId]))[link.teamId] ?? {};
    const [pending, done] = await env.DB.batch([
      env.DB.prepare(`SELECT * FROM self_drops WHERE team_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 100`).bind(link.teamId),
      // the plugin's XP entries rest while TempleOSRS counts (they come back when it is turned off)
      env.DB.prepare(`SELECT * FROM self_drops WHERE team_id = ? AND status != 'pending' AND reviewed_at IS NOT NULL AND (? = 0 OR source IS NOT 'XP') ORDER BY reviewed_at DESC LIMIT 200`).bind(link.teamId, s.form.temple ? 1 : 0),
    ]);
    const drop = (d: DropRow) => {
      const tiles = (JSON.parse(d.items) as Drop[]).map((i) => tilesForItem(config, progress, i.name, d.created, d.source).map((t) => ({ id: t.id, title: t.title })));
      const applied = d.applied ? (JSON.parse(d.applied) as Applied[]) : [];
      return {
        id: d.id, rsn: d.rsn, items: JSON.parse(d.items) as Drop[], image: d.image_url, created: d.created, status: d.status, tiles,
        tileId: applied[0]?.tileId ?? tiles.flat()[0]?.id ?? null,
      };
    };
    const team = s.form.teams.find((t) => t.id === link.teamId);
    // the team's tiles with what each still needs, for the captain's Add proof
    const tiles = config.tiles
      .filter((t) => t.type !== 'custom')
      .map((t) => {
        const got = Object.fromEntries((progress[t.id]?.front.obtained ?? []).map((o) => [o.name, Number(o.obtained) || 0]));
        const type = t.type === 'kc' ? 'kc' : t.type === 'temple' ? 'xp' : t.itemsFrom ? 'skill' : 'drops';
        return { id: t.id, title: t.title, type, items: type === 'kc' ? [TOTAL_ENTRY] : type === 'xp' ? [GAINED] : t.items, count: t.amount, got, done: sideDone(t, progress[t.id]?.front) };
      });
    return json({ team: team?.name ?? '', players: team?.players ?? [], tiles, pending: (pending.results as DropRow[]).map(drop), reviewed: (done.results as DropRow[]).map(drop) });
  }

  // approve (tiles: item name -> tile id where it fits more than one), deny, or undo (an approved drop's counts come off)
  if (p === '/self/review' && req.method === 'POST') {
    const who = await captain(req, env);
    if (who instanceof Response) return who;
    const { s, link } = who;
    const input = await req.json<{ id: number; action: 'approve' | 'deny' | 'undo'; tiles?: Record<string, string> }>().catch(() => null);
    if (!input || !Number.isInteger(input.id) || !['approve', 'deny', 'undo'].includes(input.action)) return json({ error: 'Bad request' }, 400);
    const d = await env.DB.prepare('SELECT * FROM self_drops WHERE id = ? AND team_id = ?').bind(input.id, link.teamId).first<DropRow>();
    if (!d || (input.action === 'undo') === (d.status === 'pending')) return json({ error: 'This drop was reviewed already' }, 409);
    if (d.source === 'XP' && s.form.temple) return json({ error: 'TempleOSRS counts the XP of this bingo' }, 400);
    const config = toConfig(s.form);
    const progress = (await progressOf(env, [link.teamId]))[link.teamId] ?? {};
    const now = Date.now();
    let changes: Applied[] = [];
    if (input.action === 'undo') changes = (d.applied ? (JSON.parse(d.applied) as Applied[]) : []).map((a) => ({ ...a, quantity: -a.quantity }));
    if (input.action === 'approve')
      for (const item of JSON.parse(d.items) as Drop[]) {
        const fits = tilesForItem(config, progress, item.name, d.created, d.source);
        const picked = input.tiles?.[item.name];
        const tile = picked ? fits.find((t) => t.id === picked) : fits.length === 1 ? fits[0] : undefined;
        if (!tile) return json({ error: fits.length ? `Pick a tile for ${item.name}` : `${item.name} is on none of the team's open tiles; deny it` }, 400);
        changes.push({ tileId: tile.id, name: tile.items!.find((i) => sameName(i, item.name))!, quantity: item.quantity });
      }
    const writes: D1PreparedStatement[] = [];
    for (const c of changes) {
      const p = (progress[c.tileId] ??= emptyProgress());
      add(p, c.name, c.quantity);
      writes.push(progressSave(env, link.teamId, c.tileId, p));
    }
    const status = input.action === 'undo' ? 'pending' : input.action === 'approve' ? 'approved' : 'denied';
    writes.push(
      env.DB.prepare(`UPDATE self_drops SET status = ?, applied = ?, reviewed_at = ? WHERE id = ? AND status = ?`)
        .bind(status, input.action === 'approve' ? JSON.stringify(changes) : null, input.action === 'undo' ? null : now, d.id, d.status)
    );
    await env.DB.batch(writes);
    await selfSync(env, ctx, s.id);
    return json({ ok: true });
  }
  return null;
}

// The captain whose passcode came (Authorization: Bearer <passcode>)
// ponytail: tries every team of every bingo; a passcode index when a worker holds hundreds of teams
async function captain(req: Request, env: Env): Promise<{ s: Stored; link: Link } | Response> {
  for (const s of await all(env)) for (const link of s.links) if (await secretOk(req, link.passcode)) return { s, link };
  return json({ error: 'Wrong captain code' }, 401);
}

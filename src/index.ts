// The Dink worker: players point the Dink RuneLite plugin's loot webhook at a team's URL here. A drop of an item
// on one of the team's tiles, and any big drop, is sent on to the team's Discord channel untouched. A drop by one
// of the team's players that counts for a tile (its item, or its value for a "gp in drops from" tile) is also
// reported to the main worker (worker/src/index.ts), where a captain approves or denies it.
// It runs on its own Cloudflare account: if Dink posts flood it, only this worker runs out of daily requests.
//
// The same code runs a second time on a third account (wrangler.loot.toml), for the Discord Loot Logger plugin:
// that one posts every kill of every player, which is far more than Dink does. Each kill's gp is added to the
// player's tally, for the gp lists on the board, and a kill a "gp in drops from" tile counts is reported like a
// Dink drop. A flood there stops the tally for the day and nothing else. The Dink copy adds its kills to that
// tally too (POST /kill): Loot Logger never sees a boss whose loot goes straight into the inventory.
//
// Our own RuneLite plugin (runelite-plugin/) posts to a copy of its own (wrangler.plugin.toml, /plugin/<key>): every
// kill, pet and PvP kill of a player, in Dink's shape, with a screenshot only when it matters. It does both plugins'
// work in one post. That copy keeps its bingos' tallies, apart from Loot Logger's (2026-11-11).
//
// A fourth copy (wrangler.backup.toml, its own account) keeps the posts the other two could not count because
// their database failed (keep), and hands them back to them (/replay) every minute until they are counted.
import { ANY_PET, PVP, gearRulesOk, isSkill, itemKey, lootSource, rsnKey, sourceKey, viewedBoard, WRAP_NUMBER_ITEMS_MAX, WRAP_NUMBERS_MAX, WrapNumberCounts } from './app/models/bingo';
import { canGive, DinkTeam, DRY_GOALS_MAX, DryGoal, discordImageLink, discordWebhookOk, killStats, LootPost, lootLoggerPost, matchSql } from './app/models/dink';
import { BOSS_BY_SOURCE, SOURCE_BY_PAGE } from './app/models/temple';
import { BOSS_UNIQUES } from './boss-uniques';
import { secretOk } from './secret';
import { TeamPush } from './push';
import { selfKc, selfMode, selfNames, selfReport, selfRoute, selfTemple, selfXp, selfXpGoals } from './self';

// the plugin copy's Durable Object (wrangler.plugin.toml, and the Loot Logger copy's from before); the others export it unused
export { TeamPush };

export interface Env {
  DB: D1Database;
  MAIN_URL: string;
  DINK_SECRET: string; // shared with the main worker: wrangler secret put DINK_SECRET, the same value in both
  DISCORD_URL?: string; // only set by the local test, to stand in for discord.com
  // Only the Loot Logger and plugin copies: the OSRS Wiki, for the dry streaks' drop rates (soughtRates)
  WIKI_URL?: string;
  // The Dink and Loot Logger copies: where a post they could not count is kept. The backup copy: where it goes back
  // to. The secret all three share: wrangler secret put BACKUP_SECRET, the same value in each (the main worker has none).
  BACKUP_URL?: string;
  DINK_URL?: string;
  LOOT_URL?: string;
  PLUGIN_URL?: string;
  BACKUP_SECRET?: string;
  // Only the plugin copy (and the Loot Logger copy): a team's plugins live, to say a side was finished (push.ts)
  PUSH?: DurableObjectNamespace<TeamPush>;
  // Self-hosted mode (self.ts): the owner's passcode for making the bingo; set, this copy keeps its own bingo and
  // counts without the main worker. wrangler secret put OWNER_PASSCODE
  OWNER_PASSCODE?: string;
}

// A post kept at the backup copy: what it said, when it came in, and the Discord message it went to
// plugin: a post of our own plugin (pluginKill); worker 'plugin' since it has its own copy, 'loot' before
type Kept = { worker: 'dink' | 'loot' | 'plugin'; key: string; time: number; payload: any; message: any; tallyOnly?: boolean; plugin?: true };

type TeamRow = {
  key: string; board_id: number; team_id: string; webhook: string; starts: number; ends: number; players: string; items: string; later: string;
  sources: string; log_webhook: string | null; big: number; finished: string; name: string; skill: string; kc: string; events: string; board: string | null;
};

const MAX_UPLOAD = 10 * 1024 * 1024; // Discord refuses a bigger webhook post
const MAX_HEAD = 65536; // the Dink data sits in the first bytes; a screenshot follows it
const SKIP_BLOCK = 1024 * 1024; // an upload nobody gets is read in blocks this big

const json = (data: unknown, status = 200) => Response.json(data, { status });

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
      return await route(req, env, ctx);
    } catch (e) {
      console.error(e);
      return json({ error: 'Server error' }, 500);
    }
  },
  // Only the backup copy (wrangler.backup.toml) and a self-hosted one (wrangler.self.toml: TempleOSRS XP) have a cron
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    if (selfMode(env)) return selfTemple(env, ctx);
    await retryKept(env);
  },
};

async function route(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const p = new URL(req.url).pathname;
  let g: RegExpMatchArray | null;

  if (selfMode(env)) {
    const own = await selfRoute(req, env, ctx, p);
    if (own) return own;
  } else if (p === '/self/names' && req.method === 'GET') return selfNames();
  // A captain's side panel on a bingo of the site: the main worker knows the team by its captain code (/dink/review, /dink/proof)
  else if ((p === '/self/review' && (req.method === 'GET' || req.method === 'POST')) || (p === '/self/proof' && req.method === 'POST')) {
    const code = /^Bearer ([\w-]{43})$/.exec(req.headers.get('Authorization') ?? '')?.[1];
    if (!code) return json({ error: 'Wrong captain code' }, 401);
    const r = await fetch(`${env.MAIN_URL}${p.replace('/self/', '/dink/')}`, {
      method: req.method,
      headers: { Authorization: `Bearer ${env.DINK_SECRET}`, 'X-Captain': code, 'Content-Type': 'application/json' },
      ...(req.method === 'POST' && { body: (await req.text()).slice(0, 20_000) }),
    });
    return new Response(r.body, { status: r.status, headers: { 'Content-Type': 'application/json' } });
  }

  // The main worker replaces a board's teams. An empty list removes the board.
  if ((g = p.match(/^\/sync\/(\d+)$/)) && req.method === 'PUT') {
    if (!(await secretOk(req, env.DINK_SECRET))) return json({ error: 'Not allowed' }, 401);
    const boardId = Number(g[1]);
    const { teams } = await req.json<{ teams: DinkTeam[] }>();
    const strings = (v: unknown) => Array.isArray(v) && v.every((s) => typeof s === 'string');
    const skillOk = (v: unknown) => Array.isArray(v) && v.length <= 2000 && v.every((g) => strings(g?.items) && Number.isFinite(g.left));
    const numbers = (v: unknown) => !!v && typeof v === 'object' && Object.values(v).every((n) => Number.isFinite(n));
    const ok = (t: DinkTeam) =>
      // view:<board>:<team>: a team without a Team URL, only there for its board in the plugin's Standings
      typeof t?.key === 'string' && typeof t.teamId === 'string' && (t.key.startsWith('view:') ? t.webhook === '' : t.key.length >= 20 && discordWebhookOk(t.webhook)) &&
      (t.logWebhook === undefined || discordWebhookOk(t.logWebhook)) && Number.isFinite(t.big) &&
      Number.isFinite(t.start) && Number.isFinite(t.end) && strings(t.players) && strings(t.items) && (t.skill === undefined || skillOk(t.skill)) && numbers(t.sources) &&
      Array.isArray(t.later) && t.later.every((l) => Number.isFinite(l?.from) && Number.isFinite(l.to) && strings(l.items) && numbers(l.sources) && (l.skill === undefined || skillOk(l.skill))) &&
      (t.goals === undefined || (Array.isArray(t.goals) && t.goals.length <= DRY_GOALS_MAX && t.goals.every((d) => typeof d?.id === 'string' && typeof d.title === 'string' && strings(d.items)))) &&
      (t.flips === undefined || numbers(t.flips)) && (t.done === undefined || (strings(t.done) && t.done.length <= DRY_GOALS_MAX)) &&
      (t.name === undefined || (typeof t.name === 'string' && t.name.length <= 100)) &&
      (t.kc === undefined || (Array.isArray(t.kc) && t.kc.length <= 200 && t.kc.every((k) => typeof k?.id === 'string' && typeof k.title === 'string' && typeof k.source === 'string' && Number.isFinite(k.left) &&
        [k.food, k.potions].every((f) => f === undefined || (['only', 'not', 'none'].includes(f?.mode) && strings(f.items))) && gearRulesOk(k)))) &&
      (t.events === undefined || (Array.isArray(t.events) && t.events.length <= 50 && t.events.every((e) => typeof e?.title === 'string' && (e.icon === undefined || (typeof e.icon === 'string' && e.icon.length <= 500)) && Number.isFinite(e.from) && Number.isFinite(e.to) && gearRulesOk(e)))) &&
      (t.finished === undefined || (Array.isArray(t.finished) && t.finished.length <= DRY_GOALS_MAX && t.finished.every((f) => typeof f?.id === 'string' && typeof f.title === 'string' && (f.points === undefined || Number.isFinite(f.points)) &&
        (f.description === undefined || (typeof f.description === 'string' && f.description.length <= 300)) && (f.wait === undefined || f.wait === true)))) &&
      (t.board === undefined || boardOk(t.board));
    if (!Array.isArray(teams) || teams.length > 50 || !teams.every(ok)) return json({ error: 'Invalid teams' }, 400);
    return json({ ok: true, written: await saveTeams(env, ctx, boardId, teams) });
  }

  // A Dink post. Dink sends a multipart upload (the data, then the screenshot) or plain JSON without a screenshot.
  if ((g = p.match(/^\/dink\/([\w-]+)$/)) && req.method === 'POST') {
    const to = await teamOf(req, env, g[1], false);
    if (to instanceof Response) return to;
    const { team, length } = to;

    const post = await open(req);
    const { extra, drop, value, pvp, items, counts, playing } = await dinkKill(env, team, post.payload);

    // The team's channel gets what it got when Dink only posted tile items and big drops. A drop Dink posted for
    // its value alone stays out of it while it is small: the quiet channel when the team has one, else nowhere.
    // Everything else is a common item off some drop table, dropped by something else.
    const big = drop.some((i) => i.worth >= team.big) || ((pvp || counts) && value >= team.big);
    const quiet = !items.length && !big;
    const target = !extra ? null : !quiet ? team.webhook : counts && playing ? team.log_webhook : null;
    if (!target) {
      await post.skip();
      // the value still counts; the captain reviews it without a screenshot
      if (extra && counts && playing) await report(env, team, post.payload, items, value, pvp, false, null);
      return new Response(null, { status: 204 });
    }

    const discord = await post.send(`${discordUrl(env, target)}?wait=true`, length);
    const answer = await discord.text();
    const reply = new Response(answer, { status: discord.status, headers: { 'Content-Type': discord.headers.get('Content-Type') ?? 'application/json' } });
    if (!discord.ok || !playing || (!items.length && !counts)) return reply;
    let message: any = null;
    try {
      message = JSON.parse(answer);
    } catch {}
    await report(env, team, post.payload, items, counts ? value : undefined, pvp, quiet, message);
    return reply;
  }

  // A Discord Loot Logger post: one kill, whatever it is worth (lootLoggerPost in models/dink.ts). It is counted
  // when it names a player of the team, during the bingo.
  // ponytail: every kill is a request and a database write, and the free plan allows 100,000 of each a day. When
  // they run out the tally stops until midnight UTC; answering before the upload is read is the next step if a
  // flood of pickpockets ever does that.
  if ((g = p.match(/^\/loot\/([\w-]+)$/)) && req.method === 'POST') {
    const to = await teamOf(req, env, g[1], true);
    if (to instanceof Response) return to;
    const { team, length } = to;

    const post = await open(req);
    const kill = lootKill(team, post.payload);
    if (!kill) {
      await post.skip();
      return new Response(null, { status: 204 });
    }
    const { loot, value, source, counts } = kill;
    // (a failed write keeps the kill out of the tally for now, not out of Discord: it is kept and counted later)
    const counted = await addTally(env, team, loot.rsn, value, source, Date.now(), 'loot', loot.items).catch(async (e) => {
      console.error('Tally write failed', team.board_id, loot.rsn, value, e);
      await keep(env, { worker: 'loot', key: team.key, time: Date.now(), payload: post.payload, message: null, tallyOnly: true });
      return true;
    });
    // a kill a tile counts the value of also waits for a captain
    // Every kill goes to the team's second channel and never to its first: Dink posts the big drops there.
    // Its screenshot only when it is proof (a tile counts its value) or a big drop; any other kill goes as text, so
    // the channel is not a wall of pictures (user, 2026-11-02). Loot Logger itself only has screenshots on or off.
    let message: any = null;
    if (team.log_webhook) {
      const target = `${discordUrl(env, team.log_webhook)}${counts ? '?wait=true' : ''}`;
      const shot = counts || value >= team.big || !(req.headers.get('Content-Type') ?? '').startsWith('multipart/');
      if (!shot) await post.skip();
      const discord = shot
        ? await post.send(target, length)
        : await fetch(target, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: post.payload?.content ?? '', embeds: post.payload?.embeds ?? [] }) });
      // (Discord refuses a post over its limits, a kill with more than ten stacks for one; the kill still counts)
      if (counts && discord.ok) message = await discord.json().catch(() => null);
      else await discord.body?.cancel();
    } else await post.skip();
    // (a kill Dink posted first was counted, and reported, from Dink's post)
    if (counts && counted) await report(env, team, { playerName: loot.rsn, extra: { source: loot.source } }, [], value, false, !!team.log_webhook, message);
    return new Response(null, { status: 204 });
  }

  // Our plugin asks what its team wants on login, on a live line message, when a post's answer carries another rev,
  // and by poll (every 1 to 30 minutes, Team.poll in the plugin). It posts nothing more than an hour before or after
  // the bingo, and takes a screenshot only for a tile's item or a big drop. Tiles of the day to come are in it too;
  // each post is still checked against the team and the tiles of that moment (wants).
  if ((g = p.match(/^\/plugin\/([\w-]+)$/)) && req.method === 'GET') {
    const team = await env.DB.prepare('SELECT * FROM teams WHERE key = ?').bind(g[1]).first<TeamRow>();
    if (!team) return json({ error: 'Not found' }, 404);
    const later = JSON.parse(team.later) as DinkTeam['later'];
    const sources: Record<string, number> = JSON.parse(team.sources);
    for (const l of later) for (const [source, min] of Object.entries(l.sources)) sources[source] = Math.min(sources[source] ?? Infinity, min);
    const items = [...new Set([...(JSON.parse(team.items) as string[]), ...later.flatMap((l) => l.items)].map(itemKey))]; // (the plugin keys its drops the same way)
    // skill: the Skilling sides' items, apart: only the plugin's skill counts go to them, never a kill (skillOf)
    const skill = [...(JSON.parse(team.skill) as NonNullable<DinkTeam['skill']>), ...later.flatMap((l) => l.skill ?? [])];
    // a tile of the day stays secret until its day (the plugin asks again within five minutes of it)
    const board = team.board ? JSON.parse(team.board) : null;
    if (board?.bonus) board.bonus = board.bonus.filter((b: { from: number }) => b.from <= Date.now());
    // offTeam: the bingo runs and the logged-in player (?rsn=) is not on the team's list, so nothing they do counts. The
    // plugin says so in chat at login; it shows its own kills on the board before the server has them (user, 2026-11-22)
    const rsn = new URL(req.url).searchParams.get('rsn');
    // onTeam: the same without the dates, for the chat line that says the player is set up right and the welcome popup
    const onTeam = !!rsn && (JSON.parse(team.players) as string[]).includes(rsnKey(rsn));
    const offTeam = !!rsn && Date.now() >= team.starts && Date.now() <= team.ends && !wants(team, Date.now()).playing(rsn);
    // a snakes and ladders board goes out as snakes: a plugin from before it would draw its one square as a grid
    const snakes = !!board?.snakes;
    return json({ onTeam, offTeam, mode: snakes ? 'Snakes and ladders' : 'Bingo', start: team.starts, end: team.ends, items, skill, sources, big: team.big, finished: JSON.parse(team.finished ?? '[]'), name: team.name ?? '', kc: JSON.parse(team.kc ?? '[]'), events: JSON.parse(team.events ?? '[]'), board: snakes ? null : board, ...(snakes && { snakes: board }), uniques: UNIQUES, rev: await teamRev(team), ...(selfMode(env) && { xp: await selfXpGoals(env, team.board_id, team.team_id) }) });
  }

  // Another team's board, for a click on it in the plugin's Standings (viewedBoard: its flips the viewer may not read
  // stay "Flipped tile"); lines: its done rows and columns with their points.
  if ((g = p.match(/^\/plugin\/([\w-]+)\/board\/([^/]{1,50})$/)) && req.method === 'GET') {
    const viewer = await env.DB.prepare('SELECT board_id, ends, board FROM teams WHERE key = ?').bind(g[1]).first<Pick<TeamRow, 'board_id' | 'ends' | 'board'>>();
    const other = viewer?.board && await env.DB.prepare('SELECT board, finished FROM teams WHERE board_id = ? AND team_id = ?').bind(viewer.board_id, decodeURIComponent(g[2])).first<Pick<TeamRow, 'board' | 'finished'>>();
    if (!viewer?.board || !other || !other.board) return json({ error: 'Not found' }, 404);
    const own = JSON.parse(viewer.board);
    // snakes and ladders: every team's square and rolls are open to all, as on the site
    if (own.snakes) return json({ ...JSON.parse(other.board), lines: {} });
    const lines = Object.fromEntries((JSON.parse(other.finished ?? '[]') as { id: string; points?: number; wait?: true }[])
      .filter((f) => /^(row|col):/.test(f.id) && !f.wait).map((f) => [f.id, f.points ?? 0]));
    return json({ ...viewedBoard(own, JSON.parse(other.board), !!own.flipsOpen || Date.now() > viewer.ends), lines });
  }

  // Roll in the plugin's snakes and ladders window: the main worker checks the player and rolls (/dink/roll)
  if ((g = p.match(/^\/plugin\/([\w-]+)\/roll$/)) && req.method === 'POST') {
    const team = await env.DB.prepare('SELECT board_id, team_id FROM teams WHERE key = ?').bind(g[1]).first<Pick<TeamRow, 'board_id' | 'team_id'>>();
    if (!team || selfMode(env)) return json({ error: 'Not found' }, 404);
    const input = await req.json<{ rsn?: unknown }>().catch(() => null);
    if (typeof input?.rsn !== 'string' || input.rsn.length > 12) return json({ error: 'You may not roll for this team' }, 403);
    const r = await fetch(`${env.MAIN_URL}/dink/roll`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.DINK_SECRET}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ boardId: team.board_id, teamId: team.team_id, rsn: input.rsn }),
    });
    return new Response(r.body, { status: r.status, headers: { 'Content-Type': 'application/json' } });
  }

  // A plugin's live line (push.ts): told when the team finishes a side, so it asks for its team at once
  if ((g = p.match(/^\/plugin\/([\w-]+)\/push$/)) && req.method === 'GET') {
    if (!env.PUSH) return json({ error: 'Not found' }, 404);
    const team = await env.DB.prepare('SELECT board_id, team_id FROM teams WHERE key = ?').bind(g[1]).first<{ board_id: number; team_id: string }>();
    if (!team) return json({ error: 'Not found' }, 404);
    return pushOf(env, team.board_id, team.team_id).fetch(req);
  }

  // A post of our plugin (pluginKill). A tile's item or a big drop goes to the team's channel with its screenshot,
  // any other kill to the second channel (as Loot Logger's did), or nowhere when the team has none.
  if ((g = p.match(/^\/plugin\/([\w-]+)$/)) && req.method === 'POST') {
    const to = await teamOf(req, env, g[1], true, true);
    if (to instanceof Response) return to;
    const { team, length } = to;
    const post = await open(req);
    const time = Date.now();
    // X-Rev: the plugin's copy of the team is out of date when it differs, and the plugin asks for it again at once
    const headers: Record<string, string> = { 'X-Rev': await teamRev(team) };
    // a post the main worker took can finish a side, so the answer carries the team as it is after it (finished).
    // X-Finished: the sides this very post finished. The plugin pops those up even when it still had them as finished
    // (a captain took one back and the plugin did not ask in between).
    const ids = (t: TeamRow) => (JSON.parse(t.finished ?? '[]') as { id: string }[]).map((f) => f.id);
    let finished: unknown[] = [];
    const fresh = async () => {
      const now = await env.DB.prepare('SELECT * FROM teams WHERE key = ?').bind(team.key).first<TeamRow>();
      if (!now) return;
      headers['X-Rev'] = await teamRev(now);
      const had = ids(team);
      const added = ids(now).filter((id) => !had.includes(id));
      if (added.length) headers['X-Finished'] = added.join(',');
      finished = JSON.parse(now.finished ?? '[]');
    };
    // With X-Finished the answer carries the team's finished list (as GET has it), so the plugin pops up without asking again
    const done = (status: number) =>
      headers['X-Finished'] ? Response.json({ finished }, { headers }) : new Response(null, { status, headers });
    // Skilling (2026-11-01): what a player gathered or made in one skill over the last few minutes. Only the items the
    // team's tiles ask for go on to the main worker, which counts them without a captain. Nothing goes to Discord,
    // except a post with a screenshot: the plugin takes one at 25, 50, 75 and 100% of a tile (marks), the proof.
    if (post.payload?.type === 'SKILL') {
      const now = wants(team, time);
      const skill = String(post.payload.extra?.skill ?? '');
      const items = (Array.isArray(post.payload.extra?.items) ? post.payload.extra.items : [])
        .slice(0, 50)
        .map((i: any) => ({ name: String(i?.name ?? ''), quantity: Math.max(1, Math.floor(Number(i?.quantity) || 1)) }))
        .filter((i: { name: string }) => now.skill.has(i.name.toLowerCase()));
      const counts = isSkill(skill) && items.length && now.playing(post.payload.playerName);
      let message: any = null;
      if (counts && team.webhook && (req.headers.get('Content-Type') ?? '').startsWith('multipart/')) {
        const discord = await post.send(`${discordUrl(env, team.webhook)}?wait=true`, length);
        if (discord.ok) message = await discord.json().catch(() => null);
        else await discord.body?.cancel();
      } else await post.skip();
      if (counts) {
        await report(env, team, { playerName: post.payload.playerName, extra: { source: skill } }, items, undefined, false, false, message, true, ctx);
        await fresh();
      }
      return done(204);
    }
    // XP tiles of a self-hosted bingo without a TempleOSRS competition (self.ts selfXp): the XP the plugin saw a player
    // gain, per skill ({skill: xp}), counted at once. Nowhere else: the site counts XP from TempleOSRS.
    if (post.payload?.type === 'XP') {
      await post.skip();
      const gains = Object.fromEntries(
        Object.entries(post.payload.extra?.xp && typeof post.payload.extra.xp === 'object' ? post.payload.extra.xp : {})
          .filter(([skill, n]) => typeof skill === 'string' && Number(n) >= 1)
          .slice(0, 30)
          .map(([skill, n]) => [skill, Math.min(200_000_000, Math.floor(Number(n)))])
      );
      if (selfMode(env) && Object.keys(gains).length && wants(team, time).playing(post.payload.playerName)) {
        await selfXp(env, ctx, team.board_id, team.team_id, String(post.payload.playerName), gains);
        await fresh();
      }
      return done(204);
    }
    // Kill count tiles (2026-11-06): the kills a player made within a side's food rule, per side id (extra.kills,
    // {id: n}). The plugin checked the rule and told the player about a kill that broke it; those never come.
    // On to the main worker, which counts them without a captain. A post with a screenshot (the plugin takes one at
    // kcMarks) goes to the team's channel first: the tile's proof. Nothing else to Discord.
    if (post.payload?.type === 'KC') {
      const ids = new Set((JSON.parse(team.kc ?? '[]') as { id: string }[]).map((k) => k.id));
      const kills = Object.fromEntries(
        Object.entries(post.payload.extra?.kills && typeof post.payload.extra.kills === 'object' ? post.payload.extra.kills : {})
          .filter(([id, n]) => ids.has(id) && Number(n) >= 1)
          .slice(0, 20)
          .map(([id, n]) => [id, Math.min(100, Math.floor(Number(n)))])
      );
      const counts = Object.keys(kills).length > 0 && wants(team, time).playing(post.payload.playerName);
      let message: any = null;
      if (counts && team.webhook && (req.headers.get('Content-Type') ?? '').startsWith('multipart/')) {
        const discord = await post.send(`${discordUrl(env, team.webhook)}?wait=true`, length);
        if (discord.ok) message = await discord.json().catch(() => null);
        else await discord.body?.cancel();
      } else await post.skip();
      if (counts) {
        if (selfMode(env)) await selfKc(env, ctx, team.board_id, team.team_id, kills);
        else {
        const r = await fetch(`${env.MAIN_URL}/dink/kc`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${env.DINK_SECRET}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ boardId: team.board_id, teamId: team.team_id, rsn: String(post.payload.playerName), kills, imageUrl: discordImageLink(message) }),
        });
        if (!r.ok) console.error('Kill count refused', team.board_id, r.status);
        }
        await fresh();
      }
      return done(204);
    }
    // Logout (2026-11-02): the player logged out or hopped and TempleOSRS was asked to update. The main worker keeps
    // the time; once its TempleOSRS copy is newer, the skilling counts up to it are checked against the XP (cheat mark).
    if (post.payload?.type === 'LOGOUT') {
      await post.skip();
      // (self-hosted: no TempleOSRS check)
      if (!selfMode(env) && wants(team, time).playing(post.payload.playerName)) {
        const r = await fetch(`${env.MAIN_URL}/dink/logout`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${env.DINK_SECRET}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ boardId: team.board_id, teamId: team.team_id, rsn: String(post.payload.playerName) }),
        });
        if (!r.ok) console.error('Logout refused', team.board_id, r.status);
      }
      return new Response(null, { status: 204, headers });
    }
    // The plugin decides on a screenshot with that copy, which can be a board change old. A post that needed one and
    // came without it is turned back unread (409), and the plugin sends it again with a screenshot.
    // (a batch of kills, extra.kills > 1, never needed one: the plugin sends such a kill alone)
    if (!(req.headers.get('Content-Type') ?? '').startsWith('multipart/') && killsOf(post.payload) === 1) {
      const d = dinkDrop(team, post.payload, time);
      if (d.playing && (d.items.length > 0 || d.value >= team.big || d.counts || d.boss)) {
        await post.skip();
        return new Response(null, { status: 409, headers });
      }
    }
    // (a failed tally write keeps the kill for later, as with Loot Logger's; it still reaches Discord and a captain)
    const kill = await pluginKill(env, team, post.payload, time, () =>
      keep(env, { worker: 'plugin', plugin: true, key: team.key, time, payload: post.payload, message: null, tallyOnly: true })
    );
    const target = !kill ? null : kill.items.length || kill.big ? team.webhook : team.log_webhook;
    const review = !!kill && (kill.items.length > 0 || kill.counts);
    if (!kill || !target) {
      await post.skip();
      if (kill && review) {
        await report(env, team, post.payload, kill.items, kill.counts ? kill.value : undefined, kill.pvp, false, null, false, ctx);
        await fresh();
      }
      return done(204);
    }
    const discord = await post.send(`${discordUrl(env, target)}${review ? '?wait=true' : ''}`, length);
    let message: any = null;
    if (review && discord.ok) message = await discord.json().catch(() => null);
    else await discord.body?.cancel();
    if (review) {
      await report(env, team, post.payload, kill.items, kill.counts ? kill.value : undefined, kill.pvp, target !== team.webhook, message, false, ctx);
      await fresh();
    }
    return done(discord.ok ? 204 : discord.status);
  }

  // The Dink copy hands over a kill for the gp lists (tallyKill). counted: it was not one Loot Logger posted already.
  if (p === '/kill' && req.method === 'POST') {
    if (!(await secretOk(req, env.DINK_SECRET))) return json({ error: 'Not allowed' }, 401);
    const k = await req.json<{ key: string; rsn: string; source: string; value: number; time: number; items?: LootPost['items']; pet?: boolean }>().catch(() => null);
    // a pet (Dink's Pet notifier; Loot Logger never sees one): one more unique, not a kill and no gp
    if (k?.pet === true && typeof k.key === 'string' && typeof k.rsn === 'string') {
      const team = await env.DB.prepare('SELECT * FROM teams WHERE key = ?').bind(k.key).first<TeamRow>();
      if (!team) return json({ error: 'Not found' }, 404);
      await addPet(env, team, k.rsn);
      return json({ counted: true });
    }
    if (typeof k?.key !== 'string' || typeof k.rsn !== 'string' || typeof k.source !== 'string' || !Number.isFinite(k.value) || !Number.isFinite(k.time))
      return json({ error: 'Invalid kill' }, 400);
    const team = await env.DB.prepare('SELECT * FROM teams WHERE key = ?').bind(k.key).first<TeamRow>();
    if (!team) return json({ error: 'Not found' }, 404);
    // (the loot only feeds Bingo Wrapped's numbers: anything odd in it is left out)
    const items = (Array.isArray(k.items) ? k.items : [])
      .slice(0, 50)
      .filter((i) => typeof i?.name === 'string' && Number.isFinite(i.quantity))
      .map((i) => ({ name: i.name.slice(0, 100), quantity: Number(i.quantity), worth: Number.isFinite(i.worth) ? Number(i.worth) : undefined }));
    return json({ counted: await addTally(env, team, k.rsn, Math.round(k.value), sourceKey(lootSource(k.source)), k.time, 'dink', items) });
  }

  // The backup copy hands back posts this copy could not count, oldest first. A failing database answers 503
  // for what is left, and the backup keeps it for the next try.
  if (p === '/replay' && req.method === 'PUT') {
    if (!env.BACKUP_SECRET || !(await secretOk(req, env.BACKUP_SECRET))) return json({ error: 'Not allowed' }, 401);
    const { posts } = await req.json<{ posts: { id: number; post: Kept }[] }>();
    const done: number[] = [];
    try {
      for (const { id, post } of posts.slice(0, 10)) {
        // (a key no team has any more: nothing to count)
        const team = await env.DB.prepare('SELECT * FROM teams WHERE key = ?').bind(post.key).first<TeamRow>();
        if (team) await replay(env, team, post);
        done.push(id);
      }
    } catch (e) {
      console.error('Replay failed', e);
      if (!done.length) return json({ error: 'Database failed' }, 503);
    }
    return json({ done });
  }

  // The backup copy keeps a post another copy could not count. At most about 5,000 wait: the cap reads two rows.
  if (p === '/failed' && req.method === 'POST') {
    if (!env.BACKUP_SECRET || !(await secretOk(req, env.BACKUP_SECRET))) return json({ error: 'Not allowed' }, 401);
    const data = await req.text();
    if (data.length > 2 * MAX_HEAD) return json({ error: 'Too large' }, 413);
    const worker = (JSON.parse(data) as Kept).worker;
    if (worker !== 'dink' && worker !== 'loot' && worker !== 'plugin') return json({ error: 'Invalid post' }, 400);
    const kept = await env.DB.prepare(
      'INSERT INTO failed_posts (worker, data) SELECT ?, ? WHERE (SELECT coalesce(max(id) - min(id), 0) FROM failed_posts) < 5000'
    )
      .bind(worker, data)
      .run();
    return kept.meta.changes ? json({ ok: true }) : json({ error: 'Full' }, 507);
  }

  // The main worker asks for the tallies of the bingos that are running, once a minute.
  if (p === '/tally' && req.method === 'GET') {
    if (!(await secretOk(req, env.DINK_SECRET))) return json({ error: 'Not allowed' }, 401);
    const boards = (new URL(req.url).searchParams.get('boards') ?? '').split(',').map(Number).filter(Number.isInteger).slice(0, 50);
    if (!boards.length) return json([]);
    const { results } = await env.DB.prepare(
      `SELECT board_id, team_id, rsn, gp, drops, coins, items, raids, uniques, best_gp, best_item, best_source FROM tally WHERE board_id IN (${boards.map(() => '?').join(',')})`
    )
      .bind(...boards)
      .all();
    return json(results);
  }

  // Bingo Wrapped's Bosses and Raids lists, asked for with the tallies (refreshTally in the main worker)
  if (p === '/sources' && req.method === 'GET') {
    if (!(await secretOk(req, env.DINK_SECRET))) return json({ error: 'Not allowed' }, 401);
    const boards = (new URL(req.url).searchParams.get('boards') ?? '').split(',').map(Number).filter(Number.isInteger).slice(0, 50);
    if (!boards.length) return json([]);
    const { results } = await env.DB.prepare(`SELECT board_id, team_id, source, kills, gp FROM sources WHERE board_id IN (${boards.map(() => '?').join(',')})`)
      .bind(...boards)
      .all();
    return json(results);
  }

  // Bingo Wrapped's dry streaks, asked for with the tallies (driest)
  if (p === '/dry' && req.method === 'GET') {
    if (!(await secretOk(req, env.DINK_SECRET))) return json({ error: 'Not allowed' }, 401);
    const boards = (new URL(req.url).searchParams.get('boards') ?? '').split(',').map(Number).filter(Number.isInteger).slice(0, 50);
    if (!boards.length) return json([]);
    const { results } = await env.DB.prepare(
      `SELECT d.board_id, d.team_id, d.rsn, d.source, d.goal, d.since, d.longest, r.rate, r.items, r.title,
         EXISTS (SELECT 1 FROM done x WHERE x.board_id = d.board_id AND x.team_id = d.team_id AND x.goal = d.goal) AS done FROM streaks d
       LEFT JOIN goal_rates r ON r.board_id = d.board_id AND r.source = d.source AND r.goal = d.goal WHERE d.board_id IN (${boards.map(() => '?').join(',')})`
    )
      .bind(...boards)
      .all<DryRow>();
    return json(driest(results));
  }

  // Bingo Wrapped's custom numbers, asked for by the main worker (refreshTally, or a save of the numbers): per board
  // and number, each player's total and each item's total of the matching items (loot_items).
  // An exact item reads only its rows (loot_items_item: left alone, the planner took the primary key to skip the
  // GROUP BY sort and read the whole board). ponytail: a * pattern still reads every item row of its board; the main
  // worker asks once an hour, keep totals if that grows
  if (p === '/counts' && req.method === 'POST') {
    if (!(await secretOk(req, env.DINK_SECRET))) return json({ error: 'Not allowed' }, 401);
    const ask = await req.json<{ boards?: { id: number; numbers?: { id: number; items?: string[]; from?: string[] }[] }[] }>().catch(() => null);
    const strings = (v: unknown) => (Array.isArray(v) ? v.slice(0, WRAP_NUMBER_ITEMS_MAX).map(String) : []);
    const jobs = (Array.isArray(ask?.boards) ? ask.boards : []).slice(0, 50).flatMap((b) =>
      (Array.isArray(b?.numbers) ? b.numbers : []).slice(0, WRAP_NUMBERS_MAX).map((n) => ({ board: Number(b.id), id: Number(n?.id), items: strings(n?.items), from: strings(n?.from) }))
    ).filter((j) => Number.isInteger(j.board) && Number.isInteger(j.id) && j.items.length);
    if (!jobs.length) return json({});
    const answers = await env.DB.batch<{ team_id: string; rsn: string; item: string; name: string; n: number }>(
      jobs.map((j) => {
        const items = matchSql('item', j.items);
        const from = matchSql('source', j.from);
        return env.DB.prepare(
          `SELECT team_id, rsn, item, max(name) AS name, sum(qty) AS n FROM loot_items INDEXED BY loot_items_item WHERE board_id = ? AND ${items.sql} AND ${from.sql} GROUP BY team_id, rsn, item`
        ).bind(j.board, ...items.binds, ...from.binds);
      })
    );
    const out: Record<string, Record<string, WrapNumberCounts>> = {};
    jobs.forEach((j, k) => {
      const players = new Map<string, WrapNumberCounts['players'][number]>();
      const items = new Map<string, WrapNumberCounts['items'][number]>();
      for (const r of answers[k].results) {
        const p = players.get(r.team_id + '|' + r.rsn) ?? { teamId: r.team_id, rsn: r.rsn, n: 0 };
        p.n += r.n;
        players.set(r.team_id + '|' + r.rsn, p);
        const i = items.get(r.item) ?? { name: r.name, n: 0 };
        i.n += r.n;
        items.set(r.item, i);
      }
      (out[j.board] ??= {})[j.id] = { players: [...players.values()], items: [...items.values()].sort((a, b) => b.n - a.n) };
    });
    return json(out);
  }

  return json({ error: 'Not found' }, 404);
}

// Writes a board's teams (PUT /sync, or self.ts in self-hosted mode) and tells their plugins what changed.
// Returns the rows written.
export async function saveTeams(env: Env, ctx: ExecutionContext, boardId: number, teams: DinkTeam[]): Promise<number> {
  // Only what changed is written: a sync comes with every kill count, skilling count and approval, and rewriting
  // every row each time ran the free plan's 100k rows written a day out within hours (2026-11-12).
  // The Loot Logger and plugin copies (the ones with WIKI_URL) also keep the flips, done sides and plugin columns.
  // Self-hosted: plugin columns only. Its flips, done sides and drop rates fed Bingo Wrapped's dry streaks, which it
  // has no site for; the rates alone were most of its rows written (600+ per tile edit, 2026-11-15).
  const dry = !!env.WIKI_URL && !selfMode(env);
  const [old, oldFlips, oldDone] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM teams WHERE board_id = ?').bind(boardId),
    ...(dry
      ? [
          env.DB.prepare('SELECT team_id, goal, since FROM flips WHERE board_id = ?').bind(boardId),
          env.DB.prepare('SELECT team_id, goal FROM done WHERE board_id = ?').bind(boardId),
        ]
      : []),
  ]);
  const rows = old.results as TeamRow[];
  // the sides each team had finished before, so its plugins hear of a new one at once (push.ts)
  const before = env.PUSH ? new Map(rows.map((r) => [r.team_id, new Set((JSON.parse(r.finished) as { id: string }[]).map((f) => f.id))])) : null;
  const changed = new Set<string>(); // the keys of teams this copy had that are not the same any more
  const byKey = new Map(rows.map((r) => [r.key, r as Record<string, unknown>]));
  const writes: D1PreparedStatement[] = [];
  for (const t of teams) {
    const row: Record<string, unknown> = {
      key: t.key, board_id: boardId, team_id: t.teamId, webhook: t.webhook, starts: t.start, ends: t.end, players: JSON.stringify(t.players),
      items: JSON.stringify(t.items), skill: JSON.stringify(t.skill ?? []), later: JSON.stringify(t.later), sources: JSON.stringify(t.sources),
      log_webhook: t.logWebhook ?? null, big: t.big,
      // the sides the team finished by title and the bingo's title, for our plugin's popups (only these copies' databases have the columns),
      // the kill count sides with their food rules, for its check on each kill, and the in-game board
      ...(env.WIKI_URL && { finished: JSON.stringify(t.finished ?? []), name: t.name ?? '', kc: JSON.stringify(t.kc ?? []), events: JSON.stringify(t.events ?? []), board: t.board ? JSON.stringify(t.board) : null }),
    };
    const had = byKey.get(t.key);
    const cols = Object.keys(row).filter((c) => !had || had[c] !== row[c]);
    if (had && !cols.length) continue;
    if (had) changed.add(t.key);
    writes.push(
      had
        ? env.DB.prepare(`UPDATE teams SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE key = ?`).bind(...cols.map((c) => row[c]), t.key)
        : env.DB.prepare(`INSERT OR REPLACE INTO teams (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).bind(...cols.map((c) => row[c]))
    );
  }
  const keys = new Set(teams.map((t) => t.key));
  for (const r of rows) if (!keys.has(r.key)) writes.push(env.DB.prepare('DELETE FROM teams WHERE key = ?').bind(r.key));
  if (dry) {
    // the Loot Logger copy counts the dry streaks: a flipped side only from the team's flip on, so a team that has
    // not flipped it (or took the flip back) keeps no streak for it
    const flips = new Map<string, number>(teams.flatMap((t) => Object.entries(t.flips ?? {}).map(([goal, since]): [string, number] => [`${t.teamId}|${goal}`, since])));
    const flipsBefore = new Map((oldFlips.results as { team_id: string; goal: string; since: number }[]).map((f) => [`${f.team_id}|${f.goal}`, f.since]));
    const split = (k: string) => [k.slice(0, k.indexOf('|')), k.slice(k.indexOf('|') + 1)];
    for (const [k, since] of flips)
      if (flipsBefore.get(k) !== since) writes.push(env.DB.prepare('INSERT OR REPLACE INTO flips (board_id, team_id, goal, since) VALUES (?, ?, ?, ?)').bind(boardId, ...split(k), since));
    const gone = [...flipsBefore.keys()].filter((k) => !flips.has(k));
    for (const k of gone) writes.push(env.DB.prepare('DELETE FROM flips WHERE board_id = ? AND team_id = ? AND goal = ?').bind(boardId, ...split(k)));
    if (gone.length)
      writes.push(
        env.DB.prepare(
          `DELETE FROM streaks WHERE board_id = ? AND goal LIKE '%:flip'
           AND NOT EXISTS (SELECT 1 FROM flips f WHERE f.board_id = streaks.board_id AND f.team_id = streaks.team_id AND f.goal = streaks.goal)`
        ).bind(boardId)
      );
    // a side the team finished: its streaks stop there (user, 2026-10-29)
    const done = new Set(teams.flatMap((t) => (t.done ?? []).map((goal) => `${t.teamId}|${goal}`)));
    const doneBefore = new Set((oldDone.results as { team_id: string; goal: string }[]).map((d) => `${d.team_id}|${d.goal}`));
    for (const k of done) if (!doneBefore.has(k)) writes.push(env.DB.prepare('INSERT OR IGNORE INTO done (board_id, team_id, goal) VALUES (?, ?, ?)').bind(boardId, ...split(k)));
    for (const k of doneBefore) if (!done.has(k)) writes.push(env.DB.prepare('DELETE FROM done WHERE board_id = ? AND team_id = ? AND goal = ?').bind(boardId, ...split(k)));
  }
  const written = writes.length ? (await env.DB.batch(writes)).reduce((n, r) => n + (r.meta.rows_written ?? 0), 0) : 0;
  // (a team new to this copy has nothing to pop up: its plugins read the finished sides when they log in)
  const news = teams.filter((t) => !t.key.startsWith('view:') && before?.get(t.teamId) && (t.finished ?? []).some((f) => !before.get(t.teamId)!.has(f.id)));
  if (env.PUSH && news.length)
    ctx.waitUntil(Promise.all(news.map((t) => pushOf(env, boardId, t.teamId).fetch('https://push/finished'))).catch((e) => console.error('No push', boardId, e)));
  // a team that changed otherwise (a count, a teammate's points, the bingo's dates or players): its plugins refetch at once
  const moved = teams.filter((t) => changed.has(t.key) && !t.key.startsWith('view:') && !news.includes(t));
  if (env.PUSH && moved.length)
    ctx.waitUntil(Promise.all(moved.map((t) => pushOf(env, boardId, t.teamId).fetch('https://push/board'))).catch((e) => console.error('No push', boardId, e)));
  // ...and fetches the drop rates after it has answered, only when the tiles' items changed since the last fetch
  // (rated): every sync rewrote every rate before, most of a sync's writes (2026-11-12)
  if (dry && teams[0]?.goals?.length) {
    const goals = teams[0].goals;
    const hash = await sha1(JSON.stringify(goals));
    // (a database without the table yet: fetched every time, as before)
    const had = await env.DB.prepare('SELECT hash FROM rated WHERE board_id = ?').bind(boardId).first<string>('hash').catch(() => null);
    if (had !== hash)
      ctx.waitUntil(
        soughtRates(env, boardId, goals)
          .then(() => env.DB.prepare('INSERT OR REPLACE INTO rated (board_id, hash) VALUES (?, ?)').bind(boardId, hash).run())
          .catch((e) => console.error('No drop rates', boardId, e))
      );
  }
  return written;
}

// A kill's gp: the stack values the plugin posted. Without them ("Include Stack Value" off) only coins and
// platinum tokens count; the Grand Exchange prices that filled the gap once read more rows a day than D1's free plan allows.
function killValue(items: LootPost['items']): number {
  const price: Record<string, number> = { coins: 1, 'platinum token': 1000 };
  return items.reduce((sum, i) => sum + (i.worth ?? (price[i.name.toLowerCase()] ?? 0) * i.quantity), 0);
}

// What a Dink post is, checked against the team's tiles at a time (a kept post's own when it is replayed)
function dinkDrop(team: TeamRow, payload: any, time = Date.now()) {
  // Dink's Player Kills posts a kill of another player. It knows what the victim wore, not what they dropped.
  const kill = payload?.type === 'PLAYER_KILL';
  // Dink's Pet notifier posts a pet, which is not loot. It only names the pet when the game did.
  const pet = payload?.type === 'PET';
  const extra = kill || pet || payload?.type === 'LOOT' ? payload.extra : undefined;
  // Dink lists everything the kill dropped, each item with its price
  const listed: any[] = kill ? Object.values(extra?.victimEquipment ?? {}) : Array.isArray(extra?.items) ? extra.items : [];
  const drop: { name: string; quantity: number; worth: number }[] = listed
    .map((i: any) => {
      const quantity = Number(i?.quantity) || 1;
      return { name: String(i?.name), quantity, worth: quantity * (Number(i?.priceEach) || 0) };
    })
    .filter((i) => canGive(String(extra?.source ?? ''), i.name));
  const value = drop.reduce((sum, i) => sum + i.worth, 0);
  // loot from another player: straight from the kill, or out of a loot key's chest
  const pvp = kill || extra?.category === 'PLAYER' || (extra?.category === 'EVENT' && extra?.source === 'Loot Chest');
  const source = pvp ? 'pvp' : sourceKey(String(extra?.source ?? ''));

  const now = wants(team, time);
  // Our plugin's kill or pet that broke a running random event's rule (extra.broke, user 2026-11-07) counts for no
  // tile: it still goes to the gp lists, Bingo Wrapped and Discord, never to a captain.
  const broke = Array.isArray(extra?.broke) && extra.broke.length > 0;
  // A pet counts as "Pet" for a tile that takes any pet, and under its own name for a tile that names it.
  // The captain reads which pet it was where a drop says what it came from.
  const petName = pet && typeof extra?.petName === 'string' ? (extra.petName as string) : undefined;
  if (pet && extra) extra.source = `${petName ?? ANY_PET}${extra.duplicate ? ' (duplicate)' : ''}`;
  const pets = pet ? [ANY_PET, ...(petName ? [petName] : [])].filter((name) => now.items.has(itemKey(name))) : [];
  // (what a victim wore is not a drop of that item)
  const items = kill || broke ? [] : pet ? pets.map((name) => ({ name, quantity: 1 })) : drop.filter((i) => now.items.has(itemKey(i.name))).map(({ name, quantity }) => ({ name, quantity }));
  // For a "gp in drops from" tile. PvP counts here; a boss kill (boss) only once the tally says Loot Logger did
  // not post it already (dinkKill), or a kill both plugins post would count twice.
  const min = now.sources[source];
  const enough = !broke && min !== undefined && value >= min;
  // Only a drop by one of the team's players, during the bingo, waits for a captain.
  const playing = !!extra && now.playing(payload.playerName);
  // a kill for the gp lists: loot, not what a victim wore and not a pet
  const tally = playing && payload.type === 'LOOT' && !pvp;
  return { extra, drop, value, pvp, items, counts: pvp && enough, boss: !pvp && source !== 'pvp' && enough, tally, playing };
}

// dinkDrop, with the kill added to the gp lists. A boss kill's value counts for a tile when Loot Logger did not
// post that kill first.
async function dinkKill(env: Env, team: TeamRow, payload: any, time = Date.now()) {
  const d = dinkDrop(team, payload, time);
  const counted = d.tally && (await tallyKill(env, team, payload, d.value, time, d.drop));
  // every pet of a playing player is a unique on Bingo Wrapped, whether a tile counts it or not
  if (payload?.type === 'PET' && d.playing) await tallyPet(env, team, payload);
  return { ...d, counts: d.counts || (counted && d.boss) };
}

// Hands a pet to the Loot Logger copy's tally (POST /kill with pet). A failure only costs Wrapped one unique.
async function tallyPet(env: Env, team: TeamRow, payload: any) {
  if (!env.LOOT_URL) return;
  const r = await fetch(`${env.LOOT_URL}/kill`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.DINK_SECRET}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: team.key, rsn: String(payload.playerName), pet: true }),
  }).catch(() => null);
  if (!r?.ok) console.error('The Loot Logger copy did not take a pet', r?.status, team.board_id);
  await r?.body?.cancel();
}

// Hands a Dink kill to the Loot Logger copy's tally (POST /kill). true: it counted there.
// ponytail: a kill is lost from the tally while the Loot Logger copy is down (Loot Logger may still have it);
// keeping it at the backup copy is the upgrade.
async function tallyKill(env: Env, team: TeamRow, payload: any, value: number, time: number, items: LootPost['items']): Promise<boolean> {
  if (!env.LOOT_URL) return false;
  const r = await fetch(`${env.LOOT_URL}/kill`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.DINK_SECRET}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: team.key, rsn: String(payload.playerName), source: String(payload.extra?.source ?? ''), value, time, items }),
  }).catch(() => null);
  if (r?.ok) return !!(await r.json<{ counted: boolean }>()).counted;
  console.error('The Loot Logger copy did not take a kill', r?.status, team.board_id);
  await r?.body?.cancel();
  return false;
}

// A pet for Bingo Wrapped: one more unique, not a kill and no gp
async function addPet(env: Env, team: TeamRow, rsn: string) {
  await env.DB.prepare(
    `INSERT INTO tally (board_id, team_id, rsn, gp, drops, uniques) VALUES (?, ?, ?, 0, 0, 1)
     ON CONFLICT (board_id, team_id, rsn) DO UPDATE SET uniques = uniques + 1`
  ).bind(team.board_id, team.team_id, rsnKey(rsn)).run();
}

// A team's TeamPush object (push.ts)
const pushOf = (env: Env, boardId: number, teamId: string) => env.PUSH!.get(env.PUSH!.idFromName(`${boardId}:${teamId}`));

// The in-game board as the main worker sends it (pluginBoard): small and plain, so the plugin can draw it as is
function boardOk(b: any): boolean {
  const text = (v: unknown, max: number) => typeof v === 'string' && v.length <= max;
  const count = (v: unknown) => Number.isFinite(v);
  const tile = (t: any) => text(t?.title, 100) && count(t.points) && text(t.img, 500) && count(t.have) && count(t.need) &&
    [t.done, t.wait, t.flipped].every((f) => f === undefined || f === true) && (t.description === undefined || text(t.description, 300)) &&
    (t.rules === undefined || (Array.isArray(t.rules) && t.rules.length <= 20 && t.rules.every((r: unknown) => text(r, 200)))) &&
    some(t.options, 10, (o) => Array.isArray(o) && o.length <= 10 && o.every((x: any) => text(x?.label, 100) && count(x.have) && count(x.need) && some(x.items, 20, (i) => text(i?.name, 100) && count(i.have))));
  // bonus: tiles of the day with their day's from and to; events: the team's random events (both missing from an older main)
  const list = (v: unknown, max: number, ok: (x: any) => boolean) => v === undefined || (Array.isArray(v) && v.length <= max && v.every((x) => ok(x) && count(x.from) && count(x.to)));
  const move = (x: any) => [x?.roll, x?.from, x?.landed, x?.to].every(Number.isInteger);
  // the road (jumps, path, pawn and rollers are missing from an older main)
  const some = (v: unknown, max: number, ok: (x: any) => boolean) => v === undefined || (Array.isArray(v) && v.length <= max && v.every(ok));
  if (b?.snakes !== undefined)
    return b.snakes === true && Number.isInteger(b.square) && Number.isInteger(b.squares) && Array.isArray(b.tiles) && b.tiles.length <= 1 && b.tiles.every(tile) &&
      Array.isArray(b.moves) && b.moves.length <= 100 && b.moves.every(move) &&
      some(b.jumps, 30, (j) => Number.isInteger(j?.from) && Number.isInteger(j?.to)) && some(b.path, 100, tile) && some(b.rollers, 500, (r) => text(r, 12)) &&
      Array.isArray(b.teams) && b.teams.length <= 50 && b.teams.every((t: any) => text(t?.name, 50) && count(t.points) && text(t.where, 20) && (t.pawn === undefined || Number.isInteger(t.pawn)) && (t.own === undefined || t.own === true) && text(t.id, 50));
  return !!b && Number.isInteger(b.size) && b.size >= 1 && b.size <= 10 && [b.rowBonus, b.columnBonus].every((v) => v === undefined || count(v)) &&
    Array.isArray(b.tiles) && b.tiles.length === b.size * b.size && b.tiles.every(tile) &&
    list(b.bonus, 60, tile) && list(b.events, 10, (e) => text(e?.title, 100) && text(e.text, 300)) &&
    (b.flipsOpen === undefined || b.flipsOpen === true) &&
    Array.isArray(b.teams) && b.teams.length <= 50 && b.teams.every((t: any) => text(t?.name, 50) && count(t.points) && (t.own === undefined || t.own === true) && (t.id === undefined || text(t.id, 50)));
}

// A short fingerprint of what our plugin keeps of its team (GET /plugin/key): it changes with every sync that changes it.
async function teamRev(t: TeamRow) {
  return sha1(JSON.stringify([t.starts, t.ends, t.items, t.skill, t.later, t.sources, t.big, t.finished, t.name, t.kc, t.events, t.board]));
}

// The first 8 bytes of a text's SHA-1, in hex
async function sha1(text: string) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text)));
  return [...hash.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Every boss's uniques (Bingo Wrapped's): our plugin sends a kill with one of them alone, never in a batch
const UNIQUES = [...new Set(Object.values(BOSS_UNIQUES).flat())];

// Kills in one post of our plugin (extra.kills): it batches a player's kills of one source for up to a minute, so the
// loot D1 writes once per batch, not per kill. Missing (a single kill, an older plugin) is 1.
const killsOf = (payload: any) => Math.min(100, Math.max(1, Math.floor(Number(payload?.extra?.kills)) || 1));

// A post of our plugin by one of the team's players during the bingo, or null. It is shaped like a Dink post, so
// dinkDrop reads it; the kill goes straight into this copy's tally ('loot', so a Dink post of the same kill by a
// player who still runs Dink counts once). big: worth the team's channel without a tile item.
// keptOnFail: what to do when the tally write fails; without it (a replay) the failure is thrown.
async function pluginKill(env: Env, team: TeamRow, payload: any, time: number, keptOnFail?: () => Promise<void>) {
  const d = dinkDrop(team, payload, time);
  if (!d.extra || !d.playing) return null;
  const rsn = String(payload.playerName);
  const n = killsOf(payload);
  // (self-hosted: no gp lists or dry streaks to keep, and no drop value tile that needs the tally)
  const counted = d.tally && !selfMode(env)
    ? await addTally(env, team, rsn, Math.round(d.value), sourceKey(lootSource(String(d.extra.source ?? ''))), time, 'loot', d.drop, n).catch(async (e) => {
        if (!keptOnFail) throw e;
        console.error('Tally write failed', team.board_id, rsn, d.value, e);
        await keptOnFail();
        return true;
      })
    : false;
  if (payload.type === 'PET' && !selfMode(env)) await addPet(env, team, rsn);
  // a batch's value is the sum of kills that were each under a value tile's floor (the plugin sends one over it alone),
  // and its stacks are summed: neither counts for a tile nor makes it a big drop
  const counts = n === 1 && (d.counts || (counted && d.boss));
  return { ...d, counts, big: n === 1 && (d.drop.some((i) => i.worth >= team.big) || ((d.pvp || counts) && d.value >= team.big)) };
}

// A Loot Logger kill by one of the team's players during the bingo, or null. counts: a tile counts its value
// ('pvp' is never a monster: that is Dink's).
function lootKill(team: TeamRow, payload: any, time = Date.now()) {
  const loot = lootLoggerPost(payload?.content);
  const now = wants(team, time);
  if (!loot?.rsn || !now.playing(loot.rsn)) return null;
  const value = killValue(loot.items);
  const source = sourceKey(lootSource(loot.source)); // as Dink's kills are kept, so one kill both post counts once
  const counts = source !== 'pvp' && now.sources[source] !== undefined && value >= now.sources[source];
  return { loot: { ...loot, rsn: loot.rsn }, value, source, counts };
}

// Adds a kill to the player's tally, unless the other plugin posted that kill a moment ago. Both post a kill whose
// loot lands on the floor; only Dink one whose loot goes straight into the inventory (Maggot King, Royal Titans,
// Araxxor: RuneLite's ServerNpcLoot, which Loot Logger does not listen to). The row keeps the player's last kill;
// one both posted becomes 'both', so a third post never matches it. true: it counted.
// ponytail: one last kill per player. Two kills of one boss within a minute, each posted by one plugin only,
// count once; a table of recent kills is the upgrade if that ever shows.
// The kill's items also count for Bingo Wrapped (killStats), and a boss or raid kill for its row in sources.
// n: kills in the post (our plugin's batch, killsOf), its loot summed over them; 1 for Dink and Loot Logger.
async function addTally(env: Env, team: TeamRow, rsn: string, value: number, source: string, time: number, via: 'dink' | 'loot', loot: LootPost['items'] = [], n = 1) {
  const twice = `last_via = '${via === 'dink' ? 'loot' : 'dink'}' AND last_source = excluded.last_source AND abs(last_time - excluded.last_time) < 60000`;
  const add = (column: string) => `${column} = ${column} + CASE WHEN ${twice} THEN 0 ELSE excluded.${column} END`;
  const boss = BOSS_BY_SOURCE.get(source);
  const stats = killStats(loot, !!boss?.raid, BOSS_UNIQUES[source]);
  // a batch's stacks are summed over its kills: no one drop, so never a best drop
  if (n > 1) stats.best = null;
  // Dry streaks (Bingo Wrapped): per tile this source drops an item of (goal_rates, soughtRates), kills until one drops
  // (a flipped side only once the team flipped it, flips; none once the team finished the side, done)
  const { results: goals } = await env.DB.prepare(
    `SELECT goal, items FROM goal_rates g WHERE board_id = ? AND source = ? AND (goal NOT LIKE '%:flip'
     OR EXISTS (SELECT 1 FROM flips f WHERE f.board_id = g.board_id AND f.team_id = ? AND f.goal = g.goal AND f.since <= ?))
     AND NOT EXISTS (SELECT 1 FROM done x WHERE x.board_id = g.board_id AND x.team_id = ? AND x.goal = g.goal)`
  ).bind(team.board_id, source, team.team_id, time, team.team_id).all<{ goal: string; items: string }>();
  const names = new Set(loot.map((i) => i.name.trim().toLowerCase()));
  // (every right-hand side reads the row as it was, so best_item and best_source compare with the old best_gp)
  const better = `excluded.best_gp > coalesce(best_gp, 0)`;
  const [tally] = await env.DB.batch<{ last_via: string }>([
    env.DB.prepare(
      `INSERT INTO tally (board_id, team_id, rsn, gp, drops, coins, items, raids, uniques, best_gp, best_item, best_source, last_source, last_time, last_via)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (board_id, team_id, rsn) DO UPDATE SET
         ${['gp', 'drops', 'coins', 'items', 'raids', 'uniques'].map(add).join(', ')},
         best_item = CASE WHEN ${better} THEN excluded.best_item ELSE best_item END,
         best_source = CASE WHEN ${better} THEN excluded.best_source ELSE best_source END,
         best_gp = CASE WHEN ${better} THEN excluded.best_gp ELSE best_gp END,
         last_source = excluded.last_source, last_time = excluded.last_time, last_via = CASE WHEN ${twice} THEN 'both' ELSE excluded.last_via END
       RETURNING last_via`
    ).bind(
      team.board_id, team.team_id, rsnKey(rsn), value, n, stats.coins, stats.items, stats.raids * n, stats.uniques,
      stats.best?.gp ?? null, stats.best?.item ?? null, stats.best ? source : null, source, time, via
    ),
    // the same kill for its boss's row, unless the upsert above found it posted already (its row says 'both')
    ...(boss
      ? [
          env.DB.prepare(
            `INSERT INTO sources (board_id, team_id, source, kills, gp) SELECT ?, ?, ?, ?, ?
             WHERE (SELECT last_via FROM tally WHERE board_id = ? AND team_id = ? AND rsn = ?) != 'both'
             ON CONFLICT (board_id, team_id, source) DO UPDATE SET kills = kills + excluded.kills, gp = gp + excluded.gp`
          ).bind(team.board_id, team.team_id, source, n, value, team.board_id, team.team_id, rsnKey(rsn)),
        ]
      : []),
    // each tile's dry streak, on the same rule: one of its items ends it (longest counts that kill), else it runs on
    // (n kills on: a batch never holds a tile's item)
    ...goals.map((g) => {
      const got = (JSON.parse(g.items) as string[]).some((i) => names.has(i)) ? 1 : 0;
      return env.DB.prepare(
        `INSERT INTO streaks (board_id, team_id, rsn, source, goal, since, longest) SELECT ?, ?, ?, ?, ?, ?, ?
         WHERE (SELECT last_via FROM tally WHERE board_id = ? AND team_id = ? AND rsn = ?) != 'both'
         ON CONFLICT (board_id, team_id, rsn, source, goal) DO UPDATE SET
           longest = CASE WHEN ? THEN max(longest, since + 1) ELSE longest END,
           since = CASE WHEN ? THEN 0 ELSE since + excluded.since END`
      ).bind(team.board_id, team.team_id, rsnKey(rsn), source, g.goal, got ? 0 : n, got, team.board_id, team.team_id, rsnKey(rsn), got, got);
    }),
    // every item for the custom numbers (loot_items), on the same rule
    ...[...stacks(loot)].map(([item, { name, qty }]) =>
      env.DB.prepare(
        `INSERT INTO loot_items (board_id, team_id, rsn, source, item, name, qty) SELECT ?, ?, ?, ?, ?, ?, ?
         WHERE (SELECT last_via FROM tally WHERE board_id = ? AND team_id = ? AND rsn = ?) != 'both'
         ON CONFLICT (board_id, team_id, rsn, source, item) DO UPDATE SET qty = qty + excluded.qty`
      ).bind(team.board_id, team.team_id, rsnKey(rsn), source, item, name, qty, team.board_id, team.team_id, rsnKey(rsn))
    ),
  ]);
  return tally.results[0]?.last_via !== 'both';
}

type DryRow = { board_id: number; team_id: string; rsn: string; source: string; goal: string; since: number; longest: number; rate: number | null; items: string; title: string; done?: number };

// The dry streaks /dry hands out, per board, team and list (Bingo Wrapped switches between teams): the 10 driest
// from half their rate on (kc x rate >= 0.5) at a boss (bosses), at anything else (misc: a slayer monster, a clue casket),
// the 10 longest without a rate (raids: a raid or the Colosseum), and per team (teams). One row per player, source and tile. kc: the longest streak, or the one still running
// (still) when that is longer; never still once the team finished the tile (done). title and items: the tile's, the items of it the source drops.
export function driest(rows: DryRow[]) {
  type Out = { board_id: number; team_id: string; rsn: string; source: string; title: string; kc: number; still: boolean; rate: number | null; items: string[]; list: 'bosses' | 'misc' | 'raids' | 'teams' };
  const out: Out[] = [];
  // from half the rate on (user, 2026-10-30: "see things close to the droprate too")
  const close = (r: Out) => !!r.rate && r.kc * r.rate >= 0.5;
  const byX = (a: Out, b: Out) => b.kc * b.rate! - a.kc * a.rate!;
  for (const key of new Set(rows.map((r) => `${r.board_id}:${r.team_id}`))) {
    const mine = rows.filter((r) => `${r.board_id}:${r.team_id}` === key && r.items);
    const all = mine.map((r): Out => ({
      board_id: r.board_id, team_id: r.team_id, rsn: r.rsn, source: r.source, title: r.title, kc: Math.max(r.longest, r.since), still: !r.done && r.since > r.longest,
      rate: r.rate, items: JSON.parse(r.items) as string[], list: !r.rate ? 'raids' : BOSS_BY_SOURCE.has(r.source) ? 'bosses' : 'misc',
    }));
    const rated = all.filter(close).sort(byX);
    const runs = all.filter((r) => !r.rate && r.kc > 0).sort((a, b) => b.kc - a.kc);
    // the team's (user, 2026-10-30): per tile its players' kills added up, each source against its own rate; no raids
    // (no rate). A tile with more sources (opulent + martial salvage) is one row: source "a + b" (driest first), kc
    // the sum, rate the one that gives the summed x. rsn '' marks it.
    const team = new Map<string, Map<string, Out>>();
    all.forEach((r, i) => {
      if (!r.rate) return;
      const per = team.get(mine[i].goal) ?? team.set(mine[i].goal, new Map()).get(mine[i].goal)!;
      const t = per.get(r.source) ?? per.set(r.source, { ...r, rsn: '', kc: 0, still: false, list: 'teams' }).get(r.source)!;
      t.kc += r.kc;
    });
    const teams = [...team.values()].map((per) => {
      const parts = [...per.values()].sort(byX);
      const kc = parts.reduce((n, p) => n + p.kc, 0);
      const x = parts.reduce((n, p) => n + p.kc * p.rate!, 0);
      return { ...parts[0], source: parts.map((p) => p.source).join(' + '), kc, rate: parts[1] && kc ? x / kc : parts[0].rate, items: [...new Set(parts.flatMap((p) => p.items))] };
    }).filter(close).sort(byX);
    out.push(...rated.filter((r) => r.list === 'bosses').slice(0, 10), ...rated.filter((r) => r.list === 'misc').slice(0, 10), ...runs.slice(0, 10), ...teams.slice(0, 10));
  }
  return out;
}

// A raid or the Colosseum: a chest that pays out by points or by how far the run got, so no one chance per kill
const perRun = (source: string) => !!BOSS_BY_SOURCE.get(source)?.raid || source === 'fortis colosseum';
// Drops that only happen on a slayer master's task or in one place, which the wiki lists for every monster all the
// same and Loot Logger cannot tell apart: Konar's and Krystilia's keys (a tile with one turned Zulrah's 1/3,000 jar
// streak into a 1/49 key streak), and the Catacombs of Kourend's totem pieces and shards (an Abyssal demon in the
// Slayer Tower never drops one). They only count from a source that is always there: item -> that source, or none.
const ONLY_FROM: Record<string, string> = {
  'brimstone key': '', "larran's key": '',
  'dark totem base': 'skotizo', 'dark totem middle': 'skotizo', 'dark totem top': 'skotizo', 'ancient shard': 'skotizo',
};
// A clue casket's rarities are per reward roll; a casket rolls 1-3 times (beginner) up to 5-7 (master): the average.
const CASKET_ROLLS: Record<string, number> = { beginner: 2, easy: 3, medium: 4, hard: 5, elite: 5, master: 6 };
const VESTIGES = ['bellator vestige', 'magus vestige', 'ultor vestige', 'venator vestige'];
const rollsOf = (source: string) => CASKET_ROLLS[source.match(/^clue scroll \((\w+)\)$/)?.[1] ?? ''] ?? 1;

// Bingo Wrapped's dry streaks go per tile (the user, 2026-10-26/27: a Holy sandals tile counts how dry you are on
// those, not clue drops in general; Zulrah for the Jar of swamp is 1/3,000, not its 1/118 for any unique). Per tile and
// source: the tile's items the source drops 1 in 50 or rarer, with the chance per kill of any of them (each rarity
// times its rolls), from the OSRS Wiki's drop lines. An item a
// page lists twice counts its lower line (a medium casket lists each god page again for its Entrana rewards). A source of
// two pages takes its best page: the Royal Titans (you loot one titan, the one with your item) and a monster's other
// form ("Imp (Port Sarim)"). A raid or the Colosseum: its tile items among its uniques (a raid's purples), no rate. A source an earlier
// sync found stays, so a tile changed mid-bingo keeps its streaks.
// The rates are the board's; which team plays a flipped side is in flips (sync).
// ponytail: a monster's wiki page must be its loot source name ("Lizardman shaman"); one RuneLite names otherwise
// gets no streak.
async function soughtRates(env: Env, boardId: number, goals: DryGoal[]) {
  const wanted = new Set(goals.flatMap((g) => g.items));
  const items = [...new Set([...wanted, ...(wanted.has('gold ring') ? VESTIGES : [])])];
  // per source, per page, each item's chance
  const found = new Map<string, Map<string, Map<string, number>>>();
  for (let i = 0; i < items.length; i += 50) {
    const or = items
      .slice(i, i + 50)
      .map((item) => `{'item_name','${item.replaceAll('\\', '').replaceAll("'", "\\'")}'}`)
      .join(',');
    const query = `bucket('dropsline').select('page_name','item_name','drop_json','rare_drop_table').where(bucket.Or(${or})).limit(5000).run()`;
    const r = await fetch(`${env.WIKI_URL}/api.php?action=bucket&format=json&query=${encodeURIComponent(query)}`, {
      headers: { 'User-Agent': 'Cabbingo bingo dry streaks' },
    });
    if (!r.ok) throw new Error(`The wiki answered ${r.status}`);
    const rows = ((await r.json<{ bucket?: any[] }>()).bucket ?? []) as { page_name?: string; item_name?: string; drop_json?: string; rare_drop_table?: unknown }[];
    for (const row of rows) {
      if (!row.page_name || !row.item_name || row.rare_drop_table !== undefined) continue; // (the shared rare drop table)
      const page = row.page_name.toLowerCase();
      const source = SOURCE_BY_PAGE.get(page) ?? sourceKey(row.page_name.replace(/\s*\(.*\)$/, ''));
      const only = ONLY_FROM[row.item_name.toLowerCase()];
      if (only !== undefined && only !== source) continue;
      if (perRun(source)) continue;
      let drop: any;
      try {
        drop = JSON.parse(row.drop_json ?? '{}');
      } catch {
        continue;
      }
      const m = String(drop.Rarity ?? '').replace(/,/g, '').match(/^([\d.]+)\/([\d.]+)$/);
      const chance = m ? Number(m[1]) / Number(m[2]) : 0;
      if (!(chance > 0 && chance <= 1 / 50)) continue;
      const item = row.item_name.toLowerCase();
      const rolls = Number(drop.Rolls) || 1;
      const pages = found.get(source) ?? new Map<string, Map<string, number>>();
      const lines = pages.get(page) ?? new Map<string, number>();
      lines.set(item, Math.min(lines.get(item) ?? Infinity, chance * rolls));
      // DT2 bosses: one hidden roll drops a gold ring, then two, then the vestige (the wiki's vestige note), so a tile
      // that counts gold rings gets them there at twice the vestige's chance (user, 2026-10-30)
      if (VESTIGES.includes(item) && wanted.has('gold ring')) lines.set('gold ring', Math.min(lines.get('gold ring') ?? Infinity, 2 * chance * rolls));
      pages.set(page, lines);
      found.set(source, pages);
    }
  }
  // per tile and source: its items there, and the chance of one of them (null: a raid or the Colosseum, per run)
  const rows: { source: string; goal: DryGoal; items: string[]; rate: number | null }[] = [];
  for (const goal of goals) {
    for (const [source, uniques] of Object.entries(BOSS_UNIQUES)) {
      // a raid's purples only: not the onyx Tekton drops in Chambers of Xeric (user, 2026-10-29)
      const sought = perRun(source) ? goal.items.filter((i) => uniques.includes(i) && !BOSS_UNIQUES.tekton.includes(i)) : [];
      if (sought.length) rows.push({ source, goal, items: sought, rate: null });
    }
    for (const [source, pages] of found) {
      const sought = goal.items.filter((i) => [...pages.values()].some((l) => l.has(i)));
      if (!sought.length) continue;
      const best = Math.max(...[...pages.values()].map((l) => sought.reduce((sum, i) => sum + (l.get(i) ?? 0), 0)));
      rows.push({ source, goal, items: sought, rate: best * rollsOf(source) });
    }
  }
  for (let i = 0; i < rows.length; i += 100)
    await env.DB.batch(
      rows.slice(i, i + 100).map((r) =>
        env.DB.prepare(
          `INSERT INTO goal_rates (board_id, source, goal, title, items, rate) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (board_id, source, goal) DO UPDATE SET title = excluded.title, items = excluded.items, rate = excluded.rate`
        ).bind(boardId, r.source, r.goal.id, r.goal.title, JSON.stringify(r.items), r.rate)
      )
    );
}

// A kill's items by lower case name, the stacks of one item added up (a post can list an item twice).
function stacks(loot: LootPost['items']) {
  const all = new Map<string, { name: string; qty: number }>();
  for (const i of loot) {
    const key = i.name.trim().toLowerCase();
    if (!key || !(i.quantity > 0)) continue;
    all.set(key, { name: all.get(key)?.name ?? i.name.trim(), qty: (all.get(key)?.qty ?? 0) + i.quantity });
  }
  return all;
}

// The team a post is for, and how long the post is. Both plugins send a Content-Length. When this worker's
// database fails (a daily limit, an outage) the post is only sent on (forwardOnly).
async function teamOf(req: Request, env: Env, key: string, loot: boolean, plugin = false): Promise<{ team: TeamRow; length: number } | Response> {
  const length = Number(req.headers.get('Content-Length'));
  if (!req.body || !(length > 0)) return json({ error: 'Content-Length is required' }, 411);
  if (length > MAX_UPLOAD) return json({ error: 'Too large' }, 413);
  let team: TeamRow | null;
  try {
    team = await env.DB.prepare('SELECT * FROM teams WHERE key = ?').bind(key).first<TeamRow>();
  } catch (e) {
    return forwardOnly(req, env, key, loot, length, e, plugin);
  }
  if (!team) return json({ error: 'Not found' }, 404);
  return { team, length };
}

// A team's webhooks as the main worker has them, by key; null for a key it does not know. Kept for the isolate's
// life, so a long outage asks the main worker once per team, not once per kill.
const hooks = new Map<string, { webhook: string; logWebhook: string | null } | null>();

// Without this worker's database a post still reaches the team's Discord, untouched, as a record of what came
// in: a Dink post to the team's channel, a Loot Logger kill to its second one. It is not filtered here; it is
// kept at the backup copy, which hands it back to be counted once the database works again (/replay). The
// webhooks come from the main worker's own copy.
// A post of our plugin goes to the second channel (the team's own when it has none): which one it belongs in is
// only known from the database.
async function forwardOnly(req: Request, env: Env, key: string, loot: boolean, length: number, error: unknown, plugin = false): Promise<Response> {
  console.error('Database failed, the post is sent on and kept', error);
  if (!hooks.has(key)) {
    const r = await fetch(`${env.MAIN_URL}/dink/webhooks/${key}`, { headers: { Authorization: `Bearer ${env.DINK_SECRET}` } }).catch(() => null);
    if (r?.ok || r?.status === 404) hooks.set(key, r.ok ? await r.json() : null);
  }
  const team = hooks.get(key); // undefined: the main worker did not answer either; the post is still kept
  if (team === null) return json({ error: 'Not found' }, 404);
  const target = team && (plugin ? team.logWebhook ?? team.webhook : loot ? team.logWebhook : team.webhook);
  const post = await open(req);
  let reply = new Response(null, { status: team ? 204 : 503 });
  let message: any = null;
  if (target) {
    const discord = await post.send(`${discordUrl(env, target)}?wait=true`, length);
    const answer = await discord.text();
    reply = new Response(answer, { status: discord.status, headers: { 'Content-Type': discord.headers.get('Content-Type') ?? 'application/json' } });
    if (discord.ok) {
      try {
        message = JSON.parse(answer);
      } catch {}
    }
  } else await post.skip();
  if (post.payload) await keep(env, { worker: plugin ? 'plugin' : loot ? 'loot' : 'dink', key, time: Date.now(), payload: post.payload, message, ...(plugin && { plugin: true as const }) });
  return reply;
}

// Off for the isolate's life once the backup copy is full or out of reach: the posts are in Discord either way.
let backupOff = false;

// Sends a post this copy could not count to the backup copy
async function keep(env: Env, post: Kept) {
  if (!env.BACKUP_URL || !env.BACKUP_SECRET || backupOff) return;
  const r = await fetch(`${env.BACKUP_URL}/failed`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.BACKUP_SECRET}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(post),
  }).catch(() => null);
  if (r?.ok) return;
  backupOff = true;
  console.error('The backup did not keep a post', r?.status, post.worker, post.key);
}

// Counts a kept post as it would have been counted when it came in. It is in Discord already: a Dink post in the
// team's channel, a kill in its second one.
async function replay(env: Env, team: TeamRow, post: Kept) {
  if (post.plugin) {
    const kill = await pluginKill(env, team, post.payload, post.time);
    if (kill && !post.tallyOnly && (kill.items.length || kill.counts))
      await report(env, team, post.payload, kill.items, kill.counts ? kill.value : undefined, kill.pvp, !!team.log_webhook, post.message);
    return;
  }
  if (post.worker === 'loot') {
    const kill = lootKill(team, post.payload, post.time);
    if (!kill) return;
    const { loot, value, source, counts } = kill;
    const counted = await addTally(env, team, loot.rsn, value, source, post.time, 'loot', loot.items);
    if (counts && counted && !post.tallyOnly) await report(env, team, { playerName: loot.rsn, extra: { source: loot.source } }, [], value, false, !!team.log_webhook, post.message);
    return;
  }
  const { extra, value, pvp, items, counts, playing } = await dinkKill(env, team, post.payload, post.time);
  if (extra && playing && (items.length || counts)) await report(env, team, post.payload, items, counts ? value : undefined, pvp, false, post.message);
}

// The backup copy's cron: up to 30 kept posts a minute per copy, oldest first, 10 to a request.
// ponytail: a post is deleted after its copy answers; if that delete fails, the next run counts it twice. A
// "sent" mark set before the request is the upgrade if that ever shows.
async function retryKept(env: Env) {
  for (const [worker, url] of [['dink', env.DINK_URL], ['loot', env.LOOT_URL], ['plugin', env.PLUGIN_URL]] as const) {
    if (!url || !env.BACKUP_SECRET) continue;
    for (let round = 0; round < 3; round++) {
      const { results } = await env.DB.prepare('SELECT id, data FROM failed_posts WHERE worker = ? ORDER BY id LIMIT 10')
        .bind(worker)
        .all<{ id: number; data: string }>();
      if (!results.length) break;
      const r = await fetch(`${url}/replay`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${env.BACKUP_SECRET}`, 'Content-Type': 'application/json' },
        body: `{"posts":[${results.map((k) => `{"id":${k.id},"post":${k.data}}`).join(',')}]}`,
      }).catch(() => null);
      if (!r?.ok) {
        console.error('Replay refused', worker, r?.status);
        break;
      }
      const { done } = await r.json<{ done: number[] }>();
      if (done.length) await env.DB.prepare(`DELETE FROM failed_posts WHERE id IN (${done.map(() => '?').join(',')})`).bind(...done).run();
      if (done.length < results.length) break;
    }
  }
}

// What a team's posts are checked against right now: the items and value sources of its open tiles (a tile of
// the day during its own day), and whether a name plays for it while the bingo runs.
function wants(team: TeamRow, now = Date.now()) {
  const later = (JSON.parse(team.later) as DinkTeam['later']).filter((l) => l.from <= now && now < l.to);
  const items = new Set<string>([...(JSON.parse(team.items) as string[]), ...later.flatMap((l) => l.items)].map(itemKey));
  const sources: Record<string, number> = JSON.parse(team.sources);
  for (const l of later) for (const [source, min] of Object.entries(l.sources)) sources[source] = Math.min(sources[source] ?? Infinity, min);
  const skill = new Set<string>([...(JSON.parse(team.skill) as NonNullable<DinkTeam['skill']>), ...later.flatMap((l) => l.skill ?? [])].flatMap((g) => g.items));
  const players = JSON.parse(team.players) as string[];
  const running = now >= team.starts && now <= team.ends;
  return { items, skill, sources, playing: (name: unknown) => running && players.includes(rsnKey(String(name ?? ''))) };
}

// (the local test stands in for discord.com)
const discordUrl = (env: Env, webhook: string) => (env.DISCORD_URL ? webhook.replace(/^https:\/\/[^/]+/, env.DISCORD_URL) : webhook);

// Tells the main worker about a drop to review. value: what the whole drop is worth, when its source is one a
// tile counts gp from. log: the screenshot is in the team's quiet channel, not its main one.
// If this fails the drop is in Discord but not in the review list; a captain can still enter it by hand.
// auto: the plugin's skilling counts, which the main worker counts without a captain where a Skilling tile takes them
async function report(env: Env, team: TeamRow, payload: any, items: { name: string; quantity: number }[], value: number | undefined, pvp: boolean, log: boolean, message: any, auto = false, ctx?: ExecutionContext) {
  // self-hosted (self.ts): the drop is kept here for the team's captain; no value tiles there
  if (selfMode(env)) {
    if (ctx) await selfReport(env, ctx, team.board_id, team.team_id, String(payload.playerName), items, payload.extra?.source, message, auto);
    return;
  }
  const reported = await fetch(`${env.MAIN_URL}/dink/submissions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.DINK_SECRET}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      boardId: team.board_id,
      teamId: team.team_id,
      rsn: String(payload.playerName),
      items,
      value,
      source: value !== undefined && pvp ? PVP : payload.extra?.source,
      pet: payload.extra?.petName, // the main worker leaves out a pet the bingo does not count
      log,
      messageId: message?.id,
      imageUrl: discordImageLink(message),
      auto,
    }),
  });
  if (!reported.ok) console.error('Main worker refused a drop', team.board_id, reported.status);
}

// Reads the Dink data out of a post's first bytes, so where the post goes can be decided before any of it is
// sent on. send streams the whole post to a webhook: reading an upload into memory costs about 2 ms of CPU per
// MB, and the free plan allows 10 ms a request; a screenshot is 1.5 to 2 MB. Streamed, the size does not matter.
async function open(req: Request): Promise<{ payload: any; send: (target: string, length: number) => Promise<Response>; skip: () => Promise<void> }> {
  const type = req.headers.get('Content-Type') ?? '';
  const boundary = type.match(/boundary=("?)([^";]+)\1/)?.[2];
  const reader = req.body!.getReader();
  const decoder = new TextDecoder();
  const read: Uint8Array[] = [];
  let head = '';
  let data: string | undefined;
  for (;;) {
    const { value, done } = await reader.read();
    if (value) {
      read.push(value);
      head += decoder.decode(value, { stream: true });
    }
    if (boundary) {
      // payload_json is the first part; it is complete once the next boundary has arrived
      const parts = head.split('--' + boundary);
      const i = parts.findIndex((part) => /name="payload_json"/.test(part));
      if (i >= 0 && i < parts.length - 1) data = parts[i].slice(parts[i].indexOf('\r\n\r\n') + 4).replace(/\r\n$/, '');
    } else if (done) data = head;
    if (data !== undefined || done || head.length > MAX_HEAD) break;
  }
  let payload: any = null;
  try {
    payload = JSON.parse(data ?? '');
  } catch {}
  return {
    payload,
    // The rest of the upload is read and thrown away. Answering before Dink has sent it all would cut the
    // connection under the upload, and Dink would see a failed post.
    // In big blocks: read as it arrives, a few KB at a time, a 1 MB screenshot cost 11 to 20 ms of CPU.
    async skip() {
      reader.releaseLock();
      const blocks = req.body!.getReader({ mode: 'byob' });
      let block = new Uint8Array(SKIP_BLOCK);
      for (;;) {
        const { value, done } = await blocks.readAtLeast(SKIP_BLOCK, block);
        if (done || !value) break;
        block = new Uint8Array(value.buffer); // a read hands its buffer back in the result
      }
    },
    async send(target, length) {
      const fixed = new FixedLengthStream(length); // keeps the Content-Length, so Discord gets the upload as Dink sent it
      const sent = fetch(target, { method: 'POST', headers: { 'Content-Type': type }, body: fixed.readable });
      // first the bytes already read, then the rest straight from Dink
      const writer = fixed.writable.getWriter();
      for (const chunk of read) await writer.write(chunk);
      writer.releaseLock();
      reader.releaseLock();
      const [discord] = await Promise.all([sent, req.body!.pipeTo(fixed.writable)]);
      return discord;
    },
  };
}

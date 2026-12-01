// What our plugin's copy of the Dink worker keeps of each team of a bingo (DinkTeam): its items, finished sides,
// popups and in-game board, worked out from the board and its progress. The main worker sends it (syncDink); a
// self-hosted plugin worker (drop-worker, SELF mode) works it out itself from the bingo it keeps. Keep it
// dependency-free: both workers import it.
import {
  Board, FiredEvent, Progress, SkillGoal, activeSide, sideDone, Team, Tile, TileSide, bigDrop, cleanGearRules, dayStart, diagonals, doneGoals, dropSide, emptyProgress, firedEffects,
  hasGearRules, kcGoals, lineBonus, pluginBoard, PluginMove, snakesAt, snakesBoard, rsnKey, sameName, skillGoals, skillOf, sourcesOf, teamItems, teamSkill, teamSources, tilesForItem, tilesForValue, totalPoints,
} from './bingo';
import { DinkTeam, DRY_GOALS_MAX, DryGoal } from './dink';
import { gameIcons } from './temple';

const HOUR = 3_600_000;

type Drop = { name: string; quantity: number };
export type WaitingSub = { team_id: string; items: string; value: number | null; source: string | null; created: number };

// Waiting for approval (2026-11-01): each team's progress with its drops that wait for a captain added, every item to
// the one tile it fits, as an approve without picks would. A drop that fits several tiles waits for the captain's pick
// and adds nothing here.
export function withWaiting(config: Pick<Board, 'tiles' | 'dailyTiles' | 'startDate' | 'flipDropsBefore'>, progress: Record<string, Record<string, Progress>>, subs: WaitingSub[]): Record<string, Record<string, Progress>> {
  const out: Record<string, Record<string, Progress>> = structuredClone(progress);
  for (const sub of subs) {
    const real = progress[sub.team_id] ?? {}, team = (out[sub.team_id] ??= {});
    const add = (tile: Tile, name: string, quantity: number) => {
      const side = dropSide(config, tile, real[tile.id], sub.created);
      const p = (team[tile.id] ??= emptyProgress());
      const obtained = side === tile ? p.front.obtained : (p.flip ??= { obtained: [] }).obtained;
      const entry = obtained.find((o) => o.name === name);
      if (entry) entry.obtained = (Number(entry.obtained) || 0) + quantity;
      else obtained.push({ name, obtained: quantity });
    };
    for (const item of JSON.parse(sub.items) as Drop[]) {
      const fits = tilesForItem(config, real, item.name, sub.created, sub.source);
      if (fits.length === 1) add(fits[0], dropSide(config, fits[0], real[fits[0].id], sub.created).items!.find((i) => sameName(i, item.name))!, item.quantity);
    }
    if (sub.value !== null) {
      const fits = tilesForValue(config, real, sub.source ?? '', sub.value, sub.created);
      if (fits.length === 1) add(fits[0].tile, fits[0].entry, sub.value);
    }
  }
  return out;
}

// A bingo as both workers keep it: the site's board with its teams (players by RuneScape name)
export type PluginConfig = Omit<Board, 'id' | 'ownerId' | 'teams' | 'editors' | 'invites'> & { teams: Pick<Team, 'id' | 'name' | 'players'>[] };
// a team's plugin URL key and its Discord channels
export type PluginLink = { key: string; team_id: string; webhook: string; log_webhook: string | null };

// Every linked team of a bingo as the plugin's copy keeps it. progress: with TempleOSRS tiles worked in already;
// waiting: the same with the drops that wait for a captain added (withWaiting); fired: the random events that went off.
// moves: snakes and ladders, each team's rolls (team id -> newest first, without undone ones); rollers: the players who
// may roll for each team (team id -> names).
export function pluginTeams(
  config: PluginConfig, end: number, progress: Record<string, Record<string, Progress>>, waiting: Record<string, Record<string, Progress>>,
  fired: FiredEvent[], links: PluginLink[], now = Date.now(), moves: Record<string, PluginMove[]> = {},
  rollers: Record<string, string[]> = {},
): DinkTeam[] {
  const teams: DinkTeam[] = [];
  const lower = (items: string[]) => items.map((i) => i.toLowerCase());
  // no marks, no Skilling screenshots to the team's channel (Board.skillShots)
  const shots = (goals: SkillGoal[]) => (config.skillShots ? goals : goals.map((g) => ({ ...g, marks: [] })));
  // A tile of the day counts drops during its own day only, and no sync runs when a day changes: the grid goes
  // in items and sources, every tile of the day that is not over yet in later, with its start and end.
  const grid = { ...config, dailyTiles: [] };
  // The random events with gear or inventory rules that have not ended, applied by hand or by themselves, for the
  // plugin's infobox. No sync runs when one starts or ends: each goes with its start and end, like later.
  // (only for a bingo on our plugin: with Dink + Loot Logger nothing is checked, Board.plugin)
  // (any fired event goes to the in-game board, pluginBoard)
  const ruled = [...(config.effects ?? []), ...firedEffects(config, fired)]
    .filter((e) => config.plugin && hasGearRules(e) && now < Date.parse(e.start) + e.hours * HOUR)
    .slice(0, 50);
  // Bingo Wrapped's dry streaks go per tile: each side that asks for items, whichever team plays it
  const goals: DryGoal[] = [...config.tiles, ...(config.dailyTiles ?? [])]
    .flatMap((t) => [{ id: t.id, side: t as TileSide }, ...('flip' in t && t.flip ? [{ id: `${t.id}:flip`, side: t.flip }] : [])])
    .filter(({ side }) => side.type === 'items' && side.items?.length)
    .map(({ id, side }) => ({ id, title: side.title.slice(0, 100), items: lower(side.items!).slice(0, 100) }))
    .slice(0, DRY_GOALS_MAX);
  const sides = [...config.tiles, ...(config.dailyTiles ?? [])] as Tile[];
  const n = config.size;
  // For our plugin's popups and chat line: each finished side with its points (a flipped side: the tile's double)
  // and description, and each row, column and diagonal whose bonus counts. A line's id is row:i, col:i or diag:i.
  const finishedOf = (p: Record<string, Progress>) => [
    ...doneGoals(sides, p).map((id) => {
      const tile = sides.find((t) => t.id === id.replace(/:flip$/, ''))!;
      const flip = id.endsWith(':flip');
      const side: TileSide = flip ? tile.flip! : tile;
      return { id, title: side.title.slice(0, 100), points: flip ? tile.points * 2 : tile.points, ...(side.description && { description: side.description.slice(0, 300) }) };
    }),
    // snakes and ladders has no rows, columns or diagonals; the team on End: "Snakes and ladders finished!"
    ...(config.mode === 'snakes' && snakesAt(config, p).square > config.tiles.length ? [{ id: 'snakes', title: 'Snakes and ladders', points: 0 }] : []),
    ...(config.mode === 'snakes' ? [] : [
      ...Array.from({ length: n }, (_, i) => [
        { id: `row:${i}`, title: `Row ${i + 1}`, points: lineBonus(config, config.tiles.slice(i * n, i * n + n), p, config.rowBonus) },
        { id: `col:${i}`, title: `Column ${i + 1}`, points: lineBonus(config, config.tiles.filter((_, j) => j % n === i), p, config.columnBonus) },
      ]).flat(),
      // and each diagonal (diag:0 from the top left, diag:1 from the top right) when the bingo has a diagonal bonus
      ...diagonals(config).map((line, i) => ({ id: `diag:${i}`, title: i ? 'Diagonal from the top right' : 'Diagonal from the top left', points: lineBonus(config, line, p, config.diagonalBonus ?? 0) })),
    ]).filter((l) => l.points > 0),
    // every grid tile done: the plugin shows "Bingo finished!" with the team's total in place of the line popups
    // (user, 2026-11-15). Not for snakes and ladders, which has no grid to fill.
    ...(config.mode !== 'snakes' && config.tiles.every((t) => { const side = activeSide(t, p[t.id]); return sideDone(side, side === t ? p[t.id]?.front : p[t.id]?.flip); })
      ? [{ id: 'bingo', title: 'Bingo', points: Math.round(totalPoints(config, p)) }]
      : []),
  ];
  for (const d of links) {
    const team = config.teams.find((t) => t.id === d.team_id);
    if (!team) continue; // the team was removed from the board
    const done = doneGoals(sides, progress[d.team_id] ?? {});
    teams.push({
      key: d.key,
      teamId: d.team_id,
      webhook: d.webhook,
      start: Date.parse(config.startDate),
      end,
      players: team.players.map(rsnKey),
      items: lower(teamItems(grid, progress[d.team_id] ?? {})),
      skill: shots(teamSkill(grid, progress[d.team_id] ?? {})),
      sources: teamSources(grid, progress[d.team_id] ?? {}),
      later: (config.dailyTiles ?? [])
        .filter((t) => now < dayStart(config, t.day + 1))
        .map((t) => ({
          from: dayStart(config, t.day),
          to: dayStart(config, t.day + 1),
          items: lower(t.type === 'items' && !skillOf(t) ? t.items ?? [] : []),
          sources: sourcesOf([t]),
          skill: shots(skillGoals([{ side: t }])),
        }))
        .filter((l) => l.items.length || Object.keys(l.sources).length || l.skill.length),
      big: bigDrop(config),
      logWebhook: d.log_webhook ?? undefined,
      goals,
      flips: Object.fromEntries(
        Object.entries(progress[d.team_id] ?? {}).filter(([, p]) => p.flipped).map(([tileId, p]) => [`${tileId}:flip`, p.flippedAt ?? 0])
      ),
      done,
      kc: config.plugin ? kcGoals(config, progress[d.team_id] ?? {}).map((g) => (config.kcShots === false ? { ...g, marks: [] } : g)) : [],
      events: ruled
        .filter((e) => e.teamId === d.team_id)
        .map((e) => ({ title: (e.title || e.text).slice(0, 100), ...(e.icon && { icon: e.icon }), from: Date.parse(e.start), to: Date.parse(e.start) + e.hours * HOUR, ...cleanGearRules(e) })),
      name: config.title.slice(0, 100),
      finished: [...finishedOf(progress[d.team_id] ?? {}), ...finishedOf(waiting[d.team_id] ?? {}).map((f) => ({ ...f, wait: true as const }))]
        .filter((f, i, all) => all.findIndex((g) => g.id === f.id) === i),
      // the plugin's in-game board; snakes and ladders: the team's square and rolls
      board: gameIcons(config.mode === 'snakes' ? snakesBoard(config, progress, waiting, d.team_id, moves[d.team_id] ?? [], now, rollers[d.team_id]) : pluginBoard(config, progress, waiting, d.team_id, fired, now)),
    });
  }
  return teams;
}

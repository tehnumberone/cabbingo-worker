// Shared by the Angular app and the Cloudflare worker (worker/src/index.ts). Keep it dependency-free.

export interface TileSide {
  title: string;
  description?: string;
  // items: sum of obtained >= amount; custom: manually ticked;
  // temple: what the team's players gained in the board's TempleOSRS competition, summed, >= amount (EXP, boss kills)
  // value: the gp the team's approved drops from one source are worth, summed, >= amount
  // kc: kills of one monster the Cabbingo plugin saw, each under the side's rules (food), >= amount (2026-11-06)
  type: 'items' | 'custom' | 'temple' | 'value' | 'kc';
  amount: number;
  criteria?: string; // free text for custom tiles
  templeSkill?: number; // temple tiles: which skill or boss counts, as TempleOSRS numbers them (TEMPLE_SKILLS in models/temple.ts)
  valueFrom?: string; // value tiles: what the drops come from, as RuneLite's loot tracker names it ("Doom of Mokhaiotl"), or PVP
  valueItems?: string[]; // value tiles: the source's drop table. Dink posts a drop that holds one of these whatever it is worth
  killsFrom?: string; // kc tiles: the monster, as RuneLite's loot tracker names its loot ("Vorkath")
  food?: FoodRule; // kc tiles: what the player may carry or eat during a kill; missing = any food
  potions?: FoodRule; // kc tiles: the same for potions (anything with "Drink"); missing = any potion
  gear?: GearRules['gear']; // kc tiles: what each gear slot may hold during a kill; a slot not named = anything
  carry?: CarryRule; // kc tiles: what the inventory must or must not hold during a kill
  maxValue?: number; // kc tiles: what the gear worn during a kill may be worth at most, in gp (GearRules)
  items?: string[]; // items tile: progress is tracked per item name; empty = one "Obtained" count
  need?: Record<string, number>; // counted per item: each item's own number; amount is then their sum
  // "this or that": done when any one option is met, and an option needs every one of its groups.
  // items is then every item an option names, and amount the smallest option's total.
  options?: ItemGroup[][];
  // items tiles: a Dink drop counts only when it comes from one of these sources (fromSource); unset = any source
  itemsFrom?: string[];
  rules: string[];
  tileImg: string;
  bossSrc: string;
  wiki?: string; // a link to the side's OSRS Wiki page set by hand; without it the panel links the boss it knows (wikiLink)
}

// A wiki link a tile may carry: a page of the OSRS Wiki, always https ("oldschool.runescape.wiki/w/Zulrah" works too).
// '' for a link anywhere else, so a tile never links out of the game's own wiki.
export function wikiUrl(link?: string): string {
  const raw = typeof link === 'string' ? link.trim() : '';
  if (!raw || raw.length > 300) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw);
    return u.hostname === 'oldschool.runescape.wiki' ? 'https://oldschool.runescape.wiki' + u.pathname + u.search + u.hash : '';
  } catch {
    return '';
  }
}

// A kill count tile's food rule, checked by the plugin on every kill: the backpack at the kill and anything eaten
// since the last one. only: no food but these; not: none of these; none: no food at all (anything with "Eat").
export interface FoodRule {
  mode: 'only' | 'not' | 'none';
  items: string[];
}
export const FOOD_MODES: FoodRule['mode'][] = ['only', 'not', 'none'];

// Gear and inventory rules (the gear rules prototype, user 2026-11-07). A kill count side has them for its kills: the
// plugin checks everything worn and carried during each kill. A random event has them for as long as it runs: the
// plugin shows an infobox while the player breaks one ("Random event: no hat allowed").
// A slot: empty = nothing in it; nostats = an item without combat stats; only = one of these; not = none of these.
// The game's equipment screen plus Dizana's quiver's own ammo slot (prototype v3, user 2026-11-11). maxValue: what
// everything worn may be worth at most, in gp, by RuneLite's prices (untradeables 0, ammo by its whole stack).
export const GEAR_SLOTS = ['head', 'quiver', 'cape', 'neck', 'ammo', 'weapon', 'body', 'shield', 'legs', 'hands', 'feet', 'ring'] as const;
export type GearSlot = (typeof GEAR_SLOTS)[number];
export const SLOT_NAMES: Record<GearSlot, { label: string; noun: string }> = {
  head: { label: 'Head', noun: 'hat' }, quiver: { label: 'Quiver', noun: 'quiver ammo' }, cape: { label: 'Cape', noun: 'cape' }, neck: { label: 'Neck', noun: 'amulet' },
  ammo: { label: 'Ammo', noun: 'ammo' }, weapon: { label: 'Weapon', noun: 'weapon' }, body: { label: 'Body', noun: 'body armour' },
  shield: { label: 'Shield', noun: 'shield' }, legs: { label: 'Legs', noun: 'leg armour' }, hands: { label: 'Hands', noun: 'gloves' },
  feet: { label: 'Feet', noun: 'boots' }, ring: { label: 'Ring', noun: 'ring' },
};
export interface SlotRule {
  mode: 'empty' | 'nostats' | 'only' | 'not';
  items: string[];
}
// one = at least one of these; all = every one of these; not = none of these
export interface CarryRule {
  mode: 'one' | 'all' | 'not';
  items: string[];
}
export interface GearRules {
  gear?: Partial<Record<GearSlot, SlotRule>>;
  carry?: CarryRule;
  maxValue?: number;
}
export const MAX_GEAR_VALUE = 1e13;
export const hasGearRules = (r: GearRules) => !!(r.gear || r.carry || r.maxValue);
const listText = (items: string[], word: string) => (items.length < 2 ? items.join('') : items.slice(0, -1).join(', ') + ` ${word} ` + items[items.length - 1]);
// One line per rule, as the board shows them; the plugin words its warnings the same way (KillRules.java).
export function gearLines(r: GearRules): string[] {
  const lines = GEAR_SLOTS.flatMap((k) => {
    const s = r.gear?.[k];
    if (!s) return [];
    if (s.mode === 'empty') return [`No ${SLOT_NAMES[k].noun} allowed`];
    if (s.mode === 'nostats') return [`${SLOT_NAMES[k].label}: an item without stats`];
    return [s.mode === 'only' ? `${SLOT_NAMES[k].label}: only ${listText(s.items, 'or')}` : `No ${listText(s.items, 'or')} allowed`];
  });
  const c = r.carry;
  if (c) lines.push(c.mode === 'not' ? `No ${listText(c.items, 'or')} in the inventory` : `Carry ${listText(c.items, c.mode === 'one' ? 'or' : 'and')}`);
  if (r.maxValue) lines.push(`Gear worth at most ${r.maxValue.toLocaleString('en-US')} gp`);
  return lines;
}
const nameList = (v: unknown) => Array.isArray(v) && v.length > 0 && v.length <= 50 && v.every((i) => typeof i === 'string' && !!i.trim() && i.length <= 200);
export const gearRulesOk = (r: GearRules) =>
  (r.gear === undefined ||
    (typeof r.gear === 'object' && r.gear !== null &&
      Object.entries(r.gear).every(([k, s]) => (GEAR_SLOTS as readonly string[]).includes(k) && ['empty', 'nostats', 'only', 'not'].includes(s?.mode) && (s.mode === 'empty' || s.mode === 'nostats' ? Array.isArray(s.items) && !s.items.length : nameList(s.items))))) &&
  (r.carry === undefined || (['one', 'all', 'not'].includes(r.carry?.mode) && nameList(r.carry.items))) &&
  (r.maxValue === undefined || (Number.isInteger(r.maxValue) && r.maxValue >= 1 && r.maxValue <= MAX_GEAR_VALUE));
// What a stored board keeps of them (validateBoard checked them): no empty gear object
export function cleanGearRules(r: GearRules): GearRules {
  const gear = r.gear && Object.keys(r.gear).length ? Object.fromEntries(Object.entries(r.gear).map(([k, s]) => [k, { mode: s!.mode, items: s!.items.map((i) => i.trim()) }])) : undefined;
  return { ...(gear && { gear }), ...(r.carry && { carry: { mode: r.carry.mode, items: r.carry.items.map((i) => i.trim()) } }), ...(r.maxValue && { maxValue: r.maxValue }) };
}

// The kill count sides a team can still add to, for the plugin: id is the tile's id (':flip' for its flipped side),
// left how many kills are still needed. A tile of the day counts on its own day only (kcTile).
export interface KcGoal {
  id: string;
  title: string;
  source: string;
  left: number;
  food?: FoodRule;
  potions?: FoodRule;
  // a tile of the day: the plugin counts kills for it only from..to (its day). No sync runs when a day changes, so
  // the list carries every tile of the day that is not over yet, like syncDink's later (2026-11-07).
  from?: number;
  to?: number;
  // the kills still to go at which the plugin sends at once with a screenshot, the tile's proof (kcMarks)
  marks?: number[];
  gear?: GearRules['gear'];
  carry?: CarryRule;
}
// A kill count tile's screenshots: every kill on a tile of 1 to 5 kills, else at 25, 50, 75 and 100% (user, 2026-11-07)
export const kcMarks = (amount: number, left: number): number[] =>
  amount <= 5 ? Array.from({ length: Math.max(0, left) }, (_, i) => i) : skillMarks(amount, left);
export function kcGoals(board: Pick<Board, 'tiles' | 'dailyTiles' | 'startDate' | 'mode'>, progress: Record<string, Progress>, now = Date.now()): KcGoal[] {
  // snakes and ladders: the square the team stands on only
  const tiles = board.mode === 'snakes' ? [snakesTile(board, progress)].filter((t) => !!t) : [...board.tiles, ...((board.dailyTiles ?? []).filter((t) => now < dayStart(board, t.day + 1)) as Tile[])];
  return tiles.flatMap((t) => {
    const p = progress[t.id];
    const side = p?.flipped && t.flip ? t.flip : t;
    const sp = side === t ? p?.front : p?.flip;
    if (sideDone(side, sp)) return [];
    const id = side === t ? t.id : `${t.id}:flip`;
    const day = (t as Tile & Partial<DailyTile>).day;
    const when = day === undefined ? {} : { from: dayStart(board, day), to: dayStart(board, day + 1) };
    return killGoals(side).flatMap((g) => {
      const left = g.amount - (Number(sp?.obtained.find((o) => o.name === g.entry)?.obtained) || 0);
      if (left <= 0) return []; // an "and" option whose kills are in
      // a goal per loot name of the boss, all with one id: the plugin adds kills up per id
      return (bossLoot(g.from)?.game ?? [g.from]).map((source) => ({ id: g.entry === TOTAL_ENTRY ? id : `${id}#${g.from}`, title: side.title.slice(0, 100), source, left, marks: kcMarks(g.amount, left), ...(side.food && { food: side.food }), ...(side.potions && { potions: side.potions }), ...cleanGearRules(side), ...when }));
    });
  });
}

// The tile a kill count goal's id names (a side's id, with #source for one of its options): a grid tile, or a tile of the day while its day runs. undefined: none.
export function kcTile(board: Pick<Board, 'tiles' | 'dailyTiles' | 'startDate'>, id: string, now = Date.now()): Tile | DailyTile | undefined {
  const tileId = id.replace(/#.*$/, '').replace(/:flip$/, '');
  return board.tiles.find((t) => t.id === tileId) ?? board.dailyTiles?.find((t) => t.id === tileId && dayStart(board, t.day) <= now && now < dayStart(board, t.day + 1));
}

// "No food", "Not Cooked karambwan", "Only Shark or Anglerfish": a food rule in one line
export function foodText(rule?: FoodRule, any = 'Any food', none = 'No food'): string {
  if (!rule) return any;
  if (rule.mode === 'none') return none;
  return (rule.mode === 'only' ? 'Only ' : 'Not ') + rule.items.join(' or ');
}

// Of any, "2 of these items": any mix of the items counts, up to count.
// Of each (need is set): every item needs its own number, and count is not used.
// TempleOSRS (templeSkill is set): count of that skill or boss, gained in the board's competition; no items.
// With it a tile can be "a Voidwaker blade or 500 Venenatis kills": two options, one of each kind.
// Drop value (valueFrom is set): count gp in drops from that source; no items, valueItems is its drop table.
// Kills (killsFrom is set): count kills the Cabbingo plugin saw of that source; no items (2026-11-28).
export interface ItemGroup {
  count: number;
  items: string[];
  need?: Record<string, number>;
  templeSkill?: number;
  valueFrom?: string;
  valueItems?: string[];
  killsFrom?: string;
}

// Loot from other players. Dink has no drop table to post it by, only its minimum value, so a PvP goal is one
// loot key or kill worth the goal: loot worth less than the goal minus this slack is not a drop to review.
// The slack is for Dink pricing the loot a little lower than the game does.
export const PVP = 'PvP';
export const PVP_SLACK = 100_000;
// An item name that stands for any pet: Dink's pet notifier counts every pet as this one, so "2 pets" is a
// tile that tracks it and nobody lists every pet. A pet on the board's petsExcluded does not count as it.
export const ANY_PET = 'Pet';
// A drop this big goes to the team's Discord channel whatever tile it is for, and it is Dink's minimum value.
export const BIG_DROP = 1_000_000;
// What a bingo calls a big drop: its owner's number (Board.dropMin), else BIG_DROP.
export const bigDrop = (board: { dropMin?: number }): number => board.dropMin ?? BIG_DROP;
// A value side keeps its gp where a tile without tracked items keeps its one count, so a captain can correct it by hand.
export const TOTAL_ENTRY = 'Obtained';
// A value group's gp travels with the side's other counts, under this name.
export const valueEntry = (from: string) => `Drop value:${from}`;
// Sources compare without case, like item names; PVP becomes 'pvp'.
export const sourceKey = (from: string) => from.trim().toLowerCase();

// Bosses whose loot RuneLite's loot tracker names after someone else. boss: as the tile editor lists it; game: the
// loot tracker's names, all the plugin ever sees; also: Dink's own name for it.
const BOSS_LOOT: readonly { boss: string; game: readonly string[]; also?: readonly string[] }[] = [
  { boss: 'Grotesque Guardians', game: ['Dusk'] },
  { boss: 'The Royal Titans', game: ['Branda the Fire Queen', 'Eldric the Ice King'] },
  { boss: 'The Gauntlet', game: ['Crystalline Hunllef'] },
  { boss: 'The Corrupted Gauntlet', game: ['Corrupted Hunllef'], also: ['Corrupted Gauntlet'] },
  { boss: 'Hueycoatl', game: ['The Hueycoatl'] },
];
const hasName = (names: readonly string[], name: string) => names.some((n) => sourceKey(n) === sourceKey(name));
// The boss a tile names, when its loot comes under another name.
const bossLoot = (from: string) => BOSS_LOOT.find((b) => hasName([b.boss, ...(b.also ?? [])], from));
// Every name a tile can have for a drop's source: its own and its boss's.
const sourceNames = (source: string): string[] => {
  const b = BOSS_LOOT.find((x) => hasName([x.boss, ...x.game, ...(x.also ?? [])], source));
  return b ? [source, b.boss, ...(b.also ?? [])] : [source];
};

// A kill's source as the gp lists and Bingo Wrapped keep it: Dink names a raid's mode ("Tombs of Amascut: Expert
// Mode", "Chambers of Xeric Challenge Mode") where Loot Logger and the plugin name the raid, and a boss goes by its
// own name (BOSS_LOOT), so the tally sees one kill two plugins post as one.
export const lootSource = (source: string): string => {
  const name = source.trim().replace(/(:\s*(entry|expert|hard) mode|\s+challenge mode)$/i, '');
  return BOSS_LOOT.find((b) => hasName([...b.game, ...(b.also ?? [])], name))?.boss ?? name;
};

// Whether a drop's source is one a side takes (TileSide.itemsFrom). Names compare without case; * stands for
// anything, so "Vardorvis*" also takes "Vardorvis (Awakened)" and plain "Vardorvis" only takes Vardorvis.
// A drop without a source (a captain's own count) is not checked.
export const fromSource = (side: Pick<TileSide, 'itemsFrom'>, source?: string | null): boolean => {
  if (!side.itemsFrom || source == null) return true;
  const names = sourceNames(source).map(sourceKey);
  return side.itemsFrom.some((f) => {
    const fits = new RegExp('^' + sourceKey(f).split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
    return names.some((n) => fits.test(n));
  });
};

interface ValueGoal {
  from: string;
  amount: number;
  items: string[];
  entry: string; // where its gp is kept in the side's counts
}

// The value goals of a side: the side itself, or its value groups.
const valueGoals = (s: TileSide): ValueGoal[] =>
  s.type === 'value'
    ? s.valueFrom ? [{ from: s.valueFrom, amount: s.amount, items: s.valueItems ?? [], entry: TOTAL_ENTRY }] : []
    : (s.options ?? []).flat().flatMap((g) => (g.valueFrom ? [{ from: g.valueFrom, amount: g.count, items: g.valueItems ?? [], entry: valueEntry(g.valueFrom) }] : []));

// The smallest drop that counts for a goal: anything from a boss, a loot key close to the goal from PvP.
const valueFloor = (g: ValueGoal) => (sourceKey(g.from) === 'pvp' ? Math.max(0, g.amount - PVP_SLACK) : 0);

// A kills group's count travels with the side's other counts, under this name.
const KILLS = 'Kills:';
export const killsEntry = (from: string) => KILLS + from;
// The kill goals of a side: a kill count side itself, or its options' kills, a source in two options once.
export const killGoals = (s: TileSide): { from: string; amount: number; entry: string }[] => {
  if (s.type === 'kc') return s.killsFrom ? [{ from: s.killsFrom, amount: s.amount, entry: TOTAL_ENTRY }] : [];
  const most = new Map<string, number>();
  for (const g of (s.options ?? []).flat()) if (g.killsFrom) most.set(g.killsFrom, Math.max(g.count, most.get(g.killsFrom) ?? 0));
  return [...most].map(([from, amount]) => ({ from, amount, entry: killsEntry(from) }));
};
// The entries a side's kills groups keep their count under, like valueEntries.
export const killEntries = (side: TileSide): string[] => killGoals(side).filter((g) => g.entry !== TOTAL_ENTRY).map((g) => g.entry);

// The entries a side's value groups keep their gp under, so a page that rebuilds a side's counts can carry them along.
export const valueEntries = (side: TileSide): string[] => [
  ...new Set((side.options ?? []).flat().flatMap((g) => (g.valueFrom ? [valueEntry(g.valueFrom)] : []))),
];

// "300M gp from Doom of Mokhaiotl"
export const valueLabel = (from: string, count?: number): string => `${count === undefined ? '' : shortNumber(count) + ' '}gp from ${from}`;

// A TempleOSRS group's progress travels with the side's other counts, under this name. Nobody types it in:
// withTemple fills it in on every read.
export const templeEntry = (skill: number) => `TempleOSRS:${skill}`;

// The entries a side's TempleOSRS groups read, so a page that rebuilds a side's counts can carry them along.
export const templeEntries = (side: TileSide): string[] => [
  ...new Set((side.options ?? []).flat().flatMap((g) => (g.templeSkill !== undefined ? [templeEntry(g.templeSkill)] : []))),
];

export interface Tile extends TileSide {
  id: string; // stable across reorders; progress is keyed on it
  points: number;
  flip?: TileSide;
  hiddenFlip?: true; // from the worker, in place of a flip side this viewer may flip to but not read yet (hideFlips)
}

// What a viewer gets in place of a flipped side they may not read (Board.flipDisplay): its name and nothing else.
export const FLIPPED_TILE: TileSide = { title: 'Flipped tile', type: 'custom', amount: 1, rules: [], tileImg: '', bossSrc: '' };

// A tile's flipped side is a hidden bonus: it stays out of the board until a team flips the tile (`flipped`: those
// tiles' ids). mark: the viewer keeps a team's progress, so the tile says that it can flip and nothing more.
// readable: the flipped tiles whose side the viewer reads; any other flipped tile shows FLIPPED_TILE.
export const hideFlips = (tiles: Tile[], flipped: Set<string>, mark: boolean, readable = flipped): Tile[] =>
  tiles.map((t) =>
    !t.flip || readable.has(t.id) ? t : flipped.has(t.id) ? { ...t, flip: FLIPPED_TILE, hiddenFlip: true } : { ...t, flip: undefined, hiddenFlip: mark || undefined }
  );

// A team's progress to go with it: a side shown as FLIPPED_TILE only says whether it is done, so the points add up.
export const hideFlipProgress = (tiles: Tile[], progress: Record<string, Progress>, readable: Set<string>): Record<string, Progress> =>
  Object.fromEntries(
    Object.entries(progress).map(([id, p]) => {
      const tile = tiles.find((t) => t.id === id);
      return [id, p.flipped && tile?.flip && !readable.has(id) ? { ...p, flip: { obtained: [], completed: sideDone(tile.flip, p.flip) } } : p];
    })
  );

// Scored like a tile but outside the grid, so no row/column bonus and no flip side.
// Still assignable to Tile, so everything that shows or scores a tile takes it as is.
export interface DailyTile extends Omit<Tile, 'flip'> {
  day: number; // 1 = the first 24 hours after startDate
}

// A random event: free text shown on one team for a while.
export interface Effect {
  id: string;
  teamId: string;
  title?: string;
  icon?: string; // image link, like a tile's
  text: string;
  start: string; // ISO
  hours: number;
  // Applied from the board's own list (Board.events): its title, icon and text follow that event, on every team
  // that has it (copied in on save, eventCopies). A removed event leaves its copies as they were.
  eventId?: string;
  gear?: GearRules['gear']; // the event's gear and inventory rules (GearRules), for the plugin's infobox
  carry?: CarryRule;
}

// When a random event applies itself to the team that did it (user, 2026-11-06). The first-ones fire once per
// team, on that team's own board; the every-ones once per row, column or flipped side done; points and tiles once
// the team reaches n. Tiles counts every side done: fronts, flipped sides and tiles of the day.
export const AUTO_WHEN = ['col1', 'row1', 'flip1', 'rows', 'cols', 'flips', 'points', 'tiles'] as const;
export type AutoWhen = (typeof AUTO_WHEN)[number];
export const autoNeedsN = (when: AutoWhen) => when === 'points' || when === 'tiles';
export const autoFlipOnly = (when: AutoWhen) => when === 'flip1' || when === 'flips';

// A random event of the board's list (the Bonus tiles and events tab); captains of the Teams tab apply it with a
// start and a duration, or it applies itself (auto).
export interface RandomEvent {
  id: string;
  title?: string;
  icon?: string;
  text: string;
  auto?: { when: AutoWhen; n?: number; hours: number };
  gear?: GearRules['gear'];
  carry?: CarryRule;
}

// An auto event fired for a team: its n-th time (1 = the first), at when the worker first saw it due.
export interface FiredEvent {
  teamId: string;
  eventId: string;
  n: number;
  at: number;
}

// What a captain planned for the team: the tiles to go for first, the tiles to leave for later, and notes for the players.
// Saved on its own (PUT .../teams/:id/plan), never with the board; the worker only sends it to who may read it.
export interface TeamPlan {
  priority: string[]; // tile ids
  low?: string[]; // tile ids on low priority; missing = none
  note: string;
  public?: boolean; // shown to everyone; missing = the team's own logged-in players
  by?: string; // who saved the notes last, and when (ms)
  at?: number;
  // Interested: tile id -> the team's players who want to do it, each under the name they play as on the team.
  // A flipped side has its own list under "<tile id>:flip".
  // Every player sets their own (PUT .../teams/:id/want/:tileId); it is read like the rest of the plan.
  want?: Record<string, string[]>;
}

// Recent activity: one entry per drop or save that added to a tile, newest first (GET /boards/:id brings the last
// ACTIVITY_SHOWN). who: the player of a Dink drop, the captain who logged it, or the top contributors of a
// TempleOSRS tile. items / gp: what it added; done: it finished the tile.
export interface Activity {
  teamId: string;
  tileId: string;
  flip?: boolean;
  who: string;
  kind: 'drop' | 'log' | 'temple' | 'kc'; // kc: a player's kills that went into a team session, never in the list
  items?: { name: string; quantity: number }[];
  gp?: number;
  done?: boolean;
  from?: number; // ms: the first drop of a gp session (gp is their sum, at the last one)
  by?: Record<string, number>; // a team session (who ''): each player's kills or gp in it
  at: number; // ms
}

export const ACTIVITY_SHOWN = 10;

export const PLAN_NOTE_MAX = 1000;

export interface Team {
  id: string;
  name: string;
  players: string[];
  captains: string[]; // usernames of accounts that may update this team's progress
  // RuneScape names are not unique (2026-11-14): for a player whose name more than one account claims, the account
  // the board owner picked (rsnKey(player) -> account name). Only that account gets the player's team rights.
  accounts?: Record<string, string>;
  plan?: TeamPlan;
  // snakes and ladders: the players the captain lets roll too (Board.rolls missing); set by the captain on the
  // Captains' board (PUT .../subs), like the plan never by a board save
  subs?: string[];
  at?: number; // solo or duo: when the entrant signed up (ms); set by the worker
}

// The game a bingo plays, picked at create and never changed after (user, 2026-10-28). Missing = bingo.
export type GameMode = 'bingo' | 'solo' | 'snakes';
export const modeOf = (board: Pick<Board, 'mode'>): GameMode => board.mode ?? 'bingo';

// Snakes and ladders: a square on the path where a snake (to < from) or a ladder (to > from) starts; squares
// counted from 1. None starts or ends on square 1 or the last one, and it always goes to another row of 10.
export interface Jump {
  from: number;
  to: number;
}
export const SQUARE_COUNTS = [30, 40, 50, 60, 80, 100];

// Solo or duo: a duo sign-up waiting for the partner to accept (POST /boards/:id/join with a partner)
export interface DuoInvite {
  id: string;
  from: string; // the RuneScape name the one who asked plays as
  to: string; // the partner's RuneScape name
  at: number; // ms
  fromUser?: string; // account names, for the people the invite is for (the worker fills them in)
  toUser?: string;
}

export interface BoardTheme {
  bannerImg?: string; // replaces the Cabbingo logo in the banner
  bgImg?: string; // replaces the page background
  tileBg?: string; // shown behind every tile
  tileBgOpacity?: number; // 0.1..1, missing = 0.5
  panel?: string; // #rrggbb, tints panels, tiles, tables and inputs
  accent?: string; // #rrggbb, replaces the gold highlights
}

// What an editor may change: one per settings tab, plus progress for every team.
export const PERMS = ['general', 'tiles', 'scoring', 'teams', 'prize', 'theme', 'notes', 'progress'] as const;
export type Perm = (typeof PERMS)[number];

export interface Editor {
  userId?: number; // filled in by the worker; the app sends the username
  username: string;
  perms: Perm[];
}

export type BuyInFrom = 'donations' | 'none';

// The participants list's buy-in menu, in order; in = bought in, stored as no entry.
export const BUY_IN: { id: 'in' | BuyInFrom; label: string; icon: string }[] = [
  { id: 'in', label: 'Bought in', icon: 'assets/coins.png' },
  { id: 'donations', label: 'From donations', icon: 'item-images/6542.png' }, // Present
  { id: 'none', label: 'No buy-in', icon: 'item-images/20594.png' }, // Bank filler
];

export interface Board {
  id?: number;
  ownerId?: number;
  rev?: number; // save counter: the worker refuses a save based on an older copy
  editors?: Editor[];
  title: string;
  description: string;
  rules: string[];
  rulesLabel?: string; // what the button that opens the rules says; missing = "Bingo Rulez"
  size: number; // size x size tiles, min 3
  startDate: string; // ISO
  endDate: string; // ISO
  timezone?: string; // IANA zone the owner typed Start and End in, so settings show them that way again; missing = UTC
  templeosCompetitionId?: string;
  petsExcluded?: string[]; // pets too easy to count as ANY_PET; a tile that names one of them still counts it
  rowBonus: number;
  columnBonus: number;
  diagonalBonus?: number; // each of the two diagonals, once finished (2026-11-11); missing or 0 = no diagonal bonus
  flipEnabled: boolean;
  flipMode: 'all-or-nothing' | 'keep';
  // who reads a flipped side: everyone, or (missing) the logged-in players of a team that flipped that tile too;
  // once every team has flipped a tile, anyone reads that one
  flipDisplay?: 'team' | 'everyone';
  flipLineDouble?: boolean; // a row or column of flipped tiles, every flipped side done, gives double its line bonus
  // false: a drop a team got before it flipped a tile counts for the front, not the flipped side. Missing = it
  // counts for the flipped side, and Dink keeps such drops before the flip so they wait for it.
  flipDropsBefore?: false;
  // Recent activity for drops on Skilling sides (the plugin's fish, ore, logs): 'all' every drop, 'off' none,
  // missing = only the drop that completes the side (user, 2026-11-02: the rest would flood the feed).
  skillingActivity?: 'all' | 'off';
  // the plugin's Skilling screenshots (25, 50, 75 and 100% of a side) to the team's channel; missing = none, so the
  // channel keeps only drops and kill count proof (user, 2026-11-15: skilling flooded it)
  skillShots?: true;
  // false: no Kill count screenshots (kcMarks) to the team's channel; missing = they go, the tile's proof (user, 2026-11-15)
  kcShots?: false;
  // Drops come from our Cabbingo plugin (true) or from Dink + Loot Logger (missing). Only with the plugin are there
  // Kill count and Skilling tiles, gear rules on random events and the plugin's checks (user, 2026-11-09): with Dink
  // nothing of the plugin shows and nothing is checked.
  plugin?: true;
  // made without an account (2026-11-14): set by the worker only. The Cabbingo plugin only, no image uploads, and an
  // owner link and captain links (sessions of guest users) instead of logins.
  guest?: true;
  captainLinks?: Record<string, string>; // a guest bingo, for its owner: captain username -> link token (from the worker)
  tiles: Tile[]; // row-major, length size*size
  teams: Team[];
  donations?: { name: string; amount: number }[]; // amounts in millions gp
  buyIn?: number; // millions gp per participant
  // Dink, in gp, set by the owner. dropMin: the smallest drop Dink posts and the team's channel gets; missing =
  // BIG_DROP. shotMin: the smallest drop Dink adds a screenshot to; missing = every drop. A tile's item is
  // posted with its screenshot whatever these say.
  dropMin?: number;
  shotMin?: number;
  // missing = public. draft: owner, editors, captains and admins see it. private: owner, editors and admins only,
  // plus captains when captainsSeePrivate is set (the owner's choice, on the Permissions tab).
  visibility?: 'draft' | 'private';
  captainsSeePrivate?: boolean;
  theme?: BoardTheme;
  dailyTiles?: DailyTile[]; // at most one per day; days without one have no tile of the day
  effects?: Effect[];
  events?: RandomEvent[]; // the board's random events, made once and applied to teams (Effect.eventId)
  participants?: string[]; // everyone who plays; captains pick them into teams on the Team pickings page
  // how a participant's buy-in was paid, keyed by rsnKey(name); missing = bought in. Only bought in adds to the prize pool.
  buyInFrom?: Record<string, BuyInFrom>;
  pickOrder?: 'snake'; // missing = round-robin
  pickSequence?: string[]; // team ids in the order they pick, set by hand; missing = a dice roll decides
  // Game modes (2026-11-11). mode: missing = a team bingo on the size x size grid.
  mode?: 'solo' | 'snakes';
  // solo: 2 = entrants may sign up as a duo too; missing = solo only. invites: duo sign-ups waiting for the partner
  // (the worker's, never from a board save; only the two players and the organisers get them).
  teamSize?: 2;
  invites?: DuoInvite[];
  // snakes: tiles are the squares of the path in order (squares of them), jumps its snakes and ladders, rolls who may
  // roll (missing = the captains and the sub-captains they pick), look how the board draws the path (missing = grid)
  squares?: number;
  jumps?: Jump[];
  rolls?: 'anyone' | 'captain';
  look?: 'wind';
  // snakes: true = a team that lands on a square again (a snake sent it back) does its task again from nothing;
  // missing = what it had there stays (user, 2026-11-11: off by default)
  resetOnLand?: true;
  // snakes: true = the square a ladder (ladderTask) or a snake (snakeTask) starts on has a task too: the team lands
  // there, finishes it, then goes along (user, 2026-11-12). Missing = the square is blank and the team goes at once.
  ladderTask?: true;
  snakeTask?: true;
}

// How many tiles a board has: the grid's, or the squares of a snakes and ladders path.
export const tileCount = (board: Pick<Board, 'mode' | 'size' | 'squares'>): number => (board.mode === 'snakes' ? board.squares ?? 50 : board.size * board.size);

const DAY = 86_400_000;

// Bingo days are 24 hour blocks from the start, not calendar dates, so every timezone agrees on them.
export const dayStart = (board: Pick<Board, 'startDate'>, day: number) => Date.parse(board.startDate) + (day - 1) * DAY;
export const revealed = (board: Pick<Board, 'startDate'>, tile: DailyTile, now = Date.now()) => dayStart(board, tile.day) <= now;
export const effectEnd = (e: Effect) => Date.parse(e.start) + e.hours * 3_600_000;
export const effectActive = (e: Effect, now = Date.now()) => Date.parse(e.start) <= now && now < effectEnd(e);

// "1d 2h 3m 4s" for the team statistics; without days ("26h 3m 4s") for random events.
export function countdown(ms: number, days = true): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const hms = `${days ? h % 24 : h}h ${Math.floor((s % 3600) / 60)}m ${s % 60}s`;
  return days ? `${Math.floor(h / 24)}d ${hms}` : hms;
}

// For a tile's progress band: 123,456,789 -> "123M", 1,500,000 -> "1.5M". Rounds down, so a
// tile never reads as done before it is. Under 100,000 stays exact ("1,240") and readable as is.
export function shortNumber(n: number, kFrom = 1e5): string {
  // [from, unit size, unit]: K starts at 100,000, not 1,000, so "1,240" stays exact. A band
  // that has no room for that passes kFrom 1,000 to get "1.2K".
  for (const [from, size, unit] of [[1e9, 1e9, 'B'], [1e6, 1e6, 'M'], [kFrom, 1e3, 'K']] as const) {
    if (n < from) continue;
    const x = n / size;
    return (x < 10 ? Math.floor(x * 10) / 10 : Math.floor(x)) + unit;
  }
  return n.toLocaleString('en-US');
}

// Whole percent, rounded down like the short numbers, so nothing reads as done before it is. 0 while there is no amount yet.
export const percentOf = (got: number, amount: number): number => (amount > 0 ? Math.min(100, Math.floor((got / amount) * 100)) : 0);

// "1 / 2", or for gp "18M / 50M": whole numbers of gp do not fit a panel next to "Option 2".
export function progressText(got: number, amount: number, gp = false, slash = ' / '): string {
  const n = (v: number) => (gp ? shortNumber(v) : v.toLocaleString('en-US'));
  return n(got) + slash + n(amount);
}

// Glyph widths of the band's Runescape font in em, measured in Chrome. Anything else counts as 0.5.
const GLYPH_EM: Record<string, number> = {
  '0': 0.5, '1': 0.375, '2': 0.5, '3': 0.438, '4': 0.438, '5': 0.438, '6': 0.5, '7': 0.438, '8': 0.5, '9': 0.5,
  '%': 0.688, P: 0.438, p: 0.438, t: 0.313, s: 0.438, '/': 0.375, ',': 0.25, '.': 0.188, ' ': 0.188, K: 0.438, M: 0.563, B: 0.438,
};
export const textEm = (text: string) => [...text].reduce((w, c) => w + (GLYPH_EM[c] ?? 0.5), 0);

// One way to fill a tile band. `need` is its width in em (0.1 for the text shadow, 0.4 per gap);
// the space in "1 pts" is left out because it is 0 on small tiles (CSS adds it, see .band-opt).
export interface BandOption {
  points: string;
  unit: '' | 'pts' | 'P';
  right: string; // the progress: a count or a percent
  check: boolean;
  need: number;
}

// Everything a tile band could say, best first; CSS shows the first that fits (.band-opt).
// Nothing is ever cut: "pts" shrinks to "P" first, then the count ("1,240/5,000", "1.2K/5K", "24%").
// Progress beats points: when no progress fits next to the points, it shows alone.
export function bandOptions(points: number | string, got: number, amount: number, done: boolean, counted: boolean): BandOption[] {
  const percent = percentOf(got, amount);
  const progress = done ? ['✓'] : !counted ? [''] : [
    ...new Set([`${shortNumber(got)}/${shortNumber(amount)}`, `${shortNumber(got, 1e3)}/${shortNumber(amount, 1e3)}`, `${percent}%`]),
  ];
  const option = (unit: BandOption['unit'], right: string): BandOption => {
    const pointsText = unit ? `${points}${unit}` : '';
    const rightEm = right === '✓' ? 1 : textEm(right);
    return {
      points: unit ? String(points) : '',
      unit,
      right: right === '✓' ? '' : right,
      check: right === '✓',
      need: textEm(pointsText) + (pointsText && right ? 0.4 : 0) + rightEm + 0.1,
    };
  };
  const options = [
    ...progress.flatMap((right) => [option('pts', right), option('P', right)]),
    ...progress.filter(Boolean).map((right) => option('', right)),
  ];
  options[options.length - 1].need = 0; // the last one always shows
  return options;
}

export interface SideProgress {
  obtained: { name: string; obtained: number }[];
  completed?: boolean;
  by?: string[]; // "Completed by": the team's players a captain gave the side's points to
  // A side TempleOSRS counts for: who had gained the most when the side was first seen done (templeFirsts).
  // Set once by the worker and never by a page; empty when the side was finished without TempleOSRS.
  top?: string[];
  planned?: true; // planning mode only (withPlan): counts as done; never saved, the page never sends it
}

export interface Progress {
  front: SideProgress;
  flipped: boolean;
  flip?: SideProgress;
  flippedAt?: number; // ms epoch the team flipped the tile; set by the worker, missing on tiles flipped before it kept one
  landedAt?: number; // snakes and ladders: when the team last landed on this square (ms); set by the worker's roll
  endAt?: number; // snakes and ladders, on the last square's progress: when the team reached End (ms)
}

// Snakes and ladders: where a team stands and since when. square: 0 = Start (before any roll), 1 to the last = the
// square it landed on last (its tile is tiles[square - 1]), the last + 1 = End. Start and End have no task (user,
// 2026-11-12); End is kept as endAt on the last square's progress.
export function snakesAt(board: Pick<Board, 'tiles' | 'startDate'>, progress: Record<string, Progress> = {}): { square: number; since: number } {
  const end = progress[board.tiles[board.tiles.length - 1]?.id]?.endAt;
  if (end !== undefined) return { square: board.tiles.length + 1, since: end };
  let square = 0, since = Date.parse(board.startDate), last = -1;
  board.tiles.forEach((t, i) => {
    const at = progress[t.id]?.landedAt;
    if (at !== undefined && at > last) [square, since, last] = [i + 1, at, at];
  });
  return { square, since };
}

// A square number as the pages write it in moves: Start, a number, End.
export const squareName = (board: Pick<Board, 'tiles'>, n: number): string => (n === 0 ? 'Start' : n > board.tiles.length ? 'End' : String(n));

// The tile of the square a team stands on; none on Start and End.
export const snakesTile = (board: Pick<Board, 'tiles' | 'startDate'>, progress?: Record<string, Progress>): Tile | undefined =>
  board.tiles[snakesAt(board, progress).square - 1];

export const emptyProgress = (): Progress => ({ front: { obtained: [] }, flipped: false });

// An item is the same charged or not: a raid drops "Scythe of Vitur (uncharged)", a tile may ask for "Scythe of Vitur".
export const itemKey = (name: string) => name.toLowerCase().replace(/ \(uncharged\)$/, '');
// Item, pet and account names compare without case.
export const sameName = (a: string, b: string) => itemKey(a) === itemKey(b);

// The skills whose items the Cabbingo plugin counts as a player gathers or makes them (2026-11-01). A side whose only
// source (itemsFrom) is one of them is a Skilling side, the tile editor's third "Counts from" choice: those counts
// need no captain.
export const SKILLING = ['Cooking', 'Crafting', 'Farming', 'Fishing', 'Fletching', 'Herblore', 'Hunter', 'Mining', 'Runecraft', 'Smithing', 'Woodcutting'] as const;
export const isSkill = (source?: string | null): boolean => !!source && SKILLING.some((s) => sameName(s, source));
export const skillOf = (side: Pick<TileSide, 'itemsFrom'>): string | undefined =>
  side.itemsFrom?.length === 1 && isSkill(side.itemsFrom[0]) ? SKILLING.find((s) => sameName(s, side.itemsFrom![0])) : undefined;

// RuneScape names compare without case, and with "_" and "-" as a space.
export const rsnKey = (name: string) => name.trim().toLowerCase().replace(/[_-]/g, ' ');

// What a captain's own proof screenshot gave its tile side: items (name -> count), or one count (a tile without
// tracked items, or the gp of a drop value tile), Done on a ticked tile, and players for Completed by.
export interface ProofGave {
  items?: Record<string, number>;
  amount?: number;
  done?: true;
  by?: string[];
}

// What a page sent, kept to what the side can take: its own items, whole numbers above 0, and players on the
// team's list as the list spells them (Completed by only on a tick or items side). null: it gives nothing.
export function cleanGave(x: any, side: TileSide, players: string[]): ProofGave | null {
  if (!x || typeof x !== 'object') return null;
  const count = (v: unknown) => Math.min(1e12, Math.max(0, Math.floor(Number(v) || 0)));
  const gave: ProofGave = {};
  const items = Object.entries(x.items && typeof x.items === 'object' ? x.items : {}).flatMap(([name, v]) => {
    const item = side.items?.find((i) => sameName(i, name));
    return item && count(v) ? [[item, count(v)] as const] : [];
  });
  if (items.length) gave.items = Object.fromEntries(items);
  if (!side.items?.length && (side.type === 'items' || side.type === 'value' || side.type === 'kc') && count(x.amount)) gave.amount = count(x.amount);
  if (side.type === 'custom' && x.done) gave.done = true;
  const listed = new Map(players.map((name) => [rsnKey(name), name]));
  const by = [...new Set((Array.isArray(x.by) ? x.by : []).flatMap((name: unknown) => listed.get(rsnKey(String(name))) ?? []))] as string[];
  if (by.length && (side.type === 'custom' || side.type === 'items')) gave.by = by;
  return Object.keys(gave).length ? gave : null;
}

// What a proof changes itself on a side as it is now: a player already on Completed by, or Done on a side already
// ticked, stays out of it, so taking the proof back leaves them be. null: it changes nothing.
export function ownGave(gave: ProofGave, before: SideProgress): ProofGave | null {
  const { by, done, ...rest } = gave;
  const added = (by ?? []).filter((name) => !before.by?.includes(name));
  const own: ProofGave = { ...rest, ...(added.length > 0 && { by: added }), ...(done && !before.completed && { done }) };
  return Object.keys(own).length ? own : null;
}

// A side's progress with what a proof gave added (sign 1), or taken off again (-1): never below 0, Done off again
// only when the proof ticked it, and only its own players off Completed by.
export function applyGave(p: SideProgress, gave: ProofGave, sign: 1 | -1): SideProgress {
  const obtained = p.obtained.map((o) => ({ ...o }));
  const add = (name: string, n: number) => {
    const entry = obtained.find((o) => o.name === name);
    if (entry) entry.obtained = Math.max(0, (Number(entry.obtained) || 0) + sign * n);
    else if (sign > 0) obtained.push({ name, obtained: n });
  };
  for (const [name, n] of Object.entries(gave.items ?? {})) add(name, n);
  if (gave.amount) add(TOTAL_ENTRY, gave.amount);
  const by = sign > 0 ? [...new Set([...(p.by ?? []), ...(gave.by ?? [])])] : (p.by ?? []).filter((name) => !gave.by?.includes(name));
  const { by: _, ...rest } = p;
  return { ...rest, obtained, completed: gave.done ? sign > 0 : p.completed, ...(by.length > 0 && { by }) };
}

// The side a team is working on: the flipped side once they flipped the tile.
export const activeSide = (tile: Tile, p?: Progress): TileSide => (p?.flipped && tile.flip ? tile.flip : tile);

// The side a drop that came in at `at` counts for. With flipDropsBefore off, a drop from before the flip stays with
// the front; a tile flipped before flippedAt was kept counts as flipped from the start.
export const dropSide = (board: Pick<Board, 'flipDropsBefore'>, tile: Tile, p: Progress | undefined, at: number): TileSide =>
  p?.flipped && tile.flip && (board.flipDropsBefore !== false || !p.flippedAt || at >= p.flippedAt) ? tile.flip : tile;

// The sides Dink keeps drops for: the ones a team is on, and with flipDropsBefore on the flipped sides it has not
// flipped to yet, so a drop from before the flip waits for it.
const keptSides = (board: Pick<Board, 'flipEnabled' | 'flipDropsBefore'>, tile: Tile, p?: Progress): TileSide[] =>
  board.flipEnabled && board.flipDropsBefore !== false && tile.flip && !p?.flipped ? [tile, tile.flip] : [activeSide(tile, p)];

// The rule line Bingo Rulez ends with on a board that flips tiles.
export const flipDropsRule = (board: Pick<Board, 'flipEnabled' | 'flipDropsBefore'>): string =>
  !board.flipEnabled ? '' : board.flipDropsBefore === false
    ? 'Flipped tiles: only drops after the flip count for the flipped side.'
    : 'Flipped tiles: drops from before the flip count for the flipped side.';

// Snakes and ladders: how to play, from the board's own settings (user, 2026-11-12: a rules button on the board).
export function snakesRules(board: Pick<Board, 'rolls' | 'ladderTask' | 'snakeTask' | 'resetOnLand' | 'tiles' | 'jumps'>): string[] {
  const jump = (task: boolean | undefined, where: string, go: string) =>
    task ? `If you land ${where}, you first finish that square. Then you ${go}.` : `If you land ${where}, you ${go} right away.`;
  return [
    'You begin rolling the dice from the Start square.',
    `After you finish the square you rolled to, you can roll the dice again. ${board.rolls === 'anyone' ? 'Anyone on the team' : board.rolls === 'captain' ? "The team's captain" : "The team's captains and the sub-captains they pick"} can roll.`,
    'Only drops you get after you land on a square count for that square.',
    jump(board.ladderTask, 'at the bottom of a ladder', 'climb up the ladder'),
    jump(board.snakeTask, 'on the head of a snake', 'slide down the snake'),
    board.resetOnLand ? 'If you land on a square you were on before, you start that square again from zero.' : 'If you land on a square you were on before, you get to roll the dice again.',
    'You win once you roll past or onto the End square. The first team that reaches the End square wins. At the end date, the team furthest along wins.',
    snakesLength(snakesSim({ ...board, squares: board.tiles.length })),
  ].map((r) => '* ' + r); // as bullets (rich-text addBullet)
}

// The tiles a team can make progress on now: the grid, plus the tiles of the day that have opened.
export const openTiles = (board: Pick<Board, 'tiles' | 'dailyTiles' | 'startDate'>, now = Date.now()): Tile[] => [
  ...board.tiles,
  ...(board.dailyTiles ?? []).filter((t) => revealed(board, t, now)),
];

// The tiles a drop at this moment can count for: the grid, plus the tile of the day whose own 24 hours it fell in.
// A tile of the day stays on the board after its day (openTiles), but a later drop is not for it.
// Snakes and ladders: only the square the team stands on, and only drops from after it landed there (user, 2026-10-29);
// without the team's progress, no square.
export const dropTiles = (board: Pick<Board, 'tiles' | 'dailyTiles' | 'startDate' | 'mode'>, at = Date.now(), progress?: TeamProgress): Tile[] => {
  if (board.mode === 'snakes') {
    const now = snakesAt(board, progress);
    const tile = board.tiles[now.square - 1];
    return progress && at >= now.since && tile ? [tile] : [];
  }
  return [...board.tiles, ...(board.dailyTiles ?? []).filter((t) => revealed(board, t, at) && at < dayStart(board, t.day + 1))];
};

type TeamProgress = Record<string, Progress>; // tile id -> Progress for one team

// The tiles a team's drop of this item counts for; now is when the drop came in, source what dropped it.
// Item names compare without case, like Dink's allowlist.
export const tilesForItem = (board: Pick<Board, 'tiles' | 'dailyTiles' | 'startDate' | 'flipDropsBefore' | 'mode'>, progress: TeamProgress, item: string, now = Date.now(), source?: string | null): Tile[] =>
  dropTiles(board, now, progress).filter((t) => {
    const side = dropSide(board, t, progress[t.id], now);
    return side.type === 'items' && !!side.items?.some((i) => sameName(i, item)) && fromSource(side, source);
  });

// Whether a waiting drop line no tile takes yet is for a flipped side the team has not flipped to: with drops from
// before the flip counting, Dink keeps those, and they fit the tile once the team flips it (see dropFits). gp: the
// drop's value line.
export const waitsForFlip = (board: Pick<Board, 'tiles' | 'flipEnabled' | 'flipDropsBefore'>, progress: TeamProgress, source: string | null | undefined, line: { name: string; gp?: boolean }): boolean =>
  !!board.flipEnabled && board.flipDropsBefore !== false && board.tiles.some((t) => t.flip && !progress[t.id]?.flipped && (line.gp
    ? sourcesOf([t.flip])[sourceKey(source ?? '')] !== undefined
    : t.flip.type === 'items' && !!t.flip.items?.some((i) => sameName(i, line.name)) && fromSource(t.flip, source)));

// A waiting or denied drop's tiles, line by line, as Edit progress gets them. A waiting line no tile takes yet that
// only fits a flipped side the team has not flipped to waits (waitsForFlip); the drop waits as a whole when none of
// its lines has a tile and one of them waits. The worker keeps such a drop off Edit progress and out of the board's
// waiting count: a captain's copy of the board has no such side, so the app could not tell.
export const dropFits = (
  board: Pick<Board, 'tiles' | 'dailyTiles' | 'startDate' | 'flipEnabled' | 'flipDropsBefore'>, progress: TeamProgress,
  drop: { items: { name: string; quantity: number }[]; value: number | null; source: string | null; created: number; status: string }
) => {
  const open = drop.status !== 'approved'; // an approved drop's tiles are the ones it went to, no lookup
  const waits = (tileIds: string[], line: { name: string; gp?: boolean }) => drop.status === 'pending' && !tileIds.length && waitsForFlip(board, progress, drop.source, line);
  const items = drop.items.map((i) => {
    const tileIds = open ? tilesForItem(board, progress, i.name, drop.created, drop.source).map((t) => t.id) : [];
    return { ...i, tileIds, ...(waits(tileIds, i) && { waits: true as const }) };
  });
  const valueTileIds = drop.value === null || !open ? [] : tilesForValue(board, progress, drop.source ?? '', drop.value, drop.created).map((v) => v.tile.id);
  const valueWaits = drop.value !== null && waits(valueTileIds, { name: '', gp: true });
  const lines = [...items, ...(drop.value === null ? [] : [{ tileIds: valueTileIds, waits: valueWaits }])];
  return { items, valueTileIds, valueWaits, waits: lines.every((l) => !l.tileIds.length) && lines.some((l) => l.waits) };
};

// Whether every side of the board that tracks this item, either side of a tile, leaves out drops from this
// source (itemsFrom). Such a drop is not one to review.
export const wrongSource = (board: Pick<Board, 'tiles' | 'dailyTiles'>, item: string, source?: string | null): boolean => {
  const sides = allSides(board).filter((s) => s.type === 'items' && !!s.items?.some((i) => sameName(i, item)));
  return sides.length > 0 && !sides.some((s) => fromSource(s, source));
};

// Whether a pet counts as ANY_PET on this board. Names compare without case; a pet Dink could not name counts.
export const petCounts = (board: Pick<Board, 'petsExcluded'>, pet?: string): boolean =>
  !pet || !(board.petsExcluded ?? []).some((p) => sameName(p.trim(), pet.trim()));

// Every side a board has: both sides of the grid's tiles and every tile of the day, opened or not.
export const allSides = (board: Pick<Board, 'tiles' | 'dailyTiles'>): TileSide[] =>
  [...board.tiles, ...(board.dailyTiles ?? [])].flatMap((t: Tile) => (t.flip ? [t, t.flip] : [t]));

// Every item a team's players set Dink to report: all of them from the start, the flipped sides and the tiles of
// the day still to come too, so nobody has to paste the setup again during the bingo. The price: the pasted
// text names the items of sides that are still hidden, with flipDisplay on team too (the owner's choice, 2026-10-10).
// A value goal's drop table is not in it: those kills come through the Discord Loot Logger plugin (models/dink.ts),
// or Dink would post every one of them to the player's own webhooks too.
// Plus every uncharged drop (Dink's * wildcard): a raid drops "Scythe of Vitur (uncharged)" for a tile that asks for
// "Scythe of Vitur" (itemKey), and some, like "Bracelet of ethereum (uncharged)", are worth too little to post otherwise.
export const DINK_UNCHARGED = '* (uncharged)';
export const dinkItems = (board: Pick<Board, 'tiles' | 'dailyTiles'>): string[] => {
  // (a Skilling side's items come from the plugin's skill counts, never from Dink: see teamItems)
  const items = [...new Set(allSides(board).flatMap((s) => (s.type === 'items' && !skillOf(s) ? s.items ?? [] : [])))];
  return items.length ? [...items, DINK_UNCHARGED] : [];
};

// Dink's minimum value for a board, in the same pasted text: what the board calls a big drop. PvP loot has no
// drop table, so a PvP goal under that lowers it for all loot; the Dink worker still only sends big drops and
// tile drops on to Discord.
// ponytail: a PvP goal never lowers it under 100k, or one small goal would make Dink post every kill; a smaller
// goal then misses the keys under 100k. The owner's own number may be lower.
export const dinkFloor = (board: Pick<Board, 'tiles' | 'dailyTiles' | 'dropMin'>): number =>
  Math.min(bigDrop(board), Math.max(100_000, pvpFloor(board) ?? Infinity));

// The smallest PvP kill or loot key that counts for a tile of the board; none without a PvP goal.
export const pvpFloor = (board: Pick<Board, 'tiles' | 'dailyTiles'>): number | undefined => sourcesOf(allSides(board))['pvp'];
export const hasValueGoals = (board: Pick<Board, 'tiles' | 'dailyTiles'>): boolean => allSides(board).some((s) => valueGoals(s).length > 0);

// The sources of these sides' value goals, each with the smallest drop that counts: sourceKey -> gp. A boss is in it
// under every name its loot can come in as (BOSS_LOOT).
export function sourcesOf(sides: TileSide[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const g of sides.flatMap(valueGoals)) {
    const b = bossLoot(g.from);
    for (const name of [g.from, ...(b ? [b.boss, ...b.game, ...(b.also ?? [])] : [])]) out[sourceKey(name)] = Math.min(out[sourceKey(name)] ?? Infinity, valueFloor(g));
  }
  return out;
}

// The sources a team's drops are checked against: the value goals on the sides it is working on.
export const teamSources = (board: Pick<Board, 'tiles' | 'dailyTiles' | 'startDate' | 'flipEnabled' | 'flipDropsBefore'>, progress: TeamProgress, now = Date.now()): Record<string, number> =>
  sourcesOf(dropTiles(board, now, progress).flatMap((t) => keptSides(board, t, progress[t.id])));

// The tiles a drop's value counts for, and the entry each keeps it under. source is what Dink says dropped it, PVP for player loot.
export const tilesForValue = (
  board: Pick<Board, 'tiles' | 'dailyTiles' | 'startDate' | 'flipDropsBefore'>, progress: TeamProgress, source: string, value: number, now = Date.now()
): { tile: Tile; entry: string }[] =>
  dropTiles(board, now, progress).flatMap((tile) => {
    const goal = valueGoals(dropSide(board, tile, progress[tile.id], now)).find((g) => hasName(sourceNames(source), g.from) && value >= valueFloor(g));
    return goal ? [{ tile, entry: goal.entry }] : [];
  });

// Every item a team's drops are checked against: the tracked items on the sides it is working on.
// A team's open sides that take drops: the ones it is on (keptSides) and has not finished yet. A finished side takes
// no more drops: its items no longer go to the captains (user, 2026-11-02).
const openSides = (board: Pick<Board, 'tiles' | 'dailyTiles' | 'startDate' | 'flipEnabled' | 'flipDropsBefore'>, progress: TeamProgress, now: number) =>
  dropTiles(board, now, progress).flatMap((t) =>
    keptSides(board, t, progress[t.id])
      .map((side) => ({ side, p: side === t ? progress[t.id]?.front : progress[t.id]?.flip, id: side === t ? t.id : `${t.id}:flip` }))
      .filter(({ side, p }) => side.type === 'items' && !sideDone(side, p))
  );

// The items Dink and the plugin's kills are checked against. A Skilling side's items come only from the plugin's
// counts of that skill (teamSkill), so a gem from Sailing or a log from a kill never goes to the captains (user, 2026-11-02).
export const teamItems = (board: Pick<Board, 'tiles' | 'dailyTiles' | 'startDate' | 'flipEnabled' | 'flipDropsBefore'>, progress: TeamProgress, now = Date.now()): string[] => [
  ...new Set(openSides(board, progress, now).filter(({ side }) => !skillOf(side)).flatMap(({ side }) => side.items ?? [])),
];

// How many more of one item, alone, finish a side; 0 when that item alone never does.
export function itemLeft(side: TileSide, p: SideProgress | undefined, item: string): number {
  const had = Number(p?.obtained.find((o) => sameName(o.name, item))?.obtained) || 0;
  const done = (k: number) => sideDone(side, { ...p, obtained: [...(p?.obtained ?? []).filter((o) => !sameName(o.name, item)), { name: item, obtained: had + k }] });
  let hi = 2 ** 31;
  if (!done(hi)) return 0;
  let lo = 1;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (done(mid)) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

// What the plugin's skill counts go to: per open Skilling side, groups of its items (lower case) with how many more
// of them, mixed, finish it (0: never on their own). A side of any of its items is one group; a side that counts
// every item up to its own number (or has options) is a group per item, how many more of that item alone finish it.
// The plugin sends its counts the moment a group has that many, so a tile finishes as the player finishes it, not
// at the next batch (user, 2026-11-02).
// ponytail: an option's "2 of these items" is counted per item there, not as a mix
// marks: the counts still to go at which the plugin sends at once with a screenshot, at 25, 50, 75 and 100% of the
// group (user picked C, 2026-11-04); the proof of a tile that only the plugin counts.
export interface SkillGoal {
  id?: string;
  items: string[];
  left: number;
  marks: number[];
}
export const skillMarks = (total: number, left: number): number[] =>
  left > 0 ? [...new Set([3, 2, 1, 0].map((q) => Math.floor((total * q) / 4)))].filter((m) => m < left) : [];
// id: the side's (a flipped one ends in :flip), for the plugin's board window to show a count before the server has it
export const skillGoals = (sides: { side: TileSide; p?: SideProgress; id?: string }[]): SkillGoal[] =>
  sides
    .filter(({ side }) => side.type === 'items' && !!skillOf(side))
    .flatMap(({ side, p, id }) => {
      if (!side.need && !side.options?.length) {
        const left = Math.max(0, side.amount - sideObtained(side, p));
        return [{ items: (side.items ?? []).map((i) => i.toLowerCase()), left, marks: skillMarks(side.amount, left), ...(id && { id }) }];
      }
      return (side.items ?? []).map((item) => {
        const left = itemLeft(side, p, item);
        const had = Number(p?.obtained.find((o) => sameName(o.name, item))?.obtained) || 0;
        return { items: [item.toLowerCase()], left, marks: skillMarks(had + left, left), ...(id && { id }) };
      });
    });

export const teamSkill = (board: Pick<Board, 'tiles' | 'dailyTiles' | 'startDate' | 'flipEnabled' | 'flipDropsBefore'>, progress: TeamProgress, now = Date.now()): SkillGoal[] =>
  skillGoals(openSides(board, progress, now));

// Bingo Wrapped: the bingo in numbers, once it has ended. Comes with the board answer (wrapped, worker/src/index.ts).
// The counts come from Loot Logger (and the boss kills Dink hands over): a player's kills, coins (platinum tokens as
// 1,000), items (every stack's quantity, not coins), raid chests and boss uniques. A tally kept before these were
// counted has none of them.
export interface WrapCounts {
  kills?: number;
  coins?: number;
  items?: number;
  raids?: number;
  uniques?: number;
}
export interface WrapBest {
  gp: number;
  item: string;
  source: string; // as sourceKey makes it
}
export interface WrapPlayer extends WrapCounts {
  name: string;
  gp: number; // the whole loot's worth, coins included; the value in items is gp - coins
  xp?: number; // Overall EXP gained (TempleOSRS)
}
export interface Wrapped {
  teams: Record<string, WrapPlayer[]>; // team id -> every player with a number
  loot: boolean; // the counts above are in (Loot Logger was set up and counted after they existed)
  kc: boolean; // raid KC came from TempleOSRS (the players' raids, and the sources' kills where it had the boss)
  xp: boolean; // the bingo's TempleOSRS competition gave Overall EXP
  best?: WrapBest & { name: string; teamId: string }; // the biggest single stack of the bingo
  sources: { source: string; kills: number; gp: number; teams: Record<string, number> }[]; // per boss or raid, all teams, with each team's kills (BOSS_BY_SOURCE in models/temple.ts)
  messages: { who: string; text: string }[]; // the owner's first, then in the order written
  custom?: WrapCustom[]; // the custom numbers that were counted, in the order made
  dry?: Record<WrapDryList, WrapDry[]>; // the driest streaks, up to 10 per team, driest first, when any were counted
}
// The dry streak lists: at a boss, at anything else with a rate (a slayer monster, a clue casket), at a raid or the
// Colosseum (no rate: their chests pay out by points or waves), and per team (its players' kills added up; no raids)
export type WrapDryList = 'bosses' | 'misc' | 'raids' | 'teams';
// A dry streak, per tile: kc kills of a source without one of the tile's items (still: none since), x: kc over the
// chance of one of them. title: the tile's; items: the items of it the source drops
export interface WrapDry {
  name: string; // '' on a team's row
  teamId: string;
  source: string; // as sourceKey makes it
  kc: number;
  still: boolean;
  rate?: number; // the chance per kill of one of the items
  x?: number;
  title: string;
  items: string[]; // lower case
}
export const WRAP_MESSAGE_MAX = 500;

// A custom number on Bingo Wrapped ("Runes from Barrows"), made in board settings by the owner or an editor. items:
// names or * patterns ("* rune"); from: only drops from these sources (a name or a * pattern), none for any source;
// perTeam: the team bar and top 3 like the fixed numbers, else one total for the whole bingo and the items behind it.
export interface WrapNumberDef {
  label: string;
  items: string[];
  from?: string[];
  perTeam?: boolean;
}
export const WRAP_NUMBERS_MAX = 6;
export const WRAP_NUMBER_ITEMS_MAX = 10; // items, and sources too
export const WRAP_LABEL_MAX = 40;
// What the Loot Logger copy counted for one custom number (POST /counts): each player's total, each item's total.
export interface WrapNumberCounts {
  players: { teamId: string; rsn: string; n: number }[];
  items: { name: string; n: number }[]; // most first
}
export interface WrapCustom {
  label: string;
  perTeam: boolean;
  teams: Record<string, { name: string; n: number }[]>; // team id -> each player with any, under the team list's name
  items: { name: string; n: number }[];
}

// A custom number as typed, or null when it can't be one: a label and at least one item, within the limits.
export function wrapNumber(input: any): WrapNumberDef | null {
  const list = (v: unknown) =>
    [...new Set((Array.isArray(v) ? v : []).map((x) => String(x).trim()).filter((x) => x && x.length <= 100))].slice(0, WRAP_NUMBER_ITEMS_MAX);
  const label = String(input?.label ?? '').trim().slice(0, WRAP_LABEL_MAX);
  const items = list(input?.items);
  const from = list(input?.from);
  return label && items.length ? { label, items, ...(from.length && { from }), ...(input?.perTeam === true && { perTeam: true }) } : null;
}

// Bingo Wrapped out of what the worker keeps: the tally (one row per player, rsn as rsnKey makes it), the kills per
// boss and team, the Overall EXP each player gained (TempleOSRS), and the messages. A player shows under the name
// on the team's list, else as TempleOSRS or the tally has it. kc: TempleOSRS's boss and raid kills per source (as
// sourceKey makes it, a raid's harder mode in it): they count over Loot Logger's, which misses a player without it;
// the gp stays Loot Logger's. Only players on a team's list count.
export function wrapStats(
  teams: { id: string; players: string[] }[],
  tally: (WrapCounts & { teamId: string; rsn: string; gp: number; best?: WrapBest })[],
  sources: { teamId: string; source: string; kills: number; gp: number }[] | null,
  overall: TempleStats['participants'] | null,
  messages: { who: string; text: string }[],
  custom: { def: WrapNumberDef; counts?: WrapNumberCounts }[] = [],
  dry: { teamId: string; rsn: string; source: string; title?: string; kc: number; still: boolean; rate: number | null; items: string[]; list: WrapDryList }[] = [],
  kc: Record<string, { raid: boolean; players: { rsn: string; gain: number }[] }> = {}
): Wrapped {
  const raidKc = new Map<string, number>();
  for (const s of Object.values(kc)) if (s.raid) for (const p of s.players) raidKc.set(p.rsn, (raidKc.get(p.rsn) ?? 0) + p.gain);
  const raidsIn = Object.values(kc).some((s) => s.raid);
  const gains = new Map((overall ?? []).filter((p) => Number(p.gain) > 0).map((p) => [rsnKey(p.username), p]));
  let best: Wrapped['best'];
  const byTeam = Object.fromEntries(
    teams.map((team) => {
      const names = new Map(team.players.map((name) => [rsnKey(name), name]));
      const players = new Map<string, WrapPlayer>();
      for (const t of tally) {
        if (t.teamId !== team.id) continue;
        const { teamId, rsn, best: own, ...counts } = t;
        players.set(rsn, { ...counts, name: names.get(rsn) ?? rsn });
        if (own && own.gp > (best?.gp ?? 0)) best = { ...own, name: names.get(rsn) ?? rsn, teamId };
      }
      for (const key of names.keys()) {
        const gain = gains.get(key);
        if (!gain) continue;
        const player = players.get(key) ?? { name: names.get(key)!, gp: 0 };
        players.set(key, { ...player, xp: Number(gain.gain) });
      }
      if (raidsIn)
        for (const key of new Set([...players.keys(), ...[...names.keys()].filter((k) => raidKc.has(k))])) {
          const player = players.get(key) ?? { name: names.get(key)!, gp: 0 };
          players.set(key, { ...player, raids: raidKc.get(key) ?? 0 });
        }
      return [team.id, [...players.values()]];
    })
  );
  const kills = new Map<string, Wrapped['sources'][number]>();
  for (const s of sources ?? []) {
    const sum = kills.get(s.source) ?? { source: s.source, kills: 0, gp: 0, teams: {} };
    kills.set(s.source, { source: s.source, kills: sum.kills + s.kills, gp: sum.gp + s.gp, teams: { ...sum.teams, [s.teamId]: (sum.teams[s.teamId] ?? 0) + s.kills } });
  }
  const teamOf = new Map(teams.flatMap((t) => t.players.map((name) => [rsnKey(name), t.id] as const)));
  for (const [source, s] of Object.entries(kc)) {
    const perTeam: Record<string, number> = {};
    for (const p of s.players) {
      const team = teamOf.get(p.rsn);
      if (team) perTeam[team] = (perTeam[team] ?? 0) + p.gain;
    }
    const total = Object.values(perTeam).reduce((a, b) => a + b, 0);
    if (total) kills.set(source, { source, kills: total, gp: kills.get(source)?.gp ?? 0, teams: perTeam });
    else kills.delete(source);
  }
  // a custom number shows once it was counted (a 0 then is a real 0)
  const nameOf = new Map(teams.map((t) => [t.id, new Map(t.players.map((name) => [rsnKey(name), name]))]));
  const counted = custom.flatMap(({ def, counts }): WrapCustom[] => {
    if (!counts) return [];
    const players: WrapCustom['teams'] = {};
    for (const p of counts.players) {
      const names = nameOf.get(p.teamId);
      if (names && p.n > 0) (players[p.teamId] ??= []).push({ name: names.get(p.rsn) ?? p.rsn, n: p.n });
    }
    return [{ label: def.label, perTeam: !!def.perTeam, teams: players, items: counts.items }];
  });
  // the 5 driest of each list per team (Bingo Wrapped switches between teams; all teams' 5 driest are among them):
  // with a rate from half of it on (the Loot Logger copy hands only those), driest first; without one by kills
  const streaks = dry.map((d) => ({
    list: d.list, row: { name: nameOf.get(d.teamId)?.get(d.rsn) ?? d.rsn, teamId: d.teamId, source: d.source, title: d.title ?? '', kc: d.kc, still: d.still, items: d.items, ...(d.rate && { rate: d.rate, x: d.kc * d.rate }) } as WrapDry,
  }));
  const pick = (list: WrapDryList) => {
    const rows = streaks.filter((d) => d.list === list && (d.row.x ? d.row.x >= 0.5 : d.row.kc > 0)).map((d) => d.row).sort((a, b) => (b.x ?? 0) - (a.x ?? 0) || b.kc - a.kc);
    return rows.filter((d) => rows.filter((o) => o.teamId === d.teamId).indexOf(d) < 10);
  };
  const lists = { bosses: pick('bosses'), misc: pick('misc'), raids: pick('raids'), teams: pick('teams') };
  return {
    teams: byTeam, loot: tally.some((t) => t.kills !== undefined), kc: raidsIn, xp: gains.size > 0, best, sources: [...kills.values()], messages,
    ...(counted.length && { custom: counted }),
    ...(Object.values(lists).some((l) => l.length) && { dry: lists }),
  };
}

// What the worker keeps of a TempleOSRS competition (worker/src/index.ts, refreshTemple).
export interface TempleStats {
  end?: number; // ms epoch
  teams?: any[];
  participants: { username: string; player_name_with_capitalization?: string; gain: number; start?: number }[]; // start: the KC or XP at the start, 0 when not on the hiscores (KC cheat mark)
}

// The TempleOSRS team made up of this board team's players. TempleOSRS numbers its teams in its own order,
// which need not be the board's tab order, so a team is matched on who is in it; the tab's position only
// decides when no TempleOSRS team shares a player with it.
export function templeTeamFor(templeTeams: any[], players: string[], index: number): any | undefined {
  const ours = new Set(players.map(rsnKey));
  const shared = (t: any) => (t?.members ?? []).filter((m: string) => ours.has(rsnKey(m))).length;
  let best: any;
  let bestCount = 0;
  for (const t of templeTeams) {
    const count = shared(t);
    if (count > bestCount) [best, bestCount] = [t, count];
  }
  return best ?? templeTeams[index];
}

// A team's MVP is the member who gained the most, worked out from the participants' own gains so it always
// belongs to the members shown next to it.
export function teamMvp(team: { members?: string[]; mvp?: string } | undefined, participants: TempleStats['participants']) {
  const members = new Set((team?.members ?? []).map(rsnKey));
  return participants
    .filter((p) => members.has(rsnKey(p.username)))
    .reduce<TempleStats['participants'][number] | undefined>((top, p) => (!top || (Number(p.gain) || 0) > (Number(top.gain) || 0) ? p : top), undefined);
}

// The team's player with the most tile points, the XP gain breaking a tie; none when nobody has points yet.
export function pointsMvp(players: { name: string; points: number }[], participants: TempleStats['participants']) {
  const gain = (name: string) => Number(participants.find((p) => rsnKey(p.username) === rsnKey(name))?.gain) || 0;
  return players
    .filter((p) => p.points > 0)
    .reduce<{ name: string; points: number } | undefined>((top, p) => (!top || p.points > top.points || (p.points === top.points && gain(p.name) > gain(top.name)) ? p : top), undefined);
}

// Every skill or boss a board's TempleOSRS tiles count. They all read the board's one competition
// (templeosCompetitionId, on the General tab): TempleOSRS gives a competition's gains for any skill.
export const templeSkills = (board: Pick<Board, 'tiles' | 'dailyTiles'>): number[] => [...new Set(allSides(board).flatMap(sideSkills))];

// A TempleOSRS side counts one; a side with options counts one per TempleOSRS group.
const sideSkills = (s: TileSide): number[] =>
  s.type === 'temple'
    ? s.templeSkill !== undefined ? [s.templeSkill] : []
    : (s.options ?? []).flat().flatMap((g) => (g.templeSkill !== undefined ? [g.templeSkill] : []));

// A tile of the day only counts what was gained on its day: gains from before it opened are not its progress.
// TempleOSRS only gives the gain of the whole competition, so the worker writes down every player's gain the
// first time it sees the tile open (refreshTemple), by this key: player name as TempleOSRS spells it -> gain.
export const templeBaseKey = (tileId: string, skill: number) => `${tileId}:${skill}`;
// And it stops counting when its day is over: the worker writes every player's gain down once more, the first
// time it sees the day ended. A player who is not in there had gained nothing by then.
export const templeEndKey = (tileId: string, skill: number) => `${templeBaseKey(tileId, skill)}:end`;
export type TempleBases = Record<string, Record<string, number> | undefined>;

// The standings a tile reads for a skill. A grid tile reads the competition's own; a tile of the day reads them
// minus what was written down when it opened, and nothing while that has not happened yet (the worker's next
// run, within a minute). Once its day is over it reads what was written down then, not the competition's.
// bases undefined: nothing is known about openings, every tile reads the competition's.
function templeSince(tile: Tile, skill: number, stats: Record<number, TempleStats | undefined>, bases?: TempleBases): TempleStats | undefined {
  const all = stats[skill];
  if (!all || !bases || !('day' in tile)) return all;
  const base = bases[templeBaseKey(tile.id, skill)];
  const end = bases[templeEndKey(tile.id, skill)];
  const gain = (p: TempleStats['participants'][number]) => Number(end ? end[p.username] : p.gain) || 0;
  return { ...all, participants: base ? all.participants.map((p) => ({ ...p, gain: Math.max(0, gain(p) - (Number(base[p.username]) || 0)) })) : [] };
}

// One team's progress with its TempleOSRS sides filled in: its players' gains in the side's skill, summed.
// stats: skill number -> the competition's standings for that skill.
// A flip side is only filled in once the team flipped the tile, and a tile of the day once it opened,
// so the numbers never give away a side the viewer cannot see yet.
export function withTemple(
  board: Pick<Board, 'tiles' | 'dailyTiles' | 'startDate'>,
  team: Pick<Team, 'players'>,
  progress: TeamProgress,
  stats: Record<number, TempleStats | undefined>,
  now = Date.now(),
  bases?: TempleBases
): TeamProgress {
  const players = new Set(team.players.map(rsnKey));
  const gain = (tile: Tile, skill: number) =>
    Math.floor((templeSince(tile, skill, stats, bases)?.participants ?? []).reduce((sum, p) => (players.has(rsnKey(p.username)) ? sum + (Number(p.gain) || 0) : sum), 0));
  // A TempleOSRS side is its gain and nothing else; a side with TempleOSRS groups keeps its item counts and
  // gets one entry per group next to them.
  const filled = (tile: Tile, side: TileSide, p?: SideProgress): SideProgress | undefined => {
    const skills = sideSkills(side);
    if (!skills.length) return p;
    if (side.type === 'temple') return { ...p, obtained: [{ name: 'Gained', obtained: gain(tile, skills[0]) }] };
    const entries = [...new Set(skills)].map((skill) => ({ name: templeEntry(skill), obtained: gain(tile, skill) }));
    return { ...p, obtained: [...(p?.obtained ?? []).filter((o) => !entries.some((e) => e.name === o.name)), ...entries] };
  };
  const out = { ...progress };
  for (const t of openTiles(board, now)) {
    const flipped = !!out[t.id]?.flipped && !!t.flip;
    if (!sideSkills(t).length && !(flipped && sideSkills(t.flip!).length)) continue;
    const p = out[t.id] ?? emptyProgress();
    out[t.id] = { ...p, front: filled(t, t, p.front)!, flip: flipped ? filled(t, t.flip!, p.flip) : p.flip };
  }
  return out;
}

// The team's players who gained the most in a skill or boss, and that gain: who a TempleOSRS tile's points go to
// if it is finished now. Equal gains name them all, and nobody while no one gained anything. The names are the team list's.
export function templeTop(team: Pick<Team, 'players'>, stats?: TempleStats): { names: string[]; gain: number } {
  const gains = new Map((stats?.participants ?? []).map((p) => [rsnKey(p.username), Math.floor(Number(p.gain) || 0)]));
  const gain = Math.max(0, ...team.players.map((name) => gains.get(rsnKey(name)) ?? 0));
  return { names: gain ? team.players.filter((name) => gains.get(rsnKey(name)) === gain) : [], gain };
}

// One team's TempleOSRS tiles with their top contributor, for the side the team is on: what Edit progress shows.
export function templeTops(
  board: Pick<Board, 'tiles' | 'dailyTiles' | 'startDate'>, team: Pick<Team, 'players'>, progress: TeamProgress, stats: Record<number, TempleStats | undefined>, now = Date.now(),
  bases?: TempleBases
): Record<string, { names: string[]; gain: number }> {
  return Object.fromEntries(
    openTiles(board, now).flatMap((t) => {
      const side = activeSide(t, progress[t.id]);
      return side.type === 'temple' && side.templeSkill !== undefined ? [[t.id, templeTop(team, templeSince(t, side.templeSkill, stats, bases))]] : [];
    })
  );
}

// First come, first served: the sides TempleOSRS counts for that are done and have no `top` yet, with the players
// to put there. That is the top contributor of a TempleOSRS side, and of a TempleOSRS group in an option that is
// met; nobody when the side was finished another way (the items of an either-or tile). Whoever gains more
// afterwards changes nothing, since a side with a `top` is never listed again.
// progress: as withTemple filled it in.
export function templeFirsts(
  board: Pick<Board, 'tiles' | 'dailyTiles' | 'startDate'>, team: Pick<Team, 'players'>, progress: TeamProgress, stats: Record<number, TempleStats | undefined>, now = Date.now(),
  bases?: TempleBases
): { tileId: string; flip: boolean; names: string[] }[] {
  const first = (tile: Tile, flip: boolean, side: TileSide, p?: SideProgress) => {
    const tileId = tile.id;
    if (!sideSkills(side).length || p?.top || !sideDone(side, p)) return [];
    const skills = side.type === 'temple'
      ? sideSkills(side)
      : (side.options ?? []).filter((o) => optionObtained(o, p) >= optionAmount(o)).flat().flatMap((g) => g.templeSkill ?? []);
    return [{ tileId, flip, names: [...new Set(skills.flatMap((skill) => templeTop(team, templeSince(tile, skill, stats, bases)).names))] }];
  };
  return openTiles(board, now).flatMap((t) => {
    const p = progress[t.id];
    return [...first(t, false, t, p?.front), ...(p?.flipped && t.flip ? first(t, true, t.flip, p.flip) : [])];
  });
}

// The sides TempleOSRS counts for that carry a `top` but are not done: a tile of the day that went back to 0
// because gains from before its day stopped counting, or a tile whose number was raised. The name was true for
// a finish that no longer stands, so the worker takes it off and the next finish names who is first then.
export function templeStale(
  board: Pick<Board, 'tiles' | 'dailyTiles' | 'startDate'>, progress: TeamProgress, now = Date.now()
): { tileId: string; flip: boolean }[] {
  const stale = (side: TileSide, p?: SideProgress) => sideSkills(side).length > 0 && !!p?.top && !sideDone(side, p);
  return openTiles(board, now).flatMap((t) => {
    const p = progress[t.id];
    return [...(stale(t, p?.front) ? [{ tileId: t.id, flip: false }] : []), ...(p?.flipped && t.flip && stale(t.flip, p.flip) ? [{ tileId: t.id, flip: true }] : [])];
  });
}

// Archived: the worker refuses edits after this, except from admins.
export const isEnded = (board: Pick<Board, 'endDate'>) => Date.parse(board.endDate) < Date.now();
// Before the start, captains cannot save progress yet (the worker refuses it); whoever has Progress still can.
export const isStarted = (board: Pick<Board, 'startDate'>) => Date.parse(board.startDate) <= Date.now();

type Viewer = { id: number; isAdmin: boolean } | null | undefined;

// Who may see a board. The worker enforces it; captainIds are every team's captain account ids.
// Editors see it whatever the visibility, since they help build it.
export const canView = (
  board: { visibility?: Board['visibility']; captainsSeePrivate?: boolean; ownerId: number; captainIds: number[]; editorIds?: number[] },
  viewer?: Viewer
): boolean =>
  !board.visibility ||
  !!viewer?.isAdmin ||
  viewer?.id === board.ownerId ||
  (!!viewer && !!board.editorIds?.includes(viewer.id)) ||
  ((board.visibility === 'draft' || !!board.captainsSeePrivate) && !!viewer && board.captainIds.includes(viewer.id));

// Owner-only actions (delete, managing editors) check this, never "has every perm",
// so an editor granted everything is still not the owner.
export const isOwnerOf = (board: { ownerId?: number }, viewer?: Viewer): boolean =>
  !!viewer && (viewer.isAdmin || viewer.id === board.ownerId);

export function permsOf(board: { ownerId?: number; editors?: { userId?: number; perms: Perm[] }[] }, viewer?: Viewer): Perm[] {
  if (!viewer) return [];
  if (isOwnerOf(board, viewer)) return [...PERMS];
  return board.editors?.find((e) => e.userId === viewer.id)?.perms ?? [];
}

// "View as": whoever reads every side of a board (the Tiles or Progress permission) may look at it as a player of
// one team does, without spoilers.
export const canViewAs = (perms: Perm[]): boolean => perms.includes('tiles') || perms.includes('progress');

// The board fields each settings permission covers.
export const PERM_FIELDS: Partial<Record<Perm, (keyof Board)[]>> = {
  general: ['title', 'description', 'rules', 'rulesLabel', 'size', 'startDate', 'endDate', 'timezone', 'visibility', 'dropMin', 'shotMin', 'skillingActivity', 'skillShots', 'kcShots', 'plugin', 'templeosCompetitionId'],
  tiles: ['tiles', 'dailyTiles', 'events', 'petsExcluded'],
  scoring: ['rowBonus', 'columnBonus', 'diagonalBonus', 'flipEnabled', 'flipMode', 'flipDisplay', 'flipLineDouble', 'flipDropsBefore'],
  teams: ['teams', 'effects', 'participants', 'pickOrder', 'pickSequence'],
  prize: ['buyIn', 'donations', 'buyInFrom'],
  theme: ['theme'],
};

// An editor's save: starts from the stored board and takes only the granted fields from theirs.
// Deny by default, so a field added to Board later stays owner-only until it is mapped above.
export function mergeAllowed<T extends object>(stored: T, incoming: T, perms: Perm[]): T {
  const out: any = { ...stored };
  for (const perm of perms) for (const field of PERM_FIELDS[perm] ?? []) out[field] = (incoming as any)[field];
  return out;
}

// Of any: the group counts its items together, never past its own number.
// Of each: every item counts up to its own number.
export function groupObtained(group: ItemGroup, p?: SideProgress): number {
  const entry = group.templeSkill !== undefined ? templeEntry(group.templeSkill) : group.valueFrom ? valueEntry(group.valueFrom) : group.killsFrom ? killsEntry(group.killsFrom) : undefined;
  if (entry) {
    const gained = p?.obtained.find((o) => o.name === entry)?.obtained;
    return Math.min(group.count, Number(gained) || 0);
  }
  const need = group.need;
  const got = (p?.obtained ?? []).reduce((sum, o) => {
    if (!group.items.includes(o.name)) return sum;
    const n = Number(o.obtained) || 0;
    return sum + (need ? Math.min(n, need[o.name] ?? 0) : n);
  }, 0);
  return need ? got : Math.min(group.count, got);
}

export const groupAmount = (group: ItemGroup): number => {
  const need = group.need;
  return need ? group.items.reduce((sum, i) => sum + (need[i] ?? 0), 0) : group.count;
};

// How a group reads: "2 of any", "1 of each" while every item needs the same, "All of" once the numbers differ.
// One item is neither any nor each: "1 of", and the item under it.
// A TempleOSRS group reads "Venenatis kills": templeGroupLabel in models/temple.ts, which knows the names.
export function groupLabel(group: ItemGroup): string {
  if (group.valueFrom) return valueLabel(group.valueFrom, group.count);
  if (group.killsFrom) return `${group.count.toLocaleString()} ${group.killsFrom} kill${group.count === 1 ? '' : 's'}`;
  const need = group.need;
  if (group.items.length === 1) return `${groupAmount(group).toLocaleString()} of`;
  if (!need) return `${group.count.toLocaleString()} of any`;
  const first = need[group.items[0]];
  return group.items.every((i) => need[i] === first) ? `${(first ?? 0).toLocaleString()} of each` : 'All of';
}

// How an option's groups are shown: its single items ("1 of" one item each, joined by "and") as one "of each"
// group, where the first of them stood, so they take one row and not a heading each. Only the look: an item
// counts up to its own number either way. An option with one single item stays as it is.
export function shownGroups(option: ItemGroup[]): ItemGroup[] {
  const single = (g: ItemGroup) => g.templeSkill === undefined && !g.valueFrom && g.items.length === 1;
  const singles = option.filter(single);
  if (singles.length < 2) return option;
  const each: ItemGroup = { count: 0, items: singles.map((g) => g.items[0]), need: Object.fromEntries(singles.map((g) => [g.items[0], groupAmount(g)])) };
  return option.flatMap((g) => (!single(g) ? [g] : g === singles[0] ? [each] : []));
}

export const optionObtained = (option: ItemGroup[], p?: SideProgress): number => option.reduce((sum, g) => sum + groupObtained(g, p), 0);
export const optionAmount = (option: ItemGroup[]): number => option.reduce((sum, g) => sum + groupAmount(g), 0);

// Every item the options name, once, in the order they first appear: the rows a captain fills in.
export const optionItems = (options: ItemGroup[][]): string[] => [...new Set(options.flat().flatMap((g) => g.items))];

// A side with options shows the option closest to done; the first one on a tie.
export const closestOption = (options: ItemGroup[][], p?: SideProgress): ItemGroup[] =>
  options.reduce((best, o) => (optionObtained(o, p) / optionAmount(o) > optionObtained(best, p) / optionAmount(best) ? o : best));

// Counted per item, an item only counts up to its own number, so 4 helms don't finish a 4-piece set.
export function sideObtained(side: TileSide, p?: SideProgress): number {
  if (side.options?.length) return optionObtained(closestOption(side.options, p), p);
  return (p?.obtained ?? []).reduce((sum, o) => {
    const n = Number(o.obtained) || 0;
    return sum + (side.need ? Math.min(n, side.need[o.name] ?? 0) : n);
  }, 0);
}

// What sideObtained is counted against: with options, the total of the option closest to done.
export function sideAmount(side: TileSide, p?: SideProgress): number {
  return side.options?.length ? optionAmount(closestOption(side.options, p)) : side.amount;
}

export function sideDone(side: TileSide, p?: SideProgress): boolean {
  if (!p) return false;
  if (p.planned) return true;
  if (side.type === 'custom') return !!p.completed;
  return sideObtained(side, p) >= sideAmount(side, p);
}

// A side's options as the plugin's window lists them, each with its groups (user, 2026-11-30); none on a side with one
// option of one group, its items say it all. A TempleOSRS group's label is its number until gameIcons (temple.ts) names it.
export function pluginOptions(side: TileSide, p?: SideProgress) {
  const options = side.type === 'items' ? (side.options ?? []).map(shownGroups) : [];
  if (options.length < 2 && (options[0]?.length ?? 0) < 2) return undefined;
  return options.slice(0, 10).map((o) => o.slice(0, 10).map((g) => ({
    label: (g.valueFrom ? valueLabel(g.valueFrom) : g.killsFrom ? `${g.killsFrom} kills` : g.items.length === 1 ? g.items[0] : g.templeSkill === undefined ? groupLabel(g) : '').slice(0, 100),
    have: groupObtained(g, p),
    need: groupAmount(g),
    ...(g.templeSkill !== undefined && { templeSkill: g.templeSkill }),
    ...(g.items.length && {
      items: g.items.slice(0, 20).map((name) => ({ name: name.slice(0, 100), have: Number(p?.obtained.find((x) => x.name === name)?.obtained) || 0, ...(g.need?.[name] !== undefined && { need: g.need[name] }) })),
    }),
  })));
}

// The board as the Cabbingo plugin's in-game window shows it (DinkTeam.board): the team's own grid and every team's
// points. Only the side each tile shows to its own team, so another team's flips never go out. wait: only drops
// waiting for a captain finish it (waiting: progress with those drops added, withWaiting). Not for snakes and ladders.
// bonus: the tiles of the day not yet over, with their day's from and to (the plugin worker's GET leaves out the ones
// still to come, as no sync runs when a day starts); events: the team's random events not yet over, manual and fired.
export function pluginBoard(
  board: ScoredBoard & Pick<Board, 'startDate' | 'effects' | 'events' | 'flipDisplay'> & { teams: Pick<Team, 'id' | 'name'>[] },
  progress: Record<string, Record<string, Progress>>,
  waiting: Record<string, Record<string, Progress>>,
  teamId: string,
  fired: FiredEvent[] = [],
  now = Date.now(),
) {
  const own = progress[teamId] ?? {};
  const tileOf = (t: Tile) => {
    const p = own[t.id];
    const side = activeSide(t, p);
    const flipped = side !== t;
    const sp = flipped ? p?.flip : p?.front;
    const wp = waiting[teamId]?.[t.id];
    const done = sideDone(side, sp);
    const options = pluginOptions(side, sp);
    return {
      // the side's id as kcGoals names it, so the plugin can count a kill on the window before the server has it
      id: flipped ? `${t.id}:flip` : t.id,
      title: side.title.slice(0, 100),
      points: flipped ? t.points * 2 : t.points,
      img: (side.tileImg ?? '').length <= 500 ? side.tileImg || '' : '', // the worker sends it through gameIcons (temple.ts)
      have: side.type === 'custom' ? 0 : sideObtained(side, sp),
      need: side.type === 'custom' ? 0 : sideAmount(side, sp),
      ...(done && { done: true as const }),
      ...(!done && sideDone(side, flipped ? wp?.flip : wp?.front) && { wait: true as const }),
      ...(flipped && { flipped: true as const }),
      ...(side.description && { description: side.description.slice(0, 300) }),
      ...(pluginRules(side).length && { rules: pluginRules(side) }),
      // what the tile wants, under its progress (user, 2026-11-15: the title alone did not say): each item with what the
      // team has of it (and its own number, when it has one), or what a count tile counts
      ...(side.type === 'items' && side.items?.length && {
        items: side.items.slice(0, 20).map((name) => {
          const need = side.need?.[name] ?? (side.items!.length === 1 && !side.options?.length ? side.amount : undefined);
          return { name: name.slice(0, 100), have: Number(sp?.obtained.find((o) => sameName(o.name, name))?.obtained) || 0, ...(need !== undefined && { need }) };
        }),
      }),
      ...(options && { options }),
      // what a count tile counts: "Vorkath kills"; a TempleOSRS side's number, named by gameIcons (models/temple.ts)
      ...(side.type === 'kc' && side.killsFrom && { counts: `${side.killsFrom.slice(0, 100)} kills` }),
      ...(side.type === 'temple' && side.templeSkill !== undefined && { templeSkill: side.templeSkill }),
    };
  };
  return {
    size: board.size,
    // a row's and a column's bonus, for the window's line markers (a done line's own points come in finished)
    rowBonus: board.rowBonus,
    columnBonus: board.columnBonus,
    tiles: board.tiles.map(tileOf),
    bonus: (board.dailyTiles ?? [])
      .filter((t) => now < dayStart(board, t.day + 1))
      .slice(0, 60)
      .map((t) => ({ ...tileOf(t as Tile), from: dayStart(board, t.day), to: dayStart(board, t.day + 1) })),
    events: [...(board.effects ?? []), ...firedEffects(board, fired)]
      .filter((e) => e.teamId === teamId && now < effectEnd(e))
      .slice(0, 10)
      .map((e) => ({ title: (e.title ?? '').slice(0, 100), text: e.text.slice(0, 300), from: Date.parse(e.start), to: effectEnd(e) })),
    // id: a click on a team in the plugin's Standings asks for that team's board (viewedBoard)
    teams: board.teams.slice(0, 50).map((t) => ({ id: t.id.slice(0, 50), name: t.name.slice(0, 50), points: totalPoints(board, progress[t.id] ?? {}), ...(t.id === teamId && { own: true as const }) })),
    // every team reads every flipped side (Board.flipDisplay); else viewedBoard hides another team's flips
    ...(board.flipDisplay === 'everyone' && { flipsOpen: true as const }),
  };
}
// A roll as both workers pass it on for the plugin's window: squareName numbers (0 = Start, the last + 1 = End)
export type PluginMove = { roll: number; from: number; landed: number; to: number };

// Snakes and ladders: the whole road in the window (user, 2026-11-30): every square as a tile with the team's progress
// on it (path; without a title on a blank start square, blankSquare), so a click on one shows its details, with the
// snakes and ladders over it (jumps), the square the team stands on (no tile on Start and End), its rolls, newest first, and every team by place with its pawn's colour (pawn: its place in the
// board's team list, PAWNS). moves: this team's, without undone ones; rollers: the players who may roll for it.
export function snakesBoard(
  board: Parameters<typeof pluginBoard>[0] & Blank,
  progress: Record<string, Record<string, Progress>>,
  waiting: Record<string, Record<string, Progress>>,
  teamId: string,
  moves: PluginMove[],
  now = Date.now(),
  rollers: string[] = [],
) {
  const end = board.tiles.length + 1, at = snakesAt(board, progress[teamId]).square;
  const all = pluginBoard({ ...board, dailyTiles: [] }, progress, waiting, teamId, [], now);
  return {
    ...all,
    tiles: all.tiles.slice(Math.max(0, at - 1), at),
    snakes: true as const,
    size: 1,
    square: at,
    squares: board.tiles.length,
    jumps: (board.jumps ?? []).slice(0, 30).map(({ from, to }) => ({ from, to })),
    path: all.tiles.map((t, i) => (blankSquare(board, i) ? { id: t.id, title: '', points: 0, img: '', have: 0, need: 0 } : t)),
    moves: moves.slice(0, 100).map(({ roll, from, landed, to }) => ({ roll, from, landed, to })),
    rollers: rollers.slice(0, 500).map((n) => rsnKey(n).slice(0, 12)), // (a RuneScape name has 12 letters at most)
    teams: snakesPlaces(board, progress).slice(0, 50).map((x) => ({
      id: x.team.id.slice(0, 50), name: x.team.name.slice(0, 50), points: x.square,
      where: x.square === end ? 'Finished' : x.square ? `Square ${x.square}` : 'Start', pawn: board.teams.findIndex((t) => t.id === x.team.id), ...(x.team.id === teamId && { own: true as const }),
    })),
  };
}
export type PluginBoard = ReturnType<typeof pluginBoard> | ReturnType<typeof snakesBoard>;

// Another team's in-game board as a team's plugin may see it (GET /plugin/<key>/board/<team>): its grid, its tiles of
// the day that have started (with its progress on them) and its random events (user, 2026-11-26: see how far the other
// team is and what it must follow). A side it flipped that the viewer's own team has not flipped too reads "Flipped
// tile" with its points and done only, the rule hideFlips follows on the site; open (flipDisplay everyone, or the bingo
// has ended) shows every side.
type PluginTile = PluginBoard['tiles'][number];
export function viewedBoard(
  own: Pick<PluginBoard, 'tiles'> & Partial<Pick<PluginBoard, 'bonus'>>,
  other: Pick<PluginBoard, 'size' | 'rowBonus' | 'columnBonus' | 'tiles'> & Partial<Pick<PluginBoard, 'bonus' | 'events'>>,
  open: boolean,
  now = Date.now(),
) {
  const mine = new Set([...own.tiles, ...(own.bonus ?? [])].filter((t) => t.flipped).map((t) => t.id));
  const shown = (t: PluginTile): PluginTile =>
    !t.flipped || open || mine.has(t.id)
      ? t
      : { id: t.id, title: FLIPPED_TILE.title, points: t.points, img: '', have: 0, need: 0, ...(t.done && { done: true as const }), flipped: true };
  return {
    size: other.size,
    rowBonus: other.rowBonus,
    columnBonus: other.columnBonus,
    tiles: other.tiles.map(shown),
    bonus: (other.bonus ?? []).filter((b) => b.from <= now).map((b) => ({ ...shown(b), from: b.from, to: b.to })),
    events: other.events ?? [],
  };
}

// A side's rules as the board's panel lists them (TileInfo.allRules), in plain lines for the game: no colour tags,
// no "* " bullet marks. At most 20 lines of 200 characters.
export function pluginRules(side: TileSide): string[] {
  const food = (f: FoodRule | undefined, name: string) => (!f ? [] : [f.mode === 'none' ? `No ${name.toLowerCase()}` : `${name}: ` + foodText(f).replace(/^./, (c) => c.toLowerCase())]);
  const own = side.type !== 'kc' ? [] : [...food(side.food, 'Food'), ...food(side.potions, 'Potions'), ...gearLines(side)];
  return [...own, ...side.rules.flatMap((r) => r.split('\n'))]
    .map((r) => r.replace(/\[\/?(color|u|s)(=\w+)?\]/g, '').replace(/^\s*\*\s+/, '').trim())
    .filter((r) => r)
    .slice(0, 20)
    .map((r) => r.slice(0, 200));
}

// The sides a team has finished, by Dink goal id (the tile's id, ':flip' added for its flipped side): their dry
// streaks stop (user, 2026-10-29).
export function doneGoals(tiles: Tile[], progress: Record<string, Progress>): string[] {
  return tiles.flatMap((t) => {
    const p = progress[t.id];
    return [...(sideDone(t, p?.front) ? [t.id] : []), ...(p?.flipped && t.flip && sideDone(t.flip, p.flip) ? [`${t.id}:flip`] : [])];
  });
}

// How full a side's band is: a ticked side is all or nothing.
export function sidePercent(side: TileSide, p?: SideProgress): number {
  if (side.type === 'custom') return sideDone(side, p) ? 100 : 0;
  return percentOf(sideObtained(side, p), sideAmount(side, p));
}

export function tilePoints(board: Pick<Board, 'flipMode'>, tile: Tile, p?: Progress): number {
  if (!p || !sideDone(tile, p.front)) return 0;
  if (!p.flipped || !tile.flip) return tile.points;
  if (sideDone(tile.flip, p.flip)) return tile.points * 2;
  return board.flipMode === 'all-or-nothing' ? 0 : tile.points;
}

// Why a tile gave a player its points, per side (flip: the flipped side): how many of their approved drops went to
// it, whether a captain named them under "Completed by" (by), and whether they were first on its TempleOSRS count (top).
export interface PointsWhy {
  flip?: true;
  drops?: number;
  by?: true;
  top?: true;
}
export interface PointsFrom {
  tileId: string;
  points: number;
  why: PointsWhy[];
}

// The tiles behind each player's points, for the list in Team Statistics, the most points first. Every player who
// helped finish a side of a tile gets that side's points in full, so the players' points can add up to more than
// their team's: the players with an approved drop on that side, the players a captain named under "Completed by"
// and whoever was first on a TempleOSRS count (`top`). A flipped side scores only once it is done, so a drop that
// went to it gives nothing before then, even when the front scores. What a captain typed in without a name
// belongs to no one, and neither do the row and column bonuses.
// helpers: tile id -> one entry per approved drop that went to that tile: the player (rsnKey) and the side
export function playerTiles(
  board: Pick<Board, 'tiles' | 'dailyTiles' | 'flipMode'>, progress: Record<string, Progress>, helpers: Record<string, { rsn: string; flip?: boolean }[]>
): Record<string, PointsFrom[]> {
  const out: Record<string, PointsFrom[]> = {};
  const tiles: Tile[] = [...board.tiles, ...(board.dailyTiles ?? [])];
  for (const tile of tiles) {
    const p = progress[tile.id];
    const worth = tilePoints(board, tile, p);
    if (!worth) continue;
    const why: Record<string, PointsWhy[]> = {};
    const side = (rsn: string, flip: boolean) => {
      const sides = (why[rsn] ??= []);
      return sides.find((w) => !!w.flip === flip) ?? sides[sides.push(flip ? { flip: true } : {}) - 1];
    };
    for (const h of helpers[tile.id] ?? []) {
      const w = side(h.rsn, !!h.flip);
      w.drops = (w.drops ?? 0) + 1;
    }
    const named = (s: TileSide, sp: SideProgress | undefined, flip: boolean) => {
      if (!sideDone(s, sp)) return;
      for (const n of sp?.by ?? []) side(rsnKey(n), flip).by = true;
      for (const n of sp?.top ?? []) side(rsnKey(n), flip).top = true;
    };
    named(tile, p!.front, false);
    if (p!.flipped && tile.flip) named(tile.flip, p!.flip, true);
    // tilePoints is the front's points plus the flipped side's once that is done (zero on all-or-nothing until then)
    const flipWorth = p!.flipped && tile.flip && sideDone(tile.flip, p!.flip) ? tile.points : 0;
    const worthOf = (w: PointsWhy) => (w.flip ? flipWorth : worth - flipWorth);
    for (const [rsn, sides] of Object.entries(why)) {
      const scored = sides.filter((w) => worthOf(w) > 0).sort((a, b) => +!!a.flip - +!!b.flip);
      if (scored.length) (out[rsn] ??= []).push({ tileId: tile.id, points: scored.reduce((sum, w) => sum + worthOf(w), 0), why: scored });
    }
  }
  for (const list of Object.values(out)) list.sort((a, b) => b.points - a.points);
  return out;
}

export const RULES_LABEL = 'Bingo Rulez';

// 1st, 2nd, 3rd, 4th, 11th, 21st
export const ordinal = (n: number) => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');

// Every team with its points and its place, in the board's own order (the buttons never swap when the lead changes).
// Equal points share a place and the next one is skipped (1st, 1st, 3rd). Before anyone has points nobody has a
// place (0). index is the team's position on the board.
export function teamPlaces(board: Board, progress: Record<string, Record<string, Progress>>) {
  const scored = board.teams.map((team, index) => ({ team, index, points: totalPoints(board, progress[team.id] ?? {}) }));
  const any = scored.some((s) => s.points > 0);
  return scored
    .map((s) => ({ ...s, place: any ? 1 + scored.filter((o) => o.points > s.points).length : 0 }));
}

// The team a board opens on, as its position on the board: the viewer's own team (its captain, or a player under
// the account name or one of the account's RuneScape names), else the first team in the lead.
export function openingTeam(board: Board, progress: Record<string, Record<string, Progress>>, viewer?: { username: string; rsns?: { name: string }[] } | null): number {
  const names = new Set(viewer ? [viewer.username, ...(viewer.rsns ?? []).map((r) => r.name)].map(rsnKey) : []);
  const own = board.teams.findIndex((t) => [...t.captains, ...t.players].some((n) => names.has(rsnKey(n))));
  return own >= 0 ? own : teamPlaces(board, progress).find((p) => p.place === 1)?.index ?? 0;
}

// Who reads a team's plan: everyone once the captain made it public; else its captains, its players (under the
// account name or one of the account's RuneScape names) and whoever may update every team's progress.
// ponytail: a claimed RuneScape name is not verified, so a rival who claims a free name on the player list reads
// the plan too (accepted by the owner, 2026-10-05). Verify names if that ever matters.
export function seesPlan(team: Pick<Team, 'players' | 'plan'>, viewer?: { captain: boolean; progress: boolean; names: string[] } | null): boolean {
  if (team.plan?.public) return true;
  if (!viewer) return false;
  const names = new Set(viewer.names.map(rsnKey));
  return viewer.progress || viewer.captain || team.players.some((p) => names.has(rsnKey(p)));
}

// A change to a team's plan, cleaned: only what the change names is replaced. Priority and low priority tiles are
// tiles on the grid, each once, and a tile is one or the other: the list the change names wins. The notes are cut
// to their limit.
export function planWith(board: Pick<Board, 'tiles'>, plan: TeamPlan | undefined, change: { priority?: unknown; low?: unknown; note?: unknown; public?: unknown }): TeamPlan {
  const ids = new Set(board.tiles.map((t) => t.id));
  const tiles = (named: unknown, old: string[] = []) => (Array.isArray(named) ? [...new Set(named.filter((id): id is string => ids.has(id)))] : old);
  const low = tiles(change.low, plan?.low);
  const priority = tiles(change.priority, plan?.priority).filter((id) => !Array.isArray(change.low) || !low.includes(id));
  const kept = low.filter((id) => !priority.includes(id));
  return {
    ...plan,
    priority,
    low: kept.length ? kept : undefined,
    note: typeof change.note === 'string' ? change.note.slice(0, PLAN_NOTE_MAX) : plan?.note ?? '',
    public: (typeof change.public === 'boolean' ? change.public : plan?.public) || undefined,
  };
}

// The name a viewer plays as on a team (account name or one of its RuneScape names), for Interested; a captain who
// does not play goes by the account name. None: not on the team.
export function memberName(team: Pick<Team, 'players' | 'captains'>, viewer?: { username: string; rsns?: { name: string }[] } | null): string | null {
  if (!viewer) return null;
  const names = [viewer.username, ...(viewer.rsns ?? []).map((r) => r.name)];
  const keys = new Set(names.map(rsnKey));
  return team.players.find((p) => keys.has(rsnKey(p))) ?? (team.captains.some((c) => sameName(c, viewer.username)) ? viewer.username : null);
}

// What a captain's save added to a tile, for Recent activity: the counts that went up on the side being worked on,
// gp apart, and whether the save finished it. Nothing for a flip, a correction down, or a save that changed nothing.
export function progressGain(tile: Tile, prev: Progress, next: Progress): Pick<Activity, 'flip' | 'items' | 'gp' | 'done'> | null {
  if (!!prev.flipped !== !!next.flipped) return null;
  const flip = !!next.flipped && !!tile.flip;
  const side = flip ? tile.flip! : tile;
  const before = flip ? prev.flip : prev.front, after = flip ? next.flip : next.front;
  const had = new Map((before?.obtained ?? []).map((o) => [o.name, Number(o.obtained) || 0]));
  const up = (after?.obtained ?? [])
    .map((o) => ({ name: o.name, quantity: (Number(o.obtained) || 0) - (had.get(o.name) ?? 0) }))
    .filter((o) => o.quantity > 0 && !o.name.startsWith('TempleOSRS:'));
  const items = up.filter((o) => !o.name.startsWith('Drop value:')).map((o) => (o.name.startsWith(KILLS) ? { ...o, name: `${o.name.slice(KILLS.length)} kill` } : o));
  const gp = up.reduce((sum, o) => sum + (o.name.startsWith('Drop value:') ? o.quantity : 0), 0);
  const done = !sideDone(side, before) && sideDone(side, after);
  if (!items.length && !gp && !done) return null;
  return { flip: flip || undefined, items: items.length ? items : undefined, gp: gp || undefined, done: done || undefined };
}

// Recent activity says "completed" only while that side is still done, and only on its newest finish: a finish
// a captain took back reads as progress. TempleOSRS finishes come from real data and stay as they are.
// list: newest first.
export function activityStanding(board: Pick<Board, 'tiles' | 'dailyTiles'>, progress: Record<string, TeamProgress>, list: Activity[]): Activity[] {
  const told = new Set<string>();
  return list.map((a) => {
    if (!a.done || a.kind === 'temple') return a;
    const key = `${a.teamId}:${a.tileId}:${!!a.flip}`;
    const tile = ([...board.tiles, ...(board.dailyTiles ?? [])] as Tile[]).find((t) => t.id === a.tileId);
    const side = a.flip ? tile?.flip : tile;
    const p = progress[a.teamId]?.[a.tileId];
    const stands = !told.has(key) && !!side && sideDone(side, a.flip ? p?.flip : p?.front);
    told.add(key);
    return stands ? a : { ...a, done: undefined };
  });
}

// Who added how much to a team session, most first: "8 kills", "28M gp"
export function activityBy(a: Pick<Activity, 'by' | 'gp'>): { name: string; amount: string }[] {
  return Object.entries(a.by ?? {}).filter(([, n]) => n > 0).sort((x, y) => y[1] - x[1])
    .map(([name, n]) => ({ name, amount: a.gp !== undefined ? `${shortNumber(n, 1e3)} gp` : `${n.toLocaleString('en-US')} kill${n === 1 ? '' : 's'}` }));
}

// What an entry of Recent activity says after the name: "got 2 x Venator shard", "got 14 Zulrah kills", "looted 14.2M gp",
// "completed the tile". A finish that was taken back and added nothing else: "progressed the tile".
export function activityText(a: Pick<Activity, 'kind' | 'items' | 'gp' | 'done'>): string {
  if (a.done) return 'completed the tile';
  if (!a.items?.length && !a.gp) return 'progressed the tile';
  const count = (n: number) => n.toLocaleString('en-US');
  const items = (a.items ?? []).map((i) => (/ kill$/.test(i.name) ? `${count(i.quantity)} ${i.name}${i.quantity === 1 ? '' : 's'}` : i.quantity === 1 ? i.name : `${count(i.quantity)} x ${i.name}`));
  if (a.gp) items.push(`${shortNumber(a.gp, 1e3)} gp`);
  return `${a.kind === 'drop' ? (a.items?.length ? 'got' : 'looted') : 'logged'} ${items.join(', ')}`;
}

// "just now", "12 min ago", "3 hours ago", "Yesterday 23:41", "5 Oct 14:05": when an entry of Recent activity happened.
// A gp session (from): "Today 12:00 - starting from Today 05:00".
export function activityWhen(ms: number, now = Date.now(), from?: number): string {
  if (from) return `${activityDay(ms, now)} - starting from ${activityDay(from, now)}`;
  const min = Math.floor((now - ms) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 6 * 60) return `${Math.floor(min / 60)} hour${min < 120 ? '' : 's'} ago`;
  return activityDay(ms, now);
}

// "Today 14:05", "Yesterday 23:41", "5 Oct 14:05"
function activityDay(ms: number, now: number): string {
  const date = new Date(ms);
  if (new Date(now - DAY).toDateString() === date.toDateString())
    return 'Yesterday ' + date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return savedWhen(ms, now, 'Today ');
}

// "1 Dec, 18:00": a start or an end, in the viewer's own time
export const dayTime = (date: string | number) => new Date(date).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// "today 14:05" or "5 Oct 14:05": when a team's notes were saved. today: what a time of today starts with.
export function savedWhen(ms?: number | null, now = Date.now(), today = 'today '): string {
  if (!ms) return '';
  const date = new Date(ms);
  const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return date.toDateString() === new Date(now).toDateString() ? today + time : `${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${time}`;
}

// What a row or column earns: nothing until every tile in it scores, then its bonus; double that (flipLineDouble)
// when every tile in it is flipped and its flipped side done, like a flipped tile itself.
// The two diagonals of the grid: from the top left, then from the top right
export const diagonals = (board: Pick<Board, 'size' | 'tiles'>): Tile[][] => {
  const n = board.size;
  return [Array.from({ length: n }, (_, i) => board.tiles[i * n + i]), Array.from({ length: n }, (_, i) => board.tiles[i * n + n - 1 - i])].filter((l) => l.every(Boolean));
};

export function lineBonus(board: Pick<Board, 'flipMode' | 'flipLineDouble'>, line: Tile[], progress: Record<string, Progress>, bonus: number): number {
  if (!line.every((t) => tilePoints(board, t, progress[t.id]) > 0)) return 0;
  const flipDone = (t: Tile) => !!progress[t.id]?.flipped && !!t.flip && sideDone(t.flip, progress[t.id].flip);
  return board.flipLineDouble && line.every(flipDone) ? bonus * 2 : bonus;
}

// Planning mode: what a captain tries a tile as, to see its points. done: the front done; flipped: flipped, its
// flipped side not done yet; flipDone: flipped and done. Marks only add to real progress, they never take it away.
export type PlanMark = 'done' | 'flipped' | 'flipDone';

// One team's progress with a plan on top, for the board to score and show; the live progress is not touched.
// A flipped tile needs a done front, so every mark plans the front done too.
export function withPlan(live: Record<string, Progress>, marks: Record<string, PlanMark>): Record<string, Progress> {
  const out = { ...live };
  for (const [id, mark] of Object.entries(marks)) {
    const p = live[id] ?? emptyProgress();
    const front: SideProgress = { ...p.front, planned: true };
    if (mark === 'done') out[id] = { ...p, front };
    else out[id] = { ...p, front, flipped: true, flip: { obtained: [], ...p.flip, ...(mark === 'flipDone' ? { planned: true as const } : {}) } };
  }
  return out;
}

// How many times an auto event is due for a team by now (see AutoWhen). A row or column counts once all its tiles
// score, like its bonus.
export function autoDue(board: Board, when: AutoWhen, n: number | undefined, progress: Record<string, Progress>): number {
  const N = board.size;
  const scores = (t: Tile) => tilePoints(board, t, progress[t.id]) > 0;
  const lines = (row: boolean) =>
    Array.from({ length: N }, (_, i) => (row ? board.tiles.slice(i * N, i * N + N) : board.tiles.filter((_, j) => j % N === i))).filter((l) => l.every(scores)).length;
  const flips = () => board.tiles.filter((t) => progress[t.id]?.flipped && t.flip && sideDone(t.flip, progress[t.id].flip)).length;
  switch (when) {
    case 'row1': return Math.min(1, lines(true));
    case 'col1': return Math.min(1, lines(false));
    case 'flip1': return Math.min(1, flips());
    case 'rows': return lines(true);
    case 'cols': return lines(false);
    case 'flips': return flips();
    case 'points': return totalPoints(board, progress) >= (n ?? Infinity) ? 1 : 0;
    case 'tiles': return doneGoals([...board.tiles, ...((board.dailyTiles ?? []) as Tile[])], progress).length >= (n ?? Infinity) ? 1 : 0;
  }
}

// A fired auto event as the board shows it, from the event it belongs to; none once the event is gone.
export function firedEffects(board: Pick<Board, 'events'>, fired: FiredEvent[]): Effect[] {
  return fired.flatMap((f) => {
    const e = board.events?.find((x) => x.id === f.eventId);
    return e?.auto ? [{ id: `auto:${f.eventId}:${f.teamId}:${f.n}`, teamId: f.teamId, eventId: e.id, title: e.title, icon: e.icon, text: e.text, start: new Date(f.at).toISOString(), hours: e.auto.hours, ...cleanGearRules(e) }] : [];
  });
}

// Every applied copy of a listed event takes the event's title, icon and text, so an edit reaches every team.
export const eventCopies = (board: Pick<Board, 'events' | 'effects'>): Effect[] | undefined =>
  board.effects?.map((x) => {
    const e = x.eventId ? board.events?.find((v) => v.id === x.eventId) : undefined;
    if (!e) return x;
    const { gear, carry, ...copy } = x;
    return { ...copy, title: e.title, icon: e.icon, text: e.text, ...cleanGearRules(e) };
  });

// progress: tile id -> Progress for one team
export type ScoredBoard = Pick<Board, 'size' | 'tiles' | 'dailyTiles' | 'rowBonus' | 'columnBonus' | 'diagonalBonus' | 'flipMode' | 'flipLineDouble'>;
export function totalPoints(board: ScoredBoard, progress: Record<string, Progress>): number {
  const n = board.size;
  let total = board.tiles.reduce((sum, t) => sum + tilePoints(board, t, progress[t.id]), 0);
  for (let i = 0; i < n; i++) {
    total += lineBonus(board, board.tiles.slice(i * n, i * n + n), progress, board.rowBonus);
    total += lineBonus(board, board.tiles.filter((_, j) => j % n === i), progress, board.columnBonus);
  }
  if (board.diagonalBonus) for (const line of diagonals(board)) total += lineBonus(board, line, progress, board.diagonalBonus);
  for (const t of board.dailyTiles ?? []) total += tilePoints(board, t, progress[t.id]);
  return total;
}

// An image link may be empty, an https: URL, or a path inside this app. Anything else --
// data:, javascript:, plain http:, or //another.host -- is refused. Note this still allows
// any https host: it stops the dangerous schemes, not third-party hosting.
export const imageLinkOk = (u: unknown): boolean =>
  typeof u === 'string' && (u === '' || u.startsWith('https://') || (!u.includes(':') && !u.startsWith('//')));

// A themed image ends up inside a CSS value, so on top of imageLinkOk it may not carry the
// characters that would close the url() and add declarations of their own.
export const cssUrl = (link: unknown): string | null =>
  imageLinkOk(link) && !/["'()\\\s]/.test(link as string) && link !== '' ? `url("${link}")` : null;

const HEX = /^#[0-9a-f]{6}$/i; // what <input type="color"> produces

export function validateTheme(t: BoardTheme): string | null {
  if (typeof t !== 'object') return 'Invalid theme';
  for (const field of ['bannerImg', 'bgImg', 'tileBg'] as const)
    if (t[field] && !cssUrl(t[field])) return 'Theme images must be an https:// link or a path in this app, without spaces or quotes';
  for (const field of ['panel', 'accent'] as const)
    if (t[field] && !HEX.test(t[field]!)) return 'Theme colours must be a hex colour like #1a2b3c';
  if (t.tileBgOpacity !== undefined && !(typeof t.tileBgOpacity === 'number' && t.tileBgOpacity >= 0.1 && t.tileBgOpacity <= 1)) return 'Tile background opacity must be between 10% and 100%';
  return null;
}

const validSide = (s: TileSide) =>
  typeof s?.title === 'string' &&
  (s.type === 'items' || s.type === 'custom' || s.type === 'temple' || s.type === 'value' || s.type === 'kc') &&
  (s.type !== 'kc' || (typeof s.killsFrom === 'string' && !!s.killsFrom.trim() && s.killsFrom.length <= 100)) &&
  [s.food, s.potions].every((f) => f === undefined ||
    (FOOD_MODES.includes(f?.mode) && Array.isArray(f.items) && f.items.length <= 50 && f.items.every((i) => typeof i === 'string' && !!i.trim()) &&
      (f.mode === 'none' || f.items.length > 0))) &&
  gearRulesOk(s) &&
  // TempleOSRS numbers its skills and bosses; the number ends up in the URL the worker fetches
  (s.type !== 'temple' || (Number.isInteger(s.templeSkill) && s.templeSkill! >= 0 && s.templeSkill! < 1000)) &&
  (s.type !== 'value' || validValue(s.valueFrom, s.valueItems)) &&
  Number.isFinite(s.amount) &&
  Array.isArray(s.rules) &&
  s.rules.every((r) => typeof r === 'string') &&
  (s.items === undefined || (Array.isArray(s.items) && s.items.every((i) => typeof i === 'string'))) &&
  (s.need === undefined || (!!s.items?.length && s.items.every((i) => Number.isInteger(s.need![i]) && s.need![i] >= 1))) &&
  (s.options === undefined || validOptions(s.options)) &&
  // Only from: at least one source
  (s.itemsFrom === undefined ||
    (s.type === 'items' && Array.isArray(s.itemsFrom) && s.itemsFrom.length >= 1 && s.itemsFrom.length <= 50 &&
      s.itemsFrom.every((f) => typeof f === 'string' && !!f.trim() && f.length <= 100)));

// A value goal names its source; its drop table may be empty (PvP has none).
const validValue = (from: unknown, items: unknown) =>
  typeof from === 'string' && !!from.trim() && from.length <= 100 &&
  (items === undefined || (Array.isArray(items) && items.length <= 300 && items.every((i) => typeof i === 'string')));

// At least one option, every option at least one group, every group at least one item.
// An item sits in only one group of an option, so one drop never counts twice.
const validOptions = (options: ItemGroup[][]) =>
  Array.isArray(options) &&
  options.length >= 1 &&
  options.length <= 20 &&
  options.every(
    (o) =>
      Array.isArray(o) &&
      o.length >= 1 &&
      o.length <= 20 &&
      o.every(
        (g) =>
          Number.isInteger(g?.count) &&
          g.count >= 1 &&
          Array.isArray(g.items) &&
          // a TempleOSRS group has a skill and no items, a value group a source and no items; every other group has items
          (g.templeSkill !== undefined
            ? g.valueFrom === undefined && g.items.length === 0 && Number.isInteger(g.templeSkill) && g.templeSkill >= 0 && g.templeSkill < 1000
            : g.valueFrom !== undefined
              ? g.items.length === 0 && validValue(g.valueFrom, g.valueItems)
              : g.killsFrom !== undefined
                ? g.items.length === 0 && typeof g.killsFrom === 'string' && !!g.killsFrom.trim() && g.killsFrom.length <= 100
                : g.items.length >= 1) &&
          g.items.every((i) => typeof i === 'string') &&
          (g.need === undefined || g.items.every((i) => Number.isInteger(g.need![i]) && g.need![i] >= 1))
      ) &&
      new Set(o.flatMap((g) => g.items)).size === o.flatMap((g) => g.items).length
  );

// A timezone name this runtime knows ("Europe/Amsterdam"); browsers and the worker carry the same list.
export function isZone(zone: unknown): zone is string {
  if (typeof zone !== 'string' || zone.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

// A snakes and ladders path's jumps: whole squares between 2 and the one before last, one jump per square,
// none ending where another starts, and each to another row of 10 (so it can be drawn between squares).
export function jumpsError(jumps: Jump[], squares: number): string | null {
  if (!Array.isArray(jumps) || jumps.length > 30) return 'A board can have at most 30 snakes and ladders';
  const ok = (n: unknown) => Number.isInteger(n) && (n as number) > 1 && (n as number) < squares;
  if (jumps.some((j) => !ok(j?.from) || !ok(j?.to))) return `Snakes and ladders go between squares 2 and ${squares - 1}`;
  if (jumps.some((j) => Math.floor((j.from - 1) / 10) === Math.floor((j.to - 1) / 10))) return 'A snake or ladder must go to another row';
  const starts = new Set(jumps.map((j) => j.from));
  if (starts.size !== jumps.length) return 'Only one snake or ladder per square';
  if (jumps.some((j) => starts.has(j.to))) return 'A snake or ladder cannot end where another one starts';
  return null;
}

// The snake or ladder that starts on a square (number from 1), and whether that square has a task (ladderTask, snakeTask).
export function jumpAt(board: Pick<Board, 'jumps' | 'ladderTask' | 'snakeTask'>, square: number): { jump: Jump; task: boolean } | undefined {
  const jump = board.jumps?.find((j) => j.from === square);
  return jump && { jump, task: !!(jump.to > jump.from ? board.ladderTask : board.snakeTask) };
}

// A square (index, 0 = square 1) a snake or ladder without a task starts on: blank, nobody stands there. The jump.
type Blank = Pick<Board, 'jumps' | 'ladderTask' | 'snakeTask'>;
export function blankSquare(board: Blank, i: number): Jump | undefined {
  const at = jumpAt(board, i + 1);
  return at && !at.task ? at.jump : undefined;
}
export const blankSquares = (board: Blank): number[] => (board.jumps ?? []).filter((j) => blankSquare(board, j.from - 1)).map((j) => j.from - 1);

// Where a roll from a square (0 = Start) ends: past the last square is End (the last + 1), else a snake or ladder there
// moves it on, unless its square has a task: then the team goes along once that is done (the worker's climb).
export function snakesMove(board: Pick<Board, 'squares' | 'jumps' | 'ladderTask' | 'snakeTask'>, from: number, roll: number): { landed: number; to: number } {
  const landed = Math.min((board.squares ?? 50) + 1, from + roll);
  const at = jumpAt(board, landed);
  return { landed, to: at && !at.task ? at.jump.to : landed };
}

// A square's progress once a team lands on it: kept (only the landing time is new), or from nothing with resetOnLand.
export const landedProgress = (board: Pick<Board, 'resetOnLand'>, prev: Progress | undefined, at: number): Progress =>
  board.resetOnLand || !prev ? { ...emptyProgress(), landedAt: at } : { ...prev, landedAt: at };

// The squares an undone roll landed on, as they go back (tile id -> Progress). prev: what moves.prev kept, a list in the
// order the team landed on them, so the first entry of a square wins; null: a roll from before it was kept, which loses
// its landing only.
export function undoneSquares(board: Pick<Board, 'tiles'>, progress: Record<string, Progress>, move: { landed_sq: number; to_sq: number; prev: string | null }): Record<string, Progress> {
  if (move.prev)
    return Object.fromEntries((JSON.parse(move.prev) as { tileId: string; p: Progress | null }[]).reverse().map(({ tileId, p }) => [tileId, p ?? emptyProgress()]));
  const n = board.tiles.length;
  return Object.fromEntries([...new Set([move.landed_sq, move.to_sq])].flatMap((square) => {
    const tile = board.tiles[Math.min(square, n) - 1], p = tile && progress[tile.id];
    if (!p) return [];
    const { landedAt, endAt, ...rest } = p;
    return [[tile.id, square > n ? { ...rest, landedAt } : rest]];
  }));
}

// A play-test (user, 2026-11-12): a team plays the path many times with random rolls, by the worker's own moves. How
// many rolls and how many squares it finishes on the way to End: the middle game and the middle 80% (10th to 90th).
// Every square landed on is finished, a task start square before its jump too; one landed on again counts again only
// with resetOnLand. A fixed seed, so the numbers stay put; kept per path, a page asks often.
export type SnakesSim = { rolls: [number, number, number]; squares: [number, number, number] };
const simKept = new Map<string, SnakesSim>();
export function snakesSim(board: Pick<Board, 'squares' | 'jumps' | 'ladderTask' | 'snakeTask' | 'resetOnLand'>, runs = 2000): SnakesSim {
  const key = JSON.stringify([board.squares, board.jumps, board.ladderTask, board.snakeTask, board.resetOnLand, runs]);
  const kept = simKept.get(key);
  if (kept) return kept;
  let seed = 7;
  const roll = () => 1 + Math.floor(((seed = (seed * 9301 + 49297) % 233280) / 233280) * 6);
  const end = (board.squares ?? 50) + 1, rolls: number[] = [], squares: number[] = [];
  for (let r = 0; r < runs; r++) {
    let at = 0, n = 0, done = 0;
    const had = new Set<number>();
    const finish = (sq: number) => { if (board.resetOnLand || !had.has(sq)) done++; had.add(sq); };
    while (at < end && n < 1000) {
      n++;
      const move = snakesMove(board, at, roll());
      if (move.landed >= end) break;
      const jump = jumpAt(board, move.landed);
      if (jump?.task) finish(move.landed);
      at = jump ? jump.jump.to : move.to;
      finish(at);
    }
    rolls.push(n);
    squares.push(done);
  }
  const mid = (list: number[]): [number, number, number] => {
    const s = [...list].sort((a, b) => a - b), q = (f: number) => s[Math.min(s.length - 1, Math.floor(f * s.length))];
    return [q(0.1), q(0.5), q(0.9)];
  };
  const out = { rolls: mid(rolls), squares: mid(squares) };
  simKept.set(key, out);
  return out;
}
// "A team needs about 14 rolls and 12 finished squares to reach the End. Most games take 9 to 21 rolls."
export const snakesLength = (sim: SnakesSim): string =>
  `A team needs about ${sim.rolls[1]} rolls and ${sim.squares[1]} finished squares to reach the End. Most games take ${sim.rolls[0]} to ${sim.rolls[2]} rolls.`;

// Random snakes and ladders for a path: about one per 7 squares, half of each, every one to another row, each square
// used once. rand: Math.random or a seeded one for tests.
export function randomJumps(squares: number, rand = Math.random): Jump[] {
  const want = Math.max(2, Math.round(squares / 7)), used = new Set<number>(), out: Jump[] = [];
  const pick = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
  for (let tries = 0; out.length < want && tries < 500; tries++) {
    const ladder = out.length % 2 === 0;
    const a = pick(2, squares - 11), b = pick(Math.floor((a - 1) / 10) * 10 + 11, Math.min(squares - 1, a + 40));
    const [from, to] = ladder ? [a, b] : [b, a];
    if (used.has(from) || used.has(to) || b >= squares || Math.floor((a - 1) / 10) === Math.floor((b - 1) / 10)) continue;
    used.add(from).add(to);
    out.push({ from, to });
  }
  return out.sort((x, y) => x.from - y.from);
}

// Snakes and ladders places: furthest along first; at the same square, whoever got there first.
export function snakesPlaces<T extends Pick<Team, 'id'>>(board: Pick<Board, 'tiles' | 'startDate'> & { teams: T[] }, progress: Record<string, Record<string, Progress>>) {
  const at = board.teams.map((t) => ({ team: t, ...snakesAt(board, progress[t.id]) }));
  at.sort((a, b) => b.square - a.square || a.since - b.since);
  return at.map((x) => ({ ...x, place: 1 + at.filter((o) => o.square > x.square).length }));
}

// A bingo lasts 2 calendar months at most (2026-11-14). Checked on a new board and on changed dates only, so a longer
// board made before keeps its End. The 3 hours of slack cover a summer/winter time change in the board's own zone,
// where "same wall time 2 months on" is an hour off in UTC.
export const TOO_LONG = 'A bingo can last 2 months at most.';
export function tooLong(startDate: string, endDate: string): boolean {
  const max = new Date(startDate);
  max.setUTCMonth(max.getUTCMonth() + 2);
  return Date.parse(endDate) > max.getTime() + 3 * 3_600_000;
}

export function validateBoard(b: Board): string | null {
  if (typeof b?.title !== 'string' || !b.title.trim()) return 'Title is required';
  if (b.mode !== undefined && b.mode !== 'solo' && b.mode !== 'snakes') return 'Unknown game mode';
  if (!Number.isInteger(b.size) || b.size < 3 || b.size > 10) return 'Size must be between 3 and 10';
  if (b.mode === 'snakes') {
    if (!SQUARE_COUNTS.includes(b.squares as number)) return `Squares must be one of ${SQUARE_COUNTS.join(', ')}`;
    const err = jumpsError(b.jumps ?? [], b.squares!);
    if (err) return err;
    if (b.rolls !== undefined && b.rolls !== 'anyone' && b.rolls !== 'captain') return 'Invalid choice of who rolls';
    if (b.look !== undefined && b.look !== 'wind') return 'Invalid look';
    if ([b.resetOnLand, b.ladderTask, b.snakeTask].some((v) => v !== undefined && v !== true)) return 'Invalid snakes and ladders setting';
    if (b.flipEnabled || b.dailyTiles?.length || b.events?.length || b.effects?.length) return 'Snakes and ladders has no flips, bonus tiles or random events';
  } else if (b.squares !== undefined || b.jumps !== undefined || b.rolls !== undefined || b.look !== undefined || b.resetOnLand !== undefined || b.ladderTask !== undefined || b.snakeTask !== undefined) return 'Squares are for snakes and ladders only';
  if (b.teamSize !== undefined && (b.teamSize !== 2 || b.mode !== 'solo')) return 'Duos are for solo or duo bingos only';
  if (!Array.isArray(b.tiles) || b.tiles.length !== tileCount(b)) return `Board needs exactly ${tileCount(b)} ${b.mode === 'snakes' ? 'squares' : 'tiles'}`;
  const bad = b.tiles.findIndex((t) => !validSide(t) || !Number.isFinite(t.points) || (t.flip && !validSide(t.flip)));
  if (bad >= 0) return `Tile ${bad + 1} is incomplete`;
  const badLink = b.tiles.findIndex((t) =>
    [t as TileSide, t.flip].some((s) => s && (!imageLinkOk(s.tileImg) || !imageLinkOk(s.bossSrc)))
  );
  if (badLink >= 0) return `Tile ${badLink + 1}: image links must start with https:// or be a path in this app`;
  const badWiki = b.tiles.findIndex((t) => [t as TileSide, t.flip].some((s) => s?.wiki !== undefined && !wikiUrl(s.wiki)));
  if (badWiki >= 0) return `Tile ${badWiki + 1}: the wiki link must be a page of oldschool.runescape.wiki`;
  if (new Set(b.tiles.map((t) => t.id)).size !== b.tiles.length || b.tiles.some((t) => typeof t.id !== 'string' || !t.id))
    return 'Tile ids must be unique';
  // a solo or duo bingo starts without entrants: they sign up themselves on the board page
  if (!Array.isArray(b.teams) || (!b.teams.length && b.mode !== 'solo')) return 'At least one team is required';
  if (b.teams.some((t) => typeof t?.id !== 'string' || !t.name)) return 'Every team needs a name';
  // Longer than this and the name no longer fits its button legibly. 24 rather than the
  // username cap of 20, so boards with an existing 23-character team name still save.
  // (a duo's name is two RuneScape names: "Zezima & Lynx Titan", up to 27)
  if (b.teams.some((t) => t.name.length > (b.mode === 'solo' ? 27 : 24))) return 'Team names must be 24 characters or fewer';
  if (b.teams.some((t) => !Array.isArray(t.captains) || t.captains.some((c) => typeof c !== 'string' || !c.trim())))
    return 'Captains must be usernames';
  if (b.teams.some((t) => t.accounts !== undefined && (typeof t.accounts !== 'object' || !t.accounts || Object.keys(t.accounts).length > 50 || Object.values(t.accounts).some((u) => typeof u !== 'string' || u.length > 100))))
    return 'Invalid account picks';
  if (new Set(b.teams.map((t) => t.id)).size !== b.teams.length) return 'Team ids must be unique';
  if (isNaN(Date.parse(b.startDate)) || isNaN(Date.parse(b.endDate))) return 'Invalid dates';
  if (Date.parse(b.endDate) <= Date.parse(b.startDate)) return 'End date must be after start date';
  if (b.timezone !== undefined && !isZone(b.timezone)) return 'Unknown timezone';
  if (b.flipMode !== 'all-or-nothing' && b.flipMode !== 'keep') return 'Invalid flip mode';
  if (b.visibility !== undefined && b.visibility !== 'draft' && b.visibility !== 'private') return 'Invalid visibility';
  if (b.dailyTiles !== undefined) {
    if (!Array.isArray(b.dailyTiles) || b.dailyTiles.length > 100) return 'A board can have at most 100 bonus tiles';
    const badDay = b.dailyTiles.find(
      (t) => !validSide(t) || !Number.isFinite(t.points) || !Number.isInteger(t.day) || t.day < 1 || typeof t.id !== 'string' || !t.id
    );
    if (badDay) return `Bonus tile on day ${badDay.day ?? ''} is incomplete`;
    if (b.dailyTiles.some((t) => !imageLinkOk(t.tileImg) || !imageLinkOk(t.bossSrc)))
      return 'Bonus tile: image links must start with https:// or be a path in this app';
    if (new Set(b.dailyTiles.map((t) => t.day)).size !== b.dailyTiles.length) return 'Only one bonus tile per day';
    // progress is keyed on the tile id, so a tile of the day may not share one with a board tile
    const ids = [...b.tiles, ...b.dailyTiles].map((t) => t.id);
    if (new Set(ids).size !== ids.length) return 'Tile ids must be unique';
  }
  // Kill count and Skilling tiles only the Cabbingo plugin can complete (Board.plugin, user 2026-11-09)
  if (!b.plugin) {
    const needs = (s?: TileSide) => (!s ? undefined : s.type === 'kc' ? 'Kill count' : skillOf(s) ? 'Skilling' : undefined);
    const i = b.tiles.findIndex((t) => needs(t) || needs(t.flip));
    if (i >= 0) return `Tile ${i + 1}: ${needs(b.tiles[i]) ?? needs(b.tiles[i].flip)} tiles need the Cabbingo plugin`;
    const day = b.dailyTiles?.find((t) => needs(t));
    if (day) return `Bonus tile on day ${day.day}: ${needs(day)} tiles need the Cabbingo plugin`;
  }
  if (b.effects !== undefined) {
    if (!Array.isArray(b.effects) || b.effects.length > 100) return 'A board can have at most 100 random events';
    const ok = (e: Effect) =>
      typeof e?.id === 'string' &&
      !!e.id &&
      b.teams.some((t) => t.id === e.teamId) &&
      typeof e.text === 'string' &&
      !!e.text.trim() &&
      (e.title === undefined || typeof e.title === 'string') &&
      (e.icon === undefined || imageLinkOk(e.icon)) &&
      !isNaN(Date.parse(e.start)) &&
      Number.isFinite(e.hours) &&
      e.hours > 0 &&
      gearRulesOk(e);
    if (!b.effects.every(ok)) return 'Every random event needs a team, a text and a duration';
    if (b.effects.some((e) => e.eventId !== undefined && typeof e.eventId !== 'string')) return 'Every random event needs a team, a text and a duration';
  }
  if (b.events !== undefined) {
    if (!Array.isArray(b.events) || b.events.length > 50) return 'A board can have at most 50 random events in its list';
    const ok = (e: RandomEvent) =>
      typeof e?.id === 'string' &&
      !!e.id &&
      typeof e.text === 'string' &&
      !!e.text.trim() &&
      e.text.length <= 500 &&
      (e.title === undefined || (typeof e.title === 'string' && e.title.length <= 100)) &&
      (e.icon === undefined || imageLinkOk(e.icon)) &&
      gearRulesOk(e) &&
      (e.auto === undefined ||
        (AUTO_WHEN.includes(e.auto?.when) &&
          Number.isFinite(e.auto.hours) &&
          e.auto.hours > 0 &&
          (!autoNeedsN(e.auto.when) || (Number.isInteger(e.auto.n) && e.auto.n! > 0))));
    if (!b.events.every(ok)) return 'Every random event needs a text; one that applies itself needs a duration (and a number for points or tiles)';
    if (new Set(b.events.map((e) => e.id)).size !== b.events.length) return 'Random event ids must be unique';
  }
  if (b.participants !== undefined) {
    if (!Array.isArray(b.participants) || b.participants.length > 500) return 'A board can have at most 500 participants';
    if (b.participants.some((p) => typeof p !== 'string' || !p.trim() || p.length > 100)) return 'Every participant needs a name';
  }
  if (b.buyInFrom !== undefined) {
    const paid = b.buyInFrom && typeof b.buyInFrom === 'object' ? Object.values(b.buyInFrom) : null;
    if (!paid || paid.length > 500 || paid.some((v) => v !== 'donations' && v !== 'none')) return 'Invalid buy-in';
  }
  if (b.pickOrder !== undefined && b.pickOrder !== 'snake') return 'Invalid pick order';
  if (b.pickSequence !== undefined && (!Array.isArray(b.pickSequence) || b.pickSequence.length > 50 || b.pickSequence.some((id) => typeof id !== 'string')))
    return 'Invalid pick order';
  if (b.editors !== undefined) {
    if (!Array.isArray(b.editors) || b.editors.length > 20) return 'A board can have at most 20 editors';
    const ok = (e: Editor) =>
      typeof e?.username === 'string' && !!e.username.trim() && Array.isArray(e.perms) && e.perms.every((p) => PERMS.includes(p));
    if (!b.editors.every(ok)) return 'Every editor needs an account name and valid permissions';
  }
  // The worker fetches each one when a board opens, and the free plan allows 50 fetches per request.
  if (templeSkills(b).length > 20) return 'A board can count at most 20 different TempleOSRS skills and bosses';
  // a square counts from when the team landed on it, TempleOSRS only gives the whole competition
  if (b.mode === 'snakes' && templeSkills(b).length) return 'Snakes and ladders has no TempleOSRS squares';
  if (templeSkills(b).length && !b.templeosCompetitionId) return 'TempleOSRS tiles need the competition ID on the General tab';
  if (b.petsExcluded !== undefined && (!Array.isArray(b.petsExcluded) || b.petsExcluded.length > 100 || b.petsExcluded.some((p) => typeof p !== 'string' || !p.trim() || p.length > 100)))
    return 'Pets that do not count must be at most 100 names';
  // (Dink keeps both as a Java int)
  const gp = (v: unknown) => v === undefined || (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 2_147_483_647);
  if (!gp(b.dropMin) || !gp(b.shotMin)) return "Dink's minimum values must be whole numbers of gp";
  if (b.theme) return validateTheme(b.theme);
  return null;
}

// Drops come in through the Dink RuneLite plugin: a player's Dink posts each loot drop, with a screenshot, to the
// Dink worker (drop-worker/), which sends it on to the team's Discord channel and tells the main worker about the
// drops that are on a tile. Shared by the app and both workers. Keep it dependency-free.

import type { GearRules, KcGoal, PluginBoard } from './bingo';

// One team as the Dink worker stores it. The main worker sends a board's teams again whenever they change.
export interface DinkTeam {
  key: string; // the secret in the team's Dink URL
  teamId: string;
  webhook: string; // the team's Discord webhook
  start: number; // ms epoch; drops outside the bingo are sent on to Discord but not reported
  end: number;
  players: string[]; // rsnKey'd
  items: string[]; // lower case
  // the items of its open Skilling sides, for the plugin's skill counts only, in groups with how many more of them
  // finish a side and the counts to go that want a screenshot (skillGoals in models/bingo.ts). Missing from a main
  // worker deployed before it; marks too.
  skill?: { id?: string; items: string[]; left: number; marks?: number[] }[];
  // value goals: sourceKey ('pvp' for player loot) -> the smallest drop value that is reported
  sources: Record<string, number>;
  // tiles of the day that are not over yet, each counted from `from` until `to`
  later: { from: number; to: number; items: string[]; sources: Record<string, number>; skill?: { items: string[]; left: number; marks?: number[] }[] }[];
  big: number; // the smallest drop that goes to the team's channel when it is on no tile
  logWebhook?: string; // a second, quiet channel for value drops too small for the team's channel; without it they get no screenshot
  // Bingo Wrapped's dry streaks: every tile side of the board that asks for items (both sides, tiles of the day too),
  // the same for every team. id: the tile's id, ':flip' added for its flipped side. items in lower case.
  goals?: DryGoal[];
  // the flipped sides among them this team plays: goal id -> since when (ms epoch; 0 for a flip from before flippedAt
  // was kept). A flipped side's dry streak counts only the team's kills from then on.
  flips?: Record<string, number>;
  // the goals among them this team has finished (doneGoals): their dry streaks stop
  done?: string[];
  // the same sides with their titles, for the Cabbingo plugin's "completed" popup
  name?: string; // the bingo's title, for our plugin's welcome popup
  // and the rows (row:i) and columns (col:i) whose bonus counts. wait: only drops that wait for a captain finish it
  finished?: { id: string; title: string; points: number; description?: string; wait?: true }[];
  // the kill count sides the team can still add to, with their food rule: the plugin checks each kill against them
  kc?: KcGoal[];
  // the team's random events with gear or inventory rules that have not ended: the plugin shows an infobox while
  // the player breaks one, from..to
  events?: ({ title: string; icon?: string; from: number; to: number } & GearRules)[];
  // the plugin's in-game board: the team's own grid and every team's points (pluginBoard), or its square and rolls (snakesBoard)
  board?: PluginBoard;
}
export interface DryGoal {
  id: string;
  title: string;
  items: string[];
}
export const DRY_GOALS_MAX = 400;

// Only a Discord webhook, so neither worker can be made to post anywhere else.
export const discordWebhookOk = (u: unknown): u is string =>
  typeof u === 'string' && /^https:\/\/(discord|discordapp)\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(u);

const DISCORD_FILE = /^https:\/\/(cdn\.discordapp\.com|media\.discordapp\.net)\/attachments\//;

// The screenshot in a message Discord returned. With Dink's rich embeds the picture sits in the embed and
// the message has no attachments; with plain text it is the attachment. Dink also adds an embed per item
// with the item's icon, which is not on Discord, so only a Discord attachment link counts.
export const discordImageLink = (message: any): string | undefined =>
  [...(message?.attachments ?? []).map((a: any) => a?.url), ...(message?.embeds ?? []).map((e: any) => e?.image?.url)]
    .find((u) => typeof u === 'string' && DISCORD_FILE.test(u));

// A Discord image link is signed for about a day: ex is when it runs out, in hex seconds.
// Anything that is not a Discord attachment link is dropped, since the link ends up in an <img>.
export function discordImage(u: unknown): { url: string | null; expires: number | null } {
  if (typeof u !== 'string' || u.length > 1000 || !DISCORD_FILE.test(u)) return { url: null, expires: null };
  const ex = parseInt(new URL(u).searchParams.get('ex') ?? '', 16);
  return { url: u, expires: Number.isFinite(ex) ? ex * 1000 : null };
}

// One kill as the Discord Loot Logger plugin posts it. That plugin has its own URL and its own filters, so the
// kills the gp lists and the drop value tiles count come through it and a player's Dink stays as they set it.
// It posts text, not data:
//   \n**Bob**:\n\n***Zulrah***:\n*2 x Coal* (300)\n*1 x Rune axe* (7,203)\n
// The name is there with the plugin's "Include Username", the values with its "Include Stack Value" (without
// them only coins count).
export interface LootPost {
  rsn?: string;
  source: string;
  items: { name: string; quantity: number; worth?: number }[]; // worth: the whole stack, in gp
}

// A stack's value as RuneLite writes it: every digit under 10,000, else the first three ("12.3K", "15.9M",
// "150M"), cut off and not rounded. So a stack counts for up to 1% less than it is worth, never more.
export function stackValue(text: string): number | undefined {
  const m = text.match(/^(\d[\d,]*(?:\.\d+)?)([KMB]?)$/);
  return m ? Math.round(Number(m[1].replace(/,/g, '')) * { '': 1, K: 1e3, M: 1e6, B: 1e9 }[m[2] as '' | 'K' | 'M' | 'B']) : undefined;
}

export function lootLoggerPost(content: unknown): LootPost | null {
  if (typeof content !== 'string') return null;
  // (the game puts no-break spaces in names)
  const lines = content.replace(/ /g, ' ').split('\n').map((l) => l.trim()).filter(Boolean);
  const rsn = lines[0]?.match(/^\*\*([^*]+)\*\*:$/)?.[1];
  const rest = rsn ? lines.slice(1) : lines;
  const source = rest[0]?.match(/^\*\*\*(.+)\*\*\*:$/)?.[1];
  if (!source) return null;
  const items = rest.slice(1).flatMap((l) => {
    const m = l.match(/^\*(\d+) x (.+?)\*(?: \((.+)\))?$/);
    return m ? [{ name: m[2], quantity: Number(m[1]), ...(m[3] !== undefined && { worth: stackValue(m[3]) }) }] : [];
  }).filter((i) => canGive(source, i.name));
  return items.length ? { ...(rsn && { rsn }), source, items } : null;
}

// A custom number's items or sources as a SQL condition on a lower case column (loot_items): each a name, or with
// * a wildcard (the rule of fromSource in models/bingo.ts). No patterns: any.
export function matchSql(column: 'item' | 'source', patterns: readonly string[]): { sql: string; binds: string[] } {
  const parts = patterns
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean)
    .map((p) => (p.includes('*') ? { sql: `${column} LIKE ? ESCAPE '\\'`, bind: p.replace(/[\\%_]/g, (c) => '\\' + c).replace(/\*/g, '%') } : { sql: `${column} = ?`, bind: p }));
  return { sql: parts.length ? `(${parts.map((x) => x.sql).join(' OR ')})` : '1', binds: parts.map((x) => x.bind) };
}

// RuneLite reads a bird nest or a bird house as the inventory before and after, so gear taken off right then shows
// up as its loot (a Twisted bow from a bird nest). From those only what they can give counts. false: a leak.
// ponytail: only nests and bird houses; add a source here if another one leaks gear
const GIVES: [RegExp, RegExp][] = [
  [/^bird nest$/i, /^(.* seed|acorn|(gold|sapphire|emerald|ruby|diamond) ring|bird's egg|bird nest|clue scroll \(.+\))$/i],
  [/ bird house$/i, /^(feather|raw bird meat|bird nest|clockwork|scroll box \(.+\)|clue scroll \(.+\))$/i],
];
export const canGive = (source: string, item: string): boolean =>
  !GIVES.some(([from, gives]) => from.test(source.trim()) && !gives.test(item.trim()));

// A Dink kill's source as Loot Logger names it, so the tally sees one kill both plugins post as one: Dink names a
// raid's mode ("Tombs of Amascut: Expert Mode", "Chambers of Xeric Challenge Mode") and the Royal Titan whose loot
// was taken; Loot Logger names the raid, and the Royal Titans are one boss.
export const lootSource = (dinkSource: string): string =>
  /^(branda the fire queen|eldric the ice king)$/i.test(dinkSource.trim())
    ? 'The Royal Titans'
    : dinkSource.trim().replace(/(:\s*(entry|expert|hard) mode|\s+challenge mode)$/i, '');

// What one kill adds to a player's numbers on Bingo Wrapped, besides its gp and the kill itself. items: the loot,
// worth = the whole stack in gp when known. raid: it is a raid's chest (RAIDS in models/temple.ts). uniques: the lower
// case items that are uniques of its source (BOSS_UNIQUES in drop-worker/src/boss-uniques.ts). Coins and platinum tokens are coins, never items; best is the biggest other stack.
export interface KillStats {
  coins: number;
  items: number; // how many items, every stack's quantity
  raids: number; // 1 for a raid chest
  uniques: number;
  best: { gp: number; item: string } | null;
}

export function killStats(items: { name: string; quantity: number; worth?: number }[], raid: boolean, uniques: readonly string[] = []): KillStats {
  const coin: Record<string, number> = { coins: 1, 'platinum token': 1000 };
  const stats: KillStats = { coins: 0, items: 0, raids: raid ? 1 : 0, uniques: 0, best: null };
  for (const i of items) {
    const name = i.name.toLowerCase();
    if (coin[name]) {
      stats.coins += coin[name] * i.quantity;
      continue;
    }
    stats.items += i.quantity;
    // only a unique worth something: not a pet, a lore book or a page (Loot Logger writes those (0), or no value)
    if (uniques.includes(name) && (i.worth ?? 0) > 0) stats.uniques += i.quantity;
    if ((i.worth ?? 0) > (stats.best?.gp ?? 0)) stats.best = { gp: i.worth!, item: i.name };
  }
  return stats;
}

// What a player pastes into Dink with ::dinkimport. Dink adds the URL to the ones the player already has and
// replaces the other settings. The items replace the player's allowlist only when their Dink has Advanced >
// Import Policy > "Overwrite Item Lists" (DINK_IMPORT_POLICY), which a paste cannot turn on; else Dink adds them.
// min keeps Dink from posting every kill: only the listed items and drops worth more get through. shot: the
// smallest drop Dink adds a screenshot to; a listed item always has one.
// pvp: the board has a PvP goal; the smallest kill that counts. It turns on Dink's Player Kills, which posts a
// kill with what the victim wore, to its own webhook. Dink can send player loot to that webhook too.
// A pet is not loot: Dink's Pet notifier posts it, always turned on here, a pet the player already has too
// (the captain decides). The Dink worker drops a pet that no tile counts.
export const DINK_IMPORT_POLICY: [string, string] = ['Import Policy', 'Overwrite Item Lists'];
export const dinkSetup = (url: string, { items, min, shot = 0, pvp }: { items: string[]; min: number; shot?: number; pvp?: number }): string =>
  JSON.stringify({
    lootEnabled: true, lootSendImage: true, minLootValue: min, lootImageMinValue: shot, lootWebhook: url, lootItemAllowlist: items.join('\n'),
    petEnabled: true, petSendImage: true, petIncludeDuplicates: true, petWebhook: url,
    ...(pvp !== undefined && { lootIncludePlayer: true, pkWebhook: url, pkEnabled: true, pkSendImage: true, pkSkipSafe: true, pkMinValue: pvp }),
  });

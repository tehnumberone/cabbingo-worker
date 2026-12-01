import type { PluginBoard } from './bingo';

// What a TempleOSRS tile can count: TempleOSRS numbers every skill, boss and activity, and gives a competition's
// gains for any of them (competition_info_v2.php?id=..&skill=<number>). The numbers and names were read from
// TempleOSRS on 2026-10-02 (The Fractured Archive, 124, on 2026-10-23) by asking for each number in turn; it answers an unknown number with the competition's
// own skill, and the worker refuses that (refreshTemple). The EHP/EHB variants for account types are left out.
export const TEMPLE_GROUPS = ['Skills', 'Bosses and raids', 'Minigames', 'Clues', 'Other'] as const;

// [number, name, group]
export const TEMPLE_SKILLS: readonly (readonly [number, string, (typeof TEMPLE_GROUPS)[number]])[] = [
  [0, 'Overall', 'Skills'], [1, 'Attack', 'Skills'], [2, 'Defence', 'Skills'], [3, 'Strength', 'Skills'], [4, 'Hitpoints', 'Skills'],
  [5, 'Ranged', 'Skills'], [6, 'Prayer', 'Skills'], [7, 'Magic', 'Skills'], [8, 'Cooking', 'Skills'], [9, 'Woodcutting', 'Skills'],
  [10, 'Fletching', 'Skills'], [11, 'Fishing', 'Skills'], [12, 'Firemaking', 'Skills'], [13, 'Crafting', 'Skills'], [14, 'Smithing', 'Skills'],
  [15, 'Mining', 'Skills'], [16, 'Herblore', 'Skills'], [17, 'Agility', 'Skills'], [18, 'Thieving', 'Skills'], [19, 'Slayer', 'Skills'],
  [20, 'Farming', 'Skills'], [21, 'Runecraft', 'Skills'], [22, 'Hunter', 'Skills'], [23, 'Construction', 'Skills'], [119, 'Sailing', 'Skills'],

  [33, 'Abyssal Sire', 'Bosses and raids'], [34, 'Alchemical Hydra', 'Bosses and raids'], [111, 'Amoxliatl', 'Bosses and raids'],
  [109, 'Araxxor', 'Bosses and raids'], [96, 'Artio', 'Bosses and raids'], [35, 'Barrows Chests', 'Bosses and raids'],
  [121, 'Brutus', 'Bosses and raids'], [36, 'Bryophyta', 'Bosses and raids'], [37, 'Callisto', 'Bosses and raids'],
  [97, "Calvar'ion", 'Bosses and raids'], [38, 'Cerberus', 'Bosses and raids'], [39, 'Chambers of Xeric', 'Bosses and raids'],
  [40, 'Chambers of Xeric Challenge Mode', 'Bosses and raids'], [41, 'Chaos Elemental', 'Bosses and raids'], [42, 'Chaos Fanatic', 'Bosses and raids'],
  [43, 'Commander Zilyana', 'Bosses and raids'], [44, 'Corporeal Beast', 'Bosses and raids'], [45, 'Crazy Archaeologist', 'Bosses and raids'],
  [46, 'Dagannoth Prime', 'Bosses and raids'], [47, 'Dagannoth Rex', 'Bosses and raids'], [48, 'Dagannoth Supreme', 'Bosses and raids'],
  [49, 'Deranged Archaeologist', 'Bosses and raids'], [118, 'Doom of Mokhaiotl', 'Bosses and raids'], [100, 'Duke Sucellus', 'Bosses and raids'],
  [50, 'General Graardor', 'Bosses and raids'], [51, 'Giant Mole', 'Bosses and raids'], [52, 'Grotesque Guardians', 'Bosses and raids'],
  [53, 'Hespori', 'Bosses and raids'], [110, 'Hueycoatl', 'Bosses and raids'], [54, 'Kalphite Queen', 'Bosses and raids'],
  [55, 'King Black Dragon', 'Bosses and raids'], [56, 'Kraken', 'Bosses and raids'], [57, "Kree'arra", 'Bosses and raids'],
  [58, "K'ril Tsutsaroth", 'Bosses and raids'], [106, 'Lunar Chests', 'Bosses and raids'], [123, 'Mad Angel', 'Bosses and raids'],
  [122, 'Maggot King', 'Bosses and raids'], [59, 'Mimic', 'Bosses and raids'], [89, 'Nex', 'Bosses and raids'],
  [60, 'Obor', 'Bosses and raids'], [95, 'Phantom Muspah', 'Bosses and raids'], [88, "Phosani's Nightmare", 'Bosses and raids'],
  [61, 'Sarachnis', 'Bosses and raids'], [62, 'Scorpia', 'Bosses and raids'], [104, 'Scurrius', 'Bosses and raids'],
  [120, 'Shellbane Gryphon', 'Bosses and raids'], [63, 'Skotizo', 'Bosses and raids'], [107, 'Sol Heredit', 'Bosses and raids'],
  [98, 'Spindel', 'Bosses and raids'], [84, 'Tempoross', 'Bosses and raids'], [65, 'The Corrupted Gauntlet', 'Bosses and raids'],
  [124, 'The Fractured Archive', 'Bosses and raids'], [64, 'The Gauntlet', 'Bosses and raids'], [101, 'The Leviathan', 'Bosses and raids'], [82, 'The Nightmare', 'Bosses and raids'],
  [115, 'The Royal Titans', 'Bosses and raids'], [102, 'The Whisperer', 'Bosses and raids'], [66, 'Theatre of Blood', 'Bosses and raids'],
  [85, 'Theatre of Blood Challenge Mode', 'Bosses and raids'], [67, 'Thermonuclear Smoke Devil', 'Bosses and raids'],
  [93, 'Tombs of Amascut', 'Bosses and raids'], [94, 'Tombs of Amascut Expert', 'Bosses and raids'], [68, 'TzKal-Zuk', 'Bosses and raids'],
  [69, 'TzTok-Jad', 'Bosses and raids'], [103, 'Vardorvis', 'Bosses and raids'], [70, 'Venenatis', 'Bosses and raids'],
  [71, "Vet'ion", 'Bosses and raids'], [72, 'Vorkath', 'Bosses and raids'], [73, 'Wintertodt', 'Bosses and raids'],
  [117, 'Yama', 'Bosses and raids'], [74, 'Zalcano', 'Bosses and raids'], [75, 'Zulrah', 'Bosses and raids'],

  [25, 'All clues', 'Clues'], [26, 'Beginner clues', 'Clues'], [27, 'Easy clues', 'Clues'], [28, 'Medium clues', 'Clues'],
  [29, 'Hard clues', 'Clues'], [30, 'Elite clues', 'Clues'], [31, 'Master clues', 'Clues'],

  [90, 'Guardians of the Rift', 'Minigames'], [32, 'Last Man Standing', 'Minigames'], [83, 'Soul Wars Zeal', 'Minigames'],
  [86, 'Bounty Hunter (hunter)', 'Minigames'], [87, 'Bounty Hunter (rogue)', 'Minigames'], [92, 'PvP Arena', 'Minigames'],

  [24, 'EHP', 'Other'], [76, 'EHB', 'Other'], [114, 'Collection log slots', 'Other'], [105, 'Colosseum Glory', 'Other'], [113, 'League Points', 'Other'],
];

export const templeSkillName = (skill?: number): string => TEMPLE_SKILLS.find(([n]) => n === skill)?.[1] ?? '';

// The name RuneLite's loot tracker (so Dink and Loot Logger too) gives a boss's loot, where it is not the TempleOSRS
// name. The harder raid modes pay out under the normal one. scripts/drops.mjs keys the drop tables by it.
export const LOOT_NAME: Readonly<Record<string, string>> = {
  'Barrows Chests': 'Barrows', 'Lunar Chests': 'Lunar Chest', 'The Fractured Archive': 'Fractured Archive', 'Sol Heredit': 'Fortis Colosseum',
  'Chambers of Xeric Challenge Mode': 'Chambers of Xeric', 'Theatre of Blood Challenge Mode': 'Theatre of Blood', 'Tombs of Amascut Expert': 'Tombs of Amascut',
};
export const lootName = (templeName: string): string => LOOT_NAME[templeName] ?? templeName;

// A Kill count tile can count a raid's harder mode on its own (the plugin reads the mode from the raid's completion
// message, Kills.java RAID_MODES; the chest still counts for the raid too). Names as RuneLite's hiscores give them.
export const RAID_MODES: readonly string[] = ['Chambers of Xeric Challenge Mode', 'Theatre of Blood Hard Mode', 'Tombs of Amascut Expert Mode'];

// Loot that comes out of a chest or a reward screen: the OSRS Wiki page that holds its drop table, or the pages of a
// boss that is two (the Royal Titans: you take one titan's loot). Every other boss is documented under its own name.
export const DROPS_PAGE: Readonly<Record<string, string | string[]>> = {
  'The Royal Titans': ['Branda the Fire Queen', 'Eldric the Ice King'],
  Hueycoatl: 'The Hueycoatl',
  'Barrows Chests': 'Chest (Barrows)',
  'Lunar Chests': 'Lunar Chest',
  'Chambers of Xeric': 'Ancient chest',
  'Theatre of Blood': 'Monumental chest',
  'Tombs of Amascut': 'Chest (Tombs of Amascut)',
  'The Fractured Archive': 'Chest (The Fractured Archive)',
  'Sol Heredit': 'Rewards Chest (Fortis Colosseum)',
};
// A wiki page in lower case -> the loot source (as sourceKey makes it) its drop lines are, where the two differ. A
// clue's reward casket is "Clue Scroll (Medium)" to RuneLite.
export const SOURCE_BY_PAGE: ReadonlyMap<string, string> = new Map([
  ...Object.entries(DROPS_PAGE).flatMap(([boss, page]) => [page].flat().map((p) => [p.toLowerCase(), lootName(boss).toLowerCase()] as [string, string])),
  ...['beginner', 'easy', 'medium', 'hard', 'elite', 'master'].map((tier) => [`reward casket (${tier})`, `clue scroll (${tier})`] as [string, string]),
]);

// Raids by their loot name: one chest is one completion (Raid KC on Bingo Wrapped).
export const RAIDS: readonly string[] = ['Chambers of Xeric', 'Theatre of Blood', 'Tombs of Amascut', 'Fractured Archive'];

// A boss or raid by the source of its loot (sourceKey in models/bingo.ts: trimmed, lower case): its TempleOSRS number,
// for its picture (public/item-images/bosses/<number>.png), and its TempleOSRS name. A monster or a casket is not in it.
export const BOSS_BY_SOURCE: ReadonlyMap<string, { skill: number; name: string; raid: boolean }> = new Map(
  TEMPLE_SKILLS.filter(([, name, group]) => group === 'Bosses and raids' && !/ Challenge Mode$| Expert$/.test(name))
    .map(([skill, name]) => [lootName(name).trim().toLowerCase(), { skill, name, raid: RAIDS.includes(lootName(name)) }])
);

// Bingo Wrapped's boss and raid KC come from TempleOSRS, so a player without Loot Logger counts too (the gp stays
// Loot Logger's): every TempleOSRS boss number by the source of its loot. A raid's harder mode counts for the raid.
export const KC_SKILLS: readonly (readonly [number, string])[] = TEMPLE_SKILLS.filter(([, , group]) => group === 'Bosses and raids').map(
  ([skill, name]) => [skill, lootName(name).trim().toLowerCase()]
);

// What a number of it is: EXP for a skill, kills for a boss or raid. The chests, clues and the rest already say it in their name.
export function templeUnit(skill?: number): string {
  const found = TEMPLE_SKILLS.find(([n]) => n === skill);
  if (found?.[2] === 'Skills') return 'EXP';
  return found?.[2] === 'Bosses and raids' && !found[1].endsWith('Chests') ? 'kills' : '';
}

// A skill's icon, public/item-images/skills/small/<number>.png (the OSRS wiki's "<Skill> icon.png", Overall is
// "Stats icon.png"). Bosses and the rest have none.
export const templeIcon = (skill?: number): string => (templeUnit(skill) === 'EXP' ? `item-images/skills/small/${skill}.png` : '');

// Bosses TempleOSRS has no number for, named as in the OSRS wiki's list of bosses: it counts a raid and not the
// bosses in it, and Barrows and the Moons by their chests. A tile cannot count these; the icon search has their pictures.
export const OTHER_BOSSES: readonly string[] = [
  'Great Olm', 'Ice demon', 'Muttadile', 'Tekton', 'Vanguard', 'Vasa Nistirio', 'Vespula',
  'The Maiden of Sugadinti', 'Pestilent Bloat', 'Nylocas Vasilias', 'Sotetseg', 'Xarpus', 'Verzik Vitur',
  'Akkha', 'Ba-Ba', 'Kephri', 'Zebak', "Tumeken's Warden", "Elidinis' Warden",
  'Archive Guardian', 'Ezekiel', 'Bork', 'Moia', 'Dreadnoth the Jellied', 'Xarth', "Dagon'hai Elder", 'Ocellus',
  'Ahrim the Blighted', 'Dharok the Wretched', 'Guthan the Infested', 'Karil the Tainted', 'Torag the Corrupted', 'Verac the Defiled',
  'Blood Moon', 'Blue Moon', 'Eclipse Moon', 'Gemstone Crab', 'Revenant maledictus',
];

// The item whose game sprite the plugin's in-game board shows for a boss above (the game has no hiscores sprite for
// them; picked by the user 2026-11-13: mostly the raid's pet transmogs).
const ARCHIVE = 34648; // Orion
const BARROWS = 952; // Spade
const MOONS = 29028; // Blood Moon helm
export const OTHER_BOSS_ITEM: Readonly<Record<string, number>> = {
  'Great Olm': 20851, 'Ice demon': 6696, Muttadile: 22376, Tekton: 22378, Vanguard: 22380, 'Vasa Nistirio': 22382, Vespula: 22384,
  'The Maiden of Sugadinti': 25748, 'Pestilent Bloat': 25749, 'Nylocas Vasilias': 25750, Sotetseg: 25751, Xarpus: 25752, 'Verzik Vitur': 22473,
  Akkha: 27382, 'Ba-Ba': 27383, Kephri: 27384, Zebak: 27385, "Tumeken's Warden": 27352, "Elidinis' Warden": 27354,
  'Archive Guardian': ARCHIVE, Ezekiel: ARCHIVE, Bork: ARCHIVE, Moia: ARCHIVE, 'Dreadnoth the Jellied': ARCHIVE, Xarth: ARCHIVE,
  "Dagon'hai Elder": ARCHIVE, Ocellus: ARCHIVE,
  'Ahrim the Blighted': BARROWS, 'Dharok the Wretched': BARROWS, 'Guthan the Infested': BARROWS, 'Karil the Tainted': BARROWS,
  'Torag the Corrupted': BARROWS, 'Verac the Defiled': BARROWS,
  'Blood Moon': MOONS, 'Blue Moon': MOONS, 'Eclipse Moon': MOONS, 'Gemstone Crab': 1609, 'Revenant maledictus': 21820,
};

const bossSlug = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '-');

// A tile picture as the plugin's in-game board draws it from the game itself, so it downloads nothing: a TempleOSRS
// boss or skill picture becomes "hiscore:<name>" (RuneLite's HiscoreSkill sprite), a boss above becomes its item's
// picture. Anything else (an item, an upload, a link) is left as it is.
export function gameIcon(img: string): string {
  const m = /^\/?item-images\/(bosses|skills(?:\/small)?)\/([^/]+)\.png$/.exec(img);
  if (!m) return img;
  if (/^\d+$/.test(m[2])) return templeSkillName(Number(m[2])) ? `hiscore:${templeSkillName(Number(m[2]))}` : img;
  const boss = OTHER_BOSSES.find((b) => bossSlug(b) === m[2]);
  return boss && OTHER_BOSS_ITEM[boss] ? `item-images/${OTHER_BOSS_ITEM[boss]}.png` : img;
}

// The in-game board (pluginBoard) with every tile picture through gameIcon.
// It also names what a TempleOSRS side counts ("Woodcutting XP", "Vorkath kills") in place of its number.
export const gameIcons = (board: PluginBoard): PluginBoard => ({
  ...board,
  tiles: board.tiles.map(gameTile),
  bonus: board.bonus.map(gameTile),
  ...('path' in board && { path: board.path.map(gameTile) }),
});
type GameGroup = { label: string; need: number; templeSkill?: number };
const gameTile = <T extends { img: string; templeSkill?: number; counts?: string; options?: GameGroup[][] }>({ templeSkill, ...t }: T): Omit<T, 'templeSkill'> => {
  const skill = templeSkill === undefined ? undefined : TEMPLE_SKILLS.find(([n]) => n === templeSkill);
  return {
    ...t, img: gameIcon(t.img), ...(skill && { counts: `${skill[1]} ${skill[2] === 'Skills' ? 'XP' : 'kills'}` }),
    ...(t.options && { options: t.options.map((o) => o.map(({ templeSkill: n, ...g }) => ({ ...g, label: n === undefined ? g.label : templeGroupLabel({ count: g.need, templeSkill: n }) }))) }),
  };
};

// The OSRS Wiki page for a name above where it is not the page of that name ('' = none); scripts/pictures.mjs takes
// a boss's picture from it too.
export const WIKI_PAGE: Readonly<Record<string, string>> = {
  'Barrows Chests': 'Barrows', 'Chambers of Xeric Challenge Mode': 'Chambers of Xeric', 'Theatre of Blood Challenge Mode': 'Theatre of Blood',
  'Tombs of Amascut Expert': 'Tombs of Amascut', 'Lunar Chests': 'Moons of Peril', Overall: 'Skills',
  'All clues': 'Treasure Trails', 'Beginner clues': 'Clue scroll (beginner)', 'Easy clues': 'Clue scroll (easy)', 'Medium clues': 'Clue scroll (medium)',
  'Hard clues': 'Clue scroll (hard)', 'Elite clues': 'Clue scroll (elite)', 'Master clues': 'Clue scroll (master)',
  'Collection log slots': 'Collection log', 'Colosseum Glory': 'Fortis Colosseum', 'Soul Wars Zeal': 'Soul Wars',
  'Bounty Hunter (hunter)': 'Bounty Hunter', 'Bounty Hunter (rogue)': 'Bounty Hunter', EHP: '', EHB: '', 'League Points': '',
};

// The pictures a tile can use besides an item's, by the name the icon search lists them under: every boss and
// raid, and every skill big and small (scripts/pictures.mjs). Overall has no big one.
export const TEMPLE_ICONS: Readonly<Record<string, string>> = Object.fromEntries([
  ...TEMPLE_SKILLS.flatMap(([n, name, group]) =>
    group === 'Bosses and raids'
      ? [[`${name} (boss)`, `item-images/bosses/${n}.png`]]
      : group === 'Skills'
        ? [...(n ? [[`${name} (skill)`, `item-images/skills/${n}.png`]] : []), [`${name} (skill, small)`, templeIcon(n)]]
        : [],
  ),
  ...OTHER_BOSSES.map((name) => [`${name} (boss)`, `item-images/bosses/${bossSlug(name)}.png`]),
]);

// How a TempleOSRS count reads: "Venenatis kills", "Prayer EXP", "Hard clues". The progress next to it says the
// number ("0 / 500"); withCount is for where nothing does: "500 Venenatis kills".
export const templeGroupLabel = (group: { count: number; templeSkill?: number }, withCount = false): string =>
  [withCount && group.count.toLocaleString(), templeSkillName(group.templeSkill), templeUnit(group.templeSkill)].filter(Boolean).join(' ');

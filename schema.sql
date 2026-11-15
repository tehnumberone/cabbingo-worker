-- A copy of the main worker's Dink teams (worker/schema.sql, dink), replaced per board by PUT /sync.
-- It lives here so a Dink post is checked without a request to the main worker.
CREATE TABLE IF NOT EXISTS teams (
  key TEXT PRIMARY KEY, -- random token in the team's Dink URL
  board_id INTEGER NOT NULL,
  team_id TEXT NOT NULL,
  webhook TEXT NOT NULL, -- the team's Discord webhook
  starts INTEGER NOT NULL, -- ms epoch; the bingo runs from starts to ends ("end" is an SQL keyword)
  ends INTEGER NOT NULL,
  players TEXT NOT NULL, -- JSON, names as rsnKey makes them
  items TEXT NOT NULL, -- JSON, lower case: the items on the team's tiles
  -- JSON [{items, left}], lower case: the items of the team's open Skilling sides in groups, with how many more of
  -- them finish a side (skillGoals); only the plugin's skill counts go to them (not in items).
  -- On a database made before 2026-11-03: ALTER TABLE teams ADD COLUMN skill TEXT NOT NULL DEFAULT '[]';
  skill TEXT NOT NULL DEFAULT '[]',
  later TEXT NOT NULL, -- JSON [{from, items, sources}]: tiles of the day that have not opened yet
  -- JSON {source: smallest value}: what the team's "gp in drops from" tiles count, 'pvp' for player loot.
  -- On a database made before 2026-10-04: ALTER TABLE teams ADD COLUMN sources TEXT NOT NULL DEFAULT '{}';
  sources TEXT NOT NULL DEFAULT '{}',
  -- a second Discord webhook, for value drops too small for the team's channel.
  -- On a database made before 2026-10-04: ALTER TABLE teams ADD COLUMN log_webhook TEXT;
  log_webhook TEXT,
  -- gp: a drop on no tile goes to the team's channel from this value up; the bingo's owner sets it.
  -- On a database made before 2026-10-06: ALTER TABLE teams ADD COLUMN big INTEGER NOT NULL DEFAULT 1000000;
  big INTEGER NOT NULL DEFAULT 1000000,
  -- JSON [{id, title}]: the tile sides the team finished, for our plugin's popup. Only the Loot Logger copy fills it.
  -- On a database made before 2026-11-01: ALTER TABLE teams ADD COLUMN finished TEXT NOT NULL DEFAULT '[]';
  finished TEXT NOT NULL DEFAULT '[]',
  -- the bingo's title, for our plugin's welcome popup. Only the Loot Logger copy fills it.
  -- On a database made before 2026-11-01: ALTER TABLE teams ADD COLUMN name TEXT NOT NULL DEFAULT '';
  name TEXT NOT NULL DEFAULT '',
  -- JSON [{id, title, source, left, food?}]: the kill count sides the team can still add to, for our plugin's rule
  -- check on each kill (kcGoals in models/bingo.ts). Only the Loot Logger copy fills it.
  -- On a database made before 2026-11-06: ALTER TABLE teams ADD COLUMN kc TEXT NOT NULL DEFAULT '[]';
  kc TEXT NOT NULL DEFAULT '[]',
  -- JSON [{title, from, to, gear?, carry?}]: the team's random events with gear or inventory rules, for our plugin's
  -- infobox (DinkTeam.events). Only the Loot Logger copy fills it.
  -- On a database made before 2026-11-07: ALTER TABLE teams ADD COLUMN events TEXT NOT NULL DEFAULT '[]';
  events TEXT NOT NULL DEFAULT '[]',
  -- JSON {size, tiles, teams}: the team's own grid and every team's points, for our plugin's in-game board
  -- (pluginBoard in models/bingo.ts); NULL for snakes and ladders. Only the Loot Logger and plugin copies fill it.
  -- On a database made before 2026-11-12: ALTER TABLE teams ADD COLUMN board TEXT;
  board TEXT
);

CREATE INDEX IF NOT EXISTS teams_board ON teams(board_id);

-- Only used on the third account (wrangler.loot.toml): the gp of every kill the Discord Loot Logger plugin or Dink
-- posted, per player. The main worker reads it once a minute for the lists on the board.
CREATE TABLE IF NOT EXISTS tally (
  board_id INTEGER NOT NULL,
  team_id TEXT NOT NULL,
  rsn TEXT NOT NULL, -- as rsnKey makes it
  gp INTEGER NOT NULL,
  drops INTEGER NOT NULL, -- how many kills
  -- the player's last kill, so one both Dink and Loot Logger post counts once (addTally): its sourceKey, its time
  -- (ms epoch), and 'dink', 'loot' or 'both'. On a database made before 2026-10-22:
  -- ALTER TABLE tally ADD COLUMN last_source TEXT; ALTER TABLE tally ADD COLUMN last_time INTEGER; ALTER TABLE tally ADD COLUMN last_via TEXT;
  last_source TEXT,
  last_time INTEGER,
  last_via TEXT,
  -- Bingo Wrapped (killStats in models/dink.ts): coins (platinum tokens as 1,000), items (every stack's quantity, not
  -- coins), raid chests, boss uniques, and the biggest single stack with its source. On a database made before 2026-10-24:
  -- ALTER TABLE tally ADD COLUMN coins INTEGER NOT NULL DEFAULT 0; ALTER TABLE tally ADD COLUMN items INTEGER NOT NULL DEFAULT 0;
  -- ALTER TABLE tally ADD COLUMN raids INTEGER NOT NULL DEFAULT 0; ALTER TABLE tally ADD COLUMN uniques INTEGER NOT NULL DEFAULT 0;
  -- ALTER TABLE tally ADD COLUMN best_gp INTEGER; ALTER TABLE tally ADD COLUMN best_item TEXT; ALTER TABLE tally ADD COLUMN best_source TEXT;
  coins INTEGER NOT NULL DEFAULT 0,
  items INTEGER NOT NULL DEFAULT 0,
  raids INTEGER NOT NULL DEFAULT 0,
  uniques INTEGER NOT NULL DEFAULT 0,
  best_gp INTEGER,
  best_item TEXT,
  best_source TEXT,
  PRIMARY KEY (board_id, team_id, rsn)
);

-- Only on the third account: kills and gp per boss or raid (BOSS_BY_SOURCE in models/temple.ts) and team, for the
-- Bosses and Raids lists on Bingo Wrapped. source as sourceKey makes it. Counted with the tally, the same kills.
CREATE TABLE IF NOT EXISTS sources (
  board_id INTEGER NOT NULL,
  team_id TEXT NOT NULL,
  source TEXT NOT NULL,
  kills INTEGER NOT NULL,
  gp INTEGER NOT NULL,
  PRIMARY KEY (board_id, team_id, source)
);

-- Only on the third account: every item a player got, per source, for the custom numbers on Bingo Wrapped (POST
-- /counts). item and source in lower case (sourceKey); name as the first post wrote the item. Counted with the tally.
CREATE TABLE IF NOT EXISTS loot_items (
  board_id INTEGER NOT NULL,
  team_id TEXT NOT NULL,
  rsn TEXT NOT NULL,
  source TEXT NOT NULL,
  item TEXT NOT NULL,
  name TEXT NOT NULL,
  qty INTEGER NOT NULL,
  PRIMARY KEY (board_id, team_id, rsn, source, item)
);
-- a custom number that names its items reads only those rows (POST /counts); a * pattern still reads the board
CREATE INDEX IF NOT EXISTS loot_items_item ON loot_items(board_id, item);

-- Only on the third account: Bingo Wrapped's dry streaks, per player, source and tile (goal: the tile's id, ':flip'
-- for its flipped side; addTally). since: kills since one of the tile's items dropped there; longest: the longest
-- streak that ended, the kill it dropped on included. (Since 2026-10-27; the first version, per source only, was the
-- tables dry and rates: unused since, safe to drop.)
CREATE TABLE IF NOT EXISTS streaks (
  board_id INTEGER NOT NULL,
  team_id TEXT NOT NULL,
  rsn TEXT NOT NULL,
  source TEXT NOT NULL,
  goal TEXT NOT NULL,
  since INTEGER NOT NULL,
  longest INTEGER NOT NULL,
  PRIMARY KEY (board_id, team_id, rsn, source, goal)
);

-- Only on the third account: the flipped sides each team plays (DinkTeam.flips, written by every sync), so a flipped
-- side's dry streak counts the team's kills from since on. (Since 2026-10-27.)
CREATE TABLE IF NOT EXISTS flips (
  board_id INTEGER NOT NULL,
  team_id TEXT NOT NULL,
  goal TEXT NOT NULL,
  since INTEGER NOT NULL,
  PRIMARY KEY (board_id, team_id, goal)
);

-- Only on the third account: the sides each team has finished (DinkTeam.done, written by every sync); their dry
-- streaks stop there. (Since 2026-10-29.)
CREATE TABLE IF NOT EXISTS done (
  board_id INTEGER NOT NULL,
  team_id TEXT NOT NULL,
  goal TEXT NOT NULL,
  PRIMARY KEY (board_id, team_id, goal)
);

-- Only on the third account: per tile (goal, title) and source that drops one of its items 1 in 50 or rarer, those
-- items (JSON, lower case) and the chance per kill of any of them, from the OSRS Wiki at each sync (soughtRates).
-- A raid or the Colosseum: the tile's items among its uniques, no rate (a chest pays out by points or waves).
CREATE TABLE IF NOT EXISTS goal_rates (
  board_id INTEGER NOT NULL,
  source TEXT NOT NULL,
  goal TEXT NOT NULL,
  title TEXT NOT NULL,
  items TEXT NOT NULL,
  rate REAL,
  PRIMARY KEY (board_id, source, goal)
);

-- Only on the Loot Logger and plugin copies: a hash of the tiles' items whose drop rates goal_rates holds, so a sync
-- fetches them from the wiki again only when those changed (2026-11-12).
CREATE TABLE IF NOT EXISTS rated (
  board_id INTEGER PRIMARY KEY,
  hash TEXT NOT NULL
);

-- Only used on the backup account (wrangler.backup.toml): posts the Dink or Loot Logger copy could not count
-- because its database failed, until the cron hands them back (retryKept). data: JSON, a Kept post.
CREATE TABLE IF NOT EXISTS failed_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  worker TEXT NOT NULL, -- 'dink', 'loot' or 'plugin': the copy it goes back to
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS failed_posts_worker ON failed_posts(worker, id);

-- Self-hosted mode only (src/self.ts, OWNER_PASSCODE set): the bingos this worker runs, as the plugin's side panel
-- made them (form, JSON SelfForm) with each team's Team URL key and captain passcode (links, JSON). id = the board id
-- in teams.
CREATE TABLE IF NOT EXISTS self_bingos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  form TEXT NOT NULL,
  links TEXT NOT NULL,
  updated INTEGER NOT NULL
);

-- Self-hosted mode: each team's progress per tile (JSON Progress, models/bingo.ts)
CREATE TABLE IF NOT EXISTS self_progress (
  team_id TEXT NOT NULL,
  tile_id TEXT NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (team_id, tile_id)
);

-- Self-hosted mode: drops on the team's tiles for its captain to approve or deny. applied: JSON [{tileId, name,
-- quantity}], what an approval added (an undo takes it off). Skilling counts come in approved.
CREATE TABLE IF NOT EXISTS self_drops (
  id INTEGER PRIMARY KEY,
  team_id TEXT NOT NULL,
  rsn TEXT NOT NULL,
  items TEXT NOT NULL,
  source TEXT,
  image_url TEXT,
  created INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  applied TEXT,
  reviewed_at INTEGER
);
CREATE INDEX IF NOT EXISTS self_drops_team ON self_drops(team_id, status);

-- Self-hosted mode: a bingo's TempleOSRS gains per XP tile skill (TempleOSRS number), from its competition once a
-- minute (self.ts selfTemple). data: JSON {player: gain}.
CREATE TABLE IF NOT EXISTS self_temple (
  bingo_id INTEGER NOT NULL,
  skill INTEGER NOT NULL,
  data TEXT,
  fetched INTEGER NOT NULL,
  PRIMARY KEY (bingo_id, skill)
);

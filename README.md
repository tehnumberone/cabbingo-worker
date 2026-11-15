# Run your own Cabbingo bingo

This lets you run a bingo with the Cabbingo RuneLite plugin without using the Cabbingo website at all.
Everything lives on your own free Cloudflare account: the bingo, the teams, the drops. Nobody else
(us included) can see it or switch it off.

It takes about 15 minutes. You don't need to know how to code. You'll copy and paste a few commands, that's it.

## What you need

- A **Cloudflare account**. Free, sign up at https://dash.cloudflare.com/sign-up. The free plan is plenty.
- **Node.js**. Get the "LTS" version from https://nodejs.org and install it with all the default options.
- **RuneLite** with the **Cabbingo** plugin installed.

## 1. Download the code

Go to https://github.com/tehnumberone/cabbingo-worker, click the green **Code** button and pick
**Download ZIP**. Unzip it somewhere easy to find, like your Desktop.

(If you know git: `git clone https://github.com/tehnumberone/cabbingo-worker.git` works too.)

## 2. Open a terminal in that folder

- **Windows:** open the unzipped folder, right-click on an empty spot and pick **Open in Terminal**.
- **Mac:** open the **Terminal** app, type `cd ` (with a space after it), drag the folder into the window and press Enter.

Every command below gets typed (or pasted) into this window, followed by Enter.

## 3. Install and log in

    npm install

This downloads the tools the worker needs. It can take a minute.

    npx wrangler login

Your browser opens and asks you to allow access to your Cloudflare account. Click **Allow**, then
go back to the terminal.

## 4. Make the database

    npx wrangler d1 create cabbingo-bingo

It prints a few lines, one of them looks like this:

    database_id = "1a2b3c4d-...."

Open the file `wrangler.toml` in the folder with Notepad (Mac: TextEdit). Find `database_id = "FILL_IN"`,
replace `FILL_IN` with the id you got, and save the file.

Then make the tables:

    npx wrangler d1 execute cabbingo-bingo --remote --file=schema.sql

Type `y` if it asks whether you're sure.

## 5. Pick your owner passcode

    npx wrangler secret put OWNER_PASSCODE

Type a passcode and press Enter. Nothing shows up while you type, that's normal.
This is the password for making and editing bingos, so keep it to yourself. Write it down somewhere.

If it asks to create a new worker, say yes.

## 6. Put it online

    npx wrangler deploy

At the end it shows your worker's address, something like:

    https://cabbingo-bingo.yourname.workers.dev

Copy that. That's your **worker URL**. You're done with the terminal.

## 7. Make your bingo in RuneLite

1. In RuneLite, open the Cabbingo plugin settings and tick **Self-hosted bingo panel**.
2. A Cabbingo button shows up in the sidebar. Click it.
3. Paste your **Worker URL** and type your **Owner passcode**.
4. Click **New bingo** and fill in the three tabs:
   - **Bingo:** name, board size, start and end date, bonus points.
   - **Tiles:** what each tile asks for (drops, kill count, skilling or XP).
   - **Teams:** team names and their players.
5. Click **Create bingo**.

## 8. Hand out the links

After creating, every team gets two things. Each one has a **Copy** button:

- **Team URL:** give this to *everyone* on that team. They paste it into the **Team URL** field
  in their Cabbingo plugin settings. That's all players need to do.
- **Captain passcode:** give this *only* to the team's captain. They paste it into the
  **Captain passcode** field in their plugin settings. Then a **Review** tab shows up in their side panel,
  where they approve or deny their team's drops and add proof for players on mobile.

Kill count, skilling and XP count by themselves. Drops wait in Review until a captain approves them.

## Updating later

When a new version comes out, download the ZIP again (step 1). Copy your `database_id` into the new
`wrangler.toml` again, then run:

    npm install
    npx wrangler d1 execute cabbingo-bingo --remote --file=schema.sql
    npx wrangler deploy

The schema command is safe to run again. It only adds what's missing and never removes your bingo.

## Something went wrong?

- **"Wrong owner passcode"** in the side panel: run step 5 again with a new passcode, then use that one.
- **"Wrong captain passcode"**: the captain pasted it wrong, or the team was removed. Copy it again from the Teams list.
- **Forgot your worker URL?** Log in at https://dash.cloudflare.com, go to **Workers & Pages** and click `cabbingo-bingo`.
- **Costs:** a normal bingo stays well inside Cloudflare's free plan. You won't get billed unless you
  add a payment method and upgrade yourself.

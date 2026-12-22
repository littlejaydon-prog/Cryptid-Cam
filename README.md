# Bigfoot: Night Watch

A first-person cryptid horror game. Head into the woods at night, photograph Bigfoot, the Wendigo and worse, sell the photos, and make it out alive — alone or with friends.

- **The game** is a static website (`index.html`) hosted on **GitHub Pages**.
- **The game server** (`server/`) runs on **Render**. It handles accounts, multiplayer and the shared world.
- **Accounts** are stored in a free **MongoDB Atlas** database, so they survive restarts.

```
index.html     the whole game
config.js      ← put your Render server address here
net.js         connects the game to the server
server/        the game server (Node.js)
render.yaml    tells Render how to run the server
```

## What the server does

- **Accounts:** sign up and sign in from any device. Passwords are hashed on the server (scrypt), never stored as text.
- **Cloud saves:** cash, gear, outfits, the Field Journal and stats.
- **Leaderboard:** XP, money earned, best photo, nights survived, creatures documented.
- **Money check:** the server keeps each account's cash. Cash can only rise as fast as playing could earn it, plus bounties the server confirmed, so editing the browser's storage doesn't work.
- **Multiplayer:** game servers, the lobby, voice and positions. Up to 8 players per game server.
- **The shared world of each game server:**
  - It rolls each night: the creature, the weather, and Dr. Marsh's mission.
  - It keeps the night's clock.
  - It tracks the creature's health and decides when it dies.
  - It splits the bounty by how much damage each player did.
  - It remembers every tree the railgun knocked down and every crater, so late joiners see the same forest.

- **The creature, run by the server:** for every woods game server, the server runs its own invisible copy of the game that controls the creature: where it goes, who it hunts, when it wounds or kills someone. Every player sees the server's creature. Each copy needs about 400 MB of memory, so the server only runs as many as its plan has room for: none on Render's free plan (512 MB), 1 at 1 GB, 2 at 2 GB (Standard), 3 at 4 GB or more. You can set the `SIM_MAX` environment variable to choose. When there is no room, the browser of the player nearest the creature runs it, as before.
- **The rules:** the server checks how fast each player moves (on foot, in the truck, in a boat) and moves cheaters back. It ignores shots from players who are down or dead, or too far from the creature for their weapon. It decides who is down, starts the 30-second bleed-out, times revives (the helper must stay right beside you for 5 seconds), and says who may take a dead player's photos.

## 1. Turn on GitHub Pages (the game)

1. In this repo: **Settings → Pages**.
2. **Source:** Deploy from a branch · **Branch:** `main` · folder `/ (root)` → **Save**.
3. After a minute the game is live at `https://YOUR-USERNAME.github.io/REPO-NAME/`.

The game works single-player right away. Accounts and multiplayer need steps 2–4.

## 2. Make a free MongoDB Atlas database (keeps the accounts)

1. Sign up at [mongodb.com/atlas](https://www.mongodb.com/cloud/atlas/register) and create a **free (M0) cluster**.
2. **Database Access → Add New Database User:** pick a username and password and save them.
3. **Network Access → Add IP Address → Allow access from anywhere** (`0.0.0.0/0`). Render's addresses change, so this is needed.
4. **Connect → Drivers:** copy the connection string. It looks like
   `mongodb+srv://USER:<password>@cluster0.xxxxx.mongodb.net/?retryWrites=true&w=majority`.
   Replace `<password>` with the password from step 2.

## 3. Deploy the server on Render

1. Sign in at [render.com](https://render.com) with your GitHub account.
2. **New → Blueprint**, pick this repo. Render reads `render.yaml`.
3. It asks for two values:
   - `MONGODB_URI`: paste the connection string from step 2.
   - `ALLOWED_ORIGINS`: `https://YOUR-USERNAME.github.io`. This stops other websites from using your server. Leave it empty while testing.
4. Click **Apply**. When it's live, copy its address, e.g. `https://bigfoot-night-watch.onrender.com`.
   Opening that address should say `ok … accounts in mongo`.

(No Blueprint option? Use **New → Web Service**: Root Directory `server`, Build Command `npm install`, Start Command `node server.js`, Instance type Free, and add the two values under **Environment**.)

## 4. Connect the game to the server

1. On GitHub, open `config.js`, click the pencil, and set:
   ```js
   window.BNW_SERVER = "https://bigfoot-night-watch.onrender.com";
   ```
2. Commit. GitHub Pages updates in about a minute.

Now open the game. **Account** lets you sign up, and **Multiplayer** lets you create or join a server.

## Good to know

- **Render's free plan sleeps** after 15 minutes with nobody connected. The first player after that waits up to a minute while it wakes. The game pokes the server as soon as the page loads to get a head start.
- **Without `MONGODB_URI`** the server keeps accounts in a file. That's fine for testing, but on Render's free plan the file is wiped every time the server restarts or sleeps.
- **Testing another server** without editing files: add `?server=https://your-server.onrender.com` to the game's address.
- **Running the server on your own computer:** `cd server && npm install && npm start`, then open the game with `?server=http://localhost:10000`.

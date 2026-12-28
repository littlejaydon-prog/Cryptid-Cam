# Putting Bigfoot Night Watch on Steam

This folder turns the game into a desktop app for Windows, macOS and Linux. The app plays offline, saves on the player's computer and can unlock Steam achievements. It is the same game as the website.

## 1. Build it

**GitHub (easiest):**
1. Open the repo on GitHub and go to **Actions → Desktop build → Run workflow**.
2. When the run finishes, download the three zips (Windows, macOS, Linux) from the bottom of the run page.

A build also starts by itself whenever you push a tag like `v1.0.0`.

**Your own computer** (needs [Node.js 20](https://nodejs.org)):
```
cd desktop
npm install
npm start          # play the desktop version
npm run dist       # build for the system you're on → desktop/dist/
```
`npm start` and `npm run dist` copy the latest `index.html`, `config.js` and `net.js` from the repo root into `desktop/game/` first. Bundling three.js locally means the game needs no internet connection.

## 2. Things to fix before selling it

- **Siren Head** is Trevor Henderson's original character, and he owns it. **Weeping Angels** belong to the BBC (*Doctor Who*). You can't sell a game with either of them without a licence. Replace them with original creatures, or rename and fully redesign them, before release.
- **Skinwalker** comes from Navajo belief, and some players will find it disrespectful. Many games avoid it for that reason. This is your call.
- The other creatures (Bigfoot, Mothman, Wendigo, Dogman, Jersey Devil, Goatman, the Hopkinsville Goblins and so on) are folklore and fine to use.
- The **Shadow outfit and powers** are tied to the `bob3` account and only work for you. Decide whether they ship hidden, as an unlockable, or not at all.
- **Multiplayer:** the desktop app talks to your Render server from the address `app://bigfoot`. If you set `ALLOWED_ORIGINS` on Render, add `app://bigfoot` to it. If you left it empty, it already works.

## 3. Steamworks (you have to do these steps yourself)

1. Sign up at **partner.steamgames.com**. You'll need to pay the Steam Direct fee (US$100 per game, which Steam pays back after the game earns $1,000) and fill in your tax and bank details.
2. Create the app. Steam gives you an **App ID**. Put it in `desktop/steam_appid.txt` in place of `480`, which is Valve's public test app.
3. **Achievements:** in Steamworks go to *Stats & Achievements*. Add these API names exactly, so the game's achievements unlock on Steam too:

| API name | Name | Description |
|---|---|---|
| ACH_FIRST | First Light | Survive your first night. |
| ACH_PROOF | Proof | Take a photo of a creature good enough to count as proof. |
| ACH_SHARP | Picture Perfect | Take a photo scored 55 or more. |
| ACH_ALBUM | Shutterbug | Have 10 photos in your album at once. |
| ACH_SCARE | Stand Your Ground | Scare the Bigfoot off 5 times in one night. |
| ACH_KILL | Apex | Kill the creature. |
| ACH_FIVE | Cryptozoologist | Kill 5 different kinds of creature. |
| ACH_RESCUE | Search and Rescue | Complete one of Dr. Marsh's missions. |
| ACH_CLEAN | Untouched | Finish a night without dying. |
| ACH_RANKS | S Rank | Finish a night with an S rank. |
| ACH_DRIVE | Get Out | Drive out of Pine Hollow in the truck. |
| ACH_MANSION | The Front Doors | Escape the Mansion. |
| ACH_NM | Nightmare | Finish a night on Nightmare. |
| ACH_OWL | Night Owl | Finish 5 nights. |
| ACH_VET | Veteran | Finish 25 nights. |

4. **Depots:** make one depot each for Windows, macOS and Linux. Upload each unzipped build folder with **SteamPipe** (the `steamcmd` tool in the Steamworks SDK). Set the launch options to these executables:
   - Windows: `Bigfoot Night Watch.exe`
   - macOS: `Bigfoot Night Watch.app`
   - Linux: `bigfoot-night-watch`
5. **Controller:** the game supports standard controllers. Under *Steam Input*, mark it as having partial controller support until every menu can be used with a pad.
6. **Store page:** Steam needs a capsule image at each of these sizes:
   - Header: 920×430
   - Small: 462×174
   - Main: 1232×706
   - Vertical: 748×896
   - Library: 600×900
   - Library hero: 3840×1240

   It also needs a logo, at least 5 screenshots (1920×1080) and a trailer. Use real art for these. The icon in `desktop/build/icon.png` is a placeholder.
7. **Content survey:** fill in the mature content questions honestly. The game has horror, gore (the blood option) and guns.
8. Submit the store page and a build for review. Steam's review takes a few days. The store page has to be visible as "Coming Soon" for at least two weeks before launch.

## 4. Steam features in the app

- Steam achievements unlock through `steamworks.js` while Steam is running. Without Steam, the game still plays and keeps its achievements locally.
- The Steam overlay (Shift+Tab) is turned on.
- F11 or Alt+Enter toggles fullscreen. The title screen and the pause menu have a **Quit to Desktop** button.

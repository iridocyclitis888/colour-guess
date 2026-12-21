# Hues and Cues Online

A multiplayer web version of Hues and Cues. Create a room, share the 4-letter code, and friends join from any browser. No accounts, no database, **no npm dependencies**.

## Run it on your computer
    node server.js
Open http://localhost:3000 (needs Node 18+). Other devices on your Wi-Fi can use http://YOUR-COMPUTER-IP:3000.

## Deploy on Render (free)
1. Create a GitHub repo and upload everything in this folder (server.js, package.json, render.yaml, public/, README.md).
2. On render.com: **New +** → **Web Service** → connect that repo.
   - Runtime: **Node**
   - Build command: `npm install`
   - Start command: `node server.js`
   - Instance type: **Free**
   (Or choose **New +** → **Blueprint**; render.yaml sets all of this for you.)
3. Click **Create Web Service**. When it says "Live", open the `.onrender.com` URL and share it with friends.

## Good to know
- Free Render services sleep after ~15 minutes of no traffic. The first visit afterwards takes about a minute to wake up. Open the site a minute before game night.
- Rooms live in memory. If Render restarts or redeploys, active games are lost. Fine for a game night, but don't redeploy mid-game.
- The server holds the secret colour, so guessers never receive it.

## Files
- `server.js`: the game server and all rules (turns, scoring, locking in the colour).
- `public/index.html`: the whole game page (board, rules, UI).

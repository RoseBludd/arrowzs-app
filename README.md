# Arrowzs

Precision archery logging with an AI coach, target photo analysis, voice notes, wind and conditions, and a tablet kiosk that counts and scores arrows automatically.

**Live:** https://arrowzs.com

## Features

- Session log with trends, impact map and streaks
- AI coaching from your session history, target photos and voice transcripts
- Tablet kiosk: a camera watches the target, detects arrows and scores each end
- Optional Home Assistant endpoint (`/api/ha/state`)

## Stack

React, Vite and TypeScript on a Cloudflare Worker, Postgres for sessions, R2 for photos, and any OpenAI-compatible model for coaching.

## Run it

```sh
npm install
npm run dev      # front end
npm test         # arrow detector tests
npm run deploy   # build and deploy with wrangler
```

Set your own values in `wrangler.jsonc`. See `.env.example` for keys, and `npm run pg:init` to create the database table.

---

Arrowzs is a product of [Genius Substrates Inc.](https://www.geniussubstrates.com)

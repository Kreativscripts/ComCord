# ComCord

A Discord-like web client with multi-server, members list, message/attachment rendering, and Socket.IO realtime updates.

## Requirements
- Node.js 18+ (recommended: latest LTS)
- A Discord bot token (never commit it)

## Quick start
```bash
git clone <your-repo>
cd comcord
npm install
cp .env.example .env
# edit .env and set BOT_TOKEN=
npm start
```

Then open: http://localhost:3000

## Environment variables
- `BOT_TOKEN` (required): Discord bot token
- `PORT` (optional): server port (default 3000)
- `HTTPS` (optional): `true` to enable HTTPS (requires certs)
- `SSL_KEY`, `SSL_CERT` (optional): paths to TLS key/cert

## Project layout
- `src/index.js` - server + Discord gateway bridge + Socket.IO
- `public/app.html` - client UI

## License
FAVnC License: https://docs.favnc.pages.dev/license

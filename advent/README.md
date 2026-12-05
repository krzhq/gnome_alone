# Secret Santa & Christmas Advent Challenge Calendar MVP

A full-stack MVP combining a **Secret Santa group organizer** with an interactive **24-door Christmas Advent Challenge Calendar**, **anonymous guessing & voting**, **points leaderboard**, and **Telegram Bot integration**.

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite, Lucide icons, custom festive CSS (pine green, cranberry red, cream, gold)
- **Backend:** Express, Node.js (v24 built-in `node:sqlite`), Multer (image uploads)
- **Telegram Integration:** Native Telegram Bot API (`fetch` + long polling or webhook)

## Quick Start

1. Install dependencies:
   ```bash
   npm install
   ```
2. Optional: configure environment variables (copy `.env.example` to `.env`):
   ```bash
   cp .env.example .env
   ```
3. Run development servers (API on `:3001`, Vite UI on `:5173`):
   ```bash
   npm run dev
   ```
4. Open `http://localhost:5173` and use any of the **Quick Demo Crew** buttons (`Alice Frost` is group admin) or register your own account.

### Production Build & Run

```bash
npm run build
npm start
```

### Run Automated Tests

```bash
npm test
```

## Required & Optional Environment Variables

| Variable | Required? | Default | Purpose |
| --- | --- | --- | --- |
| `PORT` | No | `3001` | Backend HTTP port |
| `APP_URL` | No | `http://localhost:5173` | Public app URL |
| `DB_PATH` | No | `./data/secret_santa.db` | SQLite database file path |
| `TELEGRAM_BOT_TOKEN` | For live Telegram | *(empty)* | Bot token from `@BotFather` |
| `TELEGRAM_BOT_USERNAME` | Recommended | *(empty)* | Bot `@username` for display |
| `TELEGRAM_MODE` | No | `polling` | `polling` or `webhook` |
| `TELEGRAM_WEBHOOK_SECRET` | If using webhook | *(empty)* | Verifies `X-Telegram-Bot-Api-Secret-Token` |
| `DAILY_DIGEST_HOUR_UTC` | No | `9` | UTC hour for automatic daily challenge notifications |

> **Note:** When `TELEGRAM_BOT_TOKEN` is unset, Telegram delivery is **not** faked. The Telegram panel displays `Unconfigured` and logs outbound triggers as `skipped_unconfigured`.

## Connecting the Telegram Bot

1. Message `@BotFather` in Telegram and run `/newbot` to receive your `TELEGRAM_BOT_TOKEN`.
2. Add `TELEGRAM_BOT_TOKEN=...` to `.env` and restart the server.
3. **Link your personal account:** Open the **Telegram Bot** tab in the web app, copy your `/start LINK-XXXXXX` command, and send it to your bot in a private Telegram chat.
4. **Link your group chat:** Add the bot to your Secret Santa Telegram group (give it permission to send messages) and send `/linkgroup SANTA26` (or your group's invite code).
5. **Available Bot Commands:**
   - `/start <LINK_CODE>` — Link personal Telegram user
   - `/linkgroup <INVITE_CODE>` — Link group Telegram chat
   - `/today` — View today's unlocked Advent challenge
   - `/submit <text or photo>` — Submit an answer for today's challenge
   - `/leaderboard` — Display current group points ranking
   - Inline vote buttons on anonymous submissions trigger live vote callbacks.

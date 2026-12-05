import 'dotenv/config';
import path from 'node:path';
import { createDatabase } from './db.ts';
import { seedDatabaseIfEmpty } from './seed.ts';
import { createApp } from './app.ts';
import { getTelegramConfig } from './services/telegramBot.ts';

const port = Number(process.env.PORT ?? 3001);
const dbPath = path.resolve(process.cwd(), process.env.DB_PATH ?? './data/secret_santa.db');
const uploadsDir = path.resolve(process.cwd(), 'data', 'uploads');
const staticDistDir = path.resolve(process.cwd(), 'dist');

const db = createDatabase(dbPath);
seedDatabaseIfEmpty(db);

const app = createApp(db, {
  uploadsDir,
  staticDistDir,
  startBotPolling: true,
});

app.listen(port, () => {
  const tg = getTelegramConfig();
  console.log(`Secret Santa & Advent Server listening on http://localhost:${port}`);
  console.log(
    tg.mode === 'unconfigured'
      ? 'Telegram Bot: UNCONFIGURED (set TELEGRAM_BOT_TOKEN in .env to enable live bot)'
      : `Telegram Bot: ACTIVE (${tg.mode} mode)`
  );
});

# Gnome Alone

Telegram Mini App для «Тайного Санты»: группы, вишлисты, анонимная жеребьёвка и чат, сборы на подарки, истории вручения, адвент и новогодняя мини-игра. Интерфейс на русском, казахском и английском.

**Стек:** React 18, Vite 5, FastAPI, Python 3.13, SQLAlchemy, PostgreSQL, Supabase Auth, Telegram Bot API. Размещение: Vercel (фронтенд), Render (API и бот в одном процессе), Supabase (БД и Auth).

Все функции и команды: [FEATURES.md](FEATURES.md).

## Локальный запуск

Нужны Node.js с npm, Python 3.13 и PostgreSQL. Команды из корня проекта, PowerShell:

```powershell
npm ci
python -m venv .venv
.venv/Scripts/python -m pip install -r backend/requirements.txt
# Только если собственного .env ещё нет:
Copy-Item .env.example .env
docker compose up -d db
```

В `.env` задайте `DATABASE_URL` (пример для локального PostgreSQL уже есть в `.env.example`), `AUTH_PROVIDER=telegram`, `AUTO_CREATE_TABLES=true`, `BOT_MODE=disabled`, `APP_URL=http://localhost:5173`. Для предпросмотра без Telegram включите `DEV_AUTH=true`; для настоящего входа укажите `BOT_TOKEN` и откройте Mini App через Telegram по публичному HTTPS-адресу.

Запустите API и фронтенд в двух терминалах:

```powershell
.venv/Scripts/python -m uvicorn backend.main:app --host 0.0.0.0 --port 8000
```

```powershell
npm run dev
```

Приложение: http://localhost:5173. API: http://localhost:8000/docs. Для проверки нескольких пользователей в dev-режиме: `?dev=1`, `?dev=2`, `?dev=3`. Без PostgreSQL для локального предпросмотра можно использовать `DATABASE_URL=sqlite:///./santa.db`.

Для браузерного импорта товаров на Linux установите Chromium: `.venv/bin/python -m playwright install --with-deps chromium`. На Windows используется установленный Edge. Локальный бот при `BOT_MODE=disabled` запускается отдельно: `.venv/Scripts/python -m backend.bot`; не запускайте polling одновременно с production webhook.

## Деплой

- **Supabase:** для новой базы выполните [supabase_init.sql](supabase_init.sql). Для существующей схемы сохранены отдельные `supabase_*_migration.sql`. В Auth включите Email/password и отключите публичную регистрацию: пользователей создаёт сервер после проверки Telegram. Project URL имеет вид `https://<project-ref>.supabase.co`. Для `DATABASE_URL` используйте PostgreSQL Session pooler с `sslmode=require`.
- **Render:** используйте [render.yaml](render.yaml) и корневой [Dockerfile](Dockerfile). Один web-сервис Free обслуживает API, Telegram webhook и фоновые задачи; проверка доступности — `/health`. ENV: `DATABASE_URL`, `BOT_TOKEN`, `APP_URL`, `CORS_ORIGINS`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, стабильный `SUPABASE_TELEGRAM_SECRET`, `TELEGRAM_WEBHOOK_SECRET`, `AUTH_PROVIDER=supabase`, `AUTO_CREATE_TABLES=false`, `DEV_AUTH=false`, `BOT_MODE=webhook`. При создании через Blueprint два секрета генерируются автоматически. Необязательные настройки описаны в [.env.example](.env.example).
- **Vercel:** корень репозитория, сборка `npm run build`, результат `dist`; настройки в [vercel.json](vercel.json). ENV: `VITE_API_BASE_URL=https://<api>.onrender.com/api`. На Render задайте `APP_URL` равным адресу фронтенда, а `CORS_ORIGINS` — списку разрешённых адресов без путей. После изменения Vite ENV пересоберите фронтенд.
- **Telegram:** в BotFather задайте Main Mini App и меню с HTTPS-адресом фронтенда. Бот использует токен того же аккаунта, через который открывается Mini App.

`.env` не хранится в Git. `BOT_TOKEN`, `DATABASE_URL`, `service_role` и остальные серверные секреты должны оставаться на бэкенде; переменные `VITE_*` публичны. Бесплатный Render может засыпать: фоновые уведомления и события обрабатываются после пробуждения.

## Проверка

```powershell
npm run build
.venv/Scripts/python -m pytest backend/tests -q
```

Папка `advent/` содержит отдельное приложение со своим стеком и [инструкцией запуска](advent/README.md); основной Mini App запускается из корня.

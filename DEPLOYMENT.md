# Деплой: Vercel + Render + Supabase

Корень фронтенда и Vercel Root Directory — корень репозитория (`package.json`).
Стек: React/Vite, FastAPI/SQLAlchemy, PostgreSQL. Публикация в аккаунты хостингов
ещё не выполнялась. Локальная `.env` не отправляется в Vercel/Render автоматически.

## 1. Supabase

1. Создайте отдельный проект. В SQL Editor выполните **весь** `supabase_init.sql`.
   Его можно повторно запускать: таблицы/данные сохраняются, функции, триггер,
   политики и права приложения приводятся к описанной конфигурации.
2. В Authentication включите Email/password provider. Отключите публичную
   регистрацию новых пользователей (`Allow new users to sign up`): пользователей
   создаёт только сервер через Admin API после проверки подписи Telegram.
   Отправка писем не используется: технический email подтверждается сервером.
3. В Auth URL Configuration задайте Site URL = HTTPS-домен Vercel. При использовании
   redirect flows добавьте этот домен в Redirect URLs; текущий Telegram-вход
   не использует OAuth redirect.
4. Из Connect → Session pooler скопируйте PostgreSQL connection string.
   Для постоянного FastAPI-процесса на IPv4 подходит Session pooler, порт 5432.
   Добавьте `?sslmode=require` (или `&sslmode=require`, если уже есть параметры).
   Пароль с символами `@:/?#%` должен быть URL-encoded.
5. Скопируйте Project URL, legacy JWT `anon` и legacy JWT `service_role` API keys
   в настройки Render. Это разные значения: API key не является паролем БД.
   Project URL находится в настройках **конкретного проекта** (Data API / API URL;
   расположение пункта может зависеть от версии Dashboard). Нужен адрес
   `https://<project-ref>.supabase.co`, а не ссылка на сайт Dashboard.
   `https://supabase.com/dashboard/org/...` — адрес организации, её ID нельзя
   использовать как project-ref. Неверный адрес отвергается до отправки ключей;
   ответы Auth `404/405` показываются как ошибка endpoint, а не ошибка service_role.

Настраиваемых ENV внутри Supabase для этого приложения **нет**. SQL, Auth provider,
настройки регистрации и URL задаются в Dashboard. Edge Functions не используются.

Схема сохраняет числовые ID существующего API; у таблиц также есть постоянные
UUID (`uid`), а `profiles.id` и `users.auth_user_id` связаны с `auth.users.id`
через UUID FK с `ON DELETE CASCADE`. Даты событий и создания — `timestamptz`.
JSON вишлиста/персонажа хранится в `text`, как ожидает текущий Python-код.
Unix-expiry сессий и старые epoch-поля сохранены для совместимости.
`draw_archives` — только совместимость модели, новой истории жеребьёвки нет.

RLS включён на всех таблицах приложения. Клиент может читать свои профиль,
настройки, персонажа, членство и уведомления; менять в профиле — только имя,
username и картинку. Идентичность Telegram берётся исключительно из доверенных
`raw_app_meta_data`, а не редактируемых пользователем метаданных.
Закрытые таблицы групп, пар, сообщений и приглашений доступны через FastAPI:
сервер проверяет членство, роль и отдаёт безопасный ответ без идентификатора
анонимного отправителя. Нельзя открывать эти таблицы широкой RLS-политикой.

Скрипт рассчитан на новый проект Supabase или повторный запуск поверх своей схемы.
Он не переносит существующие записи из локальной SQLite и не является миграцией
произвольной старой PostgreSQL-схемы. Существующая локальная база остаётся на месте.

## 2. Render

`render.yaml` создаёт **один бесплатный Docker Web Service (`plan: free`)**.
FastAPI обслуживает API и Telegram webhook в одном Uvicorn-процессе;
отдельный Background Worker и запуск `python -m backend.bot` не нужны.
Для ручного создания используйте корневой Dockerfile и выберите Free.
Docker включает Chromium, необходимый для запасного способа импорта товаров.
Build context — корень репозитория (`dockerContext: .`), Dockerfile — `./Dockerfile`.
При ручном создании сервиса оставьте Root Directory пустым (корень), Docker Context
`.` и Dockerfile Path `./Dockerfile`; команды COPY используют пути `backend/...`.

Образ использует Python 3.13 на Debian Bookworm. До запуска Playwright устанавливаются
`libatomic1` и CA certificates: встроенный Node драйвера иначе может упасть с
`error while loading shared libraries: libatomic.so.1`. Флаг `--with-deps` сам
не исправляет это, поскольку для его обработки уже должен запуститься Node.
Python-пакеты устанавливаются только из бинарных wheel; `psycopg[binary]` не
требует `gcc`/`libpq-dev`. Этапы pip, проверки Playwright и установки Chromium
разделены, чтобы конкретная ошибка была видна в Build Logs.
Сборка также проверяет импорт бэкенда/бинарного PostgreSQL-драйвера и запускает
Chromium на локальном HTML без обращений к магазинам и подключения к БД.

Локальная проверка при наличии Docker:

```powershell
docker build --progress=plain -t gnome-alone-api .
```

После отправки исправлений в Git запустите Render **Clear build cache & deploy**.
Серверные ENV нужны при старте контейнера, не при сборке; `.env` в образ не попадает.

ENV Web Service:

| Переменная | Значение |
| --- | --- |
| `DATABASE_URL` | Session pooler URL Supabase, например `postgresql://postgres.PROJECT:PASSWORD@POOLER:5432/postgres?sslmode=require` |
| `AUTH_PROVIDER` | `supabase` |
| `AUTO_CREATE_TABLES` | `false` — сначала SQL Editor, затем старт сервера |
| `DEV_AUTH` | `false` |
| `SUPABASE_URL` | `https://PROJECT.supabase.co` |
| `SUPABASE_ANON_KEY` | Legacy JWT `anon` key; сервер использует его для Auth token endpoints |
| `SUPABASE_SERVICE_ROLE_KEY` | Legacy JWT `service_role` key; только сервер |
| `SUPABASE_TELEGRAM_SECRET` | Случайная строка ≥32 символов; Blueprint генерирует её автоматически. Сохраняйте между деплоями |
| `BOT_TOKEN` | Токен от BotFather; только сервер |
| `BOT_MODE` | `webhook` — бот работает внутри API |
| `TELEGRAM_WEBHOOK_SECRET` | Случайная строка 32–256 символов, Blueprint генерирует автоматически. Сохраняйте между деплоями |
| `TELEGRAM_WEBHOOK_BASE_URL` | Обычно не нужен: Render автоматически задаёт `RENDER_EXTERNAL_URL`. Вне Render укажите HTTPS origin API, без `/api` |
| `APP_URL` | `https://YOUR-PROJECT.vercel.app` — фронтенд, без `/api` |
| `CORS_ORIGINS` | Точные origins фронтенда через запятую, без путей: `https://YOUR-PROJECT.vercel.app,https://your-domain.kz` |
| `PRODUCT_BROWSER` | `true`; опционально `false` для отключения браузерного fallback |
| `PRODUCT_PROXY_URL` | Необязательно: операторский proxy для магазинов, если нужен |

`PORT` назначает Render; вручную задавать не нужно. Сервер стартует одним процессом
Uvicorn; scheduler жеребьёвки и уведомлений работает внутри него каждые 30 секунд.
Публичный health check — `GET /health` (старый `/api/health` тоже работает),
проверяет подключение к таблице пользователей и не требует авторизации.
После 15 минут без входящего трафика бесплатный сервис Render засыпает;
следующий запрос Mini App или Telegram webhook запускает его снова. Холодный
старт может занять около минуты. Во время сна scheduler не работает:
просроченные жеребьёвки и уведомления обрабатываются после пробуждения.
Хранение пользователей и заданий остаётся в Supabase, а не на локальном диске.
Free имеет месячные лимиты часов, трафика и сборок. Для бюджета $0 не включайте
платные ресурсы; проверьте spend limit/настройки оплаты в Dashboard:
перерасход трафика и сборок при подключённой оплате может тарифицироваться.
См. [бесплатные сервисы Render](https://render.com/docs/free).

На старте FastAPI проверяет конфигурацию и в фоновой async-задаче устанавливает
кнопку Mini App и webhook `https://YOUR-API.onrender.com/api/telegram/webhook`.
Настройка повторяется при временной ошибке Telegram и не блокирует HTTP-старт.
Заголовок `X-Telegram-Bot-Api-Secret-Token` проверяется до обработки update.
В качестве `secret_token` используется SHA-256 от `TELEGRAM_WEBHOOK_SECRET`:
это позволяет использовать автоматически генерируемый Render base64-секрет.
`/start` возвращает Telegram JSON-команду `sendMessage` с кнопкой приложения
прямо в ответе webhook. `getUpdates` в контейнере не запускается.
При остановке сервера async-задачи корректно отменяются; webhook остаётся
зарегистрированным, чтобы новый входящий update мог разбудить Free-сервис.
Пользователь должен нажать `/start`, чтобы бот мог присылать уведомления.
В BotFather задайте Main Mini App URL тем же адресом Vercel.

Не запускайте старый polling-бот на другом компьютере с тем же токеном:
Telegram не допускает `getUpdates` при активном webhook. Локальный launcher
проверяет этот конфликт и отказывается запускаться; при `BOT_MODE=webhook`
он также явно запрещён. Для переключения на локальный polling сначала
остановите webhook-деплой и удалите webhook через Telegram Bot API.
Если старый Blueprint уже создал платный worker, удалите этот существующий
ресурс в Dashboard и убедитесь, что у Web Service выбран Free: удаление
описания из YAML само по себе не гарантирует удаления созданного ресурса.

## 3. Vercel

Импортируйте Git-репозиторий, Root Directory `.`. `vercel.json` задаёт Vite,
`npm run build`, каталог `dist` и SPA fallback. `/api` исключён из fallback:
реальные API-запросы направляются непосредственно на Render.

Единственная обязательная переменная фронтенда:

```dotenv
VITE_API_BASE_URL=https://YOUR-API.onrender.com/api
```

Установите её для Production и нужных Preview deployments, затем выполните
Redeploy: Vite подставляет ENV при сборке. Каждый разрешённый Preview origin
также нужно добавить в Render `CORS_ORIGINS`. Wildcard не включён автоматически.
Для локальной разработки без этой переменной используется Vite proxy `/api`.

В поле ENV вставляйте **сам URL**, без Markdown `[адрес](адрес)`, обратных кавычек
или кавычек вокруг значения. Фронтенд распознаёт случайно скопированную Markdown-ссылку,
но в Dashboard всё равно следует хранить чистый URL. Неверный формат адреса,
сетевой сбой и HTTP-ошибка API показываются отдельно от отсутствия Telegram initData.
После изменения ENV всегда нужна новая сборка Vercel.

`VITE_SUPABASE_URL` и `VITE_SUPABASE_ANON_KEY` сейчас не нужны: фронтенд ходит
в FastAPI, а сервер связывает Telegram и Supabase Auth. `NEXT_PUBLIC_*` не
используется, потому что проект на Vite. Любое значение `VITE_*` публично.

**Не помещайте `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_TELEGRAM_SECRET`,
`DATABASE_URL`, `TELEGRAM_WEBHOOK_SECRET` и `BOT_TOKEN` в Vercel ENV с `VITE_*`, клиентский код или Git.**
В текущей архитектуре они вообще не нужны на Vercel, храните их только на Render.
Legacy `service_role` обходит RLS; это административный серверный ключ.

## Как работает вход и сохранение

Mini App получает Telegram initData. FastAPI проверяет HMAC-подпись и срок,
создаёт/находит Auth-пользователя с техническим email и секретом, полученным через
HMAC от Telegram ID. Пользователь не вводит email или пароль. Пароль не отдаётся
клиенту и не сохраняется в прикладных таблицах; его хешированием управляет Supabase.
Это серверный мост, а не встроенный Telegram OAuth provider Supabase.

Триггер Auth создаёт/обновляет `public.profiles`; прикладной `users.auth_user_id`
связывает персонажа, группы и желания с этой идентичностью. Клиент получает
реальные Supabase access/refresh tokens, хранит их отдельно для каждого Telegram
аккаунта и автоматически обновляет сессию. FastAPI проверяет access token через
Supabase `/auth/v1/user`. Сбой сети не удаляет кэш. Новое устройство входит через
подписанный Telegram в ту же запись БД. Персонажи/группы не зависят от localStorage.

Локальный режим `AUTH_PROVIDER=telegram` сохраняет прежние 30-дневные сессии с
Argon2id. В Supabase-режиме собственные таблицы сессий не используются и нельзя
обещать Argon2id для внутреннего хранилища паролей управляемого Auth.

Удаление аккаунта сначала удаляет личные данные и отвязывает Auth UUID, сохраняя
обезличенного участника обмена. Затем удаляет Auth-пользователя и профиль.
При временной ошибке Supabase задание удаления сохраняется в закрытой таблице
`auth_deletion_jobs` и повторяется scheduler; повторный вход до завершения запрещён.

## Проверки перед публикацией

```powershell
npm ci
npm run build
npm run test:sql
npm run test:session
npm run test:login
.venv/Scripts/python -m pytest backend/tests -q
```

SQL-тест использует настоящий PostgreSQL-движок PGlite (WASM) со стендом
Supabase auth-схемы: проверяет повторный запуск, триггер/обновление/backfill,
RLS, запрет раскрытия пар/отправителя и каскадное удаление.
Auth-тест использует mock HTTP: реальные ключи и доступ к вашему Supabase не нужны.
Docker и hosted Supabase/Vercel/Render нужно дополнительно проверить после
заполнения ключей: `/health`, команда `/start` в Telegram, вход с 3 аккаунтов, одна группа, жеребьёвка,
чат, повторное открытие Mini App и обновление сессии.

Ограничения магазинов остаются: Ozon/WB/Kaspi могут блокировать IP хостинга.
Деплой не гарантирует обход таких ограничений; ручное добавление доступно.

Документация: [Vercel rewrites](https://vercel.com/docs/rewrites),
[Render Blueprint](https://render.com/docs/blueprint-spec),
[Supabase connection modes](https://supabase.com/docs/guides/database/connecting-to-postgres),
[Supabase Admin createUser](https://supabase.com/docs/reference/javascript/auth-admin-createuser).

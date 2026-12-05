# Gnome Alone
React + Vite / FastAPI + SQLAlchemy / PostgreSQL.

Private saved profile addresses: [DELIVERY_ADDRESS.md](DELIVERY_ADDRESS.md).
Run [supabase_delivery_address_migration.sql](supabase_delivery_address_migration.sql)
before deploying the address feature. Carrier integration is a separate step.

Secret group gift collections and pixel piggy bank:
[GIFT_FUNDS.md](GIFT_FUNDS.md). Run
[supabase_gift_funds_migration.sql](supabase_gift_funds_migration.sql) before deploying this feature.

Telegram group commands, Advent wishes, migration and game UI changes:
[CHAT_ADVENT.md](CHAT_ADVENT.md). Existing Supabase projects must run
[supabase_chat_advent_migration.sql](supabase_chat_advent_migration.sql) before deployment.

Production deployment on **Vercel + Render + Supabase**: see [DEPLOYMENT.md](DEPLOYMENT.md).
Run [supabase_init.sql](supabase_init.sql) in Supabase SQL Editor before starting Render.
The production Auth provider and schema initialization differ from the local preview below.
Render Free uses a single web service: API + Telegram webhook, no separate paid worker.
Use `BOT_MODE=webhook` on Render; standalone polling instructions below are for local mode only.

## Local launch (PowerShell)
1. npm install
2. python -m venv .venv
3. .venv/Scripts/python -m pip install -r backend/requirements.txt
4. Copy-Item .env.example .env
5. docker compose up -d db
6. .venv/Scripts/python -m uvicorn backend.main:app --host 0.0.0.0 --port 8000
7. In another terminal: npm run dev

Preview: http://localhost:5173. API docs: http://localhost:8000/docs.
VS Code F5: Mini App live preview.

The actual `.env` is at the repository root (`D:/gnome-alone/.env`) and is ignored by Git. Fill BOT_TOKEN and BOT_USERNAME there; never add a bot token to frontend code. Restart the API and bot after changing it. The generated local .env uses persistent SQLite for preview; replace DATABASE_URL with the PostgreSQL URL from .env.example for production. DEV_AUTH is false in that file; the currently running local preview may explicitly override it with a process environment variable.

Configure DATABASE_URL, BOT_TOKEN, public HTTPS APP_URL in .env. Run .venv/Scripts/python -m backend.bot for the Telegram /start command and menu button. Users must start the bot to receive notifications.

Telegram does not host the application's code. Deploy the built frontend, FastAPI, database and bot to a server, expose the app over HTTPS, and set that address as APP_URL. Configure Main Mini App or /setmenubutton in @BotFather; backend.bot can set the menu button automatically. Opening it supplies signed initData: the backend verifies the signature and timestamp, then finds the profile by verified Telegram ID. The same Telegram account on another device opens the same groups and character. Profile name, surname and @username update from signed Telegram data on login.

Reference: [Telegram Mini App setup and validation](https://core.telegram.org/bots/webapps).

For local preview without Telegram set DEV_AUTH=true. Open separate tabs with ?dev=1, ?dev=2, ?dev=3 for multiple users. Disable DEV_AUTH in production. Without DATABASE_URL the application uses SQLite for local development only. Production requires PostgreSQL.

## Local / single-server deployment (legacy Telegram sessions)
Build with npm run build. Run uvicorn backend.main:app --host 0.0.0.0 --port 8000 from the repository root. FastAPI serves dist and /api on one origin. Configure HTTPS reverse proxy, persistent PostgreSQL storage, backups and process restarts. Start python -m backend.bot separately. Public hosting and repository publication remain to be configured; keep hosting active at least seven days.

Tables are created at startup. Future schema changes require migrations. Background worker checks automatic draws every 30 seconds, retries Telegram delivery up to five times, and reminds within 24 hours before the gift date. Impossible scheduled draws require correcting exclusions; manual draw displays the reason.

Telegram authentication validates signed initData server-side; repeated login for the same verified Telegram ID opens the same profile and updates its name/avatar. DEV_AUTH is a separate local preview mode and must remain false in production. No passwords are collected. Session secrets are protected using Argon2id (64 MiB, 3 passes, parallelism 2, random salt); SHA-256 is used only as an indexed session selector. Sessions expire after 30 days and are extended after successful session resume. The new session_proofs table is created at startup; older sessions without an Argon2id proof must log in again. Readable data such as wishlists, messages and the Telegram chat ID cannot be replaced with irreversible hashes: they are needed to display content and deliver notifications. Account deletion erases personal identifiers, wishlists, sent messages, session proofs and sessions while retaining an anonymized participant in ongoing exchanges. Pairs are visible only to their giver until the organizer explicitly reveals them after the gift date.

Protocol references: [Telegram initData validation](https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app), [Argon2id parameters](https://argon2-cffi.readthedocs.io/en/stable/parameters.html).

## First visit and groups

An animated HO HO HO loader precedes login. New participants see the pixel gnome welcome and choose Create or Join. Creation asks one question per screen: name, budget (slider or number), draw date, draw time, gift date, gift time, then a pre-draw exclusions setup with invitation code. Dates are converted from the participant's local timezone to UTC offsets. THE FACTORY GOT YOUR REQUEST appears only after the API confirms creation/join, then transitions to the group. Existing participants open their groups directly; the small + button beside the group selector reopens the wizard. Closing the wizard keeps the current group. Invite links still join automatically after successful authentication.

## Verification
.venv/Scripts/python -m pytest backend/tests -q
npm run build

Tests cover matching constraints, impossible matching, multiple accounts, authorization, chat privacy, gift statuses, early reveal denial and session revocation. Tests use SQLite in memory. PostgreSQL and actual Telegram delivery require integration testing with 3–6 real accounts.

## Product import

The wishlist includes a product importer for Kaspi links, Wildberries links/articles and Ozon links/articles. POST /api/products/import requires authentication and returns a preview; the user then adds it to the active group's wishlist. Images, description, approximate price, currency and retrieval time persist inside existing wishlist JSON, so no schema migration is needed. The recipient's giver sees the same product card.

The compact store dropdown defaults to Auto. Links (including shared text with a URL) identify their store. Bare articles require choosing Wildberries or Ozon before any lookup; the backend also rejects ambiguous articles without a selected store. A fetched card is a draft: its title, description and comment can be edited, and only explicit confirmation saves it to the wishlist. Prices show the fetched number without an approximate symbol and are labelled as the price at the time of adding. The importer reads JSON-LD/OpenGraph, Wildberries public media cards and Ozon storefront widgets. It validates redirects, limits response size and caches successful imports for 15 minutes. Compressed responses are decoded only once. When HTTP extraction fails it renders the public page in a bounded Playwright browser (two concurrent sessions, 32-second limit); it does not solve CAPTCHAs or bypass account access.

On Windows the browser fallback uses installed Edge; on Linux install Chromium and system dependencies with `.venv/bin/python -m playwright install --with-deps chromium`. PRODUCT_BROWSER=false disables this fallback; PRODUCT_BROWSER_CHANNEL overrides its browser channel. The server requires subprocess support for Playwright (run the documented single uvicorn process, not an incompatible Windows event loop).

It never imports a product without a title and image URL. Prices can be unavailable and are never fabricated. Live verification after the compression fix retrieved a Kaspi title/photo/price and completed WB import + wishlist save in a mobile browser. Ozon continues to show an access restriction from this network even in the browser; real Ozon import remains blocked here. Manual linked entries allow entering a photo URL and price when storefronts are unavailable.

The original gift.png remains in the repository; participant avatars now use saved character designs. Snow, garlands, displacement glass effects and tab transitions are retained. Bottom navigation supports dragging while holding, with a sliding highlight and enlarged icon; its labels stay fixed.

## Characters, gifts and performance

Character customization persists in character_profiles (gnome/Santa, skin tone, hair/beard, eyes, coat, beard length and accessory). The plain gnome is the default. Tap the character pencil in the profile to edit it; member avatars use these characters across groups. These new tables are created at startup without changing existing table columns.

The giver can transmit a gift presentation from the recipient tab, selecting a wishlist item or entering a name and optional photo URL. The recipient sees a two-part story, can replay it, and its opened state persists in gift_deliveries. Preparing a presentation does not mark the gift bought. The recipient cannot fetch its contents or open the story until the dated announcement. After announcement, the saved giver character and name appear; confirming the final story screen records the gift received. Closing the intro without confirming does not acknowledge receipt. Chat responses contain only message id, text and relative side (me/them), never sender IDs, names or skins. Authorization and both story states are covered by tests.

Wishlist entries are in a collapsible area with its own scroll limit. The top + opens a native modal for import/manual creation; folding is remembered locally per user/group, while items persist in the database. Group polling pauses while a modal is open or the tab is hidden. Glass displacement maps are cached and rendered at bounded resolution, unchanged cards reuse their filters, and the bottom labels are outside the magnification filter. The deer text burst runs on a tap, not continuously.

Ozon access can still be restricted by the hosting IP. PRODUCT_PROXY_URL optionally configures an operator-provided proxy for both HTTP and browser extraction. It is not an automatic bypass or a promise that every product will be available. Failures are bounded to 30 seconds and manual entry remains available.


## Session restoration and database tables

The client caches the token/expiry in localStorage under an account-specific key. POST /api/auth/resume requires both a valid token and freshly signed Telegram data matching the session owner. Resume reuses the existing session row and extends its lifetime by 30 days; profile and character data are retained. Expired/deleted tokens fall back to automatic signed Telegram login into the same profile, without manual registration. Network errors do not discard a cached token. Switching Telegram accounts cannot reuse the other account's session. Deleting an account clears its local token and revokes all server sessions. If Telegram clears WebView storage, automatic signed login still restores the profile from the database.

Telegram supplies verified identity; the application maintains its own users and data. The current local database is the persistent santa.db SQLite file. Production PostgreSQL is configured through DATABASE_URL; changing databases does not automatically copy existing SQLite rows.

| Table | Stored data |
| --- | --- |
| users | Internal user ID, unique Telegram ID, name, avatar URL, notification preferences |
| character_profiles | Character configuration and Telegram username |
| sessions | Hashed session lookup key, owner and expiry |
| session_proofs | Salted Argon2id verification hash for session secrets |
| groups | Organizer, name, budget, dates, invitation code and lifecycle flags |
| members | Group membership, wishlist JSON and what not to give |
| pairs | Private giver/receiver mapping and gift statuses |
| exclusions | Draw exclusions |
| messages | Pair-scoped anonymous chat history |
| notices | Pending/sent Telegram notifications |
| gift_deliveries | Gift title/photo, character snapshot and opened state |
| draw_states | Setup-complete gate and persistent draw error for organizer notification |
| draw_runtime | Current draw version and actual performed timestamp (no user-facing history) |
| game_scores | Personal best records for the current group and the global game leaderboard |

The deer burst randomly chooses four phrases from GNOME, GIFT, XMAS, HOHO, HAPPY NEW YEAR, ON MY WAY, SANTA CLAUS, DEDMOROZ, DEER, JINGLE BELLS, LET IT SNOW and MAGIC DELIVERY. Coordinates start at the actual deer button centre. Measured text widths constrain endpoints to the progress block; text stays on its own visible layer and fades out before removal.


## Draw rounds and announcement lifecycle

Creation through the wizard sets setup_pending=true. The creator shares the displayed invitation code and selects member-account exclusions on the last setup screen; these are always bidirectional. The worker will not draw while setup is pending. Finish setup to enable the scheduled/manual server draw. Impossible automatic draws persist their error and queue one organizer notification per changed error; the UI offers a correction dialog and retry through the draw panel.

The purchase button updates the giver's bought flag. Shared progress reserves 90 percent for purchases and 10 percent for confirmed receipts. When everyone bought a gift the bar glows. On/after gift_at, the worker or the next group/story request publishes the ceremony regardless of purchase flags, empty wishlists or missing presentations. Gift presentations and wishlists are optional; missing presentations get a persisted character-only story. The organizer may also announce manually under the same date rule. Incoming gift content, names and skins stay unavailable until then. Reaching the final story chapter marks receipt; its screenshot-friendly screen stays open until closed with the cross. The story can be replayed without duplicating receipts or notices. When everyone confirms, progress reaches 100 percent and DELIVERED TO THE FACTORY.

Exclusions are configured only in the group before its draw, or in the explicit new-draw dialog. Select two or more members: every selected pair is excluded in both directions, and multiple sets can be added. The server checks for a perfect matching before saving, so impossible additions leave the previous valid configuration intact. Exclusions disappear after drawing. The organizer profile contains only the new-draw button, not a duplicate exclusions panel.

The profile's new draw requires confirmation, computes a replacement before changing data, and stores only the current result. Old chats and gift presentations are reset; profiles, wishes, characters and authentication sessions are retained. No new archives are written, and the history API/UI has been removed. Legacy archive storage is used only for version migration and personal-data cleanup. The API never returns a group-wide pair mapping to the organizer, including after announcement; each giver sees their own recipient, and a recipient learns their own giver during the ceremony.

Manual drawing can run before draw_at. The scheduled worker draws only if no result exists. Actual draw time (manual or scheduled) is stored and shown at the top of the group. For draws performed before timestamp recording was introduced, the app does not invent a date. Automatic draw errors appear inline; error modals open only in response to an explicit failed user action, so closing one does not cause polling/remounts to reopen it.

Pair mutations accept a round number; delayed purchase/chat/presentation/receipt writes from an old screen are rejected after a redraw. PostgreSQL group-row locks serialize these mutations and redraw. The frontend resets active chats/presentations on round change. Backups and a persistent production PostgreSQL volume are still required for infrastructure failures; local preview data stays in santa.db.

Navigation uses one smooth clipped lens with a magnified, softly blurred copy only while pressing or dragging. At rest only the selection highlight is visible, with original sharp text. Original icons and labels do not use displacement filters. The animation frame loop stops after the lens settles.

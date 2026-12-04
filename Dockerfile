FROM python:3.13-slim-bookworm
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PIP_NO_CACHE_DIR=1 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
WORKDIR /app
# Playwright's bundled Node requires libatomic even to run its dependency installer.
# Install it BEFORE invoking `python -m playwright`, including --with-deps.
RUN apt-get update \
    && apt-get install -y --no-install-recommends libatomic1 ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY backend/requirements.txt backend/requirements.txt
RUN python -m pip install --only-binary=:all: -r backend/requirements.txt \
    && python -m pip check
RUN python -m playwright --version \
    && python -m playwright install --with-deps chromium \
    && rm -rf /var/lib/apt/lists/*
COPY backend backend
RUN python -m compileall -q backend \
    && python -c "import backend.main, psycopg; assert psycopg.pq.__impl__ == 'binary'"
# Exercise the installed browser without external sites, credentials or a database.
# This catches missing shared libraries during the build, before deployment.
RUN python -c "from playwright.sync_api import sync_playwright; p = sync_playwright().start(); browser = p.chromium.launch(headless=True); page = browser.new_page(); page.set_content('<title>build-ok</title>'); assert page.title() == 'build-ok'; browser.close(); p.stop(); print('Chromium build smoke check passed')"
# One HTTP process owns the API, Telegram webhook and in-process scheduler.
# Do not launch backend.bot polling alongside this production container.
CMD ["sh", "-c", "exec uvicorn backend.main:app --host 0.0.0.0 --port ${PORT:-8000} --workers 1"]

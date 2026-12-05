"""Render public product pages when static metadata is unavailable; no CAPTCHA bypass."""
import asyncio
import os
import re
import time
from urllib.parse import urlsplit, unquote, urlencode

from backend.products import ProductError, normalize, parse_html, clean, amount, image_url

_slots = asyncio.Semaphore(2)


async def search_product(query, market):
    """Search visible marketplace results as a last resort after a product-page parse fails."""
    if os.getenv('PRODUCT_BROWSER', 'true') != 'true':
        raise ProductError('Поиск в магазине отключён настройкой PRODUCT_BROWSER.')
    from playwright.async_api import async_playwright, Error as BrowserError
    hosts = {'kaspi': 'kaspi.kz', 'wb': 'www.wildberries.ru', 'ozon': 'www.ozon.ru'}
    if market not in hosts or not query.strip():
        raise ProductError('Не удалось определить магазин или название товара для поиска.')
    encoded = urlencode({'text' if market in ('kaspi', 'ozon') else 'search': query})
    search_url = {
        'kaspi': 'https://kaspi.kz/shop/search/?' + encoded,
        'wb': 'https://www.wildberries.ru/catalog/0/search.aspx?' + encoded,
        'ozon': 'https://www.ozon.ru/search/?' + encoded,
    }[market]
    allowed_images = {
        'kaspi': ('kaspi.kz', 'cdn-kaspi.kz'),
        'wb': ('wildberries.ru', 'wbbasket.ru', 'wbstatic.net'),
        'ozon': ('ozon.ru', 'ozone.ru'),
    }[market]
    product_path = {
        'kaspi': r'/shop/p/',
        'wb': r'/catalog/\d+',
        'ozon': r'/product/',
    }[market]
    try:
        async with asyncio.timeout(16), _slots, async_playwright() as p:
            options = {'headless': True}
            if os.name == 'nt':
                options['channel'] = 'msedge'
            if os.getenv('PRODUCT_BROWSER_CHANNEL'):
                options['channel'] = os.environ['PRODUCT_BROWSER_CHANNEL']
            if os.getenv('PRODUCT_PROXY_URL'):
                proxy = urlsplit(os.environ['PRODUCT_PROXY_URL'])
                options['proxy'] = {'server': f'{proxy.scheme}://{proxy.hostname}:{proxy.port or 8080}'}
                if proxy.username:
                    options['proxy'].update(username=unquote(proxy.username), password=unquote(proxy.password or ''))
            browser = await p.chromium.launch(**options)
            try:
                context = await browser.new_context(locale='ru-RU', viewport={'width': 1280, 'height': 900}, service_workers='block')

                async def guard(route):
                    request = route.request
                    host = urlsplit(request.url).hostname or ''
                    try:
                        if request.is_navigation_request():
                            normalize(request.url)
                        elif request.resource_type in ('image', 'font', 'media'):
                            return await route.abort()
                        elif not any(host == d or host.endswith('.' + d) for d in ('kaspi.kz', 'cdn-kaspi.kz', 'wildberries.ru', 'wildberries.kz', 'wb.ru', 'wbbasket.ru', 'wbstatic.net', 'ozon.ru', 'ozon.kz', 'ozon.com', 'ozon.by', 'ozone.ru')):
                            return await route.abort()
                    except ValueError:
                        return await route.abort()
                    await route.continue_()

                page = await context.new_page()
                response = await page.goto(search_url, wait_until='domcontentloaded', timeout=10000)
                if not response or response.status >= 400:
                    raise ProductError('Маркетплейс не открыл поиск по этому запросу.')
                await page.wait_for_timeout(700)
                cards = await page.evaluate('''(productPath) => {
                  const matches = [...document.querySelectorAll('a[href]')].filter(a => {
                    try { return new RegExp(productPath, 'i').test(new URL(a.href).pathname) } catch { return false }
                  });
                  const seen = new Set();
                  return matches.map(a => {
                    const root = a.closest('article') || a.closest('[data-widget]') || a.parentElement?.parentElement || a;
                    const img = root.querySelector('img');
                    const title = root.querySelector('h3,h2,[title]')?.textContent?.trim() || img?.alt || a.getAttribute('title') || a.innerText;
                    const text = root.innerText || title || '';
                    const href = a.href;
                    const key = href.split('?')[0];
                    if (seen.has(key)) return null;
                    seen.add(key);
                    return {href, title, image: img?.getAttribute('src') || img?.getAttribute('data-src') || img?.getAttribute('srcset')?.split(',')[0]?.trim().split(' ')[0] || '', text};
                  }).filter(Boolean).slice(0, 12);
                }''', product_path)
                for card in cards:
                    try:
                        link, actual_market = normalize(card.get('href', ''))
                    except (ValueError, TypeError):
                        continue
                    if actual_market != market or not re.search(product_path, urlsplit(link).path, re.I):
                        continue
                    title = clean(card.get('title'), 200)
                    image = image_url(card.get('image'), link)
                    image_host = (urlsplit(image).hostname or '').lower()
                    if not title or not image or not any(image_host == h or image_host.endswith('.' + h) for h in allowed_images):
                        continue
                    text = clean(card.get('text'), 1000)
                    detail = {}
                    try:
                        detail_response = await page.goto(link, wait_until='domcontentloaded', timeout=4000)
                        if detail_response and detail_response.status < 400:
                            detail = parse_html(await page.content(), link, market)
                    except BrowserError:
                        pass
                    title = clean(detail.get('t') or title, 200)
                    image = detail.get('image') or image
                    image_host = (urlsplit(image).hostname or '').lower()
                    if not any(image_host == h or image_host.endswith('.' + h) for h in allowed_images):
                        image = image_url(card.get('image'), link)
                    description = clean(detail.get('description') or text, 1000)
                    if not description or description.casefold() == title.casefold():
                        description = f'Товар найден по запросу «{query}». Откройте карточку на {hosts[market]} для подробного описания.'
                    price_match = re.search(r'([\d][\d\s\u00a0\u2009]*(?:[.,]\d{1,2})?)\s*[₽₸]', text)
                    return {'t': title, 'c': '', 'l': link, 'image': image, 'description': description,
                            'price': detail.get('price') or (amount(price_match[1]) if price_match else None),
                            'currency': 'KZT' if market == 'kaspi' else 'RUB', 'market': market, 'fetched_at': int(time.time())}
                raise ProductError('Поиск не вернул карточку товара с доступным фото.')
            finally:
                await browser.close()
    except ProductError:
        raise
    except (BrowserError, TimeoutError, NotImplementedError, OSError):
        raise ProductError('Не удалось найти товар в магазине. Попробуйте вставить прямую ссылку или добавить его вручную.') from None


async def browser_product(url, market):
    if os.getenv('PRODUCT_BROWSER', 'true') != 'true':
        raise ProductError('Магазин не отдал карточку. Попробуйте позже или добавьте товар вручную.')
    from playwright.async_api import async_playwright, Error as BrowserError
    normalize(url)
    try:
        async with asyncio.timeout(32), _slots, async_playwright() as p:
            options = {'headless': True}
            if os.name == 'nt':
                options['channel'] = 'msedge'
            if os.getenv('PRODUCT_BROWSER_CHANNEL'):
                options['channel'] = os.environ['PRODUCT_BROWSER_CHANNEL']
            if os.getenv('PRODUCT_PROXY_URL'):
                proxy = urlsplit(os.environ['PRODUCT_PROXY_URL'])
                options['proxy'] = {'server': f'{proxy.scheme}://{proxy.hostname}:{proxy.port or 8080}'}
                if proxy.username:
                    options['proxy'].update(username=unquote(proxy.username), password=unquote(proxy.password or ''))
            browser = await p.chromium.launch(**options)
            try:
                context = await browser.new_context(locale='ru-RU', viewport={'width': 1280, 'height': 900}, service_workers='block')
                async def guard(route):
                    request = route.request
                    host = urlsplit(request.url).hostname or ''
                    try:
                        if request.is_navigation_request():
                            normalize(request.url)
                        elif request.resource_type in ('image', 'font', 'media'):
                            return await route.abort()
                        elif not any(host == d or host.endswith('.' + d) for d in ('kaspi.kz', 'cdn-kaspi.kz', 'wildberries.ru', 'wildberries.kz', 'wb.ru', 'wbbasket.ru', 'wbstatic.net', 'ozon.ru', 'ozon.kz', 'ozon.com', 'ozon.by', 'ozone.ru')):
                            return await route.abort()
                    except ValueError:
                        return await route.abort()
                    await route.continue_()
                await context.route('**/*', guard)
                page = await context.new_page()
                await page.goto(url, wait_until='domcontentloaded', timeout=18000)
                try:
                    await page.locator('h1').first.wait_for(timeout=4500)
                except BrowserError:
                    pass
                await page.wait_for_timeout(900)
                final_url, actual_market = normalize(page.url)
                result = parse_html(await page.content(), final_url, actual_market)
                # Only extract DOM fallbacks from an actual product URL, never a challenge page.
                product_path = urlsplit(final_url).path
                if '/product/' in product_path or '/shop/p/' in product_path or '/catalog/' in product_path:
                    dom = await page.evaluate('''() => {
                      const text = selector => document.querySelector(selector)?.textContent?.trim() || '';
                      const images = [...document.querySelectorAll('img')];
                      return {title:text('h1'),
                        image:images.find(i => /(?:cdn-kaspi|ir\\.ozone|wbbasket|wbstatic)/.test(i.currentSrc || i.src) && !/logo|icon|avatar/.test(i.src))?.src || '',
                        price:text('[data-widget="webPrice"]') || text('.item__price-once') || text('.price-block__final-price'),
                        description:text('[data-widget="webDescription"]') || text('.item__description-text')};
                    }''')
                    result['t'] = result['t'] or clean(dom['title'], 200)
                    result['image'] = result['image'] or image_url(dom['image'], final_url)
                    result['description'] = result['description'] or clean(dom['description'])
                    if not result['price']:
                        import re
                        price = re.search(r'([\d][\d\s\u00a0\u2009]*(?:[.,]\d{1,2})?)\s*[₽₸]', dom['price'])
                        result['price'] = amount(price[1]) if price else None
                if not result['t'] or not result['image'] or result['t'].strip().lower() in ('ozon', 'wildberries', 'kaspi', 'kaspi.kz') or any(w in result['t'].lower() for w in ('captcha', 'доступ ограничен', 'проверка браузера', 'access denied')):
                    raise ProductError('Магазин ограничил доступ к карточке. Вставьте полную ссылку или добавьте товар вручную — название, фото и цену.')
                result['fetched_at'] = int(time.time())
                return result
            finally:
                await browser.close()
    except (BrowserError, TimeoutError, NotImplementedError):
        raise ProductError('Не удалось загрузить товар из магазина. Попробуйте полную ссылку или добавьте товар вручную с фото.')

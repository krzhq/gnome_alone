"""Public product metadata. No account cookies or seller API credentials required."""
import asyncio
import json
import re
import time
import os
from html import unescape
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit, unquote, urlencode

import httpx


class ProductError(ValueError):
    pass


def normalize(value, market=''):
    value = value.strip()
    shared = re.search(r'https?://[^\s<>"\u00ab\u00bb]+', value)
    if shared:
        value = shared[0].rstrip('.,);')
    if re.fullmatch(r'\d{4,14}', value):
        if market == 'wb':
            value = f'https://www.wildberries.ru/catalog/{value}/detail.aspx'
        elif market == 'ozon':
            value = f'https://www.ozon.ru/product/{value}/'
        else:
            raise ProductError('Для артикула выберите Wildberries или Ozon.')
    if not value.startswith(('http://', 'https://')):
        value = 'https://' + value
    p = urlsplit(value)
    hosts = {'kaspi.kz': 'kaspi', 'www.kaspi.kz': 'kaspi', 'l.kaspi.kz': 'kaspi', 'kaspi.kz': 'kaspi', 'wildberries.ru': 'wb', 'www.wildberries.ru': 'wb', 'wildberries.kz': 'wb', 'www.wildberries.kz': 'wb', 'ozon.ru': 'ozon', 'www.ozon.ru': 'ozon', 'ozon.kz': 'ozon', 'www.ozon.kz': 'ozon', 'ozon.by': 'ozon', 'www.ozon.by': 'ozon', 'ozon.com': 'ozon', 'www.ozon.com': 'ozon', 'ozon.onelink.me': 'ozon'}
    if p.hostname not in hosts or p.username or p.password or p.port not in (None, 80, 443):
        raise ProductError('Вставьте ссылку на товар Kaspi, Wildberries или Ozon.')
    detected = hosts[p.hostname]
    if detected == 'wb':
        article = re.search(r'/catalog/(\d+)', p.path)
        if article:
            return f'https://www.wildberries.ru/catalog/{article[1]}/detail.aspx', detected
    return 'https://' + p.hostname + p.path + ('?' + p.query if p.query else ''), detected


def clean(value, limit=360):
    return re.sub(r'\s+', ' ', re.sub(r'<[^>]+>', ' ', unescape(str(value or '')))).strip()[:limit]


def amount(value):
    if value is None:
        return None
    try:
        n = float(re.sub(r'[^\d.,]', '', str(value)).replace(',', '.'))
        return round(n, 2) if 0 < n < 1e10 else None
    except ValueError:
        return None


def image_url(value, base):
    if isinstance(value, list):
        value = value[0] if value else ''
    if isinstance(value, dict):
        value = value.get('url') or value.get('contentUrl') or ''
    url = urljoin(base, str(value or ''))
    p = urlsplit(url)
    return url if value and p.scheme == 'https' and p.hostname and not p.username else ''


class Metadata(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.meta, self.scripts, self.script = {}, [], None

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == 'meta':
            self.meta[a.get('property', a.get('name', ''))] = a.get('content', '')
        if tag == 'script' and a.get('type') == 'application/ld+json':
            self.script = ''

    def handle_data(self, value):
        if self.script is not None:
            self.script += value

    def handle_endtag(self, tag):
        if tag == 'script' and self.script is not None:
            self.scripts.append(self.script)
            self.script = None


def walk(value):
    if isinstance(value, dict):
        yield value
        for v in value.values():
            yield from walk(v)
    elif isinstance(value, list):
        for v in value:
            yield from walk(v)


def parse_html(html, url, market):
    parser = Metadata()
    parser.feed(html)
    meta = parser.meta
    product = {}
    for script in parser.scripts:
        try:
            for obj in walk(json.loads(script)):
                kind = obj.get('@type', '')
                if kind == 'Product' or isinstance(kind, list) and 'Product' in kind:
                    product = obj
                    break
        except (ValueError, TypeError):
            continue
    offers = product.get('offers') or {}
    if isinstance(offers, list):
        offers = offers[0] if offers else {}
    if not isinstance(offers, dict):
        offers = {}
    return {'t': clean(product.get('name') or meta.get('og:title'), 200), 'c': '', 'l': url,
            'image': image_url(product.get('image') or meta.get('og:image'), url),
            'description': clean(product.get('description') or meta.get('og:description') or meta.get('description')),
            'price': amount(offers.get('price') or offers.get('lowPrice') or meta.get('product:price:amount') or meta.get('og:price:amount')),
            'currency': clean(offers.get('priceCurrency') or meta.get('product:price:currency') or ('KZT' if market == 'kaspi' else 'RUB'), 8), 'market': market}


def decode(response):
    # Kaspi sometimes serves a Windows-1251 document without an HTTP charset.
    content = response.content
    encoding = re.search(br'charset=["\s]*([\w-]+)', content[:5000], re.I)
    return content.decode(encoding.group(1).decode() if encoding else 'utf-8', errors='replace')


async def fetch(client, url):
    """Revalidate every redirect; never request arbitrary user-supplied hosts."""
    for _ in range(5):
        normalize(url)
        async with client.stream('GET', url) as response:
            if response.is_redirect:
                url = urljoin(url, response.headers.get('location', ''))
                continue
            response.raise_for_status()
            chunks, size = [], 0
            async for chunk in response.aiter_bytes():
                size += len(chunk)
                if size > 4_000_000:
                    raise ProductError('Карточка слишком большая. Попробуйте прямую ссылку на товар.')
                chunks.append(chunk)
            # aiter_bytes already decoded gzip/br: do not decompress the body a second time.
            headers = {k: v for k, v in response.headers.items() if k.lower() not in ('content-encoding', 'content-length', 'transfer-encoding')}
            return httpx.Response(200, content=b''.join(chunks), headers=headers), url
    raise ProductError('Не удалось раскрыть короткую ссылку. Скопируйте полную ссылку на товар.')


async def wildberries(client, url):
    match = re.search(r'/catalog/(\d+)', url)
    if not match:
        raise ProductError('Нужна ссылка на карточку Wildberries или артикул.')
    nm = int(match[1]); vol, part = nm // 100000, nm // 1000
    # Product media and descriptions remain available when the storefront is restricted.
    limits = [143, 287, 431, 719, 1007, 1061, 1115, 1169, 1313, 1601, 1655, 1919, 2045, 2189, 2405, 2621, 2837, 3053, 3269, 3485, 3701, 3917, 4133, 4349, 4565]
    preferred = next((i + 1 for i, limit in enumerate(limits) if vol <= limit), 26 + max(0, (vol - 4566) // 216))
    async def card(basket):
        base = f'https://basket-{basket:02d}.wbbasket.ru/vol{vol}/part{part}/{nm}'
        try:
            r = await client.get(base + '/info/ru/card.json', timeout=5)
            if r.status_code == 200:
                data = r.json()
                if int(data.get('nm_id', nm)) == nm and data.get('imt_name'):
                    return data, base
        except (httpx.HTTPError, ValueError):
            pass
    found = await card(preferred)
    if not found:
        tasks = [asyncio.create_task(card(b)) for b in range(max(1, preferred - 3), min(60, preferred + 4)) if b != preferred]
        try:
            for task in asyncio.as_completed(tasks):
                found = await task
                if found:
                    break
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
    if not found:
        raise ProductError('Wildberries не отдал карточку. Проверьте артикул или попробуйте позже.')
    data, base = found
    result = {'t': clean(data.get('imt_name'), 200), 'c': '', 'l': url, 'description': clean(data.get('description')), 'image': base + '/images/big/1.webp', 'price': None, 'currency': 'RUB', 'market': 'wb'}
    try:
        r = await client.get('https://card.wb.ru/cards/v4/detail', params={'appType': 1, 'curr': 'rub', 'dest': '-1257786', 'nm': nm}, timeout=5)
        products = r.json().get('products') or r.json().get('data', {}).get('products', [])
        p = next(x for x in products if x.get('id') == nm)
        prices = [size.get('price', {}).get('product') for size in p.get('sizes', [])]
        prices = [v for v in prices if isinstance(v, (float, int)) and v > 0]
        result['price'] = min(prices) / 100 if prices else amount(p.get('salePriceU', 0) / 100)
    except (httpx.HTTPError, ValueError, StopIteration, TypeError):
        pass
    return result


_cache = {}


async def ozon_widgets(client, url):
    """Fallback for storefronts which render product widgets instead of JSON-LD."""
    path = urlsplit(url).path
    if not re.search(r'/product/[^/]*\d+/?$', path):
        raise ProductError('Нужна ссылка на товар Ozon или его артикул.')
    endpoint = 'https://' + urlsplit(url).hostname + '/api/composer-api.bx/page/json/v2?url=' + path
    response, _ = await fetch(client, endpoint)
    payload = response.json()
    result = {'t': '', 'c': '', 'l': url, 'image': '', 'price': None, 'description': '', 'currency': 'RUB', 'market': 'ozon'}
    for key, value in payload.get('widgetStates', {}).items():
        try:
            data = json.loads(value) if isinstance(value, str) else value
        except ValueError:
            continue
        if 'webProductHeading' in key:
            result['t'] = clean(data.get('title'), 200)
        if 'webGallery' in key:
            for obj in walk(data):
                candidate = obj.get('src') or obj.get('url')
                if candidate and isinstance(candidate, str) and 'ozon' in candidate:
                    result['image'] = image_url(candidate, url)
                    break
        if 'webPrice' in key:
            result['price'] = amount(data.get('cardPrice') or data.get('price'))
        if 'webDescription' in key:
            result['description'] = clean(data.get('description') or data.get('text'))
    return result


async def import_product(value, market=''):
    url, market = normalize(value, market)
    key = (url, market)
    if key in _cache and _cache[key][0] > time.monotonic():
        return dict(_cache[key][1])
    headers = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', 'Accept-Language': 'ru-RU,ru;q=0.9', 'Accept': 'text/html,application/json'}
    try:
        async with httpx.AsyncClient(headers=headers, timeout=httpx.Timeout(8, connect=4), follow_redirects=False, proxy=os.getenv('PRODUCT_PROXY_URL') or None) as client:
            if market == 'wb' and '/catalog/' in url:
                result = await wildberries(client, url)
            else:
                try:
                    response, url = await fetch(client, url)
                    result = parse_html(decode(response), url, market)
                except httpx.HTTPStatusError:
                    if market != 'ozon':
                        raise
                    result = await ozon_widgets(client, url)
                if market == 'ozon' and (not result['t'] or not result['image']):
                    result = await ozon_widgets(client, url)
            if not result['t'] or not result['image']:
                raise ProductError('Магазин не отдал название или фото товара. Попробуйте полную ссылку на карточку.')
            result['fetched_at'] = int(time.time())
    except (httpx.HTTPError, ProductError, ValueError, TypeError, KeyError):
        from backend.product_browser import browser_product
        try:
            result = await browser_product(url, market)
        except ImportError:
            raise ProductError('Для загрузки динамической карточки установите браузерный fallback согласно README.') from None
    if len(_cache) >= 256:
        _cache.clear()
    _cache[key] = time.monotonic() + 900, result
    return result


async def resolve_product(value, market=''):
    """Links identify their store. Ask before looking up an ambiguous numeric ID."""
    if market == 'auto':
        market = ''
    if re.fullmatch(r'\d{4,14}', value.strip()) and not market:
        raise ProductError('Артикул из какого магазина? Выберите Wildberries или Ozon.')
    url, market = normalize(value, market)
    query = product_query_from_url(url, market)
    original_error = None
    try:
        async with asyncio.timeout(45):
            return await import_product(value, market)
    except TimeoutError:
        original_error = ProductError('Магазин не ответил вовремя. Попробуйте позже или добавьте товар вручную.')
    except ProductError as error:
        original_error = error
    if not query:
        raise original_error
    try:
        from backend.product_browser import search_product
        async with asyncio.timeout(16):
            return await search_product(query, market)
    except (ProductError, httpx.HTTPError, TimeoutError, ImportError):
        raise original_error


def product_query_from_url(url, market):
    """Recover a useful search phrase only from a descriptive product URL slug."""
    path = unquote(urlsplit(url).path)
    slug = path.rstrip('/').split('/')[-1]
    if market == 'kaspi' and '/shop/p/' in path:
        slug = re.sub(r'-\d{5,}$', '', slug)
    elif market == 'ozon' and '/product/' in path:
        slug = re.sub(r'-\d{5,}$', '', slug)
    elif market == 'wb':
        article = re.search(r'/catalog/(\d+)', path)
        return article.group(1) if article else ''  # WB links usually contain only the article number.
    else:
        return ''
    slug = re.sub(r'\.(?:html?|aspx?)$', '', slug, flags=re.I)
    words = re.findall(r'[a-zа-яё]{2,}|\d{2,}', slug.lower().replace('_', '-'))
    words = [word for word in words if word not in {'product', 'товар', 'shop', 'kaspi', 'ozon'}]
    return ' '.join(words)[:120]

"""Persist small raster photos in the existing gift record, never on ephemeral disk."""
import base64
import binascii
import http.client
import io
import ipaddress
import socket
from urllib.parse import urlsplit, urljoin, quote, urlunsplit

from fastapi import HTTPException
from PIL import Image, ImageOps, UnidentifiedImageError

LIMIT = 5 * 1024 * 1024


def raster(raw):
    try:
        if len(raw) > LIMIT:
            raise ValueError()
        with Image.open(io.BytesIO(raw)) as source:
            if source.width * source.height > 16_000_000 or source.format not in ('JPEG', 'PNG', 'WEBP', 'GIF'):
                raise ValueError()
            photo = ImageOps.exif_transpose(source)
            photo.thumbnail((1280, 1280))
            # Flatten transparency and omit EXIF/location metadata.
            if photo.mode in ('RGBA', 'LA') or 'transparency' in photo.info:
                rgba = photo.convert('RGBA')
                image = Image.new('RGB', rgba.size, '#f3eedc')
                image.paste(rgba, mask=rgba.getchannel('A'))
            else:
                image = photo.convert('RGB')
            stream = io.BytesIO()
            image.save(stream, format='JPEG', quality=83, optimize=True)
            return 'data:image/jpeg;base64,' + base64.b64encode(stream.getvalue()).decode()
    except (ValueError, OSError, UnidentifiedImageError, Image.DecompressionBombError):
        raise HTTPException(422, 'Не удалось прочитать фото. Выберите JPEG, PNG или WebP размером до 5 МБ.')


def stored_image(value):
    value = value.strip()
    if not value:
        return ''
    if value.startswith('data:'):
        if not value.startswith(('data:image/jpeg;base64,', 'data:image/png;base64,', 'data:image/webp;base64,')):
            raise HTTPException(422, 'Выберите обычную фотографию JPEG, PNG или WebP.')
        try:
            raw = base64.b64decode(value.split(',', 1)[1], validate=True)
        except (ValueError, binascii.Error):
            raise HTTPException(422, 'Не удалось прочитать фото. Выберите его заново.')
        return raster(raw)
    try:
        parsed = urlsplit(value)
        if len(value) > 4000 or parsed.scheme not in ('http', 'https') or not parsed.hostname or parsed.username or parsed.password:
            raise ValueError()
        if any(ord(c) < 32 for c in value):
            raise ValueError()
    except ValueError:
        raise HTTPException(422, 'Вставьте ссылку на фото или выберите его из галереи.')
    return value


def fetch_public(url):
    """Pin each validated DNS address for the actual connection, including redirects."""
    for _ in range(5):
        p = urlsplit(url)
        if p.scheme not in ('http', 'https') or not p.hostname or p.username or p.password or p.port not in (None, 80, 443):
            raise ValueError()
        host = p.hostname.encode('idna').decode()
        port = p.port or (443 if p.scheme == 'https' else 80)
        addresses = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
        if not addresses or any(not ipaddress.ip_address(a[4][0]).is_global for a in addresses):
            raise ValueError()
        ip = addresses[0][4][0]
        connection_class = http.client.HTTPSConnection if p.scheme == 'https' else http.client.HTTPConnection
        connection = connection_class(host, port=port, timeout=8)
        # HTTPSConnection retains the original host for certificate validation/SNI.
        connection._create_connection = lambda address, timeout, source_address=None: socket.create_connection((ip, port), timeout, source_address)
        try:
            path = quote(p.path or '/', safe='/%:@!$&\'()*+,;=-._~')
            query = quote(p.query, safe='=&%/:?@!$\'()*+,;~-._')
            connection.request('GET', urlunsplit(('', '', path, query, '')), headers={'User-Agent': 'Mozilla/5.0 GnomeAlone', 'Accept': 'image/*,text/html;q=0.8', 'Accept-Encoding': 'identity'})
            response = connection.getresponse()
            if response.status in (301, 302, 303, 307, 308):
                url = urljoin(url, response.getheader('Location', ''))
                continue
            if response.status != 200:
                raise ValueError()
            raw = response.read(LIMIT + 1)
            if len(raw) > LIMIT:
                raise ValueError()
            return raw, response.getheader('Content-Type', ''), url
        finally:
            connection.close()
    raise ValueError()


def prepare_photo(value):
    value = stored_image(value)
    if value.startswith('data:'):
        return value
    try:
        raw, content_type, final = fetch_public(value)
        if 'text/html' in content_type:
            from backend.products import Metadata
            parser = Metadata()
            parser.feed(raw.decode('utf-8', errors='replace'))
            image = parser.meta.get('og:image') or parser.meta.get('twitter:image') or parser.meta.get('twitter:image:src')
            if not image:
                raise ValueError()
            raw, _, _ = fetch_public(urljoin(final, image))
        return raster(raw)
    except (ValueError, OSError, http.client.HTTPException, HTTPException):
        raise HTTPException(422, 'По этой ссылке фото недоступно. Вставьте другую ссылку или выберите фото из галереи.')

"""Persist small raster photos in the existing gift record, never on ephemeral disk."""
import base64
import binascii
import io
from urllib.parse import urlsplit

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


def prepare_photo(value):
    if not value.strip().startswith('data:image/'):
        raise HTTPException(422, 'Выберите фото из галереи или подарок из вишлиста.')
    return stored_image(value)

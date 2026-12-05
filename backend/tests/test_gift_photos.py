import base64
import io

import pytest
from fastapi import HTTPException
from PIL import Image

from backend import gift_photos, main
from backend.tests.test_group_chat import app
from backend.tests.test_gift_ceremony import ceremony
from sqlalchemy.orm import Session


def photo():
    stream = io.BytesIO()
    Image.new('RGB', (64, 32), '#d6402f').save(stream, format='PNG')
    return stream.getvalue()


def data_photo():
    return 'data:image/png;base64,' + base64.b64encode(photo()).decode()


def test_gallery_photo_saved_and_only_recipient_sees_it_after_date(app):
    client, users, engine, gid, path = ceremony(app)
    source = data_photo()
    assert client.post(path + '/delivery/photo', headers=users[3], json={'source': source}).status_code == 403
    prepared = client.post(path + '/delivery/photo', headers=users[0], json={'source': source})
    assert prepared.status_code == 200
    image = prepared.json()['image']
    assert image.startswith('data:image/jpeg;base64,')
    assert client.put(path + '/delivery', headers=users[0], json={'title': 'Фото подарка', 'image': image, 'round': 1}).status_code == 200
    for h in users[:3]:
        assert client.get(path + '/delivery/incoming', headers=h).json() is None
    with Session(engine) as s:
        s.get(main.Group, gid).gift_at = '2000-12-25T12:00:00+00:00'
        s.commit()
    # Nobody marked a purchase. All stories must still open on time.
    stories = [client.get(path + '/delivery/incoming', headers=h).json() for h in users[:3]]
    assert all(x['giver_name'] for x in stories)
    receiver = next(x for x in stories if x['title'] == 'Фото подарка')
    assert receiver['image'].startswith('data:image/jpeg;base64,')
    assert client.get(path, headers=users[0]).json()['progress']['bought'] == 0
    assert client.post(path + '/delivery/photo', headers=users[0], json={'source': source}).status_code == 409


def test_photo_validation_and_external_import_disabled():
    for value in ('data:image/svg+xml;base64,PHN2Zz4=', 'data:image/jpeg;base64,bm90IGEgcGhvdG8=', 'javascript:alert(1)'):
        with pytest.raises(HTTPException):
            gift_photos.stored_image(value)
    for value in ('https://google.example/photo.jpg', 'https://public.example/product/'):
        with pytest.raises(HTTPException):
            gift_photos.prepare_photo(value)
    # Existing wishlist image URLs still remain valid gift images.
    assert gift_photos.stored_image('https://example.com/wish.jpg') == 'https://example.com/wish.jpg'
    result = gift_photos.prepare_photo(data_photo())
    with Image.open(io.BytesIO(base64.b64decode(result.split(',', 1)[1]))) as image:
        assert image.size == (64, 32) and not image.getexif()

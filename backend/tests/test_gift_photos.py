import base64
import io
import socket
from types import SimpleNamespace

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


def test_photo_validation_and_html_preview(monkeypatch):
    with pytest.raises(HTTPException):
        gift_photos.stored_image('data:image/svg+xml;base64,PHN2Zz4=')
    with pytest.raises(HTTPException):
        gift_photos.stored_image('data:image/jpeg;base64,bm90IGEgcGhvdG8=')
    with pytest.raises(HTTPException):
        gift_photos.stored_image('javascript:alert(1)')
    calls = []
    def fetch(url):
        calls.append(url)
        if len(calls) == 1:
            return b'<meta property="og:image" content="/photos/gift.png">', 'text/html', 'https://public.example/product/'
        return photo(), 'image/png', url
    monkeypatch.setattr(gift_photos, 'fetch_public', fetch)
    result = gift_photos.prepare_photo('https://public.example/product/')
    assert calls == ['https://public.example/product/', 'https://public.example/photos/gift.png']
    assert result.startswith('data:image/jpeg;base64,')
    with Image.open(io.BytesIO(base64.b64decode(result.split(',', 1)[1]))) as image:
        assert image.size == (64, 32) and not image.getexif()


@pytest.mark.parametrize('ip', ['127.0.0.1', '10.0.0.1', '169.254.169.254', '::1', '::ffff:127.0.0.1'])
def test_remote_photos_never_connect_to_private_addresses(monkeypatch, ip):
    monkeypatch.setattr(socket, 'getaddrinfo', lambda *a, **k: [(socket.AF_INET, socket.SOCK_STREAM, 6, '', (ip, 443))])
    monkeypatch.setattr(socket, 'create_connection', lambda *a, **k: pytest.fail('private connection attempted'))
    with pytest.raises(HTTPException):
        gift_photos.prepare_photo('https://public.example/image.jpg')


def test_public_connection_pins_dns_and_blocks_private_redirect(monkeypatch):
    targets = []
    monkeypatch.setattr(socket, 'getaddrinfo', lambda host, *a, **k: [(socket.AF_INET, socket.SOCK_STREAM, 6, '', ('127.0.0.1' if host == 'private.example' else '93.184.216.34', 443))])
    monkeypatch.setattr(socket, 'create_connection', lambda address, *a: targets.append(address))
    class Connection:
        def __init__(self, host, port, timeout):
            assert host == 'public.example'
        def request(self, *a, **k):
            self._create_connection(('public.example', 443), 8)
        def getresponse(self):
            return SimpleNamespace(status=302, getheader=lambda name, default='': 'https://private.example/secret')
        def close(self):
            pass
    monkeypatch.setattr(gift_photos.http.client, 'HTTPSConnection', Connection)
    with pytest.raises(HTTPException):
        gift_photos.prepare_photo('https://public.example/image')
    assert targets == [('93.184.216.34', 443)]

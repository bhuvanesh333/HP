"""Printable house QR codes that open the Dobby scan page on a phone."""
import socket
from functools import lru_cache
from io import BytesIO
from ipaddress import ip_address
from urllib.parse import urlsplit
from zipfile import ZipFile

import qrcode
from PIL import Image, ImageDraw, ImageFont

from app.core.exceptions import DomainError


def is_loopback(host):
    try:
        address = ip_address(host)
        return address.is_loopback or address.is_unspecified
    except ValueError:
        return host == 'localhost' or host.endswith('.localhost')


def lan_address():
    """Find this PC's address on the event network. No packet is sent."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
        try:
            probe.connect(('10.255.255.255', 1))
            return probe.getsockname()[0]
        except OSError:
            return '127.0.0.1'


def scan_origin(url):
    """Suggest an address a phone can reach, even if the organizer uses localhost."""
    if not is_loopback(url.hostname):
        return f'{url.scheme}://{url.netloc}'
    return f'{url.scheme}://{lan_address()}' + (f':{url.port}' if url.port else '')


def scan_url(origin, house, token, item='dobby'):
    kind = {'dobby': '', 'join': '/join'}.get(item, '/horcrux')
    return f'{origin}/api/v1/dobby#{house}/{token}{kind}'


def qr_zip(origin, hunt, houses):
    """Pack the printable codes, with one folder for each house."""
    output = BytesIO()
    with ZipFile(output, 'w') as archive:
        for house in houses:
            for number, place in enumerate(hunt.qr_places()[house]):
                item = place['id']
                archive.writestr(f'{house}/{number}-{item}.png', qr_png(origin, house, hunt.house_token(house, item), item))
    return output.getvalue()


def clean_origin(origin):
    try:
        parts = urlsplit(origin.strip())
        parts.port  # Raises for an invalid port.
        valid = (parts.scheme in ('http', 'https') and parts.hostname and not parts.username
                 and parts.path in ('', '/') and not parts.query and not parts.fragment)
    except ValueError:
        valid = False
    if not valid:
        raise DomainError('Enter the server address, such as http://192.168.1.100:4020.', 422)
    if is_loopback(parts.hostname):
        raise DomainError("Phones cannot open localhost. Use this PC's Wi-Fi address.", 422)

    return f'{parts.scheme}://{parts.netloc}'


@lru_cache(maxsize=64)
def qr_png(origin, house, token, item='dobby'):
    origin = clean_origin(origin)
    code = qrcode.QRCode(box_size=16, border=4)
    code.add_data(scan_url(origin, house, token, item))
    image = code.make_image().convert('RGB')
    card = Image.new('RGB', (image.width, image.height + 90), 'white')
    card.paste(image, (0, 0))
    ImageDraw.Draw(card).text((card.width / 2, image.height + 20), f'{house.title()} - {item.title()}', fill='black',
                              font=ImageFont.load_default(56), anchor='mm')
    output = BytesIO()
    card.save(output, 'PNG')
    return output.getvalue()

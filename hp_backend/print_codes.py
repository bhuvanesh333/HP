"""Print with python print_codes.py http://EVENT-PC:4227 from hp_backend."""
import sys
from html import escape
from pathlib import Path
from urllib.parse import urlsplit

import qrcode
from qrcode.image.svg import SvgPathImage

from app.infrastructure.qr import scan_url
from app.infrastructure.treasure_hunt import HORCRUXES
from app.infrastructure.participants import HOUSES
from app.main import app

origin = sys.argv[1].rstrip('/')
if urlsplit(origin).scheme not in ('http', 'https') or not urlsplit(origin).hostname:
    sys.exit('Supply the event server URL')
hunt = app.state.ai.treasure_hunt
hunt.qr_origin(save=origin)
cards = ['<title>House codes</title><style>body{display:grid;grid-template-columns:1fr 1fr;text-align:center}svg{width:80mm;height:80mm}article{break-inside:avoid}</style>']
for house in HOUSES:
    for item in ('dobby', *HORCRUXES):
        url = scan_url(origin, house, hunt.house_token(house, item), item)
        qr = qrcode.make(url, image_factory=SvgPathImage)
        cards.append(f'<article><h2>{escape(house.title())} - {item.title()}</h2>{qr.to_string().decode()}</article>')
Path('.env.codes.html').write_text(''.join(cards), encoding='utf8')

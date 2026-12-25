"""Phones joined to a house. Only a joined phone may scan that house's QR codes."""
import secrets
import time

from app.core.exceptions import DomainError

PHONE_LIMIT = 5
JOIN_SECONDS = 120


def create_tables(db):
    db.executescript('''
        CREATE TABLE IF NOT EXISTS house_phones (phone TEXT PRIMARY KEY, house TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS join_codes (house TEXT PRIMARY KEY, token TEXT NOT NULL, expires REAL NOT NULL);
        CREATE TABLE IF NOT EXISTS qr_origin (id INTEGER PRIMARY KEY CHECK (id = 1), origin TEXT NOT NULL);
    ''')


def open_join(db, house):
    """Show a new join code. Earlier codes, including photos of them, stop working."""
    db.execute('INSERT OR REPLACE INTO join_codes VALUES (?,?,?)',
               (house, secrets.token_urlsafe(24), time.time() + JOIN_SECONDS))


def close_join(db, house):
    db.execute('DELETE FROM join_codes WHERE house=?', (house,))


def forget(db, house):
    close_join(db, house)
    db.execute('DELETE FROM house_phones WHERE house=?', (house,))


def count(db, house):
    return db.execute('SELECT COUNT(*) FROM house_phones WHERE house=?', (house,)).fetchone()[0]


def open_joins(db):
    now = time.time()
    return [{'house': row['house'], 'token': row['token'], 'seconds': int(row['expires'] - now),
             'joined': count(db, row['house']), 'limit': PHONE_LIMIT}
            for row in db.execute('SELECT * FROM join_codes WHERE expires>? ORDER BY house', (now,))]


def house_of(db, phone):
    row = phone and db.execute('SELECT house FROM house_phones WHERE phone=?', (phone,)).fetchone()
    return row['house'] if row else None


def join(db, house, token, phone):
    """Return this phone's private id, which its browser keeps as a cookie."""
    code = db.execute('SELECT * FROM join_codes WHERE house=? AND expires>?', (house, time.time())).fetchone()
    if not code or not secrets.compare_digest(code['token'], token):
        raise DomainError('This Join QR has expired. Enter your socks PIN on the display to get a new one.', 403)
    current = house_of(db, phone)
    if current == house:
        return phone
    if current:
        raise DomainError(f'This phone is already with {current.title()}. Ask the organizer to change it.', 409)
    if count(db, house) >= PHONE_LIMIT:
        raise DomainError(f'{house.title()} already has {PHONE_LIMIT} phones. Ask the organizer to reset them.', 409)
    phone = secrets.token_urlsafe(24)
    db.execute('INSERT INTO house_phones VALUES (?,?)', (phone, house))
    return phone


def refuse_other_house(db, house, phone):
    current = house_of(db, phone)
    if current and current != house:
        raise DomainError(f'This is not your QR code. It belongs to {house.title()} and your phone is with '
                          f'{current.title()}. Leave it here and keep searching.', 403)


def require_joined(db, house, phone):
    if house_of(db, phone) != house:
        raise DomainError(f'Join {house.title()} first. Enter your socks PIN on the display, '
                          'scan the Join QR with this phone, then scan this code again.', 403)


def saved_origin(db):
    row = db.execute('SELECT origin FROM qr_origin').fetchone()
    return row['origin'] if row else None


def save_origin(db, origin):
    if saved_origin(db) != origin:
        db.execute('INSERT OR REPLACE INTO qr_origin VALUES (1,?)', (origin,))

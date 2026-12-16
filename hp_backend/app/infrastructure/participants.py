import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from uuid import uuid4
from app.core.exceptions import DomainError

HOUSES=('gryffindor','hufflepuff','ravenclaw','slytherin')

class Participants:
    def __init__(self,path):
        self.path=path
        path.parent.mkdir(parents=True,exist_ok=True)
        with self.connect() as db:
            db.execute('''CREATE TABLE IF NOT EXISTS participants (
                id TEXT PRIMARY KEY, name TEXT NOT NULL,
                house TEXT NOT NULL UNIQUE CHECK(house IN ('gryffindor','hufflepuff','ravenclaw','slytherin')),
                request_id TEXT NOT NULL UNIQUE, response TEXT NOT NULL,
                audio_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
            )''')

    @contextmanager
    def connect(self):
        db=sqlite3.connect(self.path,timeout=15)
        db.row_factory=sqlite3.Row
        try:
            with db: yield db
        finally: db.close()

    def list(self):
        with self.connect() as db:
            return [dict(row) for row in db.execute('SELECT * FROM participants ORDER BY created_at,id')]

    def by_request(self,request_id):
        with self.connect() as db:
            row=db.execute('SELECT * FROM participants WHERE request_id=?',(str(request_id),)).fetchone()
            return dict(row) if row else None

    def assign(self,name,request_id):
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            row=db.execute('SELECT * FROM participants WHERE request_id=?',(str(request_id),)).fetchone()
            if row:return dict(row)
            occupied={row['house'] for row in db.execute('SELECT house FROM participants')}
            available=[house for house in HOUSES if house not in occupied]
            if not available:return None
            house=secrets.choice(available)
            ident=str(uuid4());now=datetime.now(timezone.utc).isoformat()
            db.execute('INSERT INTO participants VALUES(?,?,?,?,?,?,?,?)',(ident,name,house,str(request_id),'',None,now,now))
            return dict(db.execute('SELECT * FROM participants WHERE id=?',(ident,)).fetchone())

    def save_response(self,person,response):
        with self.connect() as db:
            db.execute('UPDATE participants SET response=? WHERE id=? AND name=? AND house=? AND response=?',
                       (response,person['id'],person['name'],person['house'],''))
            row=db.execute('SELECT * FROM participants WHERE id=?',(person['id'],)).fetchone()
            if row is None:raise DomainError('This person was deleted during generation. Please retry.',409)
            return dict(row)

    def delete(self,ident):
        with self.connect() as db:
            result=db.execute('DELETE FROM participants WHERE id=?',(str(ident),))
            if result.rowcount==0:raise DomainError('Person not found',404)

    def save_audio(self,ident,audio_id,response):
        with self.connect() as db:
            db.execute('UPDATE participants SET audio_id=? WHERE id=? AND response=?',(audio_id,ident,response))

    def update(self,ident,name,house):
        try:
            with self.connect() as db:
                db.execute('BEGIN IMMEDIATE')
                if not db.execute('SELECT 1 FROM participants WHERE id=?',(str(ident),)).fetchone():
                    raise DomainError('Person not found',404)
                db.execute('UPDATE participants SET name=?,house=?,response=?,audio_id=NULL,updated_at=? WHERE id=?',
                           (name,house,'',datetime.now(timezone.utc).isoformat(),str(ident)))
                return dict(db.execute('SELECT * FROM participants WHERE id=?',(str(ident),)).fetchone())
        except sqlite3.IntegrityError:
            raise DomainError('That group already has a person. Choose an unassigned group.',409)

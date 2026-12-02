"""TLE cache: SQLite + CelesTrak GP API.

A record is refreshed from CelesTrak when it is older than MAX_AGE_S.
If CelesTrak is unreachable, the last stored record is returned.
"""

import sqlite3
import threading
import time
from dataclasses import dataclass
from pathlib import Path

import httpx

DATA_DIR = Path(__file__).resolve().parent.parent / 'data'
DB_PATH = DATA_DIR / 'tle.db'
MAX_AGE_S = 3 * 3600
CELESTRAK_URL = 'https://celestrak.org/NORAD/elements/gp.php'
USER_AGENT = 'Satellimento/0.1 (+https://satellimento.space)'


class TLENotFound(Exception):
    pass


@dataclass(frozen=True)
class TLE:
    norad: int
    name: str
    line1: str
    line2: str
    fetched_at: float


class TLEStore:
    def __init__(self, path: Path = DB_PATH):
        path.parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(path, check_same_thread=False)
        self._lock = threading.Lock()
        with self._lock:
            self._conn.execute(
                'CREATE TABLE IF NOT EXISTS tle ('
                'norad INTEGER PRIMARY KEY, name TEXT NOT NULL, '
                'line1 TEXT NOT NULL, line2 TEXT NOT NULL, fetched_at REAL NOT NULL)'
            )
            self._conn.commit()

    def get(self, norad: int) -> TLE:
        cached = self._load(norad)
        if cached and time.time() - cached.fetched_at < MAX_AGE_S:
            return cached
        try:
            fresh = self._fetch(norad)
        except (httpx.HTTPError, TLENotFound):
            if cached:
                return cached
            raise
        self._save(fresh)
        return fresh

    def _load(self, norad: int) -> TLE | None:
        with self._lock:
            row = self._conn.execute(
                'SELECT norad, name, line1, line2, fetched_at FROM tle WHERE norad = ?',
                (norad,),
            ).fetchone()
        return TLE(*row) if row else None

    def _save(self, tle: TLE) -> None:
        with self._lock:
            self._conn.execute(
                'INSERT OR REPLACE INTO tle VALUES (?, ?, ?, ?, ?)',
                (tle.norad, tle.name, tle.line1, tle.line2, tle.fetched_at),
            )
            self._conn.commit()

    @staticmethod
    def _fetch(norad: int, attempts: int = 2) -> TLE:
        for attempt in range(attempts):
            try:
                r = httpx.get(
                    CELESTRAK_URL,
                    params={'CATNR': norad, 'FORMAT': 'TLE'},
                    headers={'User-Agent': USER_AGENT},
                    timeout=10,
                )
                if r.status_code == 404 or 'No GP data found' in r.text:
                    raise TLENotFound(f'No TLE for NORAD {norad}')
                r.raise_for_status()
                break
            except httpx.HTTPStatusError as e:
                if e.response.status_code < 500 or attempt == attempts - 1:
                    raise
            except httpx.TransportError:
                if attempt == attempts - 1:
                    raise
            time.sleep(1.5)
        lines = [line.rstrip() for line in r.text.splitlines() if line.strip()]
        if len(lines) < 3 or not lines[1].startswith('1 ') or not lines[2].startswith('2 '):
            raise TLENotFound(f'No TLE for NORAD {norad}')
        return TLE(norad, lines[0].strip(), lines[1], lines[2], time.time())

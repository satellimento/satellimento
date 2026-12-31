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
NEG_TIME_S = 600
MAX_LOCKS = 1024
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
    source: str = 'cache'


class TLEStore:
    def __init__(self, path: Path = DB_PATH):
        path.parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(path, check_same_thread=False)
        self._lock = threading.Lock()
        self._locks_guard = threading.Lock()
        self._locks: dict[int, threading.Lock] = {}
        self._negative: dict[int, float] = {}
        with self._lock:
            self._conn.execute('PRAGMA journal_mode=WAL')
            self._conn.execute('PRAGMA synchronous=NORMAL')
            self._conn.execute(
                'CREATE TABLE IF NOT EXISTS tle ('
                'norad INTEGER PRIMARY KEY, name TEXT NOT NULL, '
                'line1 TEXT NOT NULL, line2 TEXT NOT NULL, fetched_at REAL NOT NULL)'
            )
            self._conn.commit()
        self._client = httpx.Client(
            headers={'User-Agent': USER_AGENT},
            timeout=10,
            limits=httpx.Limits(max_connections=8, max_keepalive_connections=4),
        )

    def close(self) -> None:
        with self._lock:
            self._conn.close()
        self._client.close()

    def get(self, norad: int) -> TLE:
        cached = self._load(norad)
        if cached and time.time() - cached.fetched_at < MAX_AGE_S:
            return cached

        if self._negative.get(norad, 0) > time.time():
            if cached:
                return cached
            raise TLENotFound(f'No TLE for NORAD {norad}')

        with self._norad_lock(norad):
            cached = self._load(norad)
            if cached and time.time() - cached.fetched_at < MAX_AGE_S:
                return cached

            try:
                fresh = self._fetch(norad)
            except (httpx.HTTPError, TLENotFound):
                self._negative[norad] = time.time() + NEG_TIME_S
                if cached:
                    return cached
                raise

            self._negative.pop(norad, None)
            self._save(fresh)
            return fresh

    def invalidate(self, norad: int) -> None:
        with self._lock:
            self._conn.execute('DELETE FROM tle WHERE norad = ?', (norad,))
            self._conn.commit()
        self._negative.pop(norad, None)

    def _norad_lock(self, norad: int) -> threading.Lock:
        with self._locks_guard:
            if len(self._locks) > MAX_LOCKS:
                self._locks.clear()
            lock = self._locks.get(norad)
            if lock is None:
                lock = threading.Lock()
                self._locks[norad] = lock
            return lock

    def _load(self, norad: int) -> TLE | None:
        with self._lock:
            row = self._conn.execute(
                'SELECT norad, name, line1, line2, fetched_at FROM tle WHERE norad = ?',
                (norad,),
            ).fetchone()
        return TLE(*row, source='cache') if row else None

    def _save(self, tle: TLE) -> None:
        with self._lock:
            self._conn.execute(
                'INSERT OR REPLACE INTO tle VALUES (?, ?, ?, ?, ?)',
                (tle.norad, tle.name, tle.line1, tle.line2, tle.fetched_at),
            )
            self._conn.commit()

    def _fetch(self, norad: int, attempts: int = 2) -> TLE:
        response = None
        for attempt in range(attempts):
            try:
                response = self._client.get(
                    CELESTRAK_URL,
                    params={'CATNR': norad, 'FORMAT': 'TLE'},
                )
                if response.status_code == 404 or 'No GP data found' in response.text:
                    raise TLENotFound(f'No TLE for NORAD {norad}')
                response.raise_for_status()
                break
            except httpx.HTTPStatusError as e:
                if e.response.status_code < 500 or attempt == attempts - 1:
                    raise
            except httpx.RequestError:
                if attempt == attempts - 1:
                    raise
            time.sleep(1.0 * (attempt + 1))
        lines = [line.rstrip() for line in response.text.splitlines() if line.strip()]
        if len(lines) < 3 or not lines[1].startswith('1 ') or not lines[2].startswith('2 '):
            raise TLENotFound(f'No TLE for NORAD {norad}')
        return TLE(norad, lines[0].strip(), lines[1], lines[2], time.time(), source='celestrak')
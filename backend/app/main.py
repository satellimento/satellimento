"""Satellimento API.

Run locally:  cd backend && .venv/bin/uvicorn app.main:app --reload
Docs:         http://127.0.0.1:8000/docs
"""

from datetime import datetime, timezone

import httpx
from fastapi import APIRouter, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

from .passes import find_passes, iso
from .propagator import PROPAGATORS
from .tle import TLE, TLENotFound, TLEStore
from .transits import find_transits

app = FastAPI(title='Satellimento API', version='0.1.0')
app.add_middleware(
    CORSMiddleware, allow_origins=['*'], allow_methods=['GET'], allow_headers=['*']
)

store = TLEStore()
api = APIRouter(prefix='/api/v1')


def _get_tle(norad: int) -> TLE:
    try:
        return store.get(norad)
    except TLENotFound:
        raise HTTPException(404, f'Satellite {norad} not found on CelesTrak')
    except httpx.HTTPError as e:
        raise HTTPException(502, f'CelesTrak unavailable: {e}')


def _tle_info(tle: TLE, sat) -> dict:
    epoch = sat.epoch.utc_datetime()
    age = (datetime.now(timezone.utc) - epoch).total_seconds() / 86400
    return {
        'norad': tle.norad,
        'name': tle.name,
        'line1': tle.line1,
        'line2': tle.line2,
        'epoch': iso(epoch),
        'age_days': round(age, 2),
    }


@api.get('/health')
def health():
    return {'status': 'ok', 'models': list(PROPAGATORS)}


@api.get('/tle/{norad}')
def get_tle(norad: int):
    tle = _get_tle(norad)
    return _tle_info(tle, PROPAGATORS['sgp4'].satellite(tle))


@api.get('/passes')
def get_passes(
    norad: int,
    lat: float = Query(ge=-90, le=90),
    lon: float = Query(ge=-180, le=180),
    alt: float = Query(0, ge=-500, le=9000, description='Observer altitude, m'),
    days: float = Query(3, gt=0, le=10),
    min_el: float = Query(10, ge=0, lt=90),
    model: str = 'sgp4',
):
    propagator = PROPAGATORS.get(model)
    if propagator is None:
        raise HTTPException(400, f'Unknown model {model!r}; available: {list(PROPAGATORS)}')
    tle = _get_tle(norad)
    sat = propagator.satellite(tle)
    start = datetime.now(timezone.utc)
    return {
        'satellite': _tle_info(tle, sat),
        'observer': {'lat': lat, 'lon': lon, 'alt_m': alt},
        'model': propagator.name,
        'start': iso(start),
        'days': days,
        'min_el': min_el,
        'passes': find_passes(sat, lat, lon, alt, start, days, min_el),
    }


@api.get('/transits')
def get_transits(
    norad: int,
    lat: float = Query(ge=-90, le=90),
    lon: float = Query(ge=-180, le=180),
    alt: float = Query(0, ge=-500, le=9000, description='Observer altitude, m'),
    days: float = Query(7, gt=0, le=30),
    body: str = Query('both', pattern='^(sun|moon|both)$'),
    margin: float = Query(0.5, ge=0, le=5, description='Near-miss margin around the disk, deg'),
    min_el: float = Query(5, ge=0, lt=90),
    model: str = 'sgp4',
):
    propagator = PROPAGATORS.get(model)
    if propagator is None:
        raise HTTPException(400, f'Unknown model {model!r}; available: {list(PROPAGATORS)}')
    tle = _get_tle(norad)
    sat = propagator.satellite(tle)
    start = datetime.now(timezone.utc)
    bodies = ['sun', 'moon'] if body == 'both' else [body]
    return {
        'satellite': _tle_info(tle, sat),
        'observer': {'lat': lat, 'lon': lon, 'alt_m': alt},
        'model': propagator.name,
        'start': iso(start),
        'days': days,
        'transits': find_transits(sat, lat, lon, alt, start, days, bodies, margin, min_el),
    }


app.include_router(api)

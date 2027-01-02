"""Transits of satellites across the Sun and Moon disks.

For every pass over the observer the angular separation between the
satellite and the body is sampled on an adaptive coarse grid. If the minimum
comes within (disk radius + margin), the minimum is refined with FINE_STEP_S
and the entry/exit moments are found by interpolating the disk-edge crossings.
"""

from datetime import datetime
from functools import lru_cache
from pathlib import Path

import numpy as np
from skyfield.api import EarthSatellite, Loader, wgs84

from .passes import find_passes
from .propagator import ts

DATA_DIR = Path(__file__).resolve().parent.parent / 'data'
EPHEMERIS = DATA_DIR / 'de421.bsp'
BODY_RADIUS_KM = {'sun': 695700.0, 'moon': 1737.4}
FINE_STEP_S = 0.01
DAY_S = 86400.0
MAX_COARSE_STEP_S = 0.5
MIN_COARSE_STEP_S = 0.02
RADIUS_FRACTION = 0.2


@lru_cache(maxsize=1)
def _eph():
    if not EPHEMERIS.exists():
        raise RuntimeError(
            f'Ephemeris {EPHEMERIS} not found; download de421.bsp before serving'
        )
    return Loader(str(DATA_DIR), verbose=False)('de421.bsp')


def warmup() -> None:
    _eph()


def _iso_ms(jd_tt: float) -> str:
    dt = ts.tt_jd(jd_tt).utc_datetime()
    return dt.isoformat(timespec='milliseconds').replace('+00:00', 'Z')


def _series(topo, eph, eb_observer, body: str, t) -> dict:
    sat_el, sat_az, sat_range = topo.at(t).altaz()
    apparent = eb_observer.at(t).observe(eph[body]).apparent()
    b_el, b_az, b_dist = apparent.altaz()
    return {
        'sep': topo.at(t).separation_from(apparent).degrees,
        'radius': np.degrees(np.arcsin(BODY_RADIUS_KM[body] / b_dist.km)),
        'body_el': b_el.degrees,
        'body_az': b_az.degrees,
        'sat_el': sat_el.degrees,
        'sat_az': sat_az.degrees,
        'sat_range': sat_range.km,
    }


def _coarse_times(topo, observer, body: str, jd_rise: float, span_s: float) -> np.ndarray:
    eph = _eph()
    t0 = ts.tt_jd(jd_rise)
    t1 = ts.tt_jd(jd_rise + 1.0 / DAY_S)
    rate = max(float(topo.at(t0).separation_from(topo.at(t1)).degrees), 1e-4)
    radius_deg = float(
        _series(topo, eph, eph['earth'] + observer, body, t0)['radius']
    )
    step = float(
        np.clip(radius_deg * RADIUS_FRACTION / rate, MIN_COARSE_STEP_S, MAX_COARSE_STEP_S)
    )
    n = max(int(span_s / step) + 1, 2)
    return jd_rise + np.linspace(0.0, span_s, n) / DAY_S


def _edge_crossing(jd: np.ndarray, d: np.ndarray, k: int) -> float:
    """Time where d (= separation - radius) crosses zero between samples k-1 and k."""
    a, b = d[k - 1], d[k]
    frac = a / (a - b)
    return jd[k - 1] + frac * (jd[k] - jd[k - 1])


def _disk_interval(topo, eph, eb_observer, body: str, jd_c: float):
    """Entry/exit (jd_tt) of the disk on a FINE_STEP_S grid around jd_c.

    The window grows until both edges are inside it; a bound that is still
    outside the largest window stays None.
    """
    for half_s in (1.0, 3.0, 10.0):
        jd = jd_c + np.arange(-half_s, half_s + 1e-9, FINE_STEP_S) / DAY_S
        s = _series(topo, eph, eb_observer, body, ts.tt_jd(jd))
        d = s['sep'] - s['radius']
        inside = np.where(d <= 0)[0]
        if not inside.size:
            return None, None
        k0, k1 = int(inside[0]), int(inside[-1])
        entry = _edge_crossing(jd, d, k0) if k0 > 0 else None
        exit_ = _edge_crossing(jd, d, k1 + 1) if k1 < len(jd) - 1 else None
        if entry is not None and exit_ is not None:
            return entry, exit_
    return None, None


def find_transits(
    sat: EarthSatellite,
    lat: float,
    lon: float,
    alt_m: float,
    start: datetime,
    days: float,
    bodies: list[str],
    margin_deg: float = 0.5,
    min_el: float = 5,
) -> list[dict]:
    observer = wgs84.latlon(lat, lon, elevation_m=alt_m)
    topo = sat - observer
    eph = _eph()
    eb_observer = eph['earth'] + observer
    t0_tt = float(ts.from_datetime(start).tt)

    events = []
    for p in find_passes(
        sat, lat, lon, alt_m, start, days, min_el, include_partial=True
    ):
        rise_tt = p['rise']['tt'] if p['rise'] else t0_tt
        span_s = p['duration_s']
        for body in bodies:
            jd = _coarse_times(topo, observer, body, rise_tt, span_s)
            s = _series(topo, eph, eb_observer, body, ts.tt_jd(jd))
            i = int(np.argmin(s['sep']))
            if s['sep'][i] > s['radius'][i] + margin_deg or s['body_el'][i] < 0:
                continue

            jd_f = jd[i] + np.arange(-1.0, 1.0 + 1e-9, FINE_STEP_S) / DAY_S
            f = _series(topo, eph, eb_observer, body, ts.tt_jd(jd_f))
            j = int(np.argmin(f['sep']))
            inside = bool(f['sep'][j] <= f['radius'][j])

            entry = exit_ = None
            if inside:
                entry, exit_ = _disk_interval(
                    topo, eph, eb_observer, body, float(jd_f[j])
                )

            events.append(
                {
                    'body': body,
                    'type': 'transit' if inside else 'near_miss',
                    'time': _iso_ms(float(jd_f[j])),
                    'min_sep_deg': round(float(f['sep'][j]), 4),
                    'body_radius_deg': round(float(f['radius'][j]), 4),
                    'entry': _iso_ms(entry) if entry is not None else None,
                    'exit': _iso_ms(exit_) if exit_ is not None else None,
                    'duration_s': round((exit_ - entry) * DAY_S, 3)
                    if entry is not None and exit_ is not None
                    else None,
                    'body_az': round(float(f['body_az'][j]), 2),
                    'body_el': round(float(f['body_el'][j]), 2),
                    'sat_az': round(float(f['sat_az'][j]), 2),
                    'sat_el': round(float(f['sat_el'][j]), 2),
                    'range_km': round(float(f['sat_range'][j]), 1),
                    'pass': {
                        'rise': p['rise']['time'] if p['rise'] else None,
                        'set': p['set']['time'],
                    },
                }
            )
    events.sort(key=lambda e: e['time'])
    return events
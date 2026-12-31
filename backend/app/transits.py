"""Transits of satellites across the Sun and Moon disks.

For every pass over the observer the angular separation between the
satellite and the body is sampled every COARSE_STEP_S. If the minimum comes
within (disk radius + margin), the minimum is refined with FINE_STEP_S and the
entry/exit moments are found by interpolating the disk-edge crossings.
"""

from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path

import numpy as np
from skyfield.api import EarthSatellite, Loader, wgs84
from skyfield.nutationlib import iau2000b_radians

from .passes import find_passes
from .propagator import ts

DATA_DIR = Path(__file__).resolve().parent.parent / 'data'
BODY_RADIUS_KM = {'sun': 695700.0, 'moon': 1737.4}
COARSE_STEP_S = 0.5
FINE_STEP_S = 0.01
DAY_S = 86400.0


@lru_cache(maxsize=1)
def _eph():
    DATA_DIR.mkdir(exist_ok=True)
    return Loader(str(DATA_DIR), verbose=False)('de421.bsp')


def _apply_fast_nutation(t):
    try:
        t._nutation_angles_radians = iau2000b_radians(t)
    except AttributeError:
        pass
    return t


def _parse_iso(value: str) -> datetime:
    if value.endswith('Z'):
        value = value[:-1] + '+00:00'
    dt = datetime.fromisoformat(value)
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _iso_ms(jd_tt: float) -> str:
    dt = ts.tt_jd(jd_tt).utc_datetime()
    return dt.isoformat(timespec='milliseconds').replace('+00:00', 'Z')


def _series(sat: EarthSatellite, observer, body: str, jd_tt: np.ndarray) -> dict:
    t = _apply_fast_nutation(ts.tt_jd(jd_tt))
    topo = (sat - observer).at(t)
    sat_el, sat_az, sat_range = topo.altaz()
    apparent = (_eph()['earth'] + observer).at(t).observe(_eph()[body]).apparent()
    b_el, b_az, b_dist = apparent.altaz()
    return {
        'sep': topo.separation_from(apparent).degrees,
        'radius': np.degrees(np.arcsin(BODY_RADIUS_KM[body] / b_dist.km)),
        'body_el': b_el.degrees,
        'body_az': b_az.degrees,
        'sat_el': sat_el.degrees,
        'sat_az': sat_az.degrees,
        'sat_range': sat_range.km,
    }


def _edge_crossing(jd: np.ndarray, d: np.ndarray, k: int, entering: bool):
    """Time where d (= separation - radius) crosses zero between samples k-1 and k."""
    a, b = d[k - 1], d[k]
    frac = a / (a - b)
    return jd[k - 1] + frac * (jd[k] - jd[k - 1])


def _disk_interval(sat, observer, body: str, jd_c: float):
    """Entry/exit (jd_tt) of the disk on a FINE_STEP_S grid around jd_c.

    The window grows until both edges are inside it; a bound that is still
    outside the largest window stays None.
    """
    for half_s in (1.0, 3.0, 10.0):
        jd = jd_c + np.arange(-half_s, half_s + 1e-9, FINE_STEP_S) / DAY_S
        s = _series(sat, observer, body, jd)
        d = s['sep'] - s['radius']
        inside = np.where(d <= 0)[0]
        if not inside.size:
            return None, None
        k0, k1 = int(inside[0]), int(inside[-1])
        entry = _edge_crossing(jd, d, k0, True) if k0 > 0 else None
        exit_ = _edge_crossing(jd, d, k1 + 1, False) if k1 < len(jd) - 1 else None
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
    events = []
    for p in find_passes(sat, lat, lon, alt_m, start, days, min_el):
        rise = ts.from_datetime(_parse_iso(p['rise']['time']))
        span_s = p['duration_s'] + 2  # pass times are rounded to 1 s
        jd = rise.tt - 1 / DAY_S + np.arange(0, span_s, COARSE_STEP_S) / DAY_S
        for body in bodies:
            s = _series(sat, observer, body, jd)
            i = int(np.argmin(s['sep']))
            if s['sep'][i] > s['radius'][i] + margin_deg or s['body_el'][i] < 0:
                continue

            jd_f = jd[i] + np.arange(-1.0, 1.0 + 1e-9, FINE_STEP_S) / DAY_S
            f = _series(sat, observer, body, jd_f)
            j = int(np.argmin(f['sep']))

            entry = exit_ = None
            if f['sep'][j] <= f['radius'][j]:
                entry, exit_ = _disk_interval(sat, observer, body, jd_f[j])

            events.append(
                {
                    'body': body,
                    'type': 'transit' if f['sep'][j] <= f['radius'][j] else 'near_miss',
                    'time': _iso_ms(jd_f[j]),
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
                    'pass': {'rise': p['rise']['time'], 'set': p['set']['time']},
                }
            )
    events.sort(key=lambda e: e['time'])
    return events
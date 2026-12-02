"""Pass prediction over a ground observer."""

from datetime import datetime, timedelta

from skyfield.api import EarthSatellite, wgs84

from .propagator import ts

RISE, CULMINATE, SET = 0, 1, 2


def iso(dt: datetime) -> str:
    return dt.isoformat(timespec='seconds').replace('+00:00', 'Z')


def _point(topocentric, t) -> dict:
    alt, az, dist = topocentric.at(t).altaz()
    return {
        'time': iso(t.utc_datetime()),
        'az': round(az.degrees, 2),
        'el': round(alt.degrees, 2),
        'range_km': round(dist.km, 1),
    }


def find_passes(
    sat: EarthSatellite,
    lat: float,
    lon: float,
    alt_m: float,
    start: datetime,
    days: float,
    min_el: float,
) -> list[dict]:
    """Passes with rise/set at min_el. A pass already in progress at `start`
    or not finished by the end of the window is skipped."""
    observer = wgs84.latlon(lat, lon, elevation_m=alt_m)
    topocentric = sat - observer
    t0 = ts.from_datetime(start)
    t1 = ts.from_datetime(start + timedelta(days=days))
    times, events = sat.find_events(observer, t0, t1, altitude_degrees=min_el)

    passes = []
    current = None
    rise_t = None
    for t, event in zip(times, events):
        if event == RISE:
            current, rise_t = {'rise': _point(topocentric, t)}, t
        elif current is None:
            continue
        elif event == CULMINATE:
            p = _point(topocentric, t)
            if 'max' not in current or p['el'] > current['max']['el']:
                current['max'] = p
        elif event == SET:
            current['set'] = _point(topocentric, t)
            if 'max' in current:
                current['duration_s'] = round((t.tt - rise_t.tt) * 86400)
                passes.append(current)
            current = None
    return passes

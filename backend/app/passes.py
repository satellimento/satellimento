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
        'tt': float(t.tt),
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
        include_partial: bool = False,
) -> list[dict]:
    """Passes with rise/set at min_el.

    By default a pass already in progress at `start` is skipped; with
    include_partial=True it is kept with rise=None and duration counted
    from `start`. A pass not finished by the end of the window is skipped.
    """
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
            current = {'rise': _point(topocentric, t)}
            rise_t = t
        elif event == CULMINATE:
            if current is None:
                if not include_partial:
                    continue
                current = {'rise': None, 'partial': True}
                rise_t = t0
            p = _point(topocentric, t)
            if 'max' not in current or p['el'] > current['max']['el']:
                current['max'] = p
        elif event == SET:
            if current is None:
                if not include_partial:
                    continue
                current = {'rise': None, 'partial': True}
                rise_t = t0
            current['set'] = _point(topocentric, t)
            current['duration_s'] = round((t.tt - rise_t.tt) * 86400.0, 3)
            passes.append(current)
            current = None
    return passes

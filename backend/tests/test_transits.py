"""Deterministic tests of app.transits on a synthetic flat-sky geometry.

The satellite moves in a straight line at constant angular rate V deg/s past
the body centre with impact parameter B, so
    sep(t) = hypot(B, V * (t - T0)),   half-chord = sqrt(R^2 - B^2) / V.
No network, TLE or ephemeris is involved.
"""

import math

import numpy as np
import pytest

from app import transits
from app.propagator import ts

DAY_S = 86400.0
R = 0.2526  # disk radius, deg (Moon-like)
V = 0.238  # angular rate, deg/s
RISE = ts.utc(2026, 12, 5, 8, 8, 0)
T0 = RISE.tt + 21 / DAY_S  # moment of closest approach (jd_tt)


def make_series(b, v=V, radius=R, body_el=30.0):
    def _series(sat, observer, body, jd):
        dt = (np.asarray(jd) - T0) * DAY_S
        return {
            'sep': np.hypot(b, v * dt),
            'radius': np.full(dt.shape, radius),
            'body_el': np.full(dt.shape, body_el),
            'body_az': np.full(dt.shape, 180.0),
            'sat_el': np.full(dt.shape, 40.0),
            'sat_az': np.full(dt.shape, 170.0),
            'sat_range': np.full(dt.shape, 500.0),
        }

    return _series


def fake_passes(*args, **kwargs):
    return [
        {
            'rise': {'time': '2026-12-05T08:08:00+00:00'},
            'set': {'time': '2026-12-05T08:09:00+00:00'},
            'duration_s': 60,
        }
    ]


def half_chord_s(b, v=V, radius=R):
    return math.sqrt(radius**2 - b**2) / v


@pytest.mark.parametrize('b', [0.0, 0.1, 0.2, R - 0.0005])
def test_disk_interval_matches_analytic(monkeypatch, b):
    monkeypatch.setattr(transits, '_series', make_series(b))
    entry, exit_ = transits._disk_interval(None, None, 'moon', T0)
    h = half_chord_s(b)
    assert entry is not None and exit_ is not None
    assert (T0 - entry) * DAY_S == pytest.approx(h, abs=0.01)
    assert (exit_ - T0) * DAY_S == pytest.approx(h, abs=0.01)


def test_disk_interval_miss_returns_none(monkeypatch):
    monkeypatch.setattr(transits, '_series', make_series(R + 0.1))
    assert transits._disk_interval(None, None, 'moon', T0) == (None, None)


def test_disk_interval_edges_beyond_largest_window_stay_none(monkeypatch):
    # half-chord = R / 0.01 = 25 s > 10 s, so neither edge is reachable
    monkeypatch.setattr(transits, '_series', make_series(0.0, v=0.01))
    assert transits._disk_interval(None, None, 'moon', T0) == (None, None)


def test_edge_crossing_linear_interpolation():
    jd = np.array([0.0, 1.0])
    assert transits._edge_crossing(jd, np.array([-1.0, 3.0]), 1, False) == pytest.approx(0.25)
    assert transits._edge_crossing(jd, np.array([2.0, -2.0]), 1, True) == pytest.approx(0.5)


def test_find_transits_transit_fields(monkeypatch):
    monkeypatch.setattr(transits, 'find_passes', fake_passes)
    monkeypatch.setattr(transits, '_series', make_series(0.05))
    ev = transits.find_transits(None, 55.75, 37.62, 150, RISE.utc_datetime(), 1, ['moon'], 0.5, 5)
    assert len(ev) == 1
    e = ev[0]
    assert e['type'] == 'transit'
    assert e['entry'] < e['time'] < e['exit']
    assert e['duration_s'] == pytest.approx(2 * half_chord_s(0.05), abs=0.02)
    assert e['min_sep_deg'] == pytest.approx(0.05, abs=1e-4)
    assert e['body_radius_deg'] == pytest.approx(R, abs=1e-4)


def test_find_transits_near_miss_has_no_edges(monkeypatch):
    monkeypatch.setattr(transits, 'find_passes', fake_passes)
    monkeypatch.setattr(transits, '_series', make_series(R + 0.1))
    ev = transits.find_transits(None, 55.75, 37.62, 150, RISE.utc_datetime(), 1, ['moon'], 0.5, 5)
    assert len(ev) == 1
    e = ev[0]
    assert e['type'] == 'near_miss'
    assert e['entry'] is None and e['exit'] is None and e['duration_s'] is None


def test_find_transits_outside_margin_is_dropped(monkeypatch):
    monkeypatch.setattr(transits, 'find_passes', fake_passes)
    monkeypatch.setattr(transits, '_series', make_series(R + 0.6))
    assert transits.find_transits(None, 55.75, 37.62, 150, RISE.utc_datetime(), 1, ['moon'], 0.5, 5) == []


def test_find_transits_body_below_horizon_is_dropped(monkeypatch):
    monkeypatch.setattr(transits, 'find_passes', fake_passes)
    monkeypatch.setattr(transits, '_series', make_series(0.0, body_el=-5.0))
    assert transits.find_transits(None, 55.75, 37.62, 150, RISE.utc_datetime(), 1, ['sun'], 0.5, 5) == []


def test_transit_consistency_over_impact_parameters(monkeypatch):
    """type == 'transit' <=> entry/exit/duration are all set and positive."""
    monkeypatch.setattr(transits, 'find_passes', fake_passes)
    for b in np.arange(0.0, R + 0.3, 0.0125):
        monkeypatch.setattr(transits, '_series', make_series(float(b)))
        for e in transits.find_transits(None, 55.75, 37.62, 150, RISE.utc_datetime(), 1, ['moon'], 0.5, 5):
            if e['type'] == 'transit':
                assert e['entry'] and e['exit'] and e['duration_s'] > 0, b
            else:
                assert e['entry'] is None and e['exit'] is None and e['duration_s'] is None, b

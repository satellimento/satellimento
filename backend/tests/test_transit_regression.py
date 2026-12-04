"""Regression test of a real ISS-Sun transit (SGP4 + de421), no network.

Reference values come from an independent astropy + sgp4 computation on the
topocentric ITRS path (entry 09:48:53.589, exit 09:48:55.501, duration 1.913 s).
Skyfield differs from it by ~0.005 s, mostly because the two libraries use
different UT1-UTC predictions. The tolerance is 0.02 s.

The TLE is frozen (epoch 2026-12-02), so this checks the transit logic and the
coordinate chain, not a real forecast.
"""

from pathlib import Path

import pytest
from skyfield.api import EarthSatellite, wgs84

from app import transits
from app.propagator import ts

DAY_S = 86400.0
TLE1 = '1 25544U 98067A   26336.81239735  .00006265  00000+0  11889-3 0  9996'
TLE2 = '2 25544  51.6311 185.5790 0007431  88.8101 271.3739 15.49691666597898'

REF_ENTRY = (2026, 12, 13, 9, 48, 53.589)
REF_EXIT = (2026, 12, 13, 9, 48, 55.501)
TOL_S = 0.02

pytestmark = pytest.mark.skipif(
    not (Path(transits.DATA_DIR) / 'de421.bsp').exists(),
    reason='de421.bsp is not available locally',
)


@pytest.fixture(scope='module')
def sat():
    return EarthSatellite(TLE1, TLE2, 'ISS', ts)


@pytest.fixture(scope='module')
def observer():
    return wgs84.latlon(54.75, 37.12, elevation_m=150)


def test_iss_sun_transit_matches_independent_reference(sat, observer):
    jd_c = ts.utc(2026, 12, 13, 9, 48, 54.55).tt
    entry, exit_ = transits._disk_interval(sat, observer, 'sun', jd_c)
    assert entry is not None and exit_ is not None
    assert (entry - ts.utc(*REF_ENTRY).tt) * DAY_S == pytest.approx(0.0, abs=TOL_S)
    assert (exit_ - ts.utc(*REF_EXIT).tt) * DAY_S == pytest.approx(0.0, abs=TOL_S)
    assert (exit_ - entry) * DAY_S == pytest.approx(1.913, abs=TOL_S)


def test_iss_sun_transit_geometry(sat, observer):
    s = transits._series(sat, observer, 'sun', ts.utc(2026, 12, 13, 9, 48, 54.46).tt)
    assert float(s['radius']) == pytest.approx(0.2706, abs=0.001)
    assert float(s['sat_el']) == pytest.approx(11.896, abs=0.01)
    assert float(s['body_el']) == pytest.approx(11.93, abs=0.01)
    # Azimuth references come from an independent astropy + sgp4 computation
    # (Skyfield differs by <= 0.003 deg); tolerance 0.01 deg.
    assert float(s['sat_az']) == pytest.approx(185.495, abs=0.01)
    assert float(s['body_az']) == pytest.approx(185.464, abs=0.01)
    assert float(s['sep']) < float(s['radius'])

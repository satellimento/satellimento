"""Orbit propagation models.

Endpoints work only through the Propagator interface. A PINN model
(SGP4 + learned correction of the SGP4 error) will be added later as
another implementation and selected with ?model=pinn, without changing
the endpoints.
"""

from functools import lru_cache
from typing import Protocol

from skyfield.api import EarthSatellite, load

from .tle import TLE

ts = load.timescale()  # built-in leap-second / Delta T tables, no download


class Propagator(Protocol):
    name: str

    def satellite(self, tle: TLE) -> EarthSatellite: ...


class SGP4Propagator:
    name = 'sgp4'

    def satellite(self, tle: TLE) -> EarthSatellite:
        return _build(tle.line1, tle.line2, tle.name)


@lru_cache(maxsize=256)
def _build(line1: str, line2: str, name: str) -> EarthSatellite:
    return EarthSatellite(line1, line2, name, ts)


PROPAGATORS: dict[str, Propagator] = {p.name: p for p in (SGP4Propagator(),)}

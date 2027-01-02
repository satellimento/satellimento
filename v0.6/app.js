(function () {
  'use strict';

  function setLoader(text, progress) {
    const label = document.getElementById('loadTxt');
    const bar = document.getElementById('loadBar');
    if (label) label.textContent = text;
    if (bar && progress != null) bar.style.width = (progress * 100) + '%';
  }

  if (typeof window.satellite === 'undefined') {
    setLoader('satellite.js не загружен', 1);
    if (window.__showErr) {
      window.__showErr(
        'Не удалось загрузить satellite.js с cdn.jsdelivr.net. Проверьте сеть и обновите страницу.'
      );
    }
    return;
  }

  const DEG = Math.PI / 180;   // градусы -> радианы
  const RAD = 180 / Math.PI;   // радианы  -> градусы

  const EARTH_R    = 6371.0088;     // средний радиус Земли, км
  const EARTH_EQ_R = 6378.137;      // экваториальный радиус Земли, км
  const AU         = 1.495978707e8; // астрономическая единица, км
  const SUN_R      = 695700;        // радиус Солнца, км
  const MOON_R     = 1737.4;        // радиус Луны, км

  const MU          = 398600.4418;   // гравитационный параметр Земли
  const J2          = 1.08262668e-3; // коэффициент второй зональной гармоники
  const EARTH_OMEGA = 7.2921159e-5;  // угловая скорость вращения Земли

  const GM_SUN  = 1.32712440018e11;
  const GM_MOON = 4902.800;

  const KM_PER_DEG  = 111.195; // километров в одном градусе дуги
  const MS_PER_HOUR = 36e5;    // миллисекунд в часе

  function clamp(value, min, max) {
    return value < min ? min : (value > max ? max : value);
  }

  function normalize3(v) {
    const n = Math.hypot(v.x, v.y, v.z) || 1;
    return { x: v.x / n, y: v.y / n, z: v.z / n };
  }

  function dot3(a, b) {
    return a.x * b.x + a.y * b.y + a.z * b.z;
  }

  /** Обёртка над requestAnimationFrame в виде Promise. */
  function nextFrame() {
    return new Promise(resolve => requestAnimationFrame(resolve));
  }

  const $  = selector => document.querySelector(selector);
  const $$ = selector => Array.prototype.slice.call(document.querySelectorAll(selector));

  function on(selector, event, handler) {
    const el = $(selector);
    if (el) el.addEventListener(event, handler);
    return el;
  }

  function onAll(selector, event, handler) {
    $$(selector).forEach(el => el.addEventListener(event, handler));
  }

  /** Приводит угол к диапазону [0, 360). */
  function wrap360(angle) {
    return ((angle % 360) + 360) % 360;
  }

  const fmt = {
    d:    new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: 'short' }),
    dw:   new Intl.DateTimeFormat('ru-RU', { weekday: 'short', day: '2-digit', month: 'long' }),
    t:    new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' }),
    ts:   new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    full: new Intl.DateTimeFormat('ru-RU', {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit'
    })
  };

  /** Время с миллисекундами: 12:34:56.789 */
  function formatTimeMs(ms) {
    const d = new Date(ms);
    const pad = (n, len) => String(n).padStart(len || 2, '0');
    return pad(d.getHours()) + ':' +
           pad(d.getMinutes()) + ':' +
           pad(d.getSeconds()) + '.' +
           pad(d.getMilliseconds(), 3);
  }

  /** Длительность в формате мм:сс. */
  function formatDuration(ms) {
    const total = Math.max(0, Math.round(ms / 1000));
    return String(Math.floor(total / 60)).padStart(2, '0') + ':' +
           String(total % 60).padStart(2, '0');
  }

  const AZIMUTH_NAMES = [
    'С', 'ССВ', 'СВ', 'ВСВ', 'В', 'ВЮВ', 'ЮВ', 'ЮЮВ',
    'Ю', 'ЮЮЗ', 'ЮЗ', 'ЗЮЗ', 'З', 'ЗСЗ', 'СЗ', 'ССЗ'
  ];

  function azimuthName(angle) {
    return AZIMUTH_NAMES[Math.round(wrap360(angle) / 22.5) % 16];
  }

  window.toast = function (message, type) {
    const host = $('#toasts');
    if (!host) return;

    const el = document.createElement('div');
    el.className = 'toast ' + (type || '');
    el.innerHTML = message;
    host.appendChild(el);

    setTimeout(() => {
      el.style.transition = '.4s';
      el.style.opacity = '0';
      el.style.transform = 'translateX(40px)';
      setTimeout(() => el.remove(), 400);
    }, 5000);
  };

  function setProgress(p) {
    const el = $('#prog');
    if (!el) return;
    el.style.width = (p * 100).toFixed(1) + '%';
    if (p >= 1) setTimeout(() => { el.style.width = '0'; }, 700);
  }

  /* ---------- геометрия на сфере ---------- */

  function destinationPoint(lat, lon, bearing, km) {
    const angular = km / EARTH_R;
    const lat1 = lat * DEG;
    const lon1 = lon * DEG;
    const brg = bearing * DEG;

    const lat2 = Math.asin(
      Math.sin(lat1) * Math.cos(angular) +
      Math.cos(lat1) * Math.sin(angular) * Math.cos(brg)
    );
    const lon2 = lon1 + Math.atan2(
      Math.sin(brg) * Math.sin(angular) * Math.cos(lat1),
      Math.cos(angular) - Math.sin(lat1) * Math.sin(lat2)
    );

    return [lat2 * RAD, ((lon2 * RAD + 540) % 360) - 180];
  }

  /** Расстояние по большому кругу между точками {lat, lon}, км. */
  function haversine(a, b) {
    const dLat = (b.lat - a.lat) * DEG;
    const dLon = (b.lon - a.lon) * DEG;
    const h = Math.pow(Math.sin(dLat / 2), 2) +
              Math.cos(a.lat * DEG) * Math.cos(b.lat * DEG) *
              Math.pow(Math.sin(dLon / 2), 2);
    return 2 * EARTH_R * Math.asin(Math.sqrt(h));
  }

  /** Разбивает трек на сегменты при переходе через 180-й меридиан. */
  function splitTrack(points) {
    const segments = [];
    let current = [];

    points.forEach(point => {
      if (current.length && Math.abs(point[1] - current[current.length - 1][1]) > 180) {
        segments.push(current);
        current = [];
      }
      current.push(point);
    });

    if (current.length) segments.push(current);
    return segments;
  }
  const CATALOG = [
    { key: 'iss',     name: 'МКС',         full: 'Международная космическая станция', cat: 25544, color: '#38e8ff', mag: -1.3, size: 109, station: true },
    { key: 'css',     name: 'Тяньгун',     full: 'Китайская космическая станция',    cat: 48274, color: '#ff6b6b', mag: 0.4,  size: 36,  station: true },
    { key: 'hst',     name: 'Хаббл',       full: 'Hubble Space Telescope',           cat: 20580, color: '#8b7cff', mag: 2.1,  size: 13 },
    { key: 'rassvet', name: 'Рассвет',     full: 'Рассвет · Бюро 1440',              color: '#4ade80', mag: 3.4,  size: 6 },
    { key: 'terra',   name: 'Terra',       full: 'NASA Terra (EOS AM-1)',            cat: 25994, color: '#ffb347', mag: 2.6,  size: 8 },
    { key: 'noaa19',  name: 'NOAA-19',     full: 'Метеоспутник NOAA-19',             cat: 33591, color: '#22d3ee', mag: 3.1,  size: 6 },
    { key: 's6a',     name: 'Sentinel-6A', full: 'Sentinel-6 Michael Freilich',      cat: 46984, color: '#ff7ad9', mag: 3.3,  size: 7 },
    { key: 'sl',      name: 'Starlink',    full: 'Starlink (первые 18)', group: 'starlink', limit: 18, color: '#9fe8ff', mag: 3.8, size: 25, multi: true },
    { key: 'ow',      name: 'OneWeb',      full: 'OneWeb (первые 8)',    group: 'oneweb',   limit: 8,  color: '#c9b6ff', mag: 4.2, size: 10, multi: true }
  ];

  /** Резервные (демо) элементы орбит, если CelesTrak недоступен. */
  const FALLBACK_ELEMENTS = {
    iss:     { incl: 51.6409, ecc: 0.0006317, argp: 69.9862, ma: 25.2006, mm: 15.49560532, intl: '98067A' },
    css:     { incl: 41.47,   ecc: 0.00072,   argp: 120,     ma: 240,     mm: 15.61,       intl: '21035A' },
    hst:     { incl: 28.47,   ecc: 0.00027,   argp: 80,      ma: 280,     mm: 15.09,       intl: '90037B' },
    rassvet: { incl: 97.4,    ecc: 0.0012,    argp: 90,      ma: 180,     mm: 15.08,       intl: '23070A' },
    terra:   { incl: 98.2,    ecc: 0.00012,   argp: 90,      ma: 270,     mm: 14.571,      intl: '99068A' },
    noaa19:  { incl: 99.1,    ecc: 0.0014,    argp: 90,      ma: 0,       mm: 14.123,      intl: '09005A' },
    s6a:     { incl: 66.04,   ecc: 0.0001,    argp: 90,      ma: 90,      mm: 14.81,       intl: '20086A' },
    sl:      { incl: 53,      ecc: 0.00015,   argp: 90,      ma: 0,       mm: 15.056,      intl: '20019A' },
    ow:      { incl: 87.9,    ecc: 0.0002,    argp: 90,      ma: 0,       mm: 14.99,       intl: '22020A' }
  };

  const SATS = {}; // key -> объект спутника
  let seedCounter = 0;

  /* ---------- работа с TLE ---------- */

  function tleChecksum(line) {
    let sum = 0;
    for (let i = 0; i < line.length; i++) {
      const c = line.charAt(i);
      if (c >= '0' && c <= '9') sum += +c;
      else if (c === '-') sum += 1;
    }
    return sum % 10;
  }

  function epochString(date) {
    const yearStart = Date.UTC(date.getUTCFullYear(), 0, 0);
    const dayOfYear = (date - yearStart) / 864e5;
    return String(date.getUTCFullYear()).slice(2) +
           dayOfYear.toFixed(8).padStart(12, '0');
  }

  /** Собирает синтетический TLE из «плоских» элементов орбиты. */
  function buildSyntheticTLE(catNumber, name, elements, date, raan) {
    if (raan == null) raan = (seedCounter++ * 47) % 360;

    const line1 = '1 ' + String(catNumber).padStart(5, '0') +
      'U ' + elements.intl.padEnd(8, ' ') +
      '   ' + epochString(date) +
      '  .00016717 00000-0  10270-3 0  9002';

    const line2 = '2 ' + String(catNumber).padStart(5, '0') +
      ' ' + elements.incl.toFixed(4).padStart(8) +
      ' ' + raan.toFixed(4).padStart(8) +
      ' ' + elements.ecc.toFixed(7).substring(2).padEnd(8) +
      ' ' + elements.argp.toFixed(4).padStart(8) +
      ' ' + elements.ma.toFixed(4).padStart(8) +
      ' ' + elements.mm.toFixed(8).padStart(11) +
      '    1';

    return [name, line1 + tleChecksum(line1), line2 + tleChecksum(line2)];
  }

  /** Разбирает текст с несколькими TLE в массив [имя, строка1, строка2]. */
  function parseTLE(text) {
    const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const result = [];

    for (let i = 0; i < lines.length - 1; i++) {
      const isFirst  = /^1 \d{5}/.test(lines[i]);
      const isSecond = /^2 \d{5}/.test(lines[i + 1]);
      if (!isFirst || !isSecond) continue;

      const prevIsTle = i > 0 && !/^[12] \d{5}/.test(lines[i - 1]);
      const name = prevIsTle ? lines[i - 1] : 'SAT-' + lines[i].substring(2, 7);
      result.push([name, lines[i], lines[i + 1]]);
      i++;
    }
    return result;
  }

  function recordEpoch(satrec) {
    try {
      return new Date((satrec.jdsatepoch + satrec.jdsatepochF - 2440587.5) * 864e5);
    } catch (e) {
      return null;
    }
  }

  function fetchText(url, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs || 6000);

    return fetch(url, { signal: controller.signal, cache: 'no-store' }).then(
      response => {
        clearTimeout(timer);
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.text();
      },
      error => {
        clearTimeout(timer);
        throw error;
      }
    );
  }

  const MIRROR_BASE = 'https://raw.githubusercontent.com/astrion-tech/celestrak-mirror/main/tle/';

  function mirrorUrl(group) {
    return MIRROR_BASE + group + '.tle';
  }
  function makeSatellite(config, tle, source) {
    try {
      const satrec = satellite.twoline2satrec(tle[1], tle[2]);
      const sat = Object.assign({}, config);
      sat.tle = tle;
      sat.satrec = satrec;
      sat.src = source;
      sat.ep = recordEpoch(satrec);
      sat.children = config.children || [];
      return sat;
    } catch (e) {
      return null;
    }
  }

  /** Генерирует «детей» группировки (Starlink / OneWeb) для демо-режима. */
  function buildDemoChildren(config, count, date) {
    const children = [];

    for (let i = 0; i < count; i++) {
      const name = (config.key === 'sl' ? 'STARLINK-' : 'ONEWEB-') + (1000 + i * 13);
      const catNumber = 44000 + i * 7 + (config.key === 'sl' ? 0 : 300);
      const tle = buildSyntheticTLE(
        catNumber, name, FALLBACK_ELEMENTS[config.key], date, i * (360 / count)
      );
      const satrec = satellite.twoline2satrec(tle[1], tle[2]);

      children.push({
        key: config.key + '#' + i,
        name,
        tle,
        satrec,
        src: 'демо',
        ep: recordEpoch(satrec),
        color: config.color,
        mag: config.mag,
        size: config.size,
        parent: config.key,
        isChild: true
      });
    }
    return children;
  }

  function buildDemoCatalog() {
    const now = new Date();

    CATALOG.forEach((config, index) => {
      const fallback = FALLBACK_ELEMENTS[config.key];
      if (!fallback) return;

      const tle = buildSyntheticTLE(25000 + index, config.name, fallback, now);
      const sat = makeSatellite(config, tle, config.multi ? 'демо-группа' : 'демо');
      if (!sat) return;

      if (config.multi) {
        sat.children = buildDemoChildren(config, config.key === 'sl' ? 10 : 6, now);
        sat.satrec = sat.children[0].satrec;
        sat.ep = sat.children[0].ep;
      }

      SATS[config.key] = sat;
    });

    renderSatelliteList();
    updateSourceBadge();
  }

  function fetchLiveTLE() {
  setLoader('Запрос к зеркалу CelesTrak…', 0.3);

  const requests = [
    fetchText(mirrorUrl('stations'), 10000).catch(() => null),
    fetchText(mirrorUrl('hst'),      10000).catch(() => null),
    fetchText(mirrorUrl('weather'),  10000).catch(() => null),
    fetchText(mirrorUrl('noaa'),     10000).catch(() => null),
    fetchText(mirrorUrl('sarsat'),   10000).catch(() => null)
  ];

  return Promise.all(requests).then(results => {
    const byCatalogNumber = {};
    let hasLiveData = false;

    results.forEach(text => {
      if (!text) return;
      const records = parseTLE(text);
      if (!records.length) return;
      hasLiveData = true;
      records.forEach(rec => {
        byCatalogNumber[+rec[1].substring(2, 7)] = rec;
      });
    });

    if (!hasLiveData) return false;

    CATALOG.forEach(config => {
      if (!config.cat) return;
      const rec = byCatalogNumber[config.cat];
      if (!rec) return;

      const sat = makeSatellite(config, rec, 'зеркало');
      if (sat) {
        const previous = SATS[config.key];
        sat.children = previous ? previous.children : [];
        SATS[config.key] = sat;
      }
    });

    renderSatelliteList();
    updateSourceBadge();
    return true;
  });
}

  /** Догружает группировки (Starlink / OneWeb) отдельными запросами. */
  function loadGroups() {
  const groups = CATALOG.filter(c => c.multi);
  let index = 0;

  function loadNext() {
    if (index >= groups.length) return Promise.resolve();

    const config = groups[index++];
    const parent = SATS[config.key];
    if (!parent) return loadNext();

    return fetchText(mirrorUrl(config.group), 15000)
      .then(text => {
        const records = parseTLE(text).slice(0, config.limit);
        if (!records.length) throw new Error('empty');

        parent.children = records.map((rec, i) => {
          const satrec = satellite.twoline2satrec(rec[1], rec[2]);
          return {
            key: config.key + '#' + i,
            name: rec[0],
            tle: rec,
            satrec,
            src: 'зеркало',
            ep: recordEpoch(satrec),
            color: config.color,
            mag: config.mag,
            size: config.size,
            parent: config.key,
            isChild: true
          };
        });

        parent.satrec = parent.children[0].satrec;
        parent.src = 'зеркало';
        parent.ep = parent.children[0].ep;

        toast(config.name + ': загружено ' + parent.children.length + ' объектов', 'ok');
      })
      .catch(() => {})
      .then(() => {
        renderSatelliteList();
        updateSourceBadge();
        return loadNext();
      });
  }

  return loadNext();
}

  function updateSourceBadge() {
  const satellites = Object.keys(SATS).map(key => SATS[key]);
  const liveCount = satellites.filter(s => s.src === 'зеркало').length;

  const dot = $('#srcDot');
  const text = $('#srcTxt');

  if (dot && text) {
    if (!satellites.length) {
      dot.className = 'dot warn';
      text.textContent = 'нет данных';
    } else if (liveCount === satellites.length) {
      dot.className = 'dot';
      text.textContent = 'зеркало · live';
    } else if (!liveCount) {
      dot.className = 'dot err';
      text.textContent = 'демо-элементы';
    } else {
      dot.className = 'dot warn';
      text.textContent = 'зеркало + демо';
    }
  }

  let total = 0;
  satellites.forEach(s => {
    total += (s.children && s.children.length) ? s.children.length : 1;
  });

  const countEl = $('#satCount');
  if (countEl) countEl.textContent = total;

  const epochs = satellites
    .map(s => s.ep)
    .filter(ep => ep && !isNaN(ep))
    .sort((a, b) => b - a);

  const ageEl = $('#tleAge');
  if (ageEl) {
    ageEl.textContent = epochs.length
      ? Math.max(0, (Date.now() - epochs[0]) / MS_PER_HOUR).toFixed(1) + ' ч'
      : '—';
  }
}
  function julianDate(date) {
    return date.getTime() / 864e5 + 2440587.5;
  }

  /** Упрощённые поправки нутации (долгота и наклон эклиптики). */
  function nutation(T) {
    const omega = (125.04452 - 1934.136261 * T) * DEG;
    const L     = (280.4665 + 36000.7698 * T) * DEG;
    const Lp    = (218.3165 + 481267.8813 * T) * DEG;

    return {
      dPsi: (17.20 * Math.sin(omega) + 1.32 * Math.sin(2 * L) +
             0.206 * Math.sin(2 * omega) - 0.186 * Math.sin(2 * Lp)) / 3600 * DEG,
      dEps: (9.20 * Math.cos(omega) + 0.57 * Math.cos(2 * L) +
             0.10 * Math.cos(2 * omega) - 0.09 * Math.cos(2 * Lp)) / 3600 * DEG
    };
  }

  /** Видимая долгота и радиус-вектор Солнца. */
  function sunEcliptic(T) {
    const L0 = wrap360(280.46646 + 36000.76983 * T + 0.0003032 * T * T);
    const M  = wrap360(357.5291092 + 35999.0502909 * T - 0.0001536 * T * T) * DEG;
    const e  = 0.016708634 - 0.000042037 * T - 0.0000001267 * T * T;

    const C = (1.914602 - 0.004817 * T - 0.000014 * T * T) * Math.sin(M) +
              (0.019993 - 0.000101 * T) * Math.sin(2 * M) +
              0.000289 * Math.sin(3 * M);

    const trueAnomaly = M * RAD + C;

    return {
      appLon: wrap360(L0 + C),
      R: 1.000001018 * (1 - e * e) / (1 + e * Math.cos(trueAnomaly * DEG))
    };
  }

  /** Положение Солнца в ECF (земная система координат). */
  function sunEcef(date) {
    const T = (julianDate(date) - 2451545) / 36525;
    const gst = satellite.gstime(date);
    const sun = sunEcliptic(T);
    const nut = nutation(T);

    const lambda = (sun.appLon - 0.00569 -
                    0.00478 * Math.sin((125.04 - 1934.136 * T) * DEG)) * DEG;
    const epsilon = (23.439291 - 0.0130042 * T) * DEG + nut.dEps;
    const R = sun.R * AU;

    const x = R * Math.cos(lambda);
    const y = R * Math.sin(lambda);

    return satellite.eciToEcf({
      x,
      y: y * Math.cos(epsilon),
      z: y * Math.sin(epsilon)
    }, gst);
  }

  /* Таблицы членов упрощённой лунной теории (ELP). */
  const MOON_LONGITUDE_TERMS = [
    [0, 0, 1, 0, -6288774, -20905355], [2, 0, -1, 0, 1274027, -3699111],
    [2, 0, 0, 0, 658314, -2955968],    [0, 0, 2, 0, 213618, -569925],
    [0, 1, 0, 0, -185116, 48888],      [0, 0, 0, 2, -114332, -3149],
    [2, 0, -2, 0, 58793, 246158],      [2, -1, -1, 0, 57066, -152138],
    [2, 0, 1, 0, 53322, -170733],      [2, -1, 0, 0, 45758, -204586],
    [0, 1, -1, 0, -40923, -129620],    [1, 0, 0, 0, -34720, 108743],
    [0, 1, 1, 0, -30824, 104755],      [2, 0, 0, -2, -15699, 10321],
    [0, 0, 1, -2, 15506, -34720],      [2, -1, 1, 0, -7805, -26786],
    [0, 2, 0, 0, -5866, -13522],       [2, 0, -1, 2, -5230, 0],
    [2, 1, -1, 0, 4195, 0],            [0, 0, 3, 0, 3994, 0]
  ];

  const MOON_LATITUDE_TERMS = [
    [0, 0, 0, 1, 5128122], [0, 0, 1, 1, 280602], [0, 0, 1, -1, 277693],
    [2, 0, 0, -1, 173237], [2, 0, -1, 1, 55413], [2, 0, -1, -1, 46271],
    [2, 0, 0, 1, 32573],   [0, 0, 2, 1, 17198],  [2, 0, 1, -1, 9266],
    [0, 0, 2, -1, 8822],   [2, -1, 0, -1, 8216], [2, 0, -2, -1, 4324],
    [2, 0, 1, 1, 4200],    [2, 1, 0, -1, -3359], [2, -1, -1, 1, 2463],
    [2, -1, 0, 1, 2211],   [0, 1, -1, -1, -2100], [0, 1, 0, 1, -1900],
    [2, 0, 0, -3, -1800],  [0, 0, 1, 3, -1750]
  ];

  function moonEcefELP(date) {
    const T = (julianDate(date) - 2451545) / 36525;
    const gst = satellite.gstime(date);
    const nut = nutation(T);

    const Lp = wrap360(218.3164477 + 481267.88123421 * T - 0.0015786 * T * T +
                       Math.pow(T, 3) / 538841 - Math.pow(T, 4) / 65194000);
    const D  = wrap360(297.8501921 + 445267.1114034 * T - 0.0018819 * T * T +
                       Math.pow(T, 3) / 545868 - Math.pow(T, 4) / 113065000) * DEG;
    const M  = wrap360(357.5291092 + 35999.0502909 * T - 0.0001536 * T * T +
                       Math.pow(T, 3) / 24490000) * DEG;
    const Mp = wrap360(134.9633964 + 477198.8675055 * T + 0.0087414 * T * T +
                       Math.pow(T, 3) / 69699 - Math.pow(T, 4) / 14712000) * DEG;
    const F  = wrap360(93.2720950 + 483202.0175233 * T - 0.0036539 * T * T -
                       Math.pow(T, 3) / 3526000 + Math.pow(T, 4) / 863310000) * DEG;

    const E = 1 - 0.002516 * T - 0.0000074 * T * T;

    let sumLon  = 0;
    let sumDist = 0;
    let sumLat  = 0;

    MOON_LONGITUDE_TERMS.forEach(term => {
      const arg = term[0] * D + term[1] * M + term[2] * Mp + term[3] * F;
      const factor = Math.abs(term[1]) === 1 ? E : (Math.abs(term[1]) === 2 ? E * E : 1);
      sumLon  += term[4] * factor * Math.sin(arg);
      sumDist += term[5] * factor * Math.cos(arg);
    });

    MOON_LATITUDE_TERMS.forEach(term => {
      const arg = term[0] * D + term[1] * M + term[2] * Mp + term[3] * F;
      const factor = Math.abs(term[1]) === 1 ? E : (Math.abs(term[1]) === 2 ? E * E : 1);
      sumLat += term[4] * factor * Math.sin(arg);
    });

    const lon  = Lp + sumLon / 1e6 + nut.dPsi * RAD;
    const lat  = sumLat / 1e6;
    const dist = 385000.56 + sumDist / 1000;

    const lambda  = lon * DEG;
    const beta    = lat * DEG;
    const epsilon = (23.439291 - 0.0130042 * T) * DEG + nut.dEps;

    const xe = dist * Math.cos(beta) * Math.cos(lambda);
    const ye = dist * Math.cos(beta) * Math.sin(lambda);
    const ze = dist * Math.sin(beta);

    return {
      ecf: satellite.eciToEcf({
        x: xe,
        y: ye * Math.cos(epsilon) - ze * Math.sin(epsilon),
        z: ye * Math.sin(epsilon) + ze * Math.cos(epsilon)
      }, gst),
      distKm: dist,
      radiusDeg: Math.asin(MOON_R / dist) * RAD
    };
  }

  /* обёртка Луны через astronomy-engine (геоцентрическая EQJ → EQD → ECF). */
  function moonEcef(date) {
    if (window.Astronomy) {
      try {
        const vec = Astronomy.GeoMoon(date);           // EQJ, км
        const rot = Astronomy.Rotation_EQJ_EQD(date);  // J2000 → равноденствие даты
        const eqd = Astronomy.RotateVector(rot, vec);
        const ecf = satellite.eciToEcf(
          { x: eqd.x, y: eqd.y, z: eqd.z },
          satellite.gstime(date)
        );
        const dist = Math.hypot(ecf.x, ecf.y, ecf.z);
        return {
          ecf,
          distKm: dist,
          radiusDeg: Math.asin(MOON_R / dist) * RAD
        };
      } catch (e) { /* fallthrough на ELP */ }
    }
    return moonEcefELP(date);
  }

  const PLANETS = [
    { ru: 'Меркурий', c: '#c9c2b8', N: [48.3313, 3.24587e-5],  i: 7.0047, w: [29.1241, 1.01444e-5],  a: 0.387098, e: [0.205635, 5.59e-10],  M: [168.6562, 4.0923344368], mag: -0.4 },
    { ru: 'Венера',   c: '#ffe9b8', N: [76.6799, 2.4659e-5],   i: 3.3946, w: [54.891, 1.38374e-5],   a: 0.72333,  e: [0.006773, -1.302e-9], M: [48.0052, 1.6021302244],  mag: -4.4 },
    { ru: 'Марс',     c: '#ff9d6b', N: [49.5574, 2.11081e-5],  i: 1.8497, w: [286.5016, 2.92961e-5], a: 1.523688, e: [0.093405, 2.516e-9],  M: [18.6021, 0.5240207766],  mag: 1.4 },
    { ru: 'Юпитер',   c: '#ffe0b0', N: [100.4542, 2.76854e-5], i: 1.303,  w: [273.8777, 1.64505e-5], a: 5.20256,  e: [0.048498, 4.469e-9],  M: [19.895, 0.0830853001],   mag: -2.4 },
    { ru: 'Сатурн',   c: '#f5e6b8', N: [113.6634, 2.3898e-5],  i: 2.4886, w: [339.3939, 2.97661e-5], a: 9.55475,  e: [0.055546, -9.499e-9], M: [316.967, 0.0334442282],  mag: 0.8 }
  ];

  function planetEcefKepler(planet, date) {
    const d = julianDate(date) - 2451543.5;
    const gst = satellite.gstime(date);
    const T = (julianDate(date) - 2451545) / 36525;

    const N   = wrap360(planet.N[0] + planet.N[1] * d) * DEG;
    const inc = planet.i * DEG;
    const w   = wrap360(planet.w[0] + planet.w[1] * d) * DEG;
    const a   = planet.a;
    const e   = planet.e[0] + planet.e[1] * d;
    const M   = wrap360(planet.M[0] + planet.M[1] * d) * DEG;

    let E = M + (e * RAD) * Math.sin(M) * (1 + e * Math.cos(M));
    for (let k = 0; k < 8; k++) {
      const dE = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
      E -= dE;
      if (Math.abs(dE) < 1e-10) break;
    }

    const xv = a * (Math.cos(E) - e);
    const yv = a * Math.sqrt(1 - e * e) * Math.sin(E);

    const v = Math.atan2(yv, xv);
    const r = Math.hypot(xv, yv);

    const xh = r * (Math.cos(N) * Math.cos(v + w) - Math.sin(N) * Math.sin(v + w) * Math.cos(inc));
    const yh = r * (Math.sin(N) * Math.cos(v + w) + Math.cos(N) * Math.sin(v + w) * Math.cos(inc));
    const zh = r * Math.sin(v + w) * Math.sin(inc);

    const sun = sunEcliptic(T);
    const sunLon = (sun.appLon - 0.00569) * DEG;
    const sunR = sun.R;

    const xe = xh - sunR * Math.cos(sunLon);
    const ye = yh - sunR * Math.sin(sunLon);
    const ze = zh;

    const epsilon = 23.439291 * DEG;

    return satellite.eciToEcf({
      x: xe * AU,
      y: (ye * Math.cos(epsilon) - ze * Math.sin(epsilon)) * AU,
      z: (ye * Math.sin(epsilon) + ze * Math.cos(epsilon)) * AU
    }, gst);
  }

  /* обёртка планет через astronomy-engine (EQJ → EQD → ECF). */
  function planetEcef(planet, date) {
    if (window.Astronomy) {
      try {
        const NAMES = {
          'Меркурий': 'Mercury', 'Венера': 'Venus', 'Марс': 'Mars',
          'Юпитер': 'Jupiter', 'Сатурн': 'Saturn'
        };
        const body = NAMES[planet.ru];
        if (body) {
          const j2000 = Astronomy.GeoVector(body, date, true);
          const rot   = Astronomy.Rotation_EQJ_EQD(date);
          const equ   = Astronomy.RotateVector(rot, j2000);
          return satellite.eciToEcf(
            { x: equ.x * AU, y: equ.y * AU, z: equ.z * AU },
            satellite.gstime(date)
          );
        }
      } catch (e) { /* fallthrough на Кеплер */ }
    }
    return planetEcefKepler(planet, date);
  }

  function ecefFromGeodetic(latRad, lonRad, altitudeKm) {
    const flattening = 1 / 298.257223563;
    const e2 = flattening * (2 - flattening);
    const sinLat = Math.sin(latRad);
    const N = EARTH_EQ_R / Math.sqrt(1 - e2 * sinLat * sinLat);

    return {
      x: (N + altitudeKm) * Math.cos(latRad) * Math.cos(lonRad),
      y: (N + altitudeKm) * Math.cos(latRad) * Math.sin(lonRad),
      z: (N * (1 - e2) + altitudeKm) * sinLat
    };
  }

  /** Азимут/высота/дальность точки в ECF относительно наблюдателя. */
  function lookEcf(observer, pointEcf) {
    const observerEcf = ecefFromGeodetic(observer.latR, observer.lonR, observer.altKm);

    const dx = pointEcf.x - observerEcf.x;
    const dy = pointEcf.y - observerEcf.y;
    const dz = pointEcf.z - observerEcf.z;

    const range = Math.hypot(dx, dy, dz) || 1;

    const sinLat = Math.sin(observer.latR);
    const cosLat = Math.cos(observer.latR);
    const sinLon = Math.sin(observer.lonR);
    const cosLon = Math.cos(observer.lonR);

    const east  = -sinLon * dx + cosLon * dy;
    const north = -sinLat * cosLon * dx - sinLat * sinLon * dy + cosLat * dz;
    const up    =  cosLat * cosLon * dx + cosLat * sinLon * dy + sinLat * dz;

    let az = Math.atan2(east, north) * RAD;
    if (az < 0) az += 360;

    return {
      az,
      el: Math.asin(clamp(up / range, -1, 1)) * RAD,
      dist: range
    };
  }

  function sunSubPoint(date) {
    const sun = sunEcef(date);
    const r = Math.hypot(sun.x, sun.y, sun.z);
    return {
      lat: Math.asin(sun.z / r) * RAD,
      lon: Math.atan2(sun.y, sun.x) * RAD
    };
  }

  function satelliteEcf(satrec, date) {
    if (!satrec) return null;
    const pv = satellite.propagate(satrec, date);
    if (!pv || !pv.position || typeof pv.position.x !== 'number') return null;
    return satellite.eciToEcf(pv.position, satellite.gstime(date));
  }

  function subPoint(satrec, date) {
    const ecf = satelliteEcf(satrec, date);
    if (!ecf) return null;
    const r = Math.hypot(ecf.x, ecf.y, ecf.z);
    return {
      lat: Math.asin(ecf.z / r) * RAD,
      lon: Math.atan2(ecf.y, ecf.x) * RAD,
      alt: r - EARTH_R
    };
  }

  /** Освещён ли спутник Солнцем (упрощённая цилиндрическая тень). */
  function isSunlit(satelliteKm, sunKm) {
    if (!satelliteKm || !sunKm) return false;

    const sunDir = normalize3(sunKm);
    const projection = dot3(satelliteKm, sunDir);
    if (projection > 0) return true;

    const perpendicular = Math.sqrt(
      Math.max(0, dot3(satelliteKm, satelliteKm) - projection * projection)
    );
    return perpendicular > EARTH_R * (1 - (-projection) / AU * 0.0046);
  }

  /** Фаза Луны и угловое расстояние до Солнца для наблюдателя. */
  function moonPhase(date, observer) {
    if (!observer) {
      observer = {
        lat: 55.75,
        lon: 37.62,
        latR: 55.75 * DEG,
        lonR: 37.62 * DEG,
        altKm: 0.15
      };
    }

    const moonEcf = moonEcef(date).ecf;
    const sunEcf = sunEcef(date);

    const moonLook = lookEcf(observer, moonEcf);
    const sunLook  = lookEcf(observer, sunEcf);
    if (!moonLook || !sunLook) return { illum: 0.5, ang: 90 };

    const cosAngle =
      Math.sin(moonLook.el * DEG) * Math.sin(sunLook.el * DEG) +
      Math.cos(moonLook.el * DEG) * Math.cos(sunLook.el * DEG) *
      Math.cos((moonLook.az - sunLook.az) * DEG);

    const angularDistance = Math.acos(clamp(cosAngle, -1, 1)) * RAD;
    return {
      illum: (1 + Math.cos(angularDistance * DEG)) / 2,
      ang: angularDistance
    };
  }

  function nightInfo(date) {
    const sub = sunSubPoint(date);
    return { sunLat: sub.lat, sunLon: sub.lon };
  }

  function terminatorLatitudeAt(lon, sunLat, sunLon) {
    const dLon = (lon - sunLon) * DEG;
    return Math.atan2(
      -Math.cos(sunLat * DEG) * Math.cos(dLon),
      Math.sin(sunLat * DEG)
    ) * RAD;
  }

  function terminatorRing(date) {
    const sub = sunSubPoint(date);
    const points = [];
    for (let dLon = -180; dLon <= 180.001; dLon += 3) {
      points.push([
        terminatorLatitudeAt(sub.lon + dLon, sub.lat, sub.lon),
        sub.lon + dLon
      ]);
    }
    return points;
  }

  /** Единичный вектор ENU по азимуту и высоте. */
  function enu(az, el) {
    const cosEl = Math.cos(el * DEG);
    return {
      E: cosEl * Math.sin(az * DEG),
      N: cosEl * Math.cos(az * DEG),
      U: Math.sin(el * DEG)
    };
  }

  function moonView(date, observer) {
    try {
      const moonEcf = moonEcef(date);
      const sunEcf  = sunEcef(date);

      const moonLook = lookEcf(observer, moonEcf.ecf);
      const sunLook  = lookEcf(observer, sunEcf);
      if (!moonLook || !sunLook) return null;

      const cosAngle =
        Math.sin(moonLook.el * DEG) * Math.sin(sunLook.el * DEG) +
        Math.cos(moonLook.el * DEG) * Math.cos(sunLook.el * DEG) *
        Math.cos((moonLook.az - sunLook.az) * DEG);

      const angularDistance = Math.acos(clamp(cosAngle, -1, 1));
      const illumination    = (1 + Math.cos(angularDistance)) / 2;
      const phaseAngle      = Math.PI - angularDistance;

      const pole   = starEnu(269.99, 66.54, date, observer);
      const sunDir = enu(sunLook.az, sunLook.el);

      const cosAz = Math.cos(moonLook.az * DEG);
      const sinAz = Math.sin(moonLook.az * DEG);
      const sinEl = Math.sin(moonLook.el * DEG);
      const cosEl = Math.cos(moonLook.el * DEG);

      const axisX = { E: cosAz, N: -sinAz, U: 0 };
      const axisY = { E: -sinEl * sinAz, N: -sinEl * cosAz, U: cosEl };

      const project = dir => ({
        x: dir.E * axisX.E + dir.N * axisX.N + dir.U * axisX.U,
        y: dir.E * axisY.E + dir.N * axisY.N + dir.U * axisY.U
      });

      const sunProj  = project(sunDir);
      const poleProj = project(pole);

      return {
        look: moonLook,
        radiusDeg: moonEcf.radiusDeg,
        distKm: moonEcf.distKm,
        illum: illumination,
        phaseAng: phaseAngle,
        sunRot: Math.atan2(-sunProj.y, sunProj.x),
        northRot: Math.atan2(poleProj.x, poleProj.y)
      };
    } catch (e) {
      return null;
    }
  }

  function starEnu(ra, dec, date, observer) {
    const lst = (satellite.gstime(date) * RAD + observer.lon) % 360;
    const altAz = starAltAz(ra, dec, lst, observer.lat);
    return enu(altAz.az, altAz.alt);
  }
  const STATE = {
    obs: {
      lat: 55.7522,
      lon: 37.6156,
      altKm: 0.15,
      latR: 55.7522 * DEG,
      lonR: 37.6156 * DEG
    },
    radius: 400,
    minEl: 0,
    hours: 24,
    selected: { iss: 1, css: 1, hst: 1 },
    passes: [],
    filter: 'all',
    activePass: null,
    transits: { moon: [], sun: [] },
    playing: false,
    speed: 20,
    skyT: Date.now(),
    followLive: true,
    liveSat: 'iss',
    follow: false,
    magLim: 6.0,
    sky: {
      cons: true,
      mw: true,
      planets: true,
      names: true,
      grid: false,
      deep: true,
      cnames: false
    },
    cuSpeed: 1
  };

  function isSelected(key) {
    return !!STATE.selected[key];
  }

  function selectedKeys() {
    return Object.keys(STATE.selected);
  }

  function syncObserver() {
    STATE.obs.lat = parseFloat($('#lat').value) || 0;
    STATE.obs.lon = parseFloat($('#lon').value) || 0;
    STATE.obs.altKm = (parseFloat($('#alt').value) || 0) / 1000;
    STATE.obs.latR = STATE.obs.lat * DEG;
    STATE.obs.lonR = STATE.obs.lon * DEG;

    const locText = $('#locTxt');
    if (locText) {
      locText.textContent = STATE.obs.lat.toFixed(3) + '°, ' + STATE.obs.lon.toFixed(3) + '°';
    }

    skyCache.key = null;

    try {
      localStorage.setItem('orbita_loc', JSON.stringify({
        lat: STATE.obs.lat,
        lon: STATE.obs.lon,
        alt: $('#alt').value
      }));
    } catch (e) {}
  }

  const PRESETS = [
    ['Москва', 55.7522, 37.6156],
    ['С.-Петербург', 59.9391, 30.3158],
    ['Новосибирск', 55.0084, 82.9357],
    ['Екатеринбург', 56.8389, 60.6057],
    ['Казань', 55.7963, 49.1088],
    ['Сочи', 43.6028, 39.7342],
    ['Владивосток', 43.1155, 131.8855],
    ['Мурманск', 68.9692, 33.0921],
    ['Алматы', 43.238, 76.8829],
    ['Минск', 53.9006, 27.559],
    ['Калининград', 54.7104, 20.4522],
    ['Байконур', 45.9647, 63.3052]
  ];

  try {
    const saved = JSON.parse(localStorage.getItem('orbita_loc') || 'null');
    if (saved) {
      $('#lat').value = saved.lat;
      $('#lon').value = saved.lon;
      if (saved.alt != null) $('#alt').value = saved.alt;
    }
  } catch (e) {}

  try {
    $('#ymKey').value = localStorage.getItem('orbita_ymkey') || '';
  } catch (e) {}

  const presetsEl = $('#presets');
  if (presetsEl) {
    presetsEl.innerHTML = PRESETS.map((p, i) =>
      '<span class="chip' + (i === 0 ? ' on' : '') + '" data-i="' + i + '">' + p[0] + '</span>'
    ).join('');
  }

  const scene = {
    tracks: [],
    circles: [],
    markers: [],
    night: null,
    rev: 0
  };

  function bumpRev() {
    scene.rev++;
  }

  /* Базовые контуры береговых линий: объявлены через let для возможности обновления */
  let COAST = [
    "-168,66 -160,71 -140,70 -125,70 -110,68 -95,68 -85,70 -75,68 -65,60 -55,52 -65,45 -70,42 -75,35 -81,26 -84,30 -90,29 -97,26 -105,22 -114,30 -120,34 -124,42 -124,49 -132,55 -145,60 -155,58 -165,62",
    "-81,-4 -78,2 -72,11 -62,10 -52,5 -44,-3 -38,-6 -35,-9 -39,-15 -45,-23 -48,-28 -53,-34 -58,-38 -62,-42 -65,-47 -68,-52 -72,-54 -74,-48 -73,-42 -71,-33 -70,-22 -72,-15 -77,-8",
    "-45,60 -42,64 -38,68 -30,70 -22,72 -20,76 -25,80 -35,83 -50,82 -58,78 -55,72 -50,66",
    "-17,15 -16,20 -10,26 0,32 10,34 20,32 30,31 34,28 38,22 43,12 51,12 48,5 42,-2 40,-10 35,-18 32,-26 28,-33 20,-35 18,-30 14,-22 12,-12 9,-2 9,4 3,6 -5,5 -10,6 -14,10",
    "-10,36 -9,43 -2,48 2,51 8,54 10,58 5,62 12,66 20,70 30,70 40,68 50,70 60,72 70,73 80,74 95,78 105,77 115,73 130,72 140,72 150,70 160,69 170,68 179,66 179,62 172,60 163,58 156,52 147,45 142,46 135,44 130,42 127,38 122,37 120,32 114,22 108,20 105,10 100,6 95,15 90,22 80,15 77,8 72,20 68,24 60,25 56,26 50,28 48,30 43,37 36,36 28,40 24,38 20,40 15,42 12,44 8,44 3,42 -3,36",
    "114,-22 113,-26 115,-32 119,-34 125,-32 131,-31 136,-35 140,-38 146,-39 150,-37 153,-31 152,-25 146,-19 142,-11 136,-12 130,-12 126,-14 122,-17 118,-20",
    "-180,-72 -150,-76 -120,-74 -90,-72 -60,-64 -30,-70 0,-70 30,-68 60,-67 90,-66 120,-67 150,-72 180,-76",
    "-18,65 -14,66 -15,64 -20,63 -22,64",
    "130,32 135,34 140,36 142,42 145,44 141,41 138,35 132,33",
    "44,-25 50,-15 50,-20 47,-25",
    "166,-46 171,-44 174,-41 178,-38 174,-37 172,-40 168,-44",
    "95,5 100,0 105,-6 110,-8 115,-8 120,-9 125,-9 130,-3 135,-4 140,-8 130,-8 120,-10 110,-8 105,-7 98,-2"
  ].map(ring => ring.split(' ').map(pair => {
    const parts = pair.split(',');
    return [+parts[0], +parts[1]];
  }));

  function VecMap(host) {
    if (!host) return null;

    const self = {
      host,
      cv: null,
      ctx: null,
      mk: null,
      zoom: 3.2,
      center: { lat: 30, lon: 20 },
      drag: null,
      moved: false,
      pinch: 0,
      onClick: null,
      w: 0,
      h: 0,
      _q: 0,
      scene
    };

    self.cv = document.createElement('canvas');
    host.appendChild(self.cv);

    self.mk = document.createElement('div');
    self.mk.style.cssText = 'position:absolute;inset:0;pointer-events:none';
    host.appendChild(self.mk);

    self.ctx = self.cv.getContext('2d');
    const cv = self.cv;

    /* ---------- управление указателем ---------- */

    cv.addEventListener('pointerdown', e => {
      try { cv.setPointerCapture(e.pointerId); } catch (x) {}
      self.drag = { x: e.clientX, y: e.clientY, lon: self.center.lon, lat: self.center.lat };
      self.moved = false;
    });

    cv.addEventListener('pointermove', e => {
      if (!self.drag) return;

      const dx = e.clientX - self.drag.x;
      const dy = e.clientY - self.drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) self.moved = true;

      const scale = self.scale();
      self.center.lon = self.drag.lon - (dx / scale) * RAD;
      self.center.lat = self.invMercY(self.mercY(self.drag.lat) + dy / scale);
      self.center.lon = ((self.center.lon + 540) % 360) - 180;
      self.queue();
    });

    cv.addEventListener('pointerup', e => {
      const drag = self.drag;
      self.drag = null;

      if (drag && !self.moved && self.onClick) {
        const rect = cv.getBoundingClientRect();
        self.onClick(self.unproject(e.clientX - rect.left, e.clientY - rect.top));
      }
    });

    cv.addEventListener('pointercancel', () => { self.drag = null; });

    cv.addEventListener('wheel', e => {
      e.preventDefault();
      self.zoom = clamp(self.zoom - (e.deltaY > 0 ? 0.45 : -0.45), 1, 9);
      self.queue();
    }, { passive: false });

    cv.addEventListener('touchstart', e => {
      if (e.touches.length === 2) {
        self.pinch = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
      }
    }, { passive: true });

    cv.addEventListener('touchmove', e => {
      if (e.touches.length === 2 && self.pinch) {
        const dist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        self.zoom = clamp(self.zoom + (dist - self.pinch) / 140, 1, 9);
        self.pinch = dist;
        self.queue();
        e.preventDefault();
      }
    }, { passive: false });

    cv.addEventListener('touchend', () => { self.pinch = 0; });

    /* ---------- проекция Меркатора ---------- */

    self.scale = function () {
      return 256 * Math.pow(2, self.zoom) / (2 * Math.PI);
    };

    self.mercY = function (lat) {
      return Math.log(Math.tan(Math.PI / 4 + clamp(lat, -85.05, 85.05) * DEG / 2));
    };

    self.invMercY = function (y) {
      return (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * RAD;
    };

    self.project = function (lat, lon) {
      const scale = self.scale();
      let dLon = lon - self.center.lon;
      if (dLon > 180) dLon -= 360;
      if (dLon < -180) dLon += 360;
      return [
        dLon * DEG * scale + self.w / 2,
        (self.mercY(self.center.lat) - self.mercY(lat)) * scale + self.h / 2
      ];
    };

    self.unproject = function (x, y) {
      const scale = self.scale();
      return {
        lat: self.invMercY(self.mercY(self.center.lat) - (y - self.h / 2) / scale),
        lon: ((self.center.lon + (x - self.w / 2) / scale * RAD + 540) % 360) - 180
      };
    };

    self.queue = function () {
      if (self._q) return;
      self._q = requestAnimationFrame(() => {
        self._q = 0;
        self.draw();
      });
    };

    self.resize = function () {
      const rect = host.getBoundingClientRect();
      if (!rect.width || !rect.height) return;

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      self.w = rect.width;
      self.h = rect.height;
      self.cv.width = Math.max(10, Math.round(rect.width * dpr));
      self.cv.height = Math.max(10, Math.round(rect.height * dpr));
      self.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      self.draw();
    };

    self.view = function (lat, lon, zoom) {
      if (lat != null) self.center.lat = clamp(lat, -85, 85);
      if (lon != null) self.center.lon = ((lon + 540) % 360) - 180;
      if (zoom != null) self.zoom = zoom;
      self.queue();
    };

    self.fit = function (points) {
      if (!points || !points.length) return;

      let minLat = 90, maxLat = -90, minLon = 1e9, maxLon = -1e9;

      points.forEach(p => {
        if (p[0] < minLat) minLat = p[0];
        if (p[0] > maxLat) maxLat = p[0];

        let lon = p[1];
        if (lon < self.center.lon - 180) lon += 360;
        if (lon > self.center.lon + 180) lon -= 360;
        if (lon < minLon) minLon = lon;
        if (lon > maxLon) maxLon = lon;
      });

      self.center.lat = clamp((minLat + maxLat) / 2, -85, 85);
      self.center.lon = (((minLon + maxLon) / 2 + 540) % 360) - 180;

      self.zoom = clamp(
        Math.min(
          Math.log2(360 / Math.max(maxLon - minLon, 0.5)),
          Math.log2(180 / Math.max(maxLat - minLat, 0.5))
        ) - 0.3,
        1, 9
      );

      self.queue();
    };

    self.zoomBy = function (delta) {
      self.zoom = clamp(self.zoom + delta, 1, 9);
      self.queue();
    };

    self.draw = function () {
      try {
        vecDraw(self, self.scene || scene);
      } catch (e) {}
    };

    self.resize();
    return self;
  }

  function wrapDeg(d) {
    d = (d + 180) % 360;
    if (d < 0) d += 360;
    return d - 180;
  }

  function vecRing(vm, ring, latI, lonI) {
    const s = vm.scale() * DEG;
    const xs = [], ys = [];
    let mn = 1e9, mx = -1e9, deg = 0, prev = 0, latSum = 0, x0 = 0;

    for (let j = 0; j < ring.length; j++) {
      const lat = +ring[j][latI];
      const lon = +ring[j][lonI];
      if (!j) x0 = vm.project(lat, lon)[0];
      else deg += wrapDeg(lon - prev);
      prev = lon;
      const x = x0 + deg * s;
      xs.push(x);
      ys.push(vm.project(lat, 0)[1]);
      latSum += lat;
      if (x < mn) mn = x;
      if (x > mx) mx = x;
    }
    const net = ring.length ? deg + wrapDeg(+ring[0][lonI] - prev) : 0;
    return { xs, ys, mn, mx, wrap: Math.abs(net) > 180, south: latSum < 0 };
  }

  function vecPoly(vm, ring, latI, lonI, fill, stroke, lw, dash) {
    const r = vecRing(vm, ring, latI, lonI);
    const n = r.xs.length;
    if (n < 2) return;

    const c = vm.ctx;
    const ww = 2 * Math.PI * vm.scale();
    const py = r.wrap ? vm.project(r.south ? -90 : 90, 0)[1] : 0;
    const k0 = Math.ceil(-r.mx / ww);
    const k1 = Math.floor((vm.w - r.mn) / ww);

    for (let k = k0; k <= k1; k++) {
      const o = k * ww;
      c.beginPath();
      c.moveTo(r.xs[0] + o, r.ys[0]);
      for (let j = 1; j < n; j++) c.lineTo(r.xs[j] + o, r.ys[j]);
      if (r.wrap) {
        c.lineTo(r.xs[n - 1] + o, py);
        c.lineTo(r.xs[0] + o, py);
      }
      c.closePath();

      if (fill) {
        c.fillStyle = fill;
        c.fill();
      }
      if (stroke) {
        if (r.wrap) {
          c.beginPath();
          c.moveTo(r.xs[0] + o, r.ys[0]);
          for (let j = 1; j < n; j++) c.lineTo(r.xs[j] + o, r.ys[j]);
        }
        c.strokeStyle = stroke;
        c.lineWidth = lw || 1;
        c.setLineDash(dash || []);
        c.stroke();
        c.setLineDash([]);
      }
    }
  }

  /* ---------- отрисовка векторной карты ---------- */

  function vecDraw(vm, sc) {
    if (!vm || !vm.w || !vm.ctx) return;

    const c = vm.ctx;
    const W = vm.w;
    const H = vm.h;
    let i, p, q;

    c.clearRect(0, 0, W, H);

    const background = c.createLinearGradient(0, 0, 0, H);
    background.addColorStop(0, '#071426');
    background.addColorStop(1, '#04101d');
    c.fillStyle = background;
    c.fillRect(0, 0, W, H);

    /* --- ночная область --- */
    if (sc && sc.night) {
      c.beginPath();
      let first = true;

      for (let x = -6; x <= W + 6; x += 6) {
        const geo = vm.unproject(x, 0);
        const lon = geo.lon;
        const y = vm.project(
          terminatorLatitudeAt(lon, sc.night.sunLat, sc.night.sunLon),
          lon
        )[1];

        if (first) { c.moveTo(x, y); first = false; }
        else c.lineTo(x, y);
      }

      const belowTerminator = sc.night.sunLat > 0;
      c.lineTo(W + 6, belowTerminator ? H + 6 : -6);
      c.lineTo(-6, belowTerminator ? H + 6 : -6);
      c.closePath();

      c.fillStyle = 'rgba(2,6,16,.62)';
      c.fill();
      c.strokeStyle = 'rgba(140,200,255,.35)';
      c.lineWidth = 1;
      c.stroke();
    }

    /* --- координатная сетка --- */
    c.strokeStyle = 'rgba(120,175,255,.09)';
    c.lineWidth = 1;

    for (let lon = -180; lon <= 180; lon += 15) {
      c.beginPath();
      for (let lat = -84; lat <= 84; lat += 4) {
        p = vm.project(lat, lon);
        lat === -84 ? c.moveTo(p[0], p[1]) : c.lineTo(p[0], p[1]);
      }
      c.stroke();
    }

    for (let lat = -75; lat <= 75; lat += 15) {
      c.beginPath();
      for (let lon = -180; lon <= 180; lon += 4) {
        p = vm.project(lat, lon);
        lon === -180 ? c.moveTo(p[0], p[1]) : c.lineTo(p[0], p[1]);
      }
      c.stroke();
    }

    /* --- контуры береговой линии --- */
    for (i = 0; i < COAST.length; i++) {
      vecPoly(vm, COAST[i], 1, 0, 'rgba(28,48,72,.72)', 'rgba(120,200,255,.42)', 1);
    }

    if (!sc) return;

    /* --- круги (зоны видимости, радиус наблюдателя) --- */
    (sc.circles || []).forEach(circle => {
      const pts = [];
      for (let bearing = 0; bearing <= 360; bearing += 3) {
        pts.push(destinationPoint(circle.lat, circle.lon, bearing, circle.rKm));
      }
      vecPoly(
        vm, pts, 0, 1,
        circle.fill || 'rgba(56,232,255,.06)',
        circle.color || '#38e8ff',
        circle.width || 1.4,
        circle.dash
      );
    });

    /* --- треки --- */
    (sc.tracks || []).forEach(track => {
      c.beginPath();
      let pen = false;

      for (let k = 0; k < track.pts.length; k++) {
        const current = vm.project(track.pts[k][0], track.pts[k][1]);

        if (k) {
          const previous = vm.project(track.pts[k - 1][0], track.pts[k - 1][1]);
          if (Math.abs(previous[0] - current[0]) > vm.w / 2) {
            c.stroke();
            c.beginPath();
            pen = false;
          }
        }

        if (pen) c.lineTo(current[0], current[1]);
        else { c.moveTo(current[0], current[1]); pen = true; }
      }

      c.strokeStyle = track.color;
      c.lineWidth = track.width || 2;
      c.globalAlpha = (track.opacity == null ? 1 : track.opacity);
      c.setLineDash(track.dash || []);
      c.lineCap = 'round';
      c.stroke();
      c.setLineDash([]);
      c.globalAlpha = 1;
    });

    /* --- маркеры --- */
    if (vm.mk) vm.mk.innerHTML = '';

    (sc.markers || []).forEach(marker => {
      const projected = vm.project(marker.lat, marker.lon);
      if (projected[0] < -90 || projected[0] > vm.w + 90) return;
      if (projected[1] < -70 || projected[1] > vm.h + 70) return;

      const el = document.createElement('div');
      el.className = 'mk ' + marker.cls;
      el.style.left = projected[0] + 'px';
      el.style.top = projected[1] + 'px';
      if (marker.color) el.style.setProperty('--c', marker.color);
      el.innerHTML = marker.html || '';
      if (marker.title) el.title = marker.title;
      vm.mk.appendChild(el);
    });
  }

  const YM_BOOTSTRAP = {
    _promise: null,

    boot(key) {
      const self = this;
      if (window.ymaps) return this.ready();
      if (this._promise) return this._promise;

      this._promise = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('таймаут загрузки API')), 7000);

        window.__ymReady = () => {
          clearTimeout(timer);
          resolve();
        };

        const script = document.createElement('script');
        script.async = true;
        script.src = 'https://api-maps.yandex.ru/2.1/?lang=ru_RU&onload=__ymReady' +
                     (key ? '&apikey=' + encodeURIComponent(key) : '');
        script.onerror = () => {
          clearTimeout(timer);
          reject(new Error('скрипт API не загрузился'));
        };
        document.head.appendChild(script);
      }).then(
        () => { self._promise = null; return self.ready(); },
        error => { self._promise = null; throw error; }
      );

      return this._promise;
    },

    ready() {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('ymaps.ready: таймаут')), 7000);
        try {
          window.ymaps.ready(
            () => { clearTimeout(timer); resolve(); },
            () => { clearTimeout(timer); reject(new Error('ymaps.ready error')); }
          );
        } catch (e) {
          clearTimeout(timer);
          reject(e);
        }
      });
    }
  };

  let YM_DARK = true;

  function YmLayer(el) {
    return {
      el,
      ok: false,
      map: null,
      staticCollection: null,
      markerCollection: null,
      markers: [],
      rev: -1,
      onClick: null,

      init(center, zoom) {
        if (!this.el) return;
        if (this.ok && this.map) {
          try { this.map.container.fitToViewport(); } catch (e) {}
          return;
        }

        const self = this;
        this.el.innerHTML = '';
        this.el.style.display = 'block';

        this.map = new ymaps.Map(this.el, {
          center,
          zoom: zoom || 4,
          controls: ['zoomControl', 'typeSelector', 'fullscreenControl'],
          behaviors: ['drag', 'dblClickZoom', 'multiTouch']
        }, { suppressMapOpenBlock: true });

        this.staticCollection = new ymaps.GeoObjectCollection(null, { strokeWidth: 2 });
        this.markerCollection = new ymaps.GeoObjectCollection();

        this.map.geoObjects.add(this.staticCollection);
        this.map.geoObjects.add(this.markerCollection);

        this.map.events.add('click', e => {
          if (self.onClick) {
            const coords = e.get('coords');
            self.onClick({ lat: coords[0], lon: coords[1] });
          }
        });

        this.applyDark();
        this.rev = -1;
        this.markers = [];
        this.ok = true;
      },

      applyDark() {
        if (this.el) this.el.classList.toggle('dark', YM_DARK);
      },

      view(lat, lon, zoom) {
        if (!this.ok) return;
        try {
          this.map.setCenter([lat, lon], zoom || this.map.getZoom(), { duration: 300 });
        } catch (e) {}
      },

      fit(points) {
        if (!this.ok || !points || !points.length) return;

        let minLat = 90, maxLat = -90, minLon = 1e9, maxLon = -1e9;

        points.forEach(p => {
          minLat = Math.min(minLat, p[0]);
          maxLat = Math.max(maxLat, p[0]);
          minLon = Math.min(minLon, p[1]);
          maxLon = Math.max(maxLon, p[1]);
        });

        try {
          this.map.setBounds([[minLat, minLon], [maxLat, maxLon]], {
            checkZoomRange: true,
            duration: 400
          });
        } catch (e) {}
      },

      zoomBy(delta) {
        if (!this.ok) return;
        try { this.map.setZoom(this.map.getZoom() + delta); } catch (e) {}
      },

      invalidate() {
        if (!this.ok) return;
        try { this.map.container.fitToViewport(); } catch (e) {}
        this.rev = -1;
      },

      preset(marker) {
        if (marker.cls.indexOf('mk-obs') >= 0) return 'islands#blueCircleDot';
        if (marker.cls.indexOf('mk-sat') >= 0) return 'islands#redCircleDot';
        if (marker.cls.indexOf('mk-axis') >= 0) return 'islands#orangeDiamond';
        return 'islands#grayCircleDot';
      },

      render(sc) {
        if (!this.ok || !this.map) return;

        const self = this;

        if (this.rev !== sc.rev) {
          this.staticCollection.removeAll();

          if (sc.night) {
            const ring = terminatorRing(new Date()).map(p => [p[0], p[1]]);
            const extra = sc.night.sunLat > 0
              ? [[-89, 180], [-89, -180]]
              : [[89, 180], [89, -180]];

            try {
              this.staticCollection.add(new ymaps.Polygon([ring.concat(extra)], {}, {
                fillColor: 'rgba(2,6,16,.6)',
                strokeWidth: 1,
                strokeColor: '#8cc8ff',
                strokeOpacity: 0.35,
                interactivityModel: 'default#transparent'
              }));
            } catch (e) {}
          }

          (sc.tracks || []).forEach(track => {
            splitTrack(track.pts).forEach(segment => {
              try {
                self.staticCollection.add(new ymaps.Polyline(segment, {}, {
                  strokeColor: track.color,
                  strokeWidth: track.width || 2,
                  strokeOpacity: (track.opacity == null ? 1 : track.opacity),
                  strokeStyle: (track.dash && track.dash.length) ? 'dash' : 'solid'
                }));
              } catch (e) {}
            });
          });

          (sc.circles || []).forEach(circle => {
            try {
              self.staticCollection.add(new ymaps.Circle(
                [[circle.lat, circle.lon], circle.rKm * 1000],
                { hintContent: circle.title || '' },
                {
                  strokeColor: circle.color || '#38E8FF',
                  strokeWidth: circle.width || 1.4,
                  strokeOpacity: 0.9,
                  strokeStyle: (circle.dash && circle.dash.length) ? 'dash' : 'solid',
                  fillColor: circle.fill || 'rgba(56,232,255,.06)',
                  fillOpacity: 1,
                  interactivityModel: 'default#transparent'
                }
              ));
            } catch (e) {}
          });

          this.rev = sc.rev;
          this.markers = [];
          this.markerCollection.removeAll();
        }

        const markers = sc.markers || [];

        if (this.markers.length !== markers.length) {
          this.markerCollection.removeAll();
          this.markers = [];

          markers.forEach(marker => {
            try {
              const placemark = new ymaps.Placemark(
                [marker.lat, marker.lon],
                { hintContent: marker.title || '', balloonContentHeader: marker.title || '' },
                { preset: self.preset(marker) }
              );
              self.markers.push(placemark);
              self.markerCollection.add(placemark);
            } catch (e) {}
          });
        } else {
          markers.forEach((marker, i) => {
            try { self.markers[i].geometry.setCoordinates([marker.lat, marker.lon]); } catch (e) {}
          });
        }
      }
    };
  }

  let VM = null;
  let YM_MAIN = null;
  let T_VEC = null;
  let T_YM = null;

  const MAP = {
    engine: 'vec',
    _ymPromise: null,

    init() {
      VM = VecMap($('#vmap'));
      YM_MAIN = YmLayer($('#ymap'));
      T_YM = YmLayer($('#tmapYm'));
      this.syncChips();
    },

    syncChips() {
      $$('#engChips .chip').forEach(chip => {
        chip.classList.toggle('on', chip.dataset.eng === MAP.engine);
      });
      $$('#trEngChips .chip').forEach(chip => {
        chip.classList.toggle('on', chip.dataset.eng === MAP.engine);
      });

      const el = $('#mapEng');
      if (el) el.textContent = MAP.engine === 'ymaps' ? 'Яндекс' : 'вектор';
    },

    toVec(silent) {
      this.engine = 'vec';

      const ymap = $('#ymap');
      const vmap = $('#vmap');
      const tmapYm = $('#tmapYm');
      const tmapVec = $('#tmapVec');

      if (ymap) ymap.style.display = 'none';
      if (vmap) vmap.style.display = 'block';
      if (tmapYm) tmapYm.style.display = 'none';
      if (tmapVec) tmapVec.style.display = 'block';

      this.syncChips();
      if (VM) VM.resize();
      if (T_VEC) T_VEC.resize();

      const note = $('#mapNote');
      if (note) note.innerHTML = 'Векторный движок: не зависит от сети, работает офлайн.';

      renderScene();
      renderTransitMap();

      if (!silent) toast('Векторная карта (офлайн-движок)');
      return false;
    },

    toYm(force) {
      const self = this;

      if (YM_MAIN && YM_MAIN.ok && T_YM && T_YM.ok && !force) {
        return Promise.resolve(this._showYm());
      }
      if (this._ymPromise && !force) return this._ymPromise;

      const note = $('#mapNote');
      if (note) note.innerHTML = '<span style="color:var(--cy)">Подключение Яндекс.Карт…</span>';

      this._ymPromise = YM_BOOTSTRAP
        .boot($('#ymKey') ? $('#ymKey').value.trim() : '')
        .then(() => {
          YM_MAIN.init([STATE.obs.lat, STATE.obs.lon], 4);
          T_YM.init([STATE.obs.lat, STATE.obs.lon], 3);
          self._ymPromise = null;
          return self._showYm();
        })
        .catch(error => {
          self._ymPromise = null;
          self.toVec(true);

          if (note) {
            note.innerHTML = '<b style="color:var(--am)">Яндекс.Карты недоступны</b> (' +
              (error && error.message || error) +
              '). Включён векторный движок. Укажите API-ключ и нажмите «Подключить» ещё раз.';
          }

          toast('Яндекс.Карты: ' + (error && error.message || error) +
                ' — работаем на векторной карте', 'err');
          return false;
        })
        .then(result => { self._ymPromise = null; return result; });

      return this._ymPromise;
    },

    _showYm() {
      this.engine = 'ymaps';

      const vmap = $('#vmap');
      const ymap = $('#ymap');
      const tmapVec = $('#tmapVec');
      const tmapYm = $('#tmapYm');

      if (vmap) vmap.style.display = 'none';
      if (ymap) ymap.style.display = 'block';
      if (tmapVec) tmapVec.style.display = 'none';
      if (tmapYm) tmapYm.style.display = 'block';

      this.syncChips();

      const note = $('#mapNote');
      if (note) {
        note.innerHTML = '<b style="color:var(--gr)">Яндекс.Карты активны</b> на обеих картах. ' +
          'Статика перерисовывается только при изменении сцены, маркеры — по координатам.';
      }

      setTimeout(() => {
        try { YM_MAIN.invalidate(); T_YM.invalidate(); } catch (e) {}
        try {
          YM_MAIN.view(STATE.obs.lat, STATE.obs.lon);
          T_YM.view(STATE.obs.lat, STATE.obs.lon, 3);
        } catch (e) {}
        renderScene();
        renderTransitMap();
      }, 120);

      toast('Яндекс.Карты подключены (основная карта и карта транзитов)', 'ok');
      return true;
    },

    setClick(callback) {
      if (VM) VM.onClick = callback;
      if (YM_MAIN) YM_MAIN.onClick = callback;
    },

    view(lat, lon, zoom) {
      if (this.engine === 'ymaps' && YM_MAIN.ok) YM_MAIN.view(lat, lon, zoom);
      else if (VM) VM.view(lat, lon, zoom || 3.6);
    },

    fit(points) {
      if (this.engine === 'ymaps' && YM_MAIN.ok) YM_MAIN.fit(points);
      else if (VM) VM.fit(points);
    },

    zoomBy(delta) {
      if (this.engine === 'ymaps' && YM_MAIN.ok) YM_MAIN.zoomBy(delta);
      else if (VM) VM.zoomBy(delta);
    },

    invalidate() {
      if (this.engine === 'ymaps' && YM_MAIN.ok) {
        YM_MAIN.invalidate();
        YM_MAIN.render(scene);
      } else if (VM) {
        VM.resize();
        VM.draw();
      }
    },

    render() {
      try {
        if (this.engine === 'ymaps' && YM_MAIN.ok) YM_MAIN.render(scene);
        else if (VM) VM.draw();
      } catch (e) {}
    }
  };

  /* ---------- карта транзитов ---------- */

  const TMAP = {
    scene: null,

    init() {
      if (!T_VEC) T_VEC = VecMap($('#tmapVec'));
      if (T_VEC) {
        T_VEC.view(25, 10, 2);
        T_VEC.scene = { tracks: [], circles: [], markers: [], night: null, rev: 0 };
      }
    },

    setScene(sc) {
      this.scene = sc;

      if (MAP.engine === 'ymaps' && T_YM && T_YM.ok) {
        T_YM.render(sc);
      } else if (T_VEC) {
        T_VEC.scene = sc;
        T_VEC.draw();
      }
    },

    fit(points) {
      if (MAP.engine === 'ymaps' && T_YM && T_YM.ok) T_YM.fit(points);
      else if (T_VEC) T_VEC.fit(points);
    },

    view(lat, lon, zoom) {
      if (MAP.engine === 'ymaps' && T_YM && T_YM.ok) T_YM.view(lat, lon, zoom);
      else if (T_VEC) T_VEC.view(lat, lon, zoom);
    },

    draw() {
      if (this.scene) this.setScene(this.scene);
    }
  };
  /* Опорный набор ярких звёзд: id, прямое восхождение, склонение, блеск, B−V. */
  const STARDATA =
    "aOri 88.7929 7.4071 0.50 1.85|bOri 78.6345 -8.2016 0.13 -0.03|gOri 81.2828 6.3497 1.64 -0.22|" +
    "dOri 83.0016 -0.2991 2.23 -0.22|eOri 84.0534 -1.2019 1.69 -0.18|zOri 85.1897 -1.9426 1.77 -0.20|" +
    "kOri 86.9391 -9.6696 2.09 -0.17|lOri 83.7845 9.9342 3.39 -0.16|iOri 83.8583 -5.9099 2.77 -0.24|" +
    "sOri 84.6865 -2.6000 3.80 -0.17|hOri 81.1192 -2.3970 3.35 -0.17|tOri 79.4013 -6.8444 3.59 -0.11|" +
    "mOri 90.5958 9.6473 4.12 0.17|nOri 91.8930 14.7685 4.42 -0.16|xOri 91.8818 14.2088 4.45 0.94|" +
    "c1Ori 88.5959 20.2762 4.39 0.59|c2Ori 89.7676 19.7497 4.64 0.28|" +
    "p1Ori 73.7237 10.1509 4.64 0.07|p2Ori 72.6530 8.9002 4.35 0.06|p3Ori 72.4600 6.9613 3.19 0.45|" +
    "p4Ori 72.8015 5.6050 3.68 -0.16|p5Ori 73.5629 2.4406 3.71 -0.18|p6Ori 74.0930 1.7140 4.47 0.51|" +
    "th1Ori 83.8186 -5.3873 5.13 -0.10|th2Ori 83.8454 -5.4160 5.02 -0.09|" +
    "f1Ori 83.7612 9.4899 4.39 -0.16|f2Ori 84.2266 9.2907 4.09 0.95|wOri 84.7964 4.1216 4.59 -0.10|" +
    "aCMa 101.2875 -16.7161 -1.46 0.01|bCMa 95.6749 -17.9559 1.98 -0.24|gCMa 105.7561 -15.6333 4.11 -0.11|" +
    "dCMa 107.0979 -26.3932 1.83 0.67|eCMa 104.6565 -28.9721 1.50 -0.21|zCMa 95.0783 -30.0634 3.02 -0.08|" +
    "hCMa 111.0238 -29.3031 2.45 -0.08|o2CMa 105.9395 -23.8333 3.02 -0.08|sCMa 105.4298 -27.9348 3.47 1.73|" +
    "iCMa 104.0343 -17.0543 4.36 -0.21|thCMa 103.5475 -12.0386 4.08 1.42|mCMa 103.3283 -14.0416 5.00 0.55|" +
    "aCMi 114.8255 5.2250 0.34 0.42|bCMi 111.7877 8.2893 2.89 -0.09|gCMi 112.0417 8.9250 4.33 1.03|" +
    "aGem 113.6494 31.8883 1.58 0.03|bGem 116.3289 28.0262 1.14 1.00|gGem 99.4279 16.3993 1.93 0.00|" +
    "dGem 110.0307 21.9823 3.53 0.34|eGem 100.9830 25.1311 2.98 1.40|mGem 95.7401 22.5136 2.87 1.64|" +
    "hGem 93.7196 22.5068 3.28 1.60|zGem 106.0272 20.5703 3.79 0.79|lGem 107.7849 16.5404 3.58 0.11|" +
    "kGem 116.1119 24.3981 3.57 0.93|xGem 101.3224 12.8956 3.35 0.43|thGem 103.1972 33.9613 3.60 0.10|" +
    "tGem 109.5230 30.2450 4.42 1.26|iGem 111.4316 27.7981 3.79 1.03|uGem 113.9806 26.8957 4.06 1.54|" +
    "nGem 97.2400 20.2121 4.13 -0.11|" +
    "aTau 68.9802 16.5093 0.85 1.54|bTau 81.5729 28.6075 1.65 -0.13|zTau 84.4111 21.1425 3.00 -0.19|" +
    "gTau 64.9483 15.6276 3.65 0.99|d1Tau 65.7333 17.5425 3.76 0.98|eTau 67.1542 19.1804 3.53 1.01|" +
    "th2Tau 67.1656 15.8709 3.40 0.18|lTau 60.1701 12.4903 3.47 -0.12|nTau 60.7890 5.9893 3.91 0.03|" +
    "xTau 51.7923 9.7327 3.73 0.98|oTau 51.2038 9.0281 3.61 0.89|mTau 63.8830 8.8922 4.29 -0.11|" +
    "hTau 56.8712 24.1051 2.87 -0.09|ple17 56.2189 24.1133 3.70 -0.11|ple19 56.3021 24.4672 4.30 -0.11|" +
    "ple20 56.4567 24.3677 3.87 -0.07|ple23 56.5816 23.9484 4.18 -0.06|ple27 57.2906 24.0534 3.63 -0.09|" +
    "ple28 57.2967 24.1367 5.09 -0.08|ple16 56.2009 24.2894 5.45 -0.05|" +
    "aAur 79.1723 45.9980 0.08 0.80|bAur 89.8822 44.9474 1.90 0.08|thAur 89.9303 37.2126 2.62 -0.08|" +
    "iAur 74.2484 33.1661 2.69 1.53|eAur 75.4922 43.8233 2.99 0.54|zAur 75.6195 41.0758 3.75 1.22|" +
    "hAur 76.6287 41.2345 3.17 -0.18|dAur 89.8818 54.2847 3.72 1.00|" +
    "aLeo 152.0929 11.9672 1.35 -0.11|bLeo 177.2649 14.5720 2.14 0.09|gLeo 154.9931 19.8415 2.08 1.13|" +
    "dLeo 168.5271 20.5237 2.56 0.13|eLeo 146.4628 23.7743 2.98 0.81|zLeo 154.1726 23.4173 3.44 0.31|" +
    "hLeo 151.8331 16.7627 3.51 -0.03|thLeo 168.5600 15.4297 3.32 0.00|mLeo 148.1909 26.0069 3.88 1.22|" +
    "oLeo 145.2876 9.8923 3.52 0.51|lLeo 142.9300 22.9680 4.32 1.63|kLeo 141.1636 26.1824 4.47 1.23|" +
    "aVir 201.2983 -11.1614 0.98 -0.23|bVir 177.6738 1.7647 3.60 0.55|gVir 190.4151 -1.4494 2.74 0.36|" +
    "dVir 193.9009 3.3975 3.38 1.58|eVir 195.5442 10.9591 2.83 0.94|zVir 203.6733 -0.5959 3.38 0.11|" +
    "hVir 184.9765 -0.6668 3.89 0.02|thVir 197.4875 -5.5390 4.38 0.00|iVir 214.0036 -6.0005 4.07 0.51|" +
    "mVir 220.7651 -5.6580 3.87 0.38|tVir 210.4116 1.5443 4.23 0.10|v109Vir 221.2467 1.8929 3.72 0.00|" +
    "aBoo 213.9153 19.1824 -0.05 1.23|bBoo 225.4865 40.3906 3.49 0.97|gBoo 218.0194 38.3083 3.03 0.19|" +
    "dBoo 228.8754 33.3149 3.47 0.95|eBoo 221.2468 27.0742 2.37 0.97|zBoo 220.2871 13.7283 3.78 0.04|" +
    "hBoo 208.6711 18.3977 2.68 0.58|rBoo 217.9577 30.3714 3.57 1.30|thBoo 216.2992 51.8507 4.04 0.50|" +
    "kBoo 213.3706 51.7879 4.53 0.20|lBoo 214.0959 46.0883 4.18 0.00|mBoo 231.1226 37.3772 4.31 0.30|" +
    "aCrB 233.6720 26.7147 2.22 0.03|bCrB 231.9572 29.1057 3.66 0.28|gCrB 235.6857 26.2956 3.84 0.03|" +
    "dCrB 237.3985 26.0684 4.59 0.80|eCrB 239.3969 26.8779 4.14 1.23|thCrB 232.7324 31.3593 4.14 -0.13|" +
    "iCrB 240.3607 29.8511 4.98 0.05|" +
    "aHer 258.6619 14.3903 3.48 1.16|bHer 247.5550 21.4896 2.78 0.94|gHer 245.4801 19.1531 3.75 0.27|" +
    "dHer 258.7580 24.8392 3.12 0.08|eHer 255.0725 30.9263 3.92 0.02|zHer 250.3215 31.6027 2.81 0.65|" +
    "hHer 250.7240 38.9224 3.48 0.92|thHer 269.0633 37.2505 3.86 1.35|iHer 264.8662 46.0063 3.82 -0.18|" +
    "kHer 242.0189 17.0469 5.00 0.95|lHer 262.6846 26.1106 4.41 1.44|mHer 266.6147 27.7207 3.42 0.75|" +
    "xHer 269.4412 29.2479 3.70 0.94|oHer 271.8856 28.7625 3.84 0.03|pHer 258.7618 36.8092 3.16 1.44|" +
    "aOph 263.7336 12.5600 2.08 0.15|bOph 265.8682 4.5673 2.76 1.17|gOph 266.9732 2.7073 3.75 0.04|" +
    "dOph 243.5864 -3.6943 2.73 1.58|eOph 244.5803 -4.6926 3.24 0.96|zOph 249.2897 -10.5673 2.54 0.02|" +
    "hOph 257.5945 -15.7249 2.43 0.06|thOph 259.5972 -24.9995 3.27 -0.19|kOph 254.4171 9.3750 3.19 1.15|" +
    "lOph 247.7285 1.9839 3.82 0.02|nOph 269.7566 -9.7736 3.32 0.99|xOph 260.5024 -21.1067 4.39 0.34|" +
    "aSco 247.3519 -26.4320 1.06 1.83|bSco 241.3593 -19.8054 2.56 -0.07|dSco 240.0833 -22.6217 2.29 -0.12|" +
    "pSco 239.7130 -26.1140 2.89 -0.19|rSco 239.2211 -29.2140 3.87 -0.19|sSco 245.2971 -25.5928 2.88 0.13|" +
    "tSco 248.9706 -28.2160 2.82 -0.25|eSco 252.5407 -34.2932 2.29 1.14|mSco 252.9676 -38.0474 3.00 -0.20|" +
    "zSco 253.6457 -42.3610 3.62 1.37|hSco 258.0383 -43.2392 3.33 0.44|thSco 264.3297 -42.9978 1.86 0.40|" +
    "iSco 266.8962 -40.1270 2.99 0.51|kSco 265.6220 -39.0300 2.39 -0.17|lSco 263.4022 -37.1038 1.62 -0.22|" +
    "uSco 262.6910 -37.2958 2.70 -0.22|nSco 242.9989 -19.4606 4.00 -0.03|" +
    "gSgr 271.4521 -30.4241 2.98 1.00|dSgr 275.2485 -29.8281 2.70 1.38|eSgr 276.0430 -34.3846 1.85 -0.03|" +
    "lSgr 276.9927 -25.4217 2.81 1.04|fSgr 281.4141 -26.9908 3.17 -0.11|sSgr 283.8161 -26.2967 2.05 -0.22|" +
    "zSgr 285.6530 -29.8801 2.60 0.08|tSgr 286.7350 -27.6704 3.32 1.19|pSgr 287.4409 -21.0236 2.88 0.35|" +
    "mSgr 273.4408 -21.0588 3.85 0.24|hSgr 274.4068 -36.7617 3.10 1.58|aSgr 290.9716 -40.6159 3.96 -0.10|" +
    "b1Sgr 290.6596 -44.4500 3.96 0.09|iSgr 298.8154 -41.8683 4.12 1.01|th1Sgr 299.9340 -35.2763 4.37 -0.19|" +
    "aAql 297.6958 8.8683 0.76 0.22|bAql 298.8283 6.4068 3.71 0.86|gAql 296.5649 10.6133 2.72 1.52|" +
    "dAql 291.3746 3.1148 3.36 0.32|zAql 286.3525 13.8637 2.99 0.01|thAql 302.8262 -0.8215 3.24 -0.07|" +
    "lAql 286.5623 -4.8827 3.43 -0.09|hAql 298.1182 1.0056 3.90 0.60|eAql 284.9057 15.0683 4.02 1.08|" +
    "iAql 294.1803 -1.2864 4.36 -0.06|" +
    "aCyg 310.3580 45.2803 1.25 0.09|gCyg 305.5571 40.2567 2.23 0.68|bCyg 292.6803 27.9597 3.05 1.09|" +
    "dCyg 296.2437 45.1308 2.87 -0.03|eCyg 311.5528 33.9703 2.48 1.03|zCyg 318.2341 30.2269 3.21 0.99|" +
    "iCyg 292.4264 51.7297 3.76 0.15|kCyg 289.2757 53.3685 3.80 0.95|hCyg 299.0765 35.0834 3.89 1.02|" +
    "xCyg 316.2328 43.9279 3.72 1.61|tCyg 318.6979 38.0455 3.72 0.39|" +
    "aLyr 279.2347 38.7837 0.03 0.00|bLyr 282.5200 33.3627 3.52 0.00|gLyr 284.7359 32.6896 3.25 -0.05|" +
    "d2Lyr 283.6262 36.8986 4.22 1.68|zLyr 281.1931 37.6050 4.36 0.19|eLyr 281.0847 39.6127 4.59 0.15|" +
    "kLyr 274.9655 36.0645 4.33 1.28|hLyr 288.4395 39.1459 4.39 -0.16|thLyr 289.0920 38.1337 4.35 1.02|" +
    "aAnd 2.0969 29.0904 2.06 -0.11|bAnd 17.4330 35.6206 2.05 1.58|gAnd 30.9748 42.3297 2.10 1.37|" +
    "dAnd 9.8320 30.8607 3.28 1.28|eAnd 9.6389 29.3118 4.34 0.94|pAnd 9.2202 33.7193 4.34 -0.14|" +
    "mAnd 14.1884 38.4993 3.86 0.13|nAnd 12.4535 41.0789 4.53 -0.15|fAnd 17.3755 47.2419 4.26 -0.10|" +
    "v51And 24.4980 48.6282 3.59 1.28|oAnd 345.4802 42.3260 3.62 -0.09|iAnd 354.3910 43.2681 4.29 -0.14|" +
    "kAnd 355.1021 44.3339 4.15 -0.08|lAnd 354.3906 46.4582 3.81 1.01|" +
    "aPeg 346.1902 15.2053 2.48 -0.04|bPeg 345.9436 28.0828 2.42 1.67|gPeg 3.3090 15.1836 2.83 -0.19|" +
    "ePeg 326.0465 9.8750 2.38 1.53|zPeg 340.3655 10.8314 3.41 -0.09|thPeg 332.5499 6.1978 3.52 0.09|" +
    "hPeg 341.6328 23.5656 2.93 0.85|mPeg 342.5008 24.6016 3.51 0.94|lPeg 343.8069 23.5657 3.97 1.07|" +
    "iPeg 331.7520 25.3451 3.77 0.44|kPeg 326.1614 25.6450 4.14 0.30|pPeg 332.4970 33.1783 4.28 1.19|" +
    "aCas 10.1268 56.5373 2.24 1.17|bCas 2.2945 59.1498 2.28 0.34|gCas 14.1772 60.7167 2.15 -0.15|" +
    "dCas 21.4539 60.2353 2.68 0.13|eCas 28.5989 63.6701 3.35 -0.15|zCas 9.2428 53.8969 3.69 -0.20|" +
    "hCas 12.2762 57.8158 3.46 0.59|kCas 8.2499 62.9317 4.17 -0.10|" +
    "aPer 51.0807 49.8612 1.79 0.48|bPer 47.0422 40.9556 2.12 -0.05|gPer 46.1991 53.5064 2.93 0.70|" +
    "dPer 55.7313 47.7876 3.01 -0.13|ePer 58.5330 40.0102 2.90 -0.18|zPer 58.5330 31.8836 2.85 0.27|" +
    "rPer 46.2941 38.8403 3.39 1.65|hPer 42.6742 55.8955 3.77 1.69|tPer 43.5644 52.7625 3.93 0.75|" +
    "kPer 47.3737 44.8575 3.79 0.98|nPer 56.2985 42.5786 3.77 0.02|xPer 59.7413 35.7910 4.04 0.02|" +
    "oPer 56.0797 32.2882 3.83 0.05|mPer 63.7244 48.4093 4.12 0.87|lPer 62.1654 50.3514 4.29 0.03|" +
    "aUMa 165.9320 61.7510 1.79 1.07|bUMa 165.4603 56.3824 2.37 0.03|gUMa 178.4577 53.6948 2.44 0.04|" +
    "dUMa 183.8565 57.0326 3.32 0.08|eUMa 193.5073 55.9598 1.76 -0.02|zUMa 200.9814 54.9254 2.23 0.02|" +
    "hUMa 206.8852 49.3133 1.85 -0.19|alcor 201.3064 54.9879 4.01 0.17|iUMa 134.8019 48.0418 3.12 0.20|" +
    "kUMa 135.9064 47.1567 3.57 0.03|lUMa 154.2741 42.9144 3.45 0.03|mUMa 155.5822 41.4995 3.06 1.60|" +
    "nUMa 169.6197 33.0943 3.49 1.40|xUMa 169.5459 31.5291 3.79 0.59|oUMa 127.5661 60.7181 3.35 0.85|" +
    "thUMa 143.2143 51.6773 3.17 0.46|uUMa 147.7473 59.0387 3.78 0.36|fUMa 148.0265 54.0643 4.55 0.11|" +
    "cUMa 176.5127 47.7794 3.69 1.16|psUMa 167.4159 44.4986 3.01 1.20|" +
    "aUMi 37.9545 89.2641 1.97 0.60|bUMi 222.6764 74.1555 2.07 1.47|gUMi 230.1822 71.8340 3.00 0.05|" +
    "dUMi 263.0542 86.5864 4.35 0.02|eUMi 251.4926 82.0373 4.21 0.89|zUMi 236.0147 77.7945 4.29 0.04|" +
    "hUMi 244.3764 75.7550 4.95 0.36|" +
    "aDra 211.0973 64.3758 3.65 -0.05|bDra 262.6082 52.3014 2.79 0.98|gDra 269.1515 51.4889 2.23 1.52|" +
    "dDra 288.1381 67.6615 3.07 1.00|eDra 297.0434 70.2679 3.84 0.89|zDra 257.1966 65.7147 3.17 -0.12|" +
    "hDra 245.9979 61.5142 2.73 0.91|thDra 240.4737 58.5652 4.01 0.52|iDra 231.2324 58.9660 3.29 1.26|" +
    "kDra 188.3706 69.7883 3.85 -0.11|lDra 172.8512 69.3311 3.82 1.62|xDra 268.3822 56.8729 3.75 1.18|" +
    "nDra 262.6841 55.1842 4.88 0.06|mDra 256.3339 54.4700 4.92 0.48|cDra 275.2641 72.7328 3.55 0.52|" +
    "aCep 319.6449 62.5856 2.45 0.22|bCep 322.1650 70.5607 3.23 -0.22|gCep 354.8367 77.6323 3.21 1.03|" +
    "dCep 337.2930 58.4152 4.07 0.60|eCep 332.7136 57.0436 4.18 0.28|zCep 332.4967 58.2011 3.35 1.56|" +
    "hCep 311.3224 61.8389 3.41 0.92|thCep 304.5136 62.9942 4.21 0.20|iCep 342.4200 66.2004 3.50 1.05|" +
    "kCep 302.2224 77.7114 4.38 -0.05|mCep 325.8767 58.7800 4.08 2.35|" +
    "aCru 186.6496 -63.0991 0.77 -0.24|bCru 191.9303 -59.6888 1.25 -0.23|gCru 187.7915 -57.1132 1.63 1.60|" +
    "dCru 183.7863 -58.7489 2.79 -0.19|eCru 185.3409 -60.4011 3.59 1.39|" +
    "aCen 219.9021 -60.8340 -0.27 0.71|bCen 210.9559 -60.3730 0.61 -0.23|gCen 190.3793 -48.9599 2.20 0.02|" +
    "dCen 182.0899 -50.7224 2.58 -0.13|eCen 204.9719 -53.4664 2.29 -0.22|zCen 208.8849 -47.2884 2.55 -0.22|" +
    "hCen 218.8768 -42.1578 2.33 -0.22|thCen 211.6707 -36.3700 2.06 1.01|iCen 200.1492 -36.7123 2.75 0.05|" +
    "kCen 224.7904 -42.1042 3.13 -0.21|mCen 207.3762 -42.4737 3.47 -0.17|n Cen 207.4041 -41.6877 3.41 -0.22|" +
    "tCen 189.4260 -48.5410 3.85 0.05|pCen 170.2517 -54.4912 3.90 -0.16|sCen 187.0100 -50.2306 3.91 -0.19|" +
    "aCar 95.9879 -52.6957 -0.72 0.15|bCar 138.2999 -69.7172 1.67 0.07|eCar 125.6285 -59.5095 1.86 1.28|" +
    "iCar 139.2726 -59.2752 2.21 0.18|thCar 160.7392 -64.3945 2.74 -0.22|uCar 146.3117 -65.0720 2.92 0.20|" +
    "wCar 153.4345 -70.0379 3.29 -0.08|pCar 158.0061 -61.6853 3.27 -0.09|qCar 154.2708 -61.3323 3.39 0.98|" +
    "cCar 119.1948 -52.9823 3.46 -0.17|" +
    "gVel 122.3831 -47.3366 1.75 -0.22|dVel 131.1759 -54.7085 1.93 0.04|lVel 136.9990 -43.4326 2.23 1.66|" +
    "kVel 140.5284 -55.0107 2.47 -0.18|mVel 161.6924 -49.4201 2.69 0.90|fVel 149.2156 -54.5678 3.52 -0.16|" +
    "psVel 142.6753 -40.4667 3.60 0.44|pVel 159.3256 -48.2261 3.84 0.36|qVel 153.6844 -42.1219 3.85 -0.11|" +
    "zPup 120.8961 -40.0031 2.21 -0.27|pPup 109.2857 -37.0975 2.71 1.62|nPup 99.4400 -43.1959 3.17 -0.16|" +
    "tPup 102.4842 -50.6146 2.94 1.09|rPup 121.8863 -24.3043 2.83 0.43|xPup 117.3236 -24.8598 3.34 1.22|" +
    "sPup 112.3076 -43.3014 3.25 1.60|" +
    "aAps 221.9655 -79.0448 3.83 1.43|bAps 250.7694 -77.5170 4.23 1.13|gAps 248.3628 -78.8971 3.86 0.94|" +
    "aCha 124.6314 -76.9197 4.05 0.42|bCha 184.5872 -79.3122 4.24 -0.11|gCha 158.8671 -78.6077 4.11 1.53|" +
    "dCha 161.4460 -80.5407 4.45 0.98|eCha 179.9068 -78.2218 4.91 -0.06|" +
    "aMus 189.2959 -69.1356 2.69 -0.20|bMus 191.2834 -68.1081 3.04 -0.18|gMus 188.1163 -72.1330 3.84 -0.15|" +
    "dMus 195.5675 -71.5488 3.61 1.19|lMus 176.4021 -66.7288 3.63 0.15|" +
    "aCir 220.6267 -64.9751 3.18 0.24|bCir 229.3789 -58.8012 4.07 0.09|gCir 230.8444 -59.3208 4.48 0.36|" +
    "gNor 244.9600 -50.1555 4.01 1.02|eNor 246.7960 -47.5547 4.46 0.36|dNor 242.2400 -45.1730 4.73 0.94|" +
    "aTrA 252.1662 -69.0277 1.91 1.44|bTrA 238.7867 -63.4306 2.83 0.31|gTrA 229.7276 -68.6795 2.87 0.01|" +
    "aAra 262.9604 -49.8761 2.84 -0.15|bAra 261.3249 -55.5299 2.84 1.46|gAra 261.3486 -56.3776 3.31 -0.15|" +
    "dAra 262.7746 -60.6838 3.60 -0.10|e1Ara 254.6551 -53.1605 4.06 1.32|zAra 254.8960 -55.9901 3.12 1.60|" +
    "hAra 252.4460 -59.0414 3.77 0.94|thAra 271.6578 -50.0914 3.65 -0.05|" +
    "aCrA 287.3681 -37.9045 4.11 0.05|bCrA 287.5075 -39.3408 4.10 1.16|gCrA 286.6045 -37.0633 4.23 0.51|" +
    "dCrA 287.0870 -40.4967 4.57 1.11|eCrA 284.6810 -37.1076 4.83 0.34|zCrA 285.7789 -42.3125 4.74 0.13|" +
    "aTel 276.7434 -45.9685 3.49 -0.11|eTel 272.8070 -45.9540 4.52 1.00|zTel 277.2070 -49.0710 4.10 1.02|" +
    "aMic 312.4900 -33.7800 4.89 0.98|gMic 311.9193 -32.2578 4.67 0.86|eMic 319.4800 -32.1700 4.71 0.05|" +
    "aInd 309.3918 -47.2915 3.11 1.00|bInd 313.7025 -58.4542 3.67 1.16|dInd 329.4795 -54.9926 4.40 0.36|" +
    "eInd 330.8402 -56.7860 4.69 1.06|" +
    "aTuc 334.6257 -60.2596 2.87 1.39|bTuc 7.8895 -62.9582 4.36 -0.06|gTuc 349.3573 -58.2357 3.99 0.42|" +
    "dTuc 336.8331 -64.9664 4.51 0.05|" +
    "aPav 306.4119 -56.7350 1.94 -0.20|bPav 311.2398 -66.2032 3.42 0.16|gPav 321.6108 -65.3661 4.21 0.49|" +
    "dPav 302.1816 -66.1820 3.55 0.66|ePav 300.1477 -72.9105 3.97 -0.11|zPav 280.7588 -71.4281 4.01 1.13|" +
    "kPav 284.2382 -67.2335 4.40 0.60|hPav 266.4333 -64.7239 3.61 1.16|lPav 283.0543 -62.1876 4.22 -0.13|" +
    "pPav 272.1450 -63.6688 4.33 0.30|xPav 277.8434 -61.4939 4.35 1.36|" +
    "aGru 332.0583 -46.9610 1.74 -0.13|bGru 340.6668 -46.8846 2.07 1.60|gGru 328.4820 -37.3649 3.00 -0.12|" +
    "dGru 337.4393 -43.4956 3.97 1.02|eGru 342.1385 -51.3169 3.49 1.44|zGru 345.2200 -52.7541 4.11 0.98|" +
    "thGru 346.7197 -43.5206 4.28 0.44|iGru 347.5896 -45.2467 3.88 0.98|lGru 331.5286 -39.5431 4.47 1.44|" +
    "aPhe 6.5709 -42.3061 2.40 1.09|bPhe 16.5210 -46.7184 3.32 0.89|gPhe 22.0914 -43.3182 3.41 1.57|" +
    "dPhe 22.8129 -49.0727 3.93 0.98|ePhe 2.3527 -45.7474 3.88 1.03|zPhe 17.0962 -55.2457 3.94 -0.11|" +
    "hPhe 10.8385 -57.4631 4.36 0.05|" +
    "aPsA 344.4128 -29.6222 1.16 0.09|bPsA 334.2266 -32.3460 4.29 0.05|gPsA 343.9871 -32.8757 4.46 0.98|" +
    "dPsA 343.1310 -32.8757 4.20 0.94|ePsA 340.1638 -27.0436 4.18 -0.11|mPsA 340.8970 -32.0|" +
    "iPsA 337.8760 -33.0260 4.35 0.02|lPsA 333.9970 -27.7|" +
    "aCol 84.9123 -34.0741 2.65 -0.12|bCol 87.7400 -35.7683 3.12 1.16|gCol 89.7867 -35.2833 4.36 -0.13|" +
    "dCol 95.5284 -33.4364 3.85 0.86|eCol 82.8031 -35.4705 3.86 1.13|" +
    "aLep 83.1826 -17.8223 2.58 0.21|bLep 82.0613 -20.7593 2.81 0.81|gLep 86.1158 -22.4483 3.59 0.47|" +
    "dLep 87.8303 -20.8792 3.76 0.98|eLep 76.3652 -22.3710 3.19 1.46|zLep 86.7389 -14.8220 3.55 0.10|" +
    "hLep 89.1012 -14.1677 3.71 0.33|mLep 78.2329 -16.2055 3.31 -0.11|lLep 79.8939 -13.1767 4.29 -0.09|" +
    "kLep 78.3078 -12.9383 4.36 -0.10|" +
    "aHya 141.8968 -8.6586 1.99 1.44|bHya 178.2271 -33.9081 4.29 -0.10|gHya 199.7304 -23.1715 2.99 0.92|" +
    "dHya 129.4140 5.7036 4.14 0.03|eHya 131.6938 6.4188 3.38 0.68|zHya 133.8485 5.9456 3.11 0.98|" +
    "hHya 130.8062 3.3986 4.30 0.02|thHya 138.5911 2.3143 3.88 -0.05|iHya 144.9640 -1.1428 3.90 1.13|" +
    "lHya 152.6470 -12.3541 3.61 1.06|mHya 156.5226 -16.8361 3.83 1.48|nHya 162.4062 -16.1936 3.11 1.25|" +
    "xHya 173.2505 -31.8577 3.54 0.94|pHya 211.5929 -26.6823 3.25 1.13|u1Hya 147.8696 -14.8466 4.11 0.92|" +
    "aCrt 164.9436 -18.2988 4.08 1.09|bCrt 167.9147 -22.8256 4.46 0.03|gCrt 171.2205 -17.6840 4.06 0.19|" +
    "dCrt 169.8352 -14.7785 3.56 1.11|eCrt 171.1532 -10.8590 4.83 1.55|zCrt 176.1907 -18.3507 4.71 0.98|" +
    "aCrv 182.1034 -24.7289 4.02 0.33|bCrv 188.5968 -23.3968 2.65 0.89|gCrv 183.9515 -17.5419 2.58 -0.11|" +
    "dCrv 187.4661 -16.5154 2.94 -0.05|eCrv 182.5311 -22.6198 3.02 1.33|" +
    "aLib 222.7196 -16.0418 2.75 0.15|bLib 229.2519 -9.3829 2.61 -0.11|gLib 233.8815 -14.7895 3.91 1.01|" +
    "sLib 226.0176 -25.2820 3.29 1.70|uLib 234.2560 -28.1350 3.60 1.37|tLib 234.6641 -29.7778 3.66 -0.17|" +
    "thLib 238.4564 -16.7296 4.13 1.02|" +
    "aLup 220.4823 -47.3882 2.30 -0.20|bLup 224.7904 -43.1340 2.68 -0.22|gLup 233.7852 -41.1668 2.80 -0.22|" +
    "dLup 230.3435 -40.6475 3.22 -0.22|eLup 230.6704 -44.6899 3.37 -0.19|zLup 228.0714 -52.0992 3.41 0.94|" +
    "hLup 240.0305 -38.3970 3.41 -0.21|cLup 237.7398 -33.6272 3.95 0.02|fLup 230.4517 -36.2612 3.57 1.53|" +
    "aCnc 134.6217 11.8577 4.25 0.14|bCnc 124.1288 9.1856 3.53 1.48|gCnc 131.1712 21.4685 4.66 0.02|" +
    "dCnc 131.1739 18.1543 3.94 1.08|iCnc 131.6739 28.7599 4.02 1.01|" +
    "aAri 31.7933 23.4624 2.00 1.15|bAri 28.6600 20.8080 2.64 0.13|gAri 28.3825 19.2939 3.86 -0.05|" +
    "v41Ari 42.4959 27.2605 3.63 -0.10|" +
    "aPsc 30.5118 2.7636 3.82 0.03|bPsc 345.9436 3.8200 4.53 -0.12|gPsc 349.2914 3.2823 3.70 0.92|" +
    "hPsc 22.8708 15.3458 3.62 0.97|wPsc 359.8279 6.8633 4.03 0.42|iPsc 354.9877 5.6263 4.13 0.51|" +
    "thPsc 352.0000 6.3800 4.27 1.07|lPsc 355.5000 1.7800 4.49 0.16|kPsc 351.7500 1.2600 4.95 0.05|" +
    "ePsc 15.7500 7.8900 4.27 0.96|dPsc 12.1700 7.5850 4.44 1.50|oPsc 26.3500 9.1580 4.26 0.96|" +
    "mPsc 22.5000 6.1400 4.84 1.11|tPsc 17.9000 30.0900 4.51 1.09|uPsc 19.8500 27.2600 4.74 0.03|" +
    "fPsc 18.4300 24.5800 4.65 1.05|cPsc 16.4000 21.0300 4.66 1.02|" +
    "aTri 28.2704 29.5788 3.42 0.49|bTri 32.3859 34.9873 3.00 0.14|gTri 34.3284 33.8472 4.01 0.02|" +
    "aEqu 318.9559 5.2478 3.92 0.53|bEqu 320.7200 6.8100 5.16 0.05|gEqu 317.5800 10.1300 4.70 0.10|" +
    "dEqu 318.6200 10.0000 4.47 0.53|" +
    "aCom 197.9683 17.5294 4.32 0.45|bCom 197.9689 27.8782 4.26 0.57|gCom 186.7345 28.2684 4.36 1.13|" +
    "aCVn 194.0069 38.3183 2.89 -0.12|bCVn 188.4356 41.3575 4.24 0.59|" +
    "aDel 309.9096 15.9120 3.77 -0.06|bDel 309.3871 14.5951 3.63 0.44|gDel 311.6646 16.1242 4.27 0.98|" +
    "dDel 310.8646 15.0744 4.43 0.29|eDel 308.3033 11.3033 4.03 -0.06|" +
    "aSge 295.0241 18.0139 4.39 0.78|bSge 295.2622 17.4760 4.39 1.05|gSge 299.6893 19.4921 3.51 1.57|" +
    "dSge 296.8469 18.5343 3.68 0.96|zSge 297.2444 19.1422 5.01 0.06|" +
    "aVul 292.1764 24.6649 4.44 1.48|v13Vul 300.3000 27.7500 4.57 0.62|v31Vul 313.0000 27.1000 4.56 0.98|" +
    "aSct 278.8018 -8.2440 3.85 1.33|bSct 281.7936 -4.7479 4.22 0.98|gSct 277.2994 -14.5658 4.67 0.06|" +
    "dSct 280.5684 -9.0526 4.70 0.31|" +
    "aSer 236.0669 6.4256 2.63 1.17|bSer 236.5469 15.4219 3.65 0.09|gSer 239.1132 15.6616 3.85 0.48|" +
    "dSer 233.7006 10.5375 4.20 0.28|eSer 237.7040 4.4777 3.71 0.15|mSer 237.4051 -3.4304 3.54 0.03|" +
    "hSer 275.3275 -2.8988 3.26 0.94|thSer 284.0549 4.2036 4.62 0.16|xSer 264.3967 -15.3986 3.54 0.28|" +
    "oSer 265.3538 -12.8753 4.26 0.13|" +
    "aSex 151.9845 -0.3717 4.48 -0.06|bSex 157.3695 -0.6375 5.09 -0.10|gSex 148.1267 -8.1050 5.07 0.02|" +
    "aLMi 163.3279 34.2150 3.79 0.91|bLMi 156.9708 36.7072 4.20 0.90|v21LMi 151.8500 35.2400 4.49 0.19|" +
    "aLyn 140.2638 34.3925 3.14 1.55|v38Lyn 139.7100 36.8000 3.82 0.03|v31Lyn 125.7100 43.1900 4.25 1.55|" +
    "v21Lyn 111.6800 49.2100 4.64 0.05|" +
    "aCam 74.3216 66.3427 4.26 -0.02|bCam 75.8545 60.4422 4.03 0.92|gCam 57.5896 71.3323 4.59 0.06|" +
    "aLac 337.8224 50.2825 3.76 -0.05|bLac 335.8901 52.2294 4.42 0.99|v1Lac 333.9800 37.7500 4.14 1.61|" +
    "v2Lac 335.2600 46.5300 4.55 -0.05|v5Lac 337.3826 47.7100 4.34 1.68|v6Lac 337.6200 43.1200 4.52 -0.05|" +
    "aMon 115.3118 -9.5511 3.94 1.02|bMon 97.2044 -7.0331 3.76 -0.11|gMon 93.7139 -6.2748 3.99 1.32|" +
    "dMon 107.9661 -0.4928 4.15 0.02|" +
    "aCet 45.5699 4.0897 2.54 1.63|bCet 10.8974 -17.9866 2.04 1.02|gCet 40.8252 3.2358 3.47 0.09|" +
    "dCet 39.8707 0.3286 4.08 -0.21|eCet 38.9|zCet 27.8653 -10.3350 3.74 1.20|" +
    "hCet 26.0170 -15.9375 3.49 1.22|tCet 26.0170 -15.9375 3.49 1.22|iCet 4.8570 -8.8239 3.56 1.22|" +
    "thCet 21.0|oCet 34.8367 -2.9776 3.04 1.42|uCet 37.0|" +
    "aEri 24.4286 -57.2367 0.45 -0.16|bEri 76.9624 -5.0864 2.78 0.13|gEri 59.5074 -13.5085 2.95 1.59|" +
    "dEri 55.8121 -9.7634 3.52 0.92|eEri 53.2327 -9.4583 3.73 0.88|zEri 48.9585 -8.8197 4.80 0.24|" +
    "hEri 44.1069 -8.8981 3.89 1.10|thEri 44.5653 -40.3047 3.18 0.13|iEri 40.1668 -39.8554 4.11 1.02|" +
    "kEri 36.7463 -47.7038 4.25 -0.13|cEri 28.9876 -51.6089 3.69 -0.06|fEri 34.1274 -51.5122 3.56 -0.13|" +
    "mEri 71.3756 -3.2547 4.01 -0.14|" +
    "aRet 63.6062 -62.4739 3.33 0.92|bRet 56.0481 -64.8069 3.84 1.13|gRet 60.2200 -62.1600 4.48 1.55|" +
    "dRet 59.6800 -61.4000 4.56 1.61|" +
    "aHor 63.5036 -42.2944 3.85 1.10|bHor 44.6200 -64.0700 4.98 0.13|zHor 41.0000 -55.0000 5.21 0.42|" +
    "aPic 102.0477 -61.9414 3.24 0.21|bPic 86.8212 -51.0665 3.85 0.16|gPic 87.4570 -56.1660 4.50 1.06|" +
    "aDor 68.4990 -55.0450 3.30 -0.07|bDor 83.4063 -62.4898 3.76 0.65|dDor 86.1932 -65.7355 4.34 0.36|" +
    "zDor 76.3770 -57.4730 4.71 0.42|" +
    "aVol 135.6116 -66.3961 4.00 0.16|bVol 126.4341 -66.1369 3.77 1.13|gVol 107.1869 -70.4989 3.78 0.98|" +
    "dVol 109.2100 -67.9500 3.97 0.79|eVol 121.9800 -68.6170 4.35 -0.11|" +
    "aMen 92.5603 -74.7530 5.08 0.72|bMen 74.1600 -71.3100 5.30 0.94|gMen 82.9700 -76.3400 5.18 1.13|" +
    "aOct 316.1800 -77.0200 5.13 0.49|bOct 341.5100 -81.3800 4.13 0.20|nOct 325.3700 -77.3900 3.73 1.01|" +
    "aScl 14.6515 -29.3575 4.30 -0.16|bScl 353.2427 -37.8183 4.38 0.98|gScl 349.7100 -32.5300 4.41 1.13|" +
    "aFor 48.0189 -28.9870 3.85 0.53|bFor 42.2726 -32.4059 4.45 0.98|nFor 31.1000 -29.3000 4.69 -0.09|" +
    "aCae 70.1405 -41.8636 4.44 0.34|bCae 70.5000 -37.1400 5.04 0.36|gCae 70.6000 -44.0000 4.55 1.19|";

  /* Определения линий созвездий: имя:пара-пара-... */
  const CONSDEF =
    "Орион:lOri-aOri,lOri-gOri,aOri-zOri,gOri-dOri,dOri-eOri,eOri-zOri,zOri-kOri,dOri-bOri," +
    "aOri-mOri,mOri-nOri,mOri-xOri,gOri-p3Ori,p3Ori-p2Ori,p2Ori-p1Ori,p3Ori-p4Ori,p4Ori-p5Ori,p5Ori-p6Ori," +
    "eOri-th1Ori,th1Ori-iOri,bOri-tOri,zOri-sOri|" +
    "Большой Пёс:bCMa-aCMa,aCMa-thCMa,thCMa-gCMa,gCMa-iCMa,iCMa-aCMa,aCMa-sCMa,sCMa-dCMa," +
    "dCMa-eCMa,eCMa-zCMa,dCMa-hCMa,dCMa-o2CMa,o2CMa-gCMa|" +
    "Малый Пёс:aCMi-bCMi,bCMi-gCMi|" +
    "Близнецы:aGem-tGem,tGem-eGem,eGem-mGem,mGem-hGem,eGem-nGem,tGem-thGem,tGem-iGem,iGem-uGem," +
    "bGem-uGem,uGem-dGem,dGem-zGem,zGem-gGem,uGem-kGem,dGem-lGem,lGem-xGem|" +
    "Телец:gTau-d1Tau,d1Tau-eTau,eTau-bTau,gTau-th2Tau,th2Tau-aTau,aTau-zTau,gTau-lTau,lTau-nTau," +
    "nTau-xTau,xTau-oTau,lTau-mTau|" +
    "Возничий:aAur-bAur,bAur-thAur,thAur-bTau,bTau-iAur,iAur-eAur,eAur-aAur,eAur-zAur,zAur-hAur,aAur-dAur|" +
    "Лев:aLeo-hLeo,hLeo-gLeo,gLeo-zLeo,zLeo-mLeo,mLeo-eLeo,gLeo-dLeo,dLeo-bLeo,bLeo-thLeo,thLeo-aLeo," +
    "thLeo-dLeo,aLeo-oLeo,eLeo-lLeo,mLeo-kLeo|" +
    "Дева:bVir-hVir,hVir-gVir,gVir-dVir,dVir-eVir,gVir-thVir,thVir-aVir,aVir-zVir,zVir-dVir," +
    "zVir-tVir,tVir-v109Vir,zVir-iVir,iVir-mVir|" +
    "Волопас:aBoo-eBoo,eBoo-dBoo,dBoo-bBoo,bBoo-gBoo,gBoo-rBoo,rBoo-aBoo,aBoo-hBoo,aBoo-zBoo," +
    "gBoo-lBoo,lBoo-thBoo,thBoo-kBoo,bBoo-mBoo|" +
    "Северная Корона:thCrB-bCrB,bCrB-aCrB,aCrB-gCrB,gCrB-dCrB,dCrB-eCrB,eCrB-iCrB|" +
    "Геркулес:eHer-zHer,zHer-hHer,hHer-pHer,pHer-eHer,zHer-bHer,bHer-gHer,eHer-dHer,dHer-aHer," +
    "pHer-thHer,thHer-iHer,dHer-lHer,lHer-xHer,xHer-oHer,bHer-kHer|" +
    "Змееносец:aOph-bOph,bOph-gOph,gOph-nOph,aOph-kOph,kOph-lOph,lOph-dOph,dOph-eOph,eOph-zOph," +
    "zOph-hOph,hOph-thOph,thOph-xOph,hOph-nOph|" +
    "Скорпион:nSco-bSco,bSco-dSco,dSco-pSco,pSco-rSco,dSco-sSco,sSco-aSco,aSco-tSco,tSco-eSco," +
    "eSco-mSco,mSco-zSco,zSco-hSco,hSco-thSco,thSco-iSco,iSco-kSco,kSco-uSco,uSco-lSco|" +
    "Стрелец:gSgr-dSgr,dSgr-eSgr,eSgr-zSgr,zSgr-tSgr,tSgr-sSgr,sSgr-fSgr,fSgr-dSgr,fSgr-lSgr,lSgr-dSgr," +
    "sSgr-pSgr,eSgr-hSgr,aSgr-b1Sgr,b1Sgr-iSgr,iSgr-th1Sgr|" +
    "Орёл:gAql-aAql,aAql-bAql,aAql-dAql,dAql-zAql,zAql-eAql,dAql-lAql,aAql-hAql,hAql-thAql,thAql-iAql|" +
    "Лебедь:aCyg-gCyg,gCyg-bCyg,dCyg-gCyg,gCyg-eCyg,eCyg-zCyg,dCyg-iCyg,iCyg-kCyg,aCyg-xCyg,gCyg-hCyg|" +
    "Лира:aLyr-eLyr,aLyr-zLyr,zLyr-bLyr,bLyr-gLyr,gLyr-d2Lyr,d2Lyr-zLyr|" +
    "Андромеда:aAnd-dAnd,dAnd-bAnd,bAnd-gAnd,gAnd-v51And,dAnd-pAnd,bAnd-mAnd,mAnd-nAnd,nAnd-fAnd," +
    "aAnd-oAnd,oAnd-iAnd,iAnd-kAnd|" +
    "Пегас:aPeg-bPeg,bPeg-aAnd,aAnd-gPeg,gPeg-aPeg,aPeg-zPeg,zPeg-thPeg,thPeg-ePeg,bPeg-hPeg,hPeg-mPeg," +
    "bPeg-iPeg,iPeg-kPeg,bPeg-lPeg|" +
    "Кассиопея:bCas-aCas,aCas-gCas,gCas-dCas,dCas-eCas,aCas-hCas,aCas-zCas|" +
    "Персей:gPer-aPer,aPer-dPer,dPer-ePer,ePer-zPer,aPer-kPer,kPer-bPer,bPer-rPer,gPer-hPer,hPer-tPer," +
    "dPer-nPer,zPer-xPer,ePer-oPer|" +
    "Большая Медведица:aUMa-bUMa,bUMa-gUMa,gUMa-dUMa,dUMa-aUMa,dUMa-eUMa,eUMa-zUMa,zUMa-hUMa," +
    "gUMa-cUMa,cUMa-psUMa,psUMa-nUMa,nUMa-xUMa,bUMa-uUMa,uUMa-fUMa,aUMa-oUMa,oUMa-thUMa,thUMa-iUMa," +
    "iUMa-kUMa,cUMa-lUMa,lUMa-mUMa|" +
    "Малая Медведица:aUMi-dUMi,dUMi-eUMi,eUMi-zUMi,zUMi-bUMi,bUMi-gUMi,gUMi-hUMi,hUMi-zUMi|" +
    "Дракон:bDra-gDra,gDra-xDra,xDra-nDra,nDra-bDra,xDra-dDra,dDra-eDra,eDra-cDra,cDra-zDra,zDra-hDra," +
    "hDra-thDra,thDra-iDra,iDra-aDra,aDra-kDra,kDra-lDra|" +
    "Цефей:aCep-bCep,bCep-gCep,gCep-iCep,iCep-aCep,aCep-zCep,zCep-dCep,dCep-eCep,aCep-hCep,hCep-thCep," +
    "zCep-mCep|" +
    "Южный Крест:aCru-gCru,bCru-dCru|" +
    "Центавр:aCen-bCen,bCen-eCen,eCen-zCen,zCen-gCen,gCen-sCen,sCen-dCen,zCen-mCen,eCen-hCen," +
    "hCen-thCen,hCen-kCen,thCen-iCen,gCen-tCen,dCen-pCen|" +
    "Киль:aCar-eCar,eCar-iCar,iCar-uCar,uCar-thCar,thCar-wCar,wCar-bCar,thCar-pCar,pCar-qCar,qCar-iCar|" +
    "Паруса:gVel-lVel,lVel-psVel,psVel-dVel,dVel-kVel,kVel-fVel,fVel-mVel,mVel-pVel,gVel-dVel|" +
    "Корма:zPup-rPup,rPup-xPup,xPup-pPup,pPup-nPup,nPup-tPup,tPup-zPup,zPup-sPup|" +
    "Райская Птица:aAps-gAps,gAps-bAps|" +
    "Хамелеон:aCha-gCha,gCha-dCha,dCha-bCha,bCha-eCha,eCha-gCha|" +
    "Муха:aMus-bMus,bMus-dMus,dMus-gMus,gMus-aMus,aMus-lMus|" +
    "Циркуль:aCir-bCir,aCir-gCir|" +
    "Наугольник:gNor-eNor,eNor-dNor,dNor-gNor|" +
    "Южный Треугольник:aTrA-bTrA,bTrA-gTrA,gTrA-aTrA|" +
    "Жертвенник:gAra-bAra,bAra-zAra,zAra-hAra,bAra-aAra,aAra-thAra,zAra-e1Ara,aAra-dAra|" +
    "Южная Корона:eCrA-gCrA,gCrA-aCrA,aCrA-bCrA,bCrA-dCrA,dCrA-zCrA|" +
    "Телескоп:aTel-eTel,aTel-zTel|" +
    "Микроскоп:aMic-gMic,gMic-eMic|" +
    "Индеец:aInd-bInd,bInd-dInd,dInd-eInd,eInd-aInd|" +
    "Тукан:aTuc-gTuc,gTuc-dTuc,dTuc-aTuc,aTuc-bTuc|" +
    "Павлин:aPav-bPav,bPav-gPav,aPav-dPav,dPav-zPav,zPav-ePav,ePav-bPav,dPav-kPav,kPav-hPav," +
    "hPav-pPav,pPav-xPav,xPav-lPav|" +
    "Журавль:gGru-lGru,lGru-aGru,aGru-bGru,bGru-dGru,dGru-gGru,bGru-eGru,eGru-zGru,bGru-thGru,thGru-iGru|" +
    "Феникс:aPhe-bPhe,bPhe-gPhe,gPhe-dPhe,dPhe-bPhe,aPhe-ePhe,bPhe-zPhe,zPhe-hPhe|" +
    "Южная Рыба:aPsA-gPsA,gPsA-dPsA,dPsA-bPsA,bPsA-iPsA,aPsA-ePsA|" +
    "Голубь:eCol-aCol,aCol-bCol,bCol-gCol,gCol-dCol,bCol-dCol|" +
    "Заяц:mLep-eLep,eLep-bLep,bLep-aLep,aLep-gLep,bLep-dLep,dLep-gLep,aLep-zLep,zLep-hLep,mLep-lLep,lLep-kLep|" +
    "Гидра:dHya-eHya,eHya-zHya,zHya-hHya,hHya-dHya,zHya-thHya,thHya-iHya,iHya-aHya,aHya-u1Hya," +
    "u1Hya-lHya,lHya-mHya,mHya-nHya,nHya-xHya,xHya-bHya,bHya-gHya,gHya-pHya|" +
    "Чаша:aCrt-bCrt,bCrt-gCrt,gCrt-dCrt,dCrt-aCrt,dCrt-eCrt,gCrt-zCrt|" +
    "Ворон:gCrv-dCrv,dCrv-bCrv,bCrv-eCrv,eCrv-gCrv,eCrv-aCrv|" +
    "Весы:aLib-bLib,bLib-gLib,gLib-thLib,aLib-sLib,sLib-uLib,uLib-tLib|" +
    "Волк:aLup-bLup,bLup-dLup,dLup-gLup,gLup-hLup,dLup-fLup,fLup-zLup,zLup-eLup,eLup-aLup,gLup-cLup|" +
    "Рак:iCnc-gCnc,gCnc-dCnc,dCnc-aCnc,dCnc-bCnc|" +
    "Овен:v41Ari-aAri,aAri-bAri,bAri-gAri|" +
    "Рыбы:gPsc-thPsc,thPsc-iPsc,iPsc-wPsc,wPsc-lPsc,lPsc-kPsc,kPsc-gPsc,wPsc-dPsc,dPsc-ePsc," +
    "ePsc-mPsc,mPsc-aPsc,aPsc-oPsc,oPsc-hPsc,hPsc-fPsc,fPsc-uPsc,uPsc-tPsc,tPsc-cPsc,cPsc-fPsc|" +
    "Треугольник:aTri-bTri,bTri-gTri,gTri-aTri|" +
    "Малый Конь:aEqu-dEqu,dEqu-gEqu,gEqu-aEqu,aEqu-bEqu|" +
    "Волосы Вероники:bCom-aCom,aCom-gCom|" +
    "Гончие Псы:aCVn-bCVn|" +
    "Дельфин:eDel-bDel,bDel-aDel,aDel-gDel,gDel-dDel,dDel-bDel|" +
    "Стрела:aSge-dSge,bSge-dSge,dSge-gSge|" +
    "Лисичка:aVul-v13Vul,v13Vul-v31Vul|" +
    "Щит:aSct-bSct,bSct-dSct,dSct-gSct,gSct-aSct|" +
    "Змея:bSer-gSer,gSer-dSer,dSer-aSer,aSer-eSer,eSer-mSer,xSer-oSer,oSer-hSer,hSer-thSer|" +
    "Секстант:gSex-aSex,aSex-bSex|" +
    "Малый Лев:bLMi-aLMi,bLMi-v21LMi|" +
    "Рысь:aLyn-v38Lyn,v38Lyn-v31Lyn,v31Lyn-v21Lyn|" +
    "Жираф:aCam-bCam,bCam-gCam|" +
    "Ящерица:bLac-aLac,aLac-v5Lac,v5Lac-v2Lac,v2Lac-v6Lac,v6Lac-v1Lac|" +
    "Единорог:gMon-bMon,bMon-dMon,dMon-aMon|" +
    "Кит:bCet-hCet,hCet-zCet,zCet-iCet,iCet-gCet,gCet-aCet,aCet-dCet,dCet-oCet|" +
    "Эридан:bEri-mEri,mEri-gEri,gEri-dEri,dEri-eEri,eEri-zEri,zEri-hEri,hEri-thEri,thEri-iEri," +
    "iEri-kEri,kEri-fEri,fEri-cEri,cEri-aEri|" +
    "Сетка:aRet-bRet,bRet-gRet,gRet-dRet,dRet-aRet|" +
    "Часы:aHor-zHor,zHor-bHor|" +
    "Живописец:aPic-gPic,gPic-bPic|" +
    "Золотая Рыба:aDor-bDor,bDor-dDor,aDor-zDor|" +
    "Летучая Рыба:aVol-bVol,bVol-eVol,eVol-dVol,dVol-gVol|" +
    "Столовая Гора:aMen-bMen,bMen-gMen|" +
    "Октант:aOct-bOct,bOct-nOct,nOct-aOct|" +
    "Резец:aCae-bCae,aCae-gCae|" +
    "Печь:aFor-bFor,bFor-nFor|" +
    "Скульптор:aScl-bScl,bScl-gScl";

  const STARS = [];
  const STAR_INDEX = {};
  const CONSTELLATION_LINES = [];
  const CONSTELLATION_NAMES = [];

  (function parseStarCatalog() {
    STARDATA.split('|').forEach(row => {
      const f = row.trim().split(/\s+/);
      if (f.length < 5) return;

      const ra = parseFloat(f[1]);
      const dec = parseFloat(f[2]);
      const mag = parseFloat(f[3]);
      const bv = parseFloat(f[4]);

      if (!isFinite(ra) || !isFinite(dec) || !isFinite(mag) || !isFinite(bv)) return;
      if (ra < 0 || ra > 360 || dec < -90 || dec > 90) return;
      if (STAR_INDEX[f[0]] !== undefined) return;

      STAR_INDEX[f[0]] = STARS.length;
      STARS.push({
        id: f[0],
        ra,
        dec,
        mag,
        bv,
        sd: Math.sin(dec * DEG),
        cd: Math.cos(dec * DEG)
      });
    });

    const members = {};

    CONSDEF.split('|').forEach(row => {
      const colon = row.indexOf(':');
      if (colon < 0) return;

      const name = row.substring(0, colon).trim();

      row.substring(colon + 1).split(',').forEach(pair => {
        const ab = pair.split('-');
        if (ab.length !== 2) return;

        const ia = STAR_INDEX[ab[0].trim()];
        const ib = STAR_INDEX[ab[1].trim()];
        if (ia == null || ib == null) return;

        CONSTELLATION_LINES.push([ia, ib]);
        (members[name] = members[name] || {})[ia] = 1;
        members[name][ib] = 1;
      });
    });

    Object.keys(members).forEach(name => {
      let x = 0, y = 0, z = 0;
      const ids = Object.keys(members[name]);

      ids.forEach(i => {
        const star = STARS[i];
        x += star.cd * Math.cos(star.ra * DEG);
        y += star.cd * Math.sin(star.ra * DEG);
        z += star.sd;
      });

      const n = ids.length || 1;
      x /= n; y /= n; z /= n;

      CONSTELLATION_NAMES.push({
        name,
        ra: wrap360(Math.atan2(y, x) * RAD),
        dec: Math.asin(clamp(z, -1, 1)) * RAD
      });
    });
  })();

  const STAR_NAMES = {
    aOri: 'Бетельгейзе', bOri: 'Ригель', gOri: 'Беллатрикс', dOri: 'Минтака', eOri: 'Альнилам', zOri: 'Альнитак',
    kOri: 'Саиф', lOri: 'Меисса', iOri: 'Хатиса', p3Ori: 'Табит',
    aCMa: 'Сириус', bCMa: 'Мирцам', dCMa: 'Везен', eCMa: 'Адара', hCMa: 'Алудра', zCMa: 'Фуруд', gCMa: 'Мулифен',
    aCMi: 'Процион', bCMi: 'Гомейса',
    aGem: 'Кастор', bGem: 'Поллукс', gGem: 'Альхена', dGem: 'Васат', eGem: 'Мебсута', mGem: 'Теджат', hGem: 'Пропус',
    aTau: 'Альдебаран', bTau: 'Эльнат', hTau: 'Альциона', eTau: 'Айн', ple27: 'Атлас', ple23: 'Меропа', ple20: 'Майя',
    aAur: 'Капелла', bAur: 'Менкалинан', iAur: 'Хассалех', eAur: 'Альмааз', thAur: 'Махасим',
    aLeo: 'Регул', bLeo: 'Денебола', gLeo: 'Альгиеба', dLeo: 'Зосма', eLeo: 'Альгенаби', mLeo: 'Расалас', thLeo: 'Хертан',
    aVir: 'Спика', gVir: 'Поррима', eVir: 'Виндемиатрикс', bVir: 'Завиява',
    aBoo: 'Арктур', eBoo: 'Ицар', hBoo: 'Муфрид', gBoo: 'Сегинус', bBoo: 'Неккар',
    aCrB: 'Альфекка', bCrB: 'Нусакан',
    aHer: 'Расальгети', bHer: 'Корнефорос', dHer: 'Сарин',
    aOph: 'Расальхаг', hOph: 'Сабик', bOph: 'Цебальрай', zOph: 'Хан',
    aSco: 'Антарес', bSco: 'Акраб', dSco: 'Джубба', lSco: 'Шаула', uSco: 'Лезат', thSco: 'Саргас', eSco: 'Лараваг', sSco: 'Альният',
    gSgr: 'Альнасл', dSgr: 'Каус Медиа', eSgr: 'Каус Аустралис', lSgr: 'Каус Бореалис', sSgr: 'Нунки', zSgr: 'Аскелла',
    aSgr: 'Рукбат', pSgr: 'Альбальдах',
    aAql: 'Альтаир', gAql: 'Таразед', bAql: 'Альшаин',
    aCyg: 'Денеб', gCyg: 'Садр', bCyg: 'Альбирео', eCyg: 'Дженах',
    aLyr: 'Вега', bLyr: 'Шелиак', gLyr: 'Сулафат',
    aAnd: 'Альферац', bAnd: 'Мирах', gAnd: 'Аламак',
    aPeg: 'Маркаб', bPeg: 'Шеат', gPeg: 'Альгениб', ePeg: 'Эниф', hPeg: 'Матар',
    aCas: 'Шедар', bCas: 'Каф', gCas: 'Нави', dCas: 'Рукбах', eCas: 'Сегин',
    aPer: 'Мирфак', bPer: 'Алголь', zPer: 'Менкиб',
    aUMa: 'Дубхе', bUMa: 'Мерак', gUMa: 'Фекда', dUMa: 'Мегрец', eUMa: 'Алиот', zUMa: 'Мицар', hUMa: 'Алькаид', alcor: 'Алькор',
    aUMi: 'Полярная', bUMi: 'Кохаб', gUMi: 'Феркад',
    gDra: 'Эльтанин', bDra: 'Растабан', aDra: 'Тубан', iDra: 'Эдасих', dDra: 'Альтаис',
    aCep: 'Альдерамин', bCep: 'Альфирк', gCep: 'Эррай', mCep: 'Гранатовая',
    aCru: 'Акрукс', bCru: 'Мимоза', gCru: 'Гакрукс',
    aCen: 'Ригель Кентавра', bCen: 'Хадар', thCen: 'Менкент',
    aCar: 'Канопус', bCar: 'Миаплацидус', eCar: 'Авиор', iCar: 'Аспидиске', thCar: 'Мариаб',
    gVel: 'Регор', dVel: 'Альсефина', lVel: 'Сухаиль', kVel: 'Маркеб',
    zPup: 'Наос', rPup: 'Туреис',
    aPsA: 'Фомальгаут', aCol: 'Факт', bCol: 'Вазн',
    aLep: 'Арнеб', bLep: 'Нихаль',
    aHya: 'Альфард', gHya: 'Дханеб',
    aCrt: 'Алькес', bCrv: 'Краз', gCrv: 'Гиенах', dCrv: 'Альгораб', aCrv: 'Альхиба',
    aLib: 'Зубен эль Генуби', bLib: 'Зубен эль Шемали', sLib: 'Брахиум',
    aLup: 'Каккат', bCnc: 'Тарф', dCnc: 'Азеллюс Аустралис',
    aAri: 'Хамаль', bAri: 'Шератан', v41Ari: 'Бхарани',
    aPsc: 'Альриша', hPsc: 'Альферг',
    aTri: 'Моталлах', aEqu: 'Китальфа', aCom: 'Диадема', bCom: 'Бетельгейзе Комы',
    aCVn: 'Кор Кароли', bCVn: 'Хара',
    aDel: 'Суалокин', bDel: 'Ротанев', eDel: 'Денеб Дульфин', aSge: 'Шам',
    aVul: 'Ансер', aSct: 'Альфа Щита', aSer: 'Унукальхай', thSer: 'Алья',
    aLMi: 'Преципуа', aLyn: 'Альфа Рыси', aLac: 'Альфа Ящерицы',
    aMon: 'Альфа Единорога',
    aCet: 'Менкар', bCet: 'Дифда', oCet: 'Мира', tCet: 'τ Кита',
    aEri: 'Ахернар', bEri: 'Курса', gEri: 'Заурак', thEri: 'Акамар', dEri: 'Рана',
    aPav: 'Пикок', aGru: 'Альнаир', bGru: 'Тиаки', aPhe: 'Анкаа', aInd: 'Персиан', aTuc: 'Альфа Тукана',
    aTrA: 'Атрия', aAra: 'Альфа Жертвенника', aTel: 'Альфа Телескопа',
    aRet: 'Альфа Сетки', aHor: 'Альфа Часов', aPic: 'Альфа Живописца', aDor: 'Альфа Золотой Рыбы',
    aVol: 'Альфа Летучей Рыбы', aMen: 'Альфа Столовой Горы', aOct: 'Альфа Октанта',
    aScl: 'Альфа Скульптора', aFor: 'Далим', aCae: 'Альфа Резца', aMus: 'Альфа Мухи', aCir: 'Альфа Циркуля',
    gNor: 'Альфа Наугольника', aCha: 'Альфа Хамелеона', aAps: 'Альфа Райской Птицы', aCrA: 'Альфекка Меридиана',
    aMic: 'Альфа Микроскопа', aSex: 'Альфа Секстанта', aCam: 'Альфа Жирафа', aCnc: 'Акубенс'
  };

  /* ---------- цвет звезды по индексу B−V ---------- */

  const BV_TABLE = [
    [-0.40, 155, 176, 255], [-0.30, 170, 191, 255], [-0.20, 185, 204, 255], [-0.10, 202, 216, 255],
    [0.00, 220, 229, 255],  [0.10, 235, 240, 255],  [0.20, 248, 250, 255],  [0.30, 255, 252, 248],
    [0.40, 255, 248, 236],  [0.50, 255, 243, 222],  [0.60, 255, 238, 208],  [0.80, 255, 226, 183],
    [1.00, 255, 214, 161],  [1.20, 255, 201, 140],  [1.40, 255, 187, 120],  [1.60, 255, 172, 101],
    [1.80, 255, 157, 84],   [2.00, 255, 142, 68]
  ];

  function bvColor(bv) {
    if (!isFinite(bv)) return 'rgb(230,238,255)';
    bv = clamp(bv, -0.4, 2.0);

    for (let i = 1; i < BV_TABLE.length; i++) {
      if (bv <= BV_TABLE[i][0]) {
        const a = BV_TABLE[i - 1];
        const b = BV_TABLE[i];
        const t = (bv - a[0]) / (b[0] - a[0]);
        return 'rgb(' +
          Math.round(a[1] + (b[1] - a[1]) * t) + ',' +
          Math.round(a[2] + (b[2] - a[2]) * t) + ',' +
          Math.round(a[3] + (b[3] - a[3]) * t) + ')';
      }
    }
    return 'rgb(255,142,68)';
  }

  /* ---------- преобразования координат звёзд ---------- */

  function starAltAz(ra, dec, lst, lat) {
    const H = (lst - ra) * DEG;
    const d = dec * DEG;
    const l = lat * DEG;

    const sinAlt = Math.sin(l) * Math.sin(d) + Math.cos(l) * Math.cos(d) * Math.cos(H);
    const alt = Math.asin(clamp(sinAlt, -1, 1));

    const cosAz = clamp(
      (Math.sin(d) - Math.sin(l) * sinAlt) / (Math.cos(l) * Math.cos(alt) || 1e-9),
      -1, 1
    );

    let az = Math.acos(cosAz);
    if (Math.sin(H) > 0) az = 2 * Math.PI - az;

    return { alt: alt * RAD, az: az * RAD };
  }

  /** Быстрый вариант: sin/cos склонения и широты переданы заранее. */
  function aaFast(sd, cd, ra, lst, sinLat, cosLat) {
    const H = (lst - ra) * DEG;
    const sinH = Math.sin(H);
    const cosH = Math.cos(H);

    const sinAlt = sinLat * sd + cosLat * cd * cosH;
    const alt = Math.asin(clamp(sinAlt, -1, 1));

    const y = -cd * sinH;
    const x = cosLat * sd - sinLat * cd * cosH;

    let az = Math.atan2(y, x) * RAD;
    if (az < 0) az += 360;

    return [alt * RAD, az];
  }

  /* ---------- галактические координаты ---------- */

  const GAL_RA_NCP = 192.85948;
  const GAL_DEC_NCP = 27.12825;
  const GAL_LON_NCP = 122.93192;
  const SIN_DEC_NCP = Math.sin(GAL_DEC_NCP * DEG);
  const COS_DEC_NCP = Math.cos(GAL_DEC_NCP * DEG);

  function galacticToEquatorial(l, b) {
    const lr = (GAL_LON_NCP - l) * DEG;
    const br = b * DEG;
    const sb = Math.sin(br);
    const cb = Math.cos(br);

    const dec = Math.asin(clamp(SIN_DEC_NCP * sb + COS_DEC_NCP * cb * Math.cos(lr), -1, 1));
    const ra = GAL_RA_NCP + Math.atan2(
      cb * Math.sin(lr),
      COS_DEC_NCP * sb - SIN_DEC_NCP * cb * Math.cos(lr)
    ) * RAD;

    return [wrap360(ra), dec * RAD];
  }

  /* ---------- атмосферное ослабление ---------- */

  function extinction(alt) {
    if (alt <= 0) return 4;
    const s = Math.sin(alt * DEG);
    return 0.24 / (s + 0.025 * Math.exp(-11 * s));
  }

  /* ---------- фоновые слабые звёзды ---------- */

  const FAINT_STARS = [];
  (function buildFaintStars() {
    let seed = 20240101;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

    for (let i = 0; i < 700; i++) {
      FAINT_STARS.push([
        rnd() * 360,
        Math.asin(rnd() * 2 - 1) * RAD,
        4.4 + rnd() * 2.4,
        0.4 + rnd() * 0.9
      ]);
    }
  })();
  /* ---------- глубокий каталог (HYG) ---------- */

  let DEEP_STARS = [];
  let DEEP_SOURCE = '';
  let DEEP_BUSY = false;

  const DEEP_URLS = [
    'https://cdn.jsdelivr.net/npm/d3-celestial@0.7.35/data/stars.6.json',
    'https://cdn.jsdelivr.net/gh/ofrohn/d3-celestial@master/data/stars.6.json',
    'https://raw.githubusercontent.com/ofrohn/d3-celestial/master/data/stars.6.json'
  ];

  /* загрузчик astronomy-engine + IAU-модуль */

  (function () {
    if (window.Astronomy) return;
    const s = document.createElement('script');
    s.async = true;
    s.src = 'https://cdn.jsdelivr.net/npm/astronomy-engine@2/astronomy.browser.min.js';
    document.head.appendChild(s);
  })();

  let IAU_LINES  = null;   // [ [[ra°,dec°],...], ... ]
  let IAU_BOUNDS = null;   // [ [[ra°,dec°],...], ... ]

  const IAU_URLS = [
    'https://cdn.jsdelivr.net/npm/d3-celestial@0.7.35/data/constellations.lines.json',
    'https://cdn.jsdelivr.net/npm/d3-celestial@0.7.35/data/constellations.bounds.json'
  ];

  function loadIAUConstellations() {
    return Promise.all([
      fetchText(IAU_URLS[0], 20000).then(JSON.parse).catch(() => null),
      fetchText(IAU_URLS[1], 20000).then(JSON.parse).catch(() => null)
    ]).then(([lines, bounds]) => {
      if (lines && lines.features) {
        IAU_LINES = [];
        lines.features.forEach(f => {
          const g = f.geometry; if (!g) return;
          const parts = g.type === 'MultiLineString' ? g.coordinates : [g.coordinates];
          parts.forEach(part => {
            if (part.length > 1)
              IAU_LINES.push(part.map(p => [wrap360(p[0]), p[1]]));
          });
        });
      }
      if (bounds && bounds.features) {
        IAU_BOUNDS = [];
        bounds.features.forEach(f => {
          const g = f.geometry;
          if (!g || g.type !== 'MultiPolygon') return;
          g.coordinates.forEach(poly => poly.forEach(ring => {
            IAU_BOUNDS.push(ring.map(p => [wrap360(p[0]), p[1]]));
          }));
        });
      }
      skyCache.key = null;
      drawSky();
      return !!(IAU_LINES || IAU_BOUNDS);
    });
  }


  function nearCurated(ra, dec) {
    const cd = Math.cos(dec * DEG);
    const sd = Math.sin(dec * DEG);

    for (let i = 0; i < STARS.length; i++) {
      const star = STARS[i];
      const cos = clamp(sd * star.sd + cd * star.cd * Math.cos((ra - star.ra) * DEG), -1, 1);
      if (Math.acos(cos) * RAD < 0.22) return true;
    }
    return false;
  }

  function setStarCount() {
    const el = $('#starCount');
    if (!el) return;
    el.textContent = DEEP_STARS.length ? (STARS.length + DEEP_STARS.length) : STARS.length;
  }

  function loadDeepStars(index) {
    index = index || 0;
    if (DEEP_BUSY) return Promise.resolve(false);

    if (index >= DEEP_URLS.length) {
      const note = $('#skyNote');
      if (note) {
        note.innerHTML = '<b style="color:var(--am)">Каталог HYG недоступен.</b> Работает опорный набор BSC5 (' +
          STARS.length + ' звёзд) + фоновое поле. Нажмите «Загрузить каталог звёзд», когда появится сеть.';
      }
      return Promise.resolve(false);
    }

    DEEP_BUSY = true;
    const note = $('#skyNote');
    if (note) note.innerHTML = '<span style="color:var(--cy)">Загрузка каталога звёзд…</span>';

    return fetchText(DEEP_URLS[index], 25000)
      .then(text => {
        const json = JSON.parse(text);
        const features = json.features || json;
        const out = [];
        let maxRa = 0;

        for (let k = 0; k < features.length; k++) {
          const feature = features[k];
          const geometry = feature.geometry;
          const props = feature.properties || {};
          if (!geometry || !geometry.coordinates) continue;

          const ra = +geometry.coordinates[0];
          const dec = +geometry.coordinates[1];
          if (!isFinite(ra) || !isFinite(dec)) continue;

          let mag = parseFloat(props.mag != null ? props.mag : (props.vmag != null ? props.vmag : props.V));
          let bv = parseFloat(props.bv != null ? props.bv : (props.ci != null ? props.ci : props.BV));
          if (!isFinite(mag)) continue;
          if (!isFinite(bv)) bv = 0.65;

          if (ra > maxRa) maxRa = ra;
          out.push([ra, dec, mag, bv]);
        }

        if (out.length < 200) throw new Error('слишком мало записей');

        if (maxRa <= 24.001) {
          out.forEach(star => { star[0] = wrap360(star[0] * 15); });
        }

        const filtered = out.filter(star =>
          star[1] >= -90 && star[1] <= 90 && !nearCurated(star[0], star[1])
        );
        filtered.sort((a, b) => a[2] - b[2]);

        DEEP_STARS = filtered.map(star => ({
          ra: star[0],
          dec: star[1],
          mag: star[2],
          bv: star[3],
          sd: Math.sin(star[1] * DEG),
          cd: Math.cos(star[1] * DEG)
        }));

        DEEP_SOURCE = DEEP_URLS[index].indexOf('npm') >= 0
          ? 'HYG/BSC5 · jsDelivr'
          : 'HYG/BSC5 · GitHub';

        DEEP_BUSY = false;
        skyCache.key = null;
        setStarCount();

        if (note) {
          note.innerHTML = '<b style="color:var(--gr)">Каталог загружен:</b> ' + DEEP_STARS.length +
            ' звёзд до 6.5<sup>m</sup> (' + DEEP_SOURCE + ') + опорные ' + STARS.length +
            ' ярких. Цвет — по индексу B−V, блеск ослаблен атмосферой у горизонта.';
        }

        toast('Каталог звёзд: +' + DEEP_STARS.length + ' объектов (HYG / BSC5)', 'ok');
        return true;
      })
      .catch(() => {
        DEEP_BUSY = false;
        return loadDeepStars(index + 1);
      });
  }

  /* Моря (лат, lon, радиус в градусах) */
  const LUNAR_MARIA = [
    [32.8, -15.6, 16], [28.0, 17.5, 11], [8.5, 31.4, 13], [-7.8, 51.3, 11], [-15.2, 35.5, 7],
    [17.0, 59.1, 8], [-21.3, -16.6, 10], [-24.3, -38.1, 7], [18.4, -57.4, 20], [56.0, -1.4, 8],
    [-2.4, 1.7, 4], [13.3, 3.6, 6], [6.8, 68.4, 7], [-1.1, 65.1, 4], [-10.0, -23.1, 6],
    [7.5, -30.9, 7], [10.9, -8.8, 4], [45.9, -45.0, 6], [38.2, 29.4, 6], [22.6, 67.8, 4],
    [27.2, 27.2, 5], [-35.4, -44.0, 6], [13.3, 86.1, 5], [1.3, 87.5, 4], [-46.0, 10.0, 7], [14.1, 25.2, 3]
  ];

  /* Кратеры (лат, lon, радиус в градусах) */
  const LUNAR_CRATERS = [
    [-43.3, -11.4, 1.9], [9.6, -20.1, 1.6], [8.1, -38.0, 1.2], [23.7, -47.5, 1.2], [51.6, -9.4, 1.3],
    [-5.4, -68.3, 2.2], [-8.9, 61.0, 1.6], [-11.4, 23.6, 1.6], [32.5, 54.2, 1.3], [16.1, 46.9, 1.0],
    [-25.4, 60.8, 1.7], [-58.8, -14.4, 2.2], [-11.2, 4.0, 1.3], [-9.2, -1.8, 1.9], [-13.4, -2.8, 1.5],
    [-18.2, -1.9, 1.3], [31.9, 29.9, 1.3], [53.6, 56.5, 1.3], [46.7, 44.4, 1.3], [46.7, 39.1, 1.1],
    [-5.5, 4.9, 1.5], [-20.8, -22.4, 1.1], [-17.5, -40.0, 1.6], [-44.4, -55.1, 1.6], [3.5, -74.6, 1.6],
    [-66.5, -68.0, 1.6], [-42.0, 14.0, 1.3], [-28.0, 3.4, 1.1], [3.0, -5.0, 1.2], [25.0, -29.0, 1.2],
    [-14.0, -40.0, 1.2], [71.0, -32.0, 1.2], [-70.0, 20.0, 1.2]
  ];

  /** Ортографическая проекция точки диска Луны на плоскость экрана. */
  function selProj(lat, lon, R) {
    const la = lat * DEG;
    const lo = lon * DEG;
    const z0 = Math.cos(la) * Math.cos(lo);
    if (z0 <= 0.02) return null;

    return {
      x: -(Math.cos(la) * Math.sin(lo)) * R,
      y: -(Math.sin(la)) * R,
      z: z0
    };
  }

  function drawMoonDisc(ctx, cx, cy, R, view, detail) {
    if (!view) return;

    const sunRot = view.sunRot || 0;
    const northRot = view.northRot || 0;
    const cosI = Math.cos(view.phaseAng || Math.PI);
    let th, px, py;

    /* --- тёмный диск под освещённой частью --- */
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, 7);
    ctx.closePath();

    const baseGrad = ctx.createRadialGradient(cx - R * 0.2, cy - R * 0.25, R * 0.1, cx, cy, R);
    baseGrad.addColorStop(0, '#2a2f3d');
    baseGrad.addColorStop(1, '#10131b');
    ctx.fillStyle = baseGrad;
    ctx.fill();
    ctx.restore();

    /* --- новолуние: только тонкий контур --- */
    if (view.illum < 0.004) {
      ctx.strokeStyle = 'rgba(150,180,220,.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, 7);
      ctx.stroke();
      return;
    }

    ctx.save();
    ctx.beginPath();

    /* внешний край освещённой полусферы */
    for (th = -90; th <= 90; th += 2) {
      const t = th * DEG;
      px = cx + Math.cos(sunRot) * R * Math.cos(t) - Math.sin(sunRot) * R * Math.sin(t);
      py = cy + Math.sin(sunRot) * R * Math.cos(t) + Math.cos(sunRot) * R * Math.sin(t);
      th === -90 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
    }

    /* терминатор (эллипс) */
    for (th = 90; th >= -90; th -= 2) {
      const t = th * DEG;
      const ex = R * cosI * Math.cos(t);
      const ey = R * Math.sin(t);
      px = cx + Math.cos(sunRot) * ex - Math.sin(sunRot) * ey;
      py = cy + Math.sin(sunRot) * ex + Math.cos(sunRot) * ey;
      ctx.lineTo(px, py);
    }

    ctx.closePath();
    ctx.clip();

    /* --- поверхность --- */
    const surfaceGrad = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.35, R * 0.08, cx, cy, R * 1.05);
    surfaceGrad.addColorStop(0, '#fbfcff');
    surfaceGrad.addColorStop(0.45, '#e6ebf6');
    surfaceGrad.addColorStop(0.8, '#c3cad9');
    surfaceGrad.addColorStop(1, '#8e97ad');
    ctx.fillStyle = surfaceGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, 7);
    ctx.fill();

    /* --- детализация --- */
    if (detail) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(northRot + Math.PI / 2);

      /* моря */
      for (let i = 0; i < LUNAR_MARIA.length; i++) {
        const m = LUNAR_MARIA[i];
        const p = selProj(m[0], m[1], R);
        if (!p) continue;

        const rx = Math.max(0.6, m[2] * DEG * R * p.z);
        const ry = Math.max(0.6, m[2] * DEG * R);
        ctx.globalAlpha = 0.5;
        ctx.fillStyle = '#7d8598';
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, rx, ry, Math.atan2(p.y, p.x), 0, 7);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      /* кратеры */
      for (let i = 0; i < LUNAR_CRATERS.length; i++) {
        const k = LUNAR_CRATERS[i];
        const p = selProj(k[0], k[1], R);
        if (!p) continue;

        const kr = Math.max(0.7, k[2] * DEG * R * p.z);
        ctx.fillStyle = 'rgba(255,255,255,.45)';
        ctx.beginPath();
        ctx.arc(p.x, p.y, kr, 0, 7);
        ctx.fill();

        ctx.fillStyle = 'rgba(70,78,95,.5)';
        ctx.beginPath();
        ctx.arc(p.x - kr * 0.15, p.y - kr * 0.15, kr * 0.72, 0, 7);
        ctx.fill();
      }

      /* лучевая система Тихо */
      const tycho = selProj(-43.3, -11.4, R);
      if (tycho) {
        ctx.strokeStyle = 'rgba(255,255,255,.28)';
        ctx.lineWidth = Math.max(0.7, R * 0.011);
        for (let i = 0; i < 10; i++) {
          const a = (i / 10) * Math.PI * 2 + 0.3;
          const len = R * (0.9 + 0.5 * Math.sin(i * 2.7));
          ctx.beginPath();
          ctx.moveTo(tycho.x, tycho.y);
          ctx.lineTo(tycho.x + Math.cos(a) * len, tycho.y + Math.sin(a) * len);
          ctx.stroke();
        }
      }

      ctx.restore();

      /* затемнение к лимбу */
      const limbGrad = ctx.createRadialGradient(cx, cy, R * 0.55, cx, cy, R);
      limbGrad.addColorStop(0, 'rgba(0,0,0,0)');
      limbGrad.addColorStop(1, 'rgba(10,14,26,.5)');
      ctx.fillStyle = limbGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, 7);
      ctx.fill();
    }

    ctx.restore();

    /* --- светлая кромка терминатора --- */
    ctx.save();
    ctx.beginPath();
    for (th = -86; th <= 86; th += 4) {
      const t = th * DEG;
      px = cx + Math.cos(sunRot) * R * Math.cos(t) - Math.sin(sunRot) * R * Math.sin(t);
      py = cy + Math.sin(sunRot) * R * Math.cos(t) + Math.cos(sunRot) * R * Math.sin(t);
      th === -86 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
    }
    ctx.strokeStyle = 'rgba(255,255,255,.45)';
    ctx.lineWidth = Math.max(0.7, R * 0.018);
    ctx.stroke();
    ctx.restore();
  }

  const skyCanvas = $('#sky');
  const skyCtx = skyCanvas ? skyCanvas.getContext('2d') : null;

  function fitCanvas(cv) {
    if (!cv) return { w: 0, h: 0, dpr: 1 };
    const rect = cv.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (!rect.width || !rect.height) return { w: 0, h: 0, dpr };

    const W = Math.max(10, Math.round(rect.width * dpr));
    const H = Math.max(10, Math.round(rect.height * dpr));

    if (cv.width !== W || cv.height !== H) {
      cv.width = W;
      cv.height = H;
      cv.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    return { w: rect.width, h: rect.height, dpr };
  }

  /** Проекция азимут/высота на диск небесной сферы. */
  function projectAzEl(az, el, cx, cy, R) {
    const r = R * (90 - el) / 90;
    const a = (az - 90) * DEG;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  }

  const skyCache = { cv: null, ctx: null, key: null, w: 0, h: 0 };

  function getSkyLayer(w, h, dpr, cx, cy, R, lst, lat) {
    const q = Math.round(lst * 50) / 50;
    const key = [
      q.toFixed(2), lat.toFixed(3), Math.round(w), Math.round(h), dpr,
      STATE.sky.cons ? 1 : 0, STATE.sky.mw ? 1 : 0, STATE.sky.names ? 1 : 0,
      STATE.sky.deep ? 1 : 0, STATE.sky.cnames ? 1 : 0,
      STATE.magLim.toFixed(1), DEEP_STARS.length
    ].join('|');

    if (skyCache.key === key && skyCache.cv) return skyCache.cv;

    if (!skyCache.cv) {
      skyCache.cv = document.createElement('canvas');
      skyCache.ctx = skyCache.cv.getContext('2d');
    }

    const W = Math.round(w * dpr);
    const H = Math.round(h * dpr);
    if (skyCache.cv.width !== W || skyCache.cv.height !== H) {
      skyCache.cv.width = W;
      skyCache.cv.height = H;
    }

    const ctx = skyCache.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    drawStaticSky(ctx, w, h, cx, cy, R, q, lat);

    skyCache.key = key;
    return skyCache.cv;
  }

  function drawStaticSky(ctx, w, h, cx, cy, R, lst, lat) {
    const sinLat = Math.sin(lat * DEG);
    const cosLat = Math.cos(lat * DEG);
    const scale = R / 330;
    const lim = STATE.magLim;
    let i, aa, q;

    /* --- Млечный Путь --- */
    if (STATE.sky.mw) {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      const bands = [
        [-13, 0.030], [-9, 0.045], [-5, 0.062], [-2, 0.075], [0, 0.085],
        [2, 0.075], [5, 0.062], [9, 0.045], [13, 0.030]
      ];

      for (let bi = 0; bi < bands.length; bi++) {
        const b = bands[bi][0];
        const alpha = bands[bi][1];
        ctx.beginPath();

        let started = false;
        let prev = null;

        for (let l = 0; l <= 360; l += 2.5) {
          const eq = galacticToEquatorial(l, b);
          aa = starAltAz(eq[0], eq[1], lst, lat);
          if (aa.alt < -3) { started = false; prev = null; continue; }

          q = projectAzEl(aa.az, aa.alt, cx, cy, R);
          if (prev && Math.hypot(q[0] - prev[0], q[1] - prev[1]) > R * 0.55) started = false;

          if (started) ctx.lineTo(q[0], q[1]);
          else { ctx.moveTo(q[0], q[1]); started = true; }
          prev = q;
        }

        ctx.lineWidth = R * 0.055;
        ctx.strokeStyle = 'rgba(178,203,240,' + alpha + ')';
        ctx.stroke();
      }

      /* осевая полоса галактики */
      ctx.beginPath();
      let started = false;
      let prev = null;

      for (let l = -45; l <= 45; l += 2.5) {
        const eq = galacticToEquatorial(wrap360(l), 0);
        aa = starAltAz(eq[0], eq[1], lst, lat);
        if (aa.alt < -3) { started = false; prev = null; continue; }

        q = projectAzEl(aa.az, aa.alt, cx, cy, R);
        if (prev && Math.hypot(q[0] - prev[0], q[1] - prev[1]) > R * 0.55) started = false;

        if (started) ctx.lineTo(q[0], q[1]);
        else { ctx.moveTo(q[0], q[1]); started = true; }
        prev = q;
      }

      ctx.lineWidth = R * 0.115;
      ctx.strokeStyle = 'rgba(200,214,245,.055)';
      ctx.stroke();
    }

    /* --- звёзды --- */
    if (STATE.sky.deep && DEEP_STARS.length) {
      for (i = 0; i < DEEP_STARS.length; i++) {
        const s = DEEP_STARS[i];
        if (s.mag > lim) break;

        const r2 = aaFast(s.sd, s.cd, s.ra, lst, sinLat, cosLat);
        if (r2[0] < 0.2) continue;

        const ex = extinction(r2[0]);
        const m = s.mag + ex;
        if (m > lim + 0.6) continue;

        q = projectAzEl(r2[1], r2[0], cx, cy, R);
        const size = clamp(2.35 * Math.pow(10, -0.135 * m), 0.32, 3.4) * scale;

        ctx.globalAlpha = clamp(1.18 - 0.145 * m, 0.10, 1);
        ctx.fillStyle = bvColor(s.bv);
        ctx.beginPath();
        ctx.arc(q[0], q[1], size, 0, 7);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    } else {
      for (i = 0; i < FAINT_STARS.length; i++) {
        const fs = FAINT_STARS[i];
        if (fs[2] > lim) continue;

        aa = starAltAz(fs[0], fs[1], lst, lat);
        if (aa.alt < 0.5) continue;

        q = projectAzEl(aa.az, aa.alt, cx, cy, R);
        ctx.globalAlpha = clamp((6.6 - fs[2]) / 4.2, 0.04, 0.42) * clamp(aa.alt / 8, 0, 1);
        ctx.fillStyle = bvColor(fs[3]);
        ctx.beginPath();
        ctx.arc(q[0], q[1], 0.85 * scale, 0, 7);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    /* линии созвездий: IAU */
    if (STATE.sky.cons) {
      if (IAU_LINES) {
        drawConstellationIAU(ctx, cx, cy, R, lst, lat, scale);
        if (IAU_BOUNDS) drawConstellationBoundsIAU(ctx, cx, cy, R, lst, lat, scale);
      } else {
        ctx.lineWidth = Math.max(0.85, 1.05 * scale);
        ctx.lineCap = 'round';

        for (i = 0; i < CONSTELLATION_LINES.length; i++) {
          const A = STARS[CONSTELLATION_LINES[i][0]];
          const B = STARS[CONSTELLATION_LINES[i][1]];
          if (!A || !B) continue;

          const pa = aaFast(A.sd, A.cd, A.ra, lst, sinLat, cosLat);
          const pb = aaFast(B.sd, B.cd, B.ra, lst, sinLat, cosLat);
          if (pa[0] < -0.5 || pb[0] < -0.5) continue;

          const qa = projectAzEl(pa[1], pa[0], cx, cy, R);
          const qb = projectAzEl(pb[1], pb[0], cx, cy, R);
          if (Math.hypot(qa[0] - qb[0], qa[1] - qb[1]) > R * 0.95) continue;

          const hi = Math.min(pa[0], pb[0]);
          ctx.strokeStyle = 'rgba(122,186,255,' + (0.14 + 0.16 * clamp(hi / 45, 0, 1)) + ')';
          ctx.beginPath();
          ctx.moveTo(qa[0], qa[1]);
          ctx.lineTo(qb[0], qb[1]);
          ctx.stroke();
        }
      }
    }

    /* яркие звёзды и подписи  */
    const showNames = STATE.sky.names && R > 110;

    for (i = 0; i < STARS.length; i++) {
      const st = STARS[i];
      if (st.mag > lim + 0.4) continue;

      const sa = aaFast(st.sd, st.cd, st.ra, lst, sinLat, cosLat);
      if (sa[0] < -0.6) continue;

      const ext = extinction(sa[0]);
      const mm = st.mag + ext;
      q = projectAzEl(sa[1], sa[0], cx, cy, R);

      const rad = clamp(2.9 * Math.pow(10, -0.135 * mm), 0.45, 4.6) * scale;
      const col = bvColor(st.bv);

      ctx.globalAlpha = clamp(1.2 - 0.13 * mm, 0.12, 1);

      /* ореол у ярких звёзд */
      if (mm < 1.8) {
        const halo = ctx.createRadialGradient(q[0], q[1], 0, q[0], q[1], rad * 5.5);
        halo.addColorStop(0, col);
        halo.addColorStop(0.28, 'rgba(200,220,255,.20)');
        halo.addColorStop(1, 'rgba(160,200,255,0)');
        ctx.globalAlpha *= 0.55;
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(q[0], q[1], rad * 5.5, 0, 7);
        ctx.fill();
        ctx.globalAlpha = clamp(1.2 - 0.13 * mm, 0.12, 1);
      }

      /* диск звезды */
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(q[0], q[1], rad, 0, 7);
      ctx.fill();

      /* дифракционные лучи у самых ярких */
      if (mm < 0.9) {
        ctx.globalAlpha *= 0.30;
        ctx.strokeStyle = col;
        ctx.lineWidth = Math.max(0.5, 0.7 * scale);

        const L = rad * 4.2;
        ctx.beginPath();
        ctx.moveTo(q[0] - L, q[1]);
        ctx.lineTo(q[0] + L, q[1]);
        ctx.moveTo(q[0], q[1] - L);
        ctx.lineTo(q[0], q[1] + L);
        ctx.stroke();
      }

      ctx.globalAlpha = 1;

      /* подпись яркой звезды */
      if (showNames && st.mag < 2.1 && sa[0] > 2) {
        const nm = STAR_NAMES[st.id];
        if (nm && nm.indexOf('Альфа') !== 0 && nm.indexOf('Альфа') < 0) {
          ctx.font = (9 * Math.max(0.85, scale)).toFixed(1) + 'px "JetBrains Mono"';
          ctx.fillStyle = 'rgba(178,206,242,.55)';
          ctx.textAlign = 'left';
          ctx.fillText(nm, q[0] + rad + 4, q[1] + 3);
        }
      }
    }

    /* названия созвездий  */
    if (STATE.sky.cnames) {
      ctx.font = '600 ' + (10 * Math.max(0.85, scale)).toFixed(1) + 'px Manrope, sans-serif';
      ctx.textAlign = 'center';

      for (i = 0; i < CONSTELLATION_NAMES.length; i++) {
        const cn = CONSTELLATION_NAMES[i];
        aa = starAltAz(cn.ra, cn.dec, lst, lat);
        if (aa.alt < 6) continue;

        q = projectAzEl(aa.az, aa.alt, cx, cy, R);
        ctx.fillStyle = 'rgba(140,180,235,' + (0.16 + 0.16 * clamp(aa.alt / 50, 0, 1)) + ')';
        ctx.fillText(cn.name.toUpperCase(), q[0], q[1]);
      }
    }

    ctx.globalAlpha = 1;
  }

  /* отрисовка линий и границ созвездий IAU */

  function drawConstellationIAU(ctx, cx, cy, R, lst, lat, scale) {
    if (!IAU_LINES) return;
    ctx.lineWidth = Math.max(0.85, 1.05 * scale);
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(122,186,255,.24)';

    for (let i = 0; i < IAU_LINES.length; i++) {
      const seg = IAU_LINES[i];
      ctx.beginPath();
      let started = false, prevQ = null;

      for (let k = 0; k < seg.length; k++) {
        const aa = starAltAz(seg[k][0], seg[k][1], lst, lat);
        if (aa.alt < -2) { started = false; prevQ = null; continue; }
        const q = projectAzEl(aa.az, aa.alt, cx, cy, R);
        if (prevQ && Math.hypot(q[0] - prevQ[0], q[1] - prevQ[1]) > R * 0.9) started = false;
        if (started) ctx.lineTo(q[0], q[1]);
        else { ctx.moveTo(q[0], q[1]); started = true; }
        prevQ = q;
      }
      if (started) ctx.stroke();
    }
  }

  function drawConstellationBoundsIAU(ctx, cx, cy, R, lst, lat, scale) {
    if (!IAU_BOUNDS) return;
    ctx.lineWidth = Math.max(0.6, 0.8 * scale);
    ctx.setLineDash([3, 5]);
    ctx.strokeStyle = 'rgba(120,170,255,.07)';

    for (let i = 0; i < IAU_BOUNDS.length; i++) {
      const ring = IAU_BOUNDS[i];
      ctx.beginPath();
      let started = false, prevQ = null;

      for (let k = 0; k < ring.length; k++) {
        const aa = starAltAz(ring[k][0], ring[k][1], lst, lat);
        if (aa.alt < -2) { started = false; prevQ = null; continue; }
        const q = projectAzEl(aa.az, aa.alt, cx, cy, R);
        if (prevQ && Math.hypot(q[0] - prevQ[0], q[1] - prevQ[1]) > R * 0.9) started = false;
        if (started) ctx.lineTo(q[0], q[1]);
        else { ctx.moveTo(q[0], q[1]); started = true; }
        prevQ = q;
      }
      if (started) ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  /* ---------- главный рендер неба ---------- */

  function drawSky() {
    if (!skyCtx) return;

    try {
      const wh = fitCanvas(skyCanvas);
      const w = wh.w;
      const h = wh.h;
      if (w < 20 || h < 20) return;

      const dpr = wh.dpr || 1;
      const cx = w / 2;
      const cy = h / 2;
      const R = Math.min(w, h) / 2 - 26;
      let i, q, z;

      const pass = STATE.activePass;
      const t = STATE.followLive
        ? Date.now()
        : (pass ? clamp(STATE.skyT, pass.t0 - 120000, pass.t1 + 120000) : STATE.skyT);

      const time = new Date(t);
      const lst = wrap360(satellite.gstime(time) * RAD + STATE.obs.lon);
      const lat = STATE.obs.lat;

      skyCtx.clearRect(0, 0, w, h);

      /* фон неба */
      const bg = skyCtx.createRadialGradient(cx, cy * 0.8, R * 0.05, cx, cy, R * 1.25);
      bg.addColorStop(0, '#0a1226');
      bg.addColorStop(0.5, '#060b17');
      bg.addColorStop(1, '#02040a');
      skyCtx.fillStyle = bg;
      skyCtx.beginPath();
      skyCtx.arc(cx, cy, R, 0, 7);
      skyCtx.fill();

      skyCtx.save();
      skyCtx.beginPath();
      skyCtx.arc(cx, cy, R, 0, 7);
      skyCtx.clip();

      /* статический слой (звёзды, Млечный Путь, созвездия) */
      const layer = getSkyLayer(w, h, dpr, cx, cy, R, lst, lat);
      if (layer) skyCtx.drawImage(layer, 0, 0, w, h);

      /* --- планеты --- */
      if (STATE.sky.planets) {
        for (i = 0; i < PLANETS.length; i++) {
          try {
            const pe = planetEcef(PLANETS[i], time);
            if (!pe) continue;

            const pl = lookEcf(STATE.obs, pe);
            if (pl.el < 0) continue;

            q = projectAzEl(pl.az, pl.el, cx, cy, R);
            const psz = clamp(2.5 - PLANETS[i].mag * 0.35, 1.6, 4.2);

            skyCtx.fillStyle = PLANETS[i].c;
            skyCtx.shadowColor = PLANETS[i].c;
            skyCtx.shadowBlur = 10;
            skyCtx.beginPath();
            skyCtx.arc(q[0], q[1], psz, 0, 7);
            skyCtx.fill();
            skyCtx.shadowBlur = 0;

            if (R > 110) {
              skyCtx.font = '9px "JetBrains Mono"';
              skyCtx.fillStyle = PLANETS[i].c;
              skyCtx.textAlign = 'center';
              skyCtx.fillText(PLANETS[i].ru, q[0], q[1] - psz - 5);
            }
          } catch (e) {}
        }
      }

      /* --- Луна --- */
      const mv = moonView(time, STATE.obs);
      if (mv && mv.look.el > 0) {
        q = projectAzEl(mv.look.az, mv.look.el, cx, cy, R);
        const rr = clamp(R * (mv.radiusDeg / 90) * 2.6, 3.4, 14);

        const glow = skyCtx.createRadialGradient(q[0], q[1], 0, q[0], q[1], rr * 3.4);
        glow.addColorStop(0, 'rgba(220,235,255,.3)');
        glow.addColorStop(1, 'rgba(220,235,255,0)');
        skyCtx.fillStyle = glow;
        skyCtx.beginPath();
        skyCtx.arc(q[0], q[1], rr * 3.4, 0, 7);
        skyCtx.fill();

        drawMoonDisc(skyCtx, q[0], q[1], rr, mv, rr > 26);

        if (R > 110) {
          skyCtx.font = '9px "JetBrains Mono"';
          skyCtx.fillStyle = 'rgba(200,220,255,.75)';
          skyCtx.textAlign = 'center';
          skyCtx.fillText('ЛУНА ' + (mv.illum * 100).toFixed(0) + '%', q[0], q[1] + rr + 12);
        }
      }

      /* --- Солнце --- */
      const sunEcfNow = sunEcef(time);
      const sunLook = lookEcf(STATE.obs, sunEcfNow);
      if (sunLook.el > -4) {
        q = projectAzEl(sunLook.az, Math.max(sunLook.el, 0.3), cx, cy, R);
        const sr = R * (0.2665 / 90) * 2.6;

        const sunGrad = skyCtx.createRadialGradient(q[0], q[1], 0, q[0], q[1], sr * 5);
        sunGrad.addColorStop(0, 'rgba(255,228,165,.95)');
        sunGrad.addColorStop(0.2, 'rgba(255,180,80,.4)');
        sunGrad.addColorStop(1, 'rgba(255,150,40,0)');
        skyCtx.fillStyle = sunGrad;
        skyCtx.beginPath();
        skyCtx.arc(q[0], q[1], sr * 5, 0, 7);
        skyCtx.fill();

        skyCtx.fillStyle = '#fff4d4';
        skyCtx.beginPath();
        skyCtx.arc(q[0], q[1], Math.max(sr, 2.6), 0, 7);
        skyCtx.fill();

        if (R > 110) {
          skyCtx.font = '9px "JetBrains Mono"';
          skyCtx.fillStyle = 'rgba(255,220,160,.85)';
          skyCtx.textAlign = 'center';
          skyCtx.fillText('СОЛНЦЕ', q[0], q[1] - sr - 7);
        }
      }

      /* --- траектория выбранного пролёта --- */
      if (pass && pass.sky && pass.sky.length > 1) {
        skyCtx.lineCap = 'round';
        skyCtx.lineJoin = 'round';

        skyCtx.beginPath();
        for (i = 0; i < pass.sky.length; i++) {
          z = projectAzEl(pass.sky[i].az, pass.sky[i].el, cx, cy, R);
          i ? skyCtx.lineTo(z[0], z[1]) : skyCtx.moveTo(z[0], z[1]);
        }

        skyCtx.strokeStyle = 'rgba(56,232,255,.3)';
        skyCtx.lineWidth = 6;
        skyCtx.stroke();

        skyCtx.strokeStyle = '#fff';
        skyCtx.lineWidth = 1.6;
        skyCtx.globalAlpha = 0.9;
        skyCtx.stroke();
        skyCtx.globalAlpha = 1;

        /* точки траектории */
        for (i = 0; i < pass.sky.length; i += 4) {
          const p = pass.sky[i];
          z = projectAzEl(p.az, p.el, cx, cy, R);
          skyCtx.fillStyle = 'hsla(' + (190 - p.el * 1.4) + ',95%,' + (58 + p.el * 0.2) + '%,.85)';
          skyCtx.beginPath();
          skyCtx.arc(z[0], z[1], 1.7, 0, 7);
          skyCtx.fill();
        }

        /* ключевые точки: восход / максимум / заход */
        let maxPoint = pass.sky[0];
        for (i = 1; i < pass.sky.length; i++) {
          if (pass.sky[i].el > maxPoint.el) maxPoint = pass.sky[i];
        }

        [
          [pass.sky[0], 'A', '#4ade80'],
          [maxPoint, 'МАКС', '#ffb347'],
          [pass.sky[pass.sky.length - 1], 'Z', '#ff6b6b']
        ].forEach(marker => {
          z = projectAzEl(marker[0].az, marker[0].el, cx, cy, R);

          skyCtx.fillStyle = marker[2];
          skyCtx.beginPath();
          skyCtx.arc(z[0], z[1], 4.4, 0, 7);
          skyCtx.fill();

          skyCtx.strokeStyle = 'rgba(255,255,255,.6)';
          skyCtx.lineWidth = 1.2;
          skyCtx.stroke();

          skyCtx.font = '9px "JetBrains Mono"';
          skyCtx.textAlign = 'center';
          skyCtx.fillStyle = 'rgba(230,240,255,.9)';
          skyCtx.fillText(marker[1], z[0], z[1] - 9);

          skyCtx.fillStyle = 'rgba(150,175,215,.8)';
          skyCtx.fillText(fmt.ts.format(new Date(marker[0].t)), z[0], z[1] + 15);
        });

        /* текущее положение спутника */
        const clampedT = clamp(t, pass.t0, pass.t1);
        const frac = (clampedT - pass.t0) / ((pass.t1 - pass.t0) || 1);
        const current = pass.sky[clamp(Math.round(frac * (pass.sky.length - 1)), 0, pass.sky.length - 1)];

        if (current) {
          z = projectAzEl(current.az, current.el, cx, cy, R);

          const markerGlow = skyCtx.createRadialGradient(z[0], z[1], 0, z[0], z[1], 18);
          markerGlow.addColorStop(0, pass.color);
          markerGlow.addColorStop(1, 'rgba(0,0,0,0)');
          skyCtx.globalAlpha = 0.55;
          skyCtx.fillStyle = markerGlow;
          skyCtx.beginPath();
          skyCtx.arc(z[0], z[1], 18, 0, 7);
          skyCtx.fill();
          skyCtx.globalAlpha = 1;

          skyCtx.fillStyle = '#fff';
          skyCtx.beginPath();
          skyCtx.arc(z[0], z[1], 3.6, 0, 7);
          skyCtx.fill();
        }

        /* врезка сближения со светилом */
        if (mv && mv.look.el > 0 && pass.rec) {
          const se = satelliteEcf(pass.rec, new Date(clampedT));
          if (se) {
            const satLook = lookEcf(STATE.obs, se);
            const sep = Math.acos(clamp(
              Math.sin(satLook.el * DEG) * Math.sin(mv.look.el * DEG) +
              Math.cos(satLook.el * DEG) * Math.cos(mv.look.el * DEG) *
              Math.cos((satLook.az - mv.look.az) * DEG),
              -1, 1
            )) * RAD;

            if (sep < 16) drawCloseupInset(w, h, satLook, mv, pass, sep);
          }
        }
      }

      skyCtx.restore();

      /* --- сетка высоты/азимута --- */
      if (STATE.sky.grid) {
        skyCtx.strokeStyle = 'rgba(140,190,255,.14)';
        skyCtx.lineWidth = 1;

        [0, 30, 60].forEach(alt => {
          skyCtx.beginPath();
          skyCtx.arc(cx, cy, R * (90 - alt) / 90, 0, 7);
          skyCtx.stroke();
        });

        for (let az = 0; az < 360; az += 15) {
          const a1 = projectAzEl(az, 0, cx, cy, R);
          const a2 = projectAzEl(az, 90, cx, cy, R);
          skyCtx.globalAlpha = az % 45 ? 0.06 : 0.18;
          skyCtx.beginPath();
          skyCtx.moveTo(a1[0], a1[1]);
          skyCtx.lineTo(a2[0], a2[1]);
          skyCtx.stroke();
        }
        skyCtx.globalAlpha = 1;
      }

      /* --- обрамление купола --- */
      skyCtx.strokeStyle = 'rgba(56,232,255,.55)';
      skyCtx.lineWidth = 1.6;
      skyCtx.beginPath();
      skyCtx.arc(cx, cy, R, 0, 7);
      skyCtx.stroke();

      /* стороны света */
      skyCtx.font = '700 12px Unbounded, sans-serif';
      skyCtx.textAlign = 'center';
      skyCtx.textBaseline = 'middle';

      [[0, 'С'], [90, 'В'], [180, 'Ю'], [270, 'З']].forEach(dir => {
        z = projectAzEl(dir[0], -5, cx, cy, R);
        skyCtx.fillStyle = dir[1] === 'С' ? '#38e8ff' : 'rgba(200,220,255,.75)';
        skyCtx.fillText(dir[1], z[0], z[1]);
      });

      skyCtx.font = '9px "JetBrains Mono"';
      skyCtx.fillStyle = 'rgba(150,175,215,.45)';
      [[30, '30°'], [60, '60°']].forEach(mark => {
        z = projectAzEl(0, mark[0], cx, cy, R);
        skyCtx.fillText(mark[1], z[0] + 18, z[1]);
      });

      /* --- нижняя строка статуса --- */
      skyCtx.font = '11px "JetBrains Mono"';
      skyCtx.fillStyle = 'rgba(230,240,255,.8)';
      skyCtx.textAlign = 'left';
      skyCtx.textBaseline = 'alphabetic';
      skyCtx.fillText(
        fmt.full.format(time) + ' мест. · ' + time.toISOString().substring(11, 19) + ' UTC · SGP4',
        14, h - 14
      );

      skyCtx.textAlign = 'right';
      const sourceText = DEEP_STARS.length
        ? ('HYG ' + DEEP_STARS.length + ' + BSC ' + STARS.length)
        : ('BSC ' + STARS.length);
      skyCtx.fillText(
        sourceText + ' · до ' + STATE.magLim.toFixed(1) + 'm · ' +
        CONSTELLATION_LINES.length + ' линий · ' +
        CONSTELLATION_NAMES.length + ' созвездий',
        w - 14, h - 14
      );

      /* --- таймлайн --- */
      if (pass) {
        const scrubT = $('#scrubT');
        if (scrubT) {
          scrubT.textContent = formatDuration(clamp(t, pass.t0, pass.t1) - pass.t0) +
                               ' / ' + formatDuration(pass.t1 - pass.t0);
        }

        if (!dragScrub && $('#scrub')) {
          $('#scrub').value = Math.round(
            clamp((t - pass.t0) / ((pass.t1 - pass.t0) || 1), 0, 1) * 1000
          );
        }
      } else {
        const scrubT = $('#scrubT');
        if (scrubT) scrubT.textContent = fmt.ts.format(time);
      }
    } catch (e) {
      console.warn('sky', e);
    }
  }

  /* ---------- врезка «спутник у светила» ---------- */

  function drawCloseupInset(w, h, satLook, moonViewData, pass, sep) {
    const rr = Math.min(w, h) * 0.2;
    const ix = w - rr - 18;
    const iy = rr + 18;
    const FOV = 6;
    const sc = rr / (FOV / 2);

    skyCtx.save();
    skyCtx.beginPath();
    skyCtx.arc(ix, iy, rr, 0, 7);
    skyCtx.clip();

    skyCtx.fillStyle = '#050810';
    skyCtx.fillRect(ix - rr, iy - rr, rr * 2, rr * 2);

    const mr = Math.max(moonViewData.radiusDeg * sc, 3);
    drawMoonDisc(skyCtx, ix, iy, mr, moonViewData, mr > 26);

    const dAz = ((satLook.az - moonViewData.look.az + 540) % 360) - 180;
    const dEl = satLook.el - moonViewData.look.el;

    const sx = clamp(ix + dAz * Math.cos(moonViewData.look.el * DEG) * sc, ix - rr, ix + rr);
    const sy = clamp(iy - dEl * sc, iy - rr, iy + rr);

    skyCtx.fillStyle = '#fff';
    skyCtx.shadowColor = pass.color;
    skyCtx.shadowBlur = 12;
    skyCtx.beginPath();
    skyCtx.arc(sx, sy, 3.2, 0, 7);
    skyCtx.fill();
    skyCtx.shadowBlur = 0;

    skyCtx.restore();

    skyCtx.strokeStyle = 'rgba(56,232,255,.6)';
    skyCtx.lineWidth = 1.4;
    skyCtx.beginPath();
    skyCtx.arc(ix, iy, rr, 0, 7);
    skyCtx.stroke();

    skyCtx.font = '9px "JetBrains Mono"';
    skyCtx.fillStyle = 'rgba(200,225,255,.85)';
    skyCtx.textAlign = 'center';
    skyCtx.fillText('зум 6° · сближение ' + sep.toFixed(3) + '°', ix, iy + rr + 13);
  }

  let dragScrub = false;
  let lastFrameTs = 0;

  on('#scrub', 'pointerdown', () => { dragScrub = true; });
  window.addEventListener('pointerup', () => { dragScrub = false; });

  on('#scrub', 'input', e => {
    const pass = STATE.activePass;
    if (!pass) return;

    STATE.playing = false;
    STATE.followLive = false;
    setPlayUI();

    const liveBtn = $('#liveBtn');
    if (liveBtn) liveBtn.style.borderColor = '';

    STATE.skyT = pass.t0 + (+e.target.value / 1000) * (pass.t1 - pass.t0);
  });

  function setPlayUI() {
    const label = $('#playTxt');
    const button = $('#playBtn');

    if (label) label.textContent = STATE.playing ? 'Пауза' : 'Пуск';
    if (button) {
      button.querySelector('svg').innerHTML = STATE.playing
        ? '<path d="M7 5h4v14H7zM13 5h4v14h-4z"/>'
        : '<path d="M8 5v14l11-7z"/>';
    }
  }

  on('#playBtn', 'click', () => {
    if (!STATE.activePass) {
      toast('Сначала выберите пролёт');
      return;
    }

    STATE.playing = !STATE.playing;
    STATE.followLive = false;

    const liveBtn = $('#liveBtn');
    if (liveBtn) liveBtn.style.borderColor = '';

    setPlayUI();
  });

  on('#liveBtn', 'click', () => {
    STATE.followLive = !STATE.followLive;
    STATE.playing = false;
    setPlayUI();

    const liveBtn = $('#liveBtn');
    if (liveBtn) liveBtn.style.borderColor = STATE.followLive ? 'var(--cy)' : '';

    if (STATE.followLive) {
      const title = $('#skyTitle');
      const sub = $('#skySub');
      if (title) title.textContent = 'НЕБО НАД ТОЧКОЙ';
      if (sub) sub.textContent = 'режим реального времени';
    }

    toast(STATE.followLive ? 'Небо в реальном времени' : 'Режим выбранного пролёта');
  });

  onAll('#speedChips .chip', 'click', e => {
    const chip = e.currentTarget;
    $$('#speedChips .chip').forEach(x => x.classList.remove('on'));
    chip.classList.add('on');
    STATE.speed = +chip.dataset.sp;
  });

  onAll('.chip[data-sky]', 'click', e => {
    const chip = e.currentTarget;
    chip.classList.toggle('on');
    STATE.sky[chip.dataset.sky] = chip.classList.contains('on');
    skyCache.key = null;
    drawSky();

    if (chip.dataset.sky === 'deep' && STATE.sky.deep && !DEEP_STARS.length && !DEEP_BUSY) {
      loadDeepStars(0);
    }
  });

  on('#magLim', 'input', e => {
    STATE.magLim = (+e.target.value) / 10;
    const label = $('#magLimVal');
    if (label) label.innerHTML = STATE.magLim.toFixed(1) + '<sup>m</sup>';
    skyCache.key = null;
    drawSky();
  });

  on('#deepReload', 'click', () => {
    if (DEEP_BUSY) {
      toast('Каталог уже загружается…');
      return;
    }
    DEEP_STARS = [];
    skyCache.key = null;
    loadDeepStars(0);
  });

  function startSkyLoop() {
    lastFrameTs = performance.now();

    function step(ts) {
      const dt = Math.min(140, ts - lastFrameTs);
      lastFrameTs = ts;

      const pass = STATE.activePass;

      if (pass && STATE.playing && !STATE.followLive) {
        if (STATE.skyT < pass.t0) STATE.skyT = pass.t0;
        STATE.skyT += dt * STATE.speed;

        if (STATE.skyT > pass.t1) {
          STATE.skyT = pass.t1;
          STATE.playing = false;
          setPlayUI();
        }
      }

      const panel = $('#tp-sky');
      if (panel && panel.classList.contains('on')) drawSky();

      requestAnimationFrame(step);
    }

    requestAnimationFrame(step);
  }

  function look(rec, obs, date) {
    const ecf = satelliteEcf(rec, date);
    return ecf ? lookEcf(obs, ecf) : null;
  }

  /** Двоичный поиск корня монотонной функции. */
  function bisect(fn, a, b, iterations) {
    let lo = a;
    let hi = b;

    for (let i = 0; i < (iterations || 34); i++) {
      const mid = (lo + hi) / 2;
      if (fn(mid) > 0) hi = mid;
      else lo = mid;
    }
    return (lo + hi) / 2;
  }

  function goldenSection(fn, a, b, iterations) {
    const gr = (Math.sqrt(5) - 1) / 2;
    let c = b - gr * (b - a);
    let d = a + gr * (b - a);

    for (let i = 0; i < (iterations || 40); i++) {
      if (fn(c) < fn(d)) {
        b = d;
        d = c;
        c = b - gr * (b - a);
      } else {
        a = c;
        c = d;
        d = a + gr * (b - a);
      }
    }
    return (a + b) / 2;
  }

  function satelliteLook(rec, obs, date) {
    return look(rec, obs, date);
  }

  async function computePasses(rec, obs, startMs, endMs, options, onProgress) {
    const step = (options.step || 30) * 1000;
    const minEl = options.minEl || 0;
    const passes = [];

    let current = null;
    let prevEl = null;
    let prevT = null;
    let counter = 0;
    const total = (endMs - startMs) / step;

    function elAt(t) {
      const l = satelliteLook(rec, obs, new Date(t));
      return l ? l.el : -99;
    }

    for (let t = startMs; t <= endMs; t += step) {
      const el = elAt(t);

      if (el >= minEl) {
        if (!current) {
          let t0 = t;
          if (prevEl != null && prevEl < minEl && prevT != null) {
            t0 = bisect(x => elAt(x) - minEl, prevT, t);
          }
          current = { t0, last: t };
        } else {
          current.last = t;
        }
      } else if (current) {
        let t1 = current.last;
        if (prevEl != null && prevEl >= minEl) {
          t1 = bisect(x => minEl - elAt(x), t1, t);
        }
        current.t1 = t1;
        passes.push(current);
        current = null;
      }

      prevT = t;
      prevEl = el;

      if ((++counter & 1023) === 0) {
        if (onProgress) onProgress(counter / total);
        await nextFrame();
      }
    }

    if (current) {
      current.t1 = current.last;
      passes.push(current);
    }

    return passes
      .map(p => refinePass(p, rec, obs))
      .filter(Boolean);
  }

  function refinePass(pass, rec, obs) {
    try {
      const tMax = goldenSection(t => {
        const l = look(rec, obs, new Date(t));
        return l ? -l.el : 99;
      }, pass.t0, pass.t1, 44);

      const maxLook = look(rec, obs, new Date(tMax));
      if (!maxLook) return null;

      const riseLook = look(rec, obs, new Date(pass.t0)) || maxLook;
      const setLook = look(rec, obs, new Date(pass.t1)) || maxLook;

      const sun = sunEcef(new Date(tMax));
      const satKm = satelliteEcf(rec, new Date(tMax));
      const lit = isSunlit(satKm, sun);
      const sunAlt = lookEcf(obs, sun).el;

      /* траектория по точкам */
      const points = [];
      const N = 80;

      for (let i = 0; i <= N; i++) {
        const t = pass.t0 + (pass.t1 - pass.t0) * i / N;
        const lk = look(rec, obs, new Date(t));
        const ecf = satelliteEcf(rec, new Date(t));
        let sub = null;

        if (ecf) {
          const r = Math.hypot(ecf.x, ecf.y, ecf.z);
          sub = {
            lat: Math.asin(ecf.z / r) * RAD,
            lon: Math.atan2(ecf.y, ecf.x) * RAD,
            alt: r - EARTH_R
          };
        }

        if (lk && sub) {
          points.push({
            t,
            az: lk.az,
            el: lk.el,
            dist: lk.dist,
            lat: sub.lat,
            lon: sub.lon,
            alt: sub.alt
          });
        }
      }

      if (points.length < 2) return null;

      let minGround = 1e9;
      points.forEach(pt => {
        minGround = Math.min(
          minGround,
          haversine(
            { lat: obs.lat, lon: obs.lon },
            { lat: pt.lat, lon: pt.lon }
          )
        );
      });

      return {
        t0: pass.t0,
        t1: pass.t1,
        tMax,
        maxEl: maxLook.el,
        azRise: riseLook.az,
        azSet: setLook.az,
        azMax: maxLook.az,
        distMax: maxLook.dist,
        sunAlt,
        lit,
        pts: points,
        minGround,
        dur: pass.t1 - pass.t0,
        brightness: lit
          ? (-1.3) + 5 * Math.log10(Math.max(50, maxLook.dist) / 1000) + (sunAlt < -6 ? 0 : 2.4)
          : null
      };
    } catch (e) {
      return null;
    }
  }

  function passVisibility(pass) {
    if (!pass.lit) return { cls: 'shadow', txt: 'в тени Земли' };
    if (pass.sunAlt < -6) return { cls: 'good', txt: 'отлично виден' };
    if (pass.sunAlt < 0) return { cls: 'good', txt: 'виден в сумерках' };
    return { cls: 'day', txt: 'день — не виден' };
  }

  function separationFromObserver(rec, obs, date, bodyFn) {
    const satEcf = satelliteEcf(rec, date);
    if (!satEcf) return null;

    const bodyEcf = bodyFn(date);
    if (!bodyEcf) return null;

    const s = lookEcf(obs, satEcf);
    const b = lookEcf(obs, bodyEcf);

    return {
      sep: Math.acos(clamp(
        Math.sin(s.el * DEG) * Math.sin(b.el * DEG) +
        Math.cos(s.el * DEG) * Math.cos(b.el * DEG) *
        Math.cos((s.az - b.az) * DEG),
        -1, 1
      )) * RAD,
      sat: s,
      body: b,
      satEcf,
      bodyEcf
    };
  }

  /** Точка оси «спутник—светило» на поверхности Земли. */
  function centralAxisPoint(rec, date, bodyFn) {
    const S = satelliteEcf(rec, date);
    if (!S) return null;

    const B = bodyFn(date);
    if (!B) return null;

    const u = normalize3({ x: S.x - B.x, y: S.y - B.y, z: S.z - B.z });
    const b = dot3(B, u);
    const c = dot3(B, B) - EARTH_R * EARTH_R;
    const disc = b * b - c;
    if (disc < 0) return null;

    const t = -b - Math.sqrt(disc);
    if (t <= 0) return null;

    const P = { x: B.x + u.x * t, y: B.y + u.y * t, z: B.z + u.z * t };
    const r = Math.hypot(P.x, P.y, P.z);

    return {
      lat: Math.asin(P.z / r) * RAD,
      lon: Math.atan2(P.y, P.x) * RAD,
      dSat: Math.hypot(S.x - P.x, S.y - P.y, S.z - P.z)
    };
  }

  async function findTransits(sat, obs, startMs, daysMs, kind, onProgress) {
    const result = [];
    const bodyFn = kind === 'moon'
      ? d => moonEcef(d).ecf
      : d => sunEcef(d);

    const step = 60e3;
    const passes = [];
    let current = null;

    /* грубый проход: набираем все пролёты над горизонтом */
    for (let t = startMs; t <= startMs + daysMs; t += step) {
      const lk = satelliteLook(sat.satrec, obs, new Date(t));
      if (lk && lk.el > 0) {
        if (!current) current = { t0: t };
        current.t1 = t;
      } else if (current) {
        passes.push(current);
        current = null;
      }
    }
    if (current) passes.push(current);

    for (let pi = 0; pi < passes.length; pi++) {
      const pass = passes[pi];
      if (onProgress) onProgress(pi / passes.length);
      if (!(pi % 3)) await nextFrame();

      /* мелкая сетка поиска минимума углового расстояния */
      const coarseTimes = [];
      const coarseSep = [];

      for (let t = pass.t0 - 10e3; t <= pass.t1 + 10e3; t += 4e3) {
        coarseTimes.push(t);
        coarseSep.push(separationFromObserver(sat.satrec, obs, new Date(t), bodyFn));
      }

      for (let i = 1; i < coarseTimes.length - 1; i++) {
        const a = coarseSep[i - 1];
        const b = coarseSep[i];
        const c = coarseSep[i + 1];
        if (!a || !b || !c) continue;
        if (!(b.sep < a.sep && b.sep < c.sep)) continue;
        if (b.sep > 12) continue;

        const tMin = goldenSection(x => {
          const r = separationFromObserver(sat.satrec, obs, new Date(x), bodyFn);
          return r ? r.sep : 99;
        }, coarseTimes[i - 1], coarseTimes[i + 1], 44);

        const m = separationFromObserver(sat.satrec, obs, new Date(tMin), bodyFn);
        if (!m) continue;
        if (m.body.el <= 0 || m.sat.el <= 0) continue;

        const distBody = Math.hypot(m.bodyEcf.x, m.bodyEcf.y, m.bodyEcf.z);
        const bodyRadiusDeg = (kind === 'moon'
          ? Math.asin(MOON_R / distBody)
          : Math.asin(SUN_R / distBody)) * RAD;

        const satAngularDeg = 2 * Math.asin((sat.size || 10) / 2 / Math.max(1, m.sat.dist)) * RAD;
        const limit = bodyRadiusDeg + satAngularDeg / 2;

        const f = x => {
          const r = separationFromObserver(sat.satrec, obs, new Date(x), bodyFn);
          return r ? r.sep - limit : 99;
        };

        let tIn = null;
        let tOut = null;

        if (f(tMin) < 0) {
          let lo = tMin;
          let hi = tMin;

          for (let k = 0; k < 50 && f(lo) < 0; k++) lo -= 15e3;
          for (let k = 0; k < 50 && f(hi) < 0; k++) hi += 15e3;

          tIn = bisect(f, lo, tMin, 46);
          tOut = bisect(x => -f(x), tMin, hi, 46);
        } else if (m.sep > limit + 0.08) {
          continue;
        }

        const axis = centralAxisPoint(sat.satrec, new Date(tMin), bodyFn);
        const impactArcsec = m.sep * 3600;
        const bodyArcsec = bodyRadiusDeg * 3600;

        let positionAngle = null;
        if (tIn != null) {
          const e1 = separationFromObserver(sat.satrec, obs, new Date(tIn), bodyFn);
          if (e1) {
            const dN = e1.sat.el - e1.body.el;
            const dE = ((e1.sat.az - e1.body.az + 540) % 360) - 180;
            positionAngle = wrap360(Math.atan2(dE * Math.cos(e1.body.el * DEG), dN) * RAD);
          }
        }

        const type = tIn == null
          ? 'промах'
          : (impactArcsec < bodyArcsec * 0.35
              ? 'полный'
              : (impactArcsec < bodyArcsec * 0.85 ? 'частный' : 'касание'));

        const quality =
          (m.body.el > 20 ? 2 : (m.body.el > 8 ? 1 : 0)) +
          (m.sat.el > 25 ? 2 : (m.sat.el > 10 ? 1 : 0)) +
          (m.lit ? 2 : 0) +
          (type === 'полный' ? 2 : (type === 'частный' ? 1 : 0));

        let moonIllum = null;
        if (kind === 'moon') {
          try { moonIllum = moonPhase(new Date(tMin), obs).illum; } catch (e) {}
        }

        result.push({
          kind,
          satKey: sat.key,
          satName: sat.name,
          color: sat.color,
          rec: sat.satrec,
          size: sat.size || 10,
          tMin,
          tIn,
          tOut,
          dur: tIn != null ? tOut - tIn : null,
          minSep: impactArcsec,
          Rbody: bodyArcsec,
          satAng: satAngularDeg * 3600,
          satEl: m.sat.el,
          satAz: m.sat.az,
          bodyEl: m.body.el,
          bodyAz: m.body.az,
          PA: positionAngle,
          lit: m.lit,
          phase: moonIllum,
          axis,
          halfWidthKm: axis ? limit * DEG * axis.dSat : 0,
          offKm: axis
            ? haversine(
                { lat: obs.lat, lon: obs.lon },
                { lat: axis.lat, lon: axis.lon }
              )
            : null,
          type,
          quality,
          distSat: m.sat.dist,
          eph: 'SGP4'
        });
      }
    }

    return result.sort((a, b) => a.tMin - b.tMin);
  }
  function transitScene(transit) {
    const obs = { lat: STATE.obs.lat, lon: STATE.obs.lon };
    const tracks = [];
    const circles = [];
    const markers = [];
    const points = [];
    let t, s;

    for (t = transit.tMin - 90 * 60e3; t <= transit.tMin + 90 * 60e3; t += 20e3) {
      s = subPoint(transit.rec, new Date(t));
      if (s) points.push([s.lat, s.lon]);
    }
    tracks.push({ pts: points, color: transit.color, width: 2.2, opacity: 0.75 });

    const sub = subPoint(transit.rec, new Date(transit.tMin));
    if (sub) {
      const ang = Math.acos(clamp(EARTH_R / (EARTH_R + sub.alt), -1, 1)) * RAD;
      circles.push({
        lat: sub.lat,
        lon: sub.lon,
        rKm: ang * KM_PER_DEG,
        color: transit.color,
        dash: [4, 7],
        fill: 'rgba(56,232,255,.05)',
        title: 'Зона видимости станции'
      });

      markers.push({
        lat: sub.lat,
        lon: sub.lon,
        cls: 'mk-sat',
        color: transit.color,
        html: '<div class="mk-sat" style="--c:' + transit.color +
              '"><span class="ring"></span><span class="wings"></span><span class="core"></span></div>',
        title: transit.satName
      });
    }

    if (transit.axis) {
      markers.push({
        lat: transit.axis.lat,
        lon: transit.axis.lon,
        cls: 'mk-axis',
        html: '',
        title: 'Ось полосы центрального транзита'
      });

      circles.push({
        lat: transit.axis.lat,
        lon: transit.axis.lon,
        rKm: Math.max(transit.halfWidthKm, 1.5),
        color: '#ffb347',
        dash: [],
        fill: 'rgba(255,179,71,.4)',
        width: 1.6,
        title: 'Полоса полного транзита'
      });

      if (Math.abs(obs.lon - transit.axis.lon) < 170) {
        tracks.push({
          pts: [[obs.lat, obs.lon], [transit.axis.lat, transit.axis.lon]],
          color: '#ffb347',
          width: 1.2,
          dash: [3, 6],
          opacity: 0.8
        });
      }
    }

    markers.push({
      lat: obs.lat,
      lon: obs.lon,
      cls: 'mk-obs',
      html: '<div class="mk-obs"><i></i></div>',
      title: 'Пункт наблюдения'
    });

    circles.push({
      lat: obs.lat,
      lon: obs.lon,
      rKm: STATE.radius,
      color: '#38e8ff',
      dash: [6, 7],
      fill: 'rgba(56,232,255,.04)',
      title: 'Радиус ' + STATE.radius + ' км'
    });

    bumpRev();
    return {
      tracks,
      circles,
      markers,
      night: nightInfo(new Date(transit.tMin)),
      rev: scene.rev
    };
  }

  function renderTransitMap() {
    if (CU.transit) drawTransitMap(CU.transit);
  }

  function drawTransitMap(transit) {
    if (!T_VEC) TMAP.init();
    TMAP.setScene(transitScene(transit));

    const all = [];
    let t, s;

    for (t = transit.tMin - 90 * 60e3; t <= transit.tMin + 90 * 60e3; t += 60e3) {
      s = subPoint(transit.rec, new Date(t));
      if (s) all.push([s.lat, s.lon]);
    }
    all.push([STATE.obs.lat, STATE.obs.lon]);
    if (transit.axis) all.push([transit.axis.lat, transit.axis.lon]);

    TMAP.fit(all);
  }

  const closeupCanvas = $('#closeup');
  const closeupCtx = closeupCanvas ? closeupCanvas.getContext('2d') : null;

  const closeupCurveCanvas = $('#cuCurve');
  const closeupCurveCtx = closeupCurveCanvas ? closeupCurveCanvas.getContext('2d') : null;

  const CU = {
    transit: null,
    t0: 0,
    t1: 0,
    tt: 0,
    playing: true,
    last: 0,
    speed: 1,
    running: false
  };

  onAll('#cuSpeed .chip', 'click', e => {
    const chip = e.currentTarget;
    $$('#cuSpeed .chip').forEach(x => x.classList.remove('on'));
    chip.classList.add('on');
    CU.speed = +chip.dataset.cs;
    STATE.cuSpeed = CU.speed;
  });

  on('#cuPlay', 'click', () => {
    CU.playing = !CU.playing;
    const button = $('#cuPlay');
    if (button) button.textContent = CU.playing ? '⏸' : '▶';
  });

  let cuDrag = false;
  on('#cuScrub', 'pointerdown', () => { cuDrag = true; });
  window.addEventListener('pointerup', () => { cuDrag = false; });

  on('#cuScrub', 'input', e => {
    if (!CU.transit) return;
    CU.tt = CU.t0 + (+e.target.value / 10000) * (CU.t1 - CU.t0);
    CU.playing = false;
    const button = $('#cuPlay');
    if (button) button.textContent = '▶';
  });

  function setTransit(transit) {
    CU.transit = transit;

    const pad = (transit.tIn != null && transit.dur)
      ? Math.max(1500, transit.dur * 1.8)
      : 20000;

    CU.t0 = (transit.tIn != null ? transit.tIn : transit.tMin) - pad;
    CU.t1 = (transit.tOut != null ? transit.tOut : transit.tMin) + pad;
    CU.tt = CU.t0;
    CU.playing = true;

    const button = $('#cuPlay');
    if (button) button.textContent = '⏸';

    drawTransitMap(transit);
    if (!CU.running) cuLoop();
  }

  /** Смещение спутника относительно светила (в угловых секундах). */
  function satelliteOffset(transit, t) {
    const isMoon = transit.kind === 'moon';
    const bodyFn = isMoon
      ? d => moonEcef(d).ecf
      : d => sunEcef(d);

    const bodyEcf = bodyFn(new Date(t));
    const bodyLook = lookEcf(STATE.obs, bodyEcf);
    const sep = separationFromObserver(transit.rec, STATE.obs, new Date(t), bodyFn);
    if (!sep) return null;

    const dAz = ((sep.sat.az - bodyLook.az + 540) % 360) - 180;
    const dEl = sep.sat.el - bodyLook.el;

    return {
      dx: dAz * Math.cos(bodyLook.el * DEG) * 3600,
      dy: -dEl * 3600,
      sep: sep.sep * 3600,
      bodyLook,
      lit: isSunlit(sep.satEcf, sunEcef(new Date(t)))
    };
  }

  function cuLoop() {
    CU.running = true;
    CU.last = performance.now();

    function tick(now) {
      if (!CU.running) return;

      const dt = Math.min(120, now - CU.last);
      CU.last = now;

      if (CU.playing && CU.transit) {
        CU.tt += dt * CU.speed;
        if (CU.tt > CU.t1) CU.tt = CU.t0;
      }

      const panel = $('#tp-transit');
      if (!panel || !panel.classList.contains('on')) {
        CU.running = false;
        return;
      }

      drawCloseup();
      drawCurve();
      requestAnimationFrame(tick);
    }

    requestAnimationFrame(tick);
  }

  function drawCloseup() {
    if (!closeupCtx) return;

    try {
      const wh = fitCanvas(closeupCanvas);
      const w = wh.w;
      const h = wh.h;
      if (w < 20) return;

      const cx = w / 2;
      const cy = h / 2;
      const R = Math.min(w, h) / 2 - 30;
      const transit = CU.transit;

      closeupCtx.clearRect(0, 0, w, h);

      if (!transit) {
        closeupCtx.strokeStyle = 'rgba(140,190,255,.18)';
        closeupCtx.beginPath();
        closeupCtx.arc(cx, cy, R, 0, 7);
        closeupCtx.stroke();

        closeupCtx.fillStyle = 'rgba(150,175,215,.5)';
        closeupCtx.font = '12px "JetBrains Mono"';
        closeupCtx.textAlign = 'center';
        closeupCtx.fillText('выберите транзит из списка', cx, cy);
        return;
      }

      const t = clamp(CU.tt, CU.t0, CU.t1);
      const date = new Date(t);
      const isMoon = transit.kind === 'moon';
      const scale = R / transit.Rbody;

      /* траектория на фоне диска */
      const path = [];
      const N = 64;

      for (let i = 0; i <= N; i++) {
        const tt = CU.t0 + (CU.t1 - CU.t0) * i / N;
        const offset = satelliteOffset(transit, tt);
        if (offset) path.push([cx + offset.dx * scale, cy + offset.dy * scale]);
      }

      closeupCtx.setLineDash([4, 4]);
      closeupCtx.strokeStyle = 'rgba(255,255,255,.33)';
      closeupCtx.lineWidth = 1.2;
      closeupCtx.beginPath();
      path.forEach((p, k) => { k ? closeupCtx.lineTo(p[0], p[1]) : closeupCtx.moveTo(p[0], p[1]); });
      closeupCtx.stroke();
      closeupCtx.setLineDash([]);

      /* само светило */
      if (isMoon) {
        drawMoonDisc(closeupCtx, cx, cy, R, moonView(date, STATE.obs), true);
      } else {
        const glow = closeupCtx.createRadialGradient(cx, cy, R * 0.2, cx, cy, R * 1.7);
        glow.addColorStop(0, 'rgba(255,248,225,1)');
        glow.addColorStop(0.38, 'rgba(255,206,110,.95)');
        glow.addColorStop(0.44, 'rgba(255,150,50,.45)');
        glow.addColorStop(1, 'rgba(255,140,30,0)');
        closeupCtx.fillStyle = glow;
        closeupCtx.beginPath();
        closeupCtx.arc(cx, cy, R * 1.7, 0, 7);
        closeupCtx.fill();

        const disc = closeupCtx.createRadialGradient(
          cx - R * 0.2, cy - R * 0.2, R * 0.1, cx, cy, R
        );
        disc.addColorStop(0, '#fffdf2');
        disc.addColorStop(0.7, '#ffe9b0');
        disc.addColorStop(1, '#ffc861');
        closeupCtx.fillStyle = disc;
        closeupCtx.beginPath();
        closeupCtx.arc(cx, cy, R, 0, 7);
        closeupCtx.fill();

        /* грануляция поверхности Солнца */
        closeupCtx.save();
        closeupCtx.beginPath();
        closeupCtx.arc(cx, cy, R, 0, 7);
        closeupCtx.clip();
        closeupCtx.fillStyle = 'rgba(255,150,40,.12)';
        for (let i = 0; i < 7; i++) {
          closeupCtx.beginPath();
          closeupCtx.ellipse(
            cx + Math.sin(i * 2.3) * 0.5 * R,
            cy + Math.cos(i * 1.7) * 0.5 * R,
            R * 0.28, R * 0.16, i, 0, 7
          );
          closeupCtx.fill();
        }
        closeupCtx.restore();
      }

      /* метки входа и выхода */
      if (transit.tIn != null) {
        [
          [transit.tIn, 'ВХОД', '#4ade80'],
          [transit.tOut, 'ВЫХОД', '#ff6b6b']
        ].forEach(mark => {
          const offset = satelliteOffset(transit, mark[0]);
          if (!offset) return;

          const px = cx + offset.dx * scale;
          const py = cy + offset.dy * scale;

          closeupCtx.strokeStyle = mark[2];
          closeupCtx.lineWidth = 1.3;
          closeupCtx.beginPath();
          closeupCtx.arc(px, py, 7, 0, 7);
          closeupCtx.stroke();

          closeupCtx.font = '9px "JetBrains Mono"';
          closeupCtx.fillStyle = mark[2];
          closeupCtx.textAlign = 'center';
          closeupCtx.fillText(mark[1], px, py - 11);
        });
      }

      /* сам спутник */
      const offset = satelliteOffset(transit, t);
      if (offset) {
        const sx = cx + offset.dx * scale;
        const sy = cy + offset.dy * scale;
        const satR = Math.max(2.2, transit.satAng / 2 * scale);

        let angle = 0;
        const offsetNext = satelliteOffset(transit, t + 150);
        if (offsetNext) angle = Math.atan2(offsetNext.dy - offset.dy, offsetNext.dx - offset.dx);

        closeupCtx.save();
        closeupCtx.translate(sx, sy);
        closeupCtx.rotate(angle);
        closeupCtx.shadowColor = transit.color;
        closeupCtx.shadowBlur = 14;
        closeupCtx.fillStyle = '#0b1020';
        closeupCtx.strokeStyle = '#eaf2ff';
        closeupCtx.lineWidth = 1;

        closeupCtx.fillRect(-satR * 2.1, -satR * 0.28, satR * 4.2, satR * 0.56);
        closeupCtx.strokeRect(-satR * 2.1, -satR * 0.28, satR * 4.2, satR * 0.56);

        closeupCtx.beginPath();
        closeupCtx.arc(0, 0, Math.max(1.8, satR * 0.75), 0, 7);
        closeupCtx.fill();
        closeupCtx.stroke();

        closeupCtx.shadowBlur = 0;
        closeupCtx.strokeStyle = 'rgba(160,220,255,.55)';
        closeupCtx.lineWidth = 0.8;
        for (let i = -2; i <= 2; i++) {
          closeupCtx.beginPath();
          closeupCtx.moveTo(i * satR * 0.8, -satR * 0.28);
          closeupCtx.lineTo(i * satR * 0.8, satR * 0.28);
          closeupCtx.stroke();
        }
        closeupCtx.restore();

        /* соединительная линия, если спутник вне диска */
        if (Math.hypot(offset.dx, offset.dy) > transit.Rbody) {
          const len = Math.max(1, Math.hypot(offset.dx, offset.dy));
          closeupCtx.strokeStyle = 'rgba(255,255,255,.3)';
          closeupCtx.setLineDash([2, 4]);
          closeupCtx.beginPath();
          closeupCtx.moveTo(sx, sy);
          closeupCtx.lineTo(sx - offset.dx / len * R * 1.15, sy - offset.dy / len * R * 1.15);
          closeupCtx.stroke();
          closeupCtx.setLineDash([]);
        }
      }

      /* нижняя строка: время и масштаб */
      closeupCtx.font = '10px "JetBrains Mono"';
      closeupCtx.textAlign = 'left';
      closeupCtx.fillStyle = 'rgba(210,225,250,.85)';
      closeupCtx.fillText(formatTimeMs(t), 12, h - 12);

      closeupCtx.textAlign = 'right';
      closeupCtx.fillText('1 px = ' + (1 / scale).toFixed(2) + '″', w - 12, h - 12);

      /* индикатор попадания */
      closeupCtx.textAlign = 'center';
      closeupCtx.fillStyle = offset && offset.sep <= transit.Rbody ? '#4ade80' : '#94a6c6';
      closeupCtx.fillText(
        offset
          ? ('Δ = ' + offset.sep.toFixed(1) + '″ · ' +
             (offset.sep <= transit.Rbody ? 'НА ДИСКЕ' : 'вне диска'))
          : '',
        cx, 20
      );

      /* отметка зенита */
      closeupCtx.strokeStyle = 'rgba(150,180,220,.4)';
      closeupCtx.fillStyle = 'rgba(150,180,220,.6)';
      closeupCtx.lineWidth = 1;
      closeupCtx.beginPath();
      closeupCtx.moveTo(cx, cy - R - 14);
      closeupCtx.lineTo(cx, cy - R - 5);
      closeupCtx.stroke();

      closeupCtx.font = '9px "JetBrains Mono"';
      closeupCtx.fillText('зенит', cx, cy - R - 18);

      /* скруббер и подпись времени */
      if (!cuDrag && $('#cuScrub')) {
        $('#cuScrub').value = Math.round((t - CU.t0) / ((CU.t1 - CU.t0) || 1) * 10000);
      }
      if ($('#cuTime')) $('#cuTime').textContent = formatTimeMs(t).substring(0, 12);
    } catch (e) {
      console.warn('closeup', e);
    }
  }

  function drawCurve() {
    if (!closeupCurveCtx) return;

    try {
      const wh = fitCanvas(closeupCurveCanvas);
      const w = wh.w;
      const h = wh.h;
      if (w < 20) return;

      const transit = CU.transit;
      closeupCurveCtx.clearRect(0, 0, w, h);

      closeupCurveCtx.strokeStyle = 'rgba(120,175,255,.15)';
      closeupCurveCtx.lineWidth = 1;
      closeupCurveCtx.beginPath();
      closeupCurveCtx.moveTo(0, h - 16);
      closeupCurveCtx.lineTo(w, h - 16);
      closeupCurveCtx.stroke();

      closeupCurveCtx.font = '9px "JetBrains Mono"';
      closeupCurveCtx.fillStyle = 'rgba(150,175,215,.6)';
      closeupCurveCtx.textAlign = 'left';
      closeupCurveCtx.fillText('кривая блеска (условно, усиление 50×)', 6, 12);

      if (!transit) return;

      const N = 120;
      const dip = [];

      for (let i = 0; i <= N; i++) {
        const t = CU.t0 + (CU.t1 - CU.t0) * i / N;
        const offset = satelliteOffset(transit, t);
        let value = 0;

        if (offset) {
          const d = Math.hypot(offset.dx, offset.dy);
          const rr = transit.satAng / 2;
          if (d < transit.Rbody + rr) {
            const overlap = Math.max(0, Math.min(1, (transit.Rbody + rr - d) / (2 * rr || 1)));
            value = overlap * (rr * rr) / (transit.Rbody * transit.Rbody);
          }
        }
        dip.push(value);
      }

      closeupCurveCtx.strokeStyle = '#38e8ff';
      closeupCurveCtx.lineWidth = 1.5;
      closeupCurveCtx.beginPath();
      dip.forEach((v, k) => {
        const x = k / N * w;
        const y = (h - 18) - clamp(v * 50 * 60, 0, h - 26);
        k ? closeupCurveCtx.lineTo(x, y) : closeupCurveCtx.moveTo(x, y);
      });
      closeupCurveCtx.stroke();

      const tc = (clamp(CU.tt, CU.t0, CU.t1) - CU.t0) / ((CU.t1 - CU.t0) || 1) * w;
      closeupCurveCtx.strokeStyle = '#ffb347';
      closeupCurveCtx.lineWidth = 1.2;
      closeupCurveCtx.beginPath();
      closeupCurveCtx.moveTo(tc, 4);
      closeupCurveCtx.lineTo(tc, h - 16);
      closeupCurveCtx.stroke();
    } catch (e) {}
  }

  function renderSatelliteList() {
    const list = $('#satList');
    if (!list) return;

    list.innerHTML = Object.keys(SATS).map(key => {
      const sat = SATS[key];
      const selected = isSelected(sat.key) ? ' on' : '';
      const childCount = sat.children ? sat.children.length : 0;
      const statusText = childCount
        ? (childCount + ' obj ' + (sat.src === 'CelesTrak' ? '✓' : 'демо'))
        : (sat.src === 'CelesTrak' ? 'TLE ✓' : 'демо');

      return '<div class="sat' + selected + '" data-k="' + sat.key + '" style="--c:' + sat.color + '">' +
        '<span class="box"></span>' +
        '<span class="nm"><b>' + sat.name + '</b><i>' + sat.full + '</i></span>' +
        '<span class="st ' + (sat.src === 'CelesTrak' ? 'ok' : 'no') + '">' + statusText + '</span>' +
        '</div>';
    }).join('');

    const legend = $('#legendList');
    if (legend) {
      legend.innerHTML = Object.keys(SATS)
        .map(key => SATS[key])
        .filter(sat => isSelected(sat.key))
        .map(sat => '<div class="li"><i style="background:' + sat.color + '"></i>' + sat.name + '</div>')
        .join('');
    }
  }

  on('#satList', 'click', e => {
    const item = e.target.closest('.sat');
    if (!item) return;

    const key = item.dataset.k;
    if (isSelected(key)) delete STATE.selected[key];
    else STATE.selected[key] = 1;

    renderSatelliteList();
    recompute();
  });

  on('#allBtn', 'click', () => {
    const all = Object.keys(SATS);
    if (selectedKeys().length >= all.length) STATE.selected = { iss: 1 };
    else all.forEach(key => { STATE.selected[key] = 1; });

    renderSatelliteList();
    recompute();
  });

  on('#reloadBtn', 'click', () => {
    toast('Обновление элементов орбит…');

    fetchLiveTLE()
      .then(ok => {
        toast(
          ok ? 'TLE обновлены с CelesTrak' : 'CelesTrak не ответил — остались демо-элементы',
          ok ? 'ok' : 'err'
        );
        return recompute();
      })
      .then(() => loadGroups())
      .catch(e => { toast('Ошибка обновления: ' + (e && e.message || e), 'err'); });
  });

  on('#elChips', 'click', e => {
    const chip = e.target.closest('.chip');
    if (!chip) return;

    $$('#elChips .chip').forEach(x => x.classList.remove('on'));
    chip.classList.add('on');
    STATE.minEl = +chip.dataset.el;
    recompute();
  });

  on('#horChips', 'click', e => {
    const chip = e.target.closest('.chip');
    if (!chip) return;

    $$('#horChips .chip').forEach(x => x.classList.remove('on'));
    chip.classList.add('on');
    STATE.hours = +chip.dataset.h;
    recompute();
  });

  on('#radius', 'input', e => {
    STATE.radius = +e.target.value;
    const label = $('#radiusVal');
    if (label) label.textContent = STATE.radius + ' км';
    renderScene();
    renderTransitMap();
  });

  ['lat', 'lon', 'alt'].forEach(id => {
    on('#' + id, 'change', () => {
      syncObserver();
      renderScene();
      MAP.view(STATE.obs.lat, STATE.obs.lon);
      recompute();
      drawSky();
    });
  });

  on('#geoBtn', 'click', () => {
    if (!navigator.geolocation) {
      toast('Геолокация недоступна', 'err');
      return;
    }

    toast('Определяем координаты…');

    navigator.geolocation.getCurrentPosition(
      pos => {
        $('#lat').value = pos.coords.latitude.toFixed(5);
        $('#lon').value = pos.coords.longitude.toFixed(5);
        if (pos.coords.altitude) $('#alt').value = Math.round(pos.coords.altitude);

        syncObserver();
        MAP.view(STATE.obs.lat, STATE.obs.lon, 5);
        renderScene();
        recompute();
        drawSky();
        toast('Точка наблюдения обновлена', 'ok');
      },
      () => { toast('Не удалось получить координаты', 'err'); },
      { timeout: 9000 }
    );
  });

  let picking = false;

  on('#pickBtn', 'click', () => {
    picking = !picking;
    const button = $('#pickBtn');
    if (button) button.style.borderColor = picking ? 'var(--cy)' : '';
    toast(picking ? 'Кликните по карте, чтобы задать точку' : 'Выбор точки выключен');
  });

  function onMapClick(point) {
    if (!picking || !point) return;

    $('#lat').value = point.lat.toFixed(5);
    $('#lon').value = point.lon.toFixed(5);
    syncObserver();
    renderScene();
    recompute();
    drawSky();
    toast('Точка: ' + point.lat.toFixed(4) + '°, ' + point.lon.toFixed(4) + '°', 'ok');
  }

  on('#engChips', 'click', e => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    if (chip.dataset.eng === MAP.engine) return;

    if (chip.dataset.eng === 'ymaps') MAP.toYm(true);
    else MAP.toVec();
  });

  on('#trEngChips', 'click', e => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    if (chip.dataset.eng === MAP.engine) return;

    if (chip.dataset.eng === 'ymaps') MAP.toYm(true);
    else MAP.toVec();
  });

  on('#ymApply', 'click', () => {
    const key = $('#ymKey').value.trim();
    try { localStorage.setItem('orbita_ymkey', key); } catch (e) {}
    MAP.toYm(true);
  });

  on('#ymDark', 'click', () => {
    YM_DARK = !YM_DARK;
    if (YM_MAIN) YM_MAIN.applyDark();
    if (T_YM) T_YM.applyDark();

    const button = $('#ymDark');
    if (button) button.style.opacity = YM_DARK ? 1 : 0.45;
  });

  on('#zin', 'click', () => MAP.zoomBy(1));
  on('#zout', 'click', () => MAP.zoomBy(-1));

  on('#zhome', 'click', () => {
    MAP.view(STATE.obs.lat, STATE.obs.lon, MAP.engine === 'ymaps' ? 5 : 3.8);
  });

  on('#zworld', 'click', () => {
    MAP.view(20, 10, MAP.engine === 'ymaps' ? 2 : 2);
  });

  on('#calcBtn', 'click', () => recompute());

  on('#burger', 'click', () => {
    $('#sidebar').classList.toggle('open');
  });

  onAll('.tab', 'click', e => {
    switchTab(e.currentTarget.dataset.tab);
  });

  function switchTab(name) {
    $$('.tab').forEach(x => x.classList.toggle('on', x.dataset.tab === name));
    $$('.tp').forEach(x => x.classList.toggle('on', x.id === 'tp-' + name));

    if (name === 'map') {
      setTimeout(() => { MAP.invalidate(); }, 90);
    }

    if (name === 'sky') {
      setTimeout(() => { skyCache.key = null; drawSky(); }, 60);
    }

    if (name === 'transit') {
      setTimeout(() => {
        try {
          if (!T_VEC) TMAP.init();
          if (MAP.engine === 'ymaps' && T_YM) {
            T_YM.init([STATE.obs.lat, STATE.obs.lon], 3);
            T_YM.invalidate();
          }
          if (T_VEC) T_VEC.resize();
          if (CU.transit) TMAP.setScene(transitScene(CU.transit));
          else TMAP.draw();
        } catch (e) {
          console.warn('transit map', e);
        }
      }, 100);

      if (!CU.running) cuLoop();
    }
  }

  on('#filterChips', 'click', e => {
    const chip = e.target.closest('.chip');
    if (!chip) return;

    $$('#filterChips .chip').forEach(x => x.classList.remove('on'));
    chip.classList.add('on');
    STATE.filter = chip.dataset.f;
    renderPasses();
  });

  on('#presets', 'click', e => {
    const chip = e.target.closest('.chip');
    if (!chip) return;

    $$('#presets .chip').forEach(x => x.classList.remove('on'));
    chip.classList.add('on');

    const preset = PRESETS[+chip.dataset.i];
    $('#lat').value = preset[1];
    $('#lon').value = preset[2];

    syncObserver();
    MAP.view(STATE.obs.lat, STATE.obs.lon, 4);
    renderScene();
    recompute();
    drawSky();
  });

  function renderScene() {
    scene.tracks = [];
    scene.circles = [];
    scene.markers = [];
    scene.night = nightInfo(new Date());

    scene.circles.push({
      lat: STATE.obs.lat,
      lon: STATE.obs.lon,
      rKm: STATE.radius,
      color: '#38e8ff',
      dash: [6, 7],
      fill: 'rgba(56,232,255,.05)',
      title: 'Радиус ' + STATE.radius + ' км'
    });

    scene.markers.push({
      lat: STATE.obs.lat,
      lon: STATE.obs.lon,
      cls: 'mk-obs',
      html: '<div class="mk-obs"><i></i></div>',
      title: 'Пункт наблюдения'
    });

    if (STATE.activePass) addPassToScene(STATE.activePass);

    bumpRev();
    renderTelemetry();
    MAP.render();
  }

  function addPassToScene(pass) {
    const obs = { lat: STATE.obs.lat, lon: STATE.obs.lon };

    const insideRadius = pass.pts.filter(pt =>
      haversine(obs, { lat: pt.lat, lon: pt.lon }) <= STATE.radius
    );

    scene.tracks.push({
      pts: pass.pts.map(pt => [pt.lat, pt.lon]),
      color: pass.color,
      width: 2,
      opacity: 0.3,
      dash: [3, 6]
    });

    if (insideRadius.length > 1) {
      scene.tracks.push({
        pts: insideRadius.map(pt => [pt.lat, pt.lon]),
        color: pass.color,
        width: 4,
        opacity: 0.95
      });
    }

    const fullTrack = [];
    for (let t = pass.tMax - 45 * 60e3; t <= pass.tMax + 45 * 60e3; t += 30e3) {
      const s = subPoint(pass.rec, new Date(t));
      if (s) fullTrack.push([s.lat, s.lon]);
    }

    splitTrack(fullTrack).forEach(segment => {
      scene.tracks.push({ pts: segment, color: pass.color, width: 1.3, opacity: 0.4 });
    });

    const first = pass.pts[0];
    const last = pass.pts[pass.pts.length - 1];
    let maxPoint = pass.pts[0];
    pass.pts.forEach(pt => { if (pt.el > maxPoint.el) maxPoint = pt; });

    scene.markers.push({
      lat: first.lat,
      lon: first.lon,
      cls: 'mk-dot',
      html: '<div class="mk-dot" style="background:#4ade80"></div>' +
            '<div class="mk-lbl">A ' + fmt.ts.format(new Date(pass.t0)) + '</div>',
      title: 'Восход'
    });

    scene.markers.push({
      lat: last.lat,
      lon: last.lon,
      cls: 'mk-dot',
      html: '<div class="mk-dot" style="background:#ff6b6b"></div>' +
            '<div class="mk-lbl">Z ' + fmt.ts.format(new Date(pass.t1)) + '</div>',
      title: 'Заход'
    });

    scene.markers.push({
      lat: maxPoint.lat,
      lon: maxPoint.lon,
      cls: 'mk-dot',
      html: '<div class="mk-dot" style="background:#ffb347"></div>' +
            '<div class="mk-lbl">МАКС ' + maxPoint.el.toFixed(1) + '°</div>',
      title: 'Максимум'
    });

    const sub = subPoint(pass.rec, new Date(pass.tMax));
    if (sub) {
      const ang = Math.acos(clamp(EARTH_R / (EARTH_R + sub.alt), -1, 1)) * RAD;
      scene.circles.push({
        lat: sub.lat,
        lon: sub.lon,
        rKm: ang * KM_PER_DEG,
        color: pass.color,
        dash: [2, 6],
        fill: 'rgba(255,255,255,.03)',
        width: 1,
        title: 'Зона видимости'
      });
    }
  }

  /** Миниатюра небесного пути для карточки пролёта. */
  function miniSky(pass) {
    const R = 23;
    const cx = 27;
    const cy = 27;

    const pts = pass.sky
      .filter((_, i) => i % 3 === 0)
      .map(pt => {
        const r = R * (90 - pt.el) / 90;
        const a = (pt.az - 90) * DEG;
        return (cx + r * Math.cos(a)).toFixed(1) + ',' + (cy + r * Math.sin(a)).toFixed(1);
      })
      .join(' ');

    return '<svg class="mini" width="54" height="54" viewBox="0 0 54 54">' +
      '<circle cx="27" cy="27" r="' + R + '" fill="none" stroke="rgba(140,190,255,.2)"/>' +
      '<circle cx="27" cy="27" r="' + (R / 2) + '" fill="none" stroke="rgba(140,190,255,.1)"/>' +
      '<path d="M27 ' + (27 - R) + 'v' + R + 'M' + (27 - R) + ' 27h' + R + '" stroke="rgba(140,190,255,.1)"/>' +
      '<polyline points="' + pts + '" fill="none" stroke="' + pass.color +
      '" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  }

  function renderPasses() {
    const list = $('#passList');
    if (!list) return;

    let passes = STATE.passes.slice();

    if (STATE.filter === 'visible') {
      passes = passes.filter(p => passVisibility(p).cls === 'good');
    }
    if (STATE.filter === 'radius') {
      passes = passes.filter(p => p.minGround <= STATE.radius);
    }
    if (STATE.filter === 'high') {
      passes = passes.filter(p => p.maxEl > 30);
    }

    const countEl = $('#passCnt');
    if (countEl) countEl.textContent = passes.length;

    if (!passes.length) {
      list.innerHTML = '<div class="empty">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4">' +
        '<circle cx="12" cy="12" r="9"/><path d="M3 12c4-6 14-6 18 0"/></svg>' +
        'Пролётов не найдено.<br>Увеличьте горизонт прогноза или снизьте минимальную высоту.</div>';
      return;
    }

    const groups = {};
    const order = [];

    passes.forEach(pass => {
      const key = new Date(pass.t0).toLocaleDateString('ru-RU');
      if (!groups[key]) { groups[key] = []; order.push(key); }
      groups[key].push(pass);
    });

    list.innerHTML = order.map(key => {
      const arr = groups[key];
      return '<div class="daygroup"><h5>' + fmt.dw.format(new Date(arr[0].t0)) + '</h5>' +
        '<div class="passes">' +
        arr.map(pass => {
          const vis = passVisibility(pass);
          const inRadius = pass.minGround <= STATE.radius;

          return '<div class="pcard' + (inRadius ? '' : ' dim') + '" data-id="' + pass.id +
            '" style="--c:' + pass.color + '"><div>' +
            '<div class="top"><span class="nm">' + pass.name + '</span>' +
            '<span class="badge ' + vis.cls + '">' + vis.txt + '</span>' +
            (inRadius ? '' : '<span class="badge">вне радиуса · ' + Math.round(pass.minGround) + ' км</span>') +
            (pass.brightness != null ? '<span class="badge">' + pass.brightness.toFixed(1) + 'm</span>' : '') +
            '</div>' +
            '<div class="prow"><span>🕑 <b>' + fmt.ts.format(new Date(pass.t0)) + '</b> → <b>' +
            fmt.t.format(new Date(pass.t1)) + '</b></span>' +
            '<span>⏱ <b>' + formatDuration(pass.dur) + '</b></span></div>' +
            '<div class="prow" style="margin-top:5px"><span>↑ макс <b>' + pass.maxEl.toFixed(1) + '°</b></span>' +
            '<span>путь <b>' + azimuthName(pass.azRise) + ' ' + pass.azRise.toFixed(0) + '° → ' +
            azimuthName(pass.azSet) + ' ' + pass.azSet.toFixed(0) + '°</b></span>' +
            '<span>R <b>' + Math.round(pass.distMax) + ' км</b></span></div>' +
            '<div class="elbar"><i style="width:' + clamp(pass.maxEl / 90 * 100, 2, 100) + '%"></i></div>' +
            '</div>' + miniSky(pass) + '</div>';
        }).join('') +
        '</div></div>';
    }).join('');

    list.querySelectorAll('.pcard').forEach(card => {
      card.onclick = () => {
        let pass = null;
        STATE.passes.forEach(x => { if (x.id === card.dataset.id) pass = x; });
        if (!pass) return;

        setActivePass(pass);
        switchTab('map');
      };
    });
  }

  function setActivePass(pass) {
    STATE.activePass = pass;
    STATE.skyT = pass.t0;
    STATE.playing = false;
    STATE.followLive = false;
    setPlayUI();

    const liveBtn = $('#liveBtn');
    if (liveBtn) liveBtn.style.borderColor = '';

    renderScene();

    const all = pass.pts.map(pt => [pt.lat, pt.lon]);
    all.push([STATE.obs.lat, STATE.obs.lon]);
    MAP.fit(all);

    const title = $('#skyTitle');
    const sub = $('#skySub');
    if (title) title.textContent = pass.name.toUpperCase() + ' · ТРАЕКТОРИЯ';
    if (sub) {
      sub.textContent = fmt.full.format(new Date(pass.t0)) +
        ' · макс ' + pass.maxEl.toFixed(1) + '° · ' + formatDuration(pass.dur);
    }

    const vis = passVisibility(pass);
    const info = $('#skyInfo');

    function kv(label, value, color) {
      return '<div class="kv"><span>' + label + '</span><b' +
        (color ? ' style="color:' + color + '"' : '') + '>' + value + '</b></div>';
    }

    if (info) {
      info.innerHTML =
        kv('Начало', fmt.ts.format(new Date(pass.t0))) +
        kv('Максимум', formatTimeMs(pass.tMax)) +
        kv('Конец', fmt.ts.format(new Date(pass.t1))) +
        kv('Длительность', formatDuration(pass.dur)) +
        kv('Макс. высота', pass.maxEl.toFixed(2) + '°', 'var(--am)') +
        kv('Азимут восхода', pass.azRise.toFixed(1) + '° ' + azimuthName(pass.azRise)) +
        kv('Азимут максимума', pass.azMax.toFixed(1) + '° ' + azimuthName(pass.azMax)) +
        kv('Азимут захода', pass.azSet.toFixed(1) + '° ' + azimuthName(pass.azSet)) +
        kv('Дистанция (макс.)', Math.round(pass.distMax) + ' км') +
        kv('Мин. удаление трассы', Math.round(pass.minGround) + ' км') +
        kv('Освещён Солнцем', pass.lit ? 'да' : 'нет', pass.lit ? 'var(--gr)' : 'var(--tx3)') +
        kv('Солнце у наблюдателя', pass.sunAlt.toFixed(1) + '°') +
        kv('Видимость', vis.txt) +
        (pass.brightness != null ? kv('Оценка блеска', '≈ ' + pass.brightness.toFixed(1) + 'm') : '') +
        kv('Эфемерида', 'SGP4') +
        '<button class="btn sm wide" id="skyGo" style="margin-top:4px">Открыть на небе</button>';
    }

    on('#skyGo', 'click', () => switchTab('sky'));
    drawSky();
  }

function initCollapsibles() {
  const legend = $('.legend');
  if (legend && !legend._cmpInit) {
    const h5 = legend.querySelector('h5');
    if (h5) {
      h5.addEventListener('click', () => {
        legend.classList.toggle('collapsed');
        try {
          localStorage.setItem('orbita_legend_collapsed',
            legend.classList.contains('collapsed') ? '1' : '0');
        } catch (e) {}
      });
      legend._cmpInit = true;
      try {
        if (localStorage.getItem('orbita_legend_collapsed') === '1') {
          legend.classList.add('collapsed');
        }
      } catch (e) {}
    }
  }

  const telem = $('#telem');
  if (telem && !telem._cmpInit) {
    telem.addEventListener('click', e => {
      if (e.target.closest('.hd')) {
        telem.classList.toggle('collapsed');
        try {
          localStorage.setItem('orbita_telem_collapsed',
            telem.classList.contains('collapsed') ? '1' : '0');
        } catch (e) {}
      }
    });
    telem._cmpInit = true;
    try {
      if (localStorage.getItem('orbita_telem_collapsed') === '1') {
        telem.classList.add('collapsed');
      }
    } catch (e) {}
  }
}

function renderTelemetry() {
  const el = $('#telem');
  if (!el) return;

  initCollapsibles();

  const keys = selectedKeys();
  let sat = SATS[STATE.liveSat];

  if (!sat || !isSelected(STATE.liveSat)) sat = SATS[keys[0]];
  if (!sat || !sat.satrec) {
    el.innerHTML = '<div class="empty" style="padding:18px 6px">Выберите объекты слева</div>';
    return;
  }

  try {
    const now = new Date();
    const lk = look(sat.satrec, STATE.obs, now);
    const sub = subPoint(sat.satrec, now);

    const sun = sunEcef(now);
    const satKm = satelliteEcf(sat.satrec, now);
    const lit = isSunlit(satKm, sun);
    const sunAlt = lookEcf(STATE.obs, sun).el;

    let nextPass = null;
    STATE.passes.forEach(p => {
      if (!nextPass && p.satKey === sat.key && p.t0 > Date.now()) nextPass = p;
    });

    function cell(label, value, cls) {
      return '<div class="tcell"><span>' + label + '</span><b' +
        (cls ? ' class="' + cls + '"' : '') + '>' + value + '</b></div>';
    }

    el.innerHTML =
      '<div class="hd"><span class="swatch" style="background:' + sat.color + ';color:' + sat.color +
      '"></span><b>' + sat.name + '</b>' +
      '<span class="badge" style="margin-left:auto">SGP4</span></div><div class="tgrid">' +
      cell('Азимут', lk ? lk.az.toFixed(2) + '°' : '—', (lk && lk.el > 0) ? 'hi' : '') +
      cell('Высота', lk ? lk.el.toFixed(2) + '°' : '—', (lk && lk.el > 0) ? 'hi' : '') +
      cell('Дистанция', lk ? Math.round(lk.dist) + ' км' : '—') +
      cell('Высота орбиты', sub ? Math.round(sub.alt) + ' км' : '—') +
      cell('Подспутн. точка', sub ? sub.lat.toFixed(2) + '° ' + sub.lon.toFixed(2) + '°' : '—') +
      cell('Освещён', lit ? 'да' : 'в тени') + '</div><div class="nextpass">' +
      ((lk && lk.el > 0)
        ? '<span style="color:var(--gr)">● Сейчас над горизонтом</span> · Солнце ' + sunAlt.toFixed(1) + '°'
        : (nextPass
            ? 'Следующий пролёт через <b>' + formatDuration(nextPass.t0 - Date.now()) + '</b><br>' +
              '<span style="font-family:var(--mono);font-size:10.5px">' +
              fmt.ts.format(new Date(nextPass.t0)) + ' · макс ' + nextPass.maxEl.toFixed(0) + '° · ' +
              azimuthName(nextPass.azRise) + '→' + azimuthName(nextPass.azSet) + '</span>'
            : 'Солнце ' + sunAlt.toFixed(1) + '° · пролётов в окне нет')) +
      '</div><div style="margin-top:10px;display:flex;gap:6px">' +
      '<button class="btn sm" id="followBtn" style="flex:1">' +
      (STATE.follow ? 'Стоп' : 'Следить') + '</button>' +
      '<button class="btn sm" id="centerBtn" style="flex:1">На спутник</button></div>';

    on('#followBtn', 'click', () => {
      STATE.follow = !STATE.follow;
      toast(STATE.follow ? 'Карта следует за спутником' : 'Слежение выключено');
    });

    on('#centerBtn', 'click', () => {
      const s = subPoint(sat.satrec, new Date());
      if (s) MAP.view(s.lat, s.lon, MAP.engine === 'ymaps' ? 4 : 3.6);
    });

    STATE.liveSat = sat.key;

    scene.markers = scene.markers.filter(m => !m.live);
    if (sub) {
      scene.markers.push({
        lat: sub.lat,
        lon: sub.lon,
        cls: 'mk-sat',
        color: sat.color,
        live: true,
        html: '<div class="mk-sat" style="--c:' + sat.color +
              '"><span class="ring"></span><span class="wings"></span><span class="core"></span></div>' +
              '<div class="mk-lbl">' + sat.name + '</div>',
        title: sat.name
      });
    }

    MAP.render();
  } catch (e) {
    console.warn('telem', e);
  }
}

  on('#trCalc', 'click', runTransits);

  function runTransits() {
    let satellites = [];

    selectedKeys().forEach(key => {
      const sat = SATS[key];
      if (!sat || !sat.satrec) return;

      if (sat.station || key === 'hst') satellites.push(sat);
      if (sat.children) satellites = satellites.concat(sat.children.slice(0, 4));
    });

    if (!satellites.length) {
      toast('Выберите хотя бы одну станцию', 'err');
      return;
    }

    if (satellites.length > 8) {
      satellites.length = 8;
      toast('Для скорости считаем первые 8 объектов');
    }

    const days = (+$('#trDays').value) * 864e5;
    const progressBar = $('#trProgress');
    const statusEl = $('#trStatus');
    const barEl = $('#trBar');

    if (progressBar) progressBar.style.display = 'block';

    STATE.transits = { moon: [], sun: [] };

    const start = Date.now();
    let counter = 0;
    const total = satellites.length * 2;

    (async function () {
      for (let si = 0; si < satellites.length; si++) {
        const sat = satellites[si];
        const bodies = ['moon', 'sun'];

        for (let bi = 0; bi < 2; bi++) {
          const body = bodies[bi];

          if (statusEl) {
            statusEl.textContent = sat.name + ' · ' +
              (body === 'moon' ? 'Луна' : 'Солнце') + ' · ' +
              (counter + 1) + '/' + total + ' · ' +
              $('#trDays').value + ' сут · SGP4';
          }

          try {
            const found = await findTransits(sat, STATE.obs, start, days, body, fraction => {
              if (barEl) {
                barEl.style.width = (((counter + fraction) / total) * 100).toFixed(1) + '%';
              }
            });
            STATE.transits[body] = STATE.transits[body].concat(found);
          } catch (e) {
            console.warn('transit', e);
          }

          counter++;
          if (barEl) barEl.style.width = (counter / total * 100) + '%';
          await nextFrame();
        }
      }

      if (progressBar) progressBar.style.display = 'none';
      setProgress(1);

      STATE.transits.moon.sort((a, b) => a.tMin - b.tMin);
      STATE.transits.sun.sort((a, b) => a.tMin - b.tMin);

      if ($('#moonCnt')) $('#moonCnt').textContent = STATE.transits.moon.length;
      if ($('#sunCnt')) $('#sunCnt').textContent = STATE.transits.sun.length;

      renderTransits();

      toast(
        'Найдено: Луна — ' + STATE.transits.moon.length +
        ', Солнце — ' + STATE.transits.sun.length,
        'ok'
      );
    })();
  }

  const TRANSIT_TYPE_COLORS = {
    'полный': '#4ade80',
    'частный': '#ffb347',
    'касание': '#ff7ad9',
    'промах': '#94a6c6'
  };

  function renderTransits() {
    function buildList(list, kind) {
      if (!list.length) {
        return '<div class="empty" style="padding:26px 10px">' +
          'За выбранный период транзитов и касаний нет. ' +
          'Попробуйте 14–30 суток или другую точку.</div>';
      }

      return list.map((t, i) => {
        return '<div class="tcard" data-k="' + kind + '" data-i="' + i + '">' +
          '<div class="tt"><b>' + formatTimeMs(t.tMin).substring(0, 8) + '</b>' +
          '<i>' + fmt.d.format(new Date(t.tMin)) + ' · ' + fmt.t.format(new Date(t.tMin)) + '</i></div>' +
          '<div class="tg"><span style="color:' + t.color + '">● ' + t.satName + '</span>' +
          '<span style="color:' + (TRANSIT_TYPE_COLORS[t.type] || '#94a6c6') + ';font-weight:700">' +
          t.type + '</span>' +
          (t.dur != null ? '<span>длит. <em>' + (t.dur / 1000).toFixed(2) + ' с</em></span>' : '') +
          '<span>мин. Δ <em>' + t.minSep.toFixed(1) + '″</em></span>' +
          '<span>R <em>' + t.Rbody.toFixed(0) + '″</em></span></div>' +
          '<div class="tg" style="margin-top:5px">' +
          '<span>' + (kind === 'moon' ? 'Луна' : 'Солнце') + ': <em>' + t.bodyEl.toFixed(1) +
          '°</em> / аз <em>' + t.bodyAz.toFixed(0) + '°</em></span>' +
          '<span>спутник: <em>' + t.satEl.toFixed(1) + '°</em> / ' +
          Math.round(t.distSat) + ' км</span>' +
          (kind === 'moon' && t.phase != null
            ? '<span>фаза <em>' + (t.phase * 100).toFixed(0) + '%</em></span>'
            : '') +
          '<span style="color:' + (t.lit ? 'var(--gr)' : 'var(--rd)') + '">' +
          (t.lit ? 'освещён ✓' : 'в тени') + '</span></div>' +
          (t.offKm != null
            ? '<div class="tg" style="margin-top:5px">' +
              '<span>ось: <em>' + t.axis.lat.toFixed(3) + '°, ' + t.axis.lon.toFixed(3) + '°</em></span>' +
              '<span>полуширина <em>' +
              (t.halfWidthKm < 10 ? t.halfWidthKm.toFixed(2) : t.halfWidthKm.toFixed(1)) +
              ' км</em></span>' +
              '<span style="color:' + (t.offKm <= t.halfWidthKm ? 'var(--gr)' : 'var(--am)') + '">' +
              'вы в <em>' + t.offKm.toFixed(1) + ' км</em> от оси</span></div>'
            : '') +
          '</div>';
      }).join('');
    }

    if ($('#moonList')) $('#moonList').innerHTML = buildList(STATE.transits.moon, 'moon');
    if ($('#sunList')) $('#sunList').innerHTML = buildList(STATE.transits.sun, 'sun');

    $$('.tcard').forEach(card => {
      card.onclick = () => {
        $$('.tcard').forEach(x => x.classList.remove('sel'));
        card.classList.add('sel');

        const transit = STATE.transits[card.dataset.k][+card.dataset.i];
        if (!transit) return;

        setTransit(transit);

        if ($('#cuInfo')) {
          $('#cuInfo').innerHTML =
            '<b style="color:' + transit.color + '">' + transit.satName + '</b> · ' +
            transit.type + ' · ' + transit.eph + '<br>' +
            'середина ' + formatTimeMs(transit.tMin) +
            (transit.dur != null
              ? ' · длительность ' + (transit.dur / 1000).toFixed(2) + ' с'
              : ' · касание/промах') +
            '<br>импакт-параметр ' + transit.minSep.toFixed(1) + '″ (' +
            (transit.minSep / transit.Rbody * 100).toFixed(0) + '% R)' +
            (transit.PA != null ? ' · PA хорды ' + transit.PA.toFixed(0) + '°' : '') +
            '<br>угл. размер станции ' + transit.satAng.toFixed(2) + '″ · ' +
            'высота светила ' + transit.bodyEl.toFixed(1) + '° · ' +
            'качество ' + transit.quality + '/8';
        }

        if ($('#trDetail')) {
          $('#trDetail').innerHTML =
            '<b style="color:' + transit.color + '">' + transit.satName + '</b> · ' +
            transit.type + ' · ' + fmt.full.format(new Date(transit.tMin)) +
            (transit.axis
              ? '<br>Ось полосы: <b>' + transit.axis.lat.toFixed(3) + '°, ' +
                transit.axis.lon.toFixed(3) + '°</b>, полуширина <b>' +
                (transit.halfWidthKm < 10
                  ? transit.halfWidthKm.toFixed(2)
                  : transit.halfWidthKm.toFixed(1)) +
                ' км</b>, смещение точки <b style="color:' +
                (transit.offKm <= transit.halfWidthKm ? 'var(--gr)' : 'var(--am)') + '">' +
                transit.offKm.toFixed(1) + ' км</b>'
              : '') +
            (transit.kind === 'sun'
              ? '<br><span style="color:var(--rd)">Наблюдение Солнца — только с ' +
                'сертифицированным солнечным фильтром!</span>'
              : '');
        }
      };
    });
  }

  on('#trCopy', 'click', () => {
    const lines = [];

    ['moon', 'sun'].forEach(kind => {
      STATE.transits[kind].forEach(t => {
        lines.push([
          (kind === 'moon' ? 'Луна' : 'Солнце'),
          t.satName,
          t.type,
          new Date(t.tMin).toISOString(),
          t.dur != null ? (t.dur / 1000).toFixed(2) + 'с' : '-',
          t.minSep.toFixed(1) + '"',
          'эл.' + t.bodyEl.toFixed(1) + '°',
          'аз' + t.bodyAz.toFixed(0) + '°',
          t.axis
            ? (t.axis.lat.toFixed(3) + ',' + t.axis.lon.toFixed(3) +
               ' ±' + t.halfWidthKm.toFixed(2) + 'км')
            : '-',
          t.eph
        ].join(' | '));
      });
    });

    if (!lines.length) {
      toast('Список пуст', 'err');
      return;
    }

    const text = 'Транзиты · точка ' + STATE.obs.lat.toFixed(4) + ', ' +
      STATE.obs.lon.toFixed(4) + '\n' + lines.join('\n');

    function fallbackCopy() {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        toast('Скопировано: ' + lines.length + ' событий', 'ok');
      } catch (e) {
        toast('Не удалось скопировать', 'err');
      }
      ta.remove();
    }

    if (navigator.clipboard) {
      navigator.clipboard.writeText(text).then(
        () => toast('Скопировано: ' + lines.length + ' событий', 'ok'),
        fallbackCopy
      );
    } else {
      fallbackCopy();
    }
  });

  let computing = false;

  async function recompute() {
    if (computing) return;
    computing = true;

    const button = $('#calcBtn');
    const buttonLabel = $('#calcTxt');

    if (button) {
      button.style.pointerEvents = 'none';
      button.style.opacity = '0.7';
    }
    if (buttonLabel) buttonLabel.textContent = 'Расчёт…';

    const startedAt = Date.now();
    const targets = [];

    selectedKeys().forEach(key => {
      const sat = SATS[key];
      if (!sat || !sat.satrec) return;

      if (sat.children && sat.children.length) sat.children.forEach(c => targets.push(c));
      else targets.push(sat);
    });

    if (!targets.length) {
      STATE.passes = [];
      renderPasses();
      computing = false;
      if (button) {
        button.style.pointerEvents = '';
        button.style.opacity = '1';
      }
      if (buttonLabel) buttonLabel.textContent = 'Рассчитать пролёты';
      toast('Выберите объекты для расчёта');
      return;
    }

    if (targets.length > 70) targets.length = 70;

    const step = STATE.hours <= 12 ? 20
               : STATE.hours <= 24 ? 30
               : STATE.hours <= 72 ? 60
               : 120;

    STATE.passes = [];

    const start = Date.now();
    const end = start + STATE.hours * 3600e3;

    for (let i = 0; i < targets.length; i++) {
      const sat = targets[i];

      if (buttonLabel) {
        buttonLabel.textContent = 'Расчёт ' + Math.round((i + 1) / targets.length * 100) + '%';
      }

      if ($('#passesNote')) {
        $('#passesNote').textContent = sat.name + ' · ' +
          ((Date.now() - startedAt) / 1000).toFixed(1) + ' с';
      }

      try {
        const found = await computePasses(
          sat.satrec, STATE.obs, start, end,
          { step, minEl: STATE.minEl },
          setProgress
        );

        (function (sourceSat) {
          found.forEach(pass => {
            pass.name = sourceSat.name;
            pass.color = sourceSat.color;
            pass.satKey = sourceSat.parent || sourceSat.key;
            pass.rec = sourceSat.satrec;
            pass.size = sourceSat.size;
            pass.sky = pass.pts.map(pt => ({ t: pt.t, az: pt.az, el: pt.el }));
            pass.id = sourceSat.key + '_' + pass.t0;
          });
        })(sat);

        STATE.passes = STATE.passes.concat(found);
      } catch (e) {
        console.warn('pass', e);
      }

      setProgress((i + 1) / targets.length);
      await nextFrame();
    }

    STATE.passes.sort((a, b) => a.t0 - b.t0);
    renderPasses();
    setProgress(1);
    computing = false;

    if (button) {
      button.style.pointerEvents = '';
      button.style.opacity = '1';
    }
    if (buttonLabel) buttonLabel.textContent = 'Рассчитать пролёты';

    if ($('#passesNote')) {
      $('#passesNote').textContent =
        'Нажмите на карточку — траектория отобразится на карте и на небе.';
    }

    toast(
      'Готово: ' + STATE.passes.length + ' пролётов за ' + STATE.hours +
      ' ч (' + ((Date.now() - startedAt) / 1000).toFixed(1) + ' с)',
      'ok'
    );

    let keep = null;
    if (STATE.activePass) {
      STATE.passes.forEach(p => { if (p.id === STATE.activePass.id) keep = p; });
    }

    if (keep) setActivePass(keep);
    else if (STATE.passes.length) setActivePass(STATE.passes[0]);
    else renderScene();
  }

  setInterval(() => {
    const now = new Date();

    if ($('#clockLocal')) $('#clockLocal').textContent = fmt.ts.format(now);
    if ($('#clockUtc')) $('#clockUtc').textContent = 'UTC ' + now.toISOString().substring(11, 19);

    try { renderTelemetry(); } catch (e) {}
  }, 1000);

  setInterval(() => {
    try {
      scene.night = nightInfo(new Date());
      bumpRev();
      MAP.render();
    } catch (e) {}
  }, 60000);

  (function init() {
    try {
      setLoader('Подготовка…', 0.05);

      syncObserver();
      setStarCount();
      buildDemoCatalog();

      MAP.init();
      TMAP.init();
      MAP.setClick(onMapClick);

      if (VM) VM.view(STATE.obs.lat, STATE.obs.lon, 3.4);
      if (T_VEC) T_VEC.view(25, 10, 2);

      scene.night = nightInfo(new Date());
      if (T_VEC) T_VEC.scene = { tracks: [], circles: [], markers: [], night: null, rev: 0 };

      if (VM) VM.draw();
      if (T_VEC) T_VEC.draw();

      renderScene();
      drawSky();
      startSkyLoop();
      drawCloseup();
      drawCurve();

      setLoader('Готово', 1);
      if (window.__hideLoader) window.__hideLoader();

      recompute()
        .then(() => {
          fetchLiveTLE()
            .then(ok => {
              if (ok) {
                toast('TLE загружены с CelesTrak — пересчитываю пролёты', 'ok');
                if ($('#dataNote')) {
                  $('#dataNote').innerHTML =
                    'Элементы орбит: <b style="color:var(--gr)">CelesTrak</b>, ' +
                    'обновляются кнопкой «Обновить TLE».';
                }
                return recompute();
              } else {
                toast('CelesTrak недоступен — работаем на демо-элементах', 'err');
                if ($('#dataNote')) {
                  $('#dataNote').innerHTML =
                    '<b style="color:var(--rd)">CelesTrak недоступен.</b> ' +
                    'Расчёт по демо-элементам: времена условны. ' +
                    'Нажмите «Обновить TLE», когда появится сеть.';
                }
              }
            })
            .catch(e => { console.warn('tle', e); });

          setTimeout(() => { loadGroups().catch(() => {}); }, 1200);
        })
        .catch(e => {
          console.warn('recompute', e);
          toast('Ошибка расчёта: ' + (e && e.message || e), 'err');
        });

      MAP.toYm(true);

      setTimeout(() => { loadDeepStars(0).catch(() => {}); }, 900);

      setTimeout(() => { loadIAUConstellations().catch(() => {}); }, 1500);

      (function loadPreciseCoastlines() {
        fetchText('https://cdn.jsdelivr.net/npm/world-atlas@2/land-110m.json', 15000)
          .then(text => {
            const script = document.createElement('script');
            script.src = 'https://cdn.jsdelivr.net/npm/topojson-client@3/dist/topojson-client.min.js';
            document.head.appendChild(script);

            return new Promise((resolve, reject) => {
              script.onload = () => resolve(text);
              script.onerror = () => reject(new Error('topojson'));
              setTimeout(() => reject(new Error('topojson timeout')), 15000);
            });
          })
          .then(text => {
            const topo = JSON.parse(text);
            const geo = window.topojson.feature(topo, topo.objects.land);
            const rings = [];

            function collect(geometry) {
              if (!geometry) return;
              if (geometry.type === 'Polygon') {
                geometry.coordinates.forEach(ring => rings.push(ring));
              } else if (geometry.type === 'MultiPolygon') {
                geometry.coordinates.forEach(polygon => {
                  polygon.forEach(ring => rings.push(ring));
                });
              }
            }

            (geo.features || []).forEach(feature => collect(feature.geometry));

            if (rings.length) {
              COAST = rings.map(ring => ring.map(pt => [+pt[0], +pt[1]]));
              if (VM) VM.draw();
              if (T_VEC) T_VEC.draw();
              toast('Загружены точные береговые линии', 'ok');
            }
          })
          .catch(() => {});
      })();
    } catch (e) {
      console.error(e);
      setLoader('Ошибка инициализации', 1);
      if (window.__showErr) {
        window.__showErr('Инициализация: ' + (e && e.message ? e.message : e));
      }
      if (window.__hideLoader) window.__hideLoader();
    }
  })();

  window.addEventListener('resize', () => {
    try {
      skyCache.key = null;
      if (VM) VM.resize();
      if (T_VEC) T_VEC.resize();
      drawSky();
      MAP.invalidate();
    } catch (e) {}
  });

})();
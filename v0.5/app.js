(function () {
  'use strict';
  /* ---------- диагностика библиотек ---------- */
  function L_(t, p) {
    var a = document.getElementById('loadTxt'),
      b = document.getElementById('loadBar');
    if (a) a.textContent = t;
    if (b && p != null) b.style.width = p * 100 + '%';
  }
  if (typeof window.satellite === 'undefined') {
    L_('satellite.js не загружен', 1);
    if (window.__showErr)
      window.__showErr(
        'Не удалось загрузить satellite.js с cdn.jsdelivr.net. Проверьте сеть и обновите страницу.'
      );
    return;
  }

  /* ================= УТИЛИТЫ ================= */
  var D2R = Math.PI / 180,
    R2D = 180 / Math.PI,
    RE = 6371.0088,
    RE_EQ = 6378.137,
    AU = 1.495978707e8,
    RSUN = 695700,
    RMOON = 1737.4,
    MU = 398600.4418,
    J2C = 1.08262668e-3,
    WE_ = 7.2921159e-5,
    GMS = 1.32712440018e11,
    GMM = 4902.8;
  function clamp(v, a, b) {
    return v < a ? a : v > b ? b : v;
  }
  function norm3(v) {
    var n = Math.hypot(v.x, v.y, v.z) || 1;
    return { x: v.x / n, y: v.y / n, z: v.z / n };
  }
  function dot3(a, b) {
    return a.x * b.x + a.y * b.y + a.z * b.z;
  }
  function raf() {
    return new Promise(function (r) {
      requestAnimationFrame(r);
    });
  }
  function $(s) {
    return document.querySelector(s);
  }
  function $$(s) {
    return Array.prototype.slice.call(document.querySelectorAll(s));
  }
  function on(sel, ev, fn) {
    var el = $(sel);
    if (el) el.addEventListener(ev, fn);
    return el;
  }
  function onAll(sel, ev, fn) {
    $$(sel).forEach(function (el) {
      el.addEventListener(ev, fn);
    });
  }
  function rev(x) {
    return ((x % 360) + 360) % 360;
  }
  var ru = {
    d: new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: 'short' }),
    dw: new Intl.DateTimeFormat('ru-RU', { weekday: 'short', day: '2-digit', month: 'long' }),
    t: new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' }),
    ts: new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    full: new Intl.DateTimeFormat('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }),
  };
  function tms(ms) {
    var d = new Date(ms);
    function p(n, l) {
      return String(n).padStart(l || 2, '0');
    }
    return (
      p(d.getHours()) +
      ':' +
      p(d.getMinutes()) +
      ':' +
      p(d.getSeconds()) +
      '.' +
      p(d.getMilliseconds(), 3)
    );
  }
  function hhmmss(ms) {
    var s = Math.max(0, Math.round(ms / 1000));
    return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }
  var AZ16 = [
    'С',
    'ССВ',
    'СВ',
    'ВСВ',
    'В',
    'ВЮВ',
    'ЮВ',
    'ЮЮВ',
    'Ю',
    'ЮЮЗ',
    'ЮЗ',
    'ЗЮЗ',
    'З',
    'ЗСЗ',
    'СЗ',
    'ССЗ',
  ];
  function azName(a) {
    return AZ16[Math.round(rev(a) / 22.5) % 16];
  }
  window.toast = function (msg, type) {
    var w = $('#toasts');
    if (!w) return;
    var el = document.createElement('div');
    el.className = 'toast ' + (type || '');
    el.innerHTML = msg;
    w.appendChild(el);
    setTimeout(function () {
      el.style.transition = '.4s';
      el.style.opacity = '0';
      el.style.transform = 'translateX(40px)';
      setTimeout(function () {
        el.remove();
      }, 400);
    }, 5000);
  };
  function setProg(p) {
    var el = $('#prog');
    if (el) {
      el.style.width = (p * 100).toFixed(1) + '%';
      if (p >= 1)
        setTimeout(function () {
          el.style.width = '0';
        }, 700);
    }
  }
  function destPoint(lat, lon, brg, km) {
    var dr = km / RE,
      la = lat * D2R,
      lo = lon * D2R,
      b = brg * D2R;
    var la2 = Math.asin(Math.sin(la) * Math.cos(dr) + Math.cos(la) * Math.sin(dr) * Math.cos(b));
    var lo2 =
      lo +
      Math.atan2(
        Math.sin(b) * Math.sin(dr) * Math.cos(la),
        Math.cos(dr) - Math.sin(la) * Math.sin(la2)
      );
    return [la2 * R2D, ((lo2 * R2D + 540) % 360) - 180];
  }
  function haversine(a, b) {
    var dLat = (b.lat - a.lat) * D2R,
      dLon = (b.lon - a.lon) * D2R;
    var h =
      Math.pow(Math.sin(dLat / 2), 2) +
      Math.cos(a.lat * D2R) * Math.cos(b.lat * D2R) * Math.pow(Math.sin(dLon / 2), 2);
    return 2 * RE * Math.asin(Math.sqrt(h));
  }
  function splitTrack(pts) {
    var out = [],
      cur = [],
      i;
    for (i = 0; i < pts.length; i++) {
      if (cur.length && Math.abs(pts[i][1] - cur[cur.length - 1][1]) > 180) {
        out.push(cur);
        cur = [];
      }
      cur.push(pts[i]);
    }
    if (cur.length) out.push(cur);
    return out;
  }

  /* ================= КАТАЛОГ ================= */
  var CATALOG = [
    {
      key: 'iss',
      name: 'МКС',
      full: 'Международная космическая станция',
      cat: 25544,
      color: '#38e8ff',
      mag: -1.3,
      size: 109,
      station: true,
    },
    {
      key: 'css',
      name: 'Тяньгун',
      full: 'Китайская космическая станция',
      cat: 48274,
      color: '#ff6b6b',
      mag: 0.4,
      size: 36,
      station: true,
    },
    {
      key: 'hst',
      name: 'Хаббл',
      full: 'Hubble Space Telescope',
      cat: 20580,
      color: '#8b7cff',
      mag: 2.1,
      size: 13,
    },
    {
      key: 'rassvet',
      name: 'Рассвет',
      full: 'Рассвет · Бюро 1440',
      color: '#4ade80',
      mag: 3.4,
      size: 6,
    },
    {
      key: 'terra',
      name: 'Terra',
      full: 'NASA Terra (EOS AM-1)',
      cat: 25994,
      color: '#ffb347',
      mag: 2.6,
      size: 8,
    },
    {
      key: 'noaa19',
      name: 'NOAA-19',
      full: 'Метеоспутник NOAA-19',
      cat: 33591,
      color: '#22d3ee',
      mag: 3.1,
      size: 6,
    },
    {
      key: 's6a',
      name: 'Sentinel-6A',
      full: 'Sentinel-6 Michael Freilich',
      cat: 46984,
      color: '#ff7ad9',
      mag: 3.3,
      size: 7,
    },
    {
      key: 'sl',
      name: 'Starlink',
      full: 'Starlink (первые 18)',
      group: 'starlink',
      limit: 18,
      color: '#9fe8ff',
      mag: 3.8,
      size: 25,
      multi: true,
    },
    {
      key: 'ow',
      name: 'OneWeb',
      full: 'OneWeb (первые 8)',
      group: 'oneweb',
      limit: 8,
      color: '#c9b6ff',
      mag: 4.2,
      size: 10,
      multi: true,
    },
  ];
  var FALLBACK = {
    iss: {
      incl: 51.6409,
      ecc: 0.0006317,
      argp: 69.9862,
      ma: 25.2006,
      mm: 15.49560532,
      intl: '98067A',
    },
    css: { incl: 41.47, ecc: 0.00072, argp: 120, ma: 240, mm: 15.61, intl: '21035A' },
    hst: { incl: 28.47, ecc: 0.00027, argp: 80, ma: 280, mm: 15.09, intl: '90037B' },
    rassvet: { incl: 97.4, ecc: 0.0012, argp: 90, ma: 180, mm: 15.08, intl: '23070A' },
    terra: { incl: 98.2, ecc: 0.00012, argp: 90, ma: 270, mm: 14.571, intl: '99068A' },
    noaa19: { incl: 99.1, ecc: 0.0014, argp: 90, ma: 0, mm: 14.123, intl: '09005A' },
    s6a: { incl: 66.04, ecc: 0.0001, argp: 90, ma: 90, mm: 14.81, intl: '20086A' },
    sl: { incl: 53, ecc: 0.00015, argp: 90, ma: 0, mm: 15.056, intl: '20019A' },
    ow: { incl: 87.9, ecc: 0.0002, argp: 90, ma: 0, mm: 14.99, intl: '22020A' },
  };
  var SATS = {};
  function tleChecksum(l) {
    var s = 0,
      i,
      c;
    for (i = 0; i < l.length; i++) {
      c = l.charAt(i);
      if (c >= '0' && c <= '9') s += +c;
      else if (c === '-') s += 1;
    }
    return s % 10;
  }
  function epochStr(d) {
    var st = Date.UTC(d.getUTCFullYear(), 0, 0),
      doy = (d - st) / 864e5;
    return String(d.getUTCFullYear()).slice(2) + doy.toFixed(8).padStart(12, '0');
  }
  var seedN = 0;
  function synthTLE(cat, name, el, d, raan) {
    if (raan == null) raan = (seedN++ * 47) % 360;
    var l1 =
      '1 ' +
      String(cat).padStart(5, '0') +
      'U ' +
      el.intl.padEnd(8, ' ') +
      '   ' +
      epochStr(d) +
      '  .00016717 00000-0  10270-3 0  9002';
    var l2 =
      '2 ' +
      String(cat).padStart(5, '0') +
      ' ' +
      el.incl.toFixed(4).padStart(8) +
      ' ' +
      raan.toFixed(4).padStart(8) +
      ' ' +
      el.ecc.toFixed(7).substring(2).padEnd(8) +
      ' ' +
      el.argp.toFixed(4).padStart(8) +
      ' ' +
      el.ma.toFixed(4).padStart(8) +
      ' ' +
      el.mm.toFixed(8).padStart(11) +
      '    1';
    return [name, l1 + tleChecksum(l1), l2 + tleChecksum(l2)];
  }
  function parseTLE(text) {
    var L = text
        .split(/\r?\n/)
        .map(function (s) {
          return s.trim();
        })
        .filter(Boolean),
      out = [],
      i,
      nm;
    for (i = 0; i < L.length - 1; i++) {
      if (/^1 \d{5}/.test(L[i]) && /^2 \d{5}/.test(L[i + 1])) {
        nm = i > 0 && !/^[12] \d{5}/.test(L[i - 1]) ? L[i - 1] : 'SAT-' + L[i].substring(2, 7);
        out.push([nm, L[i], L[i + 1]]);
        i++;
      }
    }
    return out;
  }
  function recEpoch(r) {
    try {
      return new Date((r.jdsatepoch + r.jdsatepochF - 2440587.5) * 864e5);
    } catch (e) {
      return null;
    }
  }
  function fetchTxt(url, ms) {
    var c = new AbortController(),
      t = setTimeout(function () {
        c.abort();
      }, ms || 6000);
    return fetch(url, { signal: c.signal, cache: 'no-store' }).then(
      function (r) {
        clearTimeout(t);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.text();
      },
      function (e) {
        clearTimeout(t);
        throw e;
      }
    );
  }
  var CELE = 'https://celestrak.org/NORAD/elements/gp.php';
  function mkSat(c, tle, src) {
    try {
      var sr = satellite.twoline2satrec(tle[1], tle[2]),
        o = {},
        k;
      for (k in c) o[k] = c[k];
      o.tle = tle;
      o.satrec = sr;
      o.src = src;
      o.ep = recEpoch(sr);
      o.children = c.children || [];
      return o;
    } catch (e) {
      return null;
    }
  }
  function demoChildren(c, n, d) {
    var out = [],
      i,
      nm,
      r,
      sr;
    for (i = 0; i < n; i++) {
      nm = (c.key === 'sl' ? 'STARLINK-' : 'ONEWEB-') + (1000 + i * 13);
      r = synthTLE(
        44000 + i * 7 + (c.key === 'sl' ? 0 : 300),
        nm,
        FALLBACK[c.key],
        d,
        i * (360 / n)
      );
      sr = satellite.twoline2satrec(r[1], r[2]);
      out.push({
        key: c.key + '#' + i,
        name: nm,
        tle: r,
        satrec: sr,
        src: 'демо',
        ep: recEpoch(sr),
        color: c.color,
        mag: c.mag,
        size: c.size,
        parent: c.key,
        isChild: true,
      });
    }
    return out;
  }
  function buildDemoCatalog() {
    var now = new Date();
    CATALOG.forEach(function (c, i) {
      var fb = FALLBACK[c.key];
      if (!fb) return;
      var s = mkSat(c, synthTLE(25000 + i, c.name, fb, now), c.multi ? 'демо-группа' : 'демо');
      if (!s) return;
      if (c.multi) {
        s.children = demoChildren(c, c.key === 'sl' ? 10 : 6, now);
        s.satrec = s.children[0].satrec;
        s.ep = s.children[0].ep;
      }
      SATS[c.key] = s;
    });
    renderSatList();
    updateSrcBadge();
  }
  function fetchLiveTLE() {
    L_('Запрос к CelesTrak…', 0.3);
    var jobs = [
      fetchTxt(CELE + '?GROUP=stations&FORMAT=tle', 7000).catch(function () {
        return null;
      }),
      fetchTxt(CELE + '?CATNR=20580&FORMAT=tle', 7000).catch(function () {
        return null;
      }),
      fetchTxt(CELE + '?CATNR=25994&FORMAT=tle', 7000).catch(function () {
        return null;
      }),
      fetchTxt(CELE + '?CATNR=33591&FORMAT=tle', 7000).catch(function () {
        return null;
      }),
      fetchTxt(CELE + '?CATNR=46984&FORMAT=tle', 7000).catch(function () {
        return null;
      }),
      fetchTxt(CELE + '?NAME=RASSVET&FORMAT=tle', 7000).catch(function () {
        return null;
      }),
    ];
    return Promise.all(jobs).then(function (res) {
      var byCat = {},
        ras = null,
        anyLive = false;
      res.forEach(function (t, i) {
        if (!t) return;
        var rc = parseTLE(t);
        if (!rc.length) return;
        anyLive = true;
        if (i === 5) {
          ras = rc[0];
          return;
        }
        rc.forEach(function (x) {
          byCat[+x[1].substring(2, 7)] = x;
        });
      });
      if (!anyLive) return false;
      CATALOG.forEach(function (c) {
        if (!c.cat) return;
        var rec = byCat[c.cat];
        if (!rec) return;
        var s = mkSat(c, rec, 'CelesTrak');
        if (s) {
          var o = SATS[c.key];
          s.children = o ? o.children : [];
          SATS[c.key] = s;
        }
      });
      if (ras) {
        var cc = null;
        CATALOG.forEach(function (x) {
          if (x.key === 'rassvet') cc = x;
        });
        if (cc) {
          var s2 = mkSat(cc, ras, 'CelesTrak');
          if (s2) SATS.rassvet = s2;
        }
      }
      renderSatList();
      updateSrcBadge();
      return true;
    });
  }
  function loadGroups() {
    var groups = CATALOG.filter(function (x) {
        return x.multi;
      }),
      i = 0;
    function next() {
      if (i >= groups.length) return Promise.resolve();
      var c = groups[i++],
        p = SATS[c.key];
      if (!p) return next();
      return fetchTxt(CELE + '?GROUP=' + c.group + '&FORMAT=tle', 20000)
        .then(function (t) {
          var rc = parseTLE(t).slice(0, c.limit);
          if (!rc.length) throw new Error('empty');
          p.children = rc.map(function (r, j) {
            var sr = satellite.twoline2satrec(r[1], r[2]);
            return {
              key: c.key + '#' + j,
              name: r[0],
              tle: r,
              satrec: sr,
              src: 'CelesTrak',
              ep: recEpoch(sr),
              color: c.color,
              mag: c.mag,
              size: c.size,
              parent: c.key,
              isChild: true,
            };
          });
          p.satrec = p.children[0].satrec;
          p.src = 'CelesTrak';
          p.ep = p.children[0].ep;
          toast(c.name + ': загружено ' + p.children.length + ' объектов', 'ok');
        })
        .catch(function () {})
        .then(function () {
          renderSatList();
          updateSrcBadge();
          return next();
        });
    }
    return next();
  }
  function updateSrcBadge() {
    var arr = Object.keys(SATS).map(function (k) {
      return SATS[k];
    });
    var live = arr.filter(function (s) {
      return s.src === 'CelesTrak';
    }).length;
    var d = $('#srcDot'),
      t = $('#srcTxt');
    if (d && t) {
      if (!arr.length) {
        d.className = 'dot warn';
        t.textContent = 'нет данных';
      } else if (live === arr.length) {
        d.className = 'dot';
        t.textContent = 'CelesTrak · live';
      } else if (!live) {
        d.className = 'dot err';
        t.textContent = 'демо-элементы';
      } else {
        d.className = 'dot warn';
        t.textContent = 'CelesTrak + демо';
      }
    }
    var n = 0;
    arr.forEach(function (s) {
      n += s.children && s.children.length ? s.children.length : 1;
    });
    if ($('#satCount')) $('#satCount').textContent = n;
    var eps = arr
      .map(function (s) {
        return s.ep;
      })
      .filter(function (x) {
        return x && !isNaN(x);
      })
      .sort(function (a, b) {
        return b - a;
      });
    if ($('#tleAge'))
      $('#tleAge').textContent = eps.length
        ? Math.max(0, (Date.now() - eps[0]) / 36e5).toFixed(1) + ' ч'
        : '—';
  }

  /* ================= АСТРОНОМИЯ ================= */
  function jdOf(d) {
    return d.getTime() / 864e5 + 2440587.5;
  }
  function nutation(T) {
    var O = (125.04452 - 1934.136261 * T) * D2R,
      L = (280.4665 + 36000.7698 * T) * D2R,
      Lp = (218.3165 + 481267.8813 * T) * D2R;
    return {
      dPsi:
        ((17.2 * Math.sin(O) +
          1.32 * Math.sin(2 * L) +
          0.206 * Math.sin(2 * O) -
          0.186 * Math.sin(2 * Lp)) /
          3600) *
        D2R,
      dEps:
        ((9.2 * Math.cos(O) +
          0.57 * Math.cos(2 * L) +
          0.1 * Math.cos(2 * O) -
          0.09 * Math.cos(2 * Lp)) /
          3600) *
        D2R,
    };
  }
  function sunEcl(T) {
    var L0 = rev(280.46646 + 36000.76983 * T + 0.0003032 * T * T);
    var M = rev(357.5291092 + 35999.0502909 * T - 0.0001536 * T * T) * D2R;
    var e = 0.016708634 - 0.000042037 * T - 0.0000001267 * T * T;
    var C =
      (1.914602 - 0.004817 * T - 0.000014 * T * T) * Math.sin(M) +
      (0.019993 - 0.000101 * T) * Math.sin(2 * M) +
      0.000289 * Math.sin(3 * M);
    var nu = M * R2D + C;
    return { appLon: rev(L0 + C), R: (1.000001018 * (1 - e * e)) / (1 + e * Math.cos(nu * D2R)) };
  }
  function sunEcef(date) {
    var T = (jdOf(date) - 2451545) / 36525,
      g = satellite.gstime(date),
      s = sunEcl(T),
      nu = nutation(T);
    var lam = (s.appLon - 0.00569 - 0.00478 * Math.sin((125.04 - 1934.136 * T) * D2R)) * D2R;
    var eps = (23.439291 - 0.0130042 * T) * D2R + nu.dEps,
      R = s.R * AU;
    var x = R * Math.cos(lam),
      y = R * Math.sin(lam);
    return satellite.eciToEcf({ x: x, y: y * Math.cos(eps), z: y * Math.sin(eps) }, g);
  }
  var MT_L = [
    [0, 0, 1, 0, -6288774, -20905355],
    [2, 0, -1, 0, 1274027, -3699111],
    [2, 0, 0, 0, 658314, -2955968],
    [0, 0, 2, 0, 213618, -569925],
    [0, 1, 0, 0, -185116, 48888],
    [0, 0, 0, 2, -114332, -3149],
    [2, 0, -2, 0, 58793, 246158],
    [2, -1, -1, 0, 57066, -152138],
    [2, 0, 1, 0, 53322, -170733],
    [2, -1, 0, 0, 45758, -204586],
    [0, 1, -1, 0, -40923, -129620],
    [1, 0, 0, 0, -34720, 108743],
    [0, 1, 1, 0, -30824, 104755],
    [2, 0, 0, -2, -15699, 10321],
    [0, 0, 1, -2, 15506, -34720],
    [2, -1, 1, 0, -7805, -26786],
    [0, 2, 0, 0, -5866, -13522],
    [2, 0, -1, 2, -5230, 0],
    [2, 1, -1, 0, 4195, 0],
    [0, 0, 3, 0, 3994, 0],
  ];
  var MT_B = [
    [0, 0, 0, 1, 5128122],
    [0, 0, 1, 1, 280602],
    [0, 0, 1, -1, 277693],
    [2, 0, 0, -1, 173237],
    [2, 0, -1, 1, 55413],
    [2, 0, -1, -1, 46271],
    [2, 0, 0, 1, 32573],
    [0, 0, 2, 1, 17198],
    [2, 0, 1, -1, 9266],
    [0, 0, 2, -1, 8822],
    [2, -1, 0, -1, 8216],
    [2, 0, -2, -1, 4324],
    [2, 0, 1, 1, 4200],
    [2, 1, 0, -1, -3359],
    [2, -1, -1, 1, 2463],
    [2, -1, 0, 1, 2211],
    [0, 1, -1, -1, -2100],
    [0, 1, 0, 1, -1900],
    [2, 0, 0, -3, -1800],
    [0, 0, 1, 3, -1750],
  ];
  function moonEcef(date) {
    var T = (jdOf(date) - 2451545) / 36525,
      g = satellite.gstime(date),
      nu = nutation(T);
    var Lp = rev(
      218.3164477 +
        481267.88123421 * T -
        0.0015786 * T * T +
        Math.pow(T, 3) / 538841 -
        Math.pow(T, 4) / 65194000
    );
    var D =
      rev(
        297.8501921 +
          445267.1114034 * T -
          0.0018819 * T * T +
          Math.pow(T, 3) / 545868 -
          Math.pow(T, 4) / 113065000
      ) * D2R;
    var M =
      rev(357.5291092 + 35999.0502909 * T - 0.0001536 * T * T + Math.pow(T, 3) / 24490000) * D2R;
    var Mp =
      rev(
        134.9633964 +
          477198.8675055 * T +
          0.0087414 * T * T +
          Math.pow(T, 3) / 69699 -
          Math.pow(T, 4) / 14712000
      ) * D2R;
    var F =
      rev(
        93.272095 +
          483202.0175233 * T -
          0.0036539 * T * T -
          Math.pow(T, 3) / 3526000 +
          Math.pow(T, 4) / 863310000
      ) * D2R;
    var E = 1 - 0.002516 * T - 0.0000074 * T * T,
      sl = 0,
      sr = 0,
      sb = 0,
      i,
      t,
      arg,
      cf;
    for (i = 0; i < MT_L.length; i++) {
      t = MT_L[i];
      arg = t[0] * D + t[1] * M + t[2] * Mp + t[3] * F;
      cf = Math.abs(t[1]) === 1 ? E : Math.abs(t[1]) === 2 ? E * E : 1;
      sl += t[4] * cf * Math.sin(arg);
      sr += t[5] * cf * Math.cos(arg);
    }
    for (i = 0; i < MT_B.length; i++) {
      t = MT_B[i];
      arg = t[0] * D + t[1] * M + t[2] * Mp + t[3] * F;
      cf = Math.abs(t[1]) === 1 ? E : Math.abs(t[1]) === 2 ? E * E : 1;
      sb += t[4] * cf * Math.sin(arg);
    }
    var lon = Lp + sl / 1e6 + nu.dPsi * R2D,
      lat = sb / 1e6,
      dist = 385000.56 + sr / 1000;
    var lam = lon * D2R,
      bet = lat * D2R,
      eps = (23.439291 - 0.0130042 * T) * D2R + nu.dEps;
    var xe = dist * Math.cos(bet) * Math.cos(lam),
      ye = dist * Math.cos(bet) * Math.sin(lam),
      ze = dist * Math.sin(bet);
    return {
      ecf: satellite.eciToEcf(
        {
          x: xe,
          y: ye * Math.cos(eps) - ze * Math.sin(eps),
          z: ye * Math.sin(eps) + ze * Math.cos(eps),
        },
        g
      ),
      distKm: dist,
      radiusDeg: Math.asin(RMOON / dist) * R2D,
    };
  }
  var PLANETS = [
    {
      ru: 'Меркурий',
      c: '#c9c2b8',
      N: [48.3313, 3.24587e-5],
      i: 7.0047,
      w: [29.1241, 1.01444e-5],
      a: 0.387098,
      e: [0.205635, 5.59e-10],
      M: [168.6562, 4.0923344368],
      mag: -0.4,
    },
    {
      ru: 'Венера',
      c: '#ffe9b8',
      N: [76.6799, 2.4659e-5],
      i: 3.3946,
      w: [54.891, 1.38374e-5],
      a: 0.72333,
      e: [0.006773, -1.302e-9],
      M: [48.0052, 1.6021302244],
      mag: -4.4,
    },
    {
      ru: 'Марс',
      c: '#ff9d6b',
      N: [49.5574, 2.11081e-5],
      i: 1.8497,
      w: [286.5016, 2.92961e-5],
      a: 1.523688,
      e: [0.093405, 2.516e-9],
      M: [18.6021, 0.5240207766],
      mag: 1.4,
    },
    {
      ru: 'Юпитер',
      c: '#ffe0b0',
      N: [100.4542, 2.76854e-5],
      i: 1.303,
      w: [273.8777, 1.64505e-5],
      a: 5.20256,
      e: [0.048498, 4.469e-9],
      M: [19.895, 0.0830853001],
      mag: -2.4,
    },
    {
      ru: 'Сатурн',
      c: '#f5e6b8',
      N: [113.6634, 2.3898e-5],
      i: 2.4886,
      w: [339.3939, 2.97661e-5],
      a: 9.55475,
      e: [0.055546, -9.499e-9],
      M: [316.967, 0.0334442282],
      mag: 0.8,
    },
  ];
  function planetEcef(p, date) {
    var d = jdOf(date) - 2451543.5,
      g = satellite.gstime(date),
      T = (jdOf(date) - 2451545) / 36525;
    var N = rev(p.N[0] + p.N[1] * d) * D2R,
      inc = p.i * D2R,
      w = rev(p.w[0] + p.w[1] * d) * D2R,
      a = p.a,
      e = p.e[0] + p.e[1] * d;
    var M = rev(p.M[0] + p.M[1] * d) * D2R,
      E = M + e * R2D * Math.sin(M) * (1 + e * Math.cos(M)),
      k,
      dE;
    for (k = 0; k < 8; k++) {
      dE = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
      E -= dE;
      if (Math.abs(dE) < 1e-10) break;
    }
    var xv = a * (Math.cos(E) - e),
      yv = a * Math.sqrt(1 - e * e) * Math.sin(E);
    var v = Math.atan2(yv, xv),
      r = Math.hypot(xv, yv);
    var xh = r * (Math.cos(N) * Math.cos(v + w) - Math.sin(N) * Math.sin(v + w) * Math.cos(inc));
    var yh = r * (Math.sin(N) * Math.cos(v + w) + Math.cos(N) * Math.sin(v + w) * Math.cos(inc));
    var zh = r * Math.sin(v + w) * Math.sin(inc);
    var s = sunEcl(T),
      lamS = (s.appLon - 0.00569) * D2R,
      Rs = s.R;
    var xe = xh - Rs * Math.cos(lamS),
      ye = yh - Rs * Math.sin(lamS),
      ze = zh,
      eps = 23.439291 * D2R;
    return satellite.eciToEcf(
      {
        x: xe * AU,
        y: (ye * Math.cos(eps) - ze * Math.sin(eps)) * AU,
        z: (ye * Math.sin(eps) + ze * Math.cos(eps)) * AU,
      },
      g
    );
  }
  function ecefFromGeodetic(latR, lonR, altKm) {
    var f = 1 / 298.257223563,
      e2 = f * (2 - f),
      s = Math.sin(latR),
      N = RE_EQ / Math.sqrt(1 - e2 * s * s);
    return {
      x: (N + altKm) * Math.cos(latR) * Math.cos(lonR),
      y: (N + altKm) * Math.cos(latR) * Math.sin(lonR),
      z: (N * (1 - e2) + altKm) * s,
    };
  }
  function lookEcf(obs, e) {
    var o = ecefFromGeodetic(obs.latR, obs.lonR, obs.altKm);
    var dx = e.x - o.x,
      dy = e.y - o.y,
      dz = e.z - o.z,
      r = Math.hypot(dx, dy, dz) || 1;
    var sl = Math.sin(obs.latR),
      cl = Math.cos(obs.latR),
      so = Math.sin(obs.lonR),
      co = Math.cos(obs.lonR);
    var E = -so * dx + co * dy,
      Nn = -sl * co * dx - sl * so * dy + cl * dz,
      U = cl * co * dx + cl * so * dy + sl * dz;
    var az = Math.atan2(E, Nn) * R2D;
    if (az < 0) az += 360;
    return { az: az, el: Math.asin(clamp(U / r, -1, 1)) * R2D, dist: r };
  }
  function sunSubPoint(date) {
    var s = sunEcef(date),
      r = Math.hypot(s.x, s.y, s.z);
    return { lat: Math.asin(s.z / r) * R2D, lon: Math.atan2(s.y, s.x) * R2D };
  }
  function satEcf(rec, date) {
    if (!rec) return null;
    var pv = satellite.propagate(rec, date);
    if (!pv || !pv.position || typeof pv.position.x !== 'number') return null;
    return satellite.eciToEcf(pv.position, satellite.gstime(date));
  }
  function subPoint(rec, date) {
    var e = satEcf(rec, date);
    if (!e) return null;
    var r = Math.hypot(e.x, e.y, e.z);
    return { lat: Math.asin(e.z / r) * R2D, lon: Math.atan2(e.y, e.x) * R2D, alt: r - RE };
  }
  function isSunlit(satKm, sunKm) {
    if (!satKm || !sunKm) return false;
    var s = norm3(sunKm),
      pr = dot3(satKm, s);
    if (pr > 0) return true;
    var perp = Math.sqrt(Math.max(0, dot3(satKm, satKm) - pr * pr));
    return perp > RE * (1 - (-pr / AU) * 0.0046);
  }
  function moonPhase(date) {
    var s = sunEcef(date),
      m = moonEcef(date).ecf;
    var ang = Math.acos(clamp(dot3(norm3(s), norm3(m)), -1, 1)) * R2D;
    return { illum: (1 + Math.cos((180 - ang) * D2R)) / 2, ang: ang };
  }
  function nightInfo(date) {
    var sp = sunSubPoint(date);
    return { sunLat: sp.lat, sunLon: sp.lon };
  }
  function termLatAt(lon, sunLat, sunLon) {
    var dl = (lon - sunLon) * D2R;
    return Math.atan2(-Math.cos(sunLat * D2R) * Math.cos(dl), Math.sin(sunLat * D2R)) * R2D;
  }
  function terminatorRing(date) {
    var sp = sunSubPoint(date),
      pts = [],
      dl;
    for (dl = -180; dl <= 180.001; dl += 3)
      pts.push([termLatAt(sp.lon + dl, sp.lat, sp.lon), sp.lon + dl]);
    return pts;
  }
  function enu(az, el) {
    var ce = Math.cos(el * D2R);
    return { E: ce * Math.sin(az * D2R), N: ce * Math.cos(az * D2R), U: Math.sin(el * D2R) };
  }
  function moonView(date, obs) {
    try {
      var mE = moonEcef(date),
        sE = sunEcef(date);
      var m = lookEcf(obs, mE.ecf),
        s = lookEcf(obs, sE);
      var P = starEnu(269.99, 66.54, date, obs),
        S = enu(s.az, s.el);
      var ca = Math.cos(m.az * D2R),
        sa = Math.sin(m.az * D2R),
        se = Math.sin(m.el * D2R),
        ce = Math.cos(m.el * D2R);
      var Xh = { E: ca, N: -sa, U: 0 },
        Yh = { E: -se * sa, N: -se * ca, U: ce };
      function pr(D) {
        return { x: D.E * Xh.E + D.N * Xh.N + D.U * Xh.U, y: D.E * Yh.E + D.N * Yh.N + D.U * Yh.U };
      }
      var ps = pr(S),
        pp = pr(P);
      var ms = norm3({ x: sE.x - mE.ecf.x, y: sE.y - mE.ecf.y, z: sE.z - mE.ecf.z });
      var me = norm3({ x: -mE.ecf.x, y: -mE.ecf.y, z: -mE.ecf.z });
      var ph = Math.acos(clamp(dot3(ms, me), -1, 1));
      return {
        look: m,
        radiusDeg: mE.radiusDeg,
        distKm: mE.distKm,
        illum: (1 + Math.cos(ph)) / 2,
        phaseAng: ph,
        sunRot: Math.atan2(-ps.y, ps.x),
        northRot: Math.atan2(pp.x, pp.y),
      };
    } catch (e) {
      return null;
    }
  }
  function starEnu(ra, dec, date, obs) {
    var lst = (satellite.gstime(date) * R2D + obs.lon) % 360;
    var aa = starAltAz(ra, dec, lst, obs.lat);
    return enu(aa.az, aa.alt);
  }

  /* ================= СОСТОЯНИЕ ================= */
  var STATE = {
    obs: { lat: 55.7522, lon: 37.6156, altKm: 0.15, latR: 55.7522 * D2R, lonR: 37.6156 * D2R },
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
    sky: { cons: true, mw: true, planets: true, names: true, grid: false },
    cuSpeed: 1,
  };
  function isSel(k) {
    return !!STATE.selected[k];
  }
  function selKeys() {
    return Object.keys(STATE.selected);
  }
  function syncObs() {
    STATE.obs.lat = parseFloat($('#lat').value) || 0;
    STATE.obs.lon = parseFloat($('#lon').value) || 0;
    STATE.obs.altKm = (parseFloat($('#alt').value) || 0) / 1000;
    STATE.obs.latR = STATE.obs.lat * D2R;
    STATE.obs.lonR = STATE.obs.lon * D2R;
    if ($('#locTxt'))
      $('#locTxt').textContent = STATE.obs.lat.toFixed(3) + '°, ' + STATE.obs.lon.toFixed(3) + '°';
    try {
      localStorage.setItem(
        'orbita_loc',
        JSON.stringify({ lat: STATE.obs.lat, lon: STATE.obs.lon, alt: $('#alt').value })
      );
    } catch (e) {}
  }
  var PRESETS = [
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
    ['Байконур', 45.9647, 63.3052],
  ];
  try {
    var sv = JSON.parse(localStorage.getItem('orbita_loc') || 'null');
    if (sv) {
      $('#lat').value = sv.lat;
      $('#lon').value = sv.lon;
      if (sv.alt != null) $('#alt').value = sv.alt;
    }
  } catch (e) {}
  try {
    $('#ymKey').value = localStorage.getItem('orbita_ymkey') || '';
  } catch (e) {}
  $('#presets').innerHTML = PRESETS.map(function (p, i) {
    return (
      '<span class="chip' + (i === 0 ? ' on' : '') + '" data-i="' + i + '">' + p[0] + '</span>'
    );
  }).join('');

  /* ================= СЦЕНА КАРТЫ ================= */
  var scene = { tracks: [], circles: [], markers: [], night: null, rev: 0 };
  function bumpRev() {
    scene.rev++;
  }
  var COAST = [
    '-168,66 -160,71 -140,70 -125,70 -110,68 -95,68 -85,70 -75,68 -65,60 -55,52 -65,45 -70,42 -75,35 -81,26 -84,30 -90,29 -97,26 -105,22 -114,30 -120,34 -124,42 -124,49 -132,55 -145,60 -155,58 -165,62',
    '-81,-4 -78,2 -72,11 -62,10 -52,5 -44,-3 -38,-6 -35,-9 -39,-15 -45,-23 -48,-28 -53,-34 -58,-38 -62,-42 -65,-47 -68,-52 -72,-54 -74,-48 -73,-42 -71,-33 -70,-22 -72,-15 -77,-8',
    '-45,60 -42,64 -38,68 -30,70 -22,72 -20,76 -25,80 -35,83 -50,82 -58,78 -55,72 -50,66',
    '-17,15 -16,20 -10,26 0,32 10,34 20,32 30,31 34,28 38,22 43,12 51,12 48,5 42,-2 40,-10 35,-18 32,-26 28,-33 20,-35 18,-30 14,-22 12,-12 9,-2 9,4 3,6 -5,5 -10,6 -14,10',
    '-10,36 -9,43 -2,48 2,51 8,54 10,58 5,62 12,66 20,70 30,70 40,68 50,70 60,72 70,73 80,74 95,78 105,77 115,73 130,72 140,72 150,70 160,69 170,68 179,66 179,62 172,60 163,58 156,52 147,45 142,46 135,44 130,42 127,38 122,37 120,32 114,22 108,20 105,10 100,6 95,15 90,22 80,15 77,8 72,20 68,24 60,25 56,26 50,28 48,30 43,37 36,36 28,40 24,38 20,40 15,42 12,44 8,44 3,42 -3,36',
    '114,-22 113,-26 115,-32 119,-34 125,-32 131,-31 136,-35 140,-38 146,-39 150,-37 153,-31 152,-25 146,-19 142,-11 136,-12 130,-12 126,-14 122,-17 118,-20',
    '-180,-72 -150,-76 -120,-74 -90,-72 -60,-64 -30,-70 0,-70 30,-68 60,-67 90,-66 120,-67 150,-72 180,-76',
    '-18,65 -14,66 -15,64 -20,63 -22,64',
    '130,32 135,34 140,36 142,42 145,44 141,41 138,35 132,33',
    '44,-25 50,-15 50,-20 47,-25',
    '166,-46 171,-44 174,-41 178,-38 174,-37 172,-40 168,-44',
    '95,5 100,0 105,-6 110,-8 115,-8 120,-9 125,-9 130,-3 135,-4 140,-8 130,-8 120,-10 110,-8 105,-7 98,-2',
  ].map(function (s) {
    return s.split(' ').map(function (p) {
      var a = p.split(',');
      return [+a[0], +a[1]];
    });
  });

  function VecMap(host) {
    var self = {
      host: host,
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
      scene: scene,
    };
    self.cv = document.createElement('canvas');
    host.appendChild(self.cv);
    self.mk = document.createElement('div');
    self.mk.style.cssText = 'position:absolute;inset:0;pointer-events:none';
    host.appendChild(self.mk);
    self.ctx = self.cv.getContext('2d');
    var cv = self.cv;
    cv.addEventListener('pointerdown', function (e) {
      try {
        cv.setPointerCapture(e.pointerId);
      } catch (x) {}
      self.drag = { x: e.clientX, y: e.clientY, lon: self.center.lon, lat: self.center.lat };
      self.moved = false;
    });
    cv.addEventListener('pointermove', function (e) {
      if (!self.drag) return;
      var dx = e.clientX - self.drag.x,
        dy = e.clientY - self.drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) self.moved = true;
      var s = self.scale();
      self.center.lon = self.drag.lon - (dx / s) * R2D;
      self.center.lat = self.invMercY(self.mercY(self.drag.lat) + dy / s);
      self.center.lon = ((self.center.lon + 540) % 360) - 180;
      self.queue();
    });
    cv.addEventListener('pointerup', function (e) {
      var d = self.drag;
      self.drag = null;
      if (d && !self.moved && self.onClick) {
        var r = cv.getBoundingClientRect();
        self.onClick(self.unproject(e.clientX - r.left, e.clientY - r.top));
      }
    });
    cv.addEventListener('pointercancel', function () {
      self.drag = null;
    });
    cv.addEventListener(
      'wheel',
      function (e) {
        e.preventDefault();
        self.zoom = clamp(self.zoom - (e.deltaY > 0 ? 0.45 : -0.45), 1, 9);
        self.queue();
      },
      { passive: false }
    );
    cv.addEventListener(
      'touchstart',
      function (e) {
        if (e.touches.length === 2)
          self.pinch = Math.hypot(
            e.touches[0].clientX - e.touches[1].clientX,
            e.touches[0].clientY - e.touches[1].clientY
          );
      },
      { passive: true }
    );
    cv.addEventListener(
      'touchmove',
      function (e) {
        if (e.touches.length === 2 && self.pinch) {
          var d = Math.hypot(
            e.touches[0].clientX - e.touches[1].clientX,
            e.touches[0].clientY - e.touches[1].clientY
          );
          self.zoom = clamp(self.zoom + (d - self.pinch) / 140, 1, 9);
          self.pinch = d;
          self.queue();
          e.preventDefault();
        }
      },
      { passive: false }
    );
    cv.addEventListener('touchend', function () {
      self.pinch = 0;
    });
    self.scale = function () {
      return (256 * Math.pow(2, self.zoom)) / (2 * Math.PI);
    };
    self.mercY = function (lat) {
      return Math.log(Math.tan(Math.PI / 4 + (clamp(lat, -85.05, 85.05) * D2R) / 2));
    };
    self.invMercY = function (y) {
      return (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * R2D;
    };
    self.project = function (lat, lon) {
      var s = self.scale(),
        dl = lon - self.center.lon;
      if (dl > 180) dl -= 360;
      if (dl < -180) dl += 360;
      return [
        dl * D2R * s + self.w / 2,
        (self.mercY(self.center.lat) - self.mercY(lat)) * s + self.h / 2,
      ];
    };
    self.unproject = function (x, y) {
      var s = self.scale();
      return {
        lat: self.invMercY(self.mercY(self.center.lat) - (y - self.h / 2) / s),
        lon: ((self.center.lon + ((x - self.w / 2) / s) * R2D + 540) % 360) - 180,
      };
    };
    self.queue = function () {
      if (self._q) return;
      self._q = requestAnimationFrame(function () {
        self._q = 0;
        self.draw();
      });
    };
    self.resize = function () {
      var r = host.getBoundingClientRect();
      if (!r.width || !r.height) return;
      var dpr = Math.min(2, window.devicePixelRatio || 1);
      self.w = r.width;
      self.h = r.height;
      self.cv.width = Math.max(10, Math.round(r.width * dpr));
      self.cv.height = Math.max(10, Math.round(r.height * dpr));
      self.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      self.draw();
    };
    self.view = function (lat, lon, zoom) {
      if (lat != null) self.center.lat = clamp(lat, -85, 85);
      if (lon != null) self.center.lon = ((lon + 540) % 360) - 180;
      if (zoom != null) self.zoom = zoom;
      self.queue();
    };
    self.fit = function (pts) {
      if (!pts || !pts.length) return;
      var mnLa = 90,
        mxLa = -90,
        mnLo = 1e9,
        mxLo = -1e9;
      pts.forEach(function (p) {
        if (p[0] < mnLa) mnLa = p[0];
        if (p[0] > mxLa) mxLa = p[0];
        var l = p[1];
        if (l < self.center.lon - 180) l += 360;
        if (l > self.center.lon + 180) l -= 360;
        if (l < mnLo) mnLo = l;
        if (l > mxLo) mxLo = l;
      });
      self.center.lat = clamp((mnLa + mxLa) / 2, -85, 85);
      self.center.lon = (((mnLo + mxLo) / 2 + 540) % 360) - 180;
      self.zoom = clamp(
        Math.min(
          Math.log2(360 / Math.max(mxLo - mnLo, 0.5)),
          Math.log2(180 / Math.max(mxLa - mnLa, 0.5))
        ) - 0.3,
        1,
        9
      );
      self.queue();
    };
    self.zoomBy = function (d) {
      self.zoom = clamp(self.zoom + d, 1, 9);
      self.queue();
    };
    self.draw = function () {
      try {
        vecDraw(self, self.scene || scene);
      } catch (e) {}
    };
    if (window.ResizeObserver)
      new ResizeObserver(function () {
        self.resize();
      }).observe(host);
    self.resize();
    return self;
  }
  /* Полигон без разрывов на шве карты (center.lon±180°): долготы разворачиваются
   непрерывно, полигон рисуется с копиями через ширину мира. Кольца, обходящие
   полюс (Антарктида), замыкаются по краю проекции, а не хордой через материк. */
  function wrapDeg(d) {
    d = (d + 180) % 360;
    if (d < 0) d += 360;
    return d - 180;
  }
  function vecRing(vm, ring, latI, lonI) {
    var s = vm.scale() * D2R,
      xs = [],
      ys = [],
      mn = 1e9,
      mx = -1e9,
      deg = 0,
      prev = 0,
      latSum = 0,
      x0 = 0,
      j,
      lat,
      lon,
      x;
    for (j = 0; j < ring.length; j++) {
      lat = +ring[j][latI];
      lon = +ring[j][lonI];
      if (!j) x0 = vm.project(lat, lon)[0];
      else deg += wrapDeg(lon - prev);
      prev = lon;
      x = x0 + deg * s;
      xs.push(x);
      ys.push(vm.project(lat, 0)[1]);
      latSum += lat;
      if (x < mn) mn = x;
      if (x > mx) mx = x;
    }
    var net = ring.length ? deg + wrapDeg(+ring[0][lonI] - prev) : 0;
    return { xs: xs, ys: ys, mn: mn, mx: mx, wrap: Math.abs(net) > 180, south: latSum < 0 };
  }
  function vecPoly(vm, ring, latI, lonI, fill, stroke, lw, dash) {
    var r = vecRing(vm, ring, latI, lonI),
      n = r.xs.length;
    if (n < 2) return;
    var c = vm.ctx,
      ww = 2 * Math.PI * vm.scale(),
      py = r.wrap ? vm.project(r.south ? -90 : 90, 0)[1] : 0,
      k0 = Math.ceil(-r.mx / ww),
      k1 = Math.floor((vm.w - r.mn) / ww),
      k,
      j,
      o;
    for (k = k0; k <= k1; k++) {
      o = k * ww;
      c.beginPath();
      c.moveTo(r.xs[0] + o, r.ys[0]);
      for (j = 1; j < n; j++) c.lineTo(r.xs[j] + o, r.ys[j]);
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
          for (j = 1; j < n; j++) c.lineTo(r.xs[j] + o, r.ys[j]);
        }
        c.strokeStyle = stroke;
        c.lineWidth = lw || 1;
        c.setLineDash(dash || []);
        c.stroke();
        c.setLineDash([]);
      }
    }
  }
  function vecDraw(vm, sc) {
    if (!vm.w || !vm.ctx) return;
    var c = vm.ctx,
      W = vm.w,
      H = vm.h,
      i,
      j,
      p,
      q;
    c.clearRect(0, 0, W, H);
    var g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#071426');
    g.addColorStop(1, '#04101d');
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    if (sc.night) {
      c.beginPath();
      var first = true;
      for (var x = -6; x <= W + 6; x += 6) {
        var gg = vm.unproject(x, 0),
          lon = gg.lon;
        var y = vm.project(termLatAt(lon, sc.night.sunLat, sc.night.sunLon), lon)[1];
        if (first) {
          c.moveTo(x, y);
          first = false;
        } else c.lineTo(x, y);
      }
      var tb = sc.night.sunLat > 0;
      c.lineTo(W + 6, tb ? H + 6 : -6);
      c.lineTo(-6, tb ? H + 6 : -6);
      c.closePath();
      c.fillStyle = 'rgba(2,6,16,.62)';
      c.fill();
      c.strokeStyle = 'rgba(140,200,255,.35)';
      c.lineWidth = 1;
      c.stroke();
    }
    c.strokeStyle = 'rgba(120,175,255,.09)';
    c.lineWidth = 1;
    for (var lon2 = -180; lon2 <= 180; lon2 += 15) {
      c.beginPath();
      for (var la = -84; la <= 84; la += 4) {
        p = vm.project(la, lon2);
        la === -84 ? c.moveTo(p[0], p[1]) : c.lineTo(p[0], p[1]);
      }
      c.stroke();
    }
    for (var la2 = -75; la2 <= 75; la2 += 15) {
      c.beginPath();
      for (var lo = -180; lo <= 180; lo += 4) {
        p = vm.project(la2, lo);
        lo === -180 ? c.moveTo(p[0], p[1]) : c.lineTo(p[0], p[1]);
      }
      c.stroke();
    }
    for (i = 0; i < COAST.length; i++)
      vecPoly(vm, COAST[i], 1, 0, 'rgba(28,48,72,.72)', 'rgba(120,200,255,.42)', 1);
    (sc.circles || []).forEach(function (ci) {
      var pts = [];
      for (var b = 0; b <= 360; b += 3) pts.push(destPoint(ci.lat, ci.lon, b, ci.rKm));
      vecPoly(
        vm,
        pts,
        0,
        1,
        ci.fill || 'rgba(56,232,255,.06)',
        ci.color || '#38e8ff',
        ci.width || 1.4,
        ci.dash
      );
    });
    (sc.tracks || []).forEach(function (t) {
      c.beginPath();
      var pen = false;
      for (var i = 0; i < t.pts.length; i++) {
        var p = vm.project(t.pts[i][0], t.pts[i][1]);
        if (i) {
          var q = vm.project(t.pts[i - 1][0], t.pts[i - 1][1]);
          if (Math.abs(q[0] - p[0]) > vm.w / 2) {
            c.stroke();
            c.beginPath();
            pen = false;
          }
        }
        if (pen) c.lineTo(p[0], p[1]);
        else {
          c.moveTo(p[0], p[1]);
          pen = true;
        }
      }
      c.strokeStyle = t.color;
      c.lineWidth = t.width || 2;
      c.globalAlpha = t.opacity == null ? 1 : t.opacity;
      c.setLineDash(t.dash || []);
      c.lineCap = 'round';
      c.stroke();
      c.setLineDash([]);
      c.globalAlpha = 1;
    });
    if (vm.mk) vm.mk.innerHTML = '';
    (sc.markers || []).forEach(function (m) {
      var p = vm.project(m.lat, m.lon);
      if (p[0] < -90 || p[0] > vm.w + 90 || p[1] < -70 || p[1] > vm.h + 70) return;
      var d = document.createElement('div');
      d.className = 'mk ' + m.cls;
      d.style.left = p[0] + 'px';
      d.style.top = p[1] + 'px';
      if (m.color) d.style.setProperty('--c', m.color);
      d.innerHTML = m.html || '';
      if (m.title) d.title = m.title;
      vm.mk.appendChild(d);
    });
  }
  /* ---------- Яндекс.Карты ---------- */
  var YMB = {
    _p: null,
    boot: function (key) {
      var self = this;
      if (window.ymaps) return this.ready();
      if (this._p) return this._p;
      this._p = new Promise(function (res, rej) {
        var t = setTimeout(function () {
          rej(new Error('таймаут загрузки API'));
        }, 7000);
        window.__ymReady = function () {
          clearTimeout(t);
          res();
        };
        var s = document.createElement('script');
        s.async = true;
        s.src =
          'https://api-maps.yandex.ru/2.1/?lang=ru_RU&onload=__ymReady' +
          (key ? '&apikey=' + encodeURIComponent(key) : '');
        s.onerror = function () {
          clearTimeout(t);
          rej(new Error('скрипт API не загрузился'));
        };
        document.head.appendChild(s);
      }).then(
        function () {
          self._p = null;
          return self.ready();
        },
        function (e) {
          self._p = null;
          throw e;
        }
      );
      return this._p;
    },
    ready: function () {
      return new Promise(function (res, rej) {
        var t = setTimeout(function () {
          rej(new Error('ymaps.ready: таймаут'));
        }, 7000);
        try {
          window.ymaps.ready(
            function () {
              clearTimeout(t);
              res();
            },
            function () {
              clearTimeout(t);
              rej(new Error('ymaps.ready error'));
            }
          );
        } catch (e) {
          clearTimeout(t);
          rej(e);
        }
      });
    },
  };
  var YMDARK = true;
  function YmLayer(el) {
    return {
      el: el,
      ok: false,
      map: null,
      stCol: null,
      mkCol: null,
      mks: [],
      rev: -1,
      onClick: null,
      init: function (center, zoom) {
        if (this.ok && this.map) {
          try {
            this.map.container.fitToViewport();
          } catch (e) {}
          return;
        }
        var self = this;
        this.el.innerHTML = '';
        this.el.style.display = 'block';
        this.map = new ymaps.Map(
          this.el,
          {
            center: center,
            zoom: zoom || 4,
            controls: ['zoomControl', 'typeSelector', 'fullscreenControl'],
            behaviors: ['drag', 'dblClickZoom', 'multiTouch'],
          },
          { suppressMapOpenBlock: true }
        );
        this.stCol = new ymaps.GeoObjectCollection(null, { strokeWidth: 2 });
        this.mkCol = new ymaps.GeoObjectCollection();
        this.map.geoObjects.add(this.stCol);
        this.map.geoObjects.add(this.mkCol);
        this.map.events.add('click', function (e) {
          if (self.onClick) {
            var c = e.get('coords');
            self.onClick({ lat: c[0], lon: c[1] });
          }
        });
        this.applyDark();
        this.rev = -1;
        this.mks = [];
        this.ok = true;
      },
      applyDark: function () {
        this.el.classList.toggle('dark', YMDARK);
      },
      view: function (lat, lon, z) {
        if (!this.ok) return;
        try {
          this.map.setCenter([lat, lon], z || this.map.getZoom(), { duration: 300 });
        } catch (e) {}
      },
      fit: function (pts) {
        if (!this.ok || !pts || !pts.length) return;
        var mnLa = 90,
          mxLa = -90,
          mnLo = 1e9,
          mxLo = -1e9;
        pts.forEach(function (p) {
          mnLa = Math.min(mnLa, p[0]);
          mxLa = Math.max(mxLa, p[0]);
          mnLo = Math.min(mnLo, p[1]);
          mxLo = Math.max(mxLo, p[1]);
        });
        try {
          this.map.setBounds(
            [
              [mnLa, mnLo],
              [mxLa, mxLo],
            ],
            { checkZoomRange: true, duration: 400 }
          );
        } catch (e) {}
      },
      zoomBy: function (d) {
        if (!this.ok) return;
        try {
          this.map.setZoom(this.map.getZoom() + d);
        } catch (e) {}
      },
      invalidate: function () {
        if (!this.ok) return;
        try {
          this.map.container.fitToViewport();
        } catch (e) {}
        this.rev = -1;
      },
      preset: function (m) {
        if (m.cls.indexOf('mk-obs') >= 0) return 'islands#blueCircleDot';
        if (m.cls.indexOf('mk-sat') >= 0) return 'islands#redCircleDot';
        if (m.cls.indexOf('mk-axis') >= 0) return 'islands#orangeDiamond';
        return 'islands#grayCircleDot';
      },
      render: function (sc) {
        if (!this.ok || !this.map) return;
        var self = this;
        if (this.rev !== sc.rev) {
          this.stCol.removeAll();
          if (sc.night) {
            var poly = terminatorRing(new Date()).map(function (p) {
              return [p[0], p[1]];
            });
            var ex =
              sc.night.sunLat > 0
                ? [
                    [-89, 180],
                    [-89, -180],
                  ]
                : [
                    [89, 180],
                    [89, -180],
                  ];
            try {
              this.stCol.add(
                new ymaps.Polygon(
                  [poly.concat(ex)],
                  {},
                  {
                    fillColor: 'rgba(2,6,16,.6)',
                    strokeWidth: 1,
                    strokeColor: '#8cc8ff',
                    strokeOpacity: 0.35,
                    interactivityModel: 'default#transparent',
                  }
                )
              );
            } catch (e) {}
          }
          (sc.tracks || []).forEach(function (t) {
            splitTrack(t.pts).forEach(function (sg) {
              try {
                self.stCol.add(
                  new ymaps.Polyline(
                    sg,
                    {},
                    {
                      strokeColor: t.color,
                      strokeWidth: t.width || 2,
                      strokeOpacity: t.opacity == null ? 1 : t.opacity,
                      strokeStyle: t.dash && t.dash.length ? 'dash' : 'solid',
                    }
                  )
                );
              } catch (e) {}
            });
          });
          (sc.circles || []).forEach(function (cc) {
            try {
              self.stCol.add(
                new ymaps.Circle(
                  [[cc.lat, cc.lon], cc.rKm * 1000],
                  { hintContent: cc.title || '' },
                  {
                    strokeColor: cc.color || '#38E8FF',
                    strokeWidth: cc.width || 1.4,
                    strokeOpacity: 0.9,
                    strokeStyle: cc.dash && cc.dash.length ? 'dash' : 'solid',
                    fillColor: cc.fill || 'rgba(56,232,255,.06)',
                    fillOpacity: 1,
                    interactivityModel: 'default#transparent',
                  }
                )
              );
            } catch (e) {}
          });
          this.rev = sc.rev;
          this.mks = [];
          this.mkCol.removeAll();
        }
        var ms = sc.markers || [];
        if (this.mks.length !== ms.length) {
          this.mkCol.removeAll();
          this.mks = [];
          ms.forEach(function (m) {
            try {
              var pl = new ymaps.Placemark(
                [m.lat, m.lon],
                { hintContent: m.title || '', balloonContentHeader: m.title || '' },
                { preset: self.preset(m) }
              );
              self.mks.push(pl);
              self.mkCol.add(pl);
            } catch (e) {}
          });
        } else
          ms.forEach(function (m, i) {
            try {
              self.mks[i].geometry.setCoordinates([m.lat, m.lon]);
            } catch (e) {}
          });
      },
    };
  }
  var VM = null,
    YMAIN = null,
    TVEC = null,
    TYM = null;
  var MAP = {
    engine: 'vec',
    _ymP: null,
    init: function () {
      VM = VecMap($('#vmap'));
      YMAIN = YmLayer($('#ymap'));
      TYM = YmLayer($('#tmapYm'));
      this.syncChips();
    },
    syncChips: function () {
      $$('#engChips .chip').forEach(function (c) {
        c.classList.toggle('on', c.dataset.eng === MAP.engine);
      });
      $$('#trEngChips .chip').forEach(function (c) {
        c.classList.toggle('on', c.dataset.eng === MAP.engine);
      });
      if ($('#mapEng')) $('#mapEng').textContent = MAP.engine === 'ymaps' ? 'Яндекс' : 'вектор';
    },
    toVec: function (silent) {
      this.engine = 'vec';
      var a = $('#ymap'),
        b = $('#vmap'),
        c = $('#tmapYm'),
        d = $('#tmapVec');
      if (a) a.style.display = 'none';
      if (b) b.style.display = 'block';
      if (c) c.style.display = 'none';
      if (d) d.style.display = 'block';
      this.syncChips();
      if (VM) VM.resize();
      if (TVEC) TVEC.resize();
      if ($('#mapNote'))
        $('#mapNote').innerHTML = 'Векторный движок: не зависит от сети, работает офлайн.';
      renderScene();
      renderTransitMap();
      if (!silent) toast('Векторная карта (офлайн-движок)');
      return false;
    },
    toYm: function (force) {
      var self = this;
      if (YMAIN && YMAIN.ok && TYM && TYM.ok && !force) return Promise.resolve(this._showYm());
      if (this._ymP && !force) return this._ymP;
      if ($('#mapNote'))
        $('#mapNote').innerHTML = '<span style="color:var(--cy)">Подключение Яндекс.Карт…</span>';
      this._ymP = YMB.boot($('#ymKey') ? $('#ymKey').value.trim() : '')
        .then(function () {
          YMAIN.init([STATE.obs.lat, STATE.obs.lon], 4);
          TYM.init([STATE.obs.lat, STATE.obs.lon], 3);
          self._ymP = null;
          return self._showYm();
        })
        .catch(function (e) {
          self._ymP = null;
          self.toVec(true);
          if ($('#mapNote'))
            $('#mapNote').innerHTML =
              '<b style="color:var(--am)">Яндекс.Карты недоступны</b> (' +
              ((e && e.message) || e) +
              '). Включён векторный движок. Укажите API-ключ и нажмите «Подключить» ещё раз.';
          toast(
            'Яндекс.Карты: ' + ((e && e.message) || e) + ' — работаем на векторной карте',
            'err'
          );
          return false;
        })
        .then(function (r) {
          self._ymP = null;
          return r;
        });
      return this._ymP;
    },
    _showYm: function () {
      this.engine = 'ymaps';
      var a = $('#vmap'),
        b = $('#ymap'),
        c = $('#tmapVec'),
        d = $('#tmapYm');
      if (a) a.style.display = 'none';
      if (b) b.style.display = 'block';
      if (c) c.style.display = 'none';
      if (d) d.style.display = 'block';
      this.syncChips();
      if ($('#mapNote'))
        $('#mapNote').innerHTML =
          '<b style="color:var(--gr)">Яндекс.Карты активны</b> на обеих картах. Статика перерисовывается только при изменении сцены, маркеры — по координатам.';
      setTimeout(function () {
        try {
          YMAIN.invalidate();
          TYM.invalidate();
        } catch (e) {}
        try {
          YMAIN.view(STATE.obs.lat, STATE.obs.lon);
          TYM.view(STATE.obs.lat, STATE.obs.lon, 3);
        } catch (e) {}
        renderScene();
        renderTransitMap();
      }, 120);
      toast('Яндекс.Карты подключены (основная карта и карта транзитов)', 'ok');
      return true;
    },
    setClick: function (cb) {
      if (VM) VM.onClick = cb;
      if (YMAIN) YMAIN.onClick = cb;
    },
    view: function (lat, lon, z) {
      if (this.engine === 'ymaps' && YMAIN.ok) YMAIN.view(lat, lon, z);
      else if (VM) VM.view(lat, lon, z || 3.6);
    },
    fit: function (pts) {
      if (this.engine === 'ymaps' && YMAIN.ok) YMAIN.fit(pts);
      else if (VM) VM.fit(pts);
    },
    zoomBy: function (d) {
      if (this.engine === 'ymaps' && YMAIN.ok) YMAIN.zoomBy(d);
      else if (VM) VM.zoomBy(d);
    },
    invalidate: function () {
      if (this.engine === 'ymaps' && YMAIN.ok) {
        YMAIN.invalidate();
        YMAIN.render(scene);
      } else if (VM) {
        VM.resize();
        VM.draw();
      }
    },
    render: function () {
      try {
        if (this.engine === 'ymaps' && YMAIN.ok) YMAIN.render(scene);
        else if (VM) VM.draw();
      } catch (e) {}
    },
  };
  var TMAP = {
    scene: null,
    init: function () {
      if (!TVEC) TVEC = VecMap($('#tmapVec'));
      TVEC.view(25, 10, 2);
      TVEC.scene = { tracks: [], circles: [], markers: [], night: null, rev: 0 };
    },
    setScene: function (sc) {
      this.scene = sc;
      if (MAP.engine === 'ymaps' && TYM && TYM.ok) {
        TYM.render(sc);
      } else if (TVEC) {
        TVEC.scene = sc;
        TVEC.draw();
      }
    },
    fit: function (pts) {
      if (MAP.engine === 'ymaps' && TYM && TYM.ok) TYM.fit(pts);
      else if (TVEC) TVEC.fit(pts);
    },
    view: function (lat, lon, z) {
      if (MAP.engine === 'ymaps' && TYM && TYM.ok) TYM.view(lat, lon, z);
      else if (TVEC) TVEC.view(lat, lon, z);
    },
    draw: function () {
      if (this.scene) this.setScene(this.scene);
    },
  };

  /* ================= НЕБО ================= */
  var STARDATA =
    'aOri 88.793 7.407 0.50|bOri 81.283 6.350 1.64|gOri 85.190 -1.943 1.77|eOri 84.053 -1.202 1.70|dOri 83.001 -0.299 2.23|kOri 86.939 -9.670 2.09|lOri 84.367 6.714 3.33|pOri 85.625 1.710 3.50|nOri 81.119 -2.396 4.08|' +
    'aCMa 101.287 -16.716 -1.46|bCMa 95.675 -17.956 1.98|gCMa 104.143 -15.631 4.11|dCMa 107.814 -26.393 3.38|eCMa 105.756 -28.972 1.50|zCMa 103.533 -30.063 3.02|hCMa 110.642 -30.063 2.45|o2CMa 109.440 -23.830 3.49|' +
    'aCMi 114.825 5.225 0.34|bCMi 111.788 8.289 2.90|' +
    'aGem 113.650 31.888 1.58|bGem 116.329 28.026 1.14|gGem 100.983 16.399 1.93|dGem 110.031 21.982 3.53|eGem 104.319 25.792 3.06|mGem 95.942 22.514 2.88|zGem 106.027 20.570 4.16|lGem 107.761 16.540 3.58|xGem 101.322 12.896 3.31|kGem 98.956 24.528 3.57|hGem 95.123 24.972 3.36|' +
    'aTau 68.980 16.509 0.85|bTau 81.573 28.608 1.65|zTau 84.411 21.143 3.00|eTau 67.154 19.180 3.53|dTau 67.709 17.543 3.77|gTau 64.948 15.628 3.65|thTau 66.138 15.871 3.40|lTau 64.130 12.510 3.41|hTau 56.871 24.105 2.87|' +
    'aAur 79.172 45.998 0.08|bAur 89.882 44.947 1.90|eAur 78.616 43.823 2.99|zAur 85.033 39.049 3.70|thAur 83.784 37.213 2.65|iAur 76.629 46.000 2.69|hAur 79.875 40.024 3.17|' +
    'aLeo 152.093 11.967 1.35|bLeo 177.265 14.572 2.13|gLeo 154.993 19.841 2.08|dLeo 168.527 20.524 2.56|eLeo 148.191 23.774 2.98|zLeo 158.056 23.417 3.44|hLeo 155.348 16.763 3.52|mLeo 159.607 26.007 3.88|thLeo 168.561 15.430 3.33|' +
    'aVir 201.298 -11.161 0.97|bVir 187.610 3.398 3.61|gVir 182.531 -1.449 2.74|dVir 184.489 -0.667 3.38|eVir 195.544 10.959 2.83|zVir 203.677 -0.596 3.38|hVir 186.029 1.540 3.86|' +
    'aBoo 213.915 19.182 -0.05|bBoo 225.420 40.391 3.49|gBoo 218.020 38.303 3.03|dBoo 229.050 33.315 3.49|eBoo 221.247 27.074 2.37|zBoo 220.360 13.728 3.78|hBoo 208.670 18.398 2.68|rBoo 217.940 30.371 3.57|' +
    'aCrB 233.672 26.715 2.22|bCrB 231.957 29.106 3.65|gCrB 231.339 26.715 3.84|dCrB 237.207 31.357 4.60|thCrB 226.539 31.678 4.62|' +
    'aHer 258.662 14.390 3.48|bHer 247.555 21.490 2.78|gHer 275.807 19.153 3.75|dHer 272.055 24.665 3.14|zHer 250.300 14.019 2.81|pHer 258.473 31.678 2.79|eHer 252.590 46.314 4.20|' +
    'aOph 263.734 12.560 2.08|bOph 245.999 4.567 2.76|dOph 242.999 -3.987 2.73|eOph 241.606 -4.689 2.78|zOph 248.363 -8.369 2.54|hOph 257.594 -15.725 2.43|thOph 253.084 -9.777 3.27|kOph 261.308 -25.007 3.19|lOph 250.117 -16.529 3.80|' +
    'aSco 247.352 -26.432 0.96|bSco 241.359 -19.805 2.62|dSco 238.240 -16.203 2.32|pSco 239.600 -26.114 2.89|sSco 245.297 -25.593 2.88|tSco 242.980 -28.214 2.82|eSco 252.968 -34.293 2.31|mSco 253.363 -38.051 3.00|zSco 253.900 -42.900 3.62|thSco 264.330 -43.000 1.86|iSco 266.896 -40.127 2.99|kSco 265.620 -39.030 2.39|lSco 263.402 -37.104 1.62|uSco 262.693 -37.296 2.70|' +
    'gSgr 271.452 -30.426 2.99|dSgr 285.245 -29.828 2.70|eSgr 286.043 -34.385 1.85|lSgr 286.992 -25.421 2.81|sSgr 283.816 -26.297 2.05|zSgr 285.652 -29.880 2.60|fSgr 281.414 -26.991 3.17|tSgr 286.730 -27.670 3.32|' +
    'aAql 297.696 8.868 0.77|gAql 296.565 10.613 2.72|bAql 298.828 6.407 3.71|zAql 293.170 3.110 2.99|thAql 300.878 -0.822 3.26|dAql 294.970 3.114 3.36|lAql 298.609 -1.462 3.40|' +
    'aCyg 310.358 45.280 1.25|gCyg 305.253 40.257 2.23|bCyg 292.680 27.960 3.08|dCyg 296.244 45.131 2.87|eCyg 311.553 33.970 2.46|zCyg 300.680 30.230 3.20|iCyg 301.900 50.200 3.79|kCyg 299.689 35.073 3.79|' +
    'aLyr 279.234 38.784 0.03|bLyr 281.193 33.363 3.52|gLyr 284.736 32.690 3.25|dLyr 283.626 36.899 4.22|zLyr 281.939 36.557 4.34|eLyr 280.461 39.613 4.59|' +
    'aAnd 2.097 29.091 2.06|bAnd 17.433 35.621 2.07|gAnd 30.975 42.327 2.10|dAnd 9.832 30.861 3.27|mAnd 15.730 38.499 3.86|oAnd 2.535 42.327 3.62|' +
    'aPeg 346.190 15.206 2.49|bPeg 345.944 28.083 2.42|gPeg 3.309 15.184 2.83|ePeg 326.046 9.875 2.39|zPeg 338.824 4.879 3.41|thPeg 334.000 6.193 3.53|hPeg 344.500 23.583 2.49|' +
    'aCas 10.127 56.537 2.24|bCas 2.294 59.142 2.28|gCas 14.177 60.722 2.15|dCas 21.455 60.235 2.68|eCas 28.599 63.670 3.38|hCas 14.720 57.813 3.46|zCas 13.531 63.670 3.69|' +
    'aPer 51.081 49.861 1.79|bPer 47.042 40.956 2.12|gPer 49.880 53.506 2.93|dPer 54.119 47.788 3.01|ePer 58.339 40.024 2.90|rPer 46.300 38.840 3.39|hPer 55.731 47.788 3.83|' +
    'aUMa 165.932 61.751 1.79|bUMa 165.460 56.382 2.37|gUMa 178.458 53.695 2.44|dUMa 183.857 57.033 3.31|eUMa 193.507 55.960 1.77|zUMa 200.981 54.925 2.27|hUMa 206.885 49.313 1.86|iUMa 189.124 53.695 3.14|kUMa 178.458 47.788 3.57|lUMa 172.000 56.382 3.45|oUMa 154.276 46.314 3.35|pUMa 147.747 59.000 3.35|fUMa 142.882 49.313 3.00|tUMa 153.684 46.314 3.14|' +
    'aUMi 37.954 89.264 1.98|bUMi 222.676 74.155 2.08|gUMi 230.182 71.834 3.05|dUMi 263.054 86.586 4.36|eUMi 250.429 82.037 4.23|zUMi 236.015 77.795 4.32|hUMi 244.000 75.700 4.25|lUMi 242.000 70.561 4.25|' +
    'aDra 211.097 64.376 3.65|bDra 261.325 58.862 2.79|gDra 269.151 51.481 2.23|dDra 278.302 67.662 3.07|eDra 284.434 59.395 3.83|zDra 276.375 65.784 3.17|hDra 267.201 61.851 2.74|thDra 240.537 59.418 4.00|iDra 231.100 58.940 3.29|kDra 224.749 69.788 3.85|lDra 240.312 59.181 3.84|mDra 248.476 54.279 4.20|nDra 258.665 55.181 4.10|fDra 259.000 57.700 4.20|' +
    'aCep 318.956 62.586 2.45|bCep 322.165 70.561 3.23|gCep 308.043 77.632 3.21|dCep 336.258 58.079 4.31|eCep 331.935 67.662 4.18|zCep 340.300 58.200 3.39|hCep 312.000 61.800 3.42|' +
    'aCru 186.650 -63.099 0.77|bCru 191.930 -59.689 1.25|gCru 187.791 -57.113 1.63|dCru 183.786 -58.749 2.79|eCru 185.340 -60.401 3.59|' +
    'aCen 219.902 -60.834 -0.27|bCen 210.956 -60.373 0.61|gCen 205.281 -46.717 2.17|eCen 204.972 -36.370 2.30|zCen 202.761 -36.370 3.62|hCen 199.305 -36.950 3.90|thCen 211.671 -36.370 2.06|kCen 219.236 -50.950 3.13|iCen 205.281 -47.000 2.99|dCen 205.000 -49.000 2.57|' +
    'aCar 95.988 -52.696 -0.74|bCar 140.264 -69.717 1.67|eCar 130.438 -59.516 1.86|iCar 139.273 -59.275 2.21|thCar 154.900 -64.390 2.74|uCar 152.154 -74.043 2.99|pCar 158.867 -66.308 3.30|qCar 152.154 -74.043 3.30|cCar 141.897 -61.685 3.32|wCar 160.000 -64.000 3.32|' +
    'gVel 122.383 -47.348 1.75|lVel 140.263 -43.433 2.21|kVel 140.528 -40.317 2.47|dVel 131.175 -54.707 1.96|zVel 132.633 -54.707 2.21|mVel 152.525 -41.208 2.69|fVel 136.634 -41.208 3.52|nVel 134.000 -45.000 3.14|' +
    'zPup 122.383 -40.317 2.25|lPup 140.600 -28.200 3.30|rPup 121.886 -30.208 3.30|xPup 115.955 -29.467 3.30|cPup 110.913 -26.527 3.20|' +
    'aCha 124.631 -76.920 4.05|bCha 130.000 -78.000 4.24|gCha 128.700 -78.000 4.11|dCha 129.800 -78.500 4.43|' +
    'aMus 186.650 -69.135 2.69|bMus 184.500 -67.500 3.04|gMus 182.500 -65.000 3.63|dMus 176.500 -66.500 3.63|eMus 180.000 -68.000 4.00|' +
    'aVol 135.611 -66.396 4.00|bVol 121.982 -66.396 3.77|gVol 109.900 -70.500 3.80|dVol 126.431 -66.136 3.99|zVol 127.400 -67.500 3.99|' +
    'aDor 68.499 -55.046 3.30|bDor 77.312 -62.563 3.76|gDor 78.800 -63.000 4.26|dDor 80.600 -66.400 4.34|zDor 75.000 -57.000 4.70|' +
    'aRet 57.298 -62.473 3.36|bRet 55.632 -64.806 3.84|gRet 56.322 -61.441 4.48|dRet 57.906 -61.441 4.56|eRet 60.000 -62.000 4.44|' +
    'aHor 42.747 -42.306 3.85|bHor 40.639 -49.317 4.98|gHor 35.000 -64.000 5.00|zHor 38.000 -57.000 4.85|' +
    'aPic 86.821 -61.940 3.24|bPic 80.483 -62.621 3.85|gPic 98.226 -51.544 4.50|dPic 87.000 -56.000 4.80|' +
    'aMen 75.679 -74.865 5.09|bMen 77.000 -71.000 5.30|dMen 80.000 -80.500 5.67|' +
    'aCir 224.749 -64.967 3.19|bCir 222.000 -66.000 4.07|gCir 220.000 -63.000 4.48|' +
    'aNor 245.377 -49.204 4.02|bNor 247.352 -47.554 4.92|gNor 243.857 -47.554 4.02|dNor 244.000 -45.000 4.73|eNor 242.000 -50.000 4.99|' +
    'aAra 267.604 -49.876 2.95|bAra 266.946 -55.530 2.85|gAra 275.807 -56.377 3.34|dAra 269.151 -60.441 3.62|eAra 264.330 -53.166 4.06|zAra 269.151 -56.377 3.12|hAra 261.325 -49.876 3.34|thAra 272.055 -52.900 3.65|' +
    'aCrA 284.600 -37.910 2.95|bCrA 283.000 -39.400 4.10|gCrA 282.700 -37.700 4.23|dCrA 283.300 -37.500 4.60|eCrA 283.800 -37.100 4.50|zCrA 284.000 -40.500 4.75|hCrA 283.600 -42.500 4.62|' +
    'aTel 283.305 -45.955 3.49|zTel 279.000 -49.000 4.10|eTel 285.000 -47.000 4.52|dTel 282.000 -50.000 4.90|' +
    'aMic 311.919 -33.779 4.89|bMic 312.600 -33.700 6.05|gMic 305.000 -32.000 4.70|eMic 308.000 -41.000 4.70|' +
    'aInd 312.606 -47.293 3.11|bInd 311.400 -54.700 3.67|thInd 307.400 -65.400 4.39|dInd 310.000 -52.000 4.40|eInd 313.000 -45.000 4.70|' +
    'aTuc 334.600 -60.260 2.87|bTuc 351.300 -62.500 4.36|gTuc 357.000 -58.500 3.99|dTuc 356.400 -64.500 4.50|zTuc 1.500 -64.800 4.94|eTuc 351.700 -65.500 5.00|' +
    'aPav 306.412 -56.735 1.94|bPav 303.405 -66.182 3.43|gPav 288.717 -65.335 4.22|dPav 292.426 -70.549 3.56|ePav 298.609 -65.335 3.97|zPav 300.000 -56.000 4.01|hPav 305.253 -63.606 4.00|kPav 299.000 -67.000 4.30|lPav 295.000 -50.000 4.30|' +
    'aGru 340.667 -46.884 1.74|bGru 332.058 -43.786 2.10|gGru 338.234 -37.365 3.01|dGru 340.667 -37.365 3.99|eGru 339.734 -51.300 3.49|zGru 336.807 -47.374 4.11|thGru 347.762 -37.365 4.28|iGru 348.964 -43.786 4.00|mGru 344.048 -37.365 5.10|' +
    'aPhe 6.571 -42.306 2.40|bPhe 16.521 -46.718 3.32|gPhe 25.915 -43.327 3.41|dPhe 18.000 -49.000 3.93|ePhe 28.396 -45.740 4.00|zPhe 17.096 -55.242 3.94|hPhe 19.554 -49.048 4.40|kPhe 20.000 -43.000 4.40|' +
    'aPsA 344.413 -29.622 1.16|bPsA 334.226 -32.955 4.29|ePsA 342.638 -27.065 4.18|hPsA 344.413 -27.065 4.30|dPsA 338.000 -33.000 4.50|iPsA 340.000 -27.000 4.40|zPsA 342.000 -32.000 5.00|gPsA 333.000 -27.000 4.90|' +
    'aCol 90.979 -34.191 2.65|bCol 84.908 -34.043 3.12|gCol 95.500 -35.800 4.37|dCol 89.101 -35.530 3.85|eCol 94.138 -35.093 3.86|hCol 95.500 -31.000 4.35|kCol 92.000 -36.000 4.36|' +
    'aLep 84.908 -17.822 2.58|bLep 84.367 -20.759 2.84|gLep 89.101 -22.448 3.59|dLep 84.908 -27.280 3.76|eLep 86.617 -20.759 3.76|zLep 88.525 -14.846 3.55|hLep 83.467 -12.930 2.86|kLep 87.000 -14.000 4.36|mLep 85.500 -16.000 3.23|' +
    'aHya 141.897 -8.659 1.98|bHya 129.407 -23.614 4.30|gHya 130.806 -25.669 2.99|dHya 130.806 5.703 4.16|eHya 126.591 -0.431 3.38|zHya 124.631 -2.697 3.11|hHya 129.689 -15.567 3.86|thHya 134.622 -23.614 3.60|iHya 137.276 -17.500 3.90|nHya 142.882 -11.868 3.11|xHya 147.869 -14.846 3.65|pHya 147.747 -26.456 3.56|' +
    'aCrt 171.153 -18.299 4.08|bCrt 172.944 -22.150 4.46|gCrt 177.265 -17.500 4.08|dCrt 179.004 -18.299 3.57|eCrt 176.320 -14.846 4.60|zCrt 177.265 -16.500 4.82|hCrt 173.250 -16.500 4.80|lCrt 174.000 -13.000 5.08|' +
    'aCrv 182.103 -24.729 4.03|bCrv 187.466 -23.397 2.65|gCrv 183.952 -17.542 2.58|dCrv 188.597 -16.515 2.95|eCrv 186.650 -22.620 3.02|' +
    'aLib 222.720 -16.042 2.75|bLib 229.252 -9.383 2.61|gLib 233.882 -14.789 3.91|sLib 234.664 -25.282 3.29|tLib 233.214 -30.183 3.66|uLib 242.000 -24.000 4.50|iLib 234.500 -19.000 4.54|' +
    'aCnc 134.622 11.860 4.25|bCnc 124.129 9.190 3.53|gCnc 131.171 21.777 4.66|dCnc 131.006 18.154 3.94|iCnc 131.680 28.767 4.03|' +
    'aAri 31.794 23.462 2.00|bAri 28.660 20.808 2.64|gAri 28.383 19.294 3.86|' +
    'aPsc 2.021 2.457 3.82|bPsc 359.042 5.626 4.53|gPsc 356.828 3.281 3.69|dPsc 4.332 -0.507 4.44|ePsc 6.753 -7.513 4.28|zPsc 23.264 10.573 5.21|hPsc 26.017 15.349 4.27|thPsc 27.128 15.349 4.27|iPsc 29.496 14.846 4.13|oPsc 29.830 6.863 4.26|lPsc 25.345 -7.513 4.40|kPsc 22.000 -0.500 4.60|fPsc 17.000 2.000 4.60|' +
    'aTri 28.270 29.579 3.42|bTri 30.975 34.987 3.05|gTri 30.516 33.848 4.01|' +
    'aSex 151.833 -0.369 4.49|bSex 153.684 -0.369 5.09|gSex 157.369 -0.772 4.76|dSex 160.307 -2.697 5.25|eSex 163.322 -8.139 5.24|' +
    'aCae 68.334 -41.864 4.45|bCae 67.709 -37.291 5.04|gCae 69.383 -41.864 4.56|dCae 69.000 -40.000 5.08|' +
    'aFor 48.026 -28.989 3.86|bFor 38.232 -35.768 4.45|nFor 40.000 -30.000 4.69|dFor 43.000 -29.000 4.72|' +
    'aScl 355.785 -29.358 4.30|bScl 352.000 -37.800 4.38|gScl 357.300 -32.500 4.41|zScl 358.000 -29.000 5.00|' +
    'aEqu 318.620 5.248 3.92|gEqu 320.982 10.079 4.70|dEqu 321.108 10.079 4.49|eEqu 319.000 4.000 5.30|' +
    'aCom 184.678 17.529 4.32|bCom 186.227 27.878 4.26|gCom 183.000 21.000 5.10|c24Com 184.000 17.000 5.00|' +
    'aCVn 194.007 38.325 2.89|bCVn 185.987 41.357 4.24|' +
    'aDel 301.465 16.073 4.27|bDel 305.253 14.596 3.64|gDel 298.600 16.200 4.27|dDel 300.163 11.303 4.47|eDel 298.900 11.160 5.12|' +
    'aSge 295.420 18.014 4.39|bSge 295.322 17.477 4.37|gSge 298.609 19.494 4.39|dSge 301.465 18.572 4.57|zSge 288.717 18.879 5.00|' +
    'aLup 229.720 -47.388 2.30|bLup 228.621 -43.139 2.68|gLup 233.882 -40.335 2.80|dLup 229.024 -40.653 3.22|eLup 226.015 -45.000 3.37|zLup 228.206 -36.801 3.51|hLup 230.977 -43.139 3.36|iLup 231.721 -33.623 3.55|kLup 232.725 -40.335 3.88|' +
    'aCet 45.903 4.090 2.54|bCet 10.897 -17.987 2.04|gCet 39.871 3.236 3.47|dCet 41.000 -8.500 4.08|eCet 37.420 -7.105 4.35|zCet 27.282 -16.583 3.76|iCet 37.420 0.000 3.55|thCet 35.497 -8.079 3.60|tCet 16.899 -15.938 3.49|uCet 21.000 -21.000 4.28|' +
    'aEri 24.428 -57.237 0.46|bEri 70.561 -40.304 2.78|gEri 58.879 -13.508 2.95|dEri 55.813 -9.763 3.52|eEri 63.756 -12.070 3.73|zEri 76.934 -20.824 4.80|hEri 61.912 -13.225 3.55|thEri 44.866 -40.305 3.00|iEri 54.274 -50.815 4.11|kEri 47.797 -27.061 4.24|lEri 60.000 -12.000 4.25|mEri 52.000 -8.000 4.30|' +
    'aMon 115.312 -9.551 3.94|bMon 96.404 -0.490 4.15|dMon 107.966 -0.490 4.47|eMon 108.288 -16.353 4.39|zMon 98.226 -2.754 4.41|sMon 110.000 -9.000 4.66|' +
    'aSct 281.414 -8.244 3.85|bSct 283.000 -4.000 4.22|zSct 284.000 -8.000 4.70|' +
    'aSer 236.898 6.426 2.65|bSer 243.000 15.000 3.65|gSer 242.000 19.000 3.85|dSer 234.000 3.000 4.20|eSer 232.000 4.000 3.70|thSer 230.000 2.000 4.10|mSer 241.000 -3.000 3.50|' +
    'aLac 333.000 50.000 3.77|bLac 336.000 52.000 4.42|gLac 334.000 49.000 4.55|dLac 335.000 51.000 5.00|' +
    'aVul 291.864 24.665 4.44|bVul 294.000 25.000 4.58|gVul 296.000 24.000 4.60|dVul 292.000 22.000 5.10|' +
    'aCam 69.471 66.344 4.29|bCam 75.679 58.586 4.03|' +
    'aLyn 142.129 34.392 3.13|bLyn 145.000 59.000 4.35|cLyn 140.000 51.000 3.90|' +
    'aLMi 228.000 35.000 4.50|bLMi 224.000 36.000 4.20|cLMi 230.000 36.000 4.40|' +
    'aOct 315.756 -77.067 5.13|nOct 326.400 -77.400 4.31|bOct 250.000 -80.000 4.13|dOct 290.000 -80.000 4.31|' +
    'aAps 248.000 -78.000 3.83|bAps 252.000 -78.000 4.24|gAps 244.000 -78.000 3.87|dAps 250.000 -77.000 4.40';
  var CONSDEF =
    'Orion:aOri-bOri,aOri-gOri,bOri-dOri,gOri-eOri,eOri-dOri,gOri-kOri,dOri-bOri,aOri-lOri,lOri-bOri,lOri-cOri,cOri-bOri|' +
    'Б.Пёс:bCMa-aCMa,aCMa-gCMa,gCMa-dCMa,dCMa-eCMa,eCMa-zCMa,dCMa-hCMa,o2CMa-dCMa|' +
    'М.Пёс:aCMi-bCMi|' +
    'Близнецы:aGem-hGem,hGem-eGem,eGem-mGem,bGem-dGem,dGem-zGem,zGem-gGem,gGem-xGem,zGem-lGem|' +
    'Телец:bTau-zTau,bTau-dTau,aTau-eTau,eTau-dTau,dTau-gTau,gTau-thTau,thTau-aTau,aTau-hTau|' +
    'Возничий:aAur-eAur,eAur-zAur,zAur-bAur,bAur-thAur,thAur-aAur,aAur-iAur|' +
    'Лев:eLeo-hLeo,hLeo-gLeo,gLeo-zLeo,zLeo-mLeo,mLeo-eLeo,aLeo-thLeo,thLeo-dLeo,dLeo-bLeo,bLeo-thLeo|' +
    'Дева:bVir-hVir,hVir-gVir,gVir-aVir,aVir-zVir,zVir-eVir,eVir-dVir,dVir-gVir|' +
    'Волопас:hBoo-aBoo,aBoo-eBoo,eBoo-dBoo,dBoo-bBoo,bBoo-rBoo,rBoo-gBoo,gBoo-aBoo,aBoo-zBoo|' +
    'Сев.Корона:thCrB-bCrB,bCrB-aCrB,aCrB-gCrB,gCrB-dCrB|' +
    'Геркулес:bHer-zHer,zHer-aHer,aHer-dHer,dHer-gHer,bHer-pHer,pHer-dHer,pHer-eHer|' +
    'Змееносец:dOph-eOph,eOph-zOph,zOph-aOph,aOph-hOph,hOph-zOph,aOph-bOph,bOph-lOph,aOph-thOph,thOph-kOph|' +
    'Скорпион:bSco-dSco,dSco-pSco,pSco-sSco,dSco-aSco,aSco-tSco,tSco-eSco,eSco-mSco,mSco-zSco,zSco-thSco,thSco-iSco,iSco-kSco,kSco-lSco,lSco-uSco|' +
    'Стрелец:gSgr-dSgr,dSgr-eSgr,eSgr-zSgr,zSgr-fSgr,fSgr-sSgr,sSgr-lSgr,lSgr-dSgr,fSgr-tSgr,tSgr-zSgr|' +
    'Орёл:gAql-aAql,aAql-bAql,aAql-zAql,zAql-dAql,aAql-lAql,lAql-thAql|' +
    'Лебедь:gCyg-dCyg,gCyg-eCyg,dCyg-aCyg,aCyg-gCyg,gCyg-bCyg,gCyg-zCyg,zCyg-iCyg|' +
    'Лира:aLyr-zLyr,zLyr-bLyr,bLyr-gLyr,gLyr-dLyr,dLyr-zLyr,aLyr-eLyr|' +
    'Андромеда:aAnd-dAnd,dAnd-bAnd,bAnd-gAnd,dAnd-mAnd,mAnd-oAnd|' +
    'Пегас:bPeg-aPeg,aPeg-gPeg,gPeg-aAnd,aPeg-ePeg,aPeg-zPeg,zPeg-thPeg,aPeg-hPeg|' +
    'Кассиопея:bCas-aCas,aCas-gCas,gCas-dCas,dCas-eCas,gCas-hCas|' +
    'Персей:hPer-gPer,gPer-aPer,aPer-dPer,dPer-ePer,aPer-bPer,bPer-rPer|' +
    'Б.Медведица:aUMa-bUMa,bUMa-gUMa,gUMa-dUMa,dUMa-aUMa,dUMa-eUMa,eUMa-zUMa,zUMa-hUMa,gUMa-iUMa,iUMa-kUMa,kUMa-lUMa,lUMa-pUMa,pUMa-fUMa,fUMa-oUMa,oUMa-tUMa|' +
    'М.Медведица:aUMi-hUMi,hUMi-gUMi,gUMi-eUMi,eUMi-dUMi,dUMi-zUMi,zUMi-bUMi,bUMi-lUMi|' +
    'Дракон:gDra-bDra,bDra-hDra,hDra-zDra,zDra-dDra,dDra-eDra,eDra-bDra,bDra-aDra,aDra-kDra,kDra-iDra,iDra-thDra,thDra-mDra,mDra-nDra,nDra-fDra|' +
    'Цефей:dCep-aCep,aCep-bCep,bCep-gCep,gCep-zCep,zCep-dCep,bCep-hCep|' +
    'Юж.Крест:aCru-gCru,bCru-dCru|' +
    'Центавр:aCen-thCen,thCen-eCen,eCen-zCen,zCen-hCen,aCen-bCen,bCen-gCen,gCen-dCen,dCen-kCen,kCen-iCen|' +
    'Киль:aCar-eCar,eCar-iCar,iCar-thCar,thCar-uCar,uCar-qCar,qCar-pCar,pCar-cCar,cCar-bCar,bCar-aCar|' +
    'Паруса:gVel-lVel,lVel-fVel,fVel-kVel,kVel-mVel,gVel-dVel,dVel-zVel,zVel-nVel|' +
    'Корма:zPup-rPup,rPup-xPup,xPup-lPup|' +
    'Хамелеон:aCha-gCha,gCha-dCha,dCha-bCha,bCha-aCha|' +
    'Муха:aMus-bMus,bMus-gMus,gMus-dMus,dMus-eMus,eMus-aMus|' +
    'Циркуль:aCir-bCir,bCir-gCir,gCir-aCir|' +
    'Наугольник:aNor-gNor,gNor-eNor,eNor-dNor,dNor-bNor,bNor-aNor|' +
    'Жертвенник:aAra-bAra,bAra-gAra,gAra-dAra,dAra-zAra,zAra-hAra,hAra-thAra,thAra-eAra,eAra-aAra|' +
    'Юж.Корона:aCrA-bCrA,bCrA-gCrA,gCrA-dCrA,dCrA-eCrA,eCrA-zCrA,zCrA-hCrA,hCrA-aCrA|' +
    'Телескоп:aTel-zTel,zTel-eTel,eTel-dTel,dTel-aTel|' +
    'Микроскоп:aMic-gMic,gMic-eMic,eMic-bMic|' +
    'Индеец:aInd-bInd,bInd-dInd,dInd-eInd,eInd-aInd,bInd-thInd|' +
    'Тукан:aTuc-bTuc,bTuc-gTuc,gTuc-dTuc,dTuc-zTuc,zTuc-eTuc,eTuc-aTuc|' +
    'Павлин:aPav-hPav,hPav-bPav,bPav-dPav,dPav-ePav,ePav-zPav,zPav-kPav,kPav-lPav,lPav-gPav,gPav-aPav|' +
    'Журавль:bGru-aGru,aGru-gGru,gGru-dGru,dGru-thGru,thGru-iGru,iGru-mGru,mGru-aGru,aGru-zGru,zGru-eGru|' +
    'Феникс:aPhe-bPhe,bPhe-gPhe,gPhe-ePhe,ePhe-dPhe,dPhe-hPhe,hPhe-kPhe,kPhe-zPhe,zPhe-aPhe|' +
    'Юж.Рыба:aPsA-bPsA,bPsA-dPsA,dPsA-ePsA,ePsA-hPsA,hPsA-iPsA,iPsA-zPsA,zPsA-gPsA,gPsA-aPsA|' +
    'Голубь:bCol-aCol,aCol-dCol,dCol-eCol,eCol-hCol,hCol-kCol,kCol-gCol,gCol-aCol|' +
    'Заяц:hLep-aLep,aLep-bLep,bLep-eLep,eLep-dLep,dLep-gLep,gLep-zLep,zLep-hLep,aLep-mLep,mLep-kLep|' +
    'Гидра:zHya-eHya,eHya-dHya,dHya-hHya,hHya-gHya,gHya-bHya,bHya-thHya,thHya-iHya,iHya-aHya,aHya-nHya,nHya-xHya,xHya-pHya|' +
    'Чаша:lCrt-gCrt,gCrt-eCrt,eCrt-dCrt,dCrt-zCrt,zCrt-hCrt,hCrt-bCrt,bCrt-aCrt,aCrt-dCrt|' +
    'Ворон:aCrv-bCrv,bCrv-gCrv,gCrv-eCrv,eCrv-dCrv,dCrv-bCrv|' +
    'Весы:aLib-gLib,gLib-bLib,bLib-sLib,sLib-tLib,tLib-uLib,uLib-iLib,iLib-aLib|' +
    'Рак:bCnc-dCnc,dCnc-gCnc,gCnc-iCnc,dCnc-aCnc|' +
    'Овен:aAri-bAri,bAri-gAri|' +
    'Рыбы:oPsc-aPsc,aPsc-lPsc,lPsc-kPsc,kPsc-fPsc,fPsc-gPsc,gPsc-iPsc,iPsc-thPsc,thPsc-hPsc,hPsc-zPsc,zPsc-oPsc,oPsc-ePsc,ePsc-dPsc,dPsc-bPsc,bPsc-gPsc|' +
    'Треугольник:aTri-bTri,bTri-gTri,gTri-aTri|' +
    'М.Конь:gEqu-dEqu,dEqu-eEqu,eEqu-aEqu,aEqu-gEqu|' +
    'Вол.Вероники:aCom-bCom,bCom-c24Com,c24Com-aCom|' +
    'Гончие Псы:aCVn-bCVn|' +
    'Секстант:aSex-bSex,bSex-gSex,gSex-dSex,dSex-eSex,eSex-aSex|' +
    'Резец:aCae-gCae,gCae-bCae,bCae-dCae,dCae-aCae|' +
    'Печь:aFor-nFor,nFor-dFor,dFor-bFor,bFor-aFor|' +
    'Скульптор:aScl-gScl,gScl-zScl,zScl-bScl,bScl-aScl|' +
    'Часы:aHor-zHor,zHor-gHor,gHor-bHor,bHor-aHor|' +
    'Сетка:aRet-bRet,bRet-gRet,gRet-dRet,dRet-eRet,eRet-aRet|' +
    'Столовая Гора:aMen-bMen,bMen-dMen,dMen-aMen|' +
    'Живописец:gPic-bPic,bPic-dPic,dPic-aPic,aPic-gPic|' +
    'Золотая Рыба:aDor-bDor,bDor-gDor,gDor-dDor,dDor-zDor,zDor-aDor|' +
    'Летучая Рыба:aVol-bVol,bVol-zVol,zVol-dVol,dVol-gVol,gVol-aVol|' +
    'Восьмиугольник:aOct-nOct,nOct-bOct,bOct-dOct,dOct-aOct|' +
    'Змея:bSer-gSer,gSer-eSer,eSer-dSer,dSer-aSer,aSer-thSer,thSer-mSer|' +
    'Щит:aSct-bSct,bSct-zSct,zSct-aSct|' +
    'Единорог:bMon-zMon,zMon-dMon,dMon-eMon,eMon-aMon,aMon-sMon|' +
    'Жираф:bCam-aCam|' +
    'Рысь:aLyn-cLyn,cLyn-bLyn|' +
    'М.Лев:bLMi-aLMi,aLMi-cLMi|' +
    'Ящерица:aLac-bLac,bLac-dLac,dLac-gLac,gLac-aLac|' +
    'Лисичек:aVul-bVul,bVul-gVul,gVul-dVul,dVul-aVul|' +
    'Дельфин:gDel-dDel,dDel-eDel,eDel-bDel,bDel-aDel,aDel-gDel|' +
    'Стрела:gSge-dSge,dSge-aSge,aSge-bSge,bSge-zSge|' +
    'Волк:gLup-bLup,bLup-eLup,eLup-aLup,aLup-hLup,hLup-iLup,iLup-kLup,kLup-dLup,dLup-zLup,zLup-gLup,aLup-lLup|' +
    'Кит:tCet-bCet,bCet-zCet,zCet-thCet,thCet-eCet,eCet-iCet,iCet-gCet,gCet-aCet,aCet-dCet,dCet-uCet|' +
    'Эридан:aEri-iEri,iEri-kEri,kEri-mEri,mEri-lEri,lEri-thEri,thEri-gEri,gEri-hEri,hEri-eEri,eEri-dEri,dEri-bEri,bEri-zEri|' +
    'Апопод:aAps-bAps,bAps-gAps,gAps-dAps,dAps-aAps';
  var STARS = [],
    SIDX = {},
    CONS = [];
  (function () {
    STARDATA.split('|').forEach(function (row) {
      var f = row.trim().split(/\s+/);
      if (f.length < 4) return;
      var ra = parseFloat(f[1]),
        dec = parseFloat(f[2]),
        mg = parseFloat(f[3]);
      if (!isFinite(ra) || !isFinite(dec) || !isFinite(mg)) return;
      if (SIDX[f[0]] !== undefined) return;
      SIDX[f[0]] = STARS.length;
      STARS.push([f[0], ra, dec, mg]);
    });
    CONSDEF.split('|').forEach(function (row) {
      var c = row.indexOf(':');
      if (c < 0) return;
      row
        .substring(c + 1)
        .split(',')
        .forEach(function (pr) {
          var ab = pr.split('-');
          if (ab.length !== 2) return;
          var ia = SIDX[ab[0].trim()],
            ib = SIDX[ab[1].trim()];
          if (ia == null || ib == null) return;
          CONS.push([ia, ib]);
        });
    });
  })();
  var STAR_NAMES = {
    aOri: 'Бетельгейзе',
    bOri: 'Беллатрикс',
    gOri: 'Альнитак',
    eOri: 'Альнилам',
    dOri: 'Минтака',
    kOri: 'Саиф',
    aCMa: 'Сириус',
    bCMa: 'Мирцам',
    dCMa: 'Везен',
    eCMa: 'Адара',
    hCMa: 'Алудра',
    aCMi: 'Процион',
    aGem: 'Кастор',
    bGem: 'Поллукс',
    gGem: 'Альхена',
    dGem: 'Васат',
    aTau: 'Альдебаран',
    bTau: 'Эльнат',
    hTau: 'Альциона',
    aAur: 'Капелла',
    bAur: 'Менкалинан',
    aLeo: 'Регул',
    bLeo: 'Денебола',
    gLeo: 'Альгиеба',
    dLeo: 'Зосма',
    eLeo: 'Альгенаби',
    aVir: 'Спика',
    gVir: 'Поррима',
    eVir: 'Виндемиатрикс',
    aBoo: 'Арктур',
    eBoo: 'Изар',
    aCrB: 'Альфекка',
    bCrB: 'Нусакан',
    aHer: 'Расальгети',
    bHer: 'Корнефор',
    aOph: 'Расалхаг',
    hOph: 'Сабик',
    aSco: 'Антарес',
    bSco: 'Акраб',
    dSco: 'Джубба',
    lSco: 'Шаула',
    uSco: 'Лезат',
    thSco: 'Саргас',
    eSco: 'Лароваг',
    gSgr: 'Альнасл',
    dSgr: 'Каус Медиа',
    eSgr: 'Каус Австр.',
    lSgr: 'Каус Бореалис',
    sSgr: 'Нунки',
    zSgr: 'Аскелла',
    aAql: 'Альтаир',
    gAql: 'Таразед',
    bAql: 'Альшаин',
    aCyg: 'Денеб',
    gCyg: 'Садр',
    bCyg: 'Альбирео',
    eCyg: 'Гьенах',
    aLyr: 'Вега',
    bLyr: 'Шелиак',
    gLyr: 'Сулафат',
    aAnd: 'Альферац',
    bAnd: 'Мирах',
    gAnd: 'Аламак',
    aPeg: 'Маркаб',
    bPeg: 'Шеат',
    gPeg: 'Альгениб',
    ePeg: 'Эниф',
    aCas: 'Шедар',
    bCas: 'Каф',
    gCas: 'Нави',
    dCas: 'Рукбах',
    eCas: 'Сегин',
    aPer: 'Мирфак',
    bPer: 'Алголь',
    aUMa: 'Дубхе',
    bUMa: 'Мерак',
    gUMa: 'Фекда',
    dUMa: 'Мегрец',
    eUMa: 'Алиот',
    zUMa: 'Мицар',
    hUMa: 'Алькаид',
    aUMi: 'Полярная',
    bUMi: 'Кохаб',
    gUMi: 'Феркад',
    gDra: 'Эльтамин',
    bDra: 'Растабан',
    dDra: 'Альтаис',
    thDra: 'Эдасих',
    aCru: 'Акрукс',
    bCru: 'Мимоза',
    gCru: 'Гакрукс',
    aCen: 'α Центавра',
    bCen: 'Хадар',
    thCen: 'Менкент',
    aCar: 'Канопус',
    bCar: 'Миапланцид',
    eCar: 'Авиор',
    iCar: 'Аспидиске',
    gVel: 'Сухаил',
    lVel: 'Сухаил',
    zPup: 'Наос',
    aPsA: 'Фомальгаут',
    aCol: 'Факт',
    bCol: 'Везен',
    aLep: 'Арнеб',
    bLep: 'Нихал',
    aHya: 'Альфард',
    gHya: 'Дханеб',
    aCrt: 'Алькес',
    aCrv: 'Альхиба',
    bCrv: 'Краз',
    gCrv: 'Гиенах',
    dCrv: 'Альгораб',
    aLib: 'Зубен эль Генуби',
    bLib: 'Зубен эль Шемали',
    sLib: 'Брахим',
    bCnc: 'Альтарф',
    aAri: 'Гамаль',
    bAri: 'Шератан',
    aPsc: 'Аль Риша',
    oPsc: 'Торкулар',
    aCVn: 'Кор Кароли',
    bCVn: 'Хара',
    aDel: 'Суалокин',
    bDel: 'Ротанев',
    aSge: 'Шам',
    aSer: 'Унукальхай',
    aCet: 'Менкар',
    bCet: 'Дифда',
    gCet: 'Каффальджидхма',
    aEri: 'Ахернар',
    bEri: 'Курса',
    gEri: 'Заурак',
    thEri: 'Акамар',
    dEri: 'Рана',
    aLup: 'Мен',
    aPav: 'Пикок',
    aGru: 'Альнаир',
    aPhe: 'Анкаа',
    aInd: 'Персиан',
    aTuc: '—',
    aCom: '—',
    aTri: '—',
    aSex: '—',
  };
  function starAltAz(ra, dec, lst, lat) {
    var H = (lst - ra) * D2R,
      d = dec * D2R,
      l = lat * D2R;
    var sa = Math.sin(l) * Math.sin(d) + Math.cos(l) * Math.cos(d) * Math.cos(H);
    var alt = Math.asin(clamp(sa, -1, 1));
    var ca = clamp((Math.sin(d) - Math.sin(l) * sa) / (Math.cos(l) * Math.cos(alt) || 1e-9), -1, 1);
    var az = Math.acos(ca);
    if (Math.sin(H) > 0) az = 2 * Math.PI - az;
    return { alt: alt * R2D, az: az * R2D };
  }
  var AG = 192.85948,
    DG = 27.12825,
    LN = 122.93192;
  function galToEq(l) {
    var lo = (LN - l) * D2R;
    return [
      rev(AG + Math.atan2(Math.sin(lo), Math.cos(lo) * Math.sin(DG * D2R)) * R2D),
      Math.asin(Math.sin(DG * D2R) * Math.cos(lo)) * R2D,
    ];
  }
  var FAINT = [];
  (function () {
    var s = 20240101;
    function rnd() {
      s = (s * 16807) % 2147483647;
      return s / 2147483647;
    }
    for (var i = 0; i < 1000; i++)
      FAINT.push([rnd() * 360, Math.asin(rnd() * 2 - 1) * R2D, 3.8 + rnd() * 3.2]);
  })();
  var MARIA = [
    [32.8, -15.6, 16],
    [28.0, 17.5, 11],
    [8.5, 31.4, 13],
    [-7.8, 51.3, 11],
    [-15.2, 35.5, 7],
    [17.0, 59.1, 8],
    [-21.3, -16.6, 10],
    [-24.3, -38.1, 7],
    [18.4, -57.4, 20],
    [56.0, -1.4, 8],
    [-2.4, 1.7, 4],
    [13.3, 3.6, 6],
    [6.8, 68.4, 7],
    [-1.1, 65.1, 4],
    [-10.0, -23.1, 6],
    [7.5, -30.9, 7],
    [10.9, -8.8, 4],
    [45.9, -45.0, 6],
    [38.2, 29.4, 6],
    [22.6, 67.8, 4],
    [27.2, 27.2, 5],
    [-35.4, -44.0, 6],
    [13.3, 86.1, 5],
    [1.3, 87.5, 4],
    [-46.0, 10.0, 7],
    [14.1, 25.2, 3],
  ];
  var CRATERS = [
    [-43.3, -11.4, 1.9],
    [9.6, -20.1, 1.6],
    [8.1, -38.0, 1.2],
    [23.7, -47.5, 1.2],
    [51.6, -9.4, 1.3],
    [-5.4, -68.3, 2.2],
    [-8.9, 61.0, 1.6],
    [-11.4, 23.6, 1.6],
    [32.5, 54.2, 1.3],
    [16.1, 46.9, 1.0],
    [-25.4, 60.8, 1.7],
    [-58.8, -14.4, 2.2],
    [-11.2, 4.0, 1.3],
    [-9.2, -1.8, 1.9],
    [-13.4, -2.8, 1.5],
    [-18.2, -1.9, 1.3],
    [31.9, 29.9, 1.3],
    [53.6, 56.5, 1.3],
    [46.7, 44.4, 1.3],
    [46.7, 39.1, 1.1],
    [-5.5, 4.9, 1.5],
    [-20.8, -22.4, 1.1],
    [-17.5, -40.0, 1.6],
    [-44.4, -55.1, 1.6],
    [3.5, -74.6, 1.6],
    [-66.5, -68.0, 1.6],
    [-42.0, 14.0, 1.3],
    [-28.0, 3.4, 1.1],
    [3.0, -5.0, 1.2],
    [25.0, -29.0, 1.2],
    [-14.0, -40.0, 1.2],
    [71.0, -32.0, 1.2],
    [-70.0, 20.0, 1.2],
  ];
  function selProj(lat, lon, R) {
    var la = lat * D2R,
      lo = lon * D2R,
      z0 = Math.cos(la) * Math.cos(lo);
    if (z0 <= 0.02) return null;
    return { x: -(Math.cos(la) * Math.sin(lo)) * R, y: -Math.sin(la) * R, z: z0 };
  }
  function drawMoonDisc(c, cx, cy, R, view, detail) {
    if (!view) return;
    var sunRot = view.sunRot || 0,
      northRot = view.northRot || 0,
      cosI = Math.cos(view.phaseAng || Math.PI),
      i,
      th,
      px,
      py;
    c.save();
    c.beginPath();
    c.arc(cx, cy, R, 0, 7);
    c.closePath();
    var gd = c.createRadialGradient(cx - R * 0.2, cy - R * 0.25, R * 0.1, cx, cy, R);
    gd.addColorStop(0, '#2a2f3d');
    gd.addColorStop(1, '#10131b');
    c.fillStyle = gd;
    c.fill();
    c.restore();
    if (view.illum < 0.004) {
      c.strokeStyle = 'rgba(150,180,220,.35)';
      c.lineWidth = 1;
      c.beginPath();
      c.arc(cx, cy, R, 0, 7);
      c.stroke();
      return;
    }
    c.save();
    c.beginPath();
    for (th = -90; th <= 90; th += 2) {
      var t = th * D2R;
      px = cx + Math.cos(sunRot) * R * Math.cos(t) - Math.sin(sunRot) * R * Math.sin(t);
      py = cy + Math.sin(sunRot) * R * Math.cos(t) + Math.cos(sunRot) * R * Math.sin(t);
      if (th === -90) c.moveTo(px, py);
      else c.lineTo(px, py);
    }
    for (th = 90; th >= -90; th -= 2) {
      var t2 = th * D2R,
        ex = R * cosI * Math.cos(t2),
        ey = R * Math.sin(t2);
      px = cx + Math.cos(sunRot) * ex - Math.sin(sunRot) * ey;
      py = cy + Math.sin(sunRot) * ex + Math.cos(sunRot) * ey;
      c.lineTo(px, py);
    }
    c.closePath();
    c.clip();
    var g = c.createRadialGradient(cx - R * 0.3, cy - R * 0.35, R * 0.08, cx, cy, R * 1.05);
    g.addColorStop(0, '#fbfcff');
    g.addColorStop(0.45, '#e6ebf6');
    g.addColorStop(0.8, '#c3cad9');
    g.addColorStop(1, '#8e97ad');
    c.fillStyle = g;
    c.beginPath();
    c.arc(cx, cy, R, 0, 7);
    c.fill();
    if (detail) {
      c.save();
      c.translate(cx, cy);
      c.rotate(northRot + Math.PI / 2);
      for (i = 0; i < MARIA.length; i++) {
        var m = MARIA[i],
          pp = selProj(m[0], m[1], R);
        if (!pp) continue;
        var rx = Math.max(0.6, m[2] * D2R * R * pp.z),
          ry = Math.max(0.6, m[2] * D2R * R);
        c.globalAlpha = 0.5;
        c.fillStyle = '#7d8598';
        c.beginPath();
        c.ellipse(pp.x, pp.y, rx, ry, Math.atan2(pp.y, pp.x), 0, 7);
        c.fill();
      }
      c.globalAlpha = 1;
      for (i = 0; i < CRATERS.length; i++) {
        var k = CRATERS[i],
          kp = selProj(k[0], k[1], R);
        if (!kp) continue;
        var kr = Math.max(0.7, k[2] * D2R * R * kp.z);
        c.fillStyle = 'rgba(255,255,255,.45)';
        c.beginPath();
        c.arc(kp.x, kp.y, kr, 0, 7);
        c.fill();
        c.fillStyle = 'rgba(70,78,95,.5)';
        c.beginPath();
        c.arc(kp.x - kr * 0.15, kp.y - kr * 0.15, kr * 0.72, 0, 7);
        c.fill();
      }
      var ty = selProj(-43.3, -11.4, R);
      if (ty) {
        c.strokeStyle = 'rgba(255,255,255,.28)';
        c.lineWidth = Math.max(0.7, R * 0.011);
        for (i = 0; i < 10; i++) {
          var a = (i / 10) * Math.PI * 2 + 0.3,
            LL = R * (0.9 + 0.5 * Math.sin(i * 2.7));
          c.beginPath();
          c.moveTo(ty.x, ty.y);
          c.lineTo(ty.x + Math.cos(a) * LL, ty.y + Math.sin(a) * LL);
          c.stroke();
        }
      }
      c.restore();
      var gl = c.createRadialGradient(cx, cy, R * 0.55, cx, cy, R);
      gl.addColorStop(0, 'rgba(0,0,0,0)');
      gl.addColorStop(1, 'rgba(10,14,26,.5)');
      c.fillStyle = gl;
      c.beginPath();
      c.arc(cx, cy, R, 0, 7);
      c.fill();
    }
    c.restore();
    c.save();
    c.beginPath();
    for (th = -86; th <= 86; th += 4) {
      var t3 = th * D2R;
      px = cx + Math.cos(sunRot) * R * Math.cos(t3) - Math.sin(sunRot) * R * Math.sin(t3);
      py = cy + Math.sin(sunRot) * R * Math.cos(t3) + Math.cos(sunRot) * R * Math.sin(t3);
      if (th === -86) c.moveTo(px, py);
      else c.lineTo(px, py);
    }
    c.strokeStyle = 'rgba(255,255,255,.45)';
    c.lineWidth = Math.max(0.7, R * 0.018);
    c.stroke();
    c.restore();
  }
  var sky = $('#sky'),
    sctx = sky ? sky.getContext('2d') : null;
  function fitCanvas(cv) {
    var r = cv.getBoundingClientRect(),
      dpr = Math.min(2, window.devicePixelRatio || 1);
    if (!r.width || !r.height) return { w: 0, h: 0 };
    cv.width = Math.max(10, Math.round(r.width * dpr));
    cv.height = Math.max(10, Math.round(r.height * dpr));
    cv.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return { w: r.width, h: r.height };
  }
  function proj(az, el, cx, cy, R) {
    var r = (R * (90 - el)) / 90,
      a = (az - 90) * D2R;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  }
  function countConst() {
    var s = {};
    CONSDEF.split('|').forEach(function (r) {
      if (r.indexOf('-') > 0) {
        var c = r.indexOf(':');
        if (c > 0) s[r.substring(0, c)] = 1;
      }
    });
    return Object.keys(s).length;
  }
  function drawSky() {
    if (!sctx) return;
    try {
      var wh = fitCanvas(sky),
        w = wh.w,
        h = wh.h;
      if (w < 20 || h < 20) return;
      var cx = w / 2,
        cy = h / 2,
        R = Math.min(w, h) / 2 - 26,
        i,
        q,
        z;
      var p = STATE.activePass;
      var t = STATE.followLive
        ? Date.now()
        : p
          ? clamp(STATE.skyT, p.t0 - 120000, p.t1 + 120000)
          : STATE.skyT;
      var time = new Date(t),
        lst = (satellite.gstime(time) * R2D + STATE.obs.lon) % 360,
        lat = STATE.obs.lat;
      sctx.clearRect(0, 0, w, h);
      var g = sctx.createRadialGradient(cx, cy * 0.8, R * 0.05, cx, cy, R * 1.25);
      g.addColorStop(0, '#0a1226');
      g.addColorStop(0.5, '#060b17');
      g.addColorStop(1, '#02040a');
      sctx.fillStyle = g;
      sctx.beginPath();
      sctx.arc(cx, cy, R, 0, 7);
      sctx.fill();
      sctx.save();
      sctx.beginPath();
      sctx.arc(cx, cy, R, 0, 7);
      sctx.clip();
      if (STATE.sky.mw) {
        for (var ps = 0; ps < 3; ps++) {
          sctx.beginPath();
          var started = false;
          for (var l = 0; l <= 360; l += 3) {
            var eq = galToEq(l),
              aa = starAltAz(eq[0], eq[1], lst, lat);
            if (aa.alt < -2) {
              started = false;
              continue;
            }
            q = proj(aa.az, aa.alt, cx, cy, R);
            if (started) sctx.lineTo(q[0], q[1]);
            else {
              sctx.moveTo(q[0], q[1]);
              started = true;
            }
          }
          sctx.lineWidth = R * (0.17 - ps * 0.05);
          sctx.strokeStyle = 'rgba(165,195,240,' + (0.035 + ps * 0.022) + ')';
          sctx.lineCap = 'round';
          sctx.stroke();
        }
      }
      for (i = 0; i < FAINT.length; i++) {
        var fs = FAINT[i],
          fa = starAltAz(fs[0], fs[1], lst, lat);
        if (fa.alt < 0) continue;
        q = proj(fa.az, fa.alt, cx, cy, R);
        sctx.globalAlpha = clamp((6.2 - fs[2]) / 3.4, 0.05, 0.5) * (fa.alt < 6 ? fa.alt / 6 : 1);
        sctx.fillStyle = '#dbe6ff';
        sctx.beginPath();
        sctx.arc(q[0], q[1], 0.8, 0, 7);
        sctx.fill();
      }
      sctx.globalAlpha = 1;
      if (STATE.sky.cons) {
        sctx.lineWidth = 1;
        for (i = 0; i < CONS.length; i++) {
          var A = STARS[CONS[i][0]],
            B = STARS[CONS[i][1]];
          if (!A || !B) continue;
          var pa = starAltAz(A[1], A[2], lst, lat),
            pb = starAltAz(B[1], B[2], lst, lat);
          if (pa.alt < 0 || pb.alt < 0) continue;
          if (Math.abs(pa.az - pb.az) > 90) continue;
          var qa = proj(pa.az, pa.alt, cx, cy, R),
            qb = proj(pb.az, pb.alt, cx, cy, R);
          sctx.strokeStyle =
            'rgba(110,185,255,' + (0.13 + 0.1 * Math.min(1, Math.max(pa.alt, pb.alt) / 40)) + ')';
          sctx.beginPath();
          sctx.moveTo(qa[0], qa[1]);
          sctx.lineTo(qb[0], qb[1]);
          sctx.stroke();
        }
      }
      var showNames = STATE.sky.names && R > 110;
      for (i = 0; i < STARS.length; i++) {
        var s = STARS[i],
          sa = starAltAz(s[1], s[2], lst, lat);
        if (sa.alt < -1) continue;
        q = proj(sa.az, sa.alt, cx, cy, R);
        var sz = clamp(3.2 - s[3] * 0.45, 0.6, 3.7);
        sctx.globalAlpha =
          clamp(1.05 - s[3] * 0.13, 0.1, 1) * (sa.alt < 8 ? Math.max(0, sa.alt / 8) : 1);
        sctx.fillStyle = s[3] < 0.5 ? '#fff' : s[3] < 2 ? '#e4ecff' : '#cdd9f5';
        sctx.beginPath();
        sctx.arc(q[0], q[1], sz, 0, 7);
        sctx.fill();
        if (s[3] < 0.9) {
          sctx.globalAlpha *= 0.3;
          sctx.beginPath();
          sctx.arc(q[0], q[1], sz * 3.4, 0, 7);
          sctx.fill();
        }
        sctx.globalAlpha = 1;
        if (showNames && s[3] < 1.9) {
          var nm = STAR_NAMES[s[0]];
          if (nm) {
            sctx.font = '9px "JetBrains Mono"';
            sctx.fillStyle = 'rgba(175,205,240,.5)';
            sctx.textAlign = 'left';
            sctx.fillText(nm, q[0] + sz + 4, q[1] + 3);
          }
        }
      }
      if (STATE.sky.planets) {
        for (i = 0; i < PLANETS.length; i++) {
          try {
            var pe = planetEcef(PLANETS[i], time);
            if (!pe) continue;
            var pl = lookEcf(STATE.obs, pe);
            if (pl.el < 0) continue;
            q = proj(pl.az, pl.el, cx, cy, R);
            var psz = clamp(2.5 - PLANETS[i].mag * 0.35, 1.6, 4.2);
            sctx.fillStyle = PLANETS[i].c;
            sctx.shadowColor = PLANETS[i].c;
            sctx.shadowBlur = 10;
            sctx.beginPath();
            sctx.arc(q[0], q[1], psz, 0, 7);
            sctx.fill();
            sctx.shadowBlur = 0;
            if (R > 110) {
              sctx.font = '9px "JetBrains Mono"';
              sctx.fillStyle = PLANETS[i].c;
              sctx.textAlign = 'center';
              sctx.fillText(PLANETS[i].ru, q[0], q[1] - psz - 5);
            }
          } catch (e) {}
        }
      }
      var mv = moonView(time, STATE.obs);
      if (mv && mv.look.el > 0) {
        q = proj(mv.look.az, mv.look.el, cx, cy, R);
        var rr = clamp(R * (mv.radiusDeg / 90) * 2.6, 3.4, 14);
        var gg = sctx.createRadialGradient(q[0], q[1], 0, q[0], q[1], rr * 3.4);
        gg.addColorStop(0, 'rgba(220,235,255,.3)');
        gg.addColorStop(1, 'rgba(220,235,255,0)');
        sctx.fillStyle = gg;
        sctx.beginPath();
        sctx.arc(q[0], q[1], rr * 3.4, 0, 7);
        sctx.fill();
        drawMoonDisc(sctx, q[0], q[1], rr, mv, rr > 26);
        if (R > 110) {
          sctx.font = '9px "JetBrains Mono"';
          sctx.fillStyle = 'rgba(200,220,255,.75)';
          sctx.textAlign = 'center';
          sctx.fillText('ЛУНА ' + (mv.illum * 100).toFixed(0) + '%', q[0], q[1] + rr + 12);
        }
      }
      var sun = sunEcef(time),
        slook = lookEcf(STATE.obs, sun);
      if (slook.el > -4) {
        q = proj(slook.az, Math.max(slook.el, 0.3), cx, cy, R);
        var sr = R * (0.2665 / 90) * 2.6;
        var sg = sctx.createRadialGradient(q[0], q[1], 0, q[0], q[1], sr * 5);
        sg.addColorStop(0, 'rgba(255,228,165,.95)');
        sg.addColorStop(0.2, 'rgba(255,180,80,.4)');
        sg.addColorStop(1, 'rgba(255,150,40,0)');
        sctx.fillStyle = sg;
        sctx.beginPath();
        sctx.arc(q[0], q[1], sr * 5, 0, 7);
        sctx.fill();
        sctx.fillStyle = '#fff4d4';
        sctx.beginPath();
        sctx.arc(q[0], q[1], Math.max(sr, 2.6), 0, 7);
        sctx.fill();
        if (R > 110) {
          sctx.font = '9px "JetBrains Mono"';
          sctx.fillStyle = 'rgba(255,220,160,.85)';
          sctx.textAlign = 'center';
          sctx.fillText('СОЛНЦЕ', q[0], q[1] - sr - 7);
        }
      }
      if (p && p.sky && p.sky.length > 1) {
        sctx.lineCap = 'round';
        sctx.lineJoin = 'round';
        sctx.beginPath();
        for (i = 0; i < p.sky.length; i++) {
          z = proj(p.sky[i].az, p.sky[i].el, cx, cy, R);
          i ? sctx.lineTo(z[0], z[1]) : sctx.moveTo(z[0], z[1]);
        }
        sctx.strokeStyle = 'rgba(56,232,255,.3)';
        sctx.lineWidth = 6;
        sctx.stroke();
        sctx.strokeStyle = '#fff';
        sctx.lineWidth = 1.6;
        sctx.globalAlpha = 0.9;
        sctx.stroke();
        sctx.globalAlpha = 1;
        for (i = 0; i < p.sky.length; i += 4) {
          var q2 = p.sky[i];
          z = proj(q2.az, q2.el, cx, cy, R);
          sctx.fillStyle = 'hsla(' + (190 - q2.el * 1.4) + ',95%,' + (58 + q2.el * 0.2) + '%,.85)';
          sctx.beginPath();
          sctx.arc(z[0], z[1], 1.7, 0, 7);
          sctx.fill();
        }
        var mxp = p.sky[0];
        for (i = 1; i < p.sky.length; i++) if (p.sky[i].el > mxp.el) mxp = p.sky[i];
        [
          [p.sky[0], 'A', '#4ade80'],
          [mxp, 'МАКС', '#ffb347'],
          [p.sky[p.sky.length - 1], 'Z', '#ff6b6b'],
        ].forEach(function (m) {
          z = proj(m[0].az, m[0].el, cx, cy, R);
          sctx.fillStyle = m[2];
          sctx.beginPath();
          sctx.arc(z[0], z[1], 4.4, 0, 7);
          sctx.fill();
          sctx.strokeStyle = 'rgba(255,255,255,.6)';
          sctx.lineWidth = 1.2;
          sctx.stroke();
          sctx.font = '9px "JetBrains Mono"';
          sctx.textAlign = 'center';
          sctx.fillStyle = 'rgba(230,240,255,.9)';
          sctx.fillText(m[1], z[0], z[1] - 9);
          sctx.fillStyle = 'rgba(150,175,215,.8)';
          sctx.fillText(ru.ts.format(new Date(m[0].t)), z[0], z[1] + 15);
        });
        var tt = clamp(t, p.t0, p.t1),
          frac = (tt - p.t0) / (p.t1 - p.t0 || 1);
        var cur = p.sky[clamp(Math.round(frac * (p.sky.length - 1)), 0, p.sky.length - 1)];
        if (cur) {
          z = proj(cur.az, cur.el, cx, cy, R);
          var gl = sctx.createRadialGradient(z[0], z[1], 0, z[0], z[1], 18);
          gl.addColorStop(0, p.color);
          gl.addColorStop(1, 'rgba(0,0,0,0)');
          sctx.globalAlpha = 0.55;
          sctx.fillStyle = gl;
          sctx.beginPath();
          sctx.arc(z[0], z[1], 18, 0, 7);
          sctx.fill();
          sctx.globalAlpha = 1;
          sctx.fillStyle = '#fff';
          sctx.beginPath();
          sctx.arc(z[0], z[1], 3.6, 0, 7);
          sctx.fill();
        }
        if (mv && mv.look.el > 0 && p.rec) {
          var se = satEcf(p.rec, new Date(tt));
          if (se) {
            var salk = lookEcf(STATE.obs, se);
            var sep =
              Math.acos(
                clamp(
                  Math.sin(salk.el * D2R) * Math.sin(mv.look.el * D2R) +
                    Math.cos(salk.el * D2R) *
                      Math.cos(mv.look.el * D2R) *
                      Math.cos((salk.az - mv.look.az) * D2R),
                  -1,
                  1
                )
              ) * R2D;
            if (sep < 16) drawInset(w, h, salk, mv, p, sep);
          }
        }
      }
      sctx.restore();
      if (STATE.sky.grid) {
        sctx.strokeStyle = 'rgba(140,190,255,.14)';
        sctx.lineWidth = 1;
        [0, 30, 60].forEach(function (a) {
          sctx.beginPath();
          sctx.arc(cx, cy, (R * (90 - a)) / 90, 0, 7);
          sctx.stroke();
        });
        for (var az = 0; az < 360; az += 15) {
          var a1 = proj(az, 0, cx, cy, R),
            a2 = proj(az, 90, cx, cy, R);
          sctx.globalAlpha = az % 45 ? 0.06 : 0.18;
          sctx.beginPath();
          sctx.moveTo(a1[0], a1[1]);
          sctx.lineTo(a2[0], a2[1]);
          sctx.stroke();
        }
        sctx.globalAlpha = 1;
      }
      sctx.strokeStyle = 'rgba(56,232,255,.55)';
      sctx.lineWidth = 1.6;
      sctx.beginPath();
      sctx.arc(cx, cy, R, 0, 7);
      sctx.stroke();
      sctx.font = '700 12px Unbounded, sans-serif';
      sctx.textAlign = 'center';
      sctx.textBaseline = 'middle';
      [
        [0, 'С'],
        [90, 'В'],
        [180, 'Ю'],
        [270, 'З'],
      ].forEach(function (c3) {
        z = proj(c3[0], -5, cx, cy, R);
        sctx.fillStyle = c3[1] === 'С' ? '#38e8ff' : 'rgba(200,220,255,.75)';
        sctx.fillText(c3[1], z[0], z[1]);
      });
      sctx.font = '9px "JetBrains Mono"';
      sctx.fillStyle = 'rgba(150,175,215,.45)';
      [
        [30, '30°'],
        [60, '60°'],
      ].forEach(function (a) {
        z = proj(0, a[0], cx, cy, R);
        sctx.fillText(a[1], z[0] + 18, z[1]);
      });
      sctx.font = '11px "JetBrains Mono"';
      sctx.fillStyle = 'rgba(230,240,255,.8)';
      sctx.textAlign = 'left';
      sctx.textBaseline = 'alphabetic';
      sctx.fillText(
        ru.full.format(time) + ' мест. · ' + time.toISOString().substring(11, 19) + ' UTC · SGP4',
        14,
        h - 14
      );
      sctx.textAlign = 'right';
      sctx.fillText(
        STARS.length + ' звёзд · ' + CONS.length + ' линий · ' + countConst() + ' созвездий',
        w - 14,
        h - 14
      );
      if (p) {
        var el = $('#scrubT');
        if (el) el.textContent = hhmmss(clamp(t, p.t0, p.t1) - p.t0) + ' / ' + hhmmss(p.t1 - p.t0);
        if (!dragScrub && $('#scrub'))
          $('#scrub').value = Math.round(clamp((t - p.t0) / (p.t1 - p.t0 || 1), 0, 1) * 1000);
      } else {
        var el2 = $('#scrubT');
        if (el2) el2.textContent = ru.ts.format(time);
      }
    } catch (e) {
      console.warn('sky', e);
    }
  }
  function drawInset(w, h, sa, mv, p, sep) {
    var rr = Math.min(w, h) * 0.2,
      ix = w - rr - 18,
      iy = rr + 18,
      FOV = 6,
      sc = rr / (FOV / 2);
    sctx.save();
    sctx.beginPath();
    sctx.arc(ix, iy, rr, 0, 7);
    sctx.clip();
    sctx.fillStyle = '#050810';
    sctx.fillRect(ix - rr, iy - rr, rr * 2, rr * 2);
    var mr = Math.max(mv.radiusDeg * sc, 3);
    drawMoonDisc(sctx, ix, iy, mr, mv, mr > 26);
    var dAz = ((sa.az - mv.look.az + 540) % 360) - 180,
      dEl = sa.el - mv.look.el;
    var sx = clamp(ix + dAz * Math.cos(mv.look.el * D2R) * sc, ix - rr, ix + rr),
      sy = clamp(iy - dEl * sc, iy - rr, iy + rr);
    sctx.fillStyle = '#fff';
    sctx.shadowColor = p.color;
    sctx.shadowBlur = 12;
    sctx.beginPath();
    sctx.arc(sx, sy, 3.2, 0, 7);
    sctx.fill();
    sctx.shadowBlur = 0;
    sctx.restore();
    sctx.strokeStyle = 'rgba(56,232,255,.6)';
    sctx.lineWidth = 1.4;
    sctx.beginPath();
    sctx.arc(ix, iy, rr, 0, 7);
    sctx.stroke();
    sctx.font = '9px "JetBrains Mono"';
    sctx.fillStyle = 'rgba(200,225,255,.85)';
    sctx.textAlign = 'center';
    sctx.fillText('зум 6° · сближение ' + sep.toFixed(3) + '°', ix, iy + rr + 13);
  }
  var dragScrub = false,
    lastTs = 0;
  on('#scrub', 'pointerdown', function () {
    dragScrub = true;
  });
  window.addEventListener('pointerup', function () {
    dragScrub = false;
  });
  on('#scrub', 'input', function (e) {
    var p = STATE.activePass;
    if (!p) return;
    STATE.playing = false;
    STATE.followLive = false;
    setPlayUI();
    $('#liveBtn').style.borderColor = '';
    STATE.skyT = p.t0 + (+e.target.value / 1000) * (p.t1 - p.t0);
  });
  function setPlayUI() {
    var a = $('#playTxt'),
      b = $('#playBtn');
    if (a) a.textContent = STATE.playing ? 'Пауза' : 'Пуск';
    if (b)
      b.querySelector('svg').innerHTML = STATE.playing
        ? '<path d="M7 5h4v14H7zM13 5h4v14h-4z"/>'
        : '<path d="M8 5v14l11-7z"/>';
  }
  on('#playBtn', 'click', function () {
    if (!STATE.activePass) {
      toast('Сначала выберите пролёт');
      return;
    }
    STATE.playing = !STATE.playing;
    STATE.followLive = false;
    $('#liveBtn').style.borderColor = '';
    setPlayUI();
  });
  on('#liveBtn', 'click', function () {
    STATE.followLive = !STATE.followLive;
    STATE.playing = false;
    setPlayUI();
    $('#liveBtn').style.borderColor = STATE.followLive ? 'var(--cy)' : '';
    if (STATE.followLive) {
      $('#skyTitle').textContent = 'НЕБО НАД ТОЧКОЙ';
      $('#skySub').textContent = 'режим реального времени';
    }
    toast(STATE.followLive ? 'Небо в реальном времени' : 'Режим выбранного пролёта');
  });
  onAll('#speedChips .chip', 'click', function (e) {
    var c = e.currentTarget;
    $$('#speedChips .chip').forEach(function (x) {
      x.classList.remove('on');
    });
    c.classList.add('on');
    STATE.speed = +c.dataset.sp;
  });
  onAll('.chip[data-sky]', 'click', function (e) {
    var c = e.currentTarget;
    c.classList.toggle('on');
    STATE.sky[c.dataset.sky] = c.classList.contains('on');
    drawSky();
  });
  function startSkyLoop() {
    lastTs = performance.now();
    function step(ts) {
      var dt = Math.min(140, ts - lastTs);
      lastTs = ts;
      var p = STATE.activePass;
      if (p && STATE.playing && !STATE.followLive) {
        if (STATE.skyT < p.t0) STATE.skyT = p.t0;
        STATE.skyT += dt * STATE.speed;
        if (STATE.skyT > p.t1) {
          STATE.skyT = p.t1;
          STATE.playing = false;
          setPlayUI();
        }
      }
      var tp = $('#tp-sky');
      if (tp && tp.classList.contains('on')) drawSky();
      requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  /* ================= ЭФЕМЕРИДА ================= */
  function look(rec, obs, date) {
    var e = satEcf(rec, date);
    return e ? lookEcf(obs, e) : null;
  }

  /* ================= ПРОЛЁТЫ ================= */
  function bisect(f, a, b, n) {
    var lo = a,
      hi = b,
      m,
      i;
    for (i = 0; i < (n || 34); i++) {
      m = (lo + hi) / 2;
      if (f(m) > 0) hi = m;
      else lo = m;
    }
    return (lo + hi) / 2;
  }
  function golden(f, a, b, n) {
    var gr = (Math.sqrt(5) - 1) / 2,
      c = b - gr * (b - a),
      dd = a + gr * (b - a),
      i;
    for (i = 0; i < (n || 40); i++) {
      if (f(c) < f(dd)) {
        b = dd;
        dd = c;
        c = b - gr * (b - a);
      } else {
        a = c;
        c = dd;
        dd = a + gr * (b - a);
      }
    }
    return (a + b) / 2;
  }
  function satLook(rec, obs, date) {
    return look(rec, obs, date);
  }
  function computePasses(rec, obs, startMs, endMs, opt, prog) {
    var step = (opt.step || 30) * 1000,
      minEl = opt.minEl || 0,
      passes = [];
    var cur = null,
      prevEl = null,
      prevT = null,
      n = 0,
      total = (endMs - startMs) / step;
    function elAt(t) {
      var l = satLook(rec, obs, new Date(t));
      return l ? l.el : -99;
    }
    return (async function () {
      for (var t = startMs; t <= endMs; t += step) {
        var el = elAt(t);
        if (el >= minEl) {
          if (!cur) {
            var t0 = t;
            if (prevEl != null && prevEl < minEl && prevT != null)
              t0 = bisect(
                function (x) {
                  return elAt(x) - minEl;
                },
                prevT,
                t
              );
            cur = { t0: t0, last: t };
          } else cur.last = t;
        } else if (cur) {
          var t1 = cur.last;
          if (prevEl != null && prevEl >= minEl)
            t1 = bisect(
              function (x) {
                return minEl - elAt(x);
              },
              t1,
              t
            );
          cur.t1 = t1;
          passes.push(cur);
          cur = null;
        }
        prevT = t;
        prevEl = el;
        if ((++n & 1023) === 0) {
          if (prog) prog(n / total);
          await raf();
        }
      }
      if (cur) {
        cur.t1 = cur.last;
        passes.push(cur);
      }
      return passes
        .map(function (p) {
          return refinePass(p, rec, obs);
        })
        .filter(Boolean);
    })();
  }
  function refinePass(p, rec, obs) {
    try {
      var tMax = golden(
        function (t) {
          var l = look(rec, obs, new Date(t));
          return l ? -l.el : 99;
        },
        p.t0,
        p.t1,
        44
      );
      var mx = look(rec, obs, new Date(tMax));
      if (!mx) return null;
      var rise = look(rec, obs, new Date(p.t0)) || mx,
        set = look(rec, obs, new Date(p.t1)) || mx;
      var sun = sunEcef(new Date(tMax)),
        satKm = satEcf(rec, new Date(tMax));
      var lit = isSunlit(satKm, sun),
        sunAlt = lookEcf(obs, sun).el;
      var pts = [],
        N = 80,
        i;
      for (i = 0; i <= N; i++) {
        var t = p.t0 + ((p.t1 - p.t0) * i) / N,
          lk = look(rec, obs, new Date(t)),
          e = satEcf(rec, new Date(t)),
          sp = null;
        if (e) {
          var rr = Math.hypot(e.x, e.y, e.z);
          sp = { lat: Math.asin(e.z / rr) * R2D, lon: Math.atan2(e.y, e.x) * R2D, alt: rr - RE };
        }
        if (lk && sp)
          pts.push({
            t: t,
            az: lk.az,
            el: lk.el,
            dist: lk.dist,
            lat: sp.lat,
            lon: sp.lon,
            alt: sp.alt,
          });
      }
      if (pts.length < 2) return null;
      var mg = 1e9;
      pts.forEach(function (x) {
        mg = Math.min(mg, haversine({ lat: obs.lat, lon: obs.lon }, { lat: x.lat, lon: x.lon }));
      });
      return {
        t0: p.t0,
        t1: p.t1,
        tMax: tMax,
        maxEl: mx.el,
        azRise: rise.az,
        azSet: set.az,
        azMax: mx.az,
        distMax: mx.dist,
        sunAlt: sunAlt,
        lit: lit,
        pts: pts,
        minGround: mg,
        dur: p.t1 - p.t0,
        brightness: lit
          ? -1.3 + 5 * Math.log10(Math.max(50, mx.dist) / 1000) + (sunAlt < -6 ? 0 : 2.4)
          : null,
      };
    } catch (e) {
      return null;
    }
  }
  function passVis(p) {
    if (!p.lit) return { cls: 'shadow', txt: 'в тени Земли' };
    if (p.sunAlt < -6) return { cls: 'good', txt: 'отлично виден' };
    if (p.sunAlt < 0) return { cls: 'good', txt: 'виден в сумерках' };
    return { cls: 'day', txt: 'день — не виден' };
  }

  /* ================= ТРАНЗИТЫ ================= */
  function sepObs(rec, obs, date, bodyFn) {
    var se = satEcf(rec, date);
    if (!se) return null;
    var be = bodyFn(date);
    if (!be) return null;
    var s = lookEcf(obs, se),
      b = lookEcf(obs, be);
    return {
      sep:
        Math.acos(
          clamp(
            Math.sin(s.el * D2R) * Math.sin(b.el * D2R) +
              Math.cos(s.el * D2R) * Math.cos(b.el * D2R) * Math.cos((s.az - b.az) * D2R),
            -1,
            1
          )
        ) * R2D,
      sat: s,
      body: b,
      satEcf: se,
      bodyEcf: be,
    };
  }
  function centralAxis(rec, date, bodyFn) {
    var S = satEcf(rec, date);
    if (!S) return null;
    var B = bodyFn(date);
    if (!B) return null;
    var u = norm3({ x: S.x - B.x, y: S.y - B.y, z: S.z - B.z });
    var b = dot3(B, u),
      c = dot3(B, B) - RE * RE,
      disc = b * b - c;
    if (disc < 0) return null;
    var t = -b - Math.sqrt(disc);
    if (t <= 0) return null;
    var P = { x: B.x + u.x * t, y: B.y + u.y * t, z: B.z + u.z * t },
      r = Math.hypot(P.x, P.y, P.z);
    return {
      lat: Math.asin(P.z / r) * R2D,
      lon: Math.atan2(P.y, P.x) * R2D,
      dSat: Math.hypot(S.x - P.x, S.y - P.y, S.z - P.z),
    };
  }
  async function findTransits(sat, obs, startMs, daysMs, kind, onProg) {
    var out = [],
      bodyFn =
        kind === 'moon'
          ? function (d) {
              return moonEcef(d).ecf;
            }
          : function (d) {
              return sunEcef(d);
            };
    var step = 60e3,
      passes = [],
      cur = null,
      t;
    for (t = startMs; t <= startMs + daysMs; t += step) {
      var lk = satLook(sat.satrec, obs, new Date(t));
      if (lk && lk.el > 0) {
        if (!cur) cur = { t0: t };
        cur.t1 = t;
      } else if (cur) {
        passes.push(cur);
        cur = null;
      }
    }
    if (cur) passes.push(cur);
    for (var pi = 0; pi < passes.length; pi++) {
      var pass = passes[pi];
      if (onProg) onProg(pi / passes.length);
      if (!(pi % 3)) await raf();
      var coarse = [],
        cvv = [],
        i;
      for (t = pass.t0 - 10e3; t <= pass.t1 + 10e3; t += 4e3) {
        coarse.push(t);
        cvv.push(sepObs(sat.satrec, obs, new Date(t), bodyFn));
      }
      for (i = 1; i < coarse.length - 1; i++) {
        var a = cvv[i - 1],
          b = cvv[i],
          c = cvv[i + 1];
        if (!a || !b || !c) continue;
        if (!(b.sep < a.sep && b.sep < c.sep)) continue;
        if (b.sep > 12) continue;
        var tMin = golden(
          function (x) {
            var r = sepObs(sat.satrec, obs, new Date(x), bodyFn);
            return r ? r.sep : 99;
          },
          coarse[i - 1],
          coarse[i + 1],
          44
        );
        var m = sepObs(sat.satrec, obs, new Date(tMin), bodyFn);
        if (!m) continue;
        if (m.body.el <= 0 || m.sat.el <= 0) continue;
        var distB = Math.hypot(m.bodyEcf.x, m.bodyEcf.y, m.bodyEcf.z);
        var RbDeg = (kind === 'moon' ? Math.asin(RMOON / distB) : Math.asin(RSUN / distB)) * R2D;
        var satAngDeg = 2 * Math.asin((sat.size || 10) / 2 / Math.max(1, m.sat.dist)) * R2D;
        var lim = RbDeg + satAngDeg / 2;
        var f = function (x) {
          var r = sepObs(sat.satrec, obs, new Date(x), bodyFn);
          return r ? r.sep - lim : 99;
        };
        var tIn = null,
          tOut = null;
        if (f(tMin) < 0) {
          var lo = tMin,
            hi = tMin,
            k;
          for (k = 0; k < 50 && f(lo) < 0; k++) lo -= 15e3;
          for (k = 0; k < 50 && f(hi) < 0; k++) hi += 15e3;
          tIn = bisect(f, lo, tMin, 46);
          tOut = bisect(
            function (x) {
              return -f(x);
            },
            tMin,
            hi,
            46
          );
        } else if (m.sep > lim + 0.08) continue;
        var axis = centralAxis(sat.satrec, new Date(tMin), bodyFn);
        var b0 = m.sep * 3600,
          Rb0 = RbDeg * 3600,
          PA = null;
        if (tIn != null) {
          var e1 = sepObs(sat.satrec, obs, new Date(tIn), bodyFn);
          if (e1) {
            var dN = e1.sat.el - e1.body.el,
              dE = ((e1.sat.az - e1.body.az + 540) % 360) - 180;
            PA = rev(Math.atan2(dE * Math.cos(e1.body.el * D2R), dN) * R2D);
          }
        }
        var type =
          tIn == null
            ? 'промах'
            : b0 < Rb0 * 0.35
              ? 'полный'
              : b0 < Rb0 * 0.85
                ? 'частный'
                : 'касание';
        var quality =
          (m.body.el > 20 ? 2 : m.body.el > 8 ? 1 : 0) +
          (m.sat.el > 25 ? 2 : m.sat.el > 10 ? 1 : 0) +
          (m.lit ? 2 : 0) +
          (type === 'полный' ? 2 : type === 'частный' ? 1 : 0);
        var ph = null;
        if (kind === 'moon') {
          try {
            ph = moonPhase(new Date(tMin)).illum;
          } catch (e) {}
        }
        out.push({
          kind: kind,
          satKey: sat.key,
          satName: sat.name,
          color: sat.color,
          rec: sat.satrec,
          size: sat.size || 10,
          tMin: tMin,
          tIn: tIn,
          tOut: tOut,
          dur: tIn != null ? tOut - tIn : null,
          minSep: b0,
          Rbody: Rb0,
          satAng: satAngDeg * 3600,
          satEl: m.sat.el,
          satAz: m.sat.az,
          bodyEl: m.body.el,
          bodyAz: m.body.az,
          PA: PA,
          lit: m.lit,
          phase: ph,
          axis: axis,
          halfWidthKm: axis ? lim * D2R * axis.dSat : 0,
          offKm: axis
            ? haversine({ lat: obs.lat, lon: obs.lon }, { lat: axis.lat, lon: axis.lon })
            : null,
          type: type,
          quality: quality,
          distSat: m.sat.dist,
          eph: 'SGP4',
        });
      }
    }
    return out.sort(function (a, b) {
      return a.tMin - b.tMin;
    });
  }
  function transitScene(tr) {
    var obs = { lat: STATE.obs.lat, lon: STATE.obs.lon };
    var tracks = [],
      circles = [],
      markers = [],
      pts = [],
      t,
      s;
    for (t = tr.tMin - 90 * 60e3; t <= tr.tMin + 90 * 60e3; t += 20e3) {
      s = subPoint(tr.rec, new Date(t));
      if (s) pts.push([s.lat, s.lon]);
    }
    tracks.push({ pts: pts, color: tr.color, width: 2.2, opacity: 0.75 });
    var sub = subPoint(tr.rec, new Date(tr.tMin));
    if (sub) {
      var ang = Math.acos(clamp(RE / (RE + sub.alt), -1, 1)) * R2D;
      circles.push({
        lat: sub.lat,
        lon: sub.lon,
        rKm: ang * 111.195,
        color: tr.color,
        dash: [4, 7],
        fill: 'rgba(56,232,255,.05)',
        title: 'Зона видимости станции',
      });
      markers.push({
        lat: sub.lat,
        lon: sub.lon,
        cls: 'mk-sat',
        color: tr.color,
        html:
          '<div class="mk-sat" style="--c:' +
          tr.color +
          '"><span class="ring"></span><span class="wings"></span><span class="core"></span></div>',
        title: tr.satName,
      });
    }
    if (tr.axis) {
      markers.push({
        lat: tr.axis.lat,
        lon: tr.axis.lon,
        cls: 'mk-axis',
        html: '',
        title: 'Ось полосы центрального транзита',
      });
      circles.push({
        lat: tr.axis.lat,
        lon: tr.axis.lon,
        rKm: Math.max(tr.halfWidthKm, 1.5),
        color: '#ffb347',
        dash: [],
        fill: 'rgba(255,179,71,.4)',
        width: 1.6,
        title: 'Полоса полного транзита',
      });
      if (Math.abs(obs.lon - tr.axis.lon) < 170)
        tracks.push({
          pts: [
            [obs.lat, obs.lon],
            [tr.axis.lat, tr.axis.lon],
          ],
          color: '#ffb347',
          width: 1.2,
          dash: [3, 6],
          opacity: 0.8,
        });
    }
    markers.push({
      lat: obs.lat,
      lon: obs.lon,
      cls: 'mk-obs',
      html: '<div class="mk-obs"><i></i></div>',
      title: 'Пункт наблюдения',
    });
    circles.push({
      lat: obs.lat,
      lon: obs.lon,
      rKm: STATE.radius,
      color: '#38e8ff',
      dash: [6, 7],
      fill: 'rgba(56,232,255,.04)',
      title: 'Радиус ' + STATE.radius + ' км',
    });
    bumpRev();
    return {
      tracks: tracks,
      circles: circles,
      markers: markers,
      night: nightInfo(new Date(tr.tMin)),
      rev: scene.rev,
    };
  }
  function renderTransitMap() {
    if (CU.tr) drawTransitMap(CU.tr);
  }
  function drawTransitMap(tr) {
    if (!TVEC) TMAP.init();
    TMAP.setScene(transitScene(tr));
    var all = [],
      t,
      s;
    for (t = tr.tMin - 90 * 60e3; t <= tr.tMin + 90 * 60e3; t += 60e3) {
      s = subPoint(tr.rec, new Date(t));
      if (s) all.push([s.lat, s.lon]);
    }
    all.push([STATE.obs.lat, STATE.obs.lon]);
    if (tr.axis) all.push([tr.axis.lat, tr.axis.lon]);
    TMAP.fit(all);
  }

  /* ---------- анимация транзита ---------- */
  var cu = $('#closeup'),
    cuctx = cu ? cu.getContext('2d') : null;
  var cuCurve = $('#cuCurve'),
    cuc = cuCurve ? cuCurve.getContext('2d') : null;
  var CU = { tr: null, t0: 0, t1: 0, tt: 0, playing: true, last: 0, speed: 1, running: false };
  onAll('#cuSpeed .chip', 'click', function (e) {
    var c = e.currentTarget;
    $$('#cuSpeed .chip').forEach(function (x) {
      x.classList.remove('on');
    });
    c.classList.add('on');
    CU.speed = +c.dataset.cs;
    STATE.cuSpeed = CU.speed;
  });
  on('#cuPlay', 'click', function () {
    CU.playing = !CU.playing;
    $('#cuPlay').textContent = CU.playing ? '⏸' : '▶';
  });
  var cuDrag = false;
  on('#cuScrub', 'pointerdown', function () {
    cuDrag = true;
  });
  window.addEventListener('pointerup', function () {
    cuDrag = false;
  });
  on('#cuScrub', 'input', function (e) {
    if (!CU.tr) return;
    CU.tt = CU.t0 + (+e.target.value / 10000) * (CU.t1 - CU.t0);
    CU.playing = false;
    $('#cuPlay').textContent = '▶';
  });
  function setTransit(tr) {
    CU.tr = tr;
    var pad = tr.tIn != null && tr.dur ? Math.max(1500, tr.dur * 1.8) : 20000;
    CU.t0 = (tr.tIn != null ? tr.tIn : tr.tMin) - pad;
    CU.t1 = (tr.tOut != null ? tr.tOut : tr.tMin) + pad;
    CU.tt = CU.t0;
    CU.playing = true;
    $('#cuPlay').textContent = '⏸';
    drawTransitMap(tr);
    if (!CU.running) cuLoop();
  }
  function satOffset(tr, t) {
    var isMoon = tr.kind === 'moon';
    var bodyFn = isMoon
      ? function (d) {
          return moonEcef(d).ecf;
        }
      : function (d) {
          return sunEcef(d);
        };
    var bd = bodyFn(new Date(t)),
      bl = lookEcf(STATE.obs, bd);
    var sp = sepObs(tr.rec, STATE.obs, new Date(t), bodyFn);
    if (!sp) return null;
    var dAz = ((sp.sat.az - bl.az + 540) % 360) - 180,
      dEl = sp.sat.el - bl.el;
    return {
      dx: dAz * Math.cos(bl.el * D2R) * 3600,
      dy: -dEl * 3600,
      sep: sp.sep * 3600,
      bl: bl,
      lit: isSunlit(sp.satEcf, sunEcef(new Date(t))),
    };
  }
  function cuLoop() {
    CU.running = true;
    CU.last = performance.now();
    function tick(now) {
      if (!CU.running) return;
      var dt = Math.min(120, now - CU.last);
      CU.last = now;
      if (CU.playing && CU.tr) {
        CU.tt += dt * CU.speed;
        if (CU.tt > CU.t1) CU.tt = CU.t0;
      }
      var tp = $('#tp-transit');
      if (!tp || !tp.classList.contains('on')) {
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
    if (!cuctx) return;
    try {
      var wh = fitCanvas(cu),
        w = wh.w,
        h = wh.h;
      if (w < 20) return;
      var cx = w / 2,
        cy = h / 2,
        R = Math.min(w, h) / 2 - 30;
      var tr = CU.tr;
      cuctx.clearRect(0, 0, w, h);
      if (!tr) {
        cuctx.strokeStyle = 'rgba(140,190,255,.18)';
        cuctx.beginPath();
        cuctx.arc(cx, cy, R, 0, 7);
        cuctx.stroke();
        cuctx.fillStyle = 'rgba(150,175,215,.5)';
        cuctx.font = '12px "JetBrains Mono"';
        cuctx.textAlign = 'center';
        cuctx.fillText('выберите транзит из списка', cx, cy);
        return;
      }
      var t = clamp(CU.tt, CU.t0, CU.t1),
        date = new Date(t),
        isMoon = tr.kind === 'moon',
        scale = R / tr.Rbody,
        i;
      var path = [],
        N = 64;
      for (i = 0; i <= N; i++) {
        var tt2 = CU.t0 + ((CU.t1 - CU.t0) * i) / N,
          o = satOffset(tr, tt2);
        if (o) path.push([cx + o.dx * scale, cy + o.dy * scale]);
      }
      cuctx.setLineDash([4, 4]);
      cuctx.strokeStyle = 'rgba(255,255,255,.33)';
      cuctx.lineWidth = 1.2;
      cuctx.beginPath();
      path.forEach(function (p, k) {
        k ? cuctx.lineTo(p[0], p[1]) : cuctx.moveTo(p[0], p[1]);
      });
      cuctx.stroke();
      cuctx.setLineDash([]);
      if (isMoon) drawMoonDisc(cuctx, cx, cy, R, moonView(date, STATE.obs), true);
      else {
        var gs = cuctx.createRadialGradient(cx, cy, R * 0.2, cx, cy, R * 1.7);
        gs.addColorStop(0, 'rgba(255,248,225,1)');
        gs.addColorStop(0.38, 'rgba(255,206,110,.95)');
        gs.addColorStop(0.44, 'rgba(255,150,50,.45)');
        gs.addColorStop(1, 'rgba(255,140,30,0)');
        cuctx.fillStyle = gs;
        cuctx.beginPath();
        cuctx.arc(cx, cy, R * 1.7, 0, 7);
        cuctx.fill();
        var gt = cuctx.createRadialGradient(cx - R * 0.2, cy - R * 0.2, R * 0.1, cx, cy, R);
        gt.addColorStop(0, '#fffdf2');
        gt.addColorStop(0.7, '#ffe9b0');
        gt.addColorStop(1, '#ffc861');
        cuctx.fillStyle = gt;
        cuctx.beginPath();
        cuctx.arc(cx, cy, R, 0, 7);
        cuctx.fill();
        cuctx.save();
        cuctx.beginPath();
        cuctx.arc(cx, cy, R, 0, 7);
        cuctx.clip();
        cuctx.fillStyle = 'rgba(255,150,40,.12)';
        for (i = 0; i < 7; i++) {
          cuctx.beginPath();
          cuctx.ellipse(
            cx + Math.sin(i * 2.3) * 0.5 * R,
            cy + Math.cos(i * 1.7) * 0.5 * R,
            R * 0.28,
            R * 0.16,
            i,
            0,
            7
          );
          cuctx.fill();
        }
        cuctx.restore();
      }
      if (tr.tIn != null) {
        [
          [tr.tIn, 'ВХОД', '#4ade80'],
          [tr.tOut, 'ВЫХОД', '#ff6b6b'],
        ].forEach(function (cn) {
          var o = satOffset(tr, cn[0]);
          if (!o) return;
          var px = cx + o.dx * scale,
            py = cy + o.dy * scale;
          cuctx.strokeStyle = cn[2];
          cuctx.lineWidth = 1.3;
          cuctx.beginPath();
          cuctx.arc(px, py, 7, 0, 7);
          cuctx.stroke();
          cuctx.font = '9px "JetBrains Mono"';
          cuctx.fillStyle = cn[2];
          cuctx.textAlign = 'center';
          cuctx.fillText(cn[1], px, py - 11);
        });
      }
      var off = satOffset(tr, t);
      if (off) {
        var sx = cx + off.dx * scale,
          sy = cy + off.dy * scale;
        var satR = Math.max(2.2, (tr.satAng / 2) * scale),
          ang = 0;
        var o2 = satOffset(tr, t + 150);
        if (o2) ang = Math.atan2(o2.dy - off.dy, o2.dx - off.dx);
        cuctx.save();
        cuctx.translate(sx, sy);
        cuctx.rotate(ang);
        cuctx.shadowColor = tr.color;
        cuctx.shadowBlur = 14;
        cuctx.fillStyle = '#0b1020';
        cuctx.strokeStyle = '#eaf2ff';
        cuctx.lineWidth = 1;
        cuctx.fillRect(-satR * 2.1, -satR * 0.28, satR * 4.2, satR * 0.56);
        cuctx.strokeRect(-satR * 2.1, -satR * 0.28, satR * 4.2, satR * 0.56);
        cuctx.beginPath();
        cuctx.arc(0, 0, Math.max(1.8, satR * 0.75), 0, 7);
        cuctx.fill();
        cuctx.stroke();
        cuctx.shadowBlur = 0;
        cuctx.strokeStyle = 'rgba(160,220,255,.55)';
        cuctx.lineWidth = 0.8;
        for (i = -2; i <= 2; i++) {
          cuctx.beginPath();
          cuctx.moveTo(i * satR * 0.8, -satR * 0.28);
          cuctx.lineTo(i * satR * 0.8, satR * 0.28);
          cuctx.stroke();
        }
        cuctx.restore();
        if (Math.hypot(off.dx, off.dy) > tr.Rbody) {
          var nn = Math.max(1, Math.hypot(off.dx, off.dy));
          cuctx.strokeStyle = 'rgba(255,255,255,.3)';
          cuctx.setLineDash([2, 4]);
          cuctx.beginPath();
          cuctx.moveTo(sx, sy);
          cuctx.lineTo(sx - (off.dx / nn) * R * 1.15, sy - (off.dy / nn) * R * 1.15);
          cuctx.stroke();
          cuctx.setLineDash([]);
        }
      }
      cuctx.font = '10px "JetBrains Mono"';
      cuctx.textAlign = 'left';
      cuctx.fillStyle = 'rgba(210,225,250,.85)';
      cuctx.fillText(tms(t), 12, h - 12);
      cuctx.textAlign = 'right';
      cuctx.fillText('1 px = ' + (1 / scale).toFixed(2) + '″', w - 12, h - 12);
      cuctx.textAlign = 'center';
      cuctx.fillStyle = off && off.sep <= tr.Rbody ? '#4ade80' : '#94a6c6';
      cuctx.fillText(
        off
          ? 'Δ = ' + off.sep.toFixed(1) + '″ · ' + (off.sep <= tr.Rbody ? 'НА ДИСКЕ' : 'вне диска')
          : '',
        cx,
        20
      );
      cuctx.strokeStyle = 'rgba(150,180,220,.4)';
      cuctx.fillStyle = 'rgba(150,180,220,.6)';
      cuctx.lineWidth = 1;
      cuctx.beginPath();
      cuctx.moveTo(cx, cy - R - 14);
      cuctx.lineTo(cx, cy - R - 5);
      cuctx.stroke();
      cuctx.font = '9px "JetBrains Mono"';
      cuctx.fillText('зенит', cx, cy - R - 18);
      if (!cuDrag && $('#cuScrub'))
        $('#cuScrub').value = Math.round(((t - CU.t0) / (CU.t1 - CU.t0 || 1)) * 10000);
      if ($('#cuTime')) $('#cuTime').textContent = tms(t).substring(0, 12);
    } catch (e) {
      console.warn('closeup', e);
    }
  }
  function drawCurve() {
    if (!cuc) return;
    try {
      var wh = fitCanvas(cuCurve),
        w = wh.w,
        h = wh.h;
      if (w < 20) return;
      var tr = CU.tr;
      cuc.clearRect(0, 0, w, h);
      cuc.strokeStyle = 'rgba(120,175,255,.15)';
      cuc.lineWidth = 1;
      cuc.beginPath();
      cuc.moveTo(0, h - 16);
      cuc.lineTo(w, h - 16);
      cuc.stroke();
      cuc.font = '9px "JetBrains Mono"';
      cuc.fillStyle = 'rgba(150,175,215,.6)';
      cuc.textAlign = 'left';
      cuc.fillText('кривая блеска (условно, усиление 50×)', 6, 12);
      if (!tr) return;
      var N = 120,
        i,
        dip = [];
      for (i = 0; i <= N; i++) {
        var t = CU.t0 + ((CU.t1 - CU.t0) * i) / N,
          o = satOffset(tr, t),
          v = 0;
        if (o) {
          var dd = Math.hypot(o.dx, o.dy),
            rr = tr.satAng / 2;
          if (dd < tr.Rbody + rr) {
            var ov = Math.max(0, Math.min(1, (tr.Rbody + rr - dd) / (2 * rr || 1)));
            v = (ov * (rr * rr)) / (tr.Rbody * tr.Rbody);
          }
        }
        dip.push(v);
      }
      cuc.strokeStyle = '#38e8ff';
      cuc.lineWidth = 1.5;
      cuc.beginPath();
      dip.forEach(function (v, k) {
        var x = (k / N) * w,
          y = h - 18 - clamp(v * 50 * 60, 0, h - 26);
        k ? cuc.lineTo(x, y) : cuc.moveTo(x, y);
      });
      cuc.stroke();
      var tc = ((clamp(CU.tt, CU.t0, CU.t1) - CU.t0) / (CU.t1 - CU.t0 || 1)) * w;
      cuc.strokeStyle = '#ffb347';
      cuc.lineWidth = 1.2;
      cuc.beginPath();
      cuc.moveTo(tc, 4);
      cuc.lineTo(tc, h - 16);
      cuc.stroke();
    } catch (e) {}
  }

  /* ================= UI ================= */
  function renderSatList() {
    var el = $('#satList');
    if (!el) return;
    el.innerHTML = Object.keys(SATS)
      .map(function (k) {
        var s = SATS[k];
        var n = isSel(s.key) ? ' on' : '',
          ch = s.children ? s.children.length : 0;
        var stTxt = ch
          ? ch + ' obj ' + (s.src === 'CelesTrak' ? '✓' : 'демо')
          : s.src === 'CelesTrak'
            ? 'TLE ✓'
            : 'демо';
        return (
          '<div class="sat' +
          n +
          '" data-k="' +
          s.key +
          '" style="--c:' +
          s.color +
          '"><span class="box"></span>' +
          '<span class="nm"><b>' +
          s.name +
          '</b><i>' +
          s.full +
          '</i></span>' +
          '<span class="st ' +
          (s.src === 'CelesTrak' ? 'ok' : 'no') +
          '">' +
          stTxt +
          '</span></div>'
        );
      })
      .join('');
    var lg = $('#legendList');
    if (lg)
      lg.innerHTML = Object.keys(SATS)
        .map(function (k) {
          return SATS[k];
        })
        .filter(function (s) {
          return isSel(s.key);
        })
        .map(function (s) {
          return '<div class="li"><i style="background:' + s.color + '"></i>' + s.name + '</div>';
        })
        .join('');
  }
  on('#satList', 'click', function (e) {
    var s = e.target.closest('.sat');
    if (!s) return;
    var k = s.dataset.k;
    if (isSel(k)) delete STATE.selected[k];
    else STATE.selected[k] = 1;
    renderSatList();
    recompute();
  });
  on('#allBtn', 'click', function () {
    var all = Object.keys(SATS);
    if (selKeys().length >= all.length) STATE.selected = { iss: 1 };
    else
      all.forEach(function (k) {
        STATE.selected[k] = 1;
      });
    renderSatList();
    recompute();
  });
  on('#reloadBtn', 'click', function () {
    toast('Обновление элементов орбит…');
    fetchLiveTLE()
      .then(function (ok) {
        toast(
          ok ? 'TLE обновлены с CelesTrak' : 'CelesTrak не ответил — остались демо-элементы',
          ok ? 'ok' : 'err'
        );
        return recompute();
      })
      .then(function () {
        return loadGroups();
      })
      .catch(function (e) {
        toast('Ошибка обновления: ' + ((e && e.message) || e), 'err');
      });
  });
  on('#elChips', 'click', function (e) {
    var c = e.target.closest('.chip');
    if (!c) return;
    $$('#elChips .chip').forEach(function (x) {
      x.classList.remove('on');
    });
    c.classList.add('on');
    STATE.minEl = +c.dataset.el;
    recompute();
  });
  on('#horChips', 'click', function (e) {
    var c = e.target.closest('.chip');
    if (!c) return;
    $$('#horChips .chip').forEach(function (x) {
      x.classList.remove('on');
    });
    c.classList.add('on');
    STATE.hours = +c.dataset.h;
    recompute();
  });
  on('#radius', 'input', function (e) {
    STATE.radius = +e.target.value;
    $('#radiusVal').textContent = STATE.radius + ' км';
    renderScene();
    renderTransitMap();
  });
  ['lat', 'lon', 'alt'].forEach(function (id) {
    on('#' + id, 'change', function () {
      syncObs();
      renderScene();
      MAP.view(STATE.obs.lat, STATE.obs.lon);
      recompute();
    });
  });
  on('#geoBtn', 'click', function () {
    if (!navigator.geolocation) return toast('Геолокация недоступна', 'err');
    toast('Определяем координаты…');
    navigator.geolocation.getCurrentPosition(
      function (p) {
        $('#lat').value = p.coords.latitude.toFixed(5);
        $('#lon').value = p.coords.longitude.toFixed(5);
        if (p.coords.altitude) $('#alt').value = Math.round(p.coords.altitude);
        syncObs();
        MAP.view(STATE.obs.lat, STATE.obs.lon, 5);
        renderScene();
        recompute();
        toast('Точка наблюдения обновлена', 'ok');
      },
      function () {
        toast('Не удалось получить координаты', 'err');
      },
      { timeout: 9000 }
    );
  });
  var picking = false;
  on('#pickBtn', 'click', function () {
    picking = !picking;
    $('#pickBtn').style.borderColor = picking ? 'var(--cy)' : '';
    toast(picking ? 'Кликните по карте, чтобы задать точку' : 'Выбор точки выключен');
  });
  function onMapClick(p) {
    if (!picking || !p) return;
    $('#lat').value = p.lat.toFixed(5);
    $('#lon').value = p.lon.toFixed(5);
    syncObs();
    renderScene();
    recompute();
    toast('Точка: ' + p.lat.toFixed(4) + '°, ' + p.lon.toFixed(4) + '°', 'ok');
  }
  on('#engChips', 'click', function (e) {
    var c = e.target.closest('.chip');
    if (!c) return;
    if (c.dataset.eng === MAP.engine) return;
    if (c.dataset.eng === 'ymaps') MAP.toYm(true);
    else MAP.toVec();
  });
  on('#trEngChips', 'click', function (e) {
    var c = e.target.closest('.chip');
    if (!c) return;
    if (c.dataset.eng === MAP.engine) return;
    if (c.dataset.eng === 'ymaps') MAP.toYm(true);
    else MAP.toVec();
  });
  on('#ymApply', 'click', function () {
    var k = $('#ymKey').value.trim();
    try {
      localStorage.setItem('orbita_ymkey', k);
    } catch (e) {}
    MAP.toYm(true);
  });
  on('#ymDark', 'click', function () {
    YMDARK = !YMDARK;
    if (YMAIN) YMAIN.applyDark();
    if (TYM) TYM.applyDark();
    $('#ymDark').style.opacity = YMDARK ? 1 : 0.45;
  });
  on('#zin', 'click', function () {
    MAP.zoomBy(1);
  });
  on('#zout', 'click', function () {
    MAP.zoomBy(-1);
  });
  on('#zhome', 'click', function () {
    MAP.view(STATE.obs.lat, STATE.obs.lon, MAP.engine === 'ymaps' ? 5 : 3.8);
  });
  on('#zworld', 'click', function () {
    MAP.view(20, 10, MAP.engine === 'ymaps' ? 2 : 2);
  });
  on('#calcBtn', 'click', function () {
    recompute();
  });
  on('#burger', 'click', function () {
    $('#sidebar').classList.toggle('open');
  });
  onAll('.tab', 'click', function (e) {
    switchTab(e.currentTarget.dataset.tab);
  });
  function switchTab(name) {
    $$('.tab').forEach(function (x) {
      x.classList.toggle('on', x.dataset.tab === name);
    });
    $$('.tp').forEach(function (x) {
      x.classList.toggle('on', x.id === 'tp-' + name);
    });
    if (name === 'map')
      setTimeout(function () {
        MAP.invalidate();
      }, 90);
    if (name === 'sky') setTimeout(drawSky, 60);
    if (name === 'transit') {
      setTimeout(function () {
        try {
          if (!TVEC) TMAP.init();
          if (MAP.engine === 'ymaps' && TYM) {
            TYM.init([STATE.obs.lat, STATE.obs.lon], 3);
            TYM.invalidate();
          }
          if (TVEC) TVEC.resize();
          if (CU.tr) TMAP.setScene(transitScene(CU.tr));
          else TMAP.draw();
        } catch (e) {
          console.warn('transit map', e);
        }
      }, 100);
      if (!CU.running) cuLoop();
    }
  }
  on('#filterChips', 'click', function (e) {
    var c = e.target.closest('.chip');
    if (!c) return;
    $$('#filterChips .chip').forEach(function (x) {
      x.classList.remove('on');
    });
    c.classList.add('on');
    STATE.filter = c.dataset.f;
    renderPasses();
  });
  on('#presets', 'click', function (e) {
    var c = e.target.closest('.chip');
    if (!c) return;
    $$('#presets .chip').forEach(function (x) {
      x.classList.remove('on');
    });
    c.classList.add('on');
    var p = PRESETS[+c.dataset.i];
    $('#lat').value = p[1];
    $('#lon').value = p[2];
    syncObs();
    MAP.view(STATE.obs.lat, STATE.obs.lon, 4);
    renderScene();
    recompute();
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
      title: 'Радиус ' + STATE.radius + ' км',
    });
    scene.markers.push({
      lat: STATE.obs.lat,
      lon: STATE.obs.lon,
      cls: 'mk-obs',
      html: '<div class="mk-obs"><i></i></div>',
      title: 'Пункт наблюдения',
    });
    if (STATE.activePass) addPassToScene(STATE.activePass);
    bumpRev();
    renderTelem();
    MAP.render();
  }
  function addPassToScene(p) {
    var o = { lat: STATE.obs.lat, lon: STATE.obs.lon };
    var inside = p.pts.filter(function (x) {
      return haversine(o, { lat: x.lat, lon: x.lon }) <= STATE.radius;
    });
    scene.tracks.push({
      pts: p.pts.map(function (x) {
        return [x.lat, x.lon];
      }),
      color: p.color,
      width: 2,
      opacity: 0.3,
      dash: [3, 6],
    });
    if (inside.length > 1)
      scene.tracks.push({
        pts: inside.map(function (x) {
          return [x.lat, x.lon];
        }),
        color: p.color,
        width: 4,
        opacity: 0.95,
      });
    var full = [],
      t,
      s;
    for (t = p.tMax - 45 * 60e3; t <= p.tMax + 45 * 60e3; t += 30e3) {
      s = subPoint(p.rec, new Date(t));
      if (s) full.push([s.lat, s.lon]);
    }
    splitTrack(full).forEach(function (seg) {
      scene.tracks.push({ pts: seg, color: p.color, width: 1.3, opacity: 0.4 });
    });
    var A = p.pts[0],
      Z = p.pts[p.pts.length - 1],
      M = p.pts[0];
    p.pts.forEach(function (x) {
      if (x.el > M.el) M = x;
    });
    scene.markers.push({
      lat: A.lat,
      lon: A.lon,
      cls: 'mk-dot',
      html:
        '<div class="mk-dot" style="background:#4ade80"></div><div class="mk-lbl">A ' +
        ru.ts.format(new Date(p.t0)) +
        '</div>',
      title: 'Восход',
    });
    scene.markers.push({
      lat: Z.lat,
      lon: Z.lon,
      cls: 'mk-dot',
      html:
        '<div class="mk-dot" style="background:#ff6b6b"></div><div class="mk-lbl">Z ' +
        ru.ts.format(new Date(p.t1)) +
        '</div>',
      title: 'Заход',
    });
    scene.markers.push({
      lat: M.lat,
      lon: M.lon,
      cls: 'mk-dot',
      html:
        '<div class="mk-dot" style="background:#ffb347"></div><div class="mk-lbl">МАКС ' +
        M.el.toFixed(1) +
        '°</div>',
      title: 'Максимум',
    });
    var sp = subPoint(p.rec, new Date(p.tMax));
    if (sp) {
      var ang = Math.acos(clamp(RE / (RE + sp.alt), -1, 1)) * R2D;
      scene.circles.push({
        lat: sp.lat,
        lon: sp.lon,
        rKm: ang * 111.195,
        color: p.color,
        dash: [2, 6],
        fill: 'rgba(255,255,255,.03)',
        width: 1,
        title: 'Зона видимости',
      });
    }
  }
  function miniSky(p) {
    var R = 23,
      cx = 27,
      cy = 27;
    var pts = p.sky
      .filter(function (_, i) {
        return i % 3 === 0;
      })
      .map(function (q) {
        var r = (R * (90 - q.el)) / 90,
          a = (q.az - 90) * D2R;
        return (cx + r * Math.cos(a)).toFixed(1) + ',' + (cy + r * Math.sin(a)).toFixed(1);
      })
      .join(' ');
    return (
      '<svg class="mini" width="54" height="54" viewBox="0 0 54 54">' +
      '<circle cx="27" cy="27" r="' +
      R +
      '" fill="none" stroke="rgba(140,190,255,.2)"/>' +
      '<circle cx="27" cy="27" r="' +
      R / 2 +
      '" fill="none" stroke="rgba(140,190,255,.1)"/>' +
      '<path d="M27 ' +
      (27 - R) +
      'v' +
      R +
      'M' +
      (27 - R) +
      ' 27h' +
      R +
      '" stroke="rgba(140,190,255,.1)"/>' +
      '<polyline points="' +
      pts +
      '" fill="none" stroke="' +
      p.color +
      '" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>'
    );
  }
  function renderPasses() {
    var list = $('#passList');
    if (!list) return;
    var ps = STATE.passes.slice();
    if (STATE.filter === 'visible')
      ps = ps.filter(function (p) {
        return passVis(p).cls === 'good';
      });
    if (STATE.filter === 'radius')
      ps = ps.filter(function (p) {
        return p.minGround <= STATE.radius;
      });
    if (STATE.filter === 'high')
      ps = ps.filter(function (p) {
        return p.maxEl > 30;
      });
    if ($('#passCnt')) $('#passCnt').textContent = ps.length;
    if (!ps.length) {
      list.innerHTML =
        '<div class="empty"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="12" cy="12" r="9"/><path d="M3 12c4-6 14-6 18 0"/></svg>Пролётов не найдено.<br>Увеличьте горизонт прогноза или снизьте минимальную высоту.</div>';
      return;
    }
    var groups = {},
      order = [];
    ps.forEach(function (p) {
      var k = new Date(p.t0).toLocaleDateString('ru-RU');
      if (!groups[k]) {
        groups[k] = [];
        order.push(k);
      }
      groups[k].push(p);
    });
    list.innerHTML = order
      .map(function (k) {
        var arr = groups[k];
        return (
          '<div class="daygroup"><h5>' +
          ru.dw.format(new Date(arr[0].t0)) +
          '</h5><div class="passes">' +
          arr
            .map(function (p) {
              var v = passVis(p),
                inR = p.minGround <= STATE.radius;
              return (
                '<div class="pcard' +
                (inR ? '' : ' dim') +
                '" data-id="' +
                p.id +
                '" style="--c:' +
                p.color +
                '"><div>' +
                '<div class="top"><span class="nm">' +
                p.name +
                '</span><span class="badge ' +
                v.cls +
                '">' +
                v.txt +
                '</span>' +
                (inR
                  ? ''
                  : '<span class="badge">вне радиуса · ' + Math.round(p.minGround) + ' км</span>') +
                (p.brightness != null
                  ? '<span class="badge">' + p.brightness.toFixed(1) + 'm</span>'
                  : '') +
                '</div>' +
                '<div class="prow"><span>🕑 <b>' +
                ru.ts.format(new Date(p.t0)) +
                '</b> → <b>' +
                ru.t.format(new Date(p.t1)) +
                '</b></span>' +
                '<span>⏱ <b>' +
                hhmmss(p.dur) +
                '</b></span></div>' +
                '<div class="prow" style="margin-top:5px"><span>↑ макс <b>' +
                p.maxEl.toFixed(1) +
                '°</b></span>' +
                '<span>путь <b>' +
                azName(p.azRise) +
                ' ' +
                p.azRise.toFixed(0) +
                '° → ' +
                azName(p.azSet) +
                ' ' +
                p.azSet.toFixed(0) +
                '°</b></span>' +
                '<span>R <b>' +
                Math.round(p.distMax) +
                ' км</b></span></div>' +
                '<div class="elbar"><i style="width:' +
                clamp((p.maxEl / 90) * 100, 2, 100) +
                '%"></i></div></div>' +
                miniSky(p) +
                '</div>'
              );
            })
            .join('') +
          '</div></div>'
        );
      })
      .join('');
    list.querySelectorAll('.pcard').forEach(function (c) {
      c.onclick = function () {
        var p = null;
        STATE.passes.forEach(function (x) {
          if (x.id === c.dataset.id) p = x;
        });
        if (!p) return;
        setActivePass(p);
        switchTab('map');
      };
    });
  }
  function setActivePass(p) {
    STATE.activePass = p;
    STATE.skyT = p.t0;
    STATE.playing = false;
    STATE.followLive = false;
    setPlayUI();
    if ($('#liveBtn')) $('#liveBtn').style.borderColor = '';
    renderScene();
    var all = p.pts.map(function (x) {
      return [x.lat, x.lon];
    });
    all.push([STATE.obs.lat, STATE.obs.lon]);
    MAP.fit(all);
    if ($('#skyTitle')) $('#skyTitle').textContent = p.name.toUpperCase() + ' · ТРАЕКТОРИЯ';
    if ($('#skySub'))
      $('#skySub').textContent =
        ru.full.format(new Date(p.t0)) + ' · макс ' + p.maxEl.toFixed(1) + '° · ' + hhmmss(p.dur);
    var v = passVis(p),
      info = $('#skyInfo');
    function kv(a, b, c) {
      return (
        '<div class="kv"><span>' +
        a +
        '</span><b' +
        (c ? ' style="color:' + c + '"' : '') +
        '>' +
        b +
        '</b></div>'
      );
    }
    if (info)
      info.innerHTML =
        kv('Начало', ru.ts.format(new Date(p.t0))) +
        kv('Максимум', tms(p.tMax)) +
        kv('Конец', ru.ts.format(new Date(p.t1))) +
        kv('Длительность', hhmmss(p.dur)) +
        kv('Макс. высота', p.maxEl.toFixed(2) + '°', 'var(--am)') +
        kv('Азимут восхода', p.azRise.toFixed(1) + '° ' + azName(p.azRise)) +
        kv('Азимут максимума', p.azMax.toFixed(1) + '° ' + azName(p.azMax)) +
        kv('Азимут захода', p.azSet.toFixed(1) + '° ' + azName(p.azSet)) +
        kv('Дистанция (макс.)', Math.round(p.distMax) + ' км') +
        kv('Мин. удаление трассы', Math.round(p.minGround) + ' км') +
        kv('Освещён Солнцем', p.lit ? 'да' : 'нет', p.lit ? 'var(--gr)' : 'var(--tx3)') +
        kv('Солнце у наблюдателя', p.sunAlt.toFixed(1) + '°') +
        kv('Видимость', v.txt) +
        (p.brightness != null ? kv('Оценка блеска', '≈ ' + p.brightness.toFixed(1) + 'm') : '') +
        kv('Эфемерида', 'SGP4') +
        '<button class="btn sm wide" id="skyGo" style="margin-top:4px">Открыть на небе</button>';
    on('#skyGo', 'click', function () {
      switchTab('sky');
    });
    drawSky();
  }
  function renderTelem() {
    var el = $('#telem');
    if (!el) return;
    var keys = selKeys(),
      sat = SATS[STATE.liveSat];
    if (!sat || !isSel(STATE.liveSat)) sat = SATS[keys[0]];
    if (!sat || !sat.satrec) {
      el.innerHTML = '<div class="empty" style="padding:18px 6px">Выберите объекты слева</div>';
      return;
    }
    try {
      var now = new Date();
      var lk = look(sat.satrec, STATE.obs, now),
        sp = subPoint(sat.satrec, now);
      var sun = sunEcef(now),
        satKm = satEcf(sat.satrec, now);
      var lit = isSunlit(satKm, sun),
        sunAlt = lookEcf(STATE.obs, sun).el;
      var next = null;
      STATE.passes.forEach(function (p) {
        if (!next && p.satKey === sat.key && p.t0 > Date.now()) next = p;
      });
      function cell(a, b, c) {
        return (
          '<div class="tcell"><span>' +
          a +
          '</span><b' +
          (c ? ' class="' + c + '"' : '') +
          '>' +
          b +
          '</b></div>'
        );
      }
      el.innerHTML =
        '<div class="hd"><span class="swatch" style="background:' +
        sat.color +
        ';color:' +
        sat.color +
        '"></span><b>' +
        sat.name +
        '</b>' +
        '<span class="badge" style="margin-left:auto">SGP4</span></div><div class="tgrid">' +
        cell('Азимут', lk ? lk.az.toFixed(2) + '°' : '—', lk && lk.el > 0 ? 'hi' : '') +
        cell('Высота', lk ? lk.el.toFixed(2) + '°' : '—', lk && lk.el > 0 ? 'hi' : '') +
        cell('Дистанция', lk ? Math.round(lk.dist) + ' км' : '—') +
        cell('Высота орбиты', sp ? Math.round(sp.alt) + ' км' : '—') +
        cell('Подспутн. точка', sp ? sp.lat.toFixed(2) + '° ' + sp.lon.toFixed(2) + '°' : '—') +
        cell('Освещён', lit ? 'да' : 'в тени') +
        '</div><div class="nextpass">' +
        (lk && lk.el > 0
          ? '<span style="color:var(--gr)">● Сейчас над горизонтом</span> · Солнце ' +
            sunAlt.toFixed(1) +
            '°'
          : next
            ? 'Следующий пролёт через <b>' +
              hhmmss(next.t0 - Date.now()) +
              '</b><br><span style="font-family:var(--mono);font-size:10.5px">' +
              ru.ts.format(new Date(next.t0)) +
              ' · макс ' +
              next.maxEl.toFixed(0) +
              '° · ' +
              azName(next.azRise) +
              '→' +
              azName(next.azSet) +
              '</span>'
            : 'Солнце ' + sunAlt.toFixed(1) + '° · пролётов в окне нет') +
        '</div><div style="margin-top:10px;display:flex;gap:6px">' +
        '<button class="btn sm" id="followBtn" style="flex:1">' +
        (STATE.follow ? 'Стоп' : 'Следить') +
        '</button>' +
        '<button class="btn sm" id="centerBtn" style="flex:1">На спутник</button></div>';
      on('#followBtn', 'click', function () {
        STATE.follow = !STATE.follow;
        toast(STATE.follow ? 'Карта следует за спутником' : 'Слежение выключено');
      });
      on('#centerBtn', 'click', function () {
        var s = subPoint(sat.satrec, new Date());
        if (s) MAP.view(s.lat, s.lon, MAP.engine === 'ymaps' ? 4 : 3.6);
      });
      STATE.liveSat = sat.key;
      scene.markers = scene.markers.filter(function (m) {
        return !m.live;
      });
      if (sp)
        scene.markers.push({
          lat: sp.lat,
          lon: sp.lon,
          cls: 'mk-sat',
          color: sat.color,
          live: true,
          html:
            '<div class="mk-sat" style="--c:' +
            sat.color +
            '"><span class="ring"></span><span class="wings"></span><span class="core"></span></div><div class="mk-lbl">' +
            sat.name +
            '</div>',
          title: sat.name,
        });
      MAP.render();
    } catch (e) {
      console.warn('telem', e);
    }
  }
  on('#trCalc', 'click', runTransits);
  function runTransits() {
    var sats = [];
    selKeys().forEach(function (k) {
      var s = SATS[k];
      if (!s || !s.satrec) return;
      if (s.station || k === 'hst') sats.push(s);
      if (s.children) sats = sats.concat(s.children.slice(0, 4));
    });
    if (!sats.length) {
      toast('Выберите хотя бы одну станцию', 'err');
      return;
    }
    if (sats.length > 8) {
      sats.length = 8;
      toast('Для скорости считаем первые 8 объектов');
    }
    var days = +$('#trDays').value * 864e5;
    $('#trProgress').style.display = 'block';
    STATE.transits = { moon: [], sun: [] };
    var start = Date.now(),
      cnt = 0,
      tot = sats.length * 2;
    (async function () {
      for (var si = 0; si < sats.length; si++) {
        var s = sats[si],
          bodies = ['moon', 'sun'];
        for (var bi = 0; bi < 2; bi++) {
          var body = bodies[bi];
          $('#trStatus').textContent =
            s.name +
            ' · ' +
            (body === 'moon' ? 'Луна' : 'Солнце') +
            ' · ' +
            (cnt + 1) +
            '/' +
            tot +
            ' · ' +
            $('#trDays').value +
            ' сут · SGP4';
          try {
            var r = await findTransits(s, STATE.obs, start, days, body, function (f) {
              $('#trBar').style.width = (((cnt + f) / tot) * 100).toFixed(1) + '%';
            });
            STATE.transits[body] = STATE.transits[body].concat(r);
          } catch (e) {
            console.warn('transit', e);
          }
          cnt++;
          $('#trBar').style.width = (cnt / tot) * 100 + '%';
          await raf();
        }
      }
      $('#trProgress').style.display = 'none';
      setProg(1);
      STATE.transits.moon.sort(function (a, b) {
        return a.tMin - b.tMin;
      });
      STATE.transits.sun.sort(function (a, b) {
        return a.tMin - b.tMin;
      });
      if ($('#moonCnt')) $('#moonCnt').textContent = STATE.transits.moon.length;
      if ($('#sunCnt')) $('#sunCnt').textContent = STATE.transits.sun.length;
      renderTransits();
      toast(
        'Найдено: Луна — ' + STATE.transits.moon.length + ', Солнце — ' + STATE.transits.sun.length,
        'ok'
      );
    })();
  }
  var TYPE_COL = { полный: '#4ade80', частный: '#ffb347', касание: '#ff7ad9', промах: '#94a6c6' };
  function renderTransits() {
    function mk(arr, kind) {
      if (!arr.length)
        return '<div class="empty" style="padding:26px 10px">За выбранный период транзитов и касаний нет. Попробуйте 14–30 суток или другую точку.</div>';
      return arr
        .map(function (t, i) {
          return (
            '<div class="tcard" data-k="' +
            kind +
            '" data-i="' +
            i +
            '">' +
            '<div class="tt"><b>' +
            tms(t.tMin).substring(0, 8) +
            '</b><i>' +
            ru.d.format(new Date(t.tMin)) +
            ' · ' +
            ru.t.format(new Date(t.tMin)) +
            '</i></div>' +
            '<div class="tg"><span style="color:' +
            t.color +
            '">● ' +
            t.satName +
            '</span>' +
            '<span style="color:' +
            (TYPE_COL[t.type] || '#94a6c6') +
            ';font-weight:700">' +
            t.type +
            '</span>' +
            (t.dur != null
              ? '<span>длит. <em>' + (t.dur / 1000).toFixed(2) + ' с</em></span>'
              : '') +
            '<span>мин. Δ <em>' +
            t.minSep.toFixed(1) +
            '″</em></span><span>R <em>' +
            t.Rbody.toFixed(0) +
            '″</em></span></div>' +
            '<div class="tg" style="margin-top:5px"><span>' +
            (kind === 'moon' ? 'Луна' : 'Солнце') +
            ': <em>' +
            t.bodyEl.toFixed(1) +
            '°</em> / аз <em>' +
            t.bodyAz.toFixed(0) +
            '°</em></span>' +
            '<span>спутник: <em>' +
            t.satEl.toFixed(1) +
            '°</em> / ' +
            Math.round(t.distSat) +
            ' км</span>' +
            (kind === 'moon' && t.phase != null
              ? '<span>фаза <em>' + (t.phase * 100).toFixed(0) + '%</em></span>'
              : '') +
            '<span style="color:' +
            (t.lit ? 'var(--gr)' : 'var(--rd)') +
            '">' +
            (t.lit ? 'освещён ✓' : 'в тени') +
            '</span></div>' +
            (t.offKm != null
              ? '<div class="tg" style="margin-top:5px"><span>ось: <em>' +
                t.axis.lat.toFixed(3) +
                '°, ' +
                t.axis.lon.toFixed(3) +
                '°</em></span>' +
                '<span>полуширина <em>' +
                (t.halfWidthKm < 10 ? t.halfWidthKm.toFixed(2) : t.halfWidthKm.toFixed(1)) +
                ' км</em></span>' +
                '<span style="color:' +
                (t.offKm <= t.halfWidthKm ? 'var(--gr)' : 'var(--am)') +
                '">вы в <em>' +
                t.offKm.toFixed(1) +
                ' км</em> от оси</span></div>'
              : '') +
            '</div>'
          );
        })
        .join('');
    }
    if ($('#moonList')) $('#moonList').innerHTML = mk(STATE.transits.moon, 'moon');
    if ($('#sunList')) $('#sunList').innerHTML = mk(STATE.transits.sun, 'sun');
    $$('.tcard').forEach(function (c) {
      c.onclick = function () {
        $$('.tcard').forEach(function (x) {
          x.classList.remove('sel');
        });
        c.classList.add('sel');
        var tr = STATE.transits[c.dataset.k][+c.dataset.i];
        if (!tr) return;
        setTransit(tr);
        if ($('#cuInfo'))
          $('#cuInfo').innerHTML =
            '<b style="color:' +
            tr.color +
            '">' +
            tr.satName +
            '</b> · ' +
            tr.type +
            ' · ' +
            tr.eph +
            '<br>середина ' +
            tms(tr.tMin) +
            (tr.dur != null
              ? ' · длительность ' + (tr.dur / 1000).toFixed(2) + ' с'
              : ' · касание/промах') +
            '<br>импакт-параметр ' +
            tr.minSep.toFixed(1) +
            '″ (' +
            ((tr.minSep / tr.Rbody) * 100).toFixed(0) +
            '% R)' +
            (tr.PA != null ? ' · PA хорды ' + tr.PA.toFixed(0) + '°' : '') +
            '<br>угл. размер станции ' +
            tr.satAng.toFixed(2) +
            '″ · высота светила ' +
            tr.bodyEl.toFixed(1) +
            '° · качество ' +
            tr.quality +
            '/8';
        if ($('#trDetail'))
          $('#trDetail').innerHTML =
            '<b style="color:' +
            tr.color +
            '">' +
            tr.satName +
            '</b> · ' +
            tr.type +
            ' · ' +
            ru.full.format(new Date(tr.tMin)) +
            (tr.axis
              ? '<br>Ось полосы: <b>' +
                tr.axis.lat.toFixed(3) +
                '°, ' +
                tr.axis.lon.toFixed(3) +
                '°</b>, полуширина <b>' +
                (tr.halfWidthKm < 10 ? tr.halfWidthKm.toFixed(2) : tr.halfWidthKm.toFixed(1)) +
                ' км</b>, смещение точки <b style="color:' +
                (tr.offKm <= tr.halfWidthKm ? 'var(--gr)' : 'var(--am)') +
                '">' +
                tr.offKm.toFixed(1) +
                ' км</b>'
              : '') +
            (tr.kind === 'sun'
              ? '<br><span style="color:var(--rd)">Наблюдение Солнца — только с сертифицированным солнечным фильтром!</span>'
              : '');
      };
    });
  }
  on('#trCopy', 'click', function () {
    var lines = [];
    ['moon', 'sun'].forEach(function (k) {
      STATE.transits[k].forEach(function (t) {
        lines.push(
          [
            k === 'moon' ? 'Луна' : 'Солнце',
            t.satName,
            t.type,
            new Date(t.tMin).toISOString(),
            t.dur != null ? (t.dur / 1000).toFixed(2) + 'с' : '-',
            t.minSep.toFixed(1) + '"',
            'эл.' + t.bodyEl.toFixed(1) + '°',
            'аз' + t.bodyAz.toFixed(0) + '°',
            t.axis
              ? t.axis.lat.toFixed(3) +
                ',' +
                t.axis.lon.toFixed(3) +
                ' ±' +
                t.halfWidthKm.toFixed(2) +
                'км'
              : '-',
            t.eph,
          ].join(' | ')
        );
      });
    });
    if (!lines.length) {
      toast('Список пуст', 'err');
      return;
    }
    var txt =
      'Транзиты · точка ' +
      STATE.obs.lat.toFixed(4) +
      ', ' +
      STATE.obs.lon.toFixed(4) +
      '\n' +
      lines.join('\n');
    function fb() {
      var ta = document.createElement('textarea');
      ta.value = txt;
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
    if (navigator.clipboard)
      navigator.clipboard.writeText(txt).then(function () {
        toast('Скопировано: ' + lines.length + ' событий', 'ok');
      }, fb);
    else fb();
  });

  /* ================= РАСЧЁТ ПРОЛЁТОВ ================= */
  var computing = false;
  async function recompute() {
    if (computing) return;
    computing = true;
    var btn = $('#calcBtn'),
      txt = $('#calcTxt');
    if (btn) {
      btn.style.pointerEvents = 'none';
      btn.style.opacity = '0.7';
    }
    if (txt) txt.textContent = 'Расчёт…';
    var t0 = Date.now(),
      targets = [],
      i;
    selKeys().forEach(function (k) {
      var s = SATS[k];
      if (!s || !s.satrec) return;
      if (s.children && s.children.length)
        s.children.forEach(function (c) {
          targets.push(c);
        });
      else targets.push(s);
    });
    if (!targets.length) {
      STATE.passes = [];
      renderPasses();
      computing = false;
      if (btn) {
        btn.style.pointerEvents = '';
        btn.style.opacity = '1';
      }
      if (txt) txt.textContent = 'Рассчитать пролёты';
      toast('Выберите объекты для расчёта');
      return;
    }
    if (targets.length > 70) targets.length = 70;
    var step = STATE.hours <= 12 ? 20 : STATE.hours <= 24 ? 30 : STATE.hours <= 72 ? 60 : 120;
    STATE.passes = [];
    var start = Date.now(),
      end = start + STATE.hours * 3600e3;
    for (i = 0; i < targets.length; i++) {
      var s = targets[i];
      if (txt) txt.textContent = 'Расчёт ' + Math.round(((i + 1) / targets.length) * 100) + '%';
      if ($('#passesNote'))
        $('#passesNote').textContent =
          s.name + ' · ' + ((Date.now() - t0) / 1000).toFixed(1) + ' с';
      try {
        var ps = await computePasses(
          s.satrec,
          STATE.obs,
          start,
          end,
          { step: step, minEl: STATE.minEl },
          setProg
        );
        (function (ss) {
          ps.forEach(function (p) {
            p.name = ss.name;
            p.color = ss.color;
            p.satKey = ss.parent || ss.key;
            p.rec = ss.satrec;
            p.size = ss.size;
            p.sky = p.pts.map(function (q) {
              return { t: q.t, az: q.az, el: q.el };
            });
            p.id = ss.key + '_' + p.t0;
          });
        })(s);
        STATE.passes = STATE.passes.concat(ps);
      } catch (e) {
        console.warn('pass', e);
      }
      setProg((i + 1) / targets.length);
      await raf();
    }
    STATE.passes.sort(function (a, b) {
      return a.t0 - b.t0;
    });
    renderPasses();
    setProg(1);
    computing = false;
    if (btn) {
      btn.style.pointerEvents = '';
      btn.style.opacity = '1';
    }
    if (txt) txt.textContent = 'Рассчитать пролёты';
    if ($('#passesNote'))
      $('#passesNote').textContent =
        'Нажмите на карточку — траектория отобразится на карте и на небе.';
    toast(
      'Готово: ' +
        STATE.passes.length +
        ' пролётов за ' +
        STATE.hours +
        ' ч (' +
        ((Date.now() - t0) / 1000).toFixed(1) +
        ' с)',
      'ok'
    );
    var keep = null;
    if (STATE.activePass)
      STATE.passes.forEach(function (p) {
        if (p.id === STATE.activePass.id) keep = p;
      });
    if (keep) setActivePass(keep);
    else if (STATE.passes.length) setActivePass(STATE.passes[0]);
    else renderScene();
  }

  /* ================= ЦИКЛЫ ================= */
  setInterval(function () {
    var n = new Date();
    if ($('#clockLocal')) $('#clockLocal').textContent = ru.ts.format(n);
    if ($('#clockUtc')) $('#clockUtc').textContent = 'UTC ' + n.toISOString().substring(11, 19);
    try {
      renderTelem();
    } catch (e) {}
  }, 1000);
  setInterval(function () {
    try {
      scene.night = nightInfo(new Date());
      bumpRev();
      MAP.render();
    } catch (e) {}
  }, 60000);

  /* ================= СТАРТ: мгновенный рендер, сеть — в фоне ================= */
  (function init() {
    try {
      L_('Подготовка…', 0.05);
      syncObs();
      buildDemoCatalog();
      MAP.init();
      TMAP.init();
      MAP.setClick(onMapClick);
      VM.view(STATE.obs.lat, STATE.obs.lon, 3.4);
      TVEC.view(25, 10, 2);
      scene.night = nightInfo(new Date());
      TVEC.scene = { tracks: [], circles: [], markers: [], night: null, rev: 0 };
      VM.draw();
      TVEC.draw();
      renderScene();
      drawSky();
      startSkyLoop();
      drawCloseup();
      drawCurve();
      L_('Готово', 1);
      if (window.__hideLoader) window.__hideLoader();
      /* --- фоновые обновления --- */
      recompute()
        .then(function () {
          fetchLiveTLE()
            .then(function (ok) {
              if (ok) {
                toast('TLE загружены с CelesTrak — пересчитываю пролёты', 'ok');
                $('#dataNote').innerHTML =
                  'Элементы орбит: <b style="color:var(--gr)">CelesTrak</b>, обновляются кнопкой «Обновить TLE».';
                return recompute();
              } else {
                toast('CelesTrak недоступен — работаем на демо-элементах', 'err');
                $('#dataNote').innerHTML =
                  '<b style="color:var(--rd)">CelesTrak недоступен.</b> Расчёт по демо-элементам: времена условны. Нажмите «Обновить TLE», когда появится сеть.';
              }
            })
            .catch(function (e) {
              console.warn('tle', e);
            });
          setTimeout(function () {
            loadGroups().catch(function () {});
          }, 1200);
        })
        .catch(function (e) {
          console.warn('recompute', e);
          toast('Ошибка расчёта: ' + ((e && e.message) || e), 'err');
        });
      MAP.toYm(true);
      (function () {
        fetchTxt('https://cdn.jsdelivr.net/npm/world-atlas@2/land-110m.json', 15000)
          .then(function (t) {
            var s = document.createElement('script');
            s.src = 'https://cdn.jsdelivr.net/npm/topojson-client@3/dist/topojson-client.min.js';
            document.head.appendChild(s);
            return new Promise(function (res, rej) {
              s.onload = function () {
                res(t);
              };
              s.onerror = function () {
                rej(new Error('topojson'));
              };
              setTimeout(function () {
                rej(new Error('topojson timeout'));
              }, 15000);
            });
          })
          .then(function (t) {
            var tj = JSON.parse(t),
              fc = window.topojson.feature(tj, tj.objects.land),
              rings = [];
            function collect(g) {
              if (!g) return;
              if (g.type === 'Polygon')
                g.coordinates.forEach(function (r) {
                  rings.push(r);
                });
              else if (g.type === 'MultiPolygon')
                g.coordinates.forEach(function (p) {
                  p.forEach(function (r) {
                    rings.push(r);
                  });
                });
            }
            (fc.features || []).forEach(function (f) {
              collect(f.geometry);
            });
            if (rings.length) {
              COAST = rings.map(function (r) {
                return r.map(function (p) {
                  return [+p[0], +p[1]];
                });
              });
              if (VM) VM.draw();
              if (TVEC) TVEC.draw();
              toast('Загружены точные береговые линии', 'ok');
            }
          })
          .catch(function () {});
      })();
    } catch (e) {
      console.error(e);
      L_('Ошибка инициализации', 1);
      if (window.__showErr) window.__showErr('Инициализация: ' + (e && e.message ? e.message : e));
      if (window.__hideLoader) window.__hideLoader();
    }
  })();
  window.addEventListener('resize', function () {
    try {
      if (VM) VM.resize();
      if (TVEC) TVEC.resize();
      drawSky();
      MAP.invalidate();
    } catch (e) {}
  });
})();

/* 간편 geom 만들기 (quick-geom.html) 전용 순수 로직.
   API·DOM 의존 없음 — test.html 에서 단독 검증한다. Addr(address.js)에만 의존.

   이 페이지의 목표는 "설정 없이 파일만 넣으면 된다"이다. 그래서 사람이 고르던
   것들(제목줄 위치, 좌표 열, 주소 열, 보조 주소 열, 장소명 열, 지역, 참조 시트
   키)을 전부 데이터로 추정한다. 추정이 틀리면 화면에서 바꿀 수 있으니, 여기
   함수들은 "그럴듯한 기본값"만 책임진다. */
(function (global) {
  'use strict';

  var Addr = global.Addr;

  /* 주소 열로 볼 만한 헤더 이름 */
  var ADDR_HEADER_RE = /주소|소재지|지번|도로명|위치|address|addr/i;
  /* 장소명 열로 볼 만한 헤더 이름 ('화장실명', '시설명', '명칭', '이름') */
  var NAME_HEADER_RE = /명$|명칭|이름|name/i;
  /* 장소명이 아니라 사람·업체 이름인 헤더 ('상호또는성명', '대표자', '시공업체명').
     이걸로 장소검색하면 시설이 아니라 신청인 사무실(군청 등)에 점이 찍힌다. */
  var PERSON_HEADER_RE = /성명|대표|업체|상호|담당|신청|작성|소유/;

  /* 지번 뒤에 붙는 지목 한 글자 ('행곡리 677전', '금음리 9-3 대').
     안 떼면 parse() 가 '677전'을 번지로 못 읽어 장소검색으로 잘못 보낸다. */
  var JIMOK_RE = /(\d)\s*(전|답|과|목|임|광|염|대|장|학|차|주|창|도|철|제|천|구|유|양|수|공|체|원|종|사|묘|잡)$/;
  /* '외 3필지', '일원' 같은 꼬리 */
  var TAIL_RE = /\s*(외\s*\d+\s*필지|일원)$/;

  /* 한국 범위 밖이면 좌표로 인정하지 않는다 (0,0 이나 오타 걸러내기) */
  var KOREA = { lonMin: 124, lonMax: 132, latMin: 33, latMax: 39.5 };

  function str(v) { return v == null ? '' : String(v).trim(); }
  function isNumber(v) { return v !== '' && v !== null && v !== undefined && isFinite(Number(v)); }

  /**
   * 제목줄(헤더) 위치를 찾는다. 위쪽에 제목·범례가 몇 줄 있는 실무 엑셀이 흔해서
   * 1행을 헤더로 가정하면 안 된다. 앞 30행 중 "숫자가 아닌 글자 칸"이 가장 많은
   * 행을 헤더로 본다(동점이면 위쪽) — 데이터 행은 숫자가 섞이므로 보통 진다.
   */
  function findHeaderRow(aoa) {
    var best = 0, bestScore = -1;
    var n = Math.min(aoa.length, 30);
    for (var i = 0; i < n; i++) {
      var score = 0;
      (aoa[i] || []).forEach(function (v) {
        var s = str(v);
        if (s && isNaN(Number(s))) score++;
      });
      if (score > bestScore) { best = i; bestScore = score; }
    }
    return best;
  }

  /** 검색 전에 주소를 다듬는다: 괄호 메모, '번지/호', 지목 한 글자, '외 n필지', '일원'. */
  function cleanAddress(s) {
    var t = Addr.normalize(String(s == null ? '' : s).replace(/\([^()]*\)/g, ' '));
    t = t.replace(/(\d+)\s*번지\s*(\d+)\s*호/g, '$1-$2').replace(/(\d+)\s*번지/g, '$1');
    var prev;
    do { prev = t; t = t.replace(TAIL_RE, '').replace(JIMOK_RE, '$1').trim(); } while (t !== prev);
    return t;
  }

  /** 주소처럼 생겼나: 읍면동 또는 도로명이 있고 번지까지 있다. */
  function looksLikeAddress(s) {
    var p = Addr.parse(cleanAddress(s));
    return !!((p.emd || p.road) && p.bunji);
  }

  /** 제목줄 아래 행 번호 목록 (rows 를 안 주면 전부) */
  function dataRows(aoa, headerRow, rows) {
    if (rows) return rows;
    var out = [];
    for (var i = headerRow + 1; i < aoa.length; i++) out.push(i);
    return out;
  }

  /**
   * 주소 열 후보를 점수 순으로 돌려준다: [{ col, score }].
   * 점수 = 주소처럼 생긴 비율 × 값 다양성 + 헤더 이름 가산점 0.5.
   * 다양성: 같은 값이 반복되는 열(신청인 = 군청 주소, 시공업체 소재지)은 시설
   * 위치가 아니므로 깎는다 — 서로 다른 값이 50% 미만이면 비례해서 줄인다.
   * rows 를 주면 그 행만 본다(숨긴 행 제외). 첫 번째가 주 주소 열, 두 번째가
   * 점수 1 이상이면 보조 주소 열 후보다.
   */
  function rankAddressColumns(aoa, headerRow, rows) {
    var header = aoa[headerRow] || [];
    var list = dataRows(aoa, headerRow, rows);
    var width = 0;
    for (var r = headerRow; r < aoa.length; r++) width = Math.max(width, (aoa[r] || []).length);
    var out = [];
    for (var c = 0; c < width; c++) {
      var seen = 0, hits = 0, uniq = {};
      for (var k = 0; k < list.length && seen < 200; k++) {
        var v = str((aoa[list[k]] || [])[c]);
        if (!v || v === '-') continue;
        seen++;
        uniq[v] = 1;
        if (looksLikeAddress(v)) hits++;
      }
      var variety = seen ? Math.min(1, Object.keys(uniq).length / seen / 0.5) : 0;
      var score = (seen ? hits / seen : 0) * variety + (ADDR_HEADER_RE.test(str(header[c])) ? 0.5 : 0);
      if (score > 0) out.push({ col: c, score: score });
    }
    // 동점이면 왼쪽 열 우선 (sort 는 안정 정렬)
    return out.sort(function (a, b) { return b.score - a.score; });
  }

  /** 장소명 열 추정. 주소 열·사람/업체 이름 열은 제외. 없으면 -1. */
  function guessNameColumn(header, exclude) {
    for (var c = 0; c < header.length; c++) {
      if (exclude.indexOf(c) !== -1) continue;
      var h = str(header[c]);
      if (h && NAME_HEADER_RE.test(h) && !ADDR_HEADER_RE.test(h) && !PERSON_HEADER_RE.test(h)) return c;
    }
    return -1;
  }

  /**
   * 좌표 열을 찾는다.
   *  - 도분초: '경도도·경도분·경도초', '위도도·위도분·위보초'처럼 경도/위도로 시작하는
   *    열 뒤에 '분', '초' 열이 이어지는 형태 → { type:'dms', lon:[d,m,s], lat:[d,m,s] }
   *  - 십진수: '경도'/'위도', 'lon'/'lat' 한 열씩 → { type:'dec', lon:i, lat:j }
   * 못 찾으면 null.
   */
  function findCoordColumns(header) {
    var h = header.map(str);
    function dms(re) {
      for (var i = 0; i + 2 < h.length; i++) {
        if (re.test(h[i]) && /분/.test(h[i + 1]) && /초/.test(h[i + 2])) return [i, i + 1, i + 2];
      }
      return null;
    }
    var lonD = dms(/^경도/), latD = dms(/^위도/);
    if (lonD && latD) return { type: 'dms', lon: lonD, lat: latD };
    var lon = h.findIndex(function (x) { return /^(경도|lon|lng|longitude|x좌표)$/i.test(x); });
    var lat = h.findIndex(function (x) { return /^(위도|lat|latitude|y좌표)$/i.test(x); });
    if (lon >= 0 && lat >= 0) return { type: 'dec', lon: lon, lat: lat };
    return null;
  }

  /** 한 행에서 WGS84 경위도를 읽는다. 비었거나 한국 밖이면 null. */
  function readCoord(row, spec) {
    if (!spec || !row) return null;
    var lon, lat;
    if (spec.type === 'dms') {
      var v = spec.lon.concat(spec.lat).map(function (c) { return row[c]; });
      if (!v.every(isNumber)) return null;
      v = v.map(Number);
      lon = v[0] + v[1] / 60 + v[2] / 3600;
      lat = v[3] + v[4] / 60 + v[5] / 3600;
    } else {
      if (!isNumber(row[spec.lon]) || !isNumber(row[spec.lat])) return null;
      lon = Number(row[spec.lon]); lat = Number(row[spec.lat]);
    }
    if (lon < KOREA.lonMin || lon > KOREA.lonMax || lat < KOREA.latMin || lat > KOREA.latMax) return null;
    return { lon: lon, lat: lat };
  }

  /**
   * 무리에서 동떨어진 좌표를 찾는다 (돌려주는 값: 이상치의 인덱스 배열).
   * 실무 데이터엔 시공업체 사무실 좌표가 기본값처럼 복사돼 있거나 도/분을 잘못
   * 넣은 행이 섞인다. 중앙값에서 max(50km, 거리 중앙값×5) 넘게 떨어지면 이상치.
   * ponytail: 위도 1도≈111km, 경도 1도≈89km(북위 37도) 근사 — 한반도 범위에선 충분.
   */
  function coordOutliers(points) {
    if (points.length < 5) return [];
    var med = function (a) { var s = a.slice().sort(function (x, y) { return x - y; }); return s[Math.floor(s.length / 2)]; };
    var mlon = med(points.map(function (p) { return p.lon; }));
    var mlat = med(points.map(function (p) { return p.lat; }));
    var dist = points.map(function (p) { return Math.hypot((p.lon - mlon) * 89, (p.lat - mlat) * 111); });
    var limit = Math.max(50, med(dist) * 5);
    var out = [];
    dist.forEach(function (d, i) { if (d > limit) out.push(i); });
    return out;
  }

  /** 키 비교용: 앞의 작은따옴표(엑셀 텍스트 표시)와 공백 제거 */
  function keyOf(v) { return str(v).replace(/^'+/, '').replace(/\s+/g, ''); }

  /**
   * 두 시트에서 같은 대상을 잇는 키 열 쌍을 찾는다 (예: 허가신고번호 ↔ 허가신고번호).
   * 이름이 같은 열끼리 값을 대조해 겹치는 건수가 가장 많은 쌍을 고른다.
   * rowsA 는 A 시트에서 매칭이 필요한 행만. 반환 { a, b, matches } 또는 null.
   */
  function findKeyPair(aoaA, headerA, rowsA, aoaB, headerB) {
    var hA = (aoaA[headerA] || []).map(str), hB = (aoaB[headerB] || []).map(str);
    var best = null;
    hA.forEach(function (name, a) {
      if (!name) return;
      var b = hB.indexOf(name);
      if (b < 0) return;
      var set = {};
      for (var i = headerB + 1; i < aoaB.length; i++) { var k = keyOf((aoaB[i] || [])[b]); if (k && k !== '-') set[k] = 1; }
      var m = 0;
      rowsA.forEach(function (r) { if (set[keyOf((aoaA[r] || [])[a])]) m++; });
      if (m > 0 && (!best || m > best.matches)) best = { a: a, b: b, matches: m };
    });
    return best;
  }

  /**
   * 파일 전체에서 가장 많이 나온 '시도 시군구'를 지역으로 추정한다.
   * '근남면 행곡리 677'처럼 시군구가 빠진 주소에 붙여 검색 정확도를 올린다.
   */
  function inferRegion(values) {
    var count = {};
    values.forEach(function (v) {
      var p = Addr.parse(cleanAddress(v));
      if (!p.sgg) return;
      var key = (p.sido ? p.sido + ' ' : '') + p.sgg;
      count[key] = (count[key] || 0) + 1;
    });
    var best = '', n = 0;
    Object.keys(count).forEach(function (k) { if (count[k] > n) { best = k; n = count[k]; } });
    return best;
  }

  /** 시군구가 없는 주소 앞에 지역을 붙인다. */
  function withRegion(addr, region) {
    var a = cleanAddress(addr);
    if (!a || !region) return a;
    var p = Addr.parse(a);
    return p.sgg ? a : region + ' ' + a;
  }

  /** PostGIS ST_GeomFromEWKT 로 바로 읽히는 형식 */
  function toEwkt(x, y, crsCode) {
    return 'SRID=' + String(crsCode).replace(/^EPSG:/i, '') + ';POINT(' + x + ' ' + y + ')';
  }

  /** 두 경위도 사이 거리(m) — 하버사인. 좌표 vs 주소 위치 비교용 */
  function distanceM(lon1, lat1, lon2, lat2) {
    var rad = Math.PI / 180;
    var dLat = (lat2 - lat1) * rad, dLon = (lon2 - lon1) * rad;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 6371008.8 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  global.QuickGeo = {
    distanceM: distanceM,
    findHeaderRow: findHeaderRow,
    cleanAddress: cleanAddress,
    looksLikeAddress: looksLikeAddress,
    rankAddressColumns: rankAddressColumns,
    guessNameColumn: guessNameColumn,
    findCoordColumns: findCoordColumns,
    readCoord: readCoord,
    coordOutliers: coordOutliers,
    keyOf: keyOf,
    findKeyPair: findKeyPair,
    inferRegion: inferRegion,
    withRegion: withRegion,
    toEwkt: toEwkt
  };
})(window);

/* quickgeo.js 테스트 — 표본은 실제 울진 공중화장실 엑셀 구조(위쪽 범례 + 아래쪽 헤더) */

var QG_AOA = [
  ['', '', '', '', '* 개방화장실'],
  ['', '', '', '', '신규설치'],
  ['화장실'],
  ['', '주소', '세부주소', '세부용도', '화장실명', '관리전화'],
  [210, '울진군 북면 울진북로 2092 (부구리, 부구주유소)', '울진군 북면 부구리 143-6', '개방화장실', 'GS칼텍스주유소', '054-783-0345'],
  [1, '근남면 행곡리 677전', '울진군 근남면 행곡리 677', '간이화장실', '행곡2리', '054-789-4412'],
  [8, '울진군 후포면 후포리 산 141-9', '울진군 후포면 후포리 산141-9', '공중화장실', '후포등기산공원', ''],
  ['', '울진군 근남면 구산리 1111-1', '', '간이화장실', '구산4리', '054-789-4412']
];

test('findHeaderRow — 위쪽 범례/제목줄을 건너뛰고 실제 헤더를 찾는다', function () {
  eq(QuickGeo.findHeaderRow(QG_AOA), 3, '4번째 행(인덱스 3)이 헤더');
  eq(QuickGeo.findHeaderRow([['이름', '주소'], ['a', 'b']]), 0, '평범한 1행 헤더');
});

test('cleanAddress — 지목 한 글자와 꼬리 표현 제거', function () {
  eq(QuickGeo.cleanAddress('근남면 행곡리 677전'), '근남면 행곡리 677', '677전 -> 677');
  eq(QuickGeo.cleanAddress('후포면 금음리 9-3 대'), '후포면 금음리 9-3', '9-3 대 -> 9-3');
  eq(QuickGeo.cleanAddress('울진읍 읍내리 100 외 3필지'), '울진읍 읍내리 100', '외 3필지 제거');
  eq(QuickGeo.cleanAddress('울진군 북면 울진북로 2092'), '울진군 북면 울진북로 2092', '정상 주소는 그대로');
});

test('rankAddressColumns — 주 주소/보조 주소 열 추정', function () {
  var r = QuickGeo.rankAddressColumns(QG_AOA, 3);
  eq(r[0].col, 1, '주 주소 = 주소(B)');
  eq(r[1].col, 2, '보조 주소 = 세부주소(C)');
  eq(r.some(function (x) { return x.col === 5; }), false, '전화번호 열은 후보 아님');
});

test('guessNameColumn — 장소명 열 추정 (주소 열 제외)', function () {
  eq(QuickGeo.guessNameColumn(QG_AOA[3], [1, 2]), 4, '화장실명(E)');
  eq(QuickGeo.guessNameColumn(['주소', '값'], [0]), -1, '없으면 -1');
});

test('inferRegion / withRegion — 시군구 빠진 주소 보정', function () {
  var vals = QG_AOA.slice(4).map(function (r) { return r[1]; });
  eq(QuickGeo.inferRegion(vals), '울진군', '가장 흔한 시군구');
  eq(QuickGeo.withRegion('근남면 행곡리 677전', '울진군'), '울진군 근남면 행곡리 677', '지역 붙임 + 지목 제거');
  eq(QuickGeo.withRegion('울진군 근남면 구산리 1111-1', '울진군'), '울진군 근남면 구산리 1111-1', '이미 있으면 그대로');
});

test('distanceM — 경위도 거리(m)', function () {
  eq(QuickGeo.distanceM(129.4, 36.9, 129.4, 36.9), 0, '같은 점');
  // 위도 0.001도 ≈ 111m
  var d = QuickGeo.distanceM(129.4, 36.9, 129.4, 36.901);
  eq(d > 108 && d < 114, true, '0.001도 ≈ 111m: ' + d);
  // 경도 0.001도(위도 37) ≈ 89m
  var e = QuickGeo.distanceM(129.4, 37, 129.401, 37);
  eq(e > 86 && e < 92, true, '경도 0.001도 ≈ 89m: ' + e);
});

test('toEwkt — SRID 포함 EWKT', function () {
  eq(QuickGeo.toEwkt(1.5, 2, 'EPSG:5186'), 'SRID=5186;POINT(1.5 2)', '5186');
});

/* 지하수 현황 구조 (합성 값): 신청인 주소는 전부 군청, 위치는 개발위치, 좌표는 도분초 6열 */
var GW_HEAD = ['허가신고번호', '시설구분', '상호또는성명', '주소', '개발위치', '경도도', '경도분', '경도초', '위도도', '위도분', '위보초'];
var GW_AOA = [GW_HEAD,
  ["'A1", '허가시설', '울진군청', '경상북도 울진군 울진읍 울진중앙로 121', '경상북도 울진군 온정면 금천리 410번지 1호 (도로명 : )', 129, 22, 24.81, 36, 42, 39.51],
  ["'A2", '허가시설', '울진군청', '경상북도 울진군 울진읍 울진중앙로 121', '경상북도 울진군 북면 사계리 462번지 (도로명 : )', 129, 21, 0, 37, 5, 0],
  ["'A3", '신고시설', '울진군청', '경상북도 울진군 울진읍 울진중앙로 121', '경상북도 울진군 근남면 수산리 348번지 (도로명 : )', '-', '-', '-', '-', '-', '-'],
  ["'A4", '굴착행위', '울진군청', '경상북도 울진군 울진읍 울진중앙로 121', '   ', '-', '-', '-', '-', '-', '-'],
  ["'A5", '허가시설', '울진군청', '경상북도 울진군 울진읍 울진중앙로 121', '경상북도 울진군 기성면 망양리 212번지 3호', 126, 46, 57.3, 37, 55, 13.4],
  ["'A6", '허가시설', '울진군청', '경상북도 울진군 울진읍 울진중앙로 121', '경상북도 울진군 죽변면 봉평리 521번지', 0, 0, 0, 0, 0, 0]
];

test('cleanAddress — 번지/호, 괄호 메모', function () {
  eq(QuickGeo.cleanAddress('경상북도 울진군 온정면 금천리 410번지 1호 (도로명 : )'), '경상북도 울진군 온정면 금천리 410-1', '410번지 1호 -> 410-1');
  eq(QuickGeo.cleanAddress('울진군 북면 사계리 462번지'), '울진군 북면 사계리 462', '번지 제거');
});

test('rankAddressColumns — 같은 값 반복 열(신청인 군청 주소)보다 개발위치', function () {
  var r = QuickGeo.rankAddressColumns(GW_AOA, 0);
  eq(r[0].col, 4, '주 주소 = 개발위치');
  eq(r.length > 1 && r[1].score >= 1, false, '군청 주소 열은 보조 주소 자격(점수 1) 미달');
});

test('guessNameColumn — 사람/업체 이름 열은 장소명 아님', function () {
  eq(QuickGeo.guessNameColumn(GW_HEAD, [4]), -1, '상호또는성명 제외');
});

test('findCoordColumns / readCoord — 도분초 · 십진수', function () {
  var spec = QuickGeo.findCoordColumns(GW_HEAD);
  eq(spec, { type: 'dms', lon: [5, 6, 7], lat: [8, 9, 10] }, '도분초 6열 (위보초 오타 포함)');
  var c = QuickGeo.readCoord(GW_AOA[1], spec);
  eq([Math.round(c.lon * 1e4) / 1e4, Math.round(c.lat * 1e4) / 1e4], [129.3736, 36.711], '129°22\'24.81" 36°42\'39.51"');
  eq(QuickGeo.readCoord(GW_AOA[3], spec), null, "'-' 는 좌표 없음");
  eq(QuickGeo.readCoord(GW_AOA[6], spec), null, '0,0 은 한국 밖이라 무효');
  eq(QuickGeo.findCoordColumns(['이름', 'lon', 'lat']), { type: 'dec', lon: 1, lat: 2 }, '십진수 lon/lat');
});

test('coordOutliers — 무리에서 동떨어진 좌표 (시공업체 사무실 좌표 복사 등)', function () {
  var pts = [129.37, 129.35, 129.40, 129.42, 129.38].map(function (lon, i) { return { lon: lon, lat: 36.7 + i * 0.05 }; });
  pts.push({ lon: 126.78, lat: 37.92 });
  eq(QuickGeo.coordOutliers(pts), [5], '인천 좌표 1건만 이상치');
});

test('findKeyPair — 참조 시트 키 자동 매칭', function () {
  var ref = [['관리번호', '허가신고번호', '위치'], ['x', 'A4', '울진군 울진읍 읍남리 1'], ['y', 'Z9', '...']];
  eq(QuickGeo.findKeyPair(GW_AOA, 0, [3, 4], ref, 0), { a: 0, b: 1, matches: 1 }, "작은따옴표 무시하고 A4 매칭");
  eq(QuickGeo.findKeyPair(GW_AOA, 0, [3], ref, 0), null, '매칭 0건이면 null');
});

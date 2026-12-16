/* =========================================================================
   간편 geom 만들기 (quick-geom.html)
   파일 하나 → 자동 인식 → 버튼 하나 → 원본 서식 그대로 + 결과 열 3개.

   행마다 위치를 이 순서로 정한다 (plan):
     1) 원본 좌표 열 (도분초/십진수) — 값이 정상이고 무리에서 동떨어지지 않았으면
     2) 참조 시트의 좌표 — 키(허가신고번호 등)로 다른 시트/파일에서 찾은 행
     3) 주소 열 → 카카오 주소검색
     4) 참조 시트의 주소 → 카카오 주소검색
     5) 장소명 → 카카오 장소검색 ('추정')
   숨긴 행은 기본으로 뺀다. 저장할 때 처리 대상 행을 결과_전체/완료/에러
   3개 시트로도 담는다 (src/split.js).

   상세 지오코딩(index.html/app.js)과의 차이:
   - 사람이 고르던 것(제목줄·좌표 열·주소 열·장소명 열·지역·참조 키)을 자동 추정
     (src/quickgeo.js, test.html 로 검증)
   - 원본 시트를 다시 만들지 않고 셀에 직접 써서 위쪽 범례·색 채우기·병합·
     열 너비를 그대로 둔다
   - 사전/VWorld/인접지번/지도 보정은 없다. 못 찾은 행은 결과 표에서 주소를
     고쳐 다시 찾는다. 그 이상이 필요하면 상세 지오코딩 페이지를 쓴다.
   공통 부분(업로드 파싱, 카카오 호출+재시도, escapeHtml, uniqueName)은 src/core.js.
   ========================================================================= */
(function () {
'use strict';

const missing = [];
if (typeof XLSX === 'undefined') missing.push('XLSX (엑셀, cdnjs)');
if (typeof proj4 === 'undefined' || typeof window.CRS_LIST === 'undefined') missing.push('proj4 / src/crs.js');
if (typeof kakao === 'undefined' || !kakao.maps || !kakao.maps.services) missing.push('카카오맵 JS SDK (dapi.kakao.com)');
if (typeof Addr === 'undefined' || typeof Gate === 'undefined' || typeof QuickGeo === 'undefined') missing.push('src/address.js · gate.js · quickgeo.js');
if (typeof Split === 'undefined') missing.push('src/split.js');
if (missing.length) {
  $('uploadStatus').className = 'status warn';
  $('uploadStatus').textContent = '다음 라이브러리를 불러오지 못해 시작할 수 없습니다: ' + missing.join(', ') +
    '. 사내망이 외부 CDN을 막고 있거나 카카오에 이 주소(도메인)가 등록되지 않았는지 확인해주세요.';
  $('fileInput').disabled = true;
  return;
}

const OUT = { geom: 'geom', level: '좌표결과', found: '찾은주소' };
const FILL = { 실패: 'FFC9C9', 확인: 'FFD8A8', 추정: 'FFF3BF' };
const LEVELS = ['좌표', '참조', '정확', '확인', '추정', '실패'];
const PLAN_LABEL = { coord: '원본 좌표', ref: '참조 시트 좌표', addr: '주소 검색', refaddr: '참조 시트 주소 검색', name: '장소명 검색', none: '위치 정보 없음' };
const CONCURRENCY = 5;
const ERROR_LIMIT = 10; // 카카오 오류가 연속 이만큼이면 쿼터/도메인 문제로 보고 멈춘다

/* st: 현재 시트 상태. idx 는 모두 aoa 기준(0부터), 엑셀 행번호 = r0 + idx + 1 */
let st = null;
/* ref: 참조 시트 { aoa, headerRow, coord, addr, map: 키→행 } 또는 null */
let ref = null;
let refBook = null; // '다른 엑셀 불러오기'로 읽은 참조용 통합문서
let running = false, stopRequested = false, consecutiveErrors = 0;
const cache = new Map();

const str = (v) => (v == null ? '' : String(v).trim());
const colLetter = (c) => XLSX.utils.encode_col(st.c0 + c);
const colOf = (id) => ($(id).value === '' ? -1 : parseInt($(id).value, 10));
const region = () => str($('qgRegion').value);

// ====== 좌표계 (마지막 선택을 기억) ======
const crsSel = $('qgCrs');
window.CRS_LIST.forEach((c) => crsSel.add(new Option(c.label, c.code)));
crsSel.value = pref('qgCrs') || 'EPSG:2097';
crsSel.onchange = () => pref('qgCrs', crsSel.value);

function pref(key, val) {
  try {
    if (val === undefined) return localStorage.getItem(key);
    localStorage.setItem(key, val);
  } catch (e) { /* 사생활 보호 모드 등 — 기억만 못 할 뿐 동작엔 지장 없음 */ }
  return null;
}

// ====== 끌어다 놓기 ======
const dz = $('dropzone');
['dragenter', 'dragover'].forEach((t) => dz.addEventListener(t, (e) => { e.preventDefault(); dz.classList.add('over'); }));
['dragleave', 'drop'].forEach((t) => dz.addEventListener(t, () => dz.classList.remove('over')));
dz.addEventListener('drop', (e) => {
  e.preventDefault();
  if (!e.dataTransfer.files.length) return;
  $('fileInput').files = e.dataTransfer.files;
  $('fileInput').dispatchEvent(new Event('change'));
});

// ====== 1 → 2: 파일을 읽으면 가장 큰 시트를 고르고 전부 자동 추정 ======
window.onFileLoaded = function () {
  const sel = $('qgSheet');
  sel.innerHTML = '';
  let biggest = 0;
  sheets.forEach((s, i) => {
    sel.add(new Option(`${s.name} (${s.aoa.length}행)`, String(i)));
    if (s.aoa.length > sheets[biggest].aoa.length) biggest = i;
  });
  sel.value = String(biggest);
  $('qgSheetField').classList.toggle('hidden', sheets.length < 2);
  sel.onchange = () => selectSheet(parseInt(sel.value, 10));
  refBook = null;
  selectSheet(biggest);
};

function selectSheet(i) {
  const s = sheets[i];
  const ws = workbook.Sheets[s.name];
  const range = XLSX.utils.decode_range(ws['!ref'] || 'A1');
  // 숨긴 행: 필터로 걸러졌거나 직접 숨긴 행 모두 !rows[r].hidden 으로 들어온다
  const hidden = new Set();
  (ws['!rows'] || []).forEach((r, rr) => { if (r && r.hidden) hidden.add(rr - range.s.r); });
  st = { sheetIdx: i, sheet: s, ws, aoa: s.aoa, r0: range.s.r, c0: range.s.c, headerRow: 0, hidden,
    coord: null, outliers: new Set(), plans: new Map(), results: new Map(), issues: [] };
  ref = null;
  setHeaderRow(QuickGeo.findHeaderRow(s.aoa));
}

function setHeaderRow(h) {
  st.headerRow = h;
  $('qgHeaderRow').value = String(st.r0 + h + 1);
  const header = st.aoa[h] || [];
  const visible = visibleRows();
  const ranked = QuickGeo.rankAddressColumns(st.aoa, h, visible);
  const a1 = ranked.length ? ranked[0].col : -1;
  const a2 = ranked.length > 1 && ranked[1].score >= 1 ? ranked[1].col : -1;
  const width = st.aoa.reduce((m, r) => Math.max(m, (r || []).length), 0);

  fillColumnSelect('qgAddr', header, width, a1, '(사용 안 함)');
  fillColumnSelect('qgAddr2', header, width, a2, '(사용 안 함)');
  fillColumnSelect('qgName', header, width, QuickGeo.guessNameColumn(header, [a1, a2]), '(사용 안 함)');
  $('qgRegion').value = QuickGeo.inferRegion(visible.map((i) => str((st.aoa[i] || [])[a1])).filter(Boolean));

  st.coord = QuickGeo.findCoordColumns(header);
  const cs = $('qgCoord');
  cs.innerHTML = '';
  if (st.coord) {
    const L = (cols) => cols.map(colLetter).join('·');
    cs.add(new Option(st.coord.type === 'dms'
      ? `경도 ${L(st.coord.lon)}열 · 위도 ${L(st.coord.lat)}열 (도분초)`
      : `경도 ${colLetter(st.coord.lon)}열 · 위도 ${colLetter(st.coord.lat)}열`, 'on'));
  }
  cs.add(new Option(st.coord ? '(사용 안 함)' : '(좌표 열 없음)', ''));

  const hiddenData = [...st.hidden].filter((i) => i > h).length;
  $('qgHiddenField').classList.toggle('hidden', !hiddenData);
  $('qgHiddenCount').textContent = hiddenData.toLocaleString();

  fillRefSelect();
  refreshCheck();
}

function fillColumnSelect(id, header, width, selected, emptyLabel) {
  const sel = $(id);
  sel.innerHTML = '';
  sel.add(new Option(emptyLabel, ''));
  for (let c = 0; c < width; c++) {
    const h = str(header[c]);
    sel.add(new Option(`${colLetter(c)}열 · ${h || '(제목없음)'}`, String(c)));
  }
  sel.value = selected >= 0 ? String(selected) : '';
}

$('qgHeaderRow').addEventListener('change', () => {
  const n = parseInt($('qgHeaderRow').value, 10) - 1 - st.r0;
  if (n >= 0 && n < st.aoa.length) setHeaderRow(n);
  else $('qgHeaderRow').value = String(st.r0 + st.headerRow + 1);
});
['qgAddr', 'qgAddr2', 'qgName', 'qgRegion', 'qgCoord'].forEach((id) => $(id).addEventListener('change', refreshCheck));
$('qgSkipHidden').addEventListener('change', refreshCheck);

/** 제목줄 아래 + (숨긴 행 제외 시) 보이는 행 */
function visibleRows() {
  const skip = $('qgSkipHidden').checked;
  const out = [];
  for (let i = st.headerRow + 1; i < st.aoa.length; i++) if (!skip || !st.hidden.has(i)) out.push(i);
  return out;
}

/** 처리 대상: 보이는 행 중 빈 줄이 아닌 행 — 위치를 못 찾아도 '실패'로 결과에 남긴다 */
function targetRows() {
  return visibleRows().filter((i) => (st.aoa[i] || []).some((v) => str(v) !== ''));
}

// ====== 참조 시트 ======
/* 선택지: 같은 파일의 다른 시트(S:i), 불러온 참조 파일의 시트(F:i), 파일 불러오기 */
function fillRefSelect() {
  const sel = $('qgRef');
  const keep = sel.value;
  sel.innerHTML = '';
  sel.add(new Option('(사용 안 함)', ''));
  sheets.forEach((s, i) => { if (i !== st.sheetIdx) sel.add(new Option(`이 파일 · ${s.name}`, 'S:' + i)); });
  if (refBook) refBook.SheetNames.forEach((n, i) => sel.add(new Option(`${refBook.__name} · ${n}`, 'F:' + i)));
  sel.add(new Option('다른 엑셀 파일 불러오기…', '__file__'));
  sel.value = [...sel.options].some((o) => o.value === keep) && keep !== '__file__' ? keep : '';
  loadRef();
}

$('qgRef').addEventListener('change', () => {
  if ($('qgRef').value === '__file__') { $('qgRefFile').value = ''; $('qgRefFile').click(); $('qgRef').value = ''; return; }
  loadRef();
  refreshCheck();
});

$('qgRefFile').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (evt) => {
    try {
      refBook = XLSX.read(new Uint8Array(evt.target.result), { type: 'array' });
      refBook.__name = file.name.replace(/\.(xlsx|xls)$/i, '');
    } catch (err) {
      $('qgRefNote').className = 'status warn';
      $('qgRefNote').textContent = '참조 파일을 읽지 못했습니다: ' + err.message;
      return;
    }
    fillRefSelect();
    $('qgRef').value = 'F:0';
    loadRef();
    refreshCheck();
  };
  reader.readAsArrayBuffer(file);
});

/** 고른 참조 시트를 읽고 키 열·좌표 열·주소 열을 자동으로 맞춘다 */
function loadRef() {
  const v = $('qgRef').value;
  $('qgRefKeys').classList.toggle('hidden', !v);
  if (!v) { ref = null; $('qgRefNote').textContent = ''; return; }
  const kind = v[0], n = parseInt(v.slice(2), 10);
  const aoa = kind === 'S' ? sheets[n].aoa
    : XLSX.utils.sheet_to_json(refBook.Sheets[refBook.SheetNames[n]], { header: 1, defval: '' });
  const h = QuickGeo.findHeaderRow(aoa);
  const header = aoa[h] || [];
  const ranked = QuickGeo.rankAddressColumns(aoa, h);
  ref = { aoa, headerRow: h, coord: QuickGeo.findCoordColumns(header), addr: ranked.length ? ranked[0].col : -1, map: null };

  // 키는 '좌표가 없는 행'끼리 가장 많이 겹치는 같은 이름의 열
  const need = targetRows().filter((i) => !ownCoord(i));
  const pair = QuickGeo.findKeyPair(st.aoa, st.headerRow, need.length ? need : targetRows(), aoa, h);
  const width = st.aoa.reduce((m, r) => Math.max(m, (r || []).length), 0);
  fillColumnSelect('qgKey', st.aoa[st.headerRow] || [], width, pair ? pair.a : -1, '(선택하세요)');
  const sel = $('qgRefKey');
  sel.innerHTML = '';
  sel.add(new Option('(선택하세요)', ''));
  header.forEach((x, c) => sel.add(new Option(`${XLSX.utils.encode_col(c)}열 · ${str(x) || '(제목없음)'}`, String(c))));
  sel.value = pair ? String(pair.b) : '';
  buildRefMap();
}

['qgKey', 'qgRefKey'].forEach((id) => $(id).addEventListener('change', () => { buildRefMap(); refreshCheck(); }));

function buildRefMap() {
  if (!ref) return;
  const b = colOf('qgRefKey');
  ref.map = new Map();
  if (b < 0) return;
  for (let i = ref.headerRow + 1; i < ref.aoa.length; i++) {
    const k = QuickGeo.keyOf((ref.aoa[i] || [])[b]);
    if (k && k !== '-' && !ref.map.has(k)) ref.map.set(k, ref.aoa[i]);
  }
}

function refRowOf(idx) {
  const a = colOf('qgKey');
  if (!ref || !ref.map || a < 0) return null;
  return ref.map.get(QuickGeo.keyOf((st.aoa[idx] || [])[a])) || null;
}

// ====== 행별 위치 결정 (API 호출 없음) ======
const ownCoord = (idx) => ($('qgCoord').value && st.coord ? QuickGeo.readCoord(st.aoa[idx], st.coord) : null);
const nameOf = (idx) => { const c = colOf('qgName'); return c >= 0 ? str((st.aoa[idx] || [])[c]) : ''; };
const excelRow = (idx) => st.r0 + idx + 1;

/** 이 행을 검색할 때 쓸 주소들 (주 주소 → 보조 주소, 지역 보정 적용) */
function queriesOf(idx) {
  const r = st.aoa[idx] || [];
  const out = [];
  [colOf('qgAddr'), colOf('qgAddr2')].forEach((c) => {
    if (c < 0) return;
    const q = QuickGeo.withRegion(r[c], region());
    if (q && q !== '-' && out.indexOf(q) === -1) out.push(q);
  });
  return out;
}

function plan(idx) {
  const own = ownCoord(idx);
  if (own && !st.outliers.has(idx)) return { kind: 'coord', lon: own.lon, lat: own.lat };
  const note = own ? '원본 좌표 이상' : '';
  const rr = refRowOf(idx);
  const rc = rr && ref.coord ? QuickGeo.readCoord(rr, ref.coord) : null;
  if (rc) return { kind: 'ref', lon: rc.lon, lat: rc.lat, note };
  const qs = queriesOf(idx);
  if (qs.length) return { kind: 'addr', queries: qs, name: nameOf(idx), note };
  const rq = rr && ref.addr >= 0 ? QuickGeo.withRegion(rr[ref.addr], region()) : '';
  if (rq && rq !== '-') return { kind: 'refaddr', queries: [rq], name: '', note };
  if (nameOf(idx)) return { kind: 'name', queries: [], name: nameOf(idx), note };
  return { kind: 'none', note };
}

function refreshCheck() {
  $('qgCheck').classList.remove('hidden');
  $('qgResult').classList.add('hidden');
  st.results = new Map();
  const rows = targetRows();

  // 원본 좌표 이상치: 보이는 행의 정상 좌표끼리 비교
  const withCoord = rows.map((i) => ({ i, c: ownCoord(i) })).filter((x) => x.c);
  st.outliers = new Set(QuickGeo.coordOutliers(withCoord.map((x) => x.c)).map((k) => withCoord[k].i));

  if (ref) {
    const need = rows.filter((i) => !ownCoord(i) || st.outliers.has(i));
    const hit = need.filter((i) => refRowOf(i)).length;
    const uses = [];
    if (ref.coord) uses.push('좌표 열');
    if (ref.addr >= 0) uses.push(`주소 열(${XLSX.utils.encode_col(ref.addr)}열 · ${str((ref.aoa[ref.headerRow] || [])[ref.addr])})`);
    $('qgRefNote').className = hit ? 'status' : 'status warn';
    $('qgRefNote').textContent = `좌표가 없는 ${need.length}행 중 ${hit}행이 참조 시트와 연결됩니다. ` +
      (uses.length ? '참조 시트에서 쓸 것: ' + uses.join(' → ') : '참조 시트에서 좌표·주소 열을 찾지 못했습니다.');
  }

  // 방법별 건수 + 방법마다 첫 행 하나씩 미리보기
  const plans = new Map(rows.map((i) => [i, plan(i)]));
  const count = {}, firstOf = {};
  plans.forEach((p, i) => { count[p.kind] = (count[p.kind] || 0) + 1; if (firstOf[p.kind] == null) firstOf[p.kind] = i; });
  st.plans = plans;

  let html = '<tr><th>방법</th><th>건수</th><th>예시 행</th><th>이렇게 찾습니다</th></tr>';
  Object.keys(PLAN_LABEL).forEach((k) => {
    if (!count[k]) return;
    const i = firstOf[k], p = plans.get(i);
    const how = p.kind === 'coord' || p.kind === 'ref' ? `${p.lon.toFixed(6)}, ${p.lat.toFixed(6)}`
      : p.kind === 'none' ? '좌표·주소·참조 모두 없음 → 실패로 표시' : (p.queries[0] || p.name);
    html += `<tr><td><span class="qg-level ${k === 'none' ? 'fail' : k === 'name' ? 'guess' : 'ok'}">${PLAN_LABEL[k]}</span></td>` +
      `<td>${count[k].toLocaleString()}</td><td>${excelRow(i)}행</td><td>${escapeHtml(how)}</td></tr>`;
  });
  $('qgPreview').innerHTML = rows.length ? html : '';

  const note = $('qgCheckNote');
  note.className = count.none ? 'status warn' : 'status';
  note.textContent = !rows.length ? '처리할 행이 없습니다.'
    : `전체 ${rows.length.toLocaleString()}행을 처리합니다.` +
      (st.outliers.size ? ` 원본 좌표 중 ${st.outliers.size}건은 무리에서 동떨어져(0·타지역 등) 주소/참조로 대신 찾습니다.` : '') +
      (count.none ? ` 위치 정보가 없는 ${count.none}행은 참조 시트를 연결하면 채울 수 있습니다.` : '');
  $('qgRun').disabled = !rows.length;
  $('qgRun').textContent = `📍 좌표 만들기 (${rows.length.toLocaleString()}건)`;
}

// ====== 지오코딩 ======
async function kakao_(method, q) {
  const r = await callKakaoWithRetry(method, q);
  if (r.state === 'error') {
    if (++consecutiveErrors >= ERROR_LIMIT && !stopRequested) {
      stopRequested = true;
      $('qgWarn').classList.remove('hidden');
      $('qgWarn').textContent = '카카오 API 오류가 계속 나서 멈췄습니다. 하루 사용량 초과이거나 이 주소(도메인)가 카카오에 등록되지 않았을 수 있습니다. 처리된 행까지는 다운로드할 수 있습니다.';
    }
  } else consecutiveErrors = 0;
  return r;
}

/**
 * 1) 주소들(주 → 보조)을 변형까지 주소검색 → '정확'
 * 2) 그래도 없으면 '지역 + 장소명' 장소검색 → '추정' (사람이 확인해야 함)
 * 지역의 시군구와 다른 결과는 버린다 (동명 지번이 다른 군에 있는 경우).
 */
async function geocode(queries, name) {
  const key = queries.join('|') + '#' + name;
  if (cache.has(key)) return cache.get(key);

  const sgg = Addr.parse(region()).sgg;
  const inRegion = (addr) => Gate.check(addr, sgg) !== 'out';
  let res = null;

  outer:
  for (const q of queries) {
    for (const v of Addr.addressVariants(q)) {
      const r = await kakao_('address', v);
      if (stopRequested) break outer;
      if (r.state !== 'ok') continue;
      const hit = r.data.find((d) => inRegion(d.address_name));
      if (hit) { res = { level: '정확', lon: hit.x, lat: hit.y, found: hit.address_name }; break outer; }
    }
  }

  if (!res && name && !stopRequested) {
    const r = await kakao_('place', region() ? region() + ' ' + name : name);
    if (r.state === 'ok') {
      const inside = r.data.filter((p) => inRegion(p.address_name));
      // ponytail: 이름이 정확히 같은 후보가 없으면 1순위를 '추정'으로 채택 — 결과 표에서 사람이 확인
      const p = inside.find((x) => Addr.normalize(x.place_name) === Addr.normalize(name)) || inside[0];
      if (p) res = { level: '추정', lon: p.x, lat: p.y, found: `${p.place_name} (${p.road_address_name || p.address_name})` };
    }
  }

  if (!res) res = { level: '실패', found: '' };
  // 중지/오류로 끊긴 결과는 캐시하지 않는다 — 다시 실행하면 재시도되도록
  if (!stopRequested) cache.set(key, res);
  return res;
}

/** plan 대로 한 행의 결과를 만든다 */
async function resolveRow(idx) {
  const p = st.plans.get(idx) || plan(idx);
  const tail = p.note ? ` · ${p.note}` : '';
  if (p.kind === 'coord') {
    // 좌표와 주소가 가리키는 곳이 멀면 둘 중 하나가 틀린 것 — 사람이 보게 '확인'으로 둔다 (위치는 좌표 그대로)
    const qs = $('qgCompare').checked ? queriesOf(idx) : [];
    if (qs.length) {
      const r = await geocode(qs, '');
      const limit = parseFloat($('qgCompareM').value) || 300;
      const d = r.level === '정확' ? QuickGeo.distanceM(p.lon, p.lat, parseFloat(r.lon), parseFloat(r.lat)) : 0;
      if (d > limit) return { level: '확인', lon: p.lon, lat: p.lat, found: `좌표와 주소 위치가 ${Math.round(d).toLocaleString()}m 차이 · 주소: ${r.found}` };
    }
    return { level: '좌표', lon: p.lon, lat: p.lat, found: '원본 좌표' };
  }
  if (p.kind === 'ref') return { level: '참조', lon: p.lon, lat: p.lat, found: '참조 시트 좌표' + tail };
  if (p.kind === 'none') return { level: '실패', found: '위치 정보 없음' + tail };
  const r = await geocode(p.queries, p.name);
  return Object.assign({}, r, { found: (r.found || '') + (p.kind === 'refaddr' ? ' [참조 주소]' : '') + tail });
}

// ====== 2 → 3: 실행 ======
$('qgRun').addEventListener('click', async () => {
  if (running) return;
  running = true; stopRequested = false; consecutiveErrors = 0;
  ensureServices();
  const rows = targetRows();
  st.results = new Map();

  $('qgResult').classList.remove('hidden');
  $('qgDone').classList.add('hidden');
  $('qgWarn').classList.add('hidden');
  $('qgStop').classList.remove('hidden');
  $('qgRun').disabled = true;
  // 실행 중에 설정을 바꾸면 refreshCheck() 가 결과를 비워버린다 — 설정·파일 카드를 잠근다
  $('qgCheck').inert = true;
  $('qgUpload').inert = true;
  $('qgResult').scrollIntoView({ behavior: 'smooth', block: 'start' });

  let next = 0, done = 0;
  const worker = async () => {
    while (!stopRequested && next < rows.length) {
      const idx = rows[next++];
      const res = await resolveRow(idx);
      if (!stopRequested || res.level !== '실패') st.results.set(idx, res);
      done++;
      renderProgress(done, rows.length);
    }
  };
  renderProgress(0, rows.length);
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  running = false;
  $('qgRun').disabled = false;
  $('qgCheck').inert = false;
  $('qgUpload').inert = false;
  $('qgStop').classList.add('hidden');
  if (stopRequested && $('qgWarn').classList.contains('hidden')) {
    $('qgWarn').classList.remove('hidden');
    $('qgWarn').textContent = `중지했습니다. 처리된 ${st.results.size}건까지만 결과에 들어갑니다.`;
  }
  st.issues = rows.filter((i) => st.results.has(i) && isIssue(st.results.get(i)));
  renderSummary();
  renderIssues();
  $('qgDone').classList.remove('hidden');
});

$('qgStop').addEventListener('click', () => { stopRequested = true; });

function renderProgress(done, total) {
  $('qgFill').style.transform = `scaleX(${total ? done / total : 0})`;
  $('qgProgressText').textContent = `${done.toLocaleString()} / ${total.toLocaleString()}`;
}

function renderSummary() {
  const n = {};
  LEVELS.forEach((l) => { n[l] = 0; });
  st.results.forEach((r) => { n[r.level]++; });
  $('qgSummary').innerHTML =
    `<span class="ok">✔ 원본 좌표 ${n.좌표}</span><span class="ok">✔ 참조 ${n.참조}</span>` +
    `<span class="ok">✔ 주소 정확 ${n.정확}</span><span class="place">◐ 확인 ${n.확인}</span>` +
    `<span class="place">◐ 추정 ${n.추정}</span><span class="fail">✖ 실패 ${n.실패}</span>`;
}

/** 아직 확인이 필요한 결과인가 — 저장 시 '결과_에러'로 가는 기준과 같다 */
const isIssue = (r) => r.level === '추정' || r.level === '실패' || r.level === '확인';

function resultCell(r) {
  const cls = r.level === '추정' || r.level === '확인' ? 'guess' : r.level === '실패' ? 'fail' : 'ok';
  return `<span class="qg-level ${cls}">${r.level}</span><div class="qg-found">${escapeHtml(r.found)}</div>`;
}

/* 표를 다시 그리지 않고 행만 숨긴다 — 다른 행에 입력해 둔 주소가 지워지지 않게 */
function applyIssueFilter() {
  const only = $('qgOnlyUnresolved').checked;
  let remain = 0;
  $('qgIssues').querySelectorAll('tr[data-idx]').forEach((tr) => {
    const open = isIssue(st.results.get(parseInt(tr.dataset.idx, 10)));
    if (open) remain++;
    tr.classList.toggle('hidden', only && !open);
  });
  $('qgIssuesBadge').textContent = remain + '건';
}
$('qgOnlyUnresolved').addEventListener('change', applyIssueFilter);

function renderIssues() {
  $('qgIssuesWrap').classList.toggle('hidden', !st.issues.length);
  let html = '<tr><th>행</th><th>장소명</th><th>검색할 주소 (고쳐 쓰기)</th><th>결과</th><th></th></tr>';
  st.issues.forEach((idx) => {
    const r = st.results.get(idx);
    const p = st.plans.get(idx);
    const guess = r.input || (p && p.queries && p.queries[0]) || queriesOf(idx)[0] || nameOf(idx);
    html += `<tr data-idx="${idx}"><td>${excelRow(idx)}</td><td>${escapeHtml(nameOf(idx))}</td>` +
      `<td><input type="text" value="${escapeHtml(guess)}"></td>` +
      `<td>${resultCell(r)}</td>` +
      `<td><button class="secondary qg-retry">${r.level === '확인' ? '주소 위치로' : '다시 찾기'}</button>` +
      (r.level === '확인' ? ' <button class="secondary qg-keep">좌표 유지</button>' : '') + `</td></tr>`;
  });
  $('qgIssues').innerHTML = html;
  applyIssueFilter();
}

/* 다시 찾기: 입력한 글자를 주소로 먼저, 안 되면 장소 이름으로 검색 */
$('qgIssues').addEventListener('click', async (e) => {
  const tr = e.target.closest('tr');
  const idx = tr ? parseInt(tr.dataset.idx, 10) : NaN;
  // '확인' 행에서 원본 좌표가 맞다고 판단한 경우: 좌표를 그대로 두고 확인 완료로 바꾼다
  if (e.target.classList.contains('qg-keep')) {
    const cur = st.results.get(idx);
    const res = { level: '좌표', lon: cur.lon, lat: cur.lat, found: '원본 좌표 (확인함)' };
    st.results.set(idx, res);
    renderSummary();
    tr.cells[3].innerHTML = resultCell(res);
    e.target.remove();
    tr.querySelector('.qg-retry').textContent = '다시 찾기';
    applyIssueFilter();
    return;
  }
  if (!e.target.classList.contains('qg-retry')) return;
  const text = str(tr.querySelector('input').value);
  if (!text) return;
  ensureServices();
  stopRequested = false; consecutiveErrors = 0;
  e.target.disabled = true;
  e.target.textContent = '찾는 중…';
  const res = await geocode([QuickGeo.withRegion(text, region())], text);
  st.results.set(idx, Object.assign({ input: text }, res));
  renderSummary();
  // 이 행만 갱신한다 (표 전체를 다시 그리면 다른 행에 입력해 둔 주소가 사라진다)
  tr.cells[3].innerHTML = resultCell(res);
  e.target.disabled = false;
  e.target.textContent = '다시 찾기';
  applyIssueFilter();
});

// ====== 다운로드: 원본 시트 셀에 직접 쓰고, 결과 3개 시트를 뒤에 붙인다 ======
$('qgDownload').addEventListener('click', () => {
  const ws = st.ws, crs = crsSel.value;
  workbook.SheetNames.forEach((n) => toWritableStyles(workbook.Sheets[n]));

  const range = XLSX.utils.decode_range(ws['!ref'] || 'A1');
  const hr = st.r0 + st.headerRow;
  const cols = {};
  Object.keys(OUT).forEach((k) => {
    cols[k] = findHeaderCell(ws, hr, range, OUT[k]);
    if (cols[k] < 0) {
      cols[k] = ++range.e.c;
      ws[XLSX.utils.encode_cell({ r: hr, c: cols[k] })] = { t: 's', v: OUT[k] };
    }
  });

  const outValues = (res) => {
    const xy = res.lon ? project(res.lon, res.lat, crs) : null;
    return [xy ? QuickGeo.toEwkt(xy.x, xy.y, crs) : '', res.level, res.found || ''];
  };
  const fillOf = (res) => (FILL[res.level] ? { fill: { patternType: 'solid', fgColor: { rgb: FILL[res.level] } } } : undefined);

  st.results.forEach((res, idx) => {
    const r = st.r0 + idx;
    const vals = outValues(res), s = fillOf(res);
    [cols.geom, cols.level, cols.found].forEach((c, k) => { ws[XLSX.utils.encode_cell({ r, c })] = { t: 's', v: vals[k], s }; });
    if (r > range.e.r) range.e.r = r;
  });
  ws['!ref'] = XLSX.utils.encode_range(range);
  ws['!cols'] = ws['!cols'] || [];
  ws['!cols'][cols.geom] = { wch: 44 };
  ws['!cols'][cols.found] = { wch: 36 };

  // 결과 3개 시트: 처리 대상 행만. 저장용 통합문서를 복사해 붙이므로 다시 저장해도 쌓이지 않는다
  const group = buildGroup(crs);

  const out = Object.assign({}, workbook, {
    SheetNames: workbook.SheetNames.slice(),
    Sheets: Object.assign({}, workbook.Sheets),
  });
  Split.build([group]).forEach((part) => {
    const sheet = XLSX.utils.aoa_to_sheet(part.aoa);
    const at = [OUT.geom, OUT.level, OUT.found].map((name) => part.aoa[0].indexOf(name));
    part.tags.forEach((res, k) => {
      const s = res && fillOf(res);
      if (s) at.forEach((c) => { sheet[XLSX.utils.encode_cell({ r: k + 1, c })].s = s; });
    });
    sheet['!cols'] = [];
    sheet['!cols'][at[0]] = { wch: 44 };
    sheet['!cols'][at[2]] = { wch: 36 };
    const n = uniqueName(part.name, new Set(out.SheetNames));
    out.SheetNames.push(n);
    out.Sheets[n] = sheet;
  });

  writeBook(out, originalBaseName + '_geom.xlsx', { cellStyles: true });
  if (!window.XLSXStyle) {
    $('qgWarn').classList.remove('hidden');
    $('qgWarn').textContent = '서식 라이브러리를 못 불러와 색 채우기 없이 저장했습니다 (좌표 값은 정상).';
  }
});

/* 처리 대상 행 + 결과 3열을 Split.build 에 넘길 묶음으로 만든다 (엑셀 저장·CSV 공용) */
function buildGroup(crs) {
  const width = st.aoa.reduce((m, r) => Math.max(m, (r || []).length), 0);
  const pad = (r, n) => Array.from({ length: n }, (_, c) => (r && r[c] != null ? r[c] : ''));
  const head = pad(st.aoa[st.headerRow], width);
  // 원본에 이미 결과 열이 있으면 그 자리에 쓰고, 없으면 뒤에 붙인다
  const outAt = Object.keys(OUT).map((k) => {
    const c = head.findIndex((h) => str(h) === OUT[k]);
    return c >= 0 ? c : head.push(OUT[k]) - 1;
  });
  return {
    sheet: st.sheet.name,
    header: head,
    rows: targetRows().map((i) => {
      const res = st.results.get(i);
      const values = pad(st.aoa[i], head.length);
      if (res) {
        const xy = res.lon ? project(res.lon, res.lat, crs) : null;
        [xy ? QuickGeo.toEwkt(xy.x, xy.y, crs) : '', res.level, res.found || ''].forEach((v, k) => { values[outAt[k]] = v; });
      }
      return { no: excelRow(i), values, state: !res ? 'pending' : isIssue(res) ? 'error' : 'done', tag: res };
    }),
  };
}

// ====== 완료 행만 CSV: 원본시트/원본행 열 없이 제목줄+데이터. 엑셀에서 한글이 깨지지 않게 BOM 을 붙인다 ======
$('qgCsv').addEventListener('click', () => {
  const done = Split.build([buildGroup(crsSel.value)])[1]; // 결과_완료
  if (done.aoa.length < 2) { alert('완료된 행이 없습니다.'); return; }
  const csv = XLSX.utils.sheet_to_csv(XLSX.utils.aoa_to_sheet(done.aoa.map((r) => r.slice(2))));
  const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: originalBaseName + '_geom_완료.csv' });
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
});

function findHeaderCell(ws, r, range, name) {
  for (let c = range.s.c; c <= range.e.c; c++) {
    const cell = ws[XLSX.utils.encode_cell({ r, c })];
    if (cell && str(cell.v) === name) return c;
  }
  return -1;
}

function project(lon, lat, crs) {
  const lo = parseFloat(lon), la = parseFloat(lat);
  if (crs === 'EPSG:4326') return { x: lo, y: la };
  const [x, y] = proj4('EPSG:4326', crs, [lo, la]);
  return { x: Math.round(x * 1e4) / 1e4, y: Math.round(y * 1e4) / 1e4 };
}

/* 읽을 때의 스타일 형식({patternType, fgColor})을 xlsx-js-style 이 쓰는 형식
   ({fill:{...}})으로 바꾼다. 원본의 색 채우기를 살리기 위함 — 글꼴·테두리는
   커뮤니티판이 읽어오지 않아 유지되지 않는다. 두 번 불러도 안전하다. */
function toWritableStyles(ws) {
  Object.keys(ws).forEach((a) => {
    if (a[0] === '!') return;
    const s = ws[a].s;
    if (!s || s.fill) return;
    if (s.patternType && s.patternType !== 'none' && s.fgColor && s.fgColor.rgb) {
      ws[a].s = { fill: { patternType: 'solid', fgColor: { rgb: s.fgColor.rgb } } };
    } else delete ws[a].s;
  });
}

})();

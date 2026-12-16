/* split.js 테스트 — 값은 전부 가짜 데이터 */

test('Split.build — 완료/에러/미처리 분류와 사유 열', function () {
  var r = Split.build([{ sheet: 'A', header: ['이름', '주소'], rows: [
    { no: 2, values: ['가', '가짜로 1'], state: 'done', tag: 'd' },
    { no: 3, values: ['나', '가짜로 2'], state: 'error', reason: '검색 결과 없음', tag: 'e' },
    { no: 4, values: ['다', '가짜로 3'], state: 'pending', tag: 'p' }
  ] }], { reason: true });
  eq(r.map(function (p) { return p.name; }), ['결과_전체', '결과_완료', '결과_에러'], '시트 3개');
  eq(r[0].aoa, [['원본시트', '원본행', '이름', '주소'],
    ['A', 2, '가', '가짜로 1'], ['A', 3, '나', '가짜로 2'], ['A', 4, '다', '가짜로 3']], '전체는 미처리 포함 전부');
  eq(r[1].aoa.slice(1), [['A', 2, '가', '가짜로 1']], '완료는 done 만');
  eq(r[2].aoa, [['원본시트', '원본행', '사유', '이름', '주소'], ['A', 3, '검색 결과 없음', '나', '가짜로 2']], '에러는 error 만 + 사유');
  eq([r[0].tags, r[1].tags, r[2].tags], [['d', 'e', 'p'], ['d'], ['e']], 'tag 는 행과 같은 순서');
});

test('Split.build — 여러 시트의 열을 제목 이름으로 합친다', function () {
  var r = Split.build([
    { sheet: 'A', header: ['이름', '주소'], rows: [{ no: 2, values: ['가', '가짜로 1'], state: 'done' }] },
    { sheet: 'B', header: ['주소', '비고', '이름'], rows: [{ no: 5, values: ['가짜로 9', '메모', '라'], state: 'done' }] }
  ]);
  eq(r[0].aoa, [['원본시트', '원본행', '이름', '주소', '비고'],
    ['A', 2, '가', '가짜로 1', ''], ['B', 5, '라', '가짜로 9', '메모']], '순서가 달라도 이름으로 맞춤');
});

test('Split.build — 같은 제목·빈 제목 열은 덮어쓰지 않는다', function () {
  var r = Split.build([{ sheet: 'A', header: ['', '비고', '', '비고'], rows: [
    { no: 2, values: [1, 2, 3, 4], state: 'done' }
  ] }]);
  eq(r[0].aoa, [['원본시트', '원본행', '', '비고', '', '비고'], ['A', 2, 1, 2, 3, 4]], '네 값 모두 남음');
});

test('Split.build — 에러가 0건이어도 제목줄이 있고, 빈 줄은 뺀다', function () {
  var r = Split.build([{ sheet: 'A', header: ['주소'], rows: [
    { no: 2, values: ['가짜로 1'], state: 'done' },
    { no: 3, values: [''], state: 'pending' }
  ] }], { reason: true });
  eq(r[2].aoa, [['원본시트', '원본행', '사유', '주소']], '빈 에러 시트는 제목줄만');
  eq(r[0].aoa.length, 2, '빈 줄 제외');
});

test('Split.build — 중복은 전체·완료에서만 빠지고 에러는 전부 남는다', function () {
  var r = Split.build([{ sheet: 'A', header: ['주소'], rows: [
    { no: 2, values: ['가짜로 1'], state: 'error' },
    { no: 3, values: ['가짜로 1'], state: 'error', duplicate: true },
    { no: 4, values: ['가짜로 2'], state: 'done', duplicate: true }
  ] }]);
  eq([r[0].aoa.length - 1, r[1].aoa.length - 1, r[2].aoa.length - 1], [1, 0, 2], '전체 1 · 완료 0 · 에러 2');
});

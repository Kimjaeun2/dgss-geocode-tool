/* 다운로드 결과를 3개 시트(결과_전체 / 결과_완료 / 결과_에러)로 나누는 순수 로직.
   세 화면(상세·간편·PNU)이 같이 쓴다. API·DOM·XLSX 의존 없음 — test.html 에서
   단독 검증한다. 어떤 행이 완료이고 에러인지는 각 화면이 정해서 넘긴다.

   groups: [{ sheet: 원본 시트 이름, header: [제목...], rows: [row...] }]
   row:    { no: 엑셀 행번호, values: [header 순서의 값], state: 'done'|'error'|'pending',
             reason: 에러 사유, duplicate: 중복 제거 대상, tag: 색칠용으로 되돌려 받을 값 }
     - pending(중지 등으로 처리 못 함)은 결과_전체에만 들어간다.
     - duplicate 는 결과_전체·결과_완료에서만 빠진다. 에러 행은 전부 남긴다.
   options.reason: true 면 결과_에러에 '사유' 열을 둔다.
   반환:   [{ name, aoa, tags }] 항상 3개. tags[k] 는 aoa[k + 1] 행의 tag. */
(function (global) {
  'use strict';

  function str(v) { return v == null ? '' : String(v).trim(); }

  /**
   * 여러 시트의 열을 제목 이름으로 합친다. 한 시트 안에 같은 제목(빈 제목 포함)이
   * 여러 번 나오면 나온 순서대로 짝을 지어 값이 덮어써지지 않게 한다.
   * 반환: { header: 합친 제목줄, maps: 시트별 [원래 열 -> 합친 열] }
   */
  function mergeHeaders(headers) {
    var out = [], at = {};
    var maps = headers.map(function (header) {
      var seen = {};
      return Array.from(header, function (h) {
        var name = str(h);
        seen['$' + name] = (seen['$' + name] || 0) + 1;
        var key = '$' + seen['$' + name] + ':' + name;
        if (!(key in at)) { at[key] = out.length; out.push(name); }
        return at[key];
      });
    });
    return { header: out, maps: maps };
  }

  function build(groups, options) {
    var withReason = !!(options && options.reason);
    var merged = mergeHeaders(groups.map(function (g) { return g.header; }));
    var meta = ['원본시트', '원본행'];

    function part(name, extra) {
      return { name: name, aoa: [meta.concat(extra, merged.header)], tags: [] };
    }
    var all = part('결과_전체', []);
    var done = part('결과_완료', []);
    var error = part('결과_에러', withReason ? ['사유'] : []);

    groups.forEach(function (g, gi) {
      var map = merged.maps[gi];
      g.rows.forEach(function (row) {
        // 원본의 빈 줄은 결과에 넣지 않는다
        if (!row.values.some(function (v) { return str(v) !== ''; })) return;

        var values = merged.header.map(function () { return ''; });
        map.forEach(function (to, from) {
          var v = row.values[from];
          values[to] = v == null ? '' : v;
        });
        function add(target, extra) {
          target.aoa.push([g.sheet, row.no].concat(extra, values));
          target.tags.push(row.tag);
        }
        if (!row.duplicate) {
          add(all, []);
          if (row.state === 'done') add(done, []);
        }
        if (row.state === 'error') add(error, withReason ? [row.reason || ''] : []);
      });
    });

    return [all, done, error];
  }

  global.Split = { build: build };
})(window);

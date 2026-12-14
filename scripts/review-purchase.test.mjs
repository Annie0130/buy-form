import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const poolsSrc = fs.readFileSync(path.join(root, 'review-purchase-pools.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'review-purchase.html'), 'utf8');
const inline = html.split('<script>').pop().split('</script>')[0];

const BANS = [
  '有先看',
  '跟當初想像的差不多',
  '原本就想買剛好有',
  '這次選購',
  '哪裡有刮痕、磨損，店員都會直接指給我看',
  '小時',
  '分鐘',
  '現金',
  '刷卡',
  '分期',
  '轉帳',
  '匯款',
  '半天',
  '很久',
  '好久',
  '臨場',
  'Annie',
  '安妮',
  '貢丸',
];

function bare(s) {
  return String(s).trim().replace(/[。！？!?\s]+$/g, '');
}

const poolBox = {};
vm.createContext(poolBox);
vm.runInContext(poolsSrc, poolBox);
const data = poolBox.REVIEW_DATA;
assert.ok(data && data.pools, 'REVIEW_DATA missing');

const expectedCounts = { appraisal: 15, service: 15, price: 12, overall: 12, place: 8 };
for (const [group, n] of Object.entries(expectedCounts)) {
  assert.equal(data.pools[group].length, n, group + ' keyword count');
}

const seen = new Map();
let sentenceCount = 0;
for (const [group, rows] of Object.entries(data.pools)) {
  for (const [keyword, sentences] of rows) {
    assert.ok(sentences.length >= 8, `${group}/${keyword} has ${sentences.length}`);
    const local = new Set();
    for (const s of sentences) {
      sentenceCount++;
      const b = bare(s);
      assert.ok(b.length >= 12, `short (${b.length}) ${keyword}: ${s}`);
      assert.ok(/[。！？]$/.test(s.trim()), `missing end punctuation: ${s}`);
      assert.ok(!local.has(b), `duplicate in ${keyword}: ${s}`);
      local.add(b);
      assert.ok(!seen.has(b), `duplicate across pool: ${s}`);
      seen.set(b, keyword);
      for (const ban of BANS) assert.ok(!s.includes(ban), `${ban} in ${s}`);
      assert.ok(!s.startsWith('這次選購'), s);
    }
  }
}
for (const [keyword, sentences] of Object.entries(data.channel)) {
  assert.ok(sentences.length >= 8, `channel ${keyword} ${sentences.length}`);
  for (const s of sentences) {
    assert.ok(bare(s).length >= 12, s);
    for (const ban of BANS) assert.ok(!s.includes(ban), `${ban} in ${s}`);
  }
}
assert.ok(data.openings.length >= 10, 'openings');
assert.ok(data.eq.length >= 10, 'eq');
for (const s of data.eq) {
  assert.ok(s.includes('{n}'), s);
  assert.ok(!s.startsWith('這次選購'), s);
  for (const ban of BANS) assert.ok(!s.includes(ban), `${ban} in ${s}`);
}
for (const s of data.openings) {
  assert.ok(bare(s).length >= 12, s);
  assert.ok(!s.startsWith('這次選購'), s);
  for (const ban of BANS) assert.ok(!s.includes(ban), `${ban} in ${s}`);
}
assert.ok(sentenceCount >= 62 * 8, sentenceCount);

function loadPage(search) {
  const own = { value: '' };
  const preview = { textContent: '', innerHTML: '' };
  const boxes = {};
  const sandbox = {
    console,
    URLSearchParams,
    Intl,
    Date,
    performance: { now: () => 1 },
    location: { search },
  };
  sandbox.window = sandbox;
  sandbox.document = {
    addEventListener(type, fn) { sandbox._ready = fn; },
    getElementById(id) {
      if (id === 'own-text') return own;
      if (id === 'preview') return preview;
      if (id === 'eq-sec') return { classList: { add() {} } };
      if (id === 'eq-chips') return boxes['eq-chips'] || (boxes['eq-chips'] = { innerHTML: '' });
      if (id.startsWith('chips-')) {
        return boxes[id] || (boxes[id] = { innerHTML: '' });
      }
      return null;
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(poolsSrc, sandbox);
  vm.runInContext(inline, sandbox);
  sandbox._ready();
  sandbox._boxes = boxes;
  return sandbox;
}

function chipTexts(page, group) {
  const html = page._boxes['chips-' + group].innerHTML;
  return [...html.matchAll(/>([^<]+)<\/div>/g)].map(m => m[1]);
}

const dayA = loadPage('?date=2026-03-04');
const dayA2 = loadPage('?date=2026-03-04');
const dayB = loadPage('?date=2026-09-18');
const dayC = loadPage('?date=2026-12-01');
assert.equal(dayA.__dayKey(), '2026-03-04');
assert.equal(dayB.__dayKey(), '2026-09-18');

const groups = Object.keys(expectedCounts);
for (const g of groups) {
  const a = chipTexts(dayA, g);
  const a2 = chipTexts(dayA2, g);
  const b = chipTexts(dayB, g);
  assert.equal(JSON.stringify(a), JSON.stringify(a2), g + ' chips stable within a day');
  assert.notEqual(JSON.stringify(a), JSON.stringify(b), g + ' chips change across dates');
  assert.equal(a.length, { appraisal: 5, service: 5, price: 4, overall: 4, place: 3 }[g]);
}

const sampleKey = data.pools.appraisal[0][0];
const phrasesA = dayA.__dailyPhrases(sampleKey);
const phrasesB = dayB.__dailyPhrases(sampleKey);
assert.equal(phrasesA.length, 4);
assert.equal(JSON.stringify(phrasesA), JSON.stringify(dayA2.__dailyPhrases(sampleKey)));
assert.notEqual(JSON.stringify(phrasesA), JSON.stringify(phrasesB));
for (const s of phrasesA) assert.ok(data.pools.appraisal[0][1].includes(s));

// invalid date falls back to Taipei today
const today = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());
assert.equal(loadPage('?date=2026-02-31').__dayKey(), today);
assert.equal(loadPage('').__dayKey(), today);

const sel = {
  appraisal: ['商品狀況說明清楚', '實機可以試拍', '快門數有說明'],
  service: ['態度親切有耐心', '完全沒有壓迫感'],
  price: ['價格透明', '標價看得清楚', '標價就是結帳價', '價錢講得明白'],
  overall: ['會再來', '下次還會考慮', '會想再逛'],
  place: ['捷運過來方便', '店面好找'],
};

function gen(page, seed, extra = {}) {
  return page.__genForTest({
    seed,
    len: 'long',
    tone: 'casual',
    channel: '門市親自選購',
    sel,
    eq: extra.eq || [],
    own: extra.own || '',
    ...extra,
  });
}

const same = gen(dayA, 42);
assert.equal(same, gen(dayA, 42), 'same day + same seed is stable');
assert.notEqual(same, gen(dayB, 42), 'same seed, different day, different wording');
assert.notEqual(gen(dayA, 42), gen(dayC, 42));

const varied = new Set();
for (let seed = 1; seed <= 16; seed++) varied.add(gen(dayA, seed));
assert.ok(varied.size >= 10, `same-day variety too low: ${varied.size}`);

for (const text of varied) {
  assert.ok(text.length > 20, text);
  assert.ok((text.match(/[。！？]/g) || []).length <= 8, text);
  assert.ok(!text.startsWith('這次選購'), text);
  assert.ok(!/另外同時|另外另外|再來另外|除此之外而且/.test(text), text);
  for (const ban of BANS) assert.ok(!text.includes(ban), ban + ' in ' + text);
  // clustered price keywords contribute at most one sentence: the daily lines are unique,
  // so two of those exact lines should not both appear.
  const priceLines = ['價格透明', '標價看得清楚', '標價就是結帳價', '價錢講得明白']
    .flatMap(k => dayA.__dailyPhrases(k));
  const hits = priceLines.filter(line => text.includes(bare(line)));
  assert.ok(hits.length <= 1, 'cluster leaked: ' + hits.join(' | '));
}

const withEq = [];
for (let seed = 1; seed <= 40; seed++) {
  const text = gen(dayA, seed, { eq: ['Sony A7C'], len: 'long' });
  if (text.includes('Sony A7C')) withEq.push(text);
}
assert.ok(withEq.length >= 8, 'equipment name should appear often');
for (const text of withEq) {
  const first = text.split(/[。！？]/)[0];
  assert.ok(!first.includes('Sony A7C'), 'equipment sentence opened the review: ' + text);
  assert.ok(!text.startsWith('這次選購'), text);
}

// 長度：只選 1 個或 2 個關鍵字時，詳細 4–5 句、長篇 6–8 句且固定兩段
{
  const placeLines = data.pools.place.flatMap(([, ss]) => ss).map(bare);
  const placeKeys = data.pools.place.map(([k]) => k);
  const countPlace = text => placeLines.filter(l => text.includes(l)).length;
  const closings = data.closings || [];
  assert.ok(closings.length >= 12, 'closings pool');
  const sentenceList = text => text.split(/\n\n/).join('').split(/(?<=[。！？])/).map(x => x.trim()).filter(Boolean);
  const poolsAll = Object.keys(data.pools).flatMap(g => data.pools[g].map(([k]) => [g, k]));
  let checked = 0;
  for (const page of [dayA, dayB, dayC]) {
    for (const len of ['medium', 'long']) {
      for (const nPick of [1, 2]) {
        for (let seed = 1; seed <= 120; seed++) {
          const selOne = { appraisal: [], service: [], price: [], overall: [], place: [] };
          for (let j = 0; j < nPick; j++) {
            const [g, k] = poolsAll[(seed * 5 + j * 11) % poolsAll.length];
            if (!selOne[g].includes(k)) selOne[g].push(k);
          }
          const eq = seed % 3 === 0 ? ['Sony A7C'] : [];
          const channel = seed % 4 === 0 ? '門市親自選購' : '';
          const text = page.__genForTest({ seed, len, tone: 'casual', channel, sel: selOne, eq });
          const list = sentenceList(text);
          const n = list.length;
          if (len === 'medium') assert.ok(n >= 4 && n <= 5, '詳細 ' + nPick + ' chips -> ' + n + ': ' + text);
          else {
            assert.ok(n >= 6 && n <= 8, '長篇 ' + nPick + ' chips -> ' + n + ': ' + text);
            assert.equal(text.split('\n\n').length, 2, '長篇應分成兩段: ' + text);
          }
          const norm = list.map(x => x.replace(/[！？]$/, '。'));
          assert.equal(new Set(norm).size, norm.length, 'duplicate sentence: ' + text);
          const closeHits = closings.filter(c => text.includes(c.replace(/。$/, ''))).length;
          assert.ok(closeHits <= 1, 'closing more than once: ' + text);
          assert.ok(!text.startsWith('這次選購'), text);
          assert.ok(countPlace(text) <= 1, 'two place sentences: ' + text);
          checked++;
        }
      }
    }
  }
  assert.ok(checked >= 1400);
  // 同一個關鍵字（含購買方式）一篇最多一句：不可以再出現同關鍵字補句
  const kwPools = Object.values(data.pools).flat().concat(Object.entries(data.channel || {}))
    .map(([k, ss]) => [k, ss.map(bare)]);
  const kwOwners = text => {
    const counts = {};
    for (const sent of sentenceList(text)) {
      const b = bare(sent).replace(/[！？]$/, '。');
      for (const [k, ss] of kwPools) {
        if (ss.some(l => l === b || l.replace(/。$/, '') === b.replace(/。$/, ''))) counts[k] = (counts[k] || 0) + 1;
      }
    }
    return counts;
  };
  for (const page of [dayA, dayB, dayC]) {
    for (const len of ['medium', 'long']) {
      for (let seed = 1; seed <= 150; seed++) {
        const selD = { appraisal: [], service: [], price: [], overall: [], place: [] };
        for (let j = 0; j < 1 + (seed % 5); j++) {
          const [g, k] = poolsAll[(seed * 7 + j * 5) % poolsAll.length];
          if (!selD[g].includes(k)) selD[g].push(k);
        }
        const ch = ['', '門市親自選購', '先線上詢問再到店', '透過社群認識到店'][seed % 4];
        const text = page.__genForTest({ seed, len, tone: 'casual', channel: ch, sel: selD, eq: seed % 2 ? ['Sony A7C'] : [] });
        for (const [k, c] of Object.entries(kwOwners(text))) {
          assert.ok(c <= 1, 'same keyword twice (' + k + '): ' + text);
        }
      }
    }
  }

  // 一篇評論最多一句位置／交通（place 類）的句子；另外多測「選了兩個 place 關鍵字」的情況
  for (const page of [dayA, dayB, dayC]) {
    for (const len of ['medium', 'long']) {
      for (let seed = 1; seed <= 120; seed++) {
        const a = placeKeys[(seed * 3) % placeKeys.length];
        const b = placeKeys[(seed * 3 + 1 + (seed % 5)) % placeKeys.length];
        const selP = { appraisal: seed % 2 ? ['實機可以試拍'] : [], service: [], price: [], overall: [], place: a === b ? [a] : [a, b] };
        const text = page.__genForTest({ seed, len, tone: 'casual', channel: seed % 3 === 0 ? '門市親自選購' : '', sel: selP, eq: [] });
        assert.ok(countPlace(text) <= 1, 'two place sentences: ' + text);
        const n = sentenceList(text).length;
        if (len === 'medium') assert.ok(n >= 4 && n <= 5, '詳細 place -> ' + n + ': ' + text);
        else assert.ok(n >= 6 && n <= 8, '長篇 place -> ' + n + ': ' + text);
      }
    }
  }

}

// 跨關鍵字主題：價格、看實機／來店裡看，一篇各最多一句；開頭和結尾不能都推薦來店
{
  const sentenceList2 = text => text.split(/\n\n/).join('').split(/(?<=[。！？])/).map(x => x.trim()).filter(Boolean);
  const PRICE = ['價格','價錢','錢','CP','預算','標價','行情','划算','親民','公道','便宜'];
  const SEE = ['實機','來店裡看','到店裡看','店裡看','來看過','來看實機','看過實機','現場看'];
  const REC = ['值得自己來看看','可以來林相看看','可以來逛逛','值得來','建議走一趟','來店裡看一次','來店裡看看','自己來店裡看看','可以來看看'];
  const hits = (list, ws) => list.filter(x => ws.some(w => x.includes(w))).length;
  const poolsAll2 = Object.keys(data.pools).flatMap(g => data.pools[g].map(([k]) => [g, k]));
  let checked2 = 0;
  for (const page of [dayA, dayB, dayC]) {
    for (const len of ['medium', 'long']) {
      for (let seed = 1; seed <= 150; seed++) {
        const selT = { appraisal: [], service: [], price: [], overall: [], place: [] };
        for (let j = 0; j < 1 + (seed % 6); j++) {
          const [g, k] = poolsAll2[(seed * 3 + j * 7) % poolsAll2.length];
          if (!selT[g].includes(k)) selT[g].push(k);
        }
        const ch = ['', '門市親自選購', '先線上詢問再到店', '透過社群認識到店'][seed % 4];
        const text = page.__genForTest({ seed, len, tone: 'casual', channel: ch, sel: selT, eq: seed % 2 ? ['Sony A7C'] : [] });
        const list = sentenceList2(text);
        assert.ok(hits(list, PRICE) <= 1, 'two price sentences: ' + text);
        assert.ok(hits(list, SEE) <= 1, 'two see-the-real-thing sentences: ' + text);
        assert.ok(hits([list[0], list[list.length - 1]], REC) <= 1 || list.length < 2, 'opening and closing both recommend coming: ' + text);
        const n = list.length;
        if (len === 'medium') assert.ok(n >= 4 && n <= 5, '詳細 topic -> ' + n + ': ' + text);
        else assert.ok(n >= 6 && n <= 8, '長篇 topic -> ' + n + ': ' + text);
        checked2++;
      }
    }
  }
  assert.ok(checked2 >= 900);
}

assert.ok(html.includes("const GOOGLE_URL='https://g.page/r/CfH-b2fN5waSEAE/review'"));
assert.ok(html.includes('navigator.clipboard.writeText'));
assert.ok(html.includes('parseEq'));
assert.ok(!html.includes('index.html'));
assert.ok(!html.includes('簡短'));
assert.ok(!html.includes('own-text'));
assert.ok(!html.includes('id="own-text"'));
assert.ok(html.includes('onclick="setMode(this,\'len\',\'medium\')">詳細</div>'));
assert.ok(html.includes('lenMode=\'medium\''));
const stillShort = dayA.__genForTest({
  seed: 3,
  len: 'short',
  sel: { appraisal: ['商品狀況說明清楚'], service: ['態度親切有耐心'], price: [], overall: [], place: [] },
});
assert.ok(stillShort && !stillShort.startsWith('這次選購'), stillShort);

const formal = dayA.__genForTest({
  seed: 7,
  len: 'medium',
  tone: 'formal',
  sel: { appraisal: ['保固說明清楚'], service: [], price: [], overall: ['整體很滿意'], place: [] },
});
assert.ok(formal.length > 20, formal);
assert.ok(!formal.includes('很滿意') || formal.includes('相當滿意'));

console.log('review-purchase tests ok', {
  sentences: sentenceCount,
  dayA: dayA.__dayKey(),
  chipsA: groups.map(g => chipTexts(dayA, g).join('、')),
  sample: [...varied].slice(0, 3),
});

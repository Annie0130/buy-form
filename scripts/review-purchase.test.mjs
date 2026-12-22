// 購買評論頁測試：評論主體必須是客人自己寫的話，頁面不可再產生固定開頭、結尾或整句範本。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'review-purchase.html'), 'utf8');
const inline = html.split('<script>').pop().split('</script>')[0];

// 1. 不再載入句子庫，也沒有舊版會讓同一天評論撞句的固定句
assert(!html.includes('review-purchase-pools.js'), '不應再載入句子庫');
for (const s of ['整個過程很順利', '過程很自在', '推薦給大家', '選相機的過程很舒服', '每一台都有標價', 'DAY_SEED']) {
  assert(!html.includes(s), `不應出現固定句：${s}`);
}
assert(html.includes("https://g.page/r/CfH-b2fN5waSEAE/review"), 'Google 評論連結要保留');

// 2. 用假的 DOM 跑頁面程式
function makeDom(search) {
  const els = {};
  const el = (id) => (els[id] ||= {
    id, value: '', innerHTML: '', textContent: '', disabled: false,
    classList: { add() {}, remove() {}, toggle() {} },
  });
  return {
    els,
    ctx: {
      document: { getElementById: el },
      location: { search },
      URLSearchParams,
      navigator: {},
      window: { open() {} },
      setTimeout() {}, setInterval() {}, clearInterval() {},
      Math, String, Array, Object,
    },
  };
}
function run(search) {
  const { els, ctx } = makeDom(search);
  vm.createContext(ctx);
  vm.runInContext(inline + '\n;globalThis.__api={buildText,update,tagSel,eqSel};', ctx);
  return { els, api: ctx.__api };
}

// 沒寫自己的話：沒有評論、按鈕不能按
{
  const { els, api } = run('?eq=Sony%20A7C');
  assert.equal(api.buildText(), '');
  assert.equal(els['go-btn'].disabled, true);
  els['own-text'].value = '太短';
  api.update();
  assert.equal(els['go-btn'].disabled, true, '少於 10 個字不能送出');
}

// 寫了自己的話：評論以客人原文為主體，器材只補一次
for (let i = 0; i < 200; i++) {
  const { els, api } = run('?eq=Sony%20A7C');
  const own = '第一次買二手相機，店員很有耐心教我設定';
  els['own-text'].value = own;
  api.tagSel.push('標價清楚', '可以試拍');
  api.update();
  const out = els.preview.value;
  assert(out.includes(own), '評論要包含客人自己寫的話');
  assert.equal(out.split('Sony A7C').length - 1, 1, '器材只出現一次');
  assert(out.includes('標價清楚') && out.includes('可以試拍'), '選的標籤要加上去');
  assert(!out.includes('補充'), '評論裡不要出現「補充」字樣');
  assert.equal(els['go-btn'].disabled, false);
}

// 客人自己已經寫到型號：不再重複補器材
{
  const { els, api } = run('?eq=Sony%20A7C');
  els['own-text'].value = '這台 Sony A7C 拿起來很輕，很適合出門帶';
  api.update();
  assert.equal(els.preview.value.split('A7C').length - 1, 1);
}

// 測試用的 eq=test 不顯示成器材
{
  const { api } = run('?eq=test');
  assert.equal(api.eqSel.length, 0);
}

console.log('review-purchase tests ok');

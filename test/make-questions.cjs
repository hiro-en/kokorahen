// QUESTIONS.md を js/common.js から書き出す
const fs = require('fs');
const src = fs.readFileSync(process.argv[2] + '/js/common.js', 'utf8');
const window = {}; const location = { search: '', href: 'http://x/', origin: 'http://x', pathname: '/' };
const document = { querySelector: () => null, createElement: () => ({ style: {} }) };
new Function('window', 'location', 'document', 'URLSearchParams', src)(window, location, document, URLSearchParams);
const K = window.K;
const FIG = { classroom: '教室', cinema: '映画館', elevator: 'エレベーター', table: '飲み会のテーブル', mountain: '山' };
let out = '# お題一覧\n\nゲームに最初から入っているお題（全 ' + K.QUESTIONS.length + ' 問）。ロビーの「お題の追加と設定」で、出す分類を選べる。\nこのファイルは `js/common.js` から書き出したもの。お題を直すときは `js/common.js` を直す。\n';
K.CATS.forEach((c) => {
  const qs = K.QUESTIONS.filter((q) => q.cat === c.key);
  out += '\n## ' + c.name + '（' + qs.length + ' 問）\n\n' + c.note + '\n\n';
  qs.forEach((q) => {
    let r;
    if (q.type === 'body') r = '図：' + FIG[q.fig] + '';
    else if (q.scale) r = K.valueAt(q, 0) + ' 〜 ' + K.valueAt(q, 1);
    else r = q.left + ' 〜 ' + q.right;
    out += '- ' + q.title.replace('{name}', '◯◯') + '（' + r + '）' + (q.answer != null ? ' → 正解：' + (q.ansText || K.valueAt(q, (q.answer - q.scale.min) / (q.scale.max - q.scale.min))) : '') + '\n';
  });
});
fs.writeFileSync(process.argv[2] + '/QUESTIONS.md', out);
console.log(K.QUESTIONS.length, K.CATS.map((c) => c.name + K.QUESTIONS.filter((q) => q.cat === c.key).length).join(' '));

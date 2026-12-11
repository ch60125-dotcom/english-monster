/* 英語單字王：題庫解析與出題（瀏覽器與 Node 測試共用） */
(function (root) {
  'use strict';

  const POINTS = { c2e: 3, e2c: 3, listen: 3, spell: 4 };
  const PLAN_LISTEN = { c2e: 8, e2c: 6, listen: 6, spell: 10 };   // 20×3 + 10×4 = 100 分
  const PLAN_NOLISTEN = { c2e: 11, e2c: 9, listen: 0, spell: 10 };
  const ORDER = ['c2e', 'e2c', 'listen', 'spell'];   // 由易到難
  // 英語怪物挑戰賽 第一關：前 30 題中文選英文、後 10 題挖空填字母，每題 2.5 分，80 分過關
  const STAGE1 = { plan: { c2e: 30, spell: 10 }, points: { c2e: 2.5, spell: 2.5 }, total: 40, pass: 80, cloze: true };

  // ---------- 亂數（同一個種子一定出同樣的結果） ----------
  function hash(str) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return h >>> 0;
  }
  function rng(seed) {
    let a = (typeof seed === 'string' ? hash(seed) : seed) >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffle(arr, r) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); const t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }

  // ---------- 正規化 ----------
  // 英文比對：不分大小寫，忽略空白、連字號、句點、撇號
  function normEn(s) { return String(s || '').toLowerCase().replace(/[^a-z]/g, ''); }
  // 中文比對：去掉括號內容和「…」，用來判斷兩個詞是不是「意思太像」
  function normZh(s) {
    return String(s || '').replace(/[（(][^）)]*[）)]/g, '').replace(/[…\s]/g, '');
  }
  function zhParts(s) { return normZh(s).split(/[；;、/]/).filter(Boolean); }
  function similarZh(a, b) {
    const pa = zhParts(a), pb = zhParts(b);
    return pa.some(function (x) { return pb.indexOf(x) >= 0; });
  }

  // ---------- 題庫解析 ----------
  function parseBank(text) {
    const topics = [], words = [], seen = {};
    let cur = null;
    String(text || '').split(/\r?\n/).forEach(function (line) {
      line = line.trim();
      if (!line) return;
      if (line.charAt(0) === '#') { cur = { name: line.slice(1).trim(), words: [] }; topics.push(cur); return; }
      const parts = line.split('|').map(function (s) { return s.trim(); });
      if (parts.length < 2 || !parts[0] || !parts[1]) return;
      if (!cur) { cur = { name: '其他', words: [] }; topics.push(cur); }
      let en = parts[0], noSpell = false;
      if (en.charAt(0) === '*') { noSpell = true; en = en.slice(1).trim(); }
      const key = normEn(en) + '|' + normZh(parts[1]);
      if (seen[key]) return;   // 同年級重複的單字只留第一次
      const alts = (parts[2] || '').split(';').map(function (s) { return s.trim(); }).filter(Boolean);
      const letters = normEn(en).length;
      const w = {
        id: words.length, en: en, zh: parts[1], alts: alts, topic: topics.length - 1,
        spell: !noSpell && /^[A-Za-z][A-Za-z '\-]*$/.test(en) && letters >= 3 && letters <= 14
      };
      seen[key] = true;
      words.push(w); cur.words.push(w.id);
    });
    return { topics: topics, words: words };
  }

  // 顯示用：father 加上 (dad)
  function showEn(w) { return w.alts.length && w.alts[0].indexOf(w.en) < 0 ? w.en + ' (' + w.alts[0] + ')' : w.en; }

  // 和答案「容易兩個都對」的詞不能當錯誤選項
  function conflicts(a, b) {
    if (a.id === b.id) return true;
    const ea = [a.en].concat(a.alts).map(normEn), eb = [b.en].concat(b.alts).map(normEn);
    if (ea.some(function (x) { return eb.indexOf(x) >= 0; })) return true;
    return similarZh(a.zh, b.zh);
  }

  function pickDistractors(bank, ans, n, r) {
    const out = [];
    const ok = function (w) {
      return !conflicts(ans, w) && out.every(function (o) { return !conflicts(o, w); });
    };
    const same = shuffle(bank.topics[ans.topic].words, r).map(function (id) { return bank.words[id]; });
    same.forEach(function (w) { if (out.length < n && ok(w)) out.push(w); });
    if (out.length < n) {
      shuffle(bank.words, r).forEach(function (w) { if (out.length < n && ok(w)) out.push(w); });
    }
    return out;
  }

  // ---------- 出題 ----------
  // contestSeed：同一場次同一年級相同 → 大家考同樣的 30 個單字、同樣的選項
  // studentSeed：每個學生不同 → 題目順序（同題型內）與選項位置不同
  function makeQuiz(bank, opt) {
    const plan = opt.plan || (opt.listen ? PLAN_LISTEN : PLAN_NOLISTEN);
    const points = opt.points || POINTS;
    const rc = rng('C|' + opt.contestSeed), rs = rng('S|' + opt.studentSeed);
    // opt.exclude：要避開的字（團體賽用字，伺服器只給編碼）；英文或任何也算對的寫法符合就不出
    const ex = new Set(opt.exclude || []);
    const hit = function (w) { return [w.en].concat(w.alts).some(function (s) { return ex.has(hash(normEn(s))); }); };
    const pool = shuffle(ex.size ? bank.words.filter(function (w) { return !hit(w); }) : bank.words, rc);
    const used = {};    // 同一份考卷，英文相同的詞只出一次（例如 cold 寒冷的／感冒）
    const take = function (filter) {
      for (let i = 0; i < pool.length; i++) {
        const w = pool[i], k = normEn(w.en);
        if (used[k] || (filter && !filter(w))) continue;
        used[k] = true; return w;
      }
      return null;
    };
    const blocks = {};
    // 拼字題先挑（可拼的字比較少）
    // 挖空題只出單一個字、3～10 個字母（片語、太長的字不出）
    const spellOk = opt.cloze ? function (x) { return x.spell && /^[A-Za-z]{3,10}$/.test(x.en); } : function (x) { return x.spell; };
    ['spell', 'c2e', 'e2c', 'listen'].forEach(function (type) {
      blocks[type] = [];
      for (let i = 0; i < (plan[type] || 0); i++) {
        const w = take(type === 'spell' ? spellOk : null);
        if (!w) break;
        blocks[type].push(w);
      }
    });
    const qs = [];
    ORDER.forEach(function (type) {
      // 選項內容由場次決定（大家相同），順序由學生決定
      const items = blocks[type].map(function (w) {
        const q = { type: type, word: w.id, en: w.en, zh: w.zh, pts: points[type] };
        if (type !== 'spell') q.opts = [w].concat(pickDistractors(bank, w, 3, rc)).map(function (x) { return x.id; });
        return q;
      });
      shuffle(items, rs).forEach(function (q) {
        if (q.opts) q.opts = shuffle(q.opts, rs);
        if (q.type === 'spell' && opt.cloze) q.blanks = clozeBlanks(q.en, rs);
        qs.push(q);
      });
    });
    qs.forEach(function (q, i) { q.no = i + 1; });
    return qs;
  }

  // 拼字提示：e _ _ _ _ _ _ _ ，片語每個字都給首字母
  function spellHint(en) {
    return en.split(' ').map(function (part) {
      let first = true;
      return part.split('').map(function (ch) {
        if (!/[A-Za-z]/.test(ch)) return ch;
        if (first) { first = false; return ch; }
        return '_';
      }).join(' ');
    }).join('　　');
  }

  // 挖空：第一個字母一定給；3～4 個字母挖 1 格、5～7 個挖 2 格、8 個以上挖 3 格
  function clozeBlanks(en, r) {
    const n = en.length, k = n <= 4 ? 1 : n <= 7 ? 2 : 3;
    const idx = [];
    for (let i = 1; i < n; i++) idx.push(i);
    return shuffle(idx, r).slice(0, k).sort(function (a, b) { return a - b; });
  }
  // 把學生填的字母放回空格，組成完整的字
  function clozeWord(q, letters) {
    const a = q.en.split('');
    q.blanks.forEach(function (p, i) { a[p] = String((letters || [])[i] || ''); });
    return a.join('');
  }

  function checkSpell(bank, q, input) {
    if (q.blanks) return normEn(input) === normEn(q.en);   // 挖空題：一定要是這個字
    const x = normEn(input);
    if (!x) return false;
    const w = bank.words[q.word];
    if ([w.en].concat(w.alts).some(function (s) { return normEn(s) === x; })) return true;
    // 同年級裡中文完全一樣的其他寫法也算對（例如 by bike／ride a bike 都是騎腳踏車）
    return bank.words.some(function (o) { return normZh(o.zh) === normZh(w.zh) && [o.en].concat(o.alts).some(function (s) { return normEn(s) === x; }); });
  }

  function isRight(bank, q, ans) {
    if (ans == null || ans === '') return false;
    if (q.type === 'spell') return checkSpell(bank, q, ans);
    return Number(ans) === q.word;
  }

  const api = {
    POINTS: POINTS, STAGE1: STAGE1, PLAN_LISTEN: PLAN_LISTEN, PLAN_NOLISTEN: PLAN_NOLISTEN,
    hash: hash, rng: rng, shuffle: shuffle, normEn: normEn, normZh: normZh, similarZh: similarZh,
    parseBank: parseBank, showEn: showEn, conflicts: conflicts, makeQuiz: makeQuiz,
    spellHint: spellHint, checkSpell: checkSpell, isRight: isRight, clozeBlanks: clozeBlanks, clozeWord: clozeWord
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VK = api;
})(this);

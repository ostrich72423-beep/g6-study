/* 六年級學習站 — 預習・複習 */
(() => {
'use strict';

const $app = document.getElementById('app');
const $title = document.getElementById('title');
const $back = document.getElementById('backBtn');
const $set = document.getElementById('setBtn');
const $tabbar = document.getElementById('tabbar');

let CAT = null;            // data/index.json
const BANK = {};           // "math-kangxuan" -> data
let SESSION = null;        // current quiz
let RESULT = null;         // last graded quiz

/* ---------- utils ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
const MARKS = ['A','B','C','D','E','F'];
const TYPE_NAME = {single:'選擇題', tf:'是非題', fill:'填空題'};

/* ---------- cookies: 版本選擇 ---------- */
const Cookie = {
  get(k){ const m = document.cookie.match(new RegExp('(?:^|; )' + k + '=([^;]*)')); return m ? decodeURIComponent(m[1]) : null; },
  set(k, v){ document.cookie = `${k}=${encodeURIComponent(v)}; max-age=${60*60*24*400}; path=/; SameSite=Lax`; }
};
function verOf(subj){
  const avail = CAT.available[subj] || [];
  const c = Cookie.get('g6ver_' + subj);
  if (c && avail.includes(c)) return c;
  const def = CAT.subjects.find(s => s.id === subj).default;
  return avail.includes(def) ? def : avail[0];
}
const subjInfo = id => CAT.subjects.find(s => s.id === id);
const verName = v => CAT.versions[v] || v;

/* ---------- progress (localStorage) ---------- */
const Store = {
  KEY: 'g6_progress_v1',
  d: null,
  load(){ try { this.d = JSON.parse(localStorage.getItem(this.KEY)) || {}; } catch { this.d = {}; }
    this.d.units ||= {}; this.d.wrong ||= {}; this.d.tot ||= {n:0, ok:0}; return this; },
  save(){ try { localStorage.setItem(this.KEY, JSON.stringify(this.d)); } catch {} },
  unit(bk, uid){ return this.d.units[bk + ':' + uid] || null; },
  markRead(bk, uid){ const k = bk + ':' + uid; this.d.units[k] = {...(this.d.units[k] || {}), read: true}; this.save(); },
  recordQuiz(bk, uid, pct){ const k = bk + ':' + uid; const u = this.d.units[k] || {};
    u.best = Math.max(u.best ?? 0, pct); u.tries = (u.tries || 0) + 1; u.lastPct = pct; u.ts = Date.now(); this.d.units[k] = u; this.save(); },
  addTotals(n, ok){ this.d.tot.n += n; this.d.tot.ok += ok; this.save(); },
  setLast(o){ this.d.last = o; this.save(); },
  wrongAdd(bk, uid, qid){ const k = bk + ':' + qid; const w = this.d.wrong[k] || {bk, uid, qid, n:0}; w.n++; w.ts = Date.now(); this.d.wrong[k] = w; },
  wrongDel(bk, qid){ delete this.d.wrong[bk + ':' + qid]; },
  wrongList(){ return Object.values(this.d.wrong).sort((a,b) => b.ts - a.ts); }
};

/* ---------- data ---------- */
async function loadBank(subj, ver){
  const bk = `${subj}-${ver}`;
  if (BANK[bk]) return BANK[bk];
  const r = await fetch(`data/${bk}.json?v=4`);
  if (!r.ok) throw new Error('題庫載入失敗：' + bk);
  const d = await r.json();
  d.bk = bk;
  d.units.forEach(u => { u.questions ||= []; (u.extra || []).forEach(q => { q._extra = true; }); });
  BANK[bk] = d; return d;
}
const bankFor = subj => loadBank(subj, verOf(subj));
const unitQs = u => (u.questions || []).concat(u.extra || []);

function subjProgress(d){
  let done = 0, sum = 0;
  d.units.forEach(u => { const p = Store.unit(d.bk, u.id); if (p?.best != null) { done++; sum += p.best; } });
  return {done, total: d.units.length, pct: d.units.length ? Math.round(done / d.units.length * 100) : 0, avg: done ? Math.round(sum / done) : null};
}
const scoreBadge = p => p?.best == null ? (p?.read ? '<span class="badge">已預習</span>' : '') :
  `<span class="badge ${p.best >= 85 ? 'good' : p.best >= 60 ? 'mid' : 'low'}">${p.best} 分</span>`;
const pbar = pct => `<div class="pbar"><i style="width:${Math.max(0, Math.min(100, pct))}%"></i></div>`;

/* ---------- answer checking ---------- */
const toHalf = s => String(s).replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/　/g, ' ');
const norm = s => toHalf(s).trim().replace(/[\sˉ˙]+/g, '').replace(/[。．.]$/, '').toLowerCase();
function num(s){
  s = norm(s).replace(/,/g, '').replace(/^答[:：]?/, '');
  s = s.replace(/[^\d./又\-]+$/u, '');      // 去掉結尾單位（人、公分…）
  let m;
  if ((m = s.match(/^(-?\d+)又(\d+)\/(\d+)$/))) return +m[1] + (+m[2]) / (+m[3]);
  if ((m = s.match(/^(-?\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/))) return +m[2] ? +m[1] / +m[2] : null;
  if ((m = s.match(/^-?\d+(?:\.\d+)?$/))) return +s;
  return null;
}
function isCorrect(q, a){
  if (a == null || a === '') return false;
  if (q.type === 'single') return a === q.answer;
  if (q.type === 'tf') return a === q.answer;
  const u = norm(a);
  for (const acc of q.answer) {
    if (norm(acc) === u) return true;
    const x = num(acc), y = num(a);
    if (x != null && y != null && Math.abs(x - y) < 1e-9) return true;
  }
  return false;
}
function answerText(q, a){
  if (a == null || a === '') return '（沒有作答）';
  if (q.type === 'single') return `${MARKS[a]}. ${q.options[a]}`;
  if (q.type === 'tf') return a ? '○ 對' : '✕ 錯';
  return a;
}
const rightText = q => q.type === 'fill' ? q.answer[0] : answerText(q, q.answer);

/* ---------- chrome ---------- */
function chrome({title, back = false, tab = null, subj = null, focus = false}){
  $title.textContent = title;
  $back.hidden = !back;
  document.body.dataset.subj = subj || '';
  document.body.classList.toggle('focus', focus);
  $tabbar.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  window.scrollTo(0, 0);
}
function go(h){ if (location.hash === '#' + h) route(); else location.hash = h; }
$back.onclick = () => { if (history.length > 1) history.back(); else go('/'); };
$set.onclick = () => go('/settings');
$tabbar.onclick = e => { const b = e.target.closest('button'); if (!b) return;
  go({home:'/', wrong:'/wrong', stats:'/stats', settings:'/settings'}[b.dataset.tab]); };

/* ---------- views ---------- */
async function viewHome(){
  chrome({title:'六年級學習站', tab:'home'});
  const banks = await Promise.all(CAT.subjects.map(s => bankFor(s.id).catch(() => null)));
  const unitsDone = Object.values(Store.d.units).filter(u => u.best != null).length;
  const acc = Store.d.tot.n ? Math.round(Store.d.tot.ok / Store.d.tot.n * 100) + '%' : '—';
  const wrongN = Store.wrongList().length;
  const h = new Date().getHours();
  const hi = h < 11 ? '早安' : h < 14 ? '午安' : h < 18 ? '下午好' : '晚安';
  let html = `<section class="hero"><h2>${hi}！今天想讀哪一科？</h2><p>${esc(CAT.grade)}・預習看重點，複習做練習</p>
    <div class="stats">
      <button class="stat" data-go="/stats"><b>${unitsDone}</b><small>練過的單元</small></button>
      <button class="stat" data-go="/stats"><b>${acc}</b><small>正確率</small></button>
      <button class="stat" data-go="/wrong"><b>${wrongN}</b><small>待複習錯題</small></button>
    </div></section>`;
  const last = Store.d.last;
  if (last) {
    const d = banks[CAT.subjects.findIndex(s => s.id === last.subj)];
    const u = d && d.bk === last.bk && d.units.find(x => x.id === last.uid);
    if (u) html += `<button class="card tap resume" data-go="/unit/${last.subj}/${u.id}">
      <div class="ic">${subjInfo(last.subj).emoji}</div>
      <div class="tx"><small>繼續上次</small><b>${esc(subjInfo(last.subj).name)}｜${esc(u.no)} ${esc(u.title)}</b></div><span class="chev">›</span></button>`;
  }
  html += `<div class="sec-title">科目</div><div class="grid2">`;
  CAT.subjects.forEach((s, i) => {
    const d = banks[i];
    const p = d ? subjProgress(d) : null;
    html += `<button class="subj ${s.id}" data-go="/subj/${s.id}">
      <span class="ver">${esc(verName(verOf(s.id)))}</span>
      <span class="emo">${s.emoji}</span><span class="nm">${esc(s.name)}</span>
      <span class="meta">${d ? `${p.done}/${p.total} 單元練過` : '題庫準備中'}</span>${pbar(p ? p.pct : 0)}</button>`;
  });
  html += `</div>`;
  if (banks.some(Boolean)) html += `<div class="sec-title">綜合挑戰</div>
    <button class="card tap resume" id="mixBtn"><div class="ic">🎯</div><div class="tx"><b>四科混合 20 題</b><small>從練過或還沒練的單元隨機抽題</small></div><span class="chev">›</span></button>`;
  $app.innerHTML = html;
  const mb = document.getElementById('mixBtn');
  if (mb) mb.onclick = () => {
    const pool = [];
    banks.forEach(d => d && d.units.forEach(u => unitQs(u).forEach(q => pool.push({bk:d.bk, subj:d.subject, uid:u.id, q}))));
    startQuiz({title:'四科混合挑戰', items: shuffle(pool).slice(0, 20), mode:'mix'});
  };
}

async function viewSubject(subj){
  const s = subjInfo(subj); if (!s) return go('/');
  chrome({title: s.name, back:true, tab:'home', subj});
  let d; try { d = await bankFor(subj); } catch (e) { $app.innerHTML = `<div class="empty"><div class="e">📦</div>${esc(s.name)}題庫還在準備中</div>`; return; }
  const p = subjProgress(d);
  const qn = d.units.reduce((n, u) => n + unitQs(u).length, 0);
  let html = `<section class="subj-head"><h2>${s.emoji} ${esc(s.name)}</h2>
    <p>${esc(verName(d.version))}版・${esc(d.grade)}・${d.units.length} 個單元・${qn} 題</p>${pbar(p.pct)}</section>`;
  let g = null;
  d.units.forEach(u => {
    if (u.group && u.group !== g) { g = u.group; html += `<div class="group-title">${esc(g)}</div>`; }
    const pr = Store.unit(d.bk, u.id);
    html += `<button class="row" data-go="/unit/${subj}/${u.id}"><span class="no">${esc(u.no)}</span>
      <span class="tx"><b>${esc(u.title)}</b><small>${unitQs(u).length} 題${pr?.tries ? `・練習 ${pr.tries} 次` : ''}</small>${pr?.best != null ? pbar(pr.best) : ''}</span>${scoreBadge(pr)}<span class="chev">›</span></button>`;
  });
  html += `<p class="muted center">想換版本？到「版本」頁設定</p>`;
  $app.innerHTML = html;
}

async function viewUnit(subj, uid, tab){
  const s = subjInfo(subj); if (!s) return go('/');
  const d = await bankFor(subj);
  const u = d.units.find(x => x.id === uid); if (!u) return go('/subj/' + subj);
  chrome({title: `${u.no} ${u.title}`, back:true, tab:'home', subj});
  Store.setLast({subj, bk:d.bk, uid});
  tab = tab || 'learn';
  const qs = unitQs(u);
  const pr = Store.unit(d.bk, uid);
  let html = `<div class="seg"><button data-t="learn" class="${tab === 'learn' ? 'on' : ''}">📘 預習・重點</button><button data-t="quiz" class="${tab === 'quiz' ? 'on' : ''}">✏️ 複習・練習</button></div>`;
  if (tab === 'learn') {
    Store.markRead(d.bk, uid);
    const sm = u.summary || {};
    if (sm.intro) html += `<div class="intro">${esc(sm.intro)}</div>`;
    (sm.points || []).forEach((p, i) => html += `<div class="card point"><h3><span class="n">${i + 1}</span>${esc(p.title)}</h3><p>${esc(p.body)}</p></div>`);
    if (sm.terms?.length) html += `<div class="card"><h4>📌 重要名詞</h4><div class="terms">${sm.terms.map(t => `<div class="term"><b>${esc(t.term)}</b>：${esc(t.def)}</div>`).join('')}</div></div>`;
    if (sm.examples?.length) html += `<div class="card"><h4>🧮 例題</h4>${sm.examples.map(e => `<div class="ex"><div class="q">${esc(e.q)}</div><details><summary>看解法</summary><div class="a">${esc(e.a)}</div></details></div>`).join('')}</div>`;
    if (sm.mistakes?.length) html += `<div class="card mist"><h4>⚠️ 常見錯誤</h4><ul class="clean">${sm.mistakes.map(m => `<li>${esc(m)}</li>`).join('')}</ul></div>`;
    if (sm.tips?.length) html += `<div class="card tips"><h4>💡 讀書小技巧</h4><ul class="clean">${sm.tips.map(m => `<li>${esc(m)}</li>`).join('')}</ul></div>`;
    html += `<button class="btn" id="toQuiz">看完了，開始練習 ›</button>`;
  } else {
    const wrongHere = Store.wrongList().filter(w => w.bk === d.bk && w.uid === uid);
    const own = u.questions || [], ext = u.extra || [];
    html += `<div class="card center"><div class="muted">本版本 ${own.length} 題${ext.length ? `＋其他版本 ${ext.length} 題` : ''}${pr?.best != null ? `・最佳 ${pr.best} 分` : ''}</div></div>
      <div class="start">
        <button class="btn" data-n="10">隨機 10 題</button>
        ${qs.length > 20 ? `<button class="btn ghost" data-n="20">隨機 20 題</button>` : ''}
        <button class="btn ghost" data-n="0">本版本全部 ${own.length} 題（模擬考）</button>
        ${ext.length ? `<button class="btn ghost" data-n="-1">其他版本加強練習（隨機 ${Math.min(20, ext.length)} 題）</button>` : ''}
        ${wrongHere.length ? `<button class="btn ghost" id="redoWrong">重做本單元錯題（${wrongHere.length}）</button>` : ''}
      </div><p class="muted center">寫完全部再交卷，交卷後會逐題說明答錯的地方。</p>`;
  }
  $app.innerHTML = html;
  $app.querySelectorAll('.seg button').forEach(b => b.onclick = () => history.replaceState(null, '', `#/unit/${subj}/${uid}/${b.dataset.t}`) || viewUnit(subj, uid, b.dataset.t));
  const tq = document.getElementById('toQuiz'); if (tq) tq.onclick = () => go(`/unit/${subj}/${uid}/quiz`);
  $app.querySelectorAll('[data-n]').forEach(b => b.onclick = () => {
    const n = +b.dataset.n;
    const picked = n > 0 ? shuffle(qs).slice(0, n) : n < 0 ? shuffle(u.extra || []).slice(0, 20) : shuffle(u.questions || []);
    startQuiz({title:`${u.no} ${u.title}`, items: picked.map(q => ({bk:d.bk, subj, uid, q})), mode:'unit', unit:{bk:d.bk, uid}, subj});
  });
  const rw = document.getElementById('redoWrong');
  if (rw) rw.onclick = () => { const ids = new Set(Store.wrongList().filter(w => w.bk === d.bk && w.uid === uid).map(w => w.qid));
    startQuiz({title:'本單元錯題', items: qs.filter(q => ids.has(q.id)).map(q => ({bk:d.bk, subj, uid, q})), mode:'wrong', subj}); };
}

/* ---------- quiz ---------- */
function startQuiz(s){
  if (!s.items.length) return;
  SESSION = {...s, answers: new Array(s.items.length).fill(null), idx: 0};
  go('/quiz');
}
function viewQuiz(){
  const S = SESSION; if (!S) return go('/');
  const it = S.items[S.idx], q = it.q;
  chrome({title: S.title, back:true, subj: S.subj || it.subj, focus:true});
  document.body.dataset.subj = it.subj;
  const n = S.items.length, a = S.answers[S.idx];
  const answered = S.answers.filter(x => x != null && x !== '').length;
  let body = '';
  if (q.type === 'single') body = `<div class="opts">${q.options.map((o, i) => `<button class="opt ${a === i ? 'sel' : ''}" data-i="${i}"><span class="mk">${MARKS[i]}</span><span>${esc(o)}</span></button>`).join('')}</div>`;
  else if (q.type === 'tf') body = `<div class="opts tf"><button class="opt ${a === true ? 'sel' : ''}" data-tf="1">○ 對</button><button class="opt ${a === false ? 'sel' : ''}" data-tf="0">✕ 錯</button></div>`;
  else body = `<div class="fill"><input id="fillIn" type="text" inputmode="${q.answer.every(x => num(x) != null) ? 'decimal' : 'text'}" autocomplete="off" placeholder="輸入答案" value="${esc(a ?? '')}"><small>${q.answer.every(x => num(x) != null) ? '分數可寫成 3/4，帶分數寫成 1又1/2' : '直接輸入答案'}</small></div>`;
  const mixTag = S.mode !== 'unit' ? `<span class="qtype" style="margin-left:6px">${esc(subjInfo(it.subj)?.name || '')}</span>` : '';
  $app.innerHTML = `<div class="qhead">${pbar(answered / n * 100)}<small>${S.idx + 1} / ${n}</small></div>
    <div class="qcard${S._shown === S.idx ? ' still' : ''}"><span class="qtype">${TYPE_NAME[q.type]}</span>${mixTag}${q._extra ? '<span class="qtype" style="margin-left:6px">其他版本</span>' : ''}
      <div class="qtext">${esc(q.q)}</div>${body}</div>
    <div class="dots">${S.items.map((_, i) => `<button data-j="${i}" class="${S.answers[i] != null && S.answers[i] !== '' ? 'done' : ''} ${i === S.idx ? 'cur' : ''}">${i + 1}</button>`).join('')}</div>
    <div class="dock"><div class="in">
      <button class="btn ghost" id="prevQ" ${S.idx === 0 ? 'disabled' : ''}>‹ 上一題</button>
      ${S.idx < n - 1 ? `<button class="btn" id="nextQ">下一題 ›</button>` : `<button class="btn" id="submitQ">交卷</button>`}
    </div></div>`;
  S._shown = S.idx;
  const save = () => { const el = document.getElementById('fillIn'); if (el) S.answers[S.idx] = el.value.trim(); };
  $app.querySelectorAll('[data-i]').forEach(b => b.onclick = () => { S.answers[S.idx] = +b.dataset.i; viewQuiz(); });
  $app.querySelectorAll('[data-tf]').forEach(b => b.onclick = () => { S.answers[S.idx] = b.dataset.tf === '1'; viewQuiz(); });
  $app.querySelectorAll('[data-j]').forEach(b => b.onclick = () => { save(); S.idx = +b.dataset.j; viewQuiz(); });
  const fi = document.getElementById('fillIn');
  if (fi) { fi.oninput = save; fi.onkeydown = e => { if (e.key === 'Enter') { save(); (document.getElementById('nextQ') || document.getElementById('submitQ')).click(); } }; }
  document.getElementById('prevQ').onclick = () => { save(); S.idx--; viewQuiz(); };
  const nx = document.getElementById('nextQ'); if (nx) nx.onclick = () => { save(); S.idx++; viewQuiz(); };
  const sb = document.getElementById('submitQ'); if (sb) sb.onclick = () => {
    save();
    const left = S.answers.filter(x => x == null || x === '').length;
    if (left && !confirm(`還有 ${left} 題沒寫，確定要交卷嗎？`)) return;
    grade();
  };
}
function grade(){
  const S = SESSION;
  const rows = S.items.map((it, i) => ({...it, a: S.answers[i], ok: isCorrect(it.q, S.answers[i])}));
  const ok = rows.filter(r => r.ok).length;
  const pct = Math.round(ok / rows.length * 100);
  rows.forEach(r => r.ok ? (S.mode === 'wrong' && Store.wrongDel(r.bk, r.q.id)) : Store.wrongAdd(r.bk, r.uid, r.q.id));
  Store.addTotals(rows.length, ok);
  if (S.mode === 'unit') Store.recordQuiz(S.unit.bk, S.unit.uid, pct); else Store.save();
  RESULT = {title: S.title, rows, ok, pct, subj: S.subj, retry: S};
  SESSION = null;
  history.replaceState(null, '', '#/result'); route();
}
function reviewCard(r, i){
  const q = r.q;
  return `<div class="rv ${r.ok ? 'ok' : ''}"><div class="qq">${i != null ? `<b>${i + 1}.</b> ` : ''}${esc(q.q)}</div>
    ${q.type === 'single' ? `<div class="muted" style="margin-top:6px">${q.options.map((o, k) => `${MARKS[k]}. ${esc(o)}`).join('<br>')}</div>` : ''}
    <div class="ans">${r.a !== undefined && !r.ok ? `<div class="you">你的答案：${esc(answerText(q, r.a))}</div>` : ''}<div class="right">正確答案：${esc(rightText(q))}</div></div>
    <div class="explain"><b>解答說明</b>\n${esc(q.explain)}</div></div>`;
}
function viewResult(){
  const R = RESULT; if (!R) return go('/');
  chrome({title:'成績', back:true, subj: R.subj});
  const wrong = R.rows.filter(r => !r.ok);
  const msg = R.pct === 100 ? '全對！太厲害了 🎉' : R.pct >= 85 ? '很棒！再看一下錯的題目就完美了' : R.pct >= 60 ? '不錯喔，把錯題的說明看懂再練一次' : '先回去看重點，再挑戰一次吧 💪';
  let html = `<div class="score"><div class="big">${R.pct}</div><p>答對 ${R.ok} / ${R.rows.length} 題・${msg}</p></div>`;
  if (wrong.length) {
    html += `<div class="sec-title">答錯的題目與解答說明（${wrong.length}）</div>`;
    html += wrong.map(r => reviewCard(r, R.rows.indexOf(r))).join('');
  }
  html += `<details class="card"><summary><b>查看全部 ${R.rows.length} 題</b></summary><div style="margin-top:10px">${R.rows.map((r, i) => reviewCard(r, i)).join('')}</div></details>`;
  html += `<div class="dock"><div class="in">
    <button class="btn ghost" id="homeQ">回首頁</button>
    ${wrong.length ? `<button class="btn" id="redoQ">重做錯的 ${wrong.length} 題</button>` : `<button class="btn" id="againQ">再練一次</button>`}</div></div>`;
  $app.innerHTML = html;
  document.body.classList.add('focus');
  document.getElementById('homeQ').onclick = () => go('/');
  const rq = document.getElementById('redoQ');
  if (rq) rq.onclick = () => startQuiz({title:'錯題重練', items: wrong.map(r => ({bk:r.bk, subj:r.subj, uid:r.uid, q:r.q})), mode:'wrong', subj:R.subj});
  const aq = document.getElementById('againQ');
  if (aq) aq.onclick = () => startQuiz({...R.retry, items: shuffle(R.retry.items)});
}

/* ---------- 錯題本 ---------- */
async function viewWrong(filter){
  chrome({title:'錯題本', tab:'wrong'});
  const list = Store.wrongList();
  if (!list.length) { $app.innerHTML = `<div class="empty"><div class="e">🌟</div>目前沒有錯題<br>做練習時答錯的題目會自動收進來</div>`; return; }
  const items = [];
  for (const w of list) {
    const [subj, ver] = w.bk.split('-');
    let d; try { d = await loadBank(subj, ver); } catch { continue; }
    const u = d.units.find(x => x.id === w.uid); const q = u && unitQs(u).find(x => x.id === w.qid);
    if (q) items.push({bk:w.bk, subj, uid:w.uid, q, n:w.n, u});
  }
  filter = filter || 'all';
  const shown = items.filter(x => filter === 'all' || x.subj === filter);
  const counts = {}; items.forEach(x => counts[x.subj] = (counts[x.subj] || 0) + 1);
  let html = `<div class="filter"><button data-f="all" class="${filter === 'all' ? 'on' : ''}">全部 ${items.length}</button>${CAT.subjects.filter(s => counts[s.id]).map(s => `<button data-f="${s.id}" class="${filter === s.id ? 'on' : ''}">${s.name} ${counts[s.id]}</button>`).join('')}</div>`;
  html += `<button class="btn" id="wrongGo">重練這 ${Math.min(shown.length, 30)} 題</button><p class="muted center">重練答對就會從錯題本移除</p>`;
  html += shown.map(x => `<div class="muted" style="margin:10px 4px 4px">${esc(subjInfo(x.subj).name)}｜${esc(x.u.no)} ${esc(x.u.title)}${x.n > 1 ? `・錯 ${x.n} 次` : ''}</div>` + reviewCard({q:x.q, ok:false, a:undefined})).join('');
  $app.innerHTML = html;
  $app.querySelectorAll('[data-f]').forEach(b => b.onclick = () => viewWrong(b.dataset.f));
  document.getElementById('wrongGo').onclick = () => startQuiz({title:'錯題重練', items: shuffle(shown).slice(0, 30), mode:'wrong', subj: filter === 'all' ? null : filter});
}

/* ---------- 進度 ---------- */
async function viewStats(){
  chrome({title:'學習進度', tab:'stats'});
  let html = `<div class="card"><b>總作答</b> ${Store.d.tot.n} 題・答對 ${Store.d.tot.ok} 題${Store.d.tot.n ? `（${Math.round(Store.d.tot.ok / Store.d.tot.n * 100)}%）` : ''}</div>`;
  for (const s of CAT.subjects) {
    let d; try { d = await bankFor(s.id); } catch { continue; }
    const p = subjProgress(d);
    html += `<div class="card" style="--accent:var(--${s.id});--accent2:var(--${s.id}2)"><h4>${s.emoji} ${s.name}（${verName(d.version)}）・${p.done}/${p.total} 單元${p.avg != null ? `・平均 ${p.avg} 分` : ''}</h4>${pbar(p.pct)}
      <div style="margin-top:10px">${d.units.map(u => { const pr = Store.unit(d.bk, u.id);
        return `<button class="row" data-go="/unit/${s.id}/${u.id}" style="box-shadow:none;border:1px solid var(--line)"><span class="no">${esc(u.no)}</span><span class="tx"><b>${esc(u.title)}</b></span>${scoreBadge(pr) || '<span class="badge">未開始</span>'}</button>`; }).join('')}</div></div>`;
  }
  html += `<button class="btn ghost" id="resetAll" style="margin-top:8px">清除所有學習紀錄</button>`;
  $app.innerHTML = html;
  document.getElementById('resetAll').onclick = () => { if (confirm('確定清除全部成績和錯題本嗎？這無法復原。')) { localStorage.removeItem(Store.KEY); Store.load(); viewStats(); } };
}

/* ---------- 版本設定 ---------- */
function viewSettings(){
  chrome({title:'教科書版本', tab:'settings'});
  let html = `<div class="card"><p class="muted" style="margin:0 0 6px">選擇學校使用的版本，設定會記在這台裝置的瀏覽器裡。</p>`;
  CAT.subjects.forEach(s => {
    const avail = CAT.available[s.id] || [], cur = verOf(s.id);
    html += `<div class="ver-row"><span class="nm">${s.emoji} ${s.name}</span><div class="chips">${Object.keys(CAT.versions).map(v =>
      `<button class="chip ${v === cur ? 'on' : ''}" data-s="${s.id}" data-v="${v}" ${avail.includes(v) ? '' : 'disabled'}>${CAT.versions[v]}</button>`).join('')}</div></div>`;
  });
  html += `</div><p class="muted center">三個版本都可以選，請選孩子學校用的版本。<br>預設：國語南一、數學康軒、社會康軒、自然南一</p>`;
  $app.innerHTML = html;
  $app.querySelectorAll('.chip').forEach(b => b.onclick = () => { Cookie.set('g6ver_' + b.dataset.s, b.dataset.v); viewSettings(); });
}

/* ---------- router ---------- */
async function route(){
  const p = (location.hash.replace(/^#/, '') || '/').split('/').filter(Boolean);
  if (p[0] !== 'quiz' && SESSION && !confirm('要離開這次練習嗎？作答不會保存。')) { history.pushState(null, '', '#/quiz'); return; }
  if (p[0] !== 'quiz') SESSION = null;
  try {
    switch (p[0]) {
      case undefined: return await viewHome();
      case 'subj': return await viewSubject(p[1]);
      case 'unit': return await viewUnit(p[1], p[2], p[3]);
      case 'quiz': return viewQuiz();
      case 'result': return viewResult();
      case 'wrong': return await viewWrong();
      case 'stats': return await viewStats();
      case 'settings': return viewSettings();
      default: return go('/');
    }
  } catch (e) {
    console.error(e);
    $app.innerHTML = `<div class="empty"><div class="e">😵</div>載入失敗，請檢查網路後重新整理<br><small>${esc(e.message)}</small></div>`;
  }
}
document.addEventListener('click', e => { const t = e.target.closest('[data-go]'); if (t) { e.preventDefault(); go(t.dataset.go); } });
window.addEventListener('hashchange', route);

(async () => {
  Store.load();
  try { CAT = await (await fetch('data/index.json?v=4')).json(); }
  catch { $app.innerHTML = '<div class="empty"><div class="e">📡</div>無法載入，請確認網路連線</div>'; return; }
  route();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
})();

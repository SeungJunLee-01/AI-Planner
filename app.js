/* =========================================================
   AI 하루 플래너 - 화면 동작 코드
   데이터는 모두 이 휴대폰(브라우저 저장소)에만 저장돼요.
   ========================================================= */

// ---------- 1. 데이터 저장/불러오기 ----------
const KEY = 'aiPlanner.v1';
const PW_KEY = 'aiPlanner.pw';

function defaultData() {
  return {
    settings: { wakeTime: '07:00', sleepTime: '23:30', bufferMin: 10 },
    routines: [
      { id: uid(), name: '샤워', duration: 15, time: '' },
      { id: uid(), name: '아침 식사', duration: 20, time: '' },
      { id: uid(), name: '점심 식사', duration: 40, time: '12:00' },
      { id: uid(), name: '저녁 식사', duration: 40, time: '18:30' },
    ],
    tasks: [], // 할 일 목록 (deadline / good / want)
    templates: [], // 자주 쓰는 일정
    draft: null, // 작성 중인 계획 입력값
    plans: {}, // 날짜별 계획
    reviews: {}, // 날짜별 하루 평가
    coach: [], // 코치 대화
    pushSub: null, // 알림 구독 정보
    pushIds: {}, // 날짜별 예약된 알림 id
  };
}

let data = load();

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    return saved ? { ...defaultData(), ...saved } : defaultData();
  } catch (_) {
    return defaultData();
  }
}
function save() {
  localStorage.setItem(KEY, JSON.stringify(data));
}

// ---------- 2. 작은 도우미 함수 ----------
function uid() {
  return Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
}
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
function pad(n) {
  return String(n).padStart(2, '0');
}
function dateStr(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function addDays(ds, n) {
  const d = new Date(ds + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return dateStr(d);
}
function prettyDate(ds) {
  const d = new Date(ds + 'T00:00:00');
  const w = '일월화수목금토'[d.getDay()];
  const t = dateStr();
  const label = ds === t ? ' (오늘)' : ds === addDays(t, 1) ? ' (내일)' : ds === addDays(t, -1) ? ' (어제)' : '';
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${w}요일${label}`;
}
function toMin(t) {
  if (!t) return null;
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}
function nowTime() {
  const d = new Date();
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function $(sel) {
  return document.querySelector(sel);
}
function val(id) {
  const el = document.getElementById(id);
  return el ? el.value.trim() : '';
}
function num(id, def = 0) {
  const n = Number(val(id));
  return Number.isFinite(n) && val(id) !== '' ? n : def;
}
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), 2500);
}
function showLoading(text = 'AI가 생각하는 중...') {
  $('#loadingText').textContent = text;
  $('#loading').classList.remove('hidden');
}
function hideLoading() {
  $('#loading').classList.add('hidden');
}
function openModal(html) {
  $('#modalBody').innerHTML = html;
  $('#modal').classList.remove('hidden');
}
function closeModal() {
  $('#modal').classList.add('hidden');
}
$('#modal').addEventListener('click', (e) => {
  if (e.target.id === 'modal') closeModal();
});

const KIND_LABEL = {
  routine: '루틴', event: '일정', task: '할 일', reward: '보상', prep: '준비',
  travel: '이동', buffer: '여유', review: '평가',
};
const CHECKABLE = ['routine', 'event', 'task', 'reward'];
const MINOR = ['buffer', 'prep', 'travel'];

// 계획 항목에 "몇 분부터 몇 분까지"를 붙여요 (자정 넘는 시간도 처리)
function withMinutes(items) {
  let offset = 0;
  let last = -1;
  return items.map((it) => {
    let s = toMin(it.start) + offset;
    if (last >= 0 && s < last - 360) {
      offset += 1440;
      s += 1440;
    }
    let e = toMin(it.end) + offset;
    if (e < s) e += 1440;
    last = s;
    return { ...it, s, e };
  });
}
function itemDate(planDate, minutes) {
  const d = new Date(planDate + 'T00:00:00');
  d.setMinutes(minutes);
  return d;
}

// ---------- 3. 서버(AI) 부르기 ----------
async function api(path, body) {
  let pw = localStorage.getItem(PW_KEY) || '';
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-app-password': pw },
    body: JSON.stringify(body),
  });
  if (res.status === 401) {
    localStorage.removeItem(PW_KEY);
    askPassword();
    throw new Error('비밀번호를 다시 입력해주세요.');
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || '서버 오류가 났어요.');
  return json;
}

function askPassword() {
  openModal(`
    <h2>🔒 비밀번호</h2>
    <p class="muted">Vercel에 설정한 APP_PASSWORD를 입력하세요. 이 휴대폰에 기억돼요.</p>
    <input id="pwInput" type="password" placeholder="비밀번호" />
    <button class="btn" data-action="savePw">확인</button>
  `);
}

// ---------- 4. AI에게 보낼 "내 기록 요약" 만들기 ----------
function buildHistory() {
  const dates = Object.keys(data.plans).sort();
  const recent14 = dates.slice(-14);
  const recent7 = dates.slice(-7);

  // 예상 vs 실제 시간 (제목별 평균)
  const stat = {};
  for (const d of recent14) {
    for (const it of withMinutes(data.plans[d].items || [])) {
      if (!it.check || it.check.actual == null) continue;
      const k = it.title;
      stat[k] = stat[k] || { title: k, count: 0, planned: 0, actual: 0 };
      stat[k].count++;
      stat[k].planned += it.e - it.s;
      stat[k].actual += Number(it.check.actual);
    }
  }
  const timeStats = Object.values(stat)
    .map((x) => ({ title: x.title, count: x.count, avgPlannedMin: Math.round(x.planned / x.count), avgActualMin: Math.round(x.actual / x.count) }))
    .sort((a, b) => Math.abs(b.avgActualMin - b.avgPlannedMin) - Math.abs(a.avgActualMin - a.avgPlannedMin))
    .slice(0, 15);

  // 최근 7일 일정별 결과
  const records = [];
  for (const d of recent7) {
    for (const it of withMinutes(data.plans[d].items || [])) {
      if (!it.check) continue;
      records.push({
        date: d, title: it.title, kind: it.kind, plannedMin: it.e - it.s,
        actualMin: it.check.actual, done: it.check.done, score: it.check.score, reason: it.check.reason || undefined,
      });
    }
  }

  // 최근 3일 달성률
  const last3 = dates.filter((d) => d < dateStr()).slice(-3);
  let total = 0, done = 0;
  for (const d of last3) {
    for (const it of data.plans[d].items || []) {
      if (!CHECKABLE.includes(it.kind)) continue;
      total++;
      if (it.check && it.check.done) done++;
    }
  }
  const completionRate = total ? Math.round((done / total) * 100) : null;

  const reviews = Object.keys(data.reviews).sort().slice(-14).map((d) => ({ date: d, ...data.reviews[d] }));
  const replans = recent7.flatMap((d) => (data.plans[d].replans || []).map((r) => ({ date: d, reason: r.reason })));

  return { completionRate, timeStats, records, reviews, replanReasons: replans };
}

function openTasksForAI(selectedIds = []) {
  const open = data.tasks.filter((t) => !t.done);
  const map = (t) => ({
    title: t.name, type: t.type, deadline: t.deadline || undefined, frequency: t.frequency || undefined,
    durationMin: t.duration || undefined, importance: t.importance || undefined,
    selectedForToday: selectedIds.includes(t.id) || undefined,
  });
  return {
    deadlineTasks: open.filter((t) => t.type === 'deadline').sort((a, b) => (a.deadline || '9').localeCompare(b.deadline || '9')).map(map),
    goodToDo: open.filter((t) => t.type === 'good').map(map),
    wantToDo_rewardCandidates: open.filter((t) => t.type === 'want').map(map),
  };
}

// ---------- 5. 알림 ----------
let config = { pushEnabled: false, vapidPublicKey: null };
let localTimers = [];

function buildNotifications(plan) {
  const list = [];
  for (const it of withMinutes(plan.items || [])) {
    const start = itemDate(plan.date, it.s).getTime();
    const end = itemDate(plan.date, it.e).getTime();
    if (it.kind === 'prep') list.push({ at: start, title: '🧴 준비 시작', body: it.title, tag: 'p' + it.id });
    else if (it.kind === 'travel') list.push({ at: start, title: '🚶 출발할 시간이에요', body: it.title, tag: 't' + it.id });
    else if (it.kind === 'review') list.push({ at: start, title: '📝 오늘 평가할 시간이에요', body: '오늘 계획이 어땠는지 기록해요.', tag: 'r' + it.id });
    else if (CHECKABLE.includes(it.kind)) {
      if (it.kind === 'event' || it.kind === 'task') list.push({ at: start, title: '▶️ ' + it.title, body: `${it.start} ~ ${it.end}`, tag: 's' + it.id });
      list.push({ at: end, title: '✅ 완료 체크', body: `"${it.title}" 했나요? 눌러서 체크해요.`, tag: 'e' + it.id });
    }
  }
  return list.filter((n) => n.at > Date.now());
}

async function scheduleNotifications(plan) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const list = buildNotifications(plan);

  // 서버 알림(앱을 닫아도 옴)이 켜져 있으면 서버에 예약
  if (config.pushEnabled && data.pushSub) {
    try {
      const r = await api('/api/notify', {
        subscription: data.pushSub,
        notifications: list,
        cancelIds: data.pushIds[plan.date] || [],
      });
      data.pushIds[plan.date] = r.ids || [];
      save();
      return;
    } catch (e) {
      console.warn('서버 알림 예약 실패, 앱 안 알림으로 대신해요', e);
    }
  }
  scheduleLocal();
}

// 앱이 열려 있는 동안만 동작하는 알림
function scheduleLocal() {
  localTimers.forEach(clearTimeout);
  localTimers = [];
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  if (config.pushEnabled && data.pushSub) return; // 서버 알림을 쓰면 중복 방지
  const plan = data.plans[dateStr()];
  if (!plan) return;
  for (const n of buildNotifications(plan)) {
    const wait = n.at - Date.now();
    if (wait > 24 * 3600 * 1000) continue;
    localTimers.push(
      setTimeout(async () => {
        const reg = await navigator.serviceWorker.ready;
        reg.showNotification(n.title, { body: n.body, tag: n.tag, icon: '/icons/icon-192.png' });
      }, wait)
    );
  }
}

function urlB64ToUint8(base64) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

async function enableNotifications() {
  if (!('Notification' in window)) return toast('이 브라우저는 알림을 지원하지 않아요.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return toast('알림 권한이 거부됐어요. 휴대폰 설정에서 켜주세요.');

  if (config.pushEnabled && config.vapidPublicKey) {
    try {
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8(config.vapidPublicKey) });
      data.pushSub = sub.toJSON();
      save();
      toast('알림을 켰어요. 앱을 닫아도 알림이 와요.');
    } catch (e) {
      toast('서버 알림 연결 실패: ' + e.message);
    }
  } else {
    toast('알림을 켰어요. (앱이 열려 있을 때만 와요)');
  }
  const today = data.plans[dateStr()];
  if (today) scheduleNotifications(today);
  render();
}

// ---------- 6. 화면 상태 ----------
const ui = {
  tab: 'home',
  viewDate: dateStr(),
  taskType: 'deadline',
  analyzeText: '',
  checkDraft: null,
};

function setTab(tab) {
  ui.tab = tab;
  document.querySelectorAll('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  render();
  window.scrollTo(0, 0);
}

function render() {
  const titles = { home: 'AI 플래너', plan: '스케줄 짜기', tasks: '할 일 목록', records: '기록/분석', coach: 'AI 코치', settings: '설정' };
  $('#title').textContent = titles[ui.tab];
  const views = { home: viewHome, plan: viewPlan, tasks: viewTasks, records: viewRecords, coach: viewCoach, settings: viewSettings };
  $('#view').innerHTML = views[ui.tab]();
  if (ui.tab === 'coach') {
    const chat = $('#chatEnd');
    if (chat) chat.scrollIntoView();
  }
}

// ---------- 7. 홈 화면 ----------
function viewHome() {
  const d = ui.viewDate;
  const plan = data.plans[d];
  const isToday = d === dateStr();
  const nowMin = toMin(nowTime());
  let html = `
    <div class="between card">
      <button class="btn small ghost" data-action="prevDay">◀</button>
      <strong>${prettyDate(d)}</strong>
      <button class="btn small ghost" data-action="nextDay">▶</button>
    </div>`;

  if (!plan) {
    return html + `
      <div class="card empty">
        <p>이 날은 아직 계획이 없어요.</p>
        <button class="btn" data-action="goPlan">🗓️ 스케줄 짜기</button>
      </div>`;
  }

  const items = withMinutes(plan.items || []);
  const checkable = items.filter((i) => CHECKABLE.includes(i.kind));
  const doneCount = checkable.filter((i) => i.check && i.check.done).length;

  html += plan.comment ? `<div class="comment">🤖 ${esc(plan.comment)}</div>` : '';
  html += `<div class="card"><div class="between"><h2>시간표</h2><span class="muted">완료 ${doneCount}/${checkable.length}</span></div>`;

  // 여유 시간(buffer)은 화면에 보여주지 않아요 (빈칸으로만 남겨둬요)
  for (const it of items.filter((i) => i.kind !== 'buffer')) {
    const isNow = isToday && nowMin >= it.s && nowMin < it.e;
    const ended = (isToday && nowMin >= it.e) || d < dateStr();
    const needCheck = CHECKABLE.includes(it.kind) && ended && !it.check;
    const cls = ['timeline-item', isNow && 'now', MINOR.includes(it.kind) && 'minor', needCheck && 'need-check'].filter(Boolean).join(' ');
    let badges = `<span class="badge ${it.kind === 'reward' ? 'reward' : it.kind === 'review' ? 'review' : ''}">${KIND_LABEL[it.kind] || it.kind}</span>`;
    if (it.must) badges += `<span class="badge must">꼭</span>`;
    if (it.importance) badges += `<span class="badge">중요도 ${it.importance}</span>`;
    if (it.check) badges += it.check.done ? `<span class="badge done">✔ 완료 ${it.check.actual ?? ''}분</span>` : `<span class="badge fail">✘ 못함</span>`;

    let action = '';
    if (CHECKABLE.includes(it.kind)) action = `<button class="btn small ${needCheck ? '' : 'secondary'}" data-action="openCheck" data-id="${it.id}">${it.check ? '다시 체크' : '체크'}</button>`;
    if (it.kind === 'review') action = `<button class="btn small secondary" data-action="openReview">평가</button>`;

    html += `
      <div class="${cls}">
        <div class="time">${it.start} ~ ${it.end}</div>
        <div class="body editable" data-action="openEdit" data-id="${it.id}">
          <div class="title">${esc(it.title)} <span class="edit-hint">✏️</span></div>
          <div>${badges}</div>
          ${it.note ? `<div class="note">${esc(it.note)}</div>` : ''}
        </div>
        ${action ? `<div>${action}</div>` : ''}
      </div>`;
  }
  html += `<p class="muted">항목을 누르면 시간이나 내용을 고칠 수 있어요.</p>
    <button class="btn secondary" data-action="openEdit" data-id="">+ 항목 추가</button></div>`;

  html += `
    <div class="row">
      ${isToday ? `<button class="btn secondary" data-action="openReplan">🔄 다시 짜기</button>` : ''}
      <button class="btn" data-action="openReview">📝 하루 평가</button>
    </div>
    <button class="btn ghost" data-action="goPlan">이 날 계획 새로 짜기</button>`;
  return html;
}

function openCheck(id) {
  const plan = data.plans[ui.viewDate];
  const it = withMinutes(plan.items).find((x) => x.id === id);
  if (!it) return;
  const c = it.check || { done: true, actual: it.e - it.s, score: 3, reason: '' };
  ui.checkDraft = { id, done: c.done, score: c.score };
  openModal(`
    <h2>${esc(it.title)}</h2>
    <p class="muted">계획: ${it.start} ~ ${it.end} (${it.e - it.s}분)</p>
    <label>했나요?</label>
    <div class="scores" id="doneBtns">
      <button data-action="setDone" data-v="1" class="${c.done ? 'active' : ''}">했어요</button>
      <button data-action="setDone" data-v="0" class="${!c.done ? 'active' : ''}">못 했어요</button>
    </div>
    <label>실제 걸린 시간 (분)</label>
    <input id="chkActual" type="number" inputmode="numeric" value="${c.actual ?? ''}" />
    <label>이 일정 평가 (1 아쉬움 ~ 5 완벽)</label>
    <div class="scores" id="scoreBtns">
      ${[1, 2, 3, 4, 5].map((n) => `<button data-action="setScore" data-v="${n}" class="${c.score === n ? 'active' : ''}">${n}</button>`).join('')}
    </div>
    <label>어땠나요? 못 했거나 시간이 틀어졌다면 이유를 적어주세요</label>
    <textarea id="chkReason" placeholder="예: 유튜브 보다가 20분 늦게 시작함">${esc(c.reason)}</textarea>
    <button class="btn" data-action="saveCheck">저장</button>
    <button class="btn ghost" data-action="closeModal">취소</button>
  `);
}

function saveCheck() {
  const plan = data.plans[ui.viewDate];
  const it = plan.items.find((x) => x.id === ui.checkDraft.id);
  it.check = {
    done: ui.checkDraft.done,
    actual: val('chkActual') === '' ? null : num('chkActual'),
    score: ui.checkDraft.score,
    reason: val('chkReason'),
    at: new Date().toISOString(),
  };
  save();
  closeModal();
  render();
  toast('기록했어요!');
}

// ---------- 계획 직접 수정 ----------
// 자정을 넘긴 시간(예: 00:30)도 순서가 맞도록 기상 시간 기준으로 분을 계산해요
function sortKey(plan, t) {
  const m = toMin(t);
  const wake = toMin(plan.wakeTime || '05:00') - 120;
  return m < wake ? m + 1440 : m;
}
function sortPlanItems(plan) {
  plan.items.sort((a, b) => sortKey(plan, a.start) - sortKey(plan, b.start));
}

function openEdit(id) {
  const plan = data.plans[ui.viewDate];
  const isNew = !id;
  const it = isNew
    ? { start: nowTime(), end: nowTime(), title: '', kind: 'task', importance: 3, must: false, note: '' }
    : plan.items.find((x) => x.id === id);
  if (!it) return;
  ui.editId = id || null;
  const kinds = ['routine', 'event', 'task', 'reward', 'prep', 'travel', 'review'];
  openModal(`
    <h2>${isNew ? '+ 항목 추가' : '✏️ 항목 수정'}</h2>
    <label>제목</label><input id="edTitle" value="${esc(it.title)}" placeholder="예: 과제하기" />
    <div class="row">
      <div><label>시작</label><input id="edStart" type="time" value="${it.start}" /></div>
      <div><label>끝</label><input id="edEnd" type="time" value="${it.end}" /></div>
    </div>
    <p class="muted">시간을 바꿔도 다른 일정은 그대로 있어요.</p>
    <div class="row">
      <div><label>종류</label>
        <select id="edKind">${kinds.map((k) => `<option value="${k}" ${it.kind === k ? 'selected' : ''}>${KIND_LABEL[k]}</option>`).join('')}</select>
      </div>
      <div><label>중요도 (1~5)</label>
        <select id="edImp"><option value="">없음</option>${[1, 2, 3, 4, 5].map((n) => `<option ${Number(it.importance) === n ? 'selected' : ''}>${n}</option>`).join('')}</select>
      </div>
    </div>
    <label class="check"><input id="edMust" type="checkbox" ${it.must ? 'checked' : ''} /> 꼭 해야 함</label>
    <label>메모 (선택)</label><input id="edNote" value="${esc(it.note || '')}" />
    <button class="btn" data-action="saveEdit">저장</button>
    ${isNew ? '' : '<button class="btn danger" data-action="deleteItem">이 항목 삭제</button>'}
    <button class="btn ghost" data-action="closeModal">취소</button>
  `);
}

function saveEdit() {
  const plan = data.plans[ui.viewDate];
  const title = val('edTitle');
  const start = val('edStart');
  const end = val('edEnd');
  if (!title) return toast('제목을 적어주세요.');
  if (!start || !end) return toast('시작과 끝 시간을 넣어주세요.');
  if (start === end) return toast('시작과 끝 시간이 같아요.');
  const fields = {
    title, start, end, kind: val('edKind'),
    importance: val('edImp') ? Number(val('edImp')) : undefined,
    must: $('#edMust').checked, note: val('edNote'),
  };
  if (ui.editId) {
    Object.assign(plan.items.find((x) => x.id === ui.editId), fields);
  } else {
    plan.items.push({ id: uid(), ...fields });
  }
  sortPlanItems(plan);
  plan.editedAt = new Date().toISOString();
  save();
  scheduleNotifications(plan);
  closeModal();
  render();
  toast('수정했어요.');
}

function deleteItem() {
  if (!confirm('이 항목을 삭제할까요?')) return;
  const plan = data.plans[ui.viewDate];
  plan.items = plan.items.filter((x) => x.id !== ui.editId);
  save();
  scheduleNotifications(plan);
  closeModal();
  render();
  toast('삭제했어요.');
}

function openReplan() {
  openModal(`
    <h2>🔄 다시 짜기</h2>
    <p class="muted">지금(${nowTime()}) 이후 남은 일정만 다시 짜요.</p>
    <label>왜 다시 짜나요? 원하는 것도 같이 적어주세요</label>
    <textarea id="replanReason" placeholder="예: 회의가 1시간 늦게 끝났어. 운동은 빼고 과제는 꼭 넣어줘"></textarea>
    <label>지금 컨디션 (선택)</label>
    <select id="replanCondition">
      <option value="">선택 안 함</option><option>좋음</option><option>보통</option><option>피곤함</option><option>안 좋음</option>
    </select>
    <button class="btn" data-action="doReplan">AI로 다시 짜기</button>
    <button class="btn ghost" data-action="closeModal">취소</button>
  `);
}

async function doReplan() {
  const reason = val('replanReason');
  if (!reason) return toast('다시 짜는 이유를 적어주세요.');
  const condition = val('replanCondition');
  const d = dateStr();
  const plan = data.plans[d];
  const now = toMin(nowTime());
  closeModal();
  showLoading('남은 일정을 다시 짜는 중...');
  try {
    const items = withMinutes(plan.items);
    const r = await api('/api/ai', {
      mode: 'replan',
      context: {
        date: d, now: nowTime(), reason, condition: condition || undefined,
        sleepTime: data.settings.sleepTime, bufferMin: data.settings.bufferMin,
        currentPlan: items.map((i) => ({ start: i.start, end: i.end, title: i.title, kind: i.kind, must: i.must, importance: i.importance, status: i.check ? (i.check.done ? '완료' : '못함') : i.e <= now ? '지남' : '예정' })),
        tasks: openTasksForAI(),
        history: buildHistory(),
      },
    });
    const kept = items.filter((i) => i.e <= now).map(({ s, e, ...rest }) => rest);
    const fresh = (r.items || []).map((i) => ({ ...i, id: uid() }));
    plan.items = [...kept, ...fresh];
    plan.comment = r.comment || plan.comment;
    plan.replans = [...(plan.replans || []), { at: new Date().toISOString(), reason, condition }];
    save();
    scheduleNotifications(plan);
    render();
    toast('다시 짰어요!');
  } catch (e) {
    toast(e.message);
  } finally {
    hideLoading();
  }
}

function openReview() {
  const d = ui.viewDate;
  const r = data.reviews[d] || { score: 3, text: '', reason: '', condition: '' };
  ui.checkDraft = { score: r.score };
  openModal(`
    <h2>📝 ${prettyDate(d)} 평가</h2>
    <label>오늘 계획 점수 (1 ~ 5)</label>
    <div class="scores" id="scoreBtns">
      ${[1, 2, 3, 4, 5].map((n) => `<button data-action="setScore" data-v="${n}" class="${r.score === n ? 'active' : ''}">${n}</button>`).join('')}
    </div>
    <label>오늘 계획은 어땠나요?</label>
    <textarea id="revText" placeholder="좋았던 점, 아쉬웠던 점">${esc(r.text)}</textarea>
    <label>계획대로 못 했다면 왜 그랬나요?</label>
    <textarea id="revReason" placeholder="이 내용은 다음 계획을 짤 때 AI가 참고해요">${esc(r.reason)}</textarea>
    <label>컨디션 (선택)</label>
    <select id="revCondition">
      ${['', '좋음', '보통', '피곤함', '안 좋음'].map((c) => `<option value="${c}" ${r.condition === c ? 'selected' : ''}>${c || '선택 안 함'}</option>`).join('')}
    </select>
    <button class="btn" data-action="saveReview">저장</button>
    <button class="btn ghost" data-action="closeModal">취소</button>
  `);
}

function saveReview() {
  data.reviews[ui.viewDate] = {
    score: ui.checkDraft.score, text: val('revText'), reason: val('revReason'), condition: val('revCondition'),
  };
  save();
  closeModal();
  render();
  toast('평가를 저장했어요. 다음 계획에 반영할게요!');
}

// ---------- 8. 스케줄 짜기 화면 ----------
function getDraft() {
  if (!data.draft) {
    const tomorrowIfLate = new Date().getHours() >= 18 ? addDays(dateStr(), 1) : dateStr();
    data.draft = { date: tomorrowIfLate, wakeTime: data.settings.wakeTime, events: [], selectedTasks: [] };
  }
  return data.draft;
}

function viewPlan() {
  const dr = getDraft();
  const open = data.tasks.filter((t) => !t.done);
  const typeName = { deadline: '마감', good: '하면 좋은 일', want: '하고 싶은 일' };

  return `
    <div class="card">
      <h2>1. 날짜와 기상 시간</h2>
      <div class="row">
        <div><label>날짜</label><input id="dDate" type="date" value="${dr.date}" data-change="draftField" data-field="date" /></div>
        <div><label>기상 시간</label><input id="dWake" type="time" value="${dr.wakeTime}" data-change="draftField" data-field="wakeTime" /></div>
      </div>
      <p class="muted">기본 루틴 ${data.routines.length}개, 여유 시간 ${data.settings.bufferMin}분, 저녁 평가 시간은 자동으로 들어가요.</p>
    </div>

    <div class="card">
      <h2>2. 그날 일정 (${dr.events.length})</h2>
      ${dr.events.length ? dr.events.map((ev) => `
        <div class="list-item">
          <div class="grow">
            <div><strong>${esc(ev.name)}</strong> ${ev.must ? '<span class="badge must">꼭</span>' : ''}<span class="badge">중요도 ${ev.importance}</span></div>
            <div class="muted">${ev.start ? ev.start + ' 시작 · ' : ''}소요 ${ev.duration}분 · 준비 ${ev.prep}분 · 이동 ${ev.travel}분${ev.location ? ' · ' + esc(ev.location) : ''}</div>
          </div>
          <button class="btn small danger" data-action="removeEvent" data-id="${ev.id}">삭제</button>
        </div>`).join('') : '<p class="muted">아직 없어요. 아래에서 추가하세요.</p>'}
    </div>

    <div class="card">
      <h2>일정 추가</h2>
      ${data.templates.length ? `
        <label>자주 쓰는 일정 불러오기</label>
        <div class="row">
          <select id="tplSelect">${data.templates.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select>
          <button class="btn small secondary" style="flex:none" data-action="loadTemplate">불러오기</button>
          <button class="btn small danger" style="flex:none" data-action="deleteTemplate">삭제</button>
        </div>` : ''}
      <label>이름</label><input id="evName" placeholder="예: 학원, 회의, 친구 약속" />
      <div class="row">
        <div><label>시작 시간 (선택)</label><input id="evStart" type="time" /></div>
        <div><label>소요 시간(분)</label><input id="evDur" type="number" inputmode="numeric" placeholder="60" /></div>
      </div>
      <div class="row">
        <div><label>준비 시간(분)</label><input id="evPrep" type="number" inputmode="numeric" placeholder="0" /></div>
        <div><label>이동 시간(분)</label><input id="evTravel" type="number" inputmode="numeric" placeholder="0" /></div>
      </div>
      <label>장소 (선택)</label><input id="evLoc" placeholder="예: 강남역" />
      <div class="row">
        <div><label>중요도 (1~5)</label>
          <select id="evImp">${[1, 2, 3, 4, 5].map((n) => `<option ${n === 3 ? 'selected' : ''}>${n}</option>`).join('')}</select>
        </div>
        <div><label class="check" style="margin-top:28px"><input id="evMust" type="checkbox" /> 꼭 해야 함</label></div>
      </div>
      <button class="btn" data-action="addEvent">+ 일정 추가</button>
      <button class="btn secondary" data-action="saveTemplate">⭐ 자주 쓰는 일정으로 저장</button>
    </div>

    <div class="card">
      <h2>3. 할 일 목록에서 넣기</h2>
      <p class="muted">체크한 건 오늘 꼭 넣어요. 체크 안 해도 마감 가까운 일은 AI가 참고해요.</p>
      ${open.length ? open.map((t) => `
        <label class="check">
          <input type="checkbox" data-change="toggleSelTask" data-id="${t.id}" ${dr.selectedTasks.includes(t.id) ? 'checked' : ''} />
          <span><span class="badge">${typeName[t.type]}</span>${esc(t.name)}${t.deadline ? ` <span class="muted">(~${t.deadline})</span>` : ''}</span>
        </label>`).join('') : '<p class="muted">할 일 목록이 비어 있어요.</p>'}
    </div>

    <button class="btn" data-action="makePlan">🤖 AI로 계획 짜기</button>
    <button class="btn ghost" data-action="clearDraft">입력 초기화</button>
  `;
}

function readEventForm() {
  const name = val('evName');
  if (!name) {
    toast('일정 이름을 적어주세요.');
    return null;
  }
  return {
    id: uid(), name, start: val('evStart'), duration: num('evDur', 60), prep: num('evPrep', 0),
    travel: num('evTravel', 0), location: val('evLoc'), importance: num('evImp', 3), must: $('#evMust').checked,
  };
}

async function makePlan() {
  const dr = getDraft();
  if (data.plans[dr.date] && !confirm(`${prettyDate(dr.date)}에 이미 계획이 있어요. 새로 짤까요?`)) return;
  showLoading('AI가 하루 계획을 짜는 중... (30초 정도 걸려요)');
  try {
    const r = await api('/api/ai', {
      mode: 'plan',
      context: {
        date: dr.date,
        weekday: '일월화수목금토'[new Date(dr.date + 'T00:00:00').getDay()] + '요일',
        wakeTime: dr.wakeTime,
        sleepTime: data.settings.sleepTime,
        bufferMin: data.settings.bufferMin,
        routines: data.routines.map((r) => ({ name: r.name, durationMin: r.duration, preferredTime: r.time || undefined })),
        events: dr.events.map((e) => ({
          title: e.name, fixedStart: e.start || undefined, durationMin: e.duration, prepMin: e.prep,
          travelMin: e.travel, location: e.location || undefined, importance: e.importance, must: e.must,
        })),
        ...openTasksForAI(dr.selectedTasks),
        history: buildHistory(),
      },
    });
    data.plans[dr.date] = {
      date: dr.date, wakeTime: dr.wakeTime, comment: r.comment || '',
      items: (r.items || []).map((i) => ({ ...i, id: uid() })),
      inputs: dr.events, replans: [], createdAt: new Date().toISOString(),
    };
    data.draft = null;
    save();
    scheduleNotifications(data.plans[dr.date]);
    ui.viewDate = dr.date;
    setTab('home');
    toast('계획을 만들었어요!');
  } catch (e) {
    toast(e.message);
  } finally {
    hideLoading();
  }
}

// ---------- 9. 할 일 목록 화면 ----------
function viewTasks() {
  const t = ui.taskType;
  const items = data.tasks
    .filter((x) => x.type === t)
    .sort((a, b) => (a.done - b.done) || (a.deadline || '9').localeCompare(b.deadline || '9') || (b.importance || 0) - (a.importance || 0));
  const hint = {
    deadline: '기한이 있는 일. 계획을 짤 때 마감이 가까운 것부터 넣어요.',
    good: '기한은 없지만 꾸준히 하고 싶은 일 (예: 토익 공부).',
    want: '하고 싶은 일. 하기 싫은 일 뒤에 "보상"으로 배치돼요.',
  };
  return `
    <div class="seg">
      <button data-action="taskType" data-v="deadline" class="${t === 'deadline' ? 'active' : ''}">마감 있는 일</button>
      <button data-action="taskType" data-v="good" class="${t === 'good' ? 'active' : ''}">하면 좋은 일</button>
      <button data-action="taskType" data-v="want" class="${t === 'want' ? 'active' : ''}">하고 싶은 일</button>
    </div>
    <p class="muted">${hint[t]}</p>
    <div class="card">
      ${items.length ? items.map((x) => `
        <div class="list-item ${x.done ? 'done' : ''}">
          <input type="checkbox" data-change="toggleTaskDone" data-id="${x.id}" ${x.done ? 'checked' : ''} />
          <div class="grow">
            <div>${esc(x.name)}</div>
            <div class="muted">${[x.deadline && '마감 ' + x.deadline, x.frequency, x.duration && x.duration + '분', x.importance && '중요도 ' + x.importance].filter(Boolean).join(' · ')}</div>
          </div>
          <button class="btn small danger" data-action="deleteTask" data-id="${x.id}">삭제</button>
        </div>`).join('') : '<p class="empty">아직 없어요.</p>'}
    </div>
    <div class="card">
      <h2>추가하기</h2>
      <label>이름</label><input id="tName" placeholder="${t === 'deadline' ? '예: 보고서 제출' : t === 'good' ? '예: 토익 공부' : '예: 게임 1판'}" />
      ${t === 'deadline' ? `<label>마감일</label><input id="tDeadline" type="date" />` : ''}
      ${t === 'good' ? `<label>목표 빈도</label><input id="tFreq" placeholder="예: 주 3회, 매일" />` : ''}
      <div class="row">
        <div><label>${t === 'deadline' ? '총 예상 시간(분)' : '1회 시간(분)'}</label><input id="tDur" type="number" inputmode="numeric" /></div>
        ${t !== 'want' ? `<div><label>중요도 (1~5)</label><select id="tImp">${[1, 2, 3, 4, 5].map((n) => `<option ${n === 3 ? 'selected' : ''}>${n}</option>`).join('')}</select></div>` : ''}
      </div>
      <button class="btn" data-action="addTask">+ 추가</button>
    </div>
  `;
}

// ---------- 10. 기록/분석 화면 ----------
function dayStats(d) {
  const items = (data.plans[d]?.items || []).filter((i) => CHECKABLE.includes(i.kind));
  const done = items.filter((i) => i.check && i.check.done).length;
  return { total: items.length, done, rate: items.length ? Math.round((done / items.length) * 100) : 0 };
}

function viewRecords() {
  const dates = Object.keys(data.plans).sort().slice(-14).reverse();
  const h = buildHistory();
  const reviewDates = Object.keys(data.reviews).sort().reverse();

  return `
    <div class="card">
      <h2>최근 달성률</h2>
      ${dates.length ? dates.map((d) => {
        const s = dayStats(d);
        const r = data.reviews[d];
        return `<div class="bar-row"><span class="d">${d.slice(5)}</span><span class="bar"><i style="width:${s.rate}%"></i></span><span class="v">${s.rate}%${r ? ' · ★' + r.score : ''}</span></div>`;
      }).join('') : '<p class="muted">기록이 쌓이면 보여드릴게요.</p>'}
      ${h.completionRate != null ? `<p class="muted">최근 3일 평균 달성률: <strong>${h.completionRate}%</strong> ${h.completionRate < 60 ? '→ 다음 계획은 양을 줄이고 보상을 늘려요' : h.completionRate >= 85 ? '→ 잘하고 있어요! 조금씩 늘려볼게요' : ''}</p>` : ''}
    </div>

    <div class="card">
      <h2>예상 vs 실제 시간</h2>
      ${h.timeStats.length ? `
        <table class="stats">
          <tr><th>일정</th><th>횟수</th><th>예상</th><th>실제</th></tr>
          ${h.timeStats.map((x) => `<tr><td>${esc(x.title)}</td><td>${x.count}</td><td>${x.avgPlannedMin}분</td><td class="${x.avgActualMin > x.avgPlannedMin ? 'over' : ''}">${x.avgActualMin}분</td></tr>`).join('')}
        </table>` : '<p class="muted">일정을 체크할 때 실제 시간을 적으면 여기에 쌓여요.</p>'}
    </div>

    <div class="card">
      <h2>AI 조언</h2>
      ${ui.analyzeText ? `<div class="ai-text">${esc(ui.analyzeText)}</div>` : '<p class="muted">지금까지의 기록을 보고 개선 방법을 알려줘요.</p>'}
      <button class="btn secondary" data-action="analyze">🤖 조언 받기</button>
    </div>

    <div class="card">
      <h2>회고 모아보기</h2>
      ${reviewDates.length ? reviewDates.slice(0, 10).map((d) => {
        const r = data.reviews[d];
        return `<div class="list-item"><div class="grow"><div><strong>${d}</strong> ★${r.score}${r.condition ? ' · ' + esc(r.condition) : ''}</div>
          ${r.text ? `<div>${esc(r.text)}</div>` : ''}${r.reason ? `<div class="muted">못 한 이유: ${esc(r.reason)}</div>` : ''}</div></div>`;
      }).join('') : '<p class="muted">아직 회고가 없어요.</p>'}
      <button class="btn ghost" data-action="exportReviews">📄 회고 파일로 내보내기</button>
    </div>
  `;
}

function exportReviews() {
  const lines = ['AI 플래너 회고 기록', '=================', ''];
  const dates = [...new Set([...Object.keys(data.reviews), ...Object.keys(data.plans)])].sort();
  for (const d of dates) {
    const r = data.reviews[d];
    const fails = (data.plans[d]?.items || []).filter((i) => i.check && (i.check.reason || !i.check.done));
    if (!r && !fails.length) continue;
    lines.push(`[${d}] ${r ? '점수 ' + r.score + '/5' : ''} ${r?.condition ? '컨디션: ' + r.condition : ''}`);
    if (r?.text) lines.push('- 회고: ' + r.text);
    if (r?.reason) lines.push('- 못 지킨 이유: ' + r.reason);
    for (const f of fails) lines.push(`- ${f.title}: ${f.check.done ? '완료' : '못함'}${f.check.reason ? ' / ' + f.check.reason : ''}`);
    for (const rp of data.plans[d]?.replans || []) lines.push('- 다시 짠 이유: ' + rp.reason);
    lines.push('');
  }
  download(`회고_${dateStr()}.txt`, lines.join('\n'), 'text/plain');
}

function download(name, text, type) {
  const blob = new Blob([text], { type: type + ';charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function analyze() {
  showLoading('기록을 분석하는 중...');
  try {
    const r = await api('/api/ai', { mode: 'analyze', context: { ...buildHistory(), routines: data.routines } });
    ui.analyzeText = r.text;
    render();
  } catch (e) {
    toast(e.message);
  } finally {
    hideLoading();
  }
}

// ---------- 11. AI 코치 화면 ----------
function viewCoach() {
  const msgs = data.coach;
  return `
    <div class="between" style="margin-bottom:8px">
      <span class="muted">내 기록을 보고 평가하고 조언해줘요.</span>
      ${msgs.length ? `<button class="btn small ghost" data-action="clearCoach">대화 지우기</button>` : ''}
    </div>
    <div class="chat">
      ${msgs.length ? msgs.map((m) => `<div class="msg ${m.role}">${esc(m.content)}</div>`).join('') : `
        <div class="card muted">예시 질문<br>· 이번 주 나 어땠어?<br>· 아침에 자꾸 늦는데 어떻게 하지?<br>· 토익 공부를 꾸준히 하려면?</div>`}
      <div id="chatEnd"></div>
    </div>
    <div class="chat-input">
      <textarea id="coachInput" placeholder="코치에게 물어보기"></textarea>
      <button class="btn" data-action="sendCoach">보내기</button>
    </div>
  `;
}

async function sendCoach() {
  const text = val('coachInput');
  if (!text) return;
  data.coach.push({ role: 'user', content: text });
  save();
  render();
  showLoading('코치가 답하는 중...');
  try {
    const today = data.plans[dateStr()];
    const r = await api('/api/ai', {
      mode: 'coach',
      messages: data.coach,
      context: {
        ...buildHistory(),
        todayPlan: today ? today.items.map((i) => ({ start: i.start, end: i.end, title: i.title, kind: i.kind, check: i.check })) : null,
        routines: data.routines,
        tasks: openTasksForAI(),
      },
    });
    data.coach.push({ role: 'assistant', content: r.text });
    save();
    render();
  } catch (e) {
    data.coach.pop();
    save();
    render();
    toast(e.message);
  } finally {
    hideLoading();
  }
}

// ---------- 12. 설정 화면 (기본 루틴 포함) ----------
function viewSettings() {
  const s = data.settings;
  const notif = 'Notification' in window ? Notification.permission : 'unsupported';
  return `
    <div class="card">
      <h2>기본 루틴</h2>
      <p class="muted">매일 계획에 자동으로 들어가요.</p>
      ${data.routines.map((r) => `
        <div class="list-item">
          <div class="grow"><strong>${esc(r.name)}</strong> <span class="muted">${r.duration}분${r.time ? ' · ' + r.time + ' 무렵' : ''}</span></div>
          <button class="btn small danger" data-action="deleteRoutine" data-id="${r.id}">삭제</button>
        </div>`).join('')}
      <label>이름</label><input id="rName" placeholder="예: 스트레칭" />
      <div class="row">
        <div><label>소요 시간(분)</label><input id="rDur" type="number" inputmode="numeric" placeholder="15" /></div>
        <div><label>선호 시간 (선택)</label><input id="rTime" type="time" /></div>
      </div>
      <button class="btn secondary" data-action="addRoutine">+ 루틴 추가</button>
    </div>

    <div class="card">
      <h2>기본값</h2>
      <div class="row">
        <div><label>기본 기상 시간</label><input id="sWake" type="time" value="${s.wakeTime}" /></div>
        <div><label>취침 시간</label><input id="sSleep" type="time" value="${s.sleepTime}" /></div>
      </div>
      <label>일정 사이 여유 시간(분)</label><input id="sBuffer" type="number" inputmode="numeric" value="${s.bufferMin}" />
      <button class="btn" data-action="saveSettings">저장</button>
    </div>

    <div class="card">
      <h2>알림</h2>
      <p class="muted">상태: ${notif === 'granted' ? '켜짐' : notif === 'denied' ? '차단됨 (휴대폰 설정에서 허용 필요)' : notif === 'unsupported' ? '지원 안 함' : '꺼짐'}
      · ${config.pushEnabled ? '앱을 닫아도 알림 가능' : '앱이 열려 있을 때만 알림 (서버 알림 미설정)'}</p>
      <button class="btn secondary" data-action="enableNotif">🔔 알림 켜기</button>
      <button class="btn ghost" data-action="testNotif">테스트 알림 보내기</button>
    </div>

    <div class="card">
      <h2>데이터</h2>
      <p class="muted">데이터는 이 휴대폰에만 있어요. 가끔 백업해두세요.</p>
      <button class="btn ghost" data-action="exportAll">💾 전체 백업 내보내기</button>
      <label>백업 파일 불러오기</label>
      <input id="importFile" type="file" accept="application/json" data-change="importAll" />
      <button class="btn ghost" data-action="changePw">🔒 비밀번호 다시 입력</button>
    </div>
    <button class="btn ghost" data-action="goHome">← 홈으로</button>
  `;
}

// ---------- 13. 버튼 동작 연결 ----------
const actions = {
  closeModal,
  savePw() {
    localStorage.setItem(PW_KEY, val('pwInput'));
    closeModal();
    toast('비밀번호를 저장했어요.');
  },
  changePw: askPassword,
  goHome: () => setTab('home'),
  goPlan() {
    const dr = getDraft();
    dr.date = ui.viewDate >= dateStr() ? ui.viewDate : dr.date;
    save();
    setTab('plan');
  },
  prevDay() { ui.viewDate = addDays(ui.viewDate, -1); render(); },
  nextDay() { ui.viewDate = addDays(ui.viewDate, 1); render(); },

  openCheck: (el) => openCheck(el.dataset.id),
  setDone(el) {
    ui.checkDraft.done = el.dataset.v === '1';
    document.querySelectorAll('#doneBtns button').forEach((b) => b.classList.toggle('active', b === el));
  },
  setScore(el) {
    ui.checkDraft.score = Number(el.dataset.v);
    document.querySelectorAll('#scoreBtns button').forEach((b) => b.classList.toggle('active', b === el));
  },
  saveCheck,
  openReplan,
  doReplan,
  openReview,
  openEdit: (el) => openEdit(el.dataset.id),
  saveEdit,
  deleteItem,
  saveReview,

  addEvent() {
    const ev = readEventForm();
    if (!ev) return;
    getDraft().events.push(ev);
    save();
    render();
    toast('일정을 추가했어요.');
  },
  removeEvent(el) {
    const dr = getDraft();
    dr.events = dr.events.filter((e) => e.id !== el.dataset.id);
    save();
    render();
  },
  saveTemplate() {
    const ev = readEventForm();
    if (!ev) return;
    data.templates.push({ ...ev, id: uid() });
    save();
    render();
    toast('자주 쓰는 일정에 저장했어요.');
  },
  loadTemplate() {
    const t = data.templates.find((x) => x.id === val('tplSelect'));
    if (!t) return;
    $('#evName').value = t.name;
    $('#evStart').value = t.start || '';
    $('#evDur').value = t.duration;
    $('#evPrep').value = t.prep;
    $('#evTravel').value = t.travel;
    $('#evLoc').value = t.location || '';
    $('#evImp').value = t.importance;
    $('#evMust').checked = t.must;
    toast('불러왔어요. 확인 후 "일정 추가"를 누르세요.');
  },
  deleteTemplate() {
    data.templates = data.templates.filter((x) => x.id !== val('tplSelect'));
    save();
    render();
  },
  makePlan,
  clearDraft() {
    data.draft = null;
    save();
    render();
  },

  taskType(el) { ui.taskType = el.dataset.v; render(); },
  addTask() {
    const name = val('tName');
    if (!name) return toast('이름을 적어주세요.');
    data.tasks.push({
      id: uid(), type: ui.taskType, name, deadline: val('tDeadline'), frequency: val('tFreq'),
      duration: val('tDur') ? num('tDur') : null, importance: val('tImp') ? num('tImp') : null, done: false,
    });
    save();
    render();
  },
  deleteTask(el) {
    data.tasks = data.tasks.filter((t) => t.id !== el.dataset.id);
    save();
    render();
  },

  analyze,
  exportReviews,
  sendCoach,
  clearCoach() {
    if (!confirm('대화를 모두 지울까요?')) return;
    data.coach = [];
    save();
    render();
  },

  addRoutine() {
    const name = val('rName');
    if (!name) return toast('이름을 적어주세요.');
    data.routines.push({ id: uid(), name, duration: num('rDur', 15), time: val('rTime') });
    save();
    render();
  },
  deleteRoutine(el) {
    data.routines = data.routines.filter((r) => r.id !== el.dataset.id);
    save();
    render();
  },
  saveSettings() {
    data.settings = { wakeTime: val('sWake') || '07:00', sleepTime: val('sSleep') || '23:30', bufferMin: num('sBuffer', 10) };
    save();
    toast('저장했어요.');
  },
  enableNotif: enableNotifications,
  async testNotif() {
    if (Notification.permission !== 'granted') return toast('먼저 알림을 켜주세요.');
    const reg = await navigator.serviceWorker.ready;
    reg.showNotification('🔔 테스트 알림', { body: '알림이 잘 와요!', icon: '/icons/icon-192.png' });
  },
  exportAll() {
    download(`ai-planner-backup_${dateStr()}.json`, JSON.stringify(data, null, 2), 'application/json');
  },
};

const changes = {
  draftField(el) {
    getDraft()[el.dataset.field] = el.value;
    save();
  },
  toggleSelTask(el) {
    const dr = getDraft();
    const id = el.dataset.id;
    dr.selectedTasks = el.checked ? [...new Set([...dr.selectedTasks, id])] : dr.selectedTasks.filter((x) => x !== id);
    save();
  },
  toggleTaskDone(el) {
    const t = data.tasks.find((x) => x.id === el.dataset.id);
    if (t) t.done = el.checked;
    save();
    render();
  },
  importAll(el) {
    const file = el.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result);
        if (!confirm('지금 데이터를 백업 파일 내용으로 바꿀까요?')) return;
        data = { ...defaultData(), ...parsed };
        save();
        render();
        toast('불러왔어요.');
      } catch (_) {
        toast('백업 파일이 올바르지 않아요.');
      }
    };
    reader.readAsText(file);
  },
};

document.addEventListener('click', (e) => {
  const tabBtn = e.target.closest('.tabbar button');
  if (tabBtn) return setTab(tabBtn.dataset.tab);
  const el = e.target.closest('[data-action]');
  if (el && actions[el.dataset.action]) actions[el.dataset.action](el);
});
document.addEventListener('change', (e) => {
  const el = e.target.closest('[data-change]');
  if (el && changes[el.dataset.change]) changes[el.dataset.change](el);
});
$('#settingsBtn').addEventListener('click', () => setTab('settings'));

// 앱으로 돌아올 때마다 화면 새로고침 (지금 할 일 표시 갱신)
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && (ui.tab === 'home')) render();
});
setInterval(() => { if (ui.tab === 'home' && !document.hidden && $('#modal').classList.contains('hidden')) render(); }, 60 * 1000);

// ---------- 14. 시작 ----------
async function start() {
  if ('serviceWorker' in navigator) {
    try {
      await navigator.serviceWorker.register('/sw.js');
    } catch (e) {
      console.warn('서비스 워커 등록 실패', e);
    }
  }
  try {
    const r = await fetch('/api/config');
    if (r.ok) config = await r.json();
  } catch (_) {}
  render();
  scheduleLocal();
  if (!localStorage.getItem(PW_KEY)) askPassword();
}
start();

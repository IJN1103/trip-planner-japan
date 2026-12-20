import './style.css';
import * as DB from './db.js';
import * as G from './google.js';
import * as F from './free.js';

// Google 지도 키가 없으면(결제 없는 무료 요금제) OpenStreetMap 기반 무료 모드로 동작
const FREE = !G.mapsConfigured;

// ------------------------------------------------------------------
// 유틸
// ------------------------------------------------------------------
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const COLORS = ['#ff6b4a', '#2f80ed', '#16a34a', '#a855f7', '#f59e0b', '#0ea5e9', '#e11d48', '#14b8a6'];
const DAY_COLORS = ['#ff6b4a', '#2f80ed', '#16a34a', '#a855f7', '#f59e0b', '#0ea5e9', '#e11d48', '#14b8a6', '#64748b', '#d946ef'];
const MODE_ICON = { TRANSIT: '🚇', WALK: '🚶', DRIVE: '🚗' };
const MODE_LABEL = { TRANSIT: '대중교통', WALK: '도보', DRIVE: '자동차' };
// 화면 모드: auto(화면 폭에 맞춤) / mobile(컴퓨터에서도 휴대폰 화면) / desktop
const wideScreen = () => window.matchMedia('(min-width: 900px)').matches;
const layoutPref = () => localStorage.getItem('tp.layout') || 'auto';
const isDesktop = () => document.documentElement.classList.contains('desk');
function applyLayout() {
  const pref = layoutPref();
  const desk = pref === 'desktop' || (pref === 'auto' && wideScreen());
  document.documentElement.classList.toggle('desk', desk);
  document.documentElement.classList.toggle('frame', !desk && wideScreen());
}
function setLayout(pref) {
  const before = isDesktop();
  localStorage.setItem('tp.layout', pref);
  applyLayout();
  if (before !== isDesktop()) route(); // 지도 등 화면 구성을 다시 그림
}
applyLayout();

function parseDay(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
function fmtDay(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function shortDay(s) { const d = parseDay(s); return `${d.getMonth() + 1}/${d.getDate()} (${WEEK[d.getDay()]})`; }
function longDay(s) { const d = parseDay(s); return `${d.getMonth() + 1}월 ${d.getDate()}일 ${WEEK[d.getDay()]}요일`; }
function fmtDur(sec) {
  const m = Math.max(1, Math.round(sec / 60));
  if (m < 60) return `${m}분`;
  return `${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ''}`;
}
function fmtDist(m) { return m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)}km` : `${m}m`; }
function stars(r) {
  if (r == null) return '';
  const full = Math.round(r * 2) / 2;
  let s = '';
  for (let i = 1; i <= 5; i++) s += i <= full ? '★' : (i - 0.5 === full ? '⯪' : '☆');
  return s;
}
function ratingHtml(r, n) {
  if (r == null) return '';
  return `<span class="rating"><span class="star">★</span> ${r.toFixed(1)}${n ? ` <span class="muted">(${n.toLocaleString()})</span>` : ''}</span>`;
}
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

// ------------------------------------------------------------------
// 사용자(닉네임) — 로그인 없이 이 기기에 저장
// ------------------------------------------------------------------
function loadMe() {
  let me = null;
  try { me = JSON.parse(localStorage.getItem('tp.me') || 'null'); } catch { /* ignore */ }
  if (!me || !me.id) me = { id: DB.randomId(12), name: '', color: COLORS[Math.floor(Math.random() * COLORS.length)] };
  return me;
}
const me = loadMe();
function saveMe() { localStorage.setItem('tp.me', JSON.stringify(me)); }
saveMe();

function recentTrips() {
  try { return JSON.parse(localStorage.getItem('tp.recent') || '[]'); } catch { return []; }
}
function rememberTrip(id, trip) {
  const list = recentTrips().filter((t) => t.id !== id);
  list.unshift({ id, title: trip.title, startDate: trip.startDate, endDate: trip.endDate });
  localStorage.setItem('tp.recent', JSON.stringify(list.slice(0, 20)));
}
function hiddenFeatured() { try { return JSON.parse(localStorage.getItem('tp.hiddenFeatured') || '[]'); } catch { return []; } }
function forgetTrip(id) {
  localStorage.setItem('tp.recent', JSON.stringify(recentTrips().filter((t) => t.id !== id)));
}

// ------------------------------------------------------------------
// 토스트
// ------------------------------------------------------------------
function toast(msg, { action, onAction, ms = 3500 } = {}) {
  const root = $('#toasts');
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<span>${msg}</span>${action ? `<button>${esc(action)}</button>` : ''}`;
  if (action) el.querySelector('button').onclick = () => { onAction?.(); el.remove(); };
  root.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); }, ms);
}

// ------------------------------------------------------------------
// 바텀시트 (모바일 뒤로가기 버튼으로 닫힘)
// ------------------------------------------------------------------
const sheets = [];
function openSheet(html, { onClose, className = '', locked = false } = {}) {
  const wrap = document.createElement('div');
  wrap.className = `sheet-wrap ${className}`;
  wrap.innerHTML = `<div class="sheet-backdrop"></div>
    <div class="sheet" role="dialog" aria-modal="true">
      <div class="sheet-handle"><span></span></div>
      <div class="sheet-content">${html}</div>
    </div>`;
  $('#sheet-root').appendChild(wrap);
  document.body.classList.add('sheet-open');
  requestAnimationFrame(() => wrap.classList.add('open'));
  const entry = { el: wrap, onClose, locked };
  sheets.push(entry);
  history.pushState({ sheet: sheets.length }, '');

  if (!locked) {
    wrap.querySelector('.sheet-backdrop').onclick = () => closeSheet();
    // 손잡이를 아래로 끌어서 닫기
    const sheet = wrap.querySelector('.sheet');
    const handle = wrap.querySelector('.sheet-handle');
    let startY = null, dy = 0;
    handle.addEventListener('touchstart', (e) => { startY = e.touches[0].clientY; dy = 0; sheet.style.transition = 'none'; }, { passive: true });
    handle.addEventListener('touchmove', (e) => {
      if (startY == null) return;
      dy = Math.max(0, e.touches[0].clientY - startY);
      sheet.style.transform = `translateY(${dy}px)`;
    }, { passive: true });
    handle.addEventListener('touchend', () => {
      sheet.style.transition = '';
      sheet.style.transform = '';
      if (dy > 90) closeSheet();
      startY = null;
    });
  }
  return wrap;
}
function destroyTopSheet() {
  const entry = sheets.pop();
  if (!entry) return;
  entry.el.classList.remove('open');
  setTimeout(() => entry.el.remove(), 250);
  entry.onClose?.();
  if (!sheets.length) document.body.classList.remove('sheet-open');
}
function closeSheet() {
  if (!sheets.length) return;
  if (history.state?.sheet === sheets.length) history.back();
  else destroyTopSheet();
}
// level 개만 남기고 그 위의 시트를 모두 닫기
function closeSheetsTo(level) {
  const n = sheets.length - level;
  if (n <= 0) return;
  if (history.state?.sheet === sheets.length) history.go(-n);
  else while (sheets.length > level) destroyTopSheet();
}
function closeAllSheets() {
  const n = sheets.length;
  if (!n) return;
  if (history.state?.sheet === n) history.go(-n);
  else while (sheets.length) destroyTopSheet();
}
window.addEventListener('popstate', (e) => {
  const target = e.state?.sheet || 0;
  while (sheets.length > target) {
    if (sheets[sheets.length - 1].locked) { history.pushState({ sheet: sheets.length }, ''); return; }
    destroyTopSheet();
  }
});

function confirmSheet(message, okLabel = '확인', danger = false) {
  return new Promise((resolve) => {
    let done = false;
    const el = openSheet(`<div class="confirm"><p>${message}</p>
      <div class="row"><button class="btn ghost" data-a="no">취소</button>
      <button class="btn ${danger ? 'danger' : 'primary'}" data-a="yes">${esc(okLabel)}</button></div></div>`,
    { onClose: () => resolve(done) });
    el.querySelector('[data-a=no]').onclick = () => closeSheet();
    el.querySelector('[data-a=yes]').onclick = () => { done = true; closeSheet(); };
  });
}

function askName({ force = false } = {}) {
  return new Promise((resolve) => {
    const el = openSheet(`<form class="form name-form">
        <h2>닉네임을 정해주세요</h2>
        <p class="muted">누가 일정을 추가·수정했는지 함께 보는 사람들에게 표시돼요.</p>
        <input name="name" maxlength="20" placeholder="예: 민지" value="${esc(me.name)}" autocomplete="nickname" required>
        <div class="colors">${COLORS.map((c) => `<label><input type="radio" name="color" value="${c}" ${c === me.color ? 'checked' : ''}><span style="background:${c}"></span></label>`).join('')}</div>
        <button class="btn primary block">확인</button>
      </form>`, { locked: force, onClose: () => resolve(me.name) });
    const f = el.querySelector('form');
    setTimeout(() => f.name.focus(), 300);
    f.onsubmit = (e) => {
      e.preventDefault();
      const name = f.name.value.trim();
      if (!name) return;
      me.name = name;
      me.color = f.color.value || me.color;
      saveMe();
      sheets[sheets.length - 1].locked = false;
      closeSheet();
    };
  });
}

// ------------------------------------------------------------------
// 라우팅
// ------------------------------------------------------------------
let cleanup = [];
function teardown() { cleanup.forEach((fn) => { try { fn(); } catch { /* ignore */ } }); cleanup = []; }

function route() {
  teardown();
  while (sheets.length) destroyTopSheet();
  const m = location.hash.match(/^#\/t\/([A-Za-z0-9]+)/);
  if (!DB.configured) return renderSetupNeeded();
  if (m) return renderTrip(m[1]);
  // 사이트에 들어오면 우리 여행(도쿄)을 바로 보여줌. 여행 목록은 #/home
  const shown = FEATURED.filter((f) => !hiddenFeatured().includes(f.id));
  if (location.hash !== '#/home' && shown.length) {
    location.replace(`#/t/${shown[0].id}`);
    return;
  }
  renderHome();
}
window.addEventListener('hashchange', route);

function renderSetupNeeded() {
  $('#app').innerHTML = `<div class="home"><div class="hero"><div class="logo">🧳</div><h1>설정이 필요해요</h1>
    <p class="muted">Firebase 설정값이 없어요. README의 "처음 한 번만 하면 되는 일"을 따라 GitHub Actions 배포를 완료해 주세요.</p></div></div>`;
}

// ------------------------------------------------------------------
// 홈
// ------------------------------------------------------------------
// seed/ 폴더의 여행(시트에서 가져온 여행)은 홈에 바로 보여줌
const FEATURED = __FEATURED_TRIPS__; // vite.config.js 에서 seed/*.json 의 id·제목·날짜만 주입

function renderHome() {
  document.title = '여행 계획';
  const today = fmtDay(new Date());
  const hidden = hiddenFeatured();
  const featured = FEATURED.filter((f) => !hidden.includes(f.id));
  const recent = recentTrips().filter((t) => !FEATURED.some((f) => f.id === t.id));
  $('#app').innerHTML = `<div class="home">
    <div class="hero"><div class="logo">🧳</div><h1>함께 짜는 여행 계획</h1>
      <p class="muted">링크 하나로 친구들과 실시간으로 일정을 짜요.</p></div>
    ${featured.length ? `<section class="card-list featured"><h2>✈️ 우리 여행</h2>${featured.map((t) => `
      <a class="trip-link" href="#/t/${esc(t.id)}" data-ctx="trip:${esc(t.id)}:featured"><div><b>${esc(t.title)}</b>
      <span class="muted">${esc(t.startDate)} ~ ${esc(t.endDate)}</span></div><span>›</span></a>`).join('')}</section>` : ''}
    ${recent.length ? `<section class="card-list"><h2>최근 여행</h2>${recent.map((t) => `
      <a class="trip-link" href="#/t/${esc(t.id)}" data-ctx="trip:${esc(t.id)}:recent"><div><b>${esc(t.title)}</b>
      <span class="muted">${esc(t.startDate)} ~ ${esc(t.endDate)}</span></div><span>›</span></a>`).join('')}</section>` : ''}
    ${featured.length || recent.length ? `<p class="muted small center">여행을 ${wideScreen() ? '오른쪽 클릭' : '길게 누르면'} 목록에서 지우거나 삭제할 수 있어요.</p>` : ''}
    <section class="card-list"><h2>새 여행 만들기</h2>
      <form class="form" id="new-trip">
        <label>여행 이름<input name="title" maxlength="60" placeholder="예: 오사카 4박 5일" required></label>
        <div class="row2">
          <label>시작일<input type="date" name="start" value="${today}" required></label>
          <label>종료일<input type="date" name="end" value="${today}" required></label>
        </div>
        <button class="btn primary block">여행 만들기</button>
      </form>
    </section>
    <section class="card-list"><h2>초대 링크로 참여</h2>
      <form class="form" id="join"><input name="link" placeholder="받은 링크를 붙여넣기" required>
      <button class="btn block">참여하기</button></form>
    </section>
    ${hidden.length ? `<p class="center"><button class="link" id="unhide">숨긴 여행 ${hidden.length}개 다시 보기</button></p>` : ''}
  </div>`;
  const uh = $('#unhide');
  if (uh) uh.onclick = () => { localStorage.removeItem('tp.hiddenFeatured'); renderHome(); toast('숨긴 여행을 다시 보여줘요'); };
  const f = $('#new-trip');
  f.start.onchange = () => { if (f.end.value < f.start.value) f.end.value = f.start.value; };
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (f.end.value < f.start.value) return toast('종료일이 시작일보다 빨라요.');
    if (!me.name) await askName({ force: true });
    const btn = f.querySelector('button');
    btn.disabled = true;
    try {
      const id = await DB.createTrip({ title: f.title.value.trim(), startDate: f.start.value, endDate: f.end.value, by: me.name });
      location.hash = `#/t/${id}`;
    } catch (err) {
      console.error(err);
      toast('여행을 만들지 못했어요. 네트워크/Firebase 설정을 확인해 주세요.');
      btn.disabled = false;
    }
  };
  $('#join').onsubmit = (e) => {
    e.preventDefault();
    const m = e.target.link.value.match(/#\/t\/([A-Za-z0-9]+)/) || e.target.link.value.trim().match(/^([A-Za-z0-9]{16,})$/);
    if (!m) return toast('올바른 여행 링크가 아니에요.');
    location.hash = `#/t/${m[1]}`;
  };
}

// ------------------------------------------------------------------
// 여행 화면
// ------------------------------------------------------------------
const S = {
  tripId: null, trip: null, items: new Map(), loaded: false,
  day: null, view: 'plan', showAllOnMap: false,
  presence: [], myDeletes: new Set(), editMode: false, renderPending: false, mapCat: null, openItemId: null, flash: new Set(), notes: new Map(), shop: new Map(), shopFilter: 'todo',
};

function itemsOn(day) {
  // 시간 없는 일정은 순서상 바로 앞 일정의 시간을 따라가서, 시트에 적은 순서가 유지됨
  const list = [...S.items.values()].filter((it) => (day === 'inbox' ? !it.day : it.day === day))
    .sort((a, b) => (a.order || 0) - (b.order || 0));
  let last = '00:00';
  const key = new Map();
  for (const it of list) { if (it.time) last = it.time; key.set(it.id, it.time || last); }
  return list.sort((a, b) => key.get(a.id).localeCompare(key.get(b.id))
    || (a.time ? 0 : 1) - (b.time ? 0 : 1) || (a.order || 0) - (b.order || 0));
}
function tripDays() {
  const out = new Set();
  if (S.trip?.startDate && S.trip?.endDate) {
    const end = parseDay(S.trip.endDate);
    for (let d = parseDay(S.trip.startDate), i = 0; d <= end && i < 90; d.setDate(d.getDate() + 1), i++) out.add(fmtDay(d));
  }
  for (const it of S.items.values()) if (it.day) out.add(it.day);
  return [...out].sort();
}
function dayColor(day) {
  if (day === 'inbox' || !day) return '#8a94a6';
  const i = tripDays().indexOf(day);
  return DAY_COLORS[(i < 0 ? 0 : i) % DAY_COLORS.length];
}
function dayLabel(day) {
  if (!day || day === 'inbox') return '장소함';
  return `Day ${tripDays().indexOf(day) + 1}`;
}

async function renderTrip(tripId) {
  Object.assign(S, { tripId, trip: null, items: new Map(), notes: new Map(), shop: new Map(), loaded: false, day: null, presence: [], openItemId: null });
  S.view = sessionStorage.getItem('tp.view') || 'plan';
  const featured = FEATURED.some((f) => f.id === tripId);
  $('#app').innerHTML = `<div class="trip view-${S.view} ${FREE ? 'free' : ''}" id="trip">
    <header class="topbar">
      ${featured ? '<span style="width:8px"></span>' : '<a class="icon-btn" href="#/home" aria-label="여행 목록">‹</a>'}
      <div class="title" id="trip-title"><h1>불러오는 중…</h1><small></small></div>
      <div class="presence" id="presence"></div>
      <div class="viewseg" role="tablist">
        <button data-view="plan" class="${S.view === 'plan' ? 'on' : ''}">🗓 일정</button>
        <button data-view="map" class="${S.view === 'map' ? 'on' : ''}">🗺 지도</button>
      </div>
      ${wideScreen() ? `<button class="icon-btn layout-btn" id="layout-btn" title="${isDesktop() ? '모바일 화면으로 보기' : '데스크톱 화면으로 보기'}">${isDesktop() ? '📱' : '🖥'}</button>` : ''}
      <button class="icon-btn" id="settings-btn" aria-label="설정·공유">⋯</button>
    </header>
    <main class="body">
      <section class="plan" id="plan"><div class="loading">불러오는 중…</div></section>
      <section class="mapwrap" id="mapwrap">
        <div id="map"></div>
        <div class="map-overlay" id="map-overlay"></div>
        ${FREE ? mapSearchMarkup() : '<label class="map-toggle"><input type="checkbox" id="all-days"> 모든 날짜 표시</label>'}
        <div class="map-hint" id="map-hint" hidden>지도를 길게 눌러(컴퓨터는 오른쪽 클릭) 장소 추가</div>
      </section>
    </main>
    <nav class="days" id="days"></nav>
    <button class="fab" id="fab" aria-label="추가">＋</button>
  </div>`;

  $$('.viewseg button').forEach((b) => { b.onclick = () => setView(b.dataset.view); });
  $('#plan').addEventListener('focusout', () => setTimeout(() => {
    const ae = document.activeElement;
    if (S.renderPending && !(ae?.classList?.contains('live') && $('#plan')?.contains(ae))) renderPlan();
  }, 60));
  $('#fab').onclick = () => {
    if (S.day === 'notes') openNote(null);
    else if (S.day === 'shop') openShopItem(null);
    else if (FREE && S.view === 'map' && !isDesktop() && $('#mq')) $('#mq').focus();
    else openSearch();
  };
  const lb = $('#layout-btn');
  if (lb) lb.onclick = () => { setLayout(isDesktop() ? 'mobile' : 'desktop'); toast(isDesktop() ? '데스크톱 화면으로 바꿨어요' : '모바일 화면으로 바꿨어요'); };
  $('#settings-btn').onclick = openSettings;
  $('#all-days').onchange = (e) => { S.showAllOnMap = e.target.checked; renderMap(true); };
  setupSwipe();

  if (!me.name) await askName({ force: true });

  const unsubTrip = DB.watchTrip(tripId, (trip) => {
    if (!trip) {
      forgetTrip(tripId);
      $('#plan').innerHTML = '<div class="empty"><p>여행을 찾을 수 없어요. 링크를 다시 확인해 주세요.</p><a class="btn" href="#/">홈으로</a></div>';
      $('#trip-title').innerHTML = '<h1>여행 없음</h1>';
      return;
    }
    S.trip = trip;
    rememberTrip(tripId, trip);
    document.title = `${trip.title} · 여행 계획`;
    $('#trip-title').innerHTML = `<h1>${esc(trip.title)}</h1><small>${shortDay(trip.startDate)} ~ ${shortDay(trip.endDate)}</small>`;
    renderAll();
  }, (err) => {
    console.error(err);
    $('#plan').innerHTML = `<div class="empty"><p>데이터를 불러오지 못했어요.<br><small class="muted">${esc(err.message)}</small></p></div>`;
  });

  let first = true;
  const unsubItems = DB.watchItems(tripId, (snap) => {
    const notes = [];
    for (const ch of snap.docChanges()) {
      const data = { id: ch.doc.id, ...ch.doc.data() };
      if (ch.type === 'removed') {
        const old = S.items.get(ch.doc.id);
        S.items.delete(ch.doc.id);
        if (!first && !S.myDeletes.has(ch.doc.id) && old) notes.push(`'${esc(old.name)}' 일정이 삭제됐어요`);
        S.myDeletes.delete(ch.doc.id);
        if (S.openItemId === ch.doc.id) { S.openItemId = null; closeAllSheets(); }
      } else {
        S.items.set(ch.doc.id, data);
        if (!first && !ch.doc.metadata.hasPendingWrites && data.updatedById && data.updatedById !== me.id) {
          S.flash.add(ch.doc.id);
          notes.push(`<b>${esc(data.updatedBy)}</b>님이 '${esc(data.name)}' ${ch.type === 'added' ? '추가' : '수정'}`);
        }
        if (S.openItemId === ch.doc.id) refreshOpenItem(data);
      }
    }
    if (notes.length > 2) toast(`다른 사람이 ${notes.length}개 항목을 바꿨어요`);
    else notes.forEach((n) => toast(n));
    first = false;
    S.loaded = true;
    renderAll();
  }, (err) => console.error(err));

  const unsubNotes = DB.watchNotes(tripId, (snap) => {
    for (const ch of snap.docChanges()) {
      if (ch.type === 'removed') S.notes.delete(ch.doc.id);
      else S.notes.set(ch.doc.id, { id: ch.doc.id, ...ch.doc.data() });
    }
    renderDays();
    if (S.day === 'notes') renderPlan();
  }, (err) => console.error(err));
  cleanup.push(unsubNotes);

  const unsubShop = DB.watchShopping(tripId, (snap) => {
    for (const ch of snap.docChanges()) {
      if (ch.type === 'removed') S.shop.delete(ch.doc.id);
      else S.shop.set(ch.doc.id, { id: ch.doc.id, ...ch.doc.data() });
    }
    renderDays();
    if (S.day === 'shop') { renderPlan(); renderMap(false); }
  }, (err) => console.error(err));
  cleanup.push(unsubShop);

  // 접속자 표시 (25초마다 갱신)
  const beat = () => { if (document.visibilityState === 'visible') DB.heartbeat(tripId, me).catch(() => {}); };
  beat();
  const iv = setInterval(beat, 25000);
  const onVis = () => { if (document.visibilityState === 'visible') beat(); };
  document.addEventListener('visibilitychange', onVis);
  const onUnload = () => { DB.leave(tripId, me).catch(() => {}); };
  window.addEventListener('pagehide', onUnload);
  const unsubPresence = DB.watchPresence(tripId, (list) => { S.presence = list; renderPresence(); });
  const presTick = setInterval(renderPresence, 30000);

  cleanup.push(unsubTrip, unsubItems, unsubPresence, () => clearInterval(iv), () => clearInterval(presTick),
    () => document.removeEventListener('visibilitychange', onVis),
    () => window.removeEventListener('pagehide', onUnload), onUnload, destroyMap);

  if (isDesktop() || S.view === 'map') initMap();
}

function setView(v) {
  S.view = v;
  sessionStorage.setItem('tp.view', v);
  const t = $('#trip');
  t.classList.toggle('view-plan', v === 'plan');
  t.classList.toggle('view-map', v === 'map');
  $$('.viewseg button').forEach((b) => b.classList.toggle('on', b.dataset.view === v));
  if (v === 'map') { initMap(); setTimeout(() => { if (FREE) map?.resize(); renderMap(true); }, 60); }
}

function renderPresence() {
  const now = Date.now();
  const active = S.presence.filter((p) => !p.lastSeen || now - p.lastSeen.toMillis() < 70000);
  const el = $('#presence');
  if (!el) return;
  el.innerHTML = active.slice(0, 5).map((p) => `<span class="avatar ${p.id === me.id ? 'me' : ''}" style="background:${esc(p.color || '#888')}" title="${esc(p.name)}">${esc((p.name || '?').slice(0, 1))}</span>`).join('')
    + (active.length > 5 ? `<span class="avatar more">+${active.length - 5}</span>` : '');
  el.title = `지금 보는 사람: ${active.map((p) => p.name).join(', ')}`;
  el.onclick = () => toast(`지금 보는 사람: ${active.map((p) => esc(p.name)).join(', ') || '없음'}`);
}

function renderAll() {
  if (!S.trip) return;
  const days = tripDays();
  const special = (d) => d === 'inbox' || d === 'notes' || d === 'shop';
  if (!S.day || (!special(S.day) && !days.includes(S.day))) {
    const saved = sessionStorage.getItem(`tp.day.${S.tripId}`);
    const today = fmtDay(new Date());
    S.day = (saved && (special(saved) || days.includes(saved))) ? saved : (days.includes(today) ? today : days[0] || 'inbox');
  }
  renderDays();
  renderPlan();
  renderMap(false);
}

function selectDay(day) {
  S.day = day;
  sessionStorage.setItem(`tp.day.${S.tripId}`, day);
  renderDays();
  renderPlan();
  renderMap(true);
  $('#plan').scrollTop = 0;
}

function renderDays() {
  const days = tripDays();
  const counts = {};
  for (const it of S.items.values()) counts[it.day || 'inbox'] = (counts[it.day || 'inbox'] || 0) + 1;
  const el = $('#days');
  el.innerHTML = days.map((d, i) => `<button class="chip ${S.day === d ? 'on' : ''}" data-day="${d}" style="--c:${DAY_COLORS[i % DAY_COLORS.length]}">
      <b>Day ${i + 1}</b><span>${shortDay(d)}</span>${counts[d] ? `<i>${counts[d]}</i>` : ''}</button>`).join('')
    + `<button class="chip inbox ${S.day === 'inbox' ? 'on' : ''}" data-day="inbox" style="--c:#8a94a6"><b>📌 장소함</b><span>날짜 미정</span>${counts.inbox ? `<i>${counts.inbox}</i>` : ''}</button>`
    + `<button class="chip ${S.day === 'shop' ? 'on' : ''}" data-day="shop" style="--c:#0d9488"><b>🛍 쇼핑</b><span>${[...S.shop.values()].filter((x) => x.done).length}/${S.shop.size} 구매</span>${[...S.shop.values()].filter((x) => !x.done).length ? `<i>${[...S.shop.values()].filter((x) => !x.done).length}</i>` : ''}</button>`
    + `<button class="chip ${S.day === 'notes' ? 'on' : ''}" data-day="notes" style="--c:#475569"><b>📝 메모</b><span>준비물·취향</span>${S.notes.size ? `<i>${S.notes.size}</i>` : ''}</button>`;
  $$('.chip', el).forEach((c) => { c.onclick = () => selectDay(c.dataset.day); });
  const on = $('.chip.on', el);
  if (on) {
    const left = on.offsetLeft - el.clientWidth / 2 + on.clientWidth / 2;
    el.scrollTo({ left, behavior: 'smooth' });
  }
}

function departureFor(item) {
  if (!item.day || !item.time) return null;
  const d = new Date(`${item.day}T${item.time}:00`);
  const diff = d.getTime() - Date.now();
  if (diff < 5 * 60 * 1000 || diff > 90 * 24 * 3600 * 1000) return null;
  return d;
}

function renderPlan() {
  const el = $('#plan');
  if (!S.loaded) return;
  // 바로 편집 중인 칸이 있으면, 입력이 끊기지 않도록 다 쓸 때까지 다시 그리지 않음
  const ae = document.activeElement;
  if (ae && el.contains(ae) && ae.classList.contains('live')) { S.renderPending = true; return; }
  S.renderPending = false;
  if (S.day === 'notes') { renderNotes(el); return; }
  if (S.day === 'shop') { renderShop(el); return; }
  const list = itemsOn(S.day);
  const isInbox = S.day === 'inbox';
  const located = list.filter((it) => it.lat != null);
  const color = dayColor(S.day);
  const edit = S.editMode;
  let html = `<div class="day-head">
      <div><h2 style="--c:${color}">${isInbox ? '📌 장소함' : `${dayLabel(S.day)} <small>${longDay(S.day)}</small>`}</h2>
      <p class="muted">${isInbox ? '날짜를 정하지 않은 가고 싶은 곳' : `${list.length}개 일정`}</p></div>
      <div class="day-actions">
        ${list.length ? `<button class="btn small ${edit ? 'primary' : ''}" id="edit-mode">${edit ? '✓ 편집 완료' : '✏️ 바로 편집'}</button>` : ''}
        ${!edit && !isInbox && located.length >= 2 ? '<button class="btn small" id="day-route">구글지도로 하루 경로</button>' : ''}
      </div>
    </div>`;
  if (edit) html += '<p class="edit-banner">✏️ 시간·이름·메모를 바로 고칠 수 있어요. 고치면 자동 저장돼요. ↑↓로 순서를 바꿔요.</p>';
  if (!list.length) {
    html += `<div class="empty"><div class="big">${isInbox ? '📌' : '🗺'}</div>
      <p>${isInbox ? '가보고 싶은 곳을 모아두세요.' : '아직 일정이 없어요.'}<br>아래 <b>＋</b> 버튼으로 장소를 검색하거나<br>지도에서 장소를 눌러 추가할 수 있어요.</p></div>`;
  }
  html += `<ol class="timeline ${edit ? 'editing' : ''}">`;
  let prev = null;
  let num = 0;
  list.forEach((it, idx) => {
    const hasLoc = it.lat != null;
    if (hasLoc) num++;
    const badge = hasLoc ? `<span class="num" style="background:${color}">${num}</span>` : '<span class="num memo">✎</span>';
    if (!edit && !isInbox && hasLoc && prev) {
      html += FREE ? freeSeg(prev, it)
        : `<li class="seg" data-from="${prev.id}" data-to="${it.id}" data-ctx="seg:${prev.id}:${it.id}">${segShell(it.travelMode || 'TRANSIT')}</li>`;
    }
    if (edit) {
      html += `<li class="item ie-item" data-id="${it.id}" data-ctx="item:${it.id}">
        <div class="card ie">
          <div class="ie-row top">
            <input type="time" class="live ie-time" data-f="time" data-id="${it.id}" value="${esc(it.time || '')}" aria-label="시간">
            <select class="live ie-day" data-f="day" data-id="${it.id}" aria-label="날짜">${dayOptions(it.day || '')}</select>
          </div>
          <div class="ie-row">${badge}<input class="live ie-name" data-f="name" data-id="${it.id}" maxlength="200" value="${esc(it.name)}" aria-label="이름"></div>
          <textarea class="live ie-note" data-f="note" data-id="${it.id}" rows="1" maxlength="3000" placeholder="메모 추가" aria-label="메모">${esc(it.note || '')}</textarea>
          <div class="ie-actions">
            <button class="ie-btn" data-move="-1" data-id="${it.id}" ${idx === 0 ? 'disabled' : ''} aria-label="위로">↑ 위로</button>
            <button class="ie-btn" data-move="1" data-id="${it.id}" ${idx === list.length - 1 ? 'disabled' : ''} aria-label="아래로">↓ 아래로</button>
            <button class="ie-btn" data-open="${it.id}">상세</button>
            <button class="ie-btn danger" data-del="${it.id}" aria-label="삭제">🗑</button>
          </div>
        </div>
      </li>`;
    } else {
      html += `<li class="item ${S.flash.has(it.id) ? 'flash' : ''}" data-id="${it.id}" data-ctx="item:${it.id}">
        <div class="time"><button class="time-btn" data-time="${it.id}" title="눌러서 시간 바꾸기">${it.time ? esc(it.time) : '<span class="muted">--:--</span>'}</button></div>
        <button class="card" data-id="${it.id}">
          <div class="name">${badge}${esc(it.name)}</div>
          ${it.rating != null || it.category ? `<div class="meta">${ratingHtml(it.rating, it.userRatingCount)}${it.rating != null && it.category ? ' · ' : ''}${it.category ? `<span class="muted">${esc(it.category)}</span>` : ''}</div>` : ''}
          ${it.note ? `<div class="note">${esc(it.note)}</div>` : ''}
          ${it.updatedBy ? `<div class="by"><span class="muted">${esc(it.updatedBy)}</span></div>` : ''}
        </button>
      </li>`;
    }
    if (hasLoc) prev = it;
  });
  html += `</ol>${list.length && !edit ? `<p class="muted small center ctx-hint">왼쪽 <b>시간</b>을 누르면 바로 바꿀 수 있어요. 일정을 ${isDesktop() ? '오른쪽 클릭' : '길게 누르면'} 수정·날짜 옮기기·복제·삭제 메뉴가 나와요.</p>` : ''}<div class="spacer"></div>`;
  el.innerHTML = html;
  S.flash.clear();

  $$('button.card', el).forEach((c) => { c.onclick = () => openItem(c.dataset.id); });
  const em = $('#edit-mode', el);
  if (em) em.onclick = () => { S.editMode = !S.editMode; renderPlan(); };
  const dr = $('#day-route', el);
  if (dr) {
    dr.onclick = () => {
      const pts = located;
      const mode = pts.slice(1).every((p) => (p.travelMode || 'TRANSIT') === 'WALK') ? 'WALK' : (pts.length > 2 ? 'DRIVE' : (pts[1].travelMode || 'TRANSIT'));
      // 구글지도는 경유지가 있으면 대중교통 경로를 지원하지 않아서, 3곳 이상이면 자동차/도보로 열립니다.
      window.open(G.directionsLink(pts[0], pts[pts.length - 1], mode, pts.slice(1, -1).slice(0, 8)), '_blank');
    };
  }
  // 시간 바로 바꾸기
  $$('.time-btn', el).forEach((b) => {
    b.onclick = (e) => {
      e.stopPropagation();
      const it = S.items.get(b.dataset.time);
      if (!it) return;
      const inp = document.createElement('input');
      inp.type = 'time';
      inp.className = 'live time-input';
      inp.dataset.id = it.id;
      inp.dataset.f = 'time';
      inp.value = it.time || '';
      b.replaceWith(inp);
      bindLive(inp);
      inp.focus();
      try { inp.showPicker?.(); } catch { /* 일부 브라우저는 직접 입력 */ }
    };
  });
  $$('.live', el).forEach(bindLive);
  $$('.ie-note', el).forEach(autoGrow);
  $$('[data-move]', el).forEach((b) => { b.onclick = () => moveItem(b.dataset.id, +b.dataset.move); });
  $$('[data-open]', el).forEach((b) => { b.onclick = () => openItem(b.dataset.open); });
  $$('[data-del]', el).forEach((b) => { b.onclick = () => deleteItem(b.dataset.del); });
  if (!edit) {
    if (FREE) bindFreeSegs(el);
    else $$('.seg', el).forEach(fillSegment);
  }
}

function autoGrow(t) { t.style.height = 'auto'; t.style.height = `${Math.max(t.scrollHeight, 34)}px`; }

// 목록에서 바로 고치는 칸: 쓰는 동안 잠깐 기다렸다가, 칸을 벗어나면 바로 저장
async function saveLive(inp) {
  clearTimeout(inp._t);
  const id = inp.dataset.id;
  const f = inp.dataset.f;
  const it = S.items.get(id);
  if (!it) return;
  let v = f === 'note' ? inp.value.replace(/\s+$/, '') : inp.value.trim();
  if (f === 'name' && !v) { inp.value = it.name; return; }
  v = v === '' ? null : v;
  if ((it[f] ?? null) === v) return;
  try {
    await DB.updateItem(S.tripId, id, { [f]: v }, me);
    inp.classList.add('saved');
    setTimeout(() => inp.classList.remove('saved'), 900);
    if (f === 'day') toast(`'${esc(it.name)}' → ${dayLabel(v)}(으)로 옮겼어요`);
  } catch (err) { console.error(err); toast('저장하지 못했어요'); }
}
function bindLive(inp) {
  if (inp._bound) return;
  inp._bound = true;
  const f = inp.dataset.f;
  if (f === 'day') { inp.addEventListener('change', () => { saveLive(inp); inp.blur(); }); return; }
  inp.addEventListener('input', () => {
    if (f === 'note') autoGrow(inp);
    clearTimeout(inp._t);
    inp._t = setTimeout(() => saveLive(inp), f === 'time' ? 1500 : 900);
  });
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && f !== 'note') { e.preventDefault(); inp.blur(); }
    if (e.key === 'Escape') { const it = S.items.get(inp.dataset.id); if (it) inp.value = it[f] || ''; clearTimeout(inp._t); inp.blur(); }
  });
  inp.addEventListener('blur', () => {
    saveLive(inp);
    if (inp.classList.contains('time-input')) S.renderPending = true; // 시간 버튼으로 되돌리기
  });
}

// ↑↓: 둘 다 시간이 있으면 시간을 맞바꾸고, 아니면 순서를 맞바꿈
async function moveItem(id, dir) {
  const list = itemsOn(S.day);
  const i = list.findIndex((x) => x.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return;
  const a = list[i];
  const b = list[j];
  try {
    if (a.time && b.time && a.time !== b.time) {
      await Promise.all([DB.updateItem(S.tripId, a.id, { time: b.time }, me), DB.updateItem(S.tripId, b.id, { time: a.time }, me)]);
    } else {
      const oa = a.order || 0;
      let ob = b.order || 0;
      if (oa === ob) ob = oa + dir;
      await Promise.all([DB.updateItem(S.tripId, a.id, { order: ob }, me), DB.updateItem(S.tripId, b.id, { order: oa }, me)]);
    }
  } catch { toast('순서를 바꾸지 못했어요'); }
}

// 무료 모드 이동 구간: 직선거리·예상 도보시간 + 구글지도 길찾기(앱) + 경로 미리보기
function freeSeg(a, b) {
  const d = F.distance(a, b);
  const walkMin = Math.round((d * 1.3) / 75); // 실제 길은 직선보다 약 30% 길고, 1분에 약 75m 걷는다고 가정
  return `<li class="seg free" data-from="${a.id}" data-to="${b.id}" data-ctx="seg:${a.id}:${b.id}">
    <div class="seg-row">
      <button class="seg-main"><span class="seg-ico">📏</span><span class="seg-text">직선 <b>${fmtDist(Math.round(d))}</b>${d < 3000 ? ` <span class="muted">· 걸어서 약 ${walkMin < 60 ? `${walkMin}분` : fmtDur(walkMin * 60)}</span>` : ''}</span><span class="chev">›</span></button>
      <a class="seg-go" href="${G.directionsLink(a, b, 'TRANSIT')}" target="_blank" rel="noopener" title="구글지도 대중교통 길찾기">🚇 길찾기</a>
    </div>
    <div class="seg-detail" hidden></div>
  </li>`;
}

function bindFreeSegs(el) {
  $$('.seg.free', el).forEach((segEl) => {
    const a = S.items.get(segEl.dataset.from);
    const b = S.items.get(segEl.dataset.to);
    const detail = $('.seg-detail', segEl);
    $('.seg-main', segEl).onclick = () => {
      const open = detail.hidden;
      $$('.seg-detail').forEach((x) => { x.hidden = true; x.parentElement.classList.remove('open'); x.innerHTML = ''; });
      if (!open) return;
      detail.hidden = false;
      segEl.classList.add('open');
      const modes = [['TRANSIT', '🚇 대중교통'], ['WALK', '🚶 도보'], ['DRIVE', '🚗 자동차']];
      const draw = (mode) => {
        detail.innerHTML = `<div class="seg-tabs">${modes.map(([m, l]) => `<button data-m="${m}" class="${m === mode ? 'on' : ''}">${l}</button>`).join('')}</div>
          <div class="gembed tall"><iframe loading="lazy" src="${F.directionsEmbedUrl(a, b, mode)}" referrerpolicy="no-referrer-when-downgrade" title="구글지도 경로"></iframe></div>
          <p class="muted small">구글지도 미리보기예요. 시간·환승 정보를 자세히 보려면 아래 버튼으로 구글지도 앱을 여세요.</p>
          <a class="btn small block" href="${G.directionsLink(a, b, mode)}" target="_blank" rel="noopener">구글지도에서 ${modes.find((x) => x[0] === mode)[1]} 길찾기 ↗</a>`;
        $$('[data-m]', detail).forEach((btn) => { btn.onclick = () => draw(btn.dataset.m); });
      };
      draw('TRANSIT');
    };
  });
}

function segShell(mode) {
  return `<div class="seg-row">
    <button class="seg-main"><span class="seg-ico">${MODE_ICON[mode]}</span><span class="seg-text muted">경로 계산 중…</span><span class="chev">›</span></button>
    <div class="seg-modes">${['TRANSIT', 'WALK', 'DRIVE'].map((m) => `<button data-mode="${m}" class="${m === mode ? 'on' : ''}" title="${MODE_LABEL[m]}">${MODE_ICON[m]}</button>`).join('')}</div>
  </div><div class="seg-detail" hidden></div>`;
}

async function fillSegment(segEl) {
  const from = S.items.get(segEl.dataset.from);
  const to = S.items.get(segEl.dataset.to);
  if (!from || !to) return;
  const mode = to.travelMode || 'TRANSIT';
  const text = $('.seg-text', segEl);
  $$('.seg-modes button', segEl).forEach((b) => {
    b.onclick = async (e) => {
      e.stopPropagation();
      if (b.dataset.mode === mode) return;
      try { await DB.updateItem(S.tripId, to.id, { travelMode: b.dataset.mode }, me); } catch (err) { toast('변경하지 못했어요'); }
    };
  });
  const detail = $('.seg-detail', segEl);
  if (!G.mapsConfigured) {
    text.innerHTML = '<span class="muted">지도 API 키 필요</span>';
    return;
  }
  let r;
  try {
    r = await G.computeRoute(from, to, mode, departureFor(from));
  } catch (err) {
    console.warn(err);
    text.innerHTML = `<span class="muted">경로를 불러오지 못했어요</span>`;
    r = undefined;
  }
  if (!segEl.isConnected) return;
  const gLink = `<a class="btn small" href="${G.directionsLink(from, to, mode)}" target="_blank" rel="noopener">구글지도에서 길찾기 ↗</a>`;
  if (r === undefined) {
    detail.innerHTML = gLink;
  } else if (!r) {
    text.innerHTML = `<span class="muted">${MODE_LABEL[mode]} 경로 없음 — 다른 수단을 눌러보세요</span>`;
    detail.innerHTML = gLink;
  } else {
    text.classList.remove('muted');
    const summary = mode === 'TRANSIT' && r.steps.some((s) => s.type === 'TRANSIT')
      ? r.steps.filter((s) => s.type === 'TRANSIT').map((s) => `<span class="line" style="background:${esc(s.color)};color:${esc(s.textColor)}">${esc(s.line)}</span>`).join('<span class="arrow">›</span>')
      : '';
    text.innerHTML = `<b>${fmtDur(r.duration)}</b> <span class="muted">· ${fmtDist(r.distance)}${r.fareText ? ` · ${esc(r.fareText)}` : ''}</span> ${summary}`;
    detail.innerHTML = `${r.steps.length ? `<ol class="steps">${r.steps.map((s) => s.type === 'WALK'
      ? `<li class="walk"><span class="dot">🚶</span>도보 ${fmtDur(s.duration)} <span class="muted">${fmtDist(s.distance)}</span></li>`
      : `<li class="ride"><span class="dot" style="background:${esc(s.color)}"></span>
          <div><div><span class="line" style="background:${esc(s.color)};color:${esc(s.textColor)}">${esc(s.line)}</span>
          ${esc(s.vehicle)}${s.headsign ? ` <span class="muted">${esc(s.headsign)} 방면</span>` : ''}</div>
          <div class="stop"><b>${esc(s.from)}</b> ${s.depart ? `<span class="muted">${esc(s.depart)} 출발</span>` : ''}</div>
          <div class="muted small">${s.stops ? `${s.stops}개 정류장 · ` : ''}${fmtDur(s.duration)}</div>
          <div class="stop"><b>${esc(s.to)}</b> 하차 ${s.arrive ? `<span class="muted">${esc(s.arrive)}</span>` : ''}</div></div></li>`).join('')}</ol>` : ''}
      <div class="row">${gLink}</div>
      ${mode === 'TRANSIT' ? '<p class="muted small">시간표는 출발 시각에 따라 달라질 수 있어요. 여행 당일엔 구글지도에서 다시 확인하세요.</p>' : ''}`;
  }
  $('.seg-main', segEl).onclick = () => {
    const open = detail.hidden;
    $$('.seg-detail').forEach((d) => { d.hidden = true; d.parentElement.classList.remove('open'); });
    detail.hidden = !open;
    segEl.classList.toggle('open', open);
    if (open && r?.polyline) showRouteOnMap(r.polyline, dayColor(S.day));
    else clearRouteOnMap();
  };
}

// 일정 화면에서 좌우로 밀어 날짜 이동
function setupSwipe() {
  const el = $('#plan');
  let sx = 0, sy = 0, t0 = 0;
  el.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; t0 = Date.now(); }, { passive: true });
  el.addEventListener('touchend', (e) => {
    const dx = e.changedTouches[0].clientX - sx;
    const dy = e.changedTouches[0].clientY - sy;
    if (Date.now() - t0 > 600 || Math.abs(dx) < 70 || Math.abs(dy) > 50) return;
    const all = [...tripDays(), 'inbox', 'shop', 'notes'];
    const i = all.indexOf(S.day);
    const next = all[i + (dx < 0 ? 1 : -1)];
    if (next) selectDay(next);
  }, { passive: true });
}

// ------------------------------------------------------------------
// 공유 / 설정
// ------------------------------------------------------------------
async function shareTrip() {
  const url = `${location.origin}${location.pathname}#/t/${S.tripId}`;
  if (navigator.share) {
    try { await navigator.share({ title: S.trip?.title || '여행 계획', text: '같이 여행 일정 짜요!', url }); return; } catch { /* 취소 */ }
  }
  try { await navigator.clipboard.writeText(url); toast('초대 링크를 복사했어요. 친구들에게 보내주세요!'); } catch { prompt('이 링크를 복사해 공유하세요', url); }
}

function openSettings() {
  if (!S.trip) return;
  const el = openSheet(`<form class="form">
      <h2>여행 설정</h2>
      <label>여행 이름<input name="title" maxlength="60" value="${esc(S.trip.title)}" required></label>
      <div class="row2">
        <label>시작일<input type="date" name="start" value="${esc(S.trip.startDate)}" required></label>
        <label>종료일<input type="date" name="end" value="${esc(S.trip.endDate)}" required></label>
      </div>
      <button class="btn primary block">저장</button>
      <hr>
      <div class="row between"><span>내 닉네임: <b>${esc(me.name)}</b></span><button type="button" class="btn small" id="rename">변경</button></div>
      <button type="button" class="btn block" id="share2">⤴ 초대 링크 공유</button>
      <p class="muted small">링크를 가진 사람은 누구나 보고 수정할 수 있어요. 함께 여행할 사람에게만 공유하세요.</p>
      <hr>
      <div><b>화면 모드</b><p class="muted small" style="margin:2px 0 8px">컴퓨터에서도 휴대폰 화면으로 미리 볼 수 있어요.</p>
        <div class="layout-opts">${[['auto', '자동'], ['mobile', '📱 모바일'], ['desktop', '🖥 데스크톱']].map(([k, l]) => `<button type="button" data-layout="${k}" class="${layoutPref() === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      </div>
      <a class="btn block ghost" href="#/home">다른 여행 보기 / 새 여행 만들기</a>
    </form>`);
  $$('[data-layout]', el).forEach((b) => {
    b.onclick = () => { closeSheet(); setTimeout(() => setLayout(b.dataset.layout), 300); };
  });
  const f = $('form', el);
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (f.end.value < f.start.value) return toast('종료일이 시작일보다 빨라요.');
    try {
      await DB.updateTrip(S.tripId, { title: f.title.value.trim(), startDate: f.start.value, endDate: f.end.value }, me.name);
      closeSheet();
      toast('저장했어요');
    } catch { toast('저장하지 못했어요'); }
  };
  $('#rename', el).onclick = async () => { closeSheet(); setTimeout(async () => { await askName(); DB.heartbeat(S.tripId, me).catch(() => {}); }, 300); };
  $('#share2', el).onclick = shareTrip;
}

// ------------------------------------------------------------------
// 장소 검색 / 추가
// ------------------------------------------------------------------
function searchBias() {
  if (map) {
    const c = map.getCenter();
    if (c) return typeof c.lat === 'function' ? { lat: c.lat(), lng: c.lng() } : { lat: c.lat, lng: c.lng };
  }
  const pts = [...S.items.values()].filter((i) => i.lat != null);
  if (!pts.length) return null;
  return { lat: pts.reduce((a, p) => a + p.lat, 0) / pts.length, lng: pts.reduce((a, p) => a + p.lng, 0) / pts.length };
}

function openSearch({ onPick, initial = '', title = '' } = {}) {
  const el = openSheet(`<div class="search">${title ? `<h2 class="sheet-title">${esc(title)}</h2>` : ''}
      <div class="search-bar gstyle"><span>🔍</span><input id="q" type="search" placeholder="${FREE ? '장소 검색 또는 구글지도 링크 붙여넣기' : '장소, 맛집, 호텔 검색'}" autocomplete="off" enterkeyhint="search"></div>
      ${FREE ? `<div class="glink-tools">
        <button type="button" class="btn small" id="paste-link">📋 구글지도 링크 붙여넣기</button>
        <a class="btn small" id="gsearch" target="_blank" rel="noopener">🔎 구글지도에서 찾기 ↗</a>
      </div>
      <p class="glink-help">구글지도 앱에서 장소 → <b>공유</b> → <b>링크 복사</b> 후 위 <b>📋</b> 버튼을 누르면 그 장소가 바로 연결돼요.</p>` : ''}
      ${FREE ? `<div class="mchips in-sheet">${F.CATS.map(([k, ico, label]) => `<button data-cat="${k}">${ico} ${label}</button>`).join('')}</div>` : ''}
      <ul class="results" id="results"></ul>
      ${onPick ? '' : '<button class="btn block ghost" id="memo-only">✎ 장소 없이 일정/메모만 추가</button>'}
      ${FREE ? '<p class="muted small center">위 버튼으로 일정 장소 근처의 음식점·카페 등을 찾을 수 있어요.<br>🗺 지도 화면에서는 지도를 <b>길게 눌러</b> 그 위치를 추가할 수도 있어요.</p>' : '<p class="muted small center">지도 화면에서 가게·명소 아이콘을 눌러서도 추가할 수 있어요.</p>'}
    </div>`, { className: 'tall' });
  const q = $('#q', el);
  const results = $('#results', el);
  setTimeout(() => q.focus(), 250);
  let seq = 0;
  const pick = (target) => {
    if (FREE && target) F.addRecent(target);
    if (onPick) onPick(target);
    else if (FREE) openPlaceFree(target);
    else openPlace({ placeId: target });
  };
  const show = (list, { head = '', recent = false } = {}) => {
    const chain = FREE && !recent ? list.find((r) => r.branches > 1) : null;
    results.innerHTML = (chain ? `<li class="chain-banner"><span>🏪 <b>같은 이름 지점이 ${chain.branches}곳</b> 있어요. 주소·거리를 보고 고르거나, 지도에서 위치를 보고 고르세요.</span><button class="btn small primary" id="pk-chain">🎯 지도에서 고르기</button></li>` : '')
      + (head ? `<li class="rhead">${head}</li>` : '')
      + list.map((r) => `<li>${FREE ? resultRow(r, { recent }) : `<button data-rid="${esc(r.placeId)}"><b>${esc(r.main)}</b><span class="muted">${esc(r.secondary)}</span></button>`}</li>`).join('')
      + (FREE && !recent ? '<li class="pk-foot"><button class="btn small block ghost" id="pk-any">🎯 원하는 곳이 없나요? 지도에서 직접 위치 찍기</button></li>' : '');
    $$('[data-rid]', results).forEach((b) => { b.onclick = () => pick(FREE ? F.fromResult(b.dataset.rid) : b.dataset.rid); });
    const pc = $('#pk-chain', results);
    if (pc) pc.onclick = () => openPicker(list.filter((r) => F.chainKey(r.name) === F.chainKey(chain.name)));
    const pa = $('#pk-any', results);
    if (pa) pa.onclick = () => openPicker(list);
    const rc = $('#rclear', results);
    if (rc) rc.onclick = () => { F.clearRecents(); results.innerHTML = ''; };
  };
  const showRecent = () => {
    if (!FREE) { results.innerHTML = ''; return; }
    const rec = F.recents();
    rec.forEach(F.keep);
    if (rec.length) show(rec, { head: '<span>최근 검색</span><button class="link" id="rclear">기록 지우기</button>', recent: true });
    else results.innerHTML = '';
  };
  const run = debounce(async (text, full) => {
    if (FREE && F.hasGoogleLink(q.value)) return; // 링크 카드를 보여주는 중
    if (FREE && F.isAddress(text)) { showAddress(text, full); return; }
    const my = ++seq;
    if (text.length < 2) { if (!text) showRecent(); return; }
    results.innerHTML = '<li class="muted pad">검색 중…</li>';
    try {
      let list;
      if (FREE) {
        list = await F.search(text, searchBias(), { full });
        if (F.hasGoogleLink(q.value)) return;
      } else {
        list = full ? await G.textSearch(text, searchBias()) : await G.autocomplete(text, searchBias());
        if (!list.length && !full) list = await G.textSearch(text, searchBias());
      }
      if (my !== seq) return;
      if (!list.length) {
        results.innerHTML = `<li class="muted pad">검색 결과가 없어요${FREE ? '<br><small>다른 언어 이름이나 <b>주소</b>로도 찾아보세요 (예: Tokyo Tower, 東京タワー, 2 Chome-9-15 Shibadaimon …)</small><br><button class="btn small" id="pk-empty" style="margin-top:8px">🎯 지도에서 직접 위치 찍기</button>' : ''}</li>`;
        const pe = $('#pk-empty', results);
        if (pe) pe.onclick = () => openPicker([]);
        return;
      }
      show(list);
    } catch (err) {
      if (my !== seq) return;
      results.innerHTML = `<li class="error pad">검색 실패: ${esc(err.message)}</li>`;
    }
  }, 400);
  const gs = $('#gsearch', el);
  const updateGs = () => {
    if (!gs) return;
    const c = searchBias();
    const text = (F.hasGoogleLink(q.value) ? '' : q.value.trim()) || initial || '';
    gs.href = c ? `https://www.google.com/maps/search/${encodeURIComponent(text)}/@${c.lat},${c.lng},14z?hl=ko` : `https://www.google.com/maps/search/${encodeURIComponent(text)}?hl=ko`;
  };
  updateGs();
  // 구글지도 링크를 붙여넣으면 그 장소로
  const handleLink = async (text) => {
    const info = FREE ? F.parseGoogleLink(text) : null;
    if (!info) return false;
    return showLink(info);
  };
  const showLink = async (info) => {
    const my = ++seq;
    results.innerHTML = '<li class="glink-loading"><span class="spin"></span>구글지도 장소 불러오는 중…</li>';
    const p = await F.resolveGoogleLink(info, searchBias());
    if (my !== seq) return true;
    if (p.name === '구글지도 장소') p.name = '';
    // 이름과 위치를 찾았으면 바로 연결
    if (p.name && p.lat != null) {
      results.innerHTML = `<li class="glink-loading">✅ '${esc(p.name)}' 연결 중…</li>`;
      pick(p);
      return true;
    }
    // 드물게 자동으로 못 읽은 경우: 이름만 적으면 되도록
    results.innerHTML = `<li class="glink-card">
      <p class="gl-msg">${p.name ? `<b>${esc(p.name)}</b> 장소예요.<br>지도 위치만 못 찾았는데, 그대로 연결해도 구글지도 버튼은 이 장소로 열려요.` : '이 링크를 자동으로 읽지 못했어요 😢<br><b>장소 이름</b>만 적어주시면 찾아드릴게요.'}</p>
      <input id="gl-name" class="gl-input" maxlength="100" value="${esc(p.name)}" placeholder="장소 이름 (예: 이치란 시부야)">
      <button class="btn primary block" id="gl-find">🔍 찾기</button>
      ${p.name ? `<button class="btn block" id="gl-use">그대로 연결</button>` : ''}
    </li>`;
    $('#gl-find', results).onclick = () => {
      const nm = $('#gl-name', results).value.trim();
      if (!nm) { $('#gl-name', results).focus(); return; }
      showLink({ ...info, name: nm, address: null, lat: null, lng: null, noExpand: true });
    };
    const gu = $('#gl-use', results);
    if (gu) gu.onclick = () => { p.name = $('#gl-name', results).value.trim() || p.name; p.main = p.name; pick(p); };
    return true;
  };
  // 지도에서 직접 고르기 (체인점 지점 고르기 / 핀 위치 맞추기)
  const openPicker = (cands, start) => openLocationPicker({
    title: title || '정확한 위치 지정', candidates: cands, start, query: F.hasGoogleLink(q.value) ? '' : q.value.trim(),
    onDone: (p) => pick(p),
  });
  // 주소를 넣으면 바로 그 위치로
  const showAddress = async (text, auto) => {
    const my = ++seq;
    results.innerHTML = '<li class="glink-loading"><span class="spin"></span>주소 위치 찾는 중…</li>';
    const p = await F.geocodeAddress(text).catch(() => null);
    if (my !== seq) return;
    if (!p) {
      results.innerHTML = '<li class="glink-card"><p class="gl-msg">이 주소를 찾지 못했어요. <b>우편번호</b>(예: 105-0012)까지 넣으면 잘 찾아요.</p><button class="btn block" id="pk-addr">🎯 지도에서 직접 위치 찍기</button></li>';
      $('#pk-addr', results).onclick = () => openPicker([]);
      return;
    }
    if (auto && p.precision === 'exact') { pick(p); return; }
    results.innerHTML = `<li class="glink-card">
      <div class="gl-head">🏠 주소 위치를 찾았어요</div>
      <b>${esc(p.name)}</b>
      <p class="gl-prec ${p.precision === 'exact' ? 'exact' : 'approx'}">${p.precision === 'exact' ? '✅ 번지까지 정확히 찾았어요.' : '📍 동네(丁目)까지 찾았어요. 핀을 정확히 맞추려면 아래 🎯를 눌러주세요.'}</p>
      <button class="btn primary block" id="ad-use">이 위치로 ${onPick ? '연결' : '선택'}</button>
      <button class="btn block" id="ad-pick">🎯 지도에서 정확히 맞추기</button>
    </li>`;
    $('#ad-use', results).onclick = () => pick(p);
    $('#ad-pick', results).onclick = () => openPicker([], p);
  };
  // 검색칸은 줄바꿈을 지워버려서, 붙여넣는 순간의 원본(이름·주소·링크 여러 줄)을 따로 읽음
  q.addEventListener('paste', (e) => {
    const t = e.clipboardData?.getData('text');
    if (!FREE || !t) return;
    if (F.isAddress(t)) { e.preventDefault(); q.value = t.replace(/\s+/g, ' ').trim(); updateGs(); showAddress(q.value, true); return; }
    if (!F.hasGoogleLink(t)) return;
    e.preventDefault();
    q.value = t.replace(/\s+/g, ' ').trim();
    updateGs();
    handleLink(t);
  });
  q.oninput = async () => {
    updateGs();
    if (await handleLink(q.value)) return;
    run(q.value.trim(), false);
  };
  q.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); if (!(FREE && F.hasGoogleLink(q.value))) run(q.value.trim(), true); q.blur(); } };
  const pl = $('#paste-link', el);
  if (pl) {
    pl.onclick = async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (!F.hasGoogleLink(text)) { toast('복사한 내용에 구글지도 링크가 없어요. 구글지도에서 공유 → 복사를 먼저 해주세요.', { ms: 4500 }); return; }
        q.value = text.trim();
        handleLink(text);
      } catch {
        q.focus();
        toast('검색칸을 길게 눌러(컴퓨터는 Ctrl+V) 붙여넣기 해주세요', { ms: 4000 });
      }
    };
  }
  if (FREE) {
    $$('.mchips.in-sheet button', el).forEach((b) => {
      b.onclick = async () => {
        $$('.mchips.in-sheet button', el).forEach((x) => x.classList.toggle('on', x === b));
        const c = searchBias() || { lat: 35.6812, lng: 139.7671 };
        const cat = F.CATS.find((x) => x[0] === b.dataset.cat);
        const my = ++seq;
        results.innerHTML = `<li class="muted pad">주변 ${cat[2]} 찾는 중…</li>`;
        try {
          const list = await F.nearby(cat[0], { s: c.lat - 0.012, w: c.lng - 0.015, n: c.lat + 0.012, e: c.lng + 0.015 }, c);
          if (my !== seq) return;
          if (!list.length) { results.innerHTML = `<li class="muted pad">근처에서 ${cat[2]}을(를) 찾지 못했어요</li>`; return; }
          show(list, { head: `<span>${map ? '지도 중심' : '일정 장소'} 근처 ${cat[1]} ${cat[2]} ${list.length}곳</span>` });
        } catch (err) { if (my === seq) results.innerHTML = `<li class="error pad">주변 검색 실패: ${esc(err.message)}</li>`; }
      };
    });
  }
  if (!onPick) $('#memo-only', el).onclick = () => openMemo();
  if (initial && FREE && F.hasGoogleLink(initial)) { q.value = initial; handleLink(initial); } else if (initial) { q.value = initial; run(initial, true); } else showRecent();
}

function dayOptions(selected) {
  const days = tripDays();
  return days.map((d, i) => `<option value="${d}" ${d === selected ? 'selected' : ''}>Day ${i + 1} · ${shortDay(d)}</option>`).join('')
    + `<option value="" ${!selected ? 'selected' : ''}>📌 장소함 (날짜 미정)</option>`;
}

function defaultDay() { return ['inbox', 'notes', 'shop'].includes(S.day) ? '' : S.day; }

function itemForm(item, { isNew, memo }) {
  return `<form class="form item-form">
    ${memo ? `<label>제목<input name="name" maxlength="100" placeholder="예: 호텔 체크인, 점심 자유시간" value="${esc(item.name || '')}" required></label>` : ''}
    <div class="row2">
      <label>날짜<select name="day">${dayOptions('day' in item ? item.day : defaultDay())}</select></label>
      <label>시간<input type="time" name="time" value="${esc(item.time || '')}"></label>
    </div>
    <label>메모<textarea name="note" rows="3" maxlength="2000" placeholder="예약번호, 꼭 먹을 메뉴, 준비물 등">${esc(item.note || '')}</textarea></label>
    <div class="row form-actions">
      ${isNew ? '<button class="btn primary block">일정에 추가</button>'
    : '<button type="button" class="btn danger ghost" data-a="delete">삭제</button><button class="btn primary grow" data-a="save">저장</button>'}
    </div>
    ${!isNew && item.updatedBy ? `<p class="muted small">마지막 수정: ${esc(item.updatedBy)}</p>` : ''}
    <p class="remote-note" hidden>다른 사람이 이 일정을 방금 수정했어요. <button type="button" class="link" data-a="reload">새 내용 보기</button></p>
  </form>`;
}

function readForm(f) {
  return {
    day: f.day.value || null,
    time: f.time.value || null,
    note: f.note.value.trim() || null,
    ...(f.name && f.name.tagName === 'INPUT' ? { name: f.name.value.trim() } : {}),
  };
}

async function saveNew(data) {
  try {
    const dup = data.placeId && [...S.items.values()].find((i) => i.placeId === data.placeId);
    await DB.addItem(S.tripId, data, me);
    closeAllSheets();
    toast(`'${esc(data.name)}' 추가했어요${dup ? ` <span class="muted">(${dayLabel(dup.day)}에도 있어요)</span>` : ''}`);
    if (data.day !== (['inbox', 'notes', 'shop'].includes(S.day) ? null : S.day)) selectDay(data.day || 'inbox');
  } catch (err) {
    console.error(err);
    toast('추가하지 못했어요. 네트워크를 확인해 주세요.');
  }
}

function openMemo() {
  const el = openSheet(`<h2 class="sheet-title">✎ 일정/메모 추가</h2>${itemForm({}, { isNew: true, memo: true })}`);
  const f = $('form', el);
  setTimeout(() => f.name.focus(), 250);
  f.onsubmit = (e) => { e.preventDefault(); const d = readForm(f); if (d.name) saveNew(d); };
}

function photoFigure(ph) {
  return `<figure><img src="${G.photoUrl(ph.name, 700)}" alt="">${ph.author ? `<figcaption>${ph.authorUri ? `<a href="${esc(ph.authorUri)}" target="_blank" rel="noopener">${esc(ph.author)}</a>` : esc(ph.author)}</figcaption>` : ''}</figure>`;
}
// 사진은 무료 사용량이 적어서 처음엔 1장만, 나머지는 눌렀을 때만 불러옴
function bindMorePhotos(root, p) {
  const btn = root.querySelector('.more-photos');
  if (!btn) return;
  btn.onclick = () => {
    btn.closest('.photos').innerHTML = p.photos.map(photoFigure).join('');
  };
}
function placeHeader(p) {
  return `${p.photos?.length ? `<div class="photos">${photoFigure(p.photos[0])}${p.photos.length > 1 ? `<button type="button" class="more-photos">사진 ${p.photos.length - 1}장 더 보기</button>` : ''}</div>` : ''}
    <div class="place-head">
      <h2>${esc(p.name)}</h2>
      <div class="meta">${p.rating != null ? `<span class="rating big"><span class="star">★</span> ${p.rating.toFixed(1)}</span> <span class="stars">${stars(p.rating)}</span> <span class="muted">리뷰 ${Number(p.userRatingCount || 0).toLocaleString()}개</span>` : '<span class="muted">평점 정보 없음</span>'}</div>
      <div class="meta muted">${[p.category, p.openNow == null ? null : (p.openNow ? '<span class="is-open">영업 중</span>' : '<span class="is-closed">영업 종료</span>'), p.businessStatus === 'CLOSED_PERMANENTLY' ? '<span class="is-closed">폐업</span>' : null].filter(Boolean).join(' · ')}</div>
      ${p.address ? `<div class="addr muted">📍 ${esc(p.address)}</div>` : ''}
      <div class="actions">
        <a class="pill" href="${esc(G.placeLink(p))}" target="_blank" rel="noopener">구글지도 ↗</a>
        ${p.lat != null ? `<a class="pill" href="${esc(G.directionsLink(null, p, 'TRANSIT'))}" target="_blank" rel="noopener">내 위치에서 길찾기</a>` : ''}
        ${p.phone ? `<a class="pill" href="tel:${esc(p.phone)}">📞 전화</a>` : ''}
        ${p.website ? `<a class="pill" href="${esc(p.website)}" target="_blank" rel="noopener">🌐 웹사이트</a>` : ''}
      </div>
    </div>`;
}

function placeExtras(p) {
  return `${p.hours?.length ? `<details class="hours"><summary>영업시간</summary><ul>${p.hours.map((h) => `<li>${esc(h)}</li>`).join('')}</ul></details>` : ''}
    <section class="reviews"><h3>구글 리뷰 ${p.rating != null ? `<span class="muted">★ ${p.rating.toFixed(1)} · ${Number(p.userRatingCount || 0).toLocaleString()}개</span>` : ''}</h3>
    ${p.reviews?.length ? p.reviews.map((r) => `<article class="review">
        <header>${r.authorPhoto ? `<img src="${esc(r.authorPhoto)}" alt="" referrerpolicy="no-referrer">` : '<span class="ph"></span>'}
          <div><b>${r.authorUri ? `<a href="${esc(r.authorUri)}" target="_blank" rel="noopener">${esc(r.author)}</a>` : esc(r.author)}</b>
          <div class="small"><span class="stars">${stars(r.rating)}</span> <span class="muted">${esc(r.when)}</span></div></div></header>
        <p class="clamp">${esc(r.text)}</p></article>`).join('') : '<p class="muted">표시할 리뷰가 없어요.</p>'}
      <a class="btn block small" href="${esc(G.placeLink(p))}" target="_blank" rel="noopener">구글지도에서 리뷰 전체 보기 ↗</a>
      <p class="attribution">Google 제공 데이터</p>
    </section>`;
}

function bindReviewClamp(el) {
  $$('.review p.clamp', el).forEach((p) => { p.onclick = () => p.classList.toggle('clamp'); });
}

// 새 장소 미리보기(검색 결과 / 지도 클릭)
async function openPlace({ placeId }) {
  const el = openSheet('<div class="loading">장소 정보를 불러오는 중…</div>', { className: 'tall' });
  let p;
  try {
    p = await G.placeDetails(placeId);
  } catch (err) {
    $('.sheet-content', el).innerHTML = `<div class="empty"><p>장소 정보를 불러오지 못했어요.<br><small class="muted">${esc(err.message)}</small></p></div>`;
    return;
  }
  const existing = [...S.items.values()].filter((i) => i.placeId === placeId);
  $('.sheet-content', el).innerHTML = `${placeHeader(p)}
    ${existing.length ? `<p class="info">이미 일정에 있어요: ${existing.map((i) => `<button class="link" data-open="${i.id}">${dayLabel(i.day)}${i.time ? ` ${esc(i.time)}` : ''}</button>`).join(', ')}</p>` : ''}
    <h3 class="form-title">일정에 추가</h3>
    ${itemForm({}, { isNew: true })}
    ${placeExtras(p)}`;
  bindReviewClamp(el);
  bindMorePhotos(el, p);
  $$('[data-open]', el).forEach((b) => { b.onclick = () => { closeAllSheets(); setTimeout(() => openItem(b.dataset.open), 300); }; });
  const f = $('form', el);
  f.onsubmit = (e) => {
    e.preventDefault();
    saveNew({
      ...readForm(f), name: p.name, placeId: p.placeId, address: p.address, lat: p.lat, lng: p.lng,
      rating: p.rating, userRatingCount: p.userRatingCount, category: p.category, mapsUrl: p.mapsUrl,
    });
  };
}

// 무료 모드: 장소 머리부분 (구글 평점·리뷰는 미리보기/링크로 확인)
function freeHeader(p, { embed = true } = {}) {
  const gurl = p.mapsUrl || F.googlePlaceUrl(p);
  return `<div class="place-head">
      <h2>${esc(p.name)}</h2>
      ${p.category ? `<div class="meta muted">${esc(p.category)}</div>` : ''}
      ${p.address ? `<div class="addr muted">📍 ${esc(p.address)}</div>` : ''}
      <div class="actions">
        <a class="pill star-pill" href="${esc(gurl)}" target="_blank" rel="noopener">⭐ 구글 평점·리뷰 보기 ↗</a>
        ${p.lat != null ? `<a class="pill" href="${esc(G.directionsLink(null, p, 'TRANSIT'))}" target="_blank" rel="noopener">내 위치에서 길찾기</a>` : ''}
      </div>
    </div>
    ${embed && p.lat != null ? `<div class="gembed"><iframe loading="lazy" src="${F.placeEmbedUrl(p)}" referrerpolicy="no-referrer-when-downgrade" title="구글지도 미리보기"></iframe></div>
      <p class="muted small">구글지도 미리보기예요. 왼쪽 위 카드에 평점이 보이고, 위 ⭐ 버튼을 누르면 리뷰·사진을 자세히 볼 수 있어요.</p>` : ''}`;
}

function openPlaceFree(p) {
  if (!p) return;
  const el = openSheet('', { className: 'tall' });
  const near = (i) => i.lat != null && F.distance(i, p) < 80;
  const existing = [...S.items.values()].filter((i) => near(i) && (i.name.includes(p.name) || p.name.includes(i.name)));
  $('.sheet-content', el).innerHTML = `${freeHeader(p)}
    ${existing.length ? `<p class="info">이미 일정에 있어요: ${existing.map((i) => `<button class="link" data-open="${i.id}">${dayLabel(i.day)}${i.time ? ` ${esc(i.time)}` : ''}</button>`).join(', ')}</p>` : ''}
    <h3 class="form-title">일정에 추가</h3>
    <form class="form item-form">
      <label>이름<input name="name" maxlength="100" value="${esc(p.name)}" required></label>
      <div class="row2">
        <label>날짜<select name="day">${dayOptions(defaultDay())}</select></label>
        <label>시간<input type="time" name="time"></label>
      </div>
      <label>메모<textarea name="note" rows="3" maxlength="2000" placeholder="예약번호, 꼭 먹을 메뉴, 준비물 등"></textarea></label>
      <button class="btn primary block">일정에 추가</button>
    </form>`;
  $$('[data-open]', el).forEach((b) => { b.onclick = () => { closeAllSheets(); setTimeout(() => openItem(b.dataset.open), 300); }; });
  const f = $('form', el);
  f.onsubmit = (e) => {
    e.preventDefault();
    const d = readForm(f);
    if (!d.name) return;
    saveNew({ ...d, address: p.address || null, lat: p.lat, lng: p.lng, category: p.category || null, mapsUrl: p.mapsUrl || F.googlePlaceUrl({ ...p, name: d.name }) });
  };
}

// 기존 일정 상세/편집
let openSheetState = null;
async function openItem(id) {
  const item = S.items.get(id);
  if (!item) return;
  S.openItemId = id;
  focusOnMap(item);
  const hasLoc = item.lat != null || !!item.placeId;
  const el = openSheet('', { className: hasLoc ? 'tall' : '', onClose: () => { S.openItemId = null; openSheetState = null; } });
  const content = $('.sheet-content', el);
  // 무료 모드에서는 이름도 바로 고칠 수 있게(시트에서 온 이름 등), 구글 모드에선 장소 없는 일정만
  const memo = FREE ? true : !item.placeId;
  const base = { ...item, photos: [], reviews: [], hours: [] };
  const head = FREE
    ? (hasLoc ? freeHeader(item) : `<h2 class="sheet-title">✎ ${esc(item.name)}</h2>`)
    : (memo ? `<h2 class="sheet-title">✎ ${esc(item.name)}</h2>` : `<div id="ph">${placeHeader(base)}</div>`);
  content.innerHTML = `${head}
    ${itemForm(item, { isNew: false, memo })}
    <div class="relink-row">
      <button type="button" class="btn small ghost relink" id="relink">📍 ${hasLoc ? '지도 위치 바꾸기' : '지도에 위치 연결하기'}</button>
      ${FREE ? '<button type="button" class="btn small ghost relink" id="repin">🎯 지도에서 정확히 찍기</button>' : ''}
    </div>
    ${!FREE && !memo ? '<div id="extras"><div class="loading">구글 평점·리뷰 불러오는 중…</div></div>' : ''}`;
  const f = $('form', content);
  openSheetState = { el, form: f, dirty: false };
  f.addEventListener('input', () => { if (openSheetState) openSheetState.dirty = true; });
  f.onsubmit = async (e) => {
    e.preventDefault();
    const data = readForm(f);
    if (memo && !data.name) return;
    try {
      await DB.updateItem(S.tripId, id, data, me);
      closeSheet();
      toast('저장했어요');
      if ((data.day || 'inbox') !== S.day) selectDay(data.day || 'inbox');
    } catch (err) { console.error(err); toast('저장하지 못했어요'); }
  };
  $('[data-a=delete]', f).onclick = async () => {
    const ok = await confirmSheet(`'${esc(item.name)}' 일정을 삭제할까요?`, '삭제', true);
    if (ok && await deleteItem(id)) closeAllSheets();
  };
  $('[data-a=reload]', f).onclick = () => {
    const cur = S.items.get(id);
    if (!cur) return;
    f.day.innerHTML = dayOptions(cur.day || '');
    f.time.value = cur.time || '';
    f.note.value = cur.note || '';
    if (memo && f.name) f.name.value = cur.name;
    openSheetState.dirty = false;
    $('.remote-note', f).hidden = true;
  };

  const repin = $('#repin', content);
  if (repin) {
    repin.onclick = () => openLocationPicker({
      title: `'${item.name}' 정확한 위치`, start: hasLoc ? item : null, query: item.name.replace(/[✈️🏨()（）]/gu, ' ').trim(),
      keepName: item.name, onDone: (p) => linkPlace(id, { ...p, mapsUrl: p.mapsUrl || null }),
    });
  }
  const relink = $('#relink', content);
  if (relink) {
    relink.onclick = () => openSearch({
      title: `'${item.name}' 장소 찾기`,
      initial: item.name.replace(/[✈️🏨()（）]/gu, ' ').trim(),
      onPick: (placeId) => linkPlace(id, placeId),
    });
  }

  if (FREE || memo) return;
  try {
    const p = await G.placeDetails(item.placeId);
    if (!el.isConnected) return;
    $('#ph', content).innerHTML = placeHeader(p);
    bindMorePhotos($('#ph', content), p);
    $('#extras', content).innerHTML = placeExtras(p);
    bindReviewClamp(content);
    // 평점이 바뀌었으면 목록에 보이는 값도 최신으로
    if (p.rating !== item.rating || p.userRatingCount !== item.userRatingCount) {
      DB.patchPlaceSnapshot(S.tripId, id, { rating: p.rating, userRatingCount: p.userRatingCount }).catch(() => {});
    }
  } catch (err) {
    if (!el.isConnected) return;
    $('#extras', content).innerHTML = `<p class="muted pad">구글 정보를 불러오지 못했어요 (${esc(err.message)})</p>`;
  }
}

// 일정의 날짜·시간·메모·이름은 그대로 두고 장소(위치)만 연결/교체
async function linkPlace(id, placeId) {
  try {
    const p = FREE ? placeId : await G.placeDetails(placeId);
    if (FREE) {
      p.placeId = null; p.rating = null; p.userRatingCount = null;
      p.mapsUrl = p.mapsUrl || F.googlePlaceUrl({ ...p, name: S.items.get(id)?.name || p.name });
    }
    const cur = S.items.get(id);
    const autoNote = "📍 위치는 이름으로 자동 검색했어요. 다르면 '장소 바꾸기'를 눌러주세요.";
    const note = (cur?.note || '').split('\n').filter((l) => l !== autoNote && !/^📍 (위치는 이름으로|지도 위치는|어느|지점|정확한)/u.test(l)).join('\n').trim() || null;
    await DB.updateItem(S.tripId, id, {
      placeId: p.placeId, lat: p.lat, lng: p.lng, address: p.address, rating: p.rating,
      userRatingCount: p.userRatingCount, category: p.category, mapsUrl: p.mapsUrl, note,
    }, me);
    closeAllSheets();
    toast(!cur || cur.name === p.name ? `'${esc(p.name)}' 위치를 지정했어요` : `'${esc(cur.name)}'에 '${esc(p.name)}' 위치를 연결했어요`);
    setTimeout(() => openItem(id), 350);
  } catch (err) {
    console.error(err);
    toast(`연결하지 못했어요: ${esc(err.message)}`);
  }
}

// ------------------------------------------------------------------
// 우클릭(컴퓨터) / 길게 누르기(휴대폰) 메뉴 — data-ctx="종류:id" 가 붙은 모든 블록
// ------------------------------------------------------------------
async function deleteItem(id) {
  const item = S.items.get(id);
  if (!item) return false;
  const snapshot = { ...item };
  delete snapshot.id;
  S.myDeletes.add(id);
  try {
    await DB.removeItem(S.tripId, id);
    toast(`'${esc(item.name)}' 삭제했어요`, {
      action: '되돌리기', ms: 6000,
      onAction: () => DB.restoreItem(S.tripId, id, { ...snapshot, updatedBy: me.name, updatedById: me.id }).catch(() => toast('복구 실패')),
    });
    return true;
  } catch { S.myDeletes.delete(id); toast('삭제하지 못했어요'); return false; }
}

async function deleteNote(id) {
  const n = S.notes.get(id);
  if (!n) return false;
  const backup = { title: n.title, body: n.body, order: n.order };
  try {
    await DB.removeNote(S.tripId, id);
    toast(`'${esc(n.title)}' 메모를 삭제했어요`, { action: '되돌리기', ms: 6000, onAction: () => DB.addNote(S.tripId, backup, me) });
    return true;
  } catch { toast('삭제하지 못했어요'); return false; }
}

async function duplicateItem(id) {
  const it = S.items.get(id);
  if (!it) return;
  const copy = { ...it };
  for (const k of ['id', 'createdAt', 'updatedAt', 'updatedBy', 'updatedById']) delete copy[k];
  copy.order = (it.order || Date.now()) + 0.5; // 바로 아래에 오도록
  try { await DB.addItem(S.tripId, copy, me); toast(`'${esc(it.name)}' 복제했어요`); } catch { toast('복제하지 못했어요'); }
}

function moveItemDay(id) {
  const it = S.items.get(id);
  if (!it) return;
  const days = tripDays();
  const opts = [...days.map((d, i) => [d, `Day ${i + 1} · ${shortDay(d)}`]), ['', '📌 장소함 (날짜 미정)']];
  const el = openSheet(`<h2 class="sheet-title">📅 '${esc(it.name)}' 날짜 옮기기</h2>
    <ul class="pick-list">${opts.map(([d, l]) => `<li><button data-d="${d}" ${(it.day || '') === d ? 'class="on"' : ''}><b>${l}</b>${(it.day || '') === d ? '<small class="muted">지금 여기</small>' : ''}</button></li>`).join('')}</ul>`);
  $$('[data-d]', el).forEach((b) => {
    b.onclick = async () => {
      const day = b.dataset.d || null;
      closeSheet();
      if ((it.day || null) === day) return;
      try { await DB.updateItem(S.tripId, id, { day }, me); toast(`${dayLabel(day)}(으)로 옮겼어요`); } catch { toast('옮기지 못했어요'); }
    };
  });
}

function tripInfo(id) { return FEATURED.find((t) => t.id === id) || recentTrips().find((t) => t.id === id) || { id, title: '여행' }; }
async function deleteTripFully(id) {
  const t = tripInfo(id);
  const ok = await confirmSheet(`<b>'${esc(t.title)}'</b> 여행을 <b>완전히 삭제</b>할까요?<br><small class="muted">일정·메모·쇼핑 목록이 모든 사람에게서 사라지고 되돌릴 수 없어요.</small>`, '완전 삭제', true);
  if (!ok) return;
  toast('삭제하는 중…', { ms: 1500 });
  try {
    await DB.deleteTrip(id);
    forgetTrip(id);
    toast(`'${esc(t.title)}' 여행을 삭제했어요`);
  } catch (err) {
    console.error(err);
    toast(/permission/i.test(err.message) ? '삭제 권한이 아직 없어요. 새 버전이 배포된 뒤 다시 해주세요. 목록에서만 지울게요.' : '삭제하지 못했어요. 목록에서만 지울게요.');
    forgetTrip(id);
  }
  if (location.hash === '#/home' || !location.hash.startsWith('#/t/')) renderHome();
}

function ctxActions(kind, a, b) {
  if (kind === 'trip') {
    const t = tripInfo(a);
    const link = `${location.origin}${location.pathname}#/t/${a}`;
    const list = [
      ['↗️', '열기', () => { location.hash = `#/t/${a}`; }],
      ['🔗', '공유 링크 복사', () => navigator.clipboard?.writeText(link).then(() => toast('링크를 복사했어요'), () => toast('복사하지 못했어요'))],
    ];
    if (b === 'featured') {
      list.push(['🙈', '홈에서 숨기기', () => {
        localStorage.setItem('tp.hiddenFeatured', JSON.stringify([...new Set([...hiddenFeatured(), a])]));
        renderHome();
        toast(`'${esc(t.title)}'을(를) 숨겼어요 (사이트 접속 시 바로 열리지도 않아요)`, { action: '되돌리기', onAction: () => { localStorage.setItem('tp.hiddenFeatured', JSON.stringify(hiddenFeatured().filter((x) => x !== a))); renderHome(); } });
      }]);
    } else {
      list.push(['🧹', '최근 목록에서 지우기', () => {
        const backup = recentTrips();
        forgetTrip(a);
        renderHome();
        toast(`'${esc(t.title)}'을(를) 목록에서 지웠어요`, { action: '되돌리기', onAction: () => { localStorage.setItem('tp.recent', JSON.stringify(backup)); renderHome(); } });
      }]);
      list.push(['🗑', '여행 완전 삭제 (모두에게서)', () => deleteTripFully(a), 'danger']);
    }
    return { title: t.title, list };
  }
  if (kind === 'item') {
    const it = S.items.get(a);
    if (!it) return null;
    const hasLoc = it.lat != null;
    const url = it.mapsUrl || (hasLoc ? (FREE ? F.googlePlaceUrl(it) : G.placeLink(it)) : null);
    return { title: it.name, list: [
      ['✏️', '수정', () => openItem(a)],
      ['📅', '날짜 옮기기', () => moveItemDay(a)],
      ['📄', '복제', () => duplicateItem(a)],
      ['📍', hasLoc ? '지도 위치 바꾸기' : '지도에 위치 연결', () => openSearch({ title: `'${it.name}' 장소 찾기`, initial: it.name.replace(/[✈️🏨()（）]/gu, ' ').trim(), onPick: (t) => linkPlace(a, t) })],
      FREE && ['🎯', '지도에서 정확히 찍기', () => openLocationPicker({ title: `'${it.name}' 정확한 위치`, start: hasLoc ? it : null, query: it.name.replace(/[✈️🏨()（）]/gu, ' ').trim(), keepName: it.name, onDone: (p) => linkPlace(a, p) })],
      hasLoc && ['🗺', '지도에서 보기', () => { setView('map'); setTimeout(() => focusOnMap(it), 150); }],
      url && ['🌐', '구글지도에서 열기', () => window.open(url, '_blank', 'noopener')],
      ['🗑', '삭제', () => deleteItem(a), 'danger'],
    ] };
  }
  if (kind === 'note') {
    const n = S.notes.get(a);
    if (!n) return null;
    return { title: n.title, list: [
      ['✏️', '편집', () => openNote(a)],
      ['📄', '복제', () => DB.addNote(S.tripId, { title: `${n.title} (복사)`.slice(0, 100), body: n.body, order: (n.order || 0) + 0.5 }, me).then(() => toast('메모를 복제했어요'), () => toast('복제하지 못했어요'))],
      ['📋', '내용 복사', () => navigator.clipboard?.writeText(`${n.title}\n${n.body || ''}`).then(() => toast('클립보드에 복사했어요'), () => toast('복사하지 못했어요'))],
      ['🗑', '삭제', () => deleteNote(a), 'danger'],
    ] };
  }
  if (kind === 'shop') {
    const x = S.shop.get(a);
    if (!x) return null;
    const url = shopMapsUrl(x);
    return { title: x.name, list: [
      ['✏️', '수정', () => openShopItem(a)],
      [x.done ? '↩️' : '✅', x.done ? '구매 취소' : '구매 완료', () => toggleShop(a)],
      ['📍', x.placeName ? '살 곳 바꾸기' : '살 곳 추가', () => pickShopPlace(a)],
      url && ['🌐', '가게를 구글지도에서 열기', () => window.open(url, '_blank', 'noopener')],
      x.lat != null && !(x.itemId && S.items.has(x.itemId)) && ['📌', '살 곳을 장소함에도 추가', () => addShopPlaceToTrip(a)],
      ['🗑', '삭제', () => deleteShop(a), 'danger'],
    ] };
  }
  if (kind === 'seg') {
    const from = S.items.get(a);
    const to = S.items.get(b);
    if (!from || !to) return null;
    return { title: `${from.name} → ${to.name}`, list: [
      ['🚇', '대중교통 길찾기', () => window.open(G.directionsLink(from, to, 'TRANSIT'), '_blank', 'noopener')],
      ['🚶', '도보 길찾기', () => window.open(G.directionsLink(from, to, 'WALK'), '_blank', 'noopener')],
      ['🚗', '자동차 길찾기', () => window.open(G.directionsLink(from, to, 'DRIVE'), '_blank', 'noopener')],
    ] };
  }
  return null;
}

let ctxEl = null;
let ctxOpenedAt = 0;
function closeCtx() { ctxEl?.remove(); ctxEl = null; }
function showCtx(spec, x, y) {
  const acts = ctxActions(...spec.split(':'));
  if (!acts) return;
  closeCtx();
  ctxOpenedAt = Date.now();
  navigator.vibrate?.(15);
  const list = acts.list.filter(Boolean);
  ctxEl = document.createElement('div');
  ctxEl.className = 'ctx-menu';
  ctxEl.setAttribute('role', 'menu');
  ctxEl.innerHTML = `<div class="ctx-title">${esc(acts.title)}</div>${list.map(([ico, label, , cls], i) => `<button role="menuitem" data-i="${i}" class="${cls || ''}"><span>${ico}</span>${esc(label)}</button>`).join('')}`;
  document.body.appendChild(ctxEl);
  const r = ctxEl.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  ctxEl.style.left = `${Math.max(8, Math.min(x, vw - r.width - 8))}px`;
  ctxEl.style.top = `${Math.max(8, y + r.height > vh - 8 ? y - r.height : y)}px`;
  $$('button', ctxEl).forEach((btn) => {
    btn.onclick = (e) => { e.stopPropagation(); const fn = list[+btn.dataset.i][2]; closeCtx(); fn(); };
  });
  $('button', ctxEl)?.focus({ preventScroll: true });
}

function setupContextMenu() {
  document.addEventListener('contextmenu', (e) => {
    if (ctxEl?.contains(e.target)) { e.preventDefault(); return; }
    const t = e.target.closest('[data-ctx]');
    if (!t || e.target.closest('input, textarea, select')) return;
    const link = e.target.closest('a[href]');
    if (link && link !== t && t.contains(link)) return; // 블록 안의 링크는 브라우저 기본 메뉴
    e.preventDefault();
    if (Date.now() - ctxOpenedAt < 600) return; // 길게 누르기로 이미 열림
    showCtx(t.dataset.ctx, e.clientX, e.clientY);
  });
  // iOS 등 contextmenu 가 안 뜨는 휴대폰용 길게 누르기
  let timer = null;
  let start = null;
  let fired = false;
  document.addEventListener('touchstart', (e) => {
    fired = false;
    const t = e.target.closest('[data-ctx]');
    if (!t || e.touches.length > 1 || e.target.closest('input, textarea')) return;
    const p = e.touches[0];
    start = { x: p.clientX, y: p.clientY };
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (Date.now() - ctxOpenedAt < 600) return;
      fired = true;
      showCtx(t.dataset.ctx, start.x, start.y);
    }, 520);
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!timer || !start) return;
    const p = e.touches[0];
    if (Math.abs(p.clientX - start.x) > 10 || Math.abs(p.clientY - start.y) > 10) { clearTimeout(timer); timer = null; }
  }, { passive: true });
  document.addEventListener('touchend', (e) => {
    clearTimeout(timer); timer = null;
    if (fired) { e.preventDefault(); fired = false; } // 메뉴를 연 뒤 손을 떼도 항목이 열리지 않게
  });
  document.addEventListener('click', (e) => {
    if (!ctxEl) return;
    if (ctxEl.contains(e.target)) return;
    e.preventDefault(); e.stopPropagation(); closeCtx();
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeCtx(); });
  window.addEventListener('resize', closeCtx);
  document.addEventListener('scroll', closeCtx, true);
  window.addEventListener('hashchange', closeCtx);
}
setupContextMenu();

// ------------------------------------------------------------------
// 여행 메모 (항공·숙소, 구매목록, 취향 등)
// ------------------------------------------------------------------
function linkify(text) {
  return esc(text).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`);
}

function renderNotes(el) {
  const notes = [...S.notes.values()].sort((a, b) => (a.order || 0) - (b.order || 0));
  el.innerHTML = `<div class="day-head"><div><h2 style="--c:#475569">📝 메모</h2>
      <p class="muted">항공·숙소, 구매목록, 취향 등 함께 보는 메모</p></div>
      <button class="btn small" id="add-note">＋ 메모</button></div>
    ${notes.length ? notes.map((n) => `<article class="note-card" data-id="${n.id}" data-ctx="note:${n.id}">
        <header><h3>${esc(n.title)}</h3><button class="btn small ghost" data-edit="${n.id}">편집</button></header>
        <div class="note-body">${linkify(n.body || '')}</div>
        ${n.updatedBy ? `<div class="by muted">${esc(n.updatedBy)}</div>` : ''}
      </article>`).join('') : '<div class="empty"><div class="big">📝</div><p>아직 메모가 없어요.<br>준비물, 구매목록 등을 적어두세요.</p></div>'}
    <div class="spacer"></div>`;
  $('#add-note', el).onclick = () => openNote(null);
  $$('[data-edit]', el).forEach((b) => { b.onclick = () => openNote(b.dataset.edit); });
}

function openNote(id) {
  const n = id ? S.notes.get(id) : { title: '', body: '' };
  if (!n) return;
  const el = openSheet(`<form class="form note-form">
      <h2 class="sheet-title">${id ? '메모 편집' : '새 메모'}</h2>
      <label>제목<input name="title" maxlength="100" value="${esc(n.title)}" placeholder="예: 준비물" required></label>
      <label>내용<textarea name="body" rows="14" maxlength="20000" placeholder="자유롭게 적어주세요">${esc(n.body || '')}</textarea></label>
      <div class="row form-actions">
        ${id ? '<button type="button" class="btn danger ghost" data-a="delete">삭제</button>' : ''}
        <button class="btn primary grow">${id ? '저장' : '추가'}</button>
      </div>
    </form>`, { className: 'tall' });
  const f = $('form', el);
  if (!id) setTimeout(() => f.title.focus(), 250);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const data = { title: f.title.value.trim(), body: f.body.value };
    if (!data.title) return;
    try {
      if (id) await DB.updateNote(S.tripId, id, data, me);
      else await DB.addNote(S.tripId, data, me);
      closeSheet();
      toast('저장했어요');
    } catch (err) { console.error(err); toast('저장하지 못했어요'); }
  };
  const del = $('[data-a=delete]', f);
  if (del) {
    del.onclick = async () => {
      const ok = await confirmSheet(`'${esc(n.title)}' 메모를 삭제할까요?`, '삭제', true);
      if (ok && await deleteNote(id)) closeAllSheets();
    };
  }
}

// ------------------------------------------------------------------
// 쇼핑 목록
// ------------------------------------------------------------------
const STORE_SUGGEST = ['돈키호테', '편의점', '세븐일레븐', '칼디', '무인양품', '공항면세점', '드럭스토어', '로프트', '포켓몬 스토어'];

function knownNames() {
  const set = new Set([me.name, ...S.presence.map((p) => p.name)]);
  for (const x of S.shop.values()) if (x.who) set.add(x.who);
  return [...set].filter(Boolean);
}

const NO_PLACE = { placeName: null, placeId: null, placeAddress: null, lat: null, lng: null, mapsUrl: null, itemId: null };
function shopMapsUrl(x) {
  if (x.mapsUrl) return x.mapsUrl;
  if (x.lat != null) return F.googlePlaceUrl({ name: x.placeName, lat: x.lat, lng: x.lng });
  return null;
}
function placeChip(x) {
  if (!x.placeName) return '';
  const url = shopMapsUrl(x);
  return url ? `<a class="place-chip" href="${esc(url)}" target="_blank" rel="noopener" title="구글지도에서 보기">📍 ${esc(x.placeName)}</a>`
    : `<span class="place-chip">📍 ${esc(x.placeName)}</span>`;
}

/**
 * 살 수 있는 곳 고르기: 가게 검색 또는 일정에 있는 장소에서 선택.
 * 고르면 onChosen({ placeName, lat, lng, ... }) 를 부르고, 연결 해제는 onChosen(NO_PLACE).
 */
function choosePlace({ thing, initial, current }, onChosen) {
  const places = [...S.items.values()].filter((i) => i.lat != null)
    .sort((a, b) => (a.day || 'zzzz').localeCompare(b.day || 'zzzz') || (a.time || '').localeCompare(b.time || ''));
  const el = openSheet(`<div class="choose-place">
      <h2 class="sheet-title">📍 ${thing ? `'${esc(thing)}' ` : ''}어디서 살 수 있나요?</h2>
      ${current ? `<p class="info">지금 연결된 곳: <b>${esc(current)}</b></p>` : ''}
      <button class="btn primary block" id="cp-search">🔍 가게·매장 검색해서 고르기</button>
      ${places.length ? `<h3 class="form-title">일정에 있는 장소에서 고르기</h3>
        <ul class="pick-list">${places.map((i) => `<li><button data-item="${i.id}"><b>${esc(i.name)}</b><small class="muted">${esc(dayLabel(i.day))}${i.time ? ` ${esc(i.time)}` : ''}${i.address ? ` · ${esc(i.address)}` : ''}</small></button></li>`).join('')}</ul>` : ''}
      ${current ? '<button class="btn block ghost danger" id="cp-clear">연결 해제</button>' : ''}
    </div>`, { className: 'tall' });
  $('#cp-search', el).onclick = () => openSearch({
    title: thing ? `'${thing}' 살 곳 검색` : '살 곳 검색',
    initial: initial || '',
    onPick: async (target) => {
      try {
        const p = FREE ? target : await G.placeDetails(target);
        const mapsUrl = p.mapsUrl || (FREE ? F.googlePlaceUrl(p) : null);
        onChosen({ placeName: (p.name || '').slice(0, 200), placeId: FREE ? null : (p.placeId || null), placeAddress: p.address || null, lat: p.lat ?? null, lng: p.lng ?? null, mapsUrl, itemId: null }, { fromSearch: true, place: p });
      } catch (err) { toast(`장소를 불러오지 못했어요: ${esc(err.message)}`); }
    },
  });
  $$('[data-item]', el).forEach((b) => {
    b.onclick = () => {
      const i = S.items.get(b.dataset.item);
      if (!i) return;
      onChosen({ placeName: i.name.slice(0, 200), placeId: i.placeId || null, placeAddress: i.address || null, lat: i.lat, lng: i.lng, mapsUrl: i.mapsUrl || (FREE ? F.googlePlaceUrl(i) : null), itemId: i.id });
    };
  });
  const clr = $('#cp-clear', el);
  if (clr) clr.onclick = () => onChosen(NO_PLACE);
}

// 쇼핑 항목에 살 곳을 바로 연결 (목록·우클릭 메뉴·추가 직후 알림에서 사용)
function pickShopPlace(id) {
  const x = S.shop.get(id);
  if (!x) return;
  choosePlace({ thing: x.name, initial: x.store || '', current: x.placeName }, async (place, opt = {}) => {
    const patch = { ...place };
    if (place.placeName && !x.store) patch.store = place.placeName.slice(0, 50);
    try {
      await DB.updateShop(S.tripId, id, patch, me);
      closeAllSheets();
      if (!place.placeName) { toast('살 곳 연결을 해제했어요'); return; }
      if (opt.fromSearch) {
        toast(`'${esc(x.name)}' → 📍 ${esc(place.placeName)}`, {
          action: '장소함에도 추가', ms: 6000,
          onAction: () => addShopPlaceToTrip(id),
        });
      } else toast(`'${esc(x.name)}' → 📍 ${esc(place.placeName)}`);
    } catch (err) { console.error(err); toast('저장하지 못했어요'); }
  });
}

// 살 곳을 📌 장소함(일정)에도 넣어 지도·동선에서 보이게
async function addShopPlaceToTrip(id) {
  const x = S.shop.get(id);
  if (!x || x.lat == null) return;
  try {
    const ref = await DB.addItem(S.tripId, {
      day: null, time: null, name: x.placeName, note: `🛍 살 것: ${x.name}`,
      placeId: x.placeId || null, address: x.placeAddress || null, lat: x.lat, lng: x.lng, mapsUrl: shopMapsUrl(x),
    }, me);
    await DB.updateShop(S.tripId, id, { itemId: ref.id }, me);
    toast(`📌 장소함에 '${esc(x.placeName)}'을(를) 넣었어요`);
  } catch (err) { console.error(err); toast('추가하지 못했어요'); }
}

function renderShop(el) {
  const all = [...S.shop.values()];
  const done = all.filter((x) => x.done).length;
  const list = all.filter((x) => (S.shopFilter === 'todo' ? !x.done : S.shopFilter === 'done' ? x.done : true))
    .sort((a, b) => (a.done ? 1 : 0) - (b.done ? 1 : 0) || (a.order || 0) - (b.order || 0));
  const groups = new Map();
  for (const x of list) {
    const k = x.store || x.placeName || '구매처 미정';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(x);
  }
  const keys = [...groups.keys()].sort((a, b) => (a === '구매처 미정') - (b === '구매처 미정'));
  el.innerHTML = `<div class="day-head"><div><h2 style="--c:#0d9488">🛍 쇼핑 목록</h2>
      <p class="muted">${all.length ? `${all.length}개 중 ${done}개 구매 완료` : '사고 싶은 걸 같이 모아요'}</p></div></div>
    ${all.length ? `<div class="progress"><span style="width:${Math.round((done / all.length) * 100)}%"></span></div>` : ''}
    <form class="shop-add" id="shop-add"><input name="name" maxlength="200" placeholder="살 것 입력 후 추가 (예: 칼디 녹여마시는초코)" autocomplete="off" enterkeyhint="done"><button class="btn primary">추가</button></form>
    <div class="shop-filter">${[['todo', `살 것 ${all.length - done}`], ['done', `산 것 ${done}`], ['all', `전체 ${all.length}`]].map(([k, l]) => `<button data-f="${k}" class="${S.shopFilter === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    ${list.length ? keys.map((k) => `<section class="shop-group"><h3>${esc(k)}</h3><ul class="shop-list">${groups.get(k).map((x) => `
      <li class="shop-row ${x.done ? 'done' : ''}" data-id="${x.id}" data-ctx="shop:${x.id}">
        <button class="shop-check" data-toggle="${x.id}" aria-label="${x.done ? '구매 취소' : '구매 완료'}">${x.done ? '✓' : ''}</button>
        <div class="shop-body">
          <button class="shop-main" data-edit="${x.id}"><b>${esc(x.name)}</b>${x.who || x.note ? `<small>${[x.who ? `👤 ${esc(x.who)}` : '', x.note ? esc(x.note) : ''].filter(Boolean).join(' · ')}</small>` : ''}</button>
          ${x.placeName ? placeChip(x) : ''}
        </div>
        ${x.placeName ? '' : `<button class="shop-pin" data-pin="${x.id}" title="살 곳 추가" aria-label="살 곳 추가">📍<span>살 곳</span></button>`}
      </li>`).join('')}</ul></section>`).join('')
    : `<div class="empty"><div class="big">🛍</div><p>${S.shopFilter === 'done' ? '아직 산 게 없어요.' : S.shopFilter === 'todo' && all.length ? '다 샀어요! 🎉' : '위 입력칸에 살 것을 적어보세요.'}</p></div>`}
    ${all.length ? `<p class="muted small center">항목을 ${isDesktop() ? '오른쪽 클릭' : '길게 누르면'} 수정·삭제·살 곳 연결 메뉴가 나와요.</p>` : ''}
    <div class="spacer"></div>`;
  const f = $('#shop-add', el);
  f.onsubmit = (e) => {
    e.preventDefault();
    const name = f.name.value.trim();
    if (!name) return;
    f.name.value = '';
    const store = STORE_SUGGEST.find((st) => name.startsWith(st)) || null;
    const { id, done: saved } = DB.addShop(S.tripId, { name, store, who: me.name }, me);
    saved.catch(() => toast('추가하지 못했어요'));
    toast(`'${esc(name)}' 추가했어요`, { action: '📍 살 곳 추가', ms: 5000, onAction: () => pickShopPlace(id) });
    setTimeout(() => $('#shop-add input')?.focus(), 50);
  };
  $$('[data-f]', el).forEach((b) => { b.onclick = () => { S.shopFilter = b.dataset.f; renderShop(el); }; });
  $$('[data-toggle]', el).forEach((b) => { b.onclick = () => toggleShop(b.dataset.toggle); });
  $$('[data-edit]', el).forEach((b) => { b.onclick = () => openShopItem(b.dataset.edit); });
  $$('[data-pin]', el).forEach((b) => { b.onclick = () => pickShopPlace(b.dataset.pin); });
}

function toggleShop(id) {
  const x = S.shop.get(id);
  if (!x) return;
  DB.updateShop(S.tripId, x.id, { done: !x.done }, me).catch(() => toast('바꾸지 못했어요'));
  if (!x.done) toast(`'${esc(x.name)}' 구매 완료!`);
}

async function deleteShop(id) {
  const x = S.shop.get(id);
  if (!x) return;
  const backup = {};
  for (const k of ['name', 'store', 'who', 'note', 'done', 'order', ...Object.keys(NO_PLACE)]) if (x[k] != null) backup[k] = x[k];
  try {
    await DB.removeShop(S.tripId, id);
    toast(`'${esc(x.name)}' 삭제했어요`, { action: '되돌리기', ms: 6000, onAction: () => DB.addShop(S.tripId, backup, me) });
    return true;
  } catch { toast('삭제하지 못했어요'); return false; }
}

function openShopItem(id) {
  const x = id ? S.shop.get(id) : { name: '', store: '', who: me.name, note: '' };
  if (!x) return;
  let place = {};
  for (const k of Object.keys(NO_PLACE)) place[k] = x[k] ?? null;
  const el = openSheet(`<form class="form">
      <h2 class="sheet-title">${id ? '쇼핑 항목 편집' : '살 것 추가'}</h2>
      <label>무엇을<input name="name" maxlength="200" value="${esc(x.name)}" placeholder="예: 아누아 나이아신아마이드 10% 세럼" required></label>
      <label>어디서<input name="store" maxlength="50" value="${esc(x.store || '')}" placeholder="예: 돈키호테" list="store-list"></label>
      <datalist id="store-list">${STORE_SUGGEST.map((st) => `<option value="${esc(st)}">`).join('')}</datalist>
      <div class="field-label">살 수 있는 곳 (지도)</div>
      <div class="place-pick" id="place-pick"></div>
      <label>누가 원해요<input name="who" maxlength="40" value="${esc(x.who || '')}" list="who-list"></label>
      <datalist id="who-list">${knownNames().map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
      <label>메모<input name="note" maxlength="1000" value="${esc(x.note || '')}" placeholder="수량, 맛, 가격 등"></label>
      <div class="row form-actions">
        ${id ? '<button type="button" class="btn danger ghost" data-a="delete">삭제</button>' : ''}
        <button class="btn primary grow">${id ? '저장' : '추가'}</button>
      </div>
    </form>`);
  const f = $('form', el);
  const myLevel = sheets.length;
  const pp = $('#place-pick', el);
  const drawPlace = () => {
    pp.innerHTML = place.placeName
      ? `${placeChip(place)}<button type="button" class="btn small ghost" data-a="pick">바꾸기</button>`
      : '<button type="button" class="btn small block" data-a="pick">📍 지도에서 살 곳 찾기 / 일정 장소에서 고르기</button>';
    $('[data-a=pick]', pp).onclick = () => choosePlace({ thing: f.name.value.trim(), initial: f.store.value.trim(), current: place.placeName }, (chosen) => {
      place = { ...chosen };
      if (chosen.placeName && !f.store.value.trim()) f.store.value = chosen.placeName.slice(0, 50);
      closeSheetsTo(myLevel); // 고르기·검색 시트만 닫고 편집 시트로 돌아오기
      drawPlace();
    });
  };
  drawPlace();
  if (!id) setTimeout(() => f.name.focus(), 250);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const data = { name: f.name.value.trim(), store: f.store.value.trim() || null, who: f.who.value.trim() || null, note: f.note.value.trim() || null, ...place };
    if (!data.name) return;
    try {
      if (id) await DB.updateShop(S.tripId, id, data, me);
      else DB.addShop(S.tripId, data, me).done.catch(() => toast('저장하지 못했어요'));
      closeSheet();
    } catch (err) { console.error(err); toast('저장하지 못했어요'); }
  };
  const del = $('[data-a=delete]', f);
  if (del) del.onclick = async () => { if (await deleteShop(id)) closeSheet(); };
}

function refreshOpenItem(data) {
  if (!openSheetState) return;
  const f = openSheetState.form;
  if (data.updatedById === me.id) return;
  if (openSheetState.dirty) { $('.remote-note', f).hidden = false; return; }
  f.day.innerHTML = dayOptions(data.day || '');
  f.time.value = data.time || '';
  f.note.value = data.note || '';
  if (f.name && f.name.tagName === 'INPUT') f.name.value = data.name;
}

// ------------------------------------------------------------------
// 지도
// ------------------------------------------------------------------
let map = null;
let markers = [];
let dayLine = null;
let routeLine = null;
let mapInitStarted = false;
let lastFitKey = '';

function mapMessage(html) {
  const o = $('#map-overlay');
  if (o) { o.innerHTML = html; o.hidden = !html; }
}

function openMapHelp() {
  openSheet(`<div class="map-help">
    <h2 class="sheet-title">지도 기능 켜는 방법</h2>
    <p>배포할 때 <b>요금이 절대 안 나가게 하는 안전장치</b>가 먼저 걸려야 지도가 켜져요. 그게 안 되면 일부러 지도를 꺼둔 상태로 사이트를 올려요.</p>
    <ol>
      <li><b>Firebase 콘솔</b>(console.firebase.google.com) 왼쪽 아래가 <b>Blaze</b>인지 확인 → 아니면 업그레이드(카드 연결)</li>
      <li><b>서비스 계정 역할</b> 확인: console.cloud.google.com → IAM 및 관리자 → <b>IAM</b> → <code>github-deploy@…</code> 줄의 역할에 <b>편집자</b>와 <b>할당량 관리자</b>가 둘 다 있는지 (없으면 연필 아이콘 → 역할 추가)</li>
      <li><b>GitHub</b> 저장소 → <b>Actions</b> → <b>Deploy to Firebase</b> → <b>Run workflow</b> 다시 실행</li>
      <li>3~5분 뒤 실행을 눌러 <b>Summary</b>의 노란 경고(⚠️)와 '지도 API 하루 한도' 표를 확인 → 그대로 복사해서 Claude에게 보내면 고쳐줘요</li>
    </ol>
    <p class="muted small">지도가 꺼져 있어도 일정·메모·쇼핑 목록·실시간 공유는 모두 정상이에요.</p>
  </div>`);
}

// ---------- 무료 모드 지도 (MapLibre + OpenFreeMap: 지도 글자를 한국어/영어/일본어로) ----------
let ml = null;
let mlMarkers = [];
let hitMarkers = [];
let selMarker = null;
let lastAddAt = 0;
const STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
const EMPTY_FC = { type: 'FeatureCollection', features: [] };

function labelExpr(lang) {
  const g = (k) => ['get', k];
  if (lang === 'ko') return ['coalesce', g('name:ko'), g('name:en'), g('name_en'), g('name')];
  if (lang === 'en') return ['coalesce', g('name:en'), g('name_en'), g('name:latin'), g('name')];
  return ['coalesce', g('name:ja'), g('name:nonlatin'), g('name')];
}
function applyMapLang() {
  if (!map?.getStyle) return;
  const style = map.getStyle();
  if (!style?.layers) return;
  for (const layer of style.layers) {
    if (layer.type !== 'symbol') continue;
    const tf = layer.layout?.['text-field'];
    if (!tf || !JSON.stringify(tf).includes('name')) continue;
    map.setLayoutProperty(layer.id, 'text-field', labelExpr(F.getLang()));
  }
}
function setMapLang(lang) {
  F.setLang(lang);
  applyMapLang();
  $$('.langseg button').forEach((b) => b.classList.toggle('on', b.dataset.lang === lang));
  toast(`지도 글자: ${{ ko: '한국어 (없으면 영어)', en: 'English', ja: '日本語 (현지 표기)' }[lang]}`, { ms: 2000 });
}

async function loadML() {
  if (!ml) {
    const [mod] = await Promise.all([import('maplibre-gl'), import('maplibre-gl/dist/maplibre-gl.css')]);
    ml = mod.default || mod;
  }
  return ml;
}

async function initFreeMap() {
  const mapEl = $('#map');
  if (!mapEl) { mapInitStarted = false; return; }
  mapMessage('<div class="map-msg">지도 불러오는 중…</div>');
  try {
    await loadML();
  } catch (err) {
    mapInitStarted = false;
    mapMessage(`<div class="map-msg">지도를 불러오지 못했어요<br><small>${esc(err.message)}</small></div>`);
    return;
  }
  if (!$('#map')) { mapInitStarted = false; return; }
  const c = searchBias() || { lat: 35.6812, lng: 139.7671 };
  map = new ml.Map({
    container: mapEl, style: STYLE_URL, center: [c.lng, c.lat], zoom: 13,
    attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false, touchPitch: false,
  });
  if (import.meta.env.DEV) window.__tpMap = map;
  map.touchZoomRotate.disableRotation();
  if (isDesktop()) map.addControl(new ml.NavigationControl({ showCompass: false }), 'bottom-right');
  map.on('load', () => {
    applyMapLang();
    map.addSource('dayline', { type: 'geojson', data: EMPTY_FC });
    map.addLayer({ id: 'dayline', type: 'line', source: 'dayline', layout: { 'line-cap': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 3, 'line-opacity': 0.85, 'line-dasharray': [2, 2] } });
    mapMessage('');
    renderMap(true);
  });
  map.on('error', (e) => console.warn('map', e?.error?.message || e));
  // 컴퓨터: 오른쪽 클릭 / 휴대폰: 길게 누르기 → 그 위치 정보 카드
  const onMarker = (ev) => ev?.target?.closest?.('.maplibregl-marker');
  map.on('contextmenu', (e) => { if (!onMarker(e.originalEvent)) pickPoint(e.lngLat); });
  let lp = null;
  const cancel = () => { clearTimeout(lp); lp = null; };
  map.on('touchstart', (e) => {
    cancel();
    if (e.originalEvent.touches?.length !== 1 || onMarker(e.originalEvent)) return;
    const ll = e.lngLat;
    lp = setTimeout(() => { lp = null; navigator.vibrate?.(15); pickPoint(ll); }, 600);
  });
  ['touchend', 'touchcancel', 'movestart', 'zoomstart'].forEach((ev) => map.on(ev, cancel));
  map.on('click', (e) => { if (!onMarker(e.originalEvent)) closeMapPanel(); });
  map.on('moveend', () => { const r = $('#research'); if (r) r.hidden = !S.mapCat; });
  mapMessage('');
  const hint = $('#map-hint');
  if (hint) hint.hidden = false;
  setupMapSearch();
  setTimeout(() => map?.resize(), 60);
}

async function pickPoint(ll) {
  if (Date.now() - lastAddAt < 1000) return;
  lastAddAt = Date.now();
  showSelPin({ lat: ll.lat, lng: ll.lng });
  toast('이 위치 정보를 찾는 중…', { ms: 1500 });
  try { showPlaceCard(await F.reverse(ll.lat, ll.lng)); } catch (err) { toast(esc(err.message)); }
}

function pinWrap(inner, ctx, title, onClick) {
  const w = document.createElement('div');
  w.className = 'mpin';
  if (ctx) w.dataset.ctx = ctx;
  if (title) w.title = title;
  w.appendChild(inner);
  w.addEventListener('click', (e) => { e.stopPropagation(); onClick?.(); });
  return w;
}

function renderFreeMap(refit) {
  if (!map || !ml) return;
  mlMarkers.forEach((m) => m.remove());
  mlMarkers = [];
  const sets = S.showAllOnMap ? [...tripDays().map((d) => [d, itemsOn(d)]), ['inbox', itemsOn('inbox')]] : [[S.day, itemsOn(S.day)]];
  const pts = [];
  const lines = [];
  for (const [day, list] of sets) {
    const focus = day === S.day;
    let n = 0;
    const path = [];
    for (const it of list) {
      if (it.lat == null) continue;
      n++;
      path.push([it.lng, it.lat]);
      const el = pinWrap(pinEl(day === 'inbox' ? '•' : String(n), dayColor(day), !focus), `item:${it.id}`, it.name, () => openItem(it.id));
      el.style.zIndex = focus ? 3 : 1;
      mlMarkers.push(new ml.Marker({ element: el, anchor: 'bottom' }).setLngLat([it.lng, it.lat]).addTo(map));
      if (focus || S.showAllOnMap) pts.push([it.lng, it.lat]);
    }
    if (day !== 'inbox' && focus && path.length >= 2) lines.push({ type: 'Feature', properties: { color: dayColor(day) }, geometry: { type: 'LineString', coordinates: path } });
  }
  if (S.day === 'shop') {
    for (const x of S.shop.values()) {
      if (x.lat == null) continue;
      const el = pinWrap(pinEl('🛍', x.done ? '#94a3b8' : '#0d9488', false), `shop:${x.id}`, `${x.name} · ${x.placeName}`, () => openShopItem(x.id));
      el.style.zIndex = 3;
      mlMarkers.push(new ml.Marker({ element: el, anchor: 'bottom' }).setLngLat([x.lng, x.lat]).addTo(map));
      pts.push([x.lng, x.lat]);
    }
  }
  map.getSource('dayline')?.setData({ type: 'FeatureCollection', features: lines });
  const key = `${S.day}|${S.showAllOnMap}|${pts.length}`;
  if ((refit || key !== lastFitKey) && pts.length) {
    lastFitKey = key;
    if (pts.length === 1) map.easeTo({ center: pts[0], zoom: 15 });
    else {
      const b = new ml.LngLatBounds(pts[0], pts[0]);
      pts.forEach((p) => b.extend(p));
      map.fitBounds(b, { padding: { top: 140, bottom: 60, left: 50, right: 50 }, maxZoom: 16, duration: 500 });
    }
  }
}

// ---------- 지도 위 검색 (구글지도처럼) ----------
function fmtKm(m) { return m == null ? '' : m < 1000 ? `${Math.round(m / 10) * 10}m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)}km`; }
function resultRow(r, { recent = false } = {}) {
  return `<button class="rrow" data-rid="${esc(r.id)}">
    <span class="rico">${recent ? '🕘' : esc(r.icon || '📍')}</span>
    <span class="rtxt"><b>${esc(r.main || r.name)}</b><small>${esc([r.category, r.secondary || r.address].filter(Boolean).join(' · '))}</small></span>
    ${r.dist != null ? `<span class="rdist">${fmtKm(r.dist)}</span>` : ''}
  </button>`;
}
function tripPlaceMatches(p) {
  return [...S.items.values()].filter((i) => i.lat != null && F.distance(i, p) < 80 && (i.name.includes(p.name) || p.name.includes(i.name)));
}

function closeMapPanel() { const pn = $('#mpanel'); if (pn) pn.hidden = true; }
function openMapPanel(html) {
  const pn = $('#mpanel');
  if (!pn) return null;
  pn.innerHTML = html;
  pn.hidden = false;
  $$('[data-rid]', pn).forEach((b) => { b.onclick = () => { const p = F.fromResult(b.dataset.rid); if (p) selectPlace(p); }; });
  return pn;
}
function showRecents() {
  const rec = F.recents();
  rec.forEach(F.keep);
  const mine = [...S.items.values()].filter((i) => i.lat != null).slice(0, 0);
  if (!rec.length && !mine.length) { openMapPanel('<p class="rempty">장소 이름을 입력해 보세요<br><small>한국어·영어·일본어 이름 모두 검색돼요 (예: 도쿄타워, Tokyo Tower, 東京タワー)</small></p>'); return; }
  const pn = openMapPanel(`<div class="rhead"><span>최근 검색</span><button class="link" id="rclear">기록 지우기</button></div>${rec.map((r) => resultRow(r, { recent: true })).join('')}`);
  const rc = pn && $('#rclear', pn);
  if (rc) rc.onclick = () => { F.clearRecents(); showRecents(); };
}

function showSelPin(p) {
  selMarker?.remove();
  const el = document.createElement('div');
  el.className = 'selpin';
  el.innerHTML = '<svg viewBox="0 0 24 34" width="30" height="42"><path d="M12 0C5.4 0 0 5.3 0 11.9 0 20.8 12 34 12 34s12-13.2 12-22.1C24 5.3 18.6 0 12 0z" fill="#ea4335"/><circle cx="12" cy="12" r="4.6" fill="#a50e0e"/></svg>';
  selMarker = new ml.Marker({ element: el, anchor: 'bottom' }).setLngLat([p.lng, p.lat]).addTo(map);
}
function clearHits() { hitMarkers.forEach((m) => m.remove()); hitMarkers = []; }

function selectPlace(p, { fly = true } = {}) {
  if (!map) return;
  if (p.lat == null) { closeMapPanel(); openPlaceFree(p); return; }
  F.addRecent(p);
  closeMapPanel();
  const q = $('#mq');
  if (q) { q.value = p.name; q.blur(); $('#mq-clear').hidden = false; }
  showSelPin(p);
  if (fly) map.flyTo({ center: [p.lng, p.lat], zoom: Math.max(map.getZoom(), 16), offset: [0, isDesktop() ? 0 : -60], duration: 700 });
  showPlaceCard(p);
}

function showPlaceCard(p) {
  const card = $('#pcard');
  if (!card) return;
  const bias = searchBias();
  const d = p.dist ?? (bias ? F.distance(bias, p) : null);
  const existing = tripPlaceMatches(p);
  $('#map-hint')?.setAttribute('hidden', '');
  card.innerHTML = `<button class="pcard-x" aria-label="닫기">✕</button>
    <div class="pcard-main">
      <span class="rico big">${esc(p.icon || '📍')}</span>
      <div class="rtxt"><b>${esc(p.name)}</b>
        <small>${esc([p.category, d != null ? `지도 중심에서 ${fmtKm(d)}` : ''].filter(Boolean).join(' · '))}</small>
        ${p.address ? `<small>${esc(p.address)}</small>` : ''}</div>
    </div>
    ${existing.length ? `<p class="pcard-info">이미 일정에 있어요: ${existing.map((i) => `<button class="link" data-open="${i.id}">${dayLabel(i.day)}${i.time ? ` ${esc(i.time)}` : ''}</button>`).join(', ')}</p>` : ''}
    <div class="pcard-actions">
      <button class="btn primary" data-a="add">＋ 일정에 추가</button>
      <a class="btn" href="${esc(p.mapsUrl || F.googlePlaceUrl(p))}" target="_blank" rel="noopener">⭐ 평점·리뷰</a>
      <a class="btn" href="${esc(G.directionsLink(null, p, 'TRANSIT'))}" target="_blank" rel="noopener">🚇 길찾기</a>
    </div>`;
  card.hidden = false;
  $('.pcard-x', card).onclick = () => { card.hidden = true; selMarker?.remove(); selMarker = null; };
  $('[data-a=add]', card).onclick = () => openPlaceFree(p);
  $$('[data-open]', card).forEach((b) => { b.onclick = () => openItem(b.dataset.open); });
}

// ---------- 🎯 지도에서 정확한 위치 지정 (체인점 지점 고르기 / 핀 직접 맞추기) ----------
function openLocationPicker({ title = '정확한 위치 지정', candidates = [], start = null, query = '', keepName = '', onDone }) {
  const el = openSheet(`<div class="picker">
      <h2 class="sheet-title">🎯 ${esc(title)}</h2>
      <div class="search-bar gstyle"><span>🔍</span><input id="pk-q" type="search" placeholder="지점 이름·주소로 이동 (예: 一蘭 渋谷, 105-0012)" autocomplete="off" enterkeyhint="search" value="${esc(query)}"></div>
      <div class="pk-map-wrap"><div id="pk-map"></div>
        <svg class="pk-cross" viewBox="0 0 24 34" width="34" height="48"><path d="M12 0C5.4 0 0 5.3 0 11.9 0 20.8 12 34 12 34s12-13.2 12-22.1C24 5.3 18.6 0 12 0z" fill="#ea4335"/><circle cx="12" cy="12" r="4.6" fill="#a50e0e"/></svg>
      </div>
      <p class="pk-hint">지도를 움직여 <b>빨간 핀</b>을 정확한 곳에 맞추거나, 번호 핀을 눌러 지점을 고르세요.</p>
      <ul class="pk-list" id="pk-list"></ul>
      <div class="pk-bottom"><div class="pk-addr" id="pk-addr">위치 확인 중…</div>
        <button class="btn primary block" id="pk-done">📍 이 위치로 지정</button></div>
    </div>`, { className: 'tall picker-sheet' });
  let pm = null;
  let cands = [];
  let chosen = null;
  let candMarkers = [];
  let here = null; // 핀 위치의 주소 정보
  const list = $('#pk-list', el);
  const addrEl = $('#pk-addr', el);
  const drawCands = () => {
    for (const mk of candMarkers) mk.remove();
    candMarkers = [];
    list.innerHTML = cands.map((c, i) => `<li><button class="rrow ${chosen === c ? 'on' : ''}" data-ci="${i}"><span class="rico num-ico">${i + 1}</span><span class="rtxt"><b>${esc(c.name)}</b><small>${esc([c.category, c.secondary || c.address].filter(Boolean).join(' · '))}</small></span>${c.dist != null ? `<span class="rdist">${fmtKm(c.dist)}</span>` : ''}</button></li>`).join('');
    $$('[data-ci]', list).forEach((b) => { b.onclick = () => choose(cands[+b.dataset.ci]); });
    if (!pm) return;
    cands.forEach((c, i) => {
      const pin = document.createElement('button');
      pin.className = `hitpin num ${chosen === c ? 'on' : ''}`;
      pin.textContent = String(i + 1);
      pin.title = c.name;
      pin.addEventListener('click', (e) => { e.stopPropagation(); choose(c); });
      candMarkers.push(new ml.Marker({ element: pin }).setLngLat([c.lng, c.lat]).addTo(pm));
    });
  };
  const choose = (c) => {
    chosen = c;
    pm?.flyTo({ center: [c.lng, c.lat], zoom: Math.max(pm.getZoom(), 17), duration: 600 });
    drawCands();
    addrEl.innerHTML = `<b>${esc(c.name)}</b><br><small>${esc(c.address || c.secondary || '')}</small>`;
  };
  const fitCands = () => {
    if (!pm || !cands.length) return;
    if (cands.length === 1) { pm.jumpTo({ center: [cands[0].lng, cands[0].lat], zoom: 16 }); return; }
    const b = new ml.LngLatBounds([cands[0].lng, cands[0].lat], [cands[0].lng, cands[0].lat]);
    cands.forEach((c) => b.extend([c.lng, c.lat]));
    pm.fitBounds(b, { padding: 50, maxZoom: 16, duration: 0 });
  };
  const setCands = (arr) => {
    const bias = searchBias();
    cands = arr.filter((c) => c.lat != null).slice(0, 20);
    if (bias) cands.forEach((c) => { c.dist = c.dist ?? F.distance(bias, c); });
    chosen = null;
    drawCands();
    fitCands();
  };
  const lookHere = debounce(async () => {
    if (!pm || !el.isConnected) return;
    const c = pm.getCenter();
    if (chosen && F.distance(chosen, { lat: c.lat, lng: c.lng }) < 25) return;
    if (chosen) { chosen = null; drawCands(); }
    addrEl.textContent = '위치 확인 중…';
    try {
      here = await F.reverse(c.lat, c.lng);
      if (el.isConnected && !chosen) addrEl.innerHTML = `<b>${esc(here.name)}</b><br><small>${esc(here.address)}</small>`;
    } catch { if (el.isConnected) addrEl.textContent = `${c.lat.toFixed(5)}, ${c.lng.toFixed(5)}`; }
  }, 800);

  (async () => {
    try { await loadML(); } catch (err) { addrEl.textContent = `지도를 불러오지 못했어요: ${err.message}`; return; }
    if (!el.isConnected) return;
    const c = start?.lat != null ? start : (candidates[0]?.lat != null ? candidates[0] : (searchBias() || { lat: 35.6812, lng: 139.7671 }));
    pm = new ml.Map({ container: $('#pk-map', el), style: STYLE_URL, center: [c.lng, c.lat], zoom: start ? 17 : 15, attributionControl: { compact: true }, dragRotate: false, touchPitch: false });
    if (import.meta.env.DEV) window.__tpPicker = pm;
    pm.touchZoomRotate.disableRotation();
    pm.on('load', () => {
      const style = pm.getStyle();
      for (const layer of style.layers || []) {
        const tf = layer.layout?.['text-field'];
        if (layer.type === 'symbol' && tf && JSON.stringify(tf).includes('name')) pm.setLayoutProperty(layer.id, 'text-field', labelExpr(F.getLang()));
      }
    });
    pm.on('moveend', lookHere);
    if (candidates.length) setCands(candidates); else lookHere();
    setTimeout(() => pm?.resize(), 300);
  })();

  // 검색칸: 주소 → 그 위치로, 링크 → 그 장소로, 이름 → 지점 후보들
  const q = $('#pk-q', el);
  let seq = 0;
  const go = async () => {
    const text = q.value.trim();
    if (text.length < 2) return;
    const my = ++seq;
    addrEl.textContent = '찾는 중…';
    try {
      if (F.isAddress(text)) {
        const g = await F.geocodeAddress(text);
        if (my !== seq) return;
        if (!g) { addrEl.textContent = '주소를 찾지 못했어요. 우편번호까지 넣어보세요.'; return; }
        pm?.flyTo({ center: [g.lng, g.lat], zoom: 18, duration: 600 });
        return;
      }
      if (F.hasGoogleLink(text)) {
        const g = await F.resolveGoogleLink(F.parseGoogleLink(text), searchBias());
        if (my !== seq) return;
        if (g.lat != null) setCands([g]); else addrEl.textContent = '링크에서 위치를 찾지 못했어요. 지도를 직접 움직여 주세요.';
        return;
      }
      const res = await F.search(text, pm ? { lat: pm.getCenter().lat, lng: pm.getCenter().lng } : searchBias(), { full: true });
      if (my !== seq) return;
      if (!res.length) { addrEl.textContent = '검색 결과가 없어요. 지도를 직접 움직여 주세요.'; return; }
      setCands(res);
      addrEl.textContent = `${res.length}곳을 찾았어요. 번호를 눌러 고르세요.`;
    } catch (err) { if (my === seq) addrEl.textContent = `검색 실패: ${err.message}`; }
  };
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); q.blur(); go(); } });
  q.addEventListener('paste', (e) => {
    const t = e.clipboardData?.getData('text');
    if (!t) return;
    e.preventDefault();
    q.value = t.replace(/\s+/g, ' ').trim();
    go();
  });
  if (query && !candidates.length && !start) go();

  $('#pk-done', el).onclick = () => {
    if (!pm) return;
    const c = pm.getCenter();
    const lat = +c.lat.toFixed(6);
    const lng = +c.lng.toFixed(6);
    const base = chosen && F.distance(chosen, { lat, lng }) < 25 ? chosen : null;
    const name = base?.name || keepName || here?.name || '선택한 위치';
    const p = F.keep({
      id: `p${lat},${lng}`, placeId: `p${lat},${lng}`, name, main: name, lat, lng,
      address: base?.address || here?.address || '', category: base?.category || null, icon: base?.icon || '📍',
      mapsUrl: base?.mapsUrl || null, precision: 'exact',
    });
    closeSheet();
    setTimeout(() => onDone?.(p), 350); // 시트 닫힘(뒤로가기)이 끝난 뒤
  };
}

async function runNearby(catKey) {
  if (!map) return;
  const chips = $$('#mchips button');
  if (S.mapCat === catKey) { // 같은 칩을 다시 누르면 끄기
    S.mapCat = null; clearHits(); closeMapPanel();
    chips.forEach((b) => b.classList.remove('on'));
    $('#research').hidden = true;
    return;
  }
  S.mapCat = catKey;
  chips.forEach((b) => b.classList.toggle('on', b.dataset.cat === catKey));
  $('#research').hidden = true;
  if (map.getZoom() < 13) { toast('지도를 조금 더 확대한 뒤 눌러주세요 (주변만 찾아요)'); map.easeTo({ zoom: 14 }); return; }
  const b = map.getBounds();
  const c = map.getCenter();
  const cat = F.CATS.find((x) => x[0] === catKey);
  openMapPanel(`<p class="rempty">주변 ${cat[2]} 찾는 중…</p>`);
  try {
    const list = await F.nearby(catKey, { s: b.getSouth(), w: b.getWest(), n: b.getNorth(), e: b.getEast() }, { lat: c.lat, lng: c.lng });
    if (S.mapCat !== catKey) return;
    clearHits();
    for (const p of list) {
      const el = document.createElement('button');
      el.className = 'hitpin';
      el.title = p.name;
      el.textContent = p.icon || cat[1];
      el.addEventListener('click', (e) => { e.stopPropagation(); selectPlace(p, { fly: false }); });
      hitMarkers.push(new ml.Marker({ element: el }).setLngLat([p.lng, p.lat]).addTo(map));
    }
    if (!list.length) { openMapPanel(`<p class="rempty">이 지역에서 ${cat[2]}을(를) 찾지 못했어요.<br><small>지도를 옮긴 뒤 다시 눌러보세요.</small></p>`); return; }
    openMapPanel(`<div class="rhead"><span>이 지역 ${cat[1]} ${cat[2]} ${list.length}곳</span><button class="link" id="rhide">지도만 보기</button></div>${list.map((r) => resultRow(r)).join('')}`);
    $('#rhide').onclick = closeMapPanel;
  } catch (err) {
    if (S.mapCat === catKey) openMapPanel(`<p class="rempty error">주변 검색 실패: ${esc(err.message)}</p>`);
  }
}

let mapSearchReady = false;
function setupMapSearch() {
  const q = $('#mq');
  if (!q || mapSearchReady) return;
  mapSearchReady = true;
  let seq = 0;
  const run = debounce(async (text, full) => {
    const my = ++seq;
    if (text.length < 2) { if (!text) showRecents(); return; }
    openMapPanel('<p class="rempty">검색 중…</p>');
    try {
      const list = await F.search(text, searchBias(), { full });
      if (my !== seq) return;
      if (!list.length) { openMapPanel('<p class="rempty">검색 결과가 없어요<br><small>다른 언어 이름으로도 찾아보세요 (예: 영어·일본어)</small></p>'); return; }
      openMapPanel(list.map((r) => resultRow(r)).join(''));
    } catch (err) {
      if (my === seq) openMapPanel(`<p class="rempty error">검색 실패: ${esc(err.message)}</p>`);
    }
  }, 450);
  q.addEventListener('focus', () => { if (!q.value.trim()) showRecents(); else run(q.value.trim(), false); });
  const tryLink = async (text) => {
    if (F.isAddress(text)) {
      ++seq;
      openMapPanel('<p class="rempty">주소 위치 찾는 중…</p>');
      const g = await F.geocodeAddress(text).catch(() => null);
      if (!g) { openMapPanel('<p class="rempty">주소를 찾지 못했어요. 우편번호(예: 105-0012)까지 넣어보세요.</p>'); return true; }
      selectPlace(g);
      return true;
    }
    const info = F.parseGoogleLink(text);
    if (!info) return false;
    ++seq;
    openMapPanel('<p class="rempty">구글지도 장소 불러오는 중…</p>');
    const p = await F.resolveGoogleLink(info, searchBias());
    q.value = p.name === '구글지도 장소' ? '' : p.name;
    if (p.lat == null) { closeMapPanel(); toast('지도 위치는 못 찾았어요. 장소 이름을 확인해 주세요.'); openPlaceFree(p); return true; }
    selectPlace(p);
    return true;
  };
  q.addEventListener('paste', (e) => {
    const t = e.clipboardData?.getData('text');
    if (!t || !(F.hasGoogleLink(t) || F.isAddress(t))) return;
    e.preventDefault();
    q.value = t.replace(/\s+/g, ' ').trim();
    $('#mq-clear').hidden = false;
    tryLink(t);
  });
  q.addEventListener('input', async () => {
    $('#mq-clear').hidden = !q.value;
    if (F.isAddress(q.value)) { ++seq; openMapPanel('<p class="rempty">🏠 주소예요. <b>검색</b> 또는 Enter를 누르면 그 위치로 가요.</p>'); return; }
    if (await tryLink(q.value)) return;
    run(q.value.trim(), false);
  });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); if (F.isAddress(q.value)) tryLink(q.value); else if (!F.hasGoogleLink(q.value)) run(q.value.trim(), true); }
    if (e.key === 'Escape') { closeMapPanel(); q.blur(); }
  });
  $('#mq-clear').onclick = () => { q.value = ''; $('#mq-clear').hidden = true; $('#pcard').hidden = true; selMarker?.remove(); selMarker = null; q.focus(); showRecents(); };
  $('#mq-go').onclick = () => (F.isAddress(q.value) || F.hasGoogleLink(q.value) ? tryLink(q.value) : run(q.value.trim(), true));
  $$('#mchips button').forEach((b) => { b.onclick = () => runNearby(b.dataset.cat); });
  $('#research').onclick = () => { const k = S.mapCat; S.mapCat = null; runNearby(k); };
  $$('.langseg button').forEach((b) => { b.onclick = () => setMapLang(b.dataset.lang); });
}

function mapSearchMarkup() {
  if (!FREE) return '';
  const lang = F.getLang();
  return `<div class="msearch" id="msearch">
      <div class="msearch-bar">
        <span class="msearch-ico">🔍</span>
        <input id="mq" type="search" placeholder="장소 검색 또는 구글지도 링크 붙여넣기" autocomplete="off" enterkeyhint="search">
        <button id="mq-clear" aria-label="지우기" hidden>✕</button>
        <button id="mq-go" class="msearch-go" aria-label="검색">검색</button>
      </div>
      <div class="msearch-panel" id="mpanel" hidden></div>
      <div class="mchips" id="mchips">${F.CATS.map(([k, ico, label]) => `<button data-cat="${k}">${ico} ${label}</button>`).join('')}</div>
      <div class="map-tools">
        <label class="map-toggle"><input type="checkbox" id="all-days"> 모든 날짜</label>
        <div class="langseg" title="지도 글자 언어">${F.LANGS.map(([k, l]) => `<button data-lang="${k}" class="${k === lang ? 'on' : ''}">${l}</button>`).join('')}</div>
      </div>
    </div>
    <button class="research" id="research" hidden>🔄 이 지역 다시 검색</button>
    <div class="pcard" id="pcard" hidden></div>`;
}

async function initMap() {
  if (mapInitStarted) return;
  mapInitStarted = true;
  if (FREE) { initFreeMap(); return; }
  if (!G.mapsConfigured) {
    mapMessage(`<div class="map-msg">🗺 <b>지도 기능이 아직 꺼져 있어요</b><br>
      <small>일정·메모·쇼핑 목록은 지금도 그대로 쓸 수 있어요.<br>장소마다 '구글지도' 버튼으로 앱에서 볼 수도 있어요.</small><br>
      <button class="btn small" id="map-help" style="margin-top:10px">사이트 관리자: 켜는 방법 보기</button></div>`);
    const mh = $('#map-help');
    if (mh) mh.onclick = openMapHelp;
    return;
  }
  const onAuthFail = () => mapMessage('<div class="map-msg">⚠️ Google Maps API 키 오류<br><small>키 제한(웹사이트 주소)·결제 계정·API 사용 설정을 확인해 주세요.</small></div>');
  window.addEventListener('maps-auth-failure', onAuthFail);
  try {
    const maps = await G.loadMaps();
    const mapEl = $('#map');
    if (!mapEl) { mapInitStarted = false; return; }
    map = new maps.Map(mapEl, {
      center: searchBias() || { lat: 37.5665, lng: 126.978 },
      zoom: 13,
      mapId: 'DEMO_MAP_ID',
      gestureHandling: 'greedy',
      clickableIcons: true,
      disableDefaultUI: true,
      zoomControl: isDesktop(),
      fullscreenControl: false,
    });
    // 지도 위 가게/명소 아이콘을 누르면 바로 상세 + 추가
    map.addListener('click', (e) => {
      if (e.placeId) {
        e.stop();
        openPlace({ placeId: e.placeId });
      }
    });
    mapMessage('');
    renderMap(true);
  } catch (err) {
    console.error(err);
    mapInitStarted = false;
    mapMessage(`<div class="map-msg">지도를 불러오지 못했어요<br><small>${esc(err.message)}</small></div>`);
  }
}

function destroyMap() {
  if (FREE) {
    try { map?.remove(); } catch { /* ignore */ }
    map = null; mlMarkers = []; hitMarkers = []; selMarker = null; mapSearchReady = false; S.mapCat = null;
    mapInitStarted = false; lastFitKey = '';
    return;
  }
  markers.forEach((m) => { m.map = null; });
  markers = [];
  dayLine?.setMap(null);
  routeLine?.setMap(null);
  map = null; dayLine = null; routeLine = null; mapInitStarted = false; lastFitKey = '';
}

function pinEl(label, color, small) {
  const d = document.createElement('div');
  d.className = `pin ${small ? 'small' : ''}`;
  d.style.setProperty('--c', color);
  d.innerHTML = `<span>${esc(label)}</span>`;
  return d;
}

function renderMap(refit) {
  if (FREE) { renderFreeMap(refit); return; }
  if (!map || !window.google?.maps?.marker) return;
  const { AdvancedMarkerElement } = google.maps.marker;
  markers.forEach((m) => { m.map = null; });
  markers = [];
  dayLine?.setMap(null);
  clearRouteOnMap();

  const sets = [];
  if (S.showAllOnMap) {
    tripDays().forEach((d) => sets.push([d, itemsOn(d)]));
    sets.push(['inbox', itemsOn('inbox')]);
  } else {
    sets.push([S.day, itemsOn(S.day)]);
  }
  const bounds = new google.maps.LatLngBounds();
  let count = 0;
  for (const [day, list] of sets) {
    const focus = day === S.day;
    let n = 0;
    const path = [];
    for (const it of list) {
      if (it.lat == null) continue;
      n++;
      const pos = { lat: it.lat, lng: it.lng };
      path.push(pos);
      const label = day === 'inbox' ? '•' : String(n);
      const mk = new AdvancedMarkerElement({
        map, position: pos, title: it.name, content: pinEl(label, dayColor(day), !focus),
        zIndex: focus ? 10 : 1,
      });
      mk.addListener('click', () => openItem(it.id));
      mk.content.dataset.ctx = `item:${it.id}`;
      markers.push(mk);
      if (focus || S.showAllOnMap) { bounds.extend(pos); count++; }
    }
    if (day !== 'inbox' && path.length >= 2 && focus) {
      dayLine = new google.maps.Polyline({
        map, path, strokeOpacity: 0, zIndex: 1,
        icons: [{ icon: { path: 'M 0,-1 0,1', strokeOpacity: 0.8, strokeColor: dayColor(day), scale: 3 }, offset: '0', repeat: '12px' }],
      });
    }
  }
  if (S.day === 'shop') {
    for (const x of S.shop.values()) {
      if (x.lat == null) continue;
      const pos = { lat: x.lat, lng: x.lng };
      const mk = new AdvancedMarkerElement({ map, position: pos, title: `${x.name} · ${x.placeName}`, content: pinEl('🛍', x.done ? '#94a3b8' : '#0d9488', false), zIndex: 10 });
      mk.content.dataset.ctx = `shop:${x.id}`;
      mk.addListener('click', () => openShopItem(x.id));
      markers.push(mk);
      bounds.extend(pos); count++;
    }
  }
  const key = `${S.day}|${S.showAllOnMap}|${count}`;
  if ((refit || key !== lastFitKey) && count) {
    lastFitKey = key;
    if (count === 1) { map.setCenter(bounds.getCenter()); map.setZoom(15); } else map.fitBounds(bounds, 60);
  }
}

function focusOnMap(item) {
  if (!map || item.lat == null) return;
  if (FREE) { map.easeTo({ center: [item.lng, item.lat] }); return; }
  map.panTo({ lat: item.lat, lng: item.lng });
}

function showRouteOnMap(encoded, color) {
  if (!map) return;
  clearRouteOnMap();
  const path = G.decodePolyline(encoded);
  routeLine = new google.maps.Polyline({ map, path, strokeColor: color, strokeWeight: 5, strokeOpacity: 0.85, zIndex: 5 });
  const b = new google.maps.LatLngBounds();
  path.forEach((p) => b.extend(p));
  if (isDesktop()) map.fitBounds(b, 80);
}
function clearRouteOnMap() { if (FREE) return; routeLine?.setMap(null); routeLine = null; }

window.addEventListener('resize', debounce(() => {
  const before = isDesktop();
  const frameBefore = document.documentElement.classList.contains('frame');
  applyLayout();
  if (before !== isDesktop() || frameBefore !== document.documentElement.classList.contains('frame')) route();
}, 300));

// ------------------------------------------------------------------
// 새 버전 알림: 배포되면 열려 있는 사이트에 "새로고침" 안내를 띄움
// ------------------------------------------------------------------
const BUILD_ID = __BUILD_ID__;
let updateShownFor = null;
function cleanVersionParam() {
  // 새로고침할 때 붙인 ?v=… 는 주소창에서 지워서 공유 링크를 깔끔하게
  if (new URLSearchParams(location.search).has('v')) history.replaceState(history.state, '', location.pathname + location.hash);
}
function showUpdateBanner(id) {
  if (updateShownFor === id || $('#update-bar')) return;
  updateShownFor = id;
  const bar = document.createElement('div');
  bar.id = 'update-bar';
  bar.className = 'update-bar';
  bar.setAttribute('role', 'status');
  bar.innerHTML = `<span>🔄 사이트가 업데이트됐어요! 새로고침하면 새 기능을 쓸 수 있어요.</span>
    <button class="btn small primary" id="update-go">새로고침</button><button class="update-x" aria-label="나중에">✕</button>`;
  document.body.appendChild(bar);
  requestAnimationFrame(() => bar.classList.add('show'));
  $('#update-go').onclick = () => {
    if (sheets.length && !window.confirm('작성 중인 내용이 있으면 사라질 수 있어요. 새로고침할까요?')) return;
    location.replace(`${location.pathname}?v=${encodeURIComponent(id)}${location.hash}`); // 주소를 바꿔서 캐시된 옛 화면이 아닌 새 화면을 받음
  };
  $('.update-x', bar).onclick = () => { bar.classList.remove('show'); setTimeout(() => bar.remove(), 300); };
}
async function checkForUpdate() {
  if (import.meta.env.DEV || document.hidden || !navigator.onLine) return;
  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return;
    const { id } = await res.json();
    if (id && id !== BUILD_ID) showUpdateBanner(id);
  } catch { /* 오프라인 등은 다음에 다시 확인 */ }
}
function setupUpdateCheck() {
  cleanVersionParam();
  setInterval(checkForUpdate, 3 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkForUpdate(); });
  window.addEventListener('online', checkForUpdate);
  setTimeout(checkForUpdate, 15000);
}
setupUpdateCheck();

route();

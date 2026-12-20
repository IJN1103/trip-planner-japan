// 무료 모드 (Google 결제 없이): OpenStreetMap 기반 지도·검색
// + 키가 필요 없는 구글지도 링크/미리보기로 평점·리뷰·대중교통 확인
const lastFeatures = new Map();

// ---------- 표시 언어 (지도 글자·검색 결과 이름) ----------
export const LANGS = [['ko', '한'], ['en', 'EN'], ['ja', '日']];
export function getLang() { return localStorage.getItem('tp.lang') || 'ko'; }
export function setLang(l) { localStorage.setItem('tp.lang', l); }
const hasHangul = (s) => /[\uac00-\ud7a3]/.test(s || '');

/** OSM 태그에서 지금 언어에 맞는 이름 고르기 */
export function nameFor(tags, lang = getLang()) {
  const t = tags || {};
  if (lang === 'ko') return t['name:ko'] || t['name:en'] || t.name || '';
  if (lang === 'en') return t['name:en'] || t['name:ja-Latn'] || t['name:ja_rm'] || t.name || '';
  return t['name:ja'] || t.name || '';
}

// ---------- 장소 종류 (아이콘·한국어 이름) ----------
const KIND = [
  [/restaurant|food_court|fast_food|ramen|sushi|izakaya|noodle/, '🍴', '음식점'],
  [/cafe|coffee/, '☕', '카페'],
  [/bar|pub|biergarten/, '🍺', '술집'],
  [/bakery|confectionery|pastry/, '🥐', '빵·디저트'],
  [/ice_cream/, '🍦', '디저트'],
  [/hotel|hostel|guest_house|motel|apartment/, '🏨', '숙소'],
  [/station|halt|subway|train|tram_stop/, '🚉', '역'],
  [/bus_stop|bus_station/, '🚌', '버스'],
  [/airport|aerodrome|terminal/, '✈️', '공항'],
  [/convenience/, '🏪', '편의점'],
  [/chemist|pharmacy|drugstore/, '💊', '드럭스토어'],
  [/department_store|mall/, '🏬', '백화점·몰'],
  [/supermarket/, '🛒', '슈퍼'],
  [/variety_store|gift|toys|anime|games|books|electronics|cosmetics|clothes|shoes|second_hand|shop|stationery|video_games|hobby/, '🛍', '쇼핑'],
  [/museum|gallery|arts_centre/, '🏛', '박물관·미술관'],
  [/shrine|temple|place_of_worship/, '⛩', '신사·절'],
  [/park|garden/, '🌳', '공원'],
  [/viewpoint|tower|attraction|theme_park|zoo|aquarium|castle|monument|memorial/, '📷', '관광'],
  [/theatre|cinema/, '🎭', '공연·영화'],
];
export function kindOf(value) {
  const v = String(value || '').toLowerCase();
  for (const [re, icon, label] of KIND) if (re.test(v)) return { icon, label };
  return { icon: '📍', label: v && v !== 'yes' ? v.replace(/_/g, ' ') : null };
}

function remember(list) { list.forEach((p) => lastFeatures.set(p.id, p)); return list; }

function photonToPlace(f) {
  const p = f.properties || {};
  const [lng, lat] = f.geometry?.coordinates || [];
  const name = p.name || [p.street, p.housenumber].filter(Boolean).join(' ') || p.city || '';
  const secondary = [p.street && p.name ? p.street : null, p.district, p.locality, p.city, p.state, p.country]
    .filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(', ');
  const id = `${p.osm_type || ''}${p.osm_id || `${lat},${lng}`}`;
  const k = kindOf(`${p.osm_key || ''} ${p.osm_value || ''}`);
  return { id, placeId: id, main: name, secondary, name, address: secondary, lat, lng, category: k.label, icon: k.icon };
}

function nominatimToPlace(j) {
  const nd = j.namedetails || {};
  const name = nameFor(nd) || j.name || (j.display_name || '').split(',')[0];
  const lat = +j.lat;
  const lng = +j.lon;
  const id = `${(j.osm_type || '').charAt(0).toUpperCase()}${j.osm_id || `${lat},${lng}`}`;
  const k = kindOf(`${j.category || j.class || ''} ${j.type || ''}`);
  const address = (j.display_name || '').split(',').slice(1).map((s) => s.trim()).filter(Boolean).slice(0, 4).join(', ');
  const orig = nd.name && nd.name !== name ? nd.name : '';
  return { id, placeId: id, main: name, secondary: [orig, address].filter(Boolean).join(' · '), name, address, lat, lng, category: k.label, icon: k.icon };
}

async function photon(q, bias) {
  const u = new URL('https://photon.komoot.io/api/');
  u.searchParams.set('q', q);
  u.searchParams.set('limit', '10');
  u.searchParams.set('lang', getLang() === 'ja' ? 'default' : 'en');
  if (bias) { u.searchParams.set('lat', bias.lat); u.searchParams.set('lon', bias.lng); }
  const res = await fetch(u);
  if (!res.ok) throw new Error(`검색 서버 응답 오류 (${res.status})`);
  const json = await res.json();
  return (json.features || []).map(photonToPlace).filter((p) => p.name && p.lat != null);
}

async function nominatim(q, bias) {
  const u = new URL('https://nominatim.openstreetmap.org/search');
  u.searchParams.set('q', q);
  u.searchParams.set('format', 'jsonv2');
  u.searchParams.set('namedetails', '1');
  u.searchParams.set('limit', '10');
  u.searchParams.set('accept-language', { ko: 'ko,en,ja', en: 'en,ja', ja: 'ja,en' }[getLang()]);
  if (bias) {
    const d = 0.6;
    u.searchParams.set('viewbox', `${bias.lng - d},${bias.lat + d},${bias.lng + d},${bias.lat - d}`);
  }
  const res = await fetch(u);
  if (!res.ok) throw new Error(`검색 서버 응답 오류 (${res.status})`);
  return (await res.json()).map(nominatimToPlace).filter((p) => p.name);
}

/**
 * 장소 검색. 입력하는 대로는 Photon, 한글로 찾거나(한국어 이름은 Nominatim이 잘 찾음)
 * Enter로 찾거나 결과가 없으면 Nominatim도 함께 사용.
 */
export async function search(q, bias, { full = false } = {}) {
  // 두 검색 서버에 동시에 물어봐서 빠른 쪽 + 합쳐서 보여줌
  const useNom = hasHangul(q) || full;
  const [nom, ph] = await Promise.all([
    useNom ? nominatim(q, bias).catch(() => []) : Promise.resolve([]),
    photon(q, bias).catch((e) => (useNom ? [] : Promise.reject(e))),
  ]);
  const seen = new Set(nom.map((p) => p.id));
  let list = [...nom, ...ph.filter((p) => !seen.has(p.id))];
  if (bias) list.forEach((p) => { p.dist = distance(bias, p); });
  if (!hasHangul(q) && bias) list.sort((a, b) => (a.dist > 200000) - (b.dist > 200000));
  list = list.slice(0, 15);
  // 같은 이름 지점이 여러 곳이면(체인점) 표시
  const count = new Map();
  for (const p of list) { const k = chainKey(p.name); count.set(k, (count.get(k) || 0) + 1); }
  list.forEach((p) => { p.branches = count.get(chainKey(p.name)); });
  return remember(list);
}
export function chainKey(name) { return String(name || '').replace(/[\s　]*[（(]?[^\s（(]*(?:店|支店|branch|Branch)[)）]?$/u, '').replace(/\s+/g, '').toLowerCase(); }

export function fromResult(id) { return lastFeatures.get(id) || null; }
export function keep(p) { lastFeatures.set(p.id, p); return p; }

// ---------- 주변 장소 (카테고리 칩) — Overpass API ----------
export const CATS = [
  ['food', '🍴', '음식점', 'nwr["amenity"~"^(restaurant|fast_food|food_court)$"]["name"]'],
  ['cafe', '☕', '카페', 'nwr["amenity"="cafe"]["name"]'],
  ['hotel', '🏨', '호텔', 'nwr["tourism"~"^(hotel|hostel|guest_house)$"]["name"]'],
  ['sight', '📷', '관광', 'nwr["tourism"~"^(attraction|museum|viewpoint|gallery|theme_park|zoo|aquarium)$"]["name"]'],
  ['shop', '🛍', '쇼핑', 'nwr["shop"~"^(department_store|mall|variety_store|gift|toys|anime|games|cosmetics|electronics|books)$"]["name"]'],
  ['conv', '🏪', '편의점', 'nwr["shop"="convenience"]["name"]'],
  ['drug', '💊', '드럭스토어', 'nwr["shop"="chemist"]["name"];nwr["amenity"="pharmacy"]["name"]'],
  ['station', '🚉', '역', 'nwr["railway"="station"]["name"]'],
];
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

/** bounds = { s, w, n, e }, center = { lat, lng } */
export async function nearby(catKey, bounds, center) {
  const cat = CATS.find((c) => c[0] === catKey);
  if (!cat) return [];
  const bb = `(${bounds.s},${bounds.w},${bounds.n},${bounds.e})`;
  const body = `[out:json][timeout:20];(${cat[3].split(';').map((q) => `${q}${bb};`).join('')});out center 80;`;
  let json = null;
  let lastErr = null;
  for (const url of OVERPASS) {
    try {
      const res = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: body }) });
      if (!res.ok) throw new Error(`주변 검색 서버 응답 오류 (${res.status})`);
      json = await res.json();
      break;
    } catch (e) { lastErr = e; }
  }
  if (!json) throw lastErr || new Error('주변 검색 실패');
  const list = (json.elements || []).map((el) => {
    const t = el.tags || {};
    const lat = el.lat ?? el.center?.lat;
    const lng = el.lon ?? el.center?.lon;
    const name = nameFor(t);
    const k = kindOf(`${t.amenity || ''} ${t.tourism || ''} ${t.shop || ''} ${t.railway || ''} ${t.cuisine || ''}`);
    const address = [t['addr:city'], t['addr:quarter'], t['addr:neighbourhood'], t['addr:block_number'] || t['addr:housenumber']].filter(Boolean).join(' ');
    const orig = t.name && t.name !== name ? t.name : '';
    const id = `${el.type.charAt(0).toUpperCase()}${el.id}`;
    return { id, placeId: id, main: name, name, secondary: [orig, address].filter(Boolean).join(' · '), address: address || orig || '', lat, lng, category: k.label || cat[2], icon: k.icon === '📍' ? cat[1] : k.icon, dist: center ? distance(center, { lat, lng }) : null };
  }).filter((p) => p.name && p.lat != null);
  list.sort((a, b) => (a.dist ?? 0) - (b.dist ?? 0));
  return remember(list.slice(0, 60));
}

/** 지도 위 한 지점의 이름/주소 — Nominatim(무료, 가볍게만 사용) */
export async function reverse(lat, lng) {
  const u = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18&namedetails=1&accept-language=${{ ko: 'ko,en,ja', en: 'en,ja', ja: 'ja,en' }[getLang()]}`;
  const res = await fetch(u);
  if (!res.ok) throw new Error(`위치 정보를 가져오지 못했어요 (${res.status})`);
  const j = await res.json();
  const name = nameFor(j.namedetails || {}) || j.name || (j.display_name || '').split(',')[0] || '선택한 위치';
  const k = kindOf(`${j.category || ''} ${j.type || ''}`);
  return keep({ id: `r${lat},${lng}`, placeId: `r${lat},${lng}`, name, main: name, address: j.display_name || '', lat, lng, category: k.label, icon: k.icon });
}

const hl = () => ({ ko: 'ko', en: 'en', ja: 'ja' }[getLang()]);

/** 구글지도에서 이 장소 열기 (평점·리뷰·사진 확인) — 이름 + 좌표 근처로 검색 */
export function googlePlaceUrl(p) {
  if (p.lat == null) return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.name)}`;
  return `https://www.google.com/maps/search/${encodeURIComponent(p.name)}/@${p.lat},${p.lng},17z?hl=ko`;
}

/** 키 없이 쓰는 구글지도 미리보기(장소 카드에 평점·리뷰 수가 같이 보임) */
export function placeEmbedUrl(p) {
  return `https://maps.google.com/maps?q=${encodeURIComponent(p.name)}&ll=${p.lat},${p.lng}&z=17&hl=${hl()}&output=embed`;
}

/** 키 없이 쓰는 구글지도 경로 미리보기 (r=대중교통, w=도보, d=자동차) */
export function directionsEmbedUrl(a, b, mode = 'TRANSIT') {
  const flag = { TRANSIT: 'r', WALK: 'w', DRIVE: 'd' }[mode] || 'r';
  return `https://maps.google.com/maps?saddr=${a.lat},${a.lng}&daddr=${b.lat},${b.lng}&dirflg=${flag}&hl=${hl()}&output=embed`;
}

/** 두 지점 직선거리(m) */
export function distance(a, b) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// ---------- 최근 검색 ----------
export function recents() { try { return JSON.parse(localStorage.getItem('tp.recentPlaces') || '[]'); } catch { return []; } }
export function addRecent(p) {
  const slim = { id: p.id, placeId: p.id, name: p.name, main: p.name, address: p.address || '', secondary: p.address || '', lat: p.lat, lng: p.lng, category: p.category || null, icon: p.icon || '📍', mapsUrl: p.mapsUrl || null };
  const list = [slim, ...recents().filter((r) => r.id !== p.id)].slice(0, 8);
  localStorage.setItem('tp.recentPlaces', JSON.stringify(list));
}
export function clearRecents() { localStorage.removeItem('tp.recentPlaces'); }

// ---------- 구글지도 링크 붙여넣기 ----------
const GURL = /https?:\/\/(?:(?:www\.|maps\.)?google\.[a-z.]+\/maps[^\s]*|maps\.google\.[a-z.]+\/[^\s]*|maps\.app\.goo\.gl\/[^\s]+|goo\.gl\/maps\/[^\s]+)/i;

/** 텍스트 안에 구글지도 링크가 있는지 */
export function hasGoogleLink(text) { return GURL.test(String(text || '')); }

/**
 * 구글지도 링크(또는 앱의 '공유' 글: 이름·주소·링크)를 읽어 이름·좌표를 꺼냄.
 * 컴퓨터 주소창의 긴 링크에는 정확한 좌표가 들어 있고, 휴대폰 공유용 짧은 링크(maps.app.goo.gl)는
 * 브라우저에서 열어볼 수 없어서 함께 붙여넣은 이름·주소로 위치를 찾음.
 */
export function parseGoogleLink(text) {
  const raw = String(text || '');
  const m = raw.match(GURL);
  if (!m) return null;
  const url = m[0].replace(/[)\]>"'。、,]+$/, '');
  const out = { url, short: /goo\.gl/i.test(url), name: null, lat: null, lng: null, address: null, cid: null };
  let u = null;
  try { u = new URL(url); } catch { /* 이상한 링크 */ }
  if (u) {
    let path = u.pathname;
    try { path = decodeURIComponent(path.replace(/\+/g, ' ')); } catch { /* ignore */ }
    const pm = path.match(/\/maps\/(?:place|search)\/([^/@]+)/);
    if (pm) out.name = pm[1].trim();
    const ds = url.match(/!3d-?\d+(?:\.\d+)?!4d-?\d+(?:\.\d+)?/g);
    if (ds) {
      const last = ds[ds.length - 1].match(/!3d(-?[\d.]+)!4d(-?[\d.]+)/);
      out.lat = +last[1]; out.lng = +last[2];
    } else {
      const at = url.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
      if (at) { out.lat = +at[1]; out.lng = +at[2]; }
    }
    for (const k of ['q', 'query', 'destination', 'daddr', 'll']) {
      const v = u.searchParams.get(k);
      if (!v) continue;
      const c = v.match(/^\s*(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)\s*$/);
      if (c) { if (out.lat == null) { out.lat = +c[1]; out.lng = +c[2]; } } else if (!out.name && k !== 'll' && !/^place_id:/.test(v)) out.name = v.trim();
    }
    const f = url.match(/!1s(0x[0-9a-f]+):(0x[0-9a-f]+)/i) || url.match(/[?&]ftid=(0x[0-9a-f]+):(0x[0-9a-f]+)/i);
    try { if (f) out.cid = BigInt(f[2]).toString(); } catch { /* ignore */ }
    const cid = u.searchParams.get('cid');
    if (cid && /^\d+$/.test(cid)) out.cid = cid;
  }
  // 공유 글: "장소 이름\n주소\n링크" 형태
  const lines = raw.replace(GURL, '\n').split(/\n/).map((s) => s.trim()).filter(Boolean);
  if (lines.length) {
    if (!out.name) out.name = lines[0];
    const rest = lines.filter((l) => l !== out.name);
    if (rest.length) out.address = rest[0];
  }
  if (out.name) out.name = out.name.slice(0, 100);
  if (out.lat != null && (Math.abs(out.lat) > 90 || Math.abs(out.lng) > 180)) { out.lat = null; out.lng = null; }
  out.mapsUrl = url.length <= 500 ? url
    : out.cid ? `https://maps.google.com/?cid=${out.cid}`
      : out.lat != null ? `https://www.google.com/maps/search/${encodeURIComponent(out.name || '')}/@${out.lat},${out.lng},17z`
        : url.slice(0, 500);
  return out;
}

// ---------- 짧은 공유 링크(maps.app.goo.gl) 풀기 ----------
// 브라우저는 보안 규칙 때문에 구글 링크를 직접 열어볼 수 없어서, 공개 중계 서버로 링크가 가리키는 곳을 읽어옴.
// (보내는 건 장소 링크뿐이에요. 하나가 안 되면 다음 서버로)
async function fetchT(url, ms = 7000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try { return await fetch(url, { signal: ac.signal }); } finally { clearTimeout(t); }
}
const PROXIES = [
  async (u) => {
    const r = await fetchT(`https://api.allorigins.win/get?url=${encodeURIComponent(u)}`);
    if (!r.ok) throw new Error(String(r.status));
    const j = await r.json();
    return { finalUrl: j.status?.url || '', html: j.contents || '' };
  },
  async (u) => {
    const r = await fetchT(`https://corsproxy.io/?url=${encodeURIComponent(u)}`);
    if (!r.ok) throw new Error(String(r.status));
    return { finalUrl: r.headers.get('x-final-url') || '', html: await r.text() };
  },
  async (u) => {
    const r = await fetchT(`https://api.codetabs.com/v1/proxy/?quest=${encodeURIComponent(u)}`);
    if (!r.ok) throw new Error(String(r.status));
    return { finalUrl: '', html: await r.text() };
  },
];
const unent = (s) => s.replace(/&amp;/g, '&').replace(/&#39;|&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\\u003d/g, '=').replace(/\\u0026/g, '&').replace(/\\\//g, '/');

function infoFromPage({ finalUrl, html }) {
  const out = {};
  let fu = finalUrl || '';
  try { // 유럽 등에서 동의 페이지로 가면 continue 안에 원래 주소가 있음
    const u = new URL(fu);
    if (/consent\./.test(u.hostname) && u.searchParams.get('continue')) fu = u.searchParams.get('continue');
  } catch { /* ignore */ }
  const h = unent(html || '');
  const candidates = [fu, ...(h.match(/https?:\/\/(?:www\.)?google\.[a-z.]+\/maps\/place\/[^"'\s<>]+/g) || []), ...(h.match(/https?:\/\/maps\.google\.[a-z.]+\/maps\?[^"'\s<>]+/g) || [])];
  for (const c of candidates) {
    if (!c || !hasGoogleLink(c)) continue;
    const i = parseGoogleLink(c);
    if (!i) continue;
    if (!out.name && i.name) out.name = i.name;
    if (out.lat == null && i.lat != null) { out.lat = i.lat; out.lng = i.lng; }
    if (!out.cid && i.cid) out.cid = i.cid;
  }
  if (out.lat == null) {
    const sm = h.match(/staticmap\?[^"']*?(?:center|markers)=(-?\d+\.\d+)(?:%2C|,)(-?\d+\.\d+)/);
    if (sm) { out.lat = +sm[1]; out.lng = +sm[2]; }
  }
  const og = h.match(/<meta[^>]+(?:property|itemprop)=["'](?:og:title|name)["'][^>]+content=["']([^"']+)["']/i)
    || h.match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|itemprop)=["'](?:og:title|name)["']/i);
  if (og) {
    const [nm, addr] = og[1].split(/\s+·\s+/);
    if (!out.name && nm && !/^Google/.test(nm)) out.name = nm.trim();
    if (addr) out.address = addr.trim();
  }
  return out;
}

/** 짧은 링크·좌표 없는 링크를 실제 장소 정보로 (실패하면 빈 객체) */
export async function expandGoogleLink(url) {
  // 중계 서버들에 동시에 물어보고, 위치를 먼저 알려준 곳을 씀
  const tries = PROXIES.map((px) => px(url).then(infoFromPage).then((got) => {
    if (got.lat == null && !got.name) throw new Error('empty');
    return got;
  }));
  const withLoc = Promise.any(tries.map((t) => t.then((g) => { if (g.lat == null) throw new Error('noloc'); return g; })));
  try { return await withLoc; } catch { /* 위치는 없지만 이름이라도 */ }
  try { return await Promise.any(tries); } catch { return {}; }
}

/** 링크 정보를 장소로: 좌표가 없으면 링크를 풀어서 읽고, 그래도 없으면 주소 → 이름으로 찾음 */
export async function resolveGoogleLink(info, bias) {
  if (info.lat == null && !info.noExpand) {
    const ex = await expandGoogleLink(info.url);
    info = { ...info, name: ex.name || info.name, address: info.address || ex.address || null, lat: ex.lat ?? null, lng: ex.lng ?? null, cid: info.cid || ex.cid || null };
  }
  let { name, lat, lng, address } = info;
  let precision = lat != null ? 'exact' : 'none';
  let category = null;
  let icon = '📍';
  if (lat == null && address && isAddress(address)) {
    const g = await geocodeAddress(address).catch(() => null);
    if (g) { lat = g.lat; lng = g.lng; precision = 'approx'; }
  }
  if (lat == null) {
    const tries = [...new Set([address, name && address ? `${name} ${address}` : null, name].filter(Boolean))];
    for (const q of tries) {
      const list = await search(q, bias, { full: true }).catch(() => []);
      const hit = list.find((p) => !bias || distance(bias, p) < 150000);
      if (hit) {
        lat = hit.lat; lng = hit.lng;
        precision = 'approx';
        if (!name) name = hit.name;
        category = hit.category; icon = hit.icon || icon;
        break;
      }
    }
  }
  if (!name && lat != null) {
    try { const r = await reverse(lat, lng); name = r.name; address = address || r.address; category = r.category; icon = r.icon; } catch { /* ignore */ }
  }
  const id = `g${info.cid || info.url}`.slice(0, 300);
  return keep({
    id, placeId: id, name: name || '구글지도 장소', main: name || '구글지도 장소', address: address || '', secondary: address || '',
    lat: lat ?? null, lng: lng ?? null, category, icon, mapsUrl: info.mapsUrl, precision, fromLink: true,
  });
}

// ---------- 주소로 바로 찾기 ----------
// 예: "2 Chome-9-15 Shibadaimon, Minato City, Tokyo 105-0012 일본", "東京都港区芝大門2-9-15", "〒105-0012 …"
const KANJI_NUM = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
export function isAddress(text) {
  const t = String(text || '');
  if (hasGoogleLink(t)) return false;
  return /\d+\s*-?\s*chome/i.test(t) || /〒?\s*\d{3}-\d{4}/.test(t) || /丁目|番地|[都道府県].{1,6}[市区町村郡]/.test(t)
    || /\d+-\d+(?:-\d+)?\s+[A-Za-z]+.*(?:City|Ward|-ku|-shi|Tokyo|Osaka|Kyoto)/i.test(t);
}
function parseBlock(t) {
  let m = t.match(/(\d+)\s*-?\s*chome\s*[-‐ー−\s]*(\d+)?(?:\s*[-‐ー−]\s*(\d+))?/i);
  if (m) return { chome: +m[1], ban: m[2] ? +m[2] : null, go: m[3] ? +m[3] : null };
  m = t.match(/(\d+|[一二三四五六七八九十]+)丁目\s*(\d+)?(?:\s*[-番の]\s*(\d+))?/);
  if (m) return { chome: /\d/.test(m[1]) ? +m[1] : (m[1].length === 2 && m[1][0] === '十' ? 10 + KANJI_NUM[m[1][1]] : KANJI_NUM[m[1]] || null), ban: m[2] ? +m[2] : null, go: m[3] ? +m[3] : null };
  m = t.match(/(?:^|\s)(\d+)-(\d+)(?:-(\d+))?(?=\s|,|$)/);
  if (m) return { chome: +m[1], ban: +m[2], go: m[3] ? +m[3] : null };
  return {};
}
async function postal(code) {
  const [a, b] = [code.slice(0, 3), code.slice(3)];
  for (const base of ['https://madefor.github.io/postal-code-api', 'https://raw.githubusercontent.com/madefor/postal-code-api/gh-pages']) {
    try {
      const r = await fetchT(`${base}/api/v1/${a}/${b}.json`, 5000);
      if (r.ok) return (await r.json()).data?.[0]?.ja || null;
    } catch { /* 다음 */ }
  }
  return null;
}
async function gsi(q) {
  const r = await fetchT(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(q)}`, 6000);
  if (!r.ok) throw new Error(String(r.status));
  const list = await r.json();
  const f = Array.isArray(list) ? list[0] : null;
  if (!f) return null;
  const [lng, lat] = f.geometry.coordinates;
  return { lat, lng, title: f.properties?.title || q };
}

/** 주소 → 좌표. 일본 주소는 국토지리원(GSI) 주소 검색, 그 외/실패 시 Nominatim */
export async function geocodeAddress(text) {
  const t = String(text || '').normalize('NFKC').replace(/\s+/g, ' ').replace(/,?\s*(일본|Japan|日本)\s*$/i, '').trim();
  const blk = parseBlock(t);
  const tail = blk.chome ? `${blk.chome}丁目${blk.ban ? `${blk.ban}${blk.go ? `-${blk.go}` : ''}` : ''}` : '';
  const hit = (g, q) => keep({
    id: `a${g.lat},${g.lng}`, placeId: `a${g.lat},${g.lng}`, name: g.title, main: g.title, address: t, secondary: t,
    lat: g.lat, lng: g.lng, category: '주소', icon: '🏠', precision: blk.ban && q.includes(String(blk.ban)) ? 'exact' : 'area', fromAddress: true,
  });
  const tryGsi = async (q) => { try { const g = await gsi(q); return g ? hit(g, q) : null; } catch { return null; } };
  // 1) 한자 주소는 바로
  if (/[\u3040-\u30ff\u4e00-\u9fff]/.test(t)) {
    const r = await tryGsi(t.replace(/〒?\s*\d{3}-?\d{4}\s*/, ''));
    if (r) return r;
  }
  // 2) 우편번호 → 동네 이름(한자) + 丁目·番 → GSI
  const pc = t.match(/(\d{3})-?(\d{4})/);
  if (pc) {
    const ja = await postal(pc[1] + pc[2]);
    if (ja) {
      const town = `${ja.prefecture}${ja.address1}${ja.address2}${ja.address3 || ''}`.replace(/（.*?）/g, '');
      const r = (await tryGsi(`${town}${tail}`)) || (tail ? await tryGsi(town) : null);
      if (r) return r;
    }
  }
  // 3) 마지막 수단: Nominatim (번지 없이도 한 번 더)
  for (const q of [t, t.replace(/^[\d\s\-‐−chomeChome]+,?\s*/, '')]) {
    const list = await nominatim(q, null).catch(() => []);
    if (list[0]) return keep({ ...list[0], id: `a${list[0].lat},${list[0].lng}`, placeId: `a${list[0].lat},${list[0].lng}`, address: t, category: '주소', icon: '🏠', precision: 'area', fromAddress: true });
  }
  return null;
}

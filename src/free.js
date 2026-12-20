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
  let list = [];
  if (hasHangul(q) || full) {
    try { list = await nominatim(q, bias); } catch { /* Photon으로 */ }
  }
  if (!list.length || !hasHangul(q)) {
    const ph = await photon(q, bias).catch((e) => { if (!list.length) throw e; return []; });
    const seen = new Set(list.map((p) => p.id));
    list = [...list, ...ph.filter((p) => !seen.has(p.id))];
  }
  if (bias) list.forEach((p) => { p.dist = distance(bias, p); });
  return remember(list.slice(0, 12));
}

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
  const slim = { id: p.id, placeId: p.id, name: p.name, main: p.name, address: p.address || '', secondary: p.address || '', lat: p.lat, lng: p.lng, category: p.category || null, icon: p.icon || '📍' };
  const list = [slim, ...recents().filter((r) => r.id !== p.id)].slice(0, 8);
  localStorage.setItem('tp.recentPlaces', JSON.stringify(list));
}
export function clearRecents() { localStorage.removeItem('tp.recentPlaces'); }

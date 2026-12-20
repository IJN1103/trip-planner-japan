// 무료 모드 (Google 결제 없이): OpenStreetMap 지도 + Photon/Nominatim 장소 검색
// + 키가 필요 없는 구글지도 링크/미리보기로 평점·리뷰·대중교통 확인
const lastFeatures = new Map();

function photonToPlace(f) {
  const p = f.properties || {};
  const [lng, lat] = f.geometry?.coordinates || [];
  const name = p.name || [p.street, p.housenumber].filter(Boolean).join(' ') || p.city || '';
  const secondary = [p.street && p.name ? p.street : null, p.district, p.locality, p.city, p.state, p.country]
    .filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(', ');
  const id = `${p.osm_type || ''}${p.osm_id || `${lat},${lng}`}`;
  const kind = p.osm_value && p.osm_value !== 'yes' ? p.osm_value.replace(/_/g, ' ') : null;
  return { id, placeId: id, main: name, secondary, name, address: secondary, lat, lng, category: kind };
}

/** 장소 검색 (입력하는 대로 추천) — Photon(OpenStreetMap 기반, 무료) */
export async function search(q, bias) {
  const u = new URL('https://photon.komoot.io/api/');
  u.searchParams.set('q', q);
  u.searchParams.set('limit', '10');
  if (bias) { u.searchParams.set('lat', bias.lat); u.searchParams.set('lon', bias.lng); }
  const res = await fetch(u);
  if (!res.ok) throw new Error(`검색 서버 응답 오류 (${res.status})`);
  const json = await res.json();
  const list = (json.features || []).map(photonToPlace).filter((p) => p.name && p.lat != null);
  list.forEach((p) => lastFeatures.set(p.id, p));
  return list;
}

export function fromResult(id) { return lastFeatures.get(id) || null; }

/** 지도 위 한 지점의 이름/주소 — Nominatim(무료, 가볍게만 사용) */
export async function reverse(lat, lng) {
  const u = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18&accept-language=ko,ja,en`;
  const res = await fetch(u);
  if (!res.ok) throw new Error(`위치 정보를 가져오지 못했어요 (${res.status})`);
  const j = await res.json();
  const name = j.name || (j.display_name || '').split(',')[0] || '선택한 위치';
  return { id: `r${lat},${lng}`, name, address: j.display_name || '', lat, lng, category: j.type && j.type !== 'yes' ? j.type.replace(/_/g, ' ') : null };
}

/** 구글지도에서 이 장소 열기 (평점·리뷰·사진 확인) — 이름 + 좌표 근처로 검색 */
export function googlePlaceUrl(p) {
  if (p.lat == null) return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.name)}`;
  return `https://www.google.com/maps/search/${encodeURIComponent(p.name)}/@${p.lat},${p.lng},17z?hl=ko`;
}

/** 키 없이 쓰는 구글지도 미리보기(장소 카드에 평점·리뷰 수가 같이 보임) */
export function placeEmbedUrl(p) {
  return `https://maps.google.com/maps?q=${encodeURIComponent(p.name)}&ll=${p.lat},${p.lng}&z=17&hl=ko&output=embed`;
}

/** 키 없이 쓰는 구글지도 경로 미리보기 (r=대중교통, w=도보, d=자동차) */
export function directionsEmbedUrl(a, b, mode = 'TRANSIT') {
  const flag = { TRANSIT: 'r', WALK: 'w', DRIVE: 'd' }[mode] || 'r';
  return `https://maps.google.com/maps?saddr=${a.lat},${a.lng}&daddr=${b.lat},${b.lng}&dirflg=${flag}&hl=ko&output=embed`;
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

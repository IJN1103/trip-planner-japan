// seed/*.json 의 여행 데이터를 Firestore에 넣습니다. (GitHub Actions 배포 때 실행)
// - 여행이 아직 없을 때만 만들고, 이미 있으면 사이트에서 고친 내용을 절대 덮어쓰지 않습니다.
// - 지도 키가 있으면 장소 이름/링크로 구글 장소를 찾아 위치·평점을 채웁니다.
//   (이미 만들어진 여행이라도, 아직 아무도 손대지 않은 '시트 가져오기' 항목은 다음 배포 때 위치를 채웁니다.)
import fs from 'node:fs';
import path from 'node:path';
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

const PROJECT_ID = process.env.PROJECT_ID;
const KEY = process.env.VITE_MAPS_API_KEY || '';
const SITE = process.env.SITE_ID || PROJECT_ID;
const SEED_BY = '시트 가져오기';
const SEED_ID = 'seed';
const AUTO_NOTE = "📍 위치는 이름으로 자동 검색했어요. 다르면 '지도 위치 바꾸기'를 눌러주세요.";

initializeApp({ credential: applicationDefault(), projectId: PROJECT_ID });
const db = getFirestore();

const summary = [];
const log = (...a) => console.log(...a);

// ---------- 구글 장소 찾기 ----------
async function followLink(url) {
  try {
    const res = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 (trip-planner seed)' } });
    return res.url || url;
  } catch { return url; }
}

function parseMapsUrl(u) {
  const out = {};
  try {
    const url = new URL(u);
    const q = url.searchParams.get('q') || url.searchParams.get('query');
    if (q && !/^-?\d+\.\d+,\s*-?\d+\.\d+$/.test(q)) out.name = q;
    const place = url.pathname.match(/\/maps\/place\/([^/]+)/);
    if (place) out.name = decodeURIComponent(place[1].replace(/\+/g, ' '));
    const d = u.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || u.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
    if (d) { out.lat = Number(d[1]); out.lng = Number(d[2]); }
  } catch { /* ignore */ }
  return out;
}

async function textSearch(query, center) {
  const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': KEY,
      // 지도 키는 우리 사이트 주소에서만 동작하도록 제한돼 있어서, 같은 주소를 밝혀 요청합니다.
      Referer: `https://${SITE}.web.app/`,
      'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.location,places.rating,places.userRatingCount,places.googleMapsUri,places.primaryTypeDisplayName',
    },
    body: JSON.stringify({
      textQuery: query, languageCode: 'ko', pageSize: 1,
      locationBias: { circle: { center: { latitude: center.lat, longitude: center.lng }, radius: center.radius } },
    }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.error?.message || `HTTP ${res.status}`);
  const p = json.places?.[0];
  if (!p) return null;
  return {
    placeId: p.id,
    address: p.formattedAddress || null,
    lat: p.location?.latitude ?? null,
    lng: p.location?.longitude ?? null,
    rating: p.rating ?? null,
    userRatingCount: p.userRatingCount ?? null,
    mapsUrl: p.googleMapsUri || null,
    category: p.primaryTypeDisplayName?.text || null,
    _googleName: p.displayName?.text || '',
  };
}

// ---------- 무료 모드(키 없음): 시트 링크의 좌표 → Photon(OpenStreetMap) 검색 ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function googleSearchUrl(name, lat, lng) {
  return `https://www.google.com/maps/search/${encodeURIComponent(name)}/@${lat},${lng},17z?hl=ko`;
}
async function photon(query, center) {
  const u = new URL('https://photon.komoot.io/api/');
  u.searchParams.set('q', query);
  u.searchParams.set('limit', '1');
  u.searchParams.set('lat', center.lat);
  u.searchParams.set('lon', center.lng);
  u.searchParams.set('location_bias_scale', '0.5');
  const res = await fetch(u, { headers: { 'User-Agent': 'trip-planner-seed (github actions)' } });
  if (!res.ok) throw new Error(`Photon HTTP ${res.status}`);
  const f = (await res.json()).features?.[0];
  if (!f) return null;
  const [lng, lat] = f.geometry.coordinates;
  // 기준점에서 너무 먼 결과(다른 도시 등)는 버림
  const far = Math.hypot(lat - center.lat, (lng - center.lng) * Math.cos((lat * Math.PI) / 180)) * 111000 > Math.max(center.radius, 5000) * 2;
  if (far) return null;
  const p = f.properties || {};
  return { lat, lng, address: [p.street, p.district, p.city].filter(Boolean).join(', ') || null, _googleName: p.name || query };
}
async function resolveFree(it, centers) {
  const center = centers[it.near || 'tokyo'] || centers.tokyo;
  if (it.link) {
    const info = parseMapsUrl(await followLink(it.link));
    if (info.lat != null) {
      return { placeId: null, lat: info.lat, lng: info.lng, mapsUrl: it.link, _googleName: info.name || it.name, _via: 'link' };
    }
  }
  if (it.query) {
    await sleep(400);
    const r = await photon(it.query, center).catch((e) => { log(`  Photon 실패: ${e.message}`); return null; });
    if (r) return { placeId: null, ...r, _via: it.address ? 'address' : 'query' };
  }
  if (it.fixed) {
    return { placeId: null, lat: it.fixed.lat, lng: it.fixed.lng, _googleName: it.name, _via: 'fixed' };
  }
  return null;
}

async function resolvePlace(it, centers) {
  if (!it.query && !it.link && !it.fixed) return null;
  if (!KEY) return resolveFree(it, centers);
  const center = centers[it.near || 'tokyo'] || centers.tokyo;
  // 1) 시트에 걸린 구글 지도 링크가 있으면 그 링크가 가리키는 장소를 우선
  if (it.link) {
    const finalUrl = await followLink(it.link);
    const info = parseMapsUrl(finalUrl);
    if (info.name) {
      const near = info.lat != null ? { lat: info.lat, lng: info.lng, radius: 500 } : center;
      try {
        const r = await textSearch(info.name, near);
        if (r) { r._via = 'link'; return r; }
      } catch (e) { log(`  링크 검색 실패: ${e.message}`); }
    }
  }
  // 2) 이름으로 검색
  if (it.query) {
    const r = await textSearch(it.query, center);
    if (r) { r._via = 'query'; return r; }
  }
  return null;
}

function placeFields(r, it) {
  const f = {
    placeId: r.placeId ?? null, lat: r.lat, lng: r.lng,
    rating: r.rating ?? null, userRatingCount: r.userRatingCount ?? null,
    mapsUrl: r.mapsUrl || (KEY ? null : it.address
      ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(it.query)}`
      : googleSearchUrl(it.name.replace(/^[^\p{L}\p{N}(]+/u, ''), r.lat, r.lng)),
    category: r.category ?? null, address: r.address ?? null,
  };
  if (r._via === 'fixed' && it.fixedNote) f.note = [it.note, it.fixedNote].filter(Boolean).join('\n');
  if (r._via === 'query' && !it.address) {
    f.note = [it.note, AUTO_NOTE].filter(Boolean).join('\n');
  }
  return f;
}

// 쇼핑 목록은 기능이 나중에 생겨서, 이미 있는 여행에도 한 번만 넣어줌 (meta/seed 문서로 기록)
async function seedShopping(tripRef, seed, batch) {
  const metaRef = tripRef.collection('meta').doc('seed');
  const meta = (await metaRef.get()).data() || {};
  if (meta.shopping || !(seed.shopping || []).length) return 0;
  seed.shopping.forEach((x, i) => {
    batch.set(tripRef.collection('shopping').doc(), {
      name: x.name, store: x.store || null, who: x.who || null, note: x.note || null, done: false, order: i + 1,
      createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(), updatedBy: SEED_BY, updatedById: SEED_ID,
    });
  });
  batch.set(metaRef, { shopping: true }, { merge: true });
  return seed.shopping.length;
}

// ---------- 메인 ----------
const dir = path.resolve('seed');
const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')) : [];
if (!files.length) { log('시드 파일 없음'); process.exit(0); }
if (!KEY) log('ℹ️ 무료 모드: 시트 링크의 좌표와 OpenStreetMap 검색으로 장소 위치를 채웁니다.');

for (const file of files) {
  const seed = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
  const tripRef = db.doc(`trips/${seed.id}`);
  const exists = (await tripRef.get()).exists;
  const url = `https://${SITE}.web.app/#/t/${seed.id}`;
  log(`\n== ${seed.title} (${seed.id}) ${exists ? '— 이미 있음' : '— 새로 만듦'}`);

  if (!exists) {
    const batch = db.batch();
    batch.set(tripRef, {
      title: seed.title, startDate: seed.startDate, endDate: seed.endDate,
      updatedBy: SEED_BY, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
    });
    const perDay = {};
    let resolved = 0;
    for (const it of seed.items) {
      const k = it.day || 'inbox';
      perDay[k] = (perDay[k] || 0) + 1;
      const data = {
        day: it.day || null, time: it.time || null, name: it.name, note: it.note || null,
        order: perDay[k], travelMode: 'TRANSIT',
        createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
        updatedBy: SEED_BY, updatedById: SEED_ID,
      };
      try {
        const r = await resolvePlace(it, seed.centers);
        if (r) { Object.assign(data, placeFields(r, it)); resolved++; log(`  📍 ${it.name} → ${r._googleName} (${r._via})`); }
        else if (it.query || it.link) log(`  ·  ${it.name} → 못 찾음`);
      } catch (e) { log(`  ⚠️ ${it.name}: ${e.message}`); }
      batch.set(tripRef.collection('items').doc(), data);
    }
    (seed.notes || []).forEach((n, i) => {
      batch.set(tripRef.collection('notes').doc(), {
        title: n.title, body: n.body, order: i + 1,
        createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
        updatedBy: SEED_BY, updatedById: SEED_ID,
      });
    });
    const shopN = await seedShopping(tripRef, seed, batch);
    await batch.commit();
    summary.push(`| ${seed.title} | 새로 만듦 (일정 ${seed.items.length}개, 위치 찾음 ${resolved}개, 메모 ${(seed.notes || []).length}개, 쇼핑 ${shopN}개) | ${url} |`);
  } else {
    // 아직 아무도 고치지 않은 시드 항목 중 위치가 없는 것만 채움
    let filled = 0;
    {
      const snap = await tripRef.collection('items').where('updatedById', '==', SEED_ID).get();
      for (const doc of snap.docs) {
        const d = doc.data();
        if (d.placeId || d.lat != null) continue;
        const it = seed.items.find((x) => x.name === d.name);
        if (!it) continue;
        try {
          const r = await resolvePlace(it, seed.centers);
          if (r) { await doc.ref.update(placeFields(r, it)); filled++; log(`  📍 ${it.name} → ${r._googleName}`); }
        } catch (e) { log(`  ⚠️ ${it.name}: ${e.message}`); }
      }
    }
    const batch = db.batch();
    const shopN = await seedShopping(tripRef, seed, batch);
    if (shopN) await batch.commit();
    summary.push(`| ${seed.title} | 이미 있음 (사이트 내용 유지${filled ? `, 위치 ${filled}개 새로 채움` : ''}${shopN ? `, 쇼핑 목록 ${shopN}개 추가` : ''}) | ${url} |`);
  }
}

if (process.env.GITHUB_STEP_SUMMARY) {
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
    `\n### 🗂 시트에서 가져온 여행\n\n| 여행 | 상태 | 링크 |\n|---|---|---|\n${summary.join('\n')}\n`);
}
log('\n시드 완료');

// Google Maps Platform 연동: 지도(Maps JavaScript API), 장소(Places API New), 경로(Routes API)
export const MAPS_KEY = import.meta.env.VITE_MAPS_API_KEY || '';
export const mapsConfigured = !!MAPS_KEY;

const LANG = 'ko';

let mapsPromise = null;
export function loadMaps() {
  if (!MAPS_KEY) return Promise.reject(new Error('Google Maps API 키가 설정되지 않았어요.'));
  if (mapsPromise) return mapsPromise;
  mapsPromise = new Promise((resolve, reject) => {
    window.__onMapsReady = async () => {
      try {
        await Promise.all([
          google.maps.importLibrary('maps'),
          google.maps.importLibrary('marker'),
        ]);
        resolve(google.maps);
      } catch (e) { reject(e); }
    };
    window.gm_authFailure = () => {
      window.dispatchEvent(new CustomEvent('maps-auth-failure'));
    };
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(MAPS_KEY)}`
      + `&v=weekly&language=${LANG}&loading=async&callback=__onMapsReady`;
    s.async = true;
    s.onerror = () => reject(new Error('Google 지도 스크립트를 불러오지 못했어요.'));
    document.head.appendChild(s);
  });
  return mapsPromise;
}

async function gfetch(url, { method = 'GET', body, fieldMask } = {}) {
  const res = await fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': MAPS_KEY,
      ...(fieldMask ? { 'X-Goog-FieldMask': fieldMask } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = res.status === 429
      ? '오늘 무료 사용량을 다 썼어요 (요금 방지 한도). 내일 다시 이용하거나 구글지도 앱에서 확인해 주세요.'
      : (json?.error?.message || `HTTP ${res.status}`);
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return json;
}

// ---------- Places (New) ----------
let sessionToken = null;
function token() {
  if (!sessionToken) sessionToken = crypto.randomUUID();
  return sessionToken;
}

export async function autocomplete(input, bias) {
  const body = { input, languageCode: LANG, sessionToken: token() };
  if (bias) {
    body.locationBias = { circle: { center: { latitude: bias.lat, longitude: bias.lng }, radius: 50000 } };
  }
  const json = await gfetch('https://places.googleapis.com/v1/places:autocomplete', { method: 'POST', body });
  return (json.suggestions || [])
    .filter((s) => s.placePrediction)
    .map((s) => {
      const p = s.placePrediction;
      return {
        placeId: p.placeId,
        main: p.structuredFormat?.mainText?.text || p.text?.text || '',
        secondary: p.structuredFormat?.secondaryText?.text || '',
      };
    });
}

// 자동완성 결과가 없을 때(외국어 표기, 상호명 일부 등) 보조로 쓰는 텍스트 검색
export async function textSearch(query, bias) {
  const body = { textQuery: query, languageCode: LANG, pageSize: 10 };
  if (bias) {
    body.locationBias = { circle: { center: { latitude: bias.lat, longitude: bias.lng }, radius: 50000 } };
  }
  const json = await gfetch('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST', body,
    fieldMask: 'places.id,places.displayName,places.formattedAddress',
  });
  return (json.places || []).map((p) => ({
    placeId: p.id, main: p.displayName?.text || '', secondary: p.formattedAddress || '',
  }));
}

const DETAIL_FIELDS = [
  'id', 'displayName', 'formattedAddress', 'location', 'rating', 'userRatingCount',
  'googleMapsUri', 'photos', 'reviews', 'regularOpeningHours', 'currentOpeningHours',
  'nationalPhoneNumber', 'internationalPhoneNumber', 'websiteUri', 'primaryTypeDisplayName',
  'priceLevel', 'businessStatus',
].join(',');

const detailCache = new Map(); // placeId -> { at, data }
export async function placeDetails(placeId, { fresh = false } = {}) {
  const hit = detailCache.get(placeId);
  if (hit && !fresh && Date.now() - hit.at < 30 * 60 * 1000) return hit.data;
  const st = sessionToken;
  sessionToken = null; // 자동완성 세션 종료
  const url = `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}?languageCode=${LANG}`
    + (st ? `&sessionToken=${st}` : '');
  const p = await gfetch(url, { fieldMask: DETAIL_FIELDS });
  const data = {
    placeId: p.id,
    name: p.displayName?.text || '',
    address: p.formattedAddress || '',
    lat: p.location?.latitude ?? null,
    lng: p.location?.longitude ?? null,
    rating: p.rating ?? null,
    userRatingCount: p.userRatingCount ?? null,
    mapsUrl: p.googleMapsUri || null,
    category: p.primaryTypeDisplayName?.text || null,
    phone: p.nationalPhoneNumber || p.internationalPhoneNumber || null,
    website: p.websiteUri || null,
    priceLevel: p.priceLevel || null,
    businessStatus: p.businessStatus || null,
    openNow: p.currentOpeningHours?.openNow ?? p.regularOpeningHours?.openNow ?? null,
    hours: p.regularOpeningHours?.weekdayDescriptions || [],
    photos: (p.photos || []).slice(0, 6).map((ph) => ({
      name: ph.name,
      author: ph.authorAttributions?.[0]?.displayName || '',
      authorUri: ph.authorAttributions?.[0]?.uri || '',
    })),
    reviews: (p.reviews || []).map((r) => ({
      rating: r.rating,
      text: r.text?.text || r.originalText?.text || '',
      author: r.authorAttribution?.displayName || '',
      authorPhoto: r.authorAttribution?.photoUri || '',
      authorUri: r.authorAttribution?.uri || '',
      when: r.relativePublishTimeDescription || '',
    })),
  };
  detailCache.set(placeId, { at: Date.now(), data });
  return data;
}

export function photoUrl(photoName, w = 800) {
  return `https://places.googleapis.com/v1/${photoName}/media?maxWidthPx=${w}&key=${encodeURIComponent(MAPS_KEY)}`;
}

// ---------- Routes ----------
const ROUTE_FIELDS = [
  'routes.duration', 'routes.distanceMeters', 'routes.polyline.encodedPolyline',
  'routes.localizedValues', 'routes.travelAdvisory.transitFare',
  'routes.legs.steps.travelMode', 'routes.legs.steps.staticDuration',
  'routes.legs.steps.distanceMeters', 'routes.legs.steps.transitDetails',
  'routes.legs.steps.navigationInstruction.instructions',
].join(',');

const routeCache = new Map();
const ROUTE_TTL = 6 * 60 * 60 * 1000; // 같은 구간은 6시간 동안 다시 계산하지 않음 (무료 사용량 절약)

function readStoredRoute(key) {
  try {
    const all = JSON.parse(localStorage.getItem('tp.routes') || '{}');
    const hit = all[key];
    if (hit && Date.now() - hit.at < ROUTE_TTL) return hit.r;
  } catch { /* ignore */ }
  return undefined;
}
function storeRoute(key, r) {
  try {
    const all = JSON.parse(localStorage.getItem('tp.routes') || '{}');
    const now = Date.now();
    for (const k of Object.keys(all)) if (now - all[k].at > ROUTE_TTL) delete all[k];
    all[key] = { at: now, r };
    localStorage.setItem('tp.routes', JSON.stringify(all));
  } catch { /* 저장 공간 부족 등은 무시 */ }
}

function waypoint(p) {
  if (p.lat != null && p.lng != null) return { location: { latLng: { latitude: p.lat, longitude: p.lng } } };
  return { placeId: p.placeId };
}

/** mode: TRANSIT | WALK | DRIVE */
export function computeRoute(from, to, mode, departure) {
  const key = `${from.lat},${from.lng}|${to.lat},${to.lng}|${mode}|${departure ? departure.toISOString().slice(0, 13) : ''}`;
  const cached = routeCache.get(key);
  if (cached && Date.now() - cached.at < ROUTE_TTL) return cached.promise;
  const stored = readStoredRoute(key);
  if (stored !== undefined) {
    const promise = Promise.resolve(stored);
    routeCache.set(key, { at: Date.now(), promise });
    return promise;
  }
  const body = {
    origin: waypoint(from), destination: waypoint(to),
    travelMode: mode, languageCode: LANG, units: 'METRIC',
  };
  if (departure) body.departureTime = departure.toISOString();
  const promise = gfetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
    method: 'POST', body, fieldMask: ROUTE_FIELDS,
  }).then((json) => { const r = parseRoute(json.routes?.[0], mode); storeRoute(key, r); return r; })
    .catch((e) => {
      routeCache.delete(key);
      // 출발 시각 때문에 실패하면 현재 시각 기준으로 재시도
      if (departure && e.status === 400) return computeRoute(from, to, mode, null);
      throw e;
    });
  routeCache.set(key, { at: Date.now(), promise });
  return promise;
}

function secs(d) { return d ? parseInt(String(d), 10) || 0 : 0; }

function parseRoute(r, mode) {
  if (!r) return null;
  const steps = [];
  for (const leg of r.legs || []) {
    for (const s of leg.steps || []) {
      if (s.travelMode === 'TRANSIT' && s.transitDetails) {
        const t = s.transitDetails;
        const line = t.transitLine || {};
        steps.push({
          type: 'TRANSIT',
          duration: secs(s.staticDuration),
          line: line.nameShort || line.name || line.vehicle?.name?.text || '대중교통',
          lineName: line.name || '',
          vehicle: line.vehicle?.name?.text || '',
          vehicleType: line.vehicle?.type || '',
          icon: line.vehicle?.localIconUri || line.vehicle?.iconUri || '',
          color: line.color || '#5b6472',
          textColor: line.textColor || '#ffffff',
          from: t.stopDetails?.departureStop?.name || '',
          to: t.stopDetails?.arrivalStop?.name || '',
          depart: t.localizedValues?.departureTime?.time?.text || '',
          arrive: t.localizedValues?.arrivalTime?.time?.text || '',
          headsign: t.headsign || '',
          stops: t.stopCount || 0,
        });
      } else {
        const last = steps[steps.length - 1];
        if (last && last.type === 'WALK') {
          last.duration += secs(s.staticDuration);
          last.distance += s.distanceMeters || 0;
        } else {
          steps.push({ type: 'WALK', duration: secs(s.staticDuration), distance: s.distanceMeters || 0 });
        }
      }
    }
  }
  const fare = r.travelAdvisory?.transitFare;
  return {
    mode,
    duration: secs(r.duration),
    distance: r.distanceMeters || 0,
    durationText: r.localizedValues?.duration?.text || '',
    distanceText: r.localizedValues?.distance?.text || '',
    fareText: r.localizedValues?.transitFare?.text
      || (fare ? `${fare.currencyCode} ${Number(fare.units || 0).toLocaleString()}` : ''),
    polyline: r.polyline?.encodedPolyline || '',
    steps: mode === 'TRANSIT' ? steps : [],
  };
}

export function decodePolyline(str) {
  const pts = [];
  let i = 0, lat = 0, lng = 0;
  while (i < str.length) {
    for (const which of [0, 1]) {
      let shift = 0, result = 0, b;
      do { b = str.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
      const d = (result & 1) ? ~(result >> 1) : (result >> 1);
      if (which === 0) lat += d; else lng += d;
    }
    pts.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return pts;
}

// ---------- Google 지도 앱/웹 링크 ----------
export function placeLink(p) {
  if (p.mapsUrl) return p.mapsUrl;
  const q = encodeURIComponent(p.name || `${p.lat},${p.lng}`);
  return `https://www.google.com/maps/search/?api=1&query=${q}${p.placeId ? `&query_place_id=${p.placeId}` : ''}`;
}

const MODE_PARAM = { TRANSIT: 'transit', WALK: 'walking', DRIVE: 'driving' };
export function directionsLink(from, to, mode = 'TRANSIT', waypoints = []) {
  const enc = (p) => encodeURIComponent(p.lat != null ? `${p.lat},${p.lng}` : p.name);
  let u = `https://www.google.com/maps/dir/?api=1&destination=${enc(to)}&travelmode=${MODE_PARAM[mode] || 'transit'}`;
  if (from) u += `&origin=${enc(from)}`; // origin이 없으면 구글지도가 현재 위치에서 출발
  if (from?.placeId) u += `&origin_place_id=${from.placeId}`;
  if (to.placeId) u += `&destination_place_id=${to.placeId}`;
  if (waypoints.length) {
    u += `&waypoints=${waypoints.map(enc).join('%7C')}`;
    const ids = waypoints.map((w) => w.placeId || '');
    if (ids.every(Boolean)) u += `&waypoint_place_ids=${ids.join('%7C')}`;
  }
  return u;
}

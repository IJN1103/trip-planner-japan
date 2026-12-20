import { initializeApp } from 'firebase/app';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  connectFirestoreEmulator, doc, collection, onSnapshot, setDoc, updateDoc,
  deleteDoc, addDoc, getDoc, getDocs, writeBatch, serverTimestamp, deleteField,
} from 'firebase/firestore';

let firebaseConfig = null;
try {
  firebaseConfig = JSON.parse(import.meta.env.VITE_FIREBASE_CONFIG || 'null');
} catch {
  firebaseConfig = null;
}

export const configured = !!(firebaseConfig && firebaseConfig.projectId);

let db = null;
if (configured) {
  const app = initializeApp(firebaseConfig);
  const useEmu = import.meta.env.VITE_USE_EMULATOR === '1';
  db = initializeFirestore(app, useEmu ? {} : {
    // 오프라인(여행지에서 데이터가 약할 때)에도 마지막 내용을 보여주고, 연결되면 자동 동기화
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  });
  if (useEmu) connectFirestoreEmulator(db, location.hostname, 8080);
}

export function randomId(len = 20) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const arr = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(arr, (b) => chars[b % chars.length]).join('');
}

export async function createTrip({ title, startDate, endDate, by }) {
  const id = randomId(20);
  await setDoc(doc(db, 'trips', id), {
    title, startDate, endDate, updatedBy: by,
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
  return id;
}

export async function tripExists(id) {
  const snap = await getDoc(doc(db, 'trips', id));
  return snap.exists();
}

export function watchTrip(id, cb, onErr) {
  return onSnapshot(doc(db, 'trips', id), (s) => cb(s.exists() ? s.data() : null), onErr);
}

export function updateTrip(id, data, by) {
  return updateDoc(doc(db, 'trips', id), { ...data, updatedBy: by, updatedAt: serverTimestamp() });
}

export function watchItems(tripId, cb, onErr) {
  return onSnapshot(collection(db, 'trips', tripId, 'items'), { includeMetadataChanges: false }, cb, onErr);
}

function clean(data) {
  const out = {};
  for (const [k, v] of Object.entries(data)) if (v !== undefined) out[k] = v;
  return out;
}

export function addItem(tripId, data, me) {
  return addDoc(collection(db, 'trips', tripId, 'items'), clean({
    ...data,
    order: data.order ?? Date.now(),
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    updatedBy: me.name, updatedById: me.id,
  }));
}

export function restoreItem(tripId, id, data) {
  return setDoc(doc(db, 'trips', tripId, 'items', id), clean({ ...data, updatedAt: serverTimestamp() }));
}

export function updateItem(tripId, id, data, me) {
  const patch = {};
  for (const [k, v] of Object.entries(data)) patch[k] = v === undefined ? deleteField() : v;
  return updateDoc(doc(db, 'trips', tripId, 'items', id), {
    ...patch, updatedAt: serverTimestamp(), updatedBy: me.name, updatedById: me.id,
  });
}

export function removeItem(tripId, id) {
  return deleteDoc(doc(db, 'trips', tripId, 'items', id));
}

export function heartbeat(tripId, me) {
  return setDoc(doc(db, 'trips', tripId, 'presence', me.id), {
    name: me.name, color: me.color, lastSeen: serverTimestamp(),
  });
}

export function leave(tripId, me) {
  return deleteDoc(doc(db, 'trips', tripId, 'presence', me.id));
}

export function watchPresence(tripId, cb) {
  return onSnapshot(collection(db, 'trips', tripId, 'presence'), (snap) => {
    cb(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
  }, () => {});
}

// 평점 등 구글 데이터 스냅샷만 조용히 갱신 (다른 사람에게 '수정' 알림을 띄우지 않음)
export function patchPlaceSnapshot(tripId, id, data) {
  return updateDoc(doc(db, 'trips', tripId, 'items', id), data);
}

// ---------- 여행 메모 ----------
export function watchNotes(tripId, cb, onErr) {
  return onSnapshot(collection(db, 'trips', tripId, 'notes'), cb, onErr);
}
export function addNote(tripId, data, me) {
  return addDoc(collection(db, 'trips', tripId, 'notes'), {
    title: data.title, body: data.body || '', order: data.order ?? Date.now(),
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: me.name, updatedById: me.id,
  });
}
export function updateNote(tripId, id, data, me) {
  return updateDoc(doc(db, 'trips', tripId, 'notes', id), {
    ...data, updatedAt: serverTimestamp(), updatedBy: me.name, updatedById: me.id,
  });
}
export function removeNote(tripId, id) {
  return deleteDoc(doc(db, 'trips', tripId, 'notes', id));
}

// ---------- 쇼핑 목록 ----------
export function watchShopping(tripId, cb, onErr) {
  return onSnapshot(collection(db, 'trips', tripId, 'shopping'), cb, onErr);
}
const SHOP_PLACE = ['placeName', 'placeId', 'placeAddress', 'lat', 'lng', 'mapsUrl', 'itemId'];
/** 쇼핑 항목 추가. id를 바로 알 수 있게 { id, done(Promise) } 를 돌려줍니다. */
export function addShop(tripId, data, me) {
  const ref = doc(collection(db, 'trips', tripId, 'shopping'));
  const place = {};
  for (const k of SHOP_PLACE) if (data[k] != null) place[k] = data[k];
  const done = setDoc(ref, clean({
    name: data.name, store: data.store || null, who: data.who || null, note: data.note || null,
    ...place,
    done: !!data.done, order: data.order ?? Date.now(),
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: me.name, updatedById: me.id,
  }));
  return { id: ref.id, done };
}
export function updateShop(tripId, id, data, me) {
  return updateDoc(doc(db, 'trips', tripId, 'shopping', id), {
    ...data, updatedAt: serverTimestamp(), updatedBy: me.name, updatedById: me.id,
  });
}
export function removeShop(tripId, id) {
  return deleteDoc(doc(db, 'trips', tripId, 'shopping', id));
}

/** 여행 완전 삭제: 일정·메모·쇼핑·접속자 문서를 지운 뒤 여행 문서 삭제 */
export async function deleteTrip(id) {
  for (const sub of ['items', 'notes', 'shopping', 'presence']) {
    const snap = await getDocs(collection(db, 'trips', id, sub));
    for (let i = 0; i < snap.docs.length; i += 400) {
      const b = writeBatch(db);
      snap.docs.slice(i, i + 400).forEach((d) => b.delete(d.ref));
      await b.commit();
    }
  }
  await deleteDoc(doc(db, 'trips', id));
}

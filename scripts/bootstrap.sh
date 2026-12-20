#!/usr/bin/env bash
# GitHub Actions에서 실행: Firebase/Google Cloud 쪽 준비를 자동으로 합니다.
# 여러 번 실행해도 안전합니다(이미 된 작업은 건너뜀).
set -uo pipefail

P="${PROJECT_ID:?PROJECT_ID 필요}"
LOC="${FIRESTORE_LOCATION:-asia-northeast3}"
fail() { echo "::error title=$1::$2"; exit 1; }
warn() { echo "::warning title=$1::$2"; }
group() { echo "::group::$1"; }
endgroup() { echo "::endgroup::"; }

echo "Firebase 프로젝트: $P"

# ---------------------------------------------------------------
group "1) Google Cloud API 사용 설정"
gcloud services enable \
  serviceusage.googleapis.com cloudresourcemanager.googleapis.com \
  firebase.googleapis.com firestore.googleapis.com firebaserules.googleapis.com \
  firebasehosting.googleapis.com apikeys.googleapis.com \
  --project "$P" \
  || fail "API 사용 설정 실패" "서비스 계정에 '편집자(Editor)' 역할이 있는지 확인하세요. (README 1-3단계)"

if ! gcloud services enable maps-backend.googleapis.com places.googleapis.com routes.googleapis.com --project "$P"; then
  warn "지도 API 사용 설정 실패" "Google Maps API는 결제 계정 연결이 필요합니다. Firebase 콘솔에서 Blaze 요금제로 업그레이드(또는 Cloud 결제 계정 연결) 후 Actions를 다시 실행하세요. 지도 없이 일정 기능만 먼저 배포합니다."
  MAPS_DISABLED=1
fi
endgroup

# ---------------------------------------------------------------
group "2) Firestore 데이터베이스"
if gcloud firestore databases describe --database='(default)' --project "$P" >/dev/null 2>&1; then
  echo "이미 있음"
else
  echo "생성: 위치 $LOC"
  gcloud firestore databases create --database='(default)' --location="$LOC" --type=firestore-native --project "$P" \
    || fail "Firestore 생성 실패" "Firebase 콘솔 > Firestore Database > 데이터베이스 만들기(프로덕션 모드)를 직접 누른 뒤 다시 실행하세요."
fi
endgroup

# ---------------------------------------------------------------
group "3) Firebase 웹앱 등록 및 설정값"
APP_ID=$(firebase apps:list WEB --project "$P" --json 2>/dev/null | jq -r '.result[0].appId // empty')
if [ -z "$APP_ID" ]; then
  APP_ID=$(firebase apps:create WEB "trip-planner" --project "$P" --json | jq -r '.result.appId // empty')
fi
[ -n "$APP_ID" ] || fail "웹앱 등록 실패" "Firebase 콘솔 > 프로젝트 설정 > 내 앱 > 웹(</>) 앱을 하나 추가한 뒤 다시 실행하세요."
echo "웹앱: $APP_ID"
FB_CONFIG=$(firebase apps:sdkconfig WEB "$APP_ID" --project "$P" --json | jq -c '.result.sdkConfig')
[ -n "$FB_CONFIG" ] && [ "$FB_CONFIG" != "null" ] || fail "웹앱 설정값 조회 실패" "잠시 후 다시 실행해 보세요."
echo "VITE_FIREBASE_CONFIG=$FB_CONFIG" >> "$GITHUB_ENV"
endgroup

# ---------------------------------------------------------------
group "4) Hosting 사이트"
SITE=$(firebase hosting:sites:list --project "$P" --json 2>/dev/null \
  | jq -r '[.result.sites[]? | select(.type == "DEFAULT_SITE")][0].name // empty' | awk -F/ '{print $NF}')
if [ -z "$SITE" ]; then
  SITE=$(firebase hosting:sites:list --project "$P" --json 2>/dev/null | jq -r '.result.sites[0].name // empty' | awk -F/ '{print $NF}')
fi
if [ -z "$SITE" ]; then
  for candidate in "$P" "$P-trip" "$P-$(date +%s | tail -c 6)"; do
    if firebase hosting:sites:create "$candidate" --project "$P" --non-interactive; then SITE="$candidate"; break; fi
  done
fi
[ -n "$SITE" ] || fail "Hosting 사이트 생성 실패" "Firebase 콘솔 > Hosting > 시작하기를 누른 뒤 다시 실행하세요."
echo "사이트: $SITE"
jq --arg s "$SITE" '.hosting.site = $s' firebase.json > firebase.json.tmp && mv firebase.json.tmp firebase.json
echo "SITE_ID=$SITE" >> "$GITHUB_ENV"
endgroup

# ---------------------------------------------------------------
group "5) 지도 API 하루 한도 설정 (요금 방지)"
CAPS_OK=0
if [ -z "${MAPS_DISABLED:-}" ]; then
  if bash scripts/cap-quotas.sh "$P"; then
    CAPS_OK=1
    echo "모든 지도 API에 하루 한도 적용 완료"
  elif [ "${ALLOW_UNCAPPED:-}" = "1" ]; then
    warn "하루 한도 일부 실패" "ALLOW_UNCAPPED=1 이라 지도 기능을 켭니다. 요금 방지가 완전하지 않을 수 있어요."
    CAPS_OK=1
  else
    warn "하루 한도 설정 실패 → 지도 기능 끔" "요금이 생길 수 있는 상태라 지도 기능을 켜지 않았어요. Actions 실행 요약의 표를 확인하고, README '문제 해결'의 수동 한도 설정을 하거나 이 메시지를 Claude에게 보여주세요."
  fi
fi
endgroup

group "6) Google Maps API 키"
if [ -n "${MAPS_DISABLED:-}" ] || [ "$CAPS_OK" != 1 ]; then
  echo "지도 기능을 켜지 않습니다. (API 꺼짐 또는 한도 미적용)"
elif [ -n "${MAPS_API_KEY:-}" ]; then
  echo "GitHub Secret의 MAPS_API_KEY 사용"
  echo "VITE_MAPS_API_KEY=$MAPS_API_KEY" >> "$GITHUB_ENV"
else
  REFERRERS="https://$SITE.web.app/*,https://$SITE.firebaseapp.com/*,http://localhost:5173/*,http://127.0.0.1:5173/*"
  if [ -n "${EXTRA_REFERRERS:-}" ]; then REFERRERS="$REFERRERS,$EXTRA_REFERRERS"; fi
  TARGETS=(--api-target=service=maps-backend.googleapis.com --api-target=service=places.googleapis.com --api-target=service=routes.googleapis.com)
  KEY_NAME=$(gcloud services api-keys list --project "$P" --filter='displayName="trip-planner-maps"' --format='value(name)' 2>/dev/null | head -n1)
  if [ -z "$KEY_NAME" ]; then
    echo "새 키 생성 (웹사이트 주소 제한: $REFERRERS)"
    gcloud services api-keys create --project "$P" --display-name="trip-planner-maps" \
      --allowed-referrers="$REFERRERS" "${TARGETS[@]}" \
      || warn "지도 API 키 생성 실패" "README의 '직접 키 만들기'를 따라 MAPS_API_KEY 시크릿을 등록하세요."
    sleep 5
    KEY_NAME=$(gcloud services api-keys list --project "$P" --filter='displayName="trip-planner-maps"' --format='value(name)' 2>/dev/null | head -n1)
  else
    echo "기존 키 사용, 제한 설정 동기화"
    gcloud services api-keys update "$KEY_NAME" --project "$P" --allowed-referrers="$REFERRERS" "${TARGETS[@]}" >/dev/null 2>&1 || true
  fi
  if [ -n "$KEY_NAME" ]; then
    KEY=$(gcloud services api-keys get-key-string "$KEY_NAME" --project "$P" --format='value(keyString)')
    [ -n "$KEY" ] && echo "VITE_MAPS_API_KEY=$KEY" >> "$GITHUB_ENV"
  fi
fi
endgroup

echo "준비 완료 ✅"

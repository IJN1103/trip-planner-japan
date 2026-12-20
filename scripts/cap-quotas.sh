#!/usr/bin/env bash
# Google 지도 API의 "하루 사용량 한도"를 무료 범위보다 낮게 걸어서 요금이 생기지 않게 막습니다.
# (매달 무료 사용량 ÷ 31일보다 적게 설정 → 한도에 닿으면 구글이 요청을 거절할 뿐, 청구되지 않음)
#
# 사용: bash scripts/cap-quotas.sh <PROJECT_ID>
# 결과: 모든 지도 API에 하루 한도가 걸리면 exit 0, 하나라도 실패하면 exit 1
set -uo pipefail
P="$1"
OK=1
REPORT=""

# 하루 한도 (무료 사용량 기준, 2025-03 개편 요금: Essentials 10,000 / Pro 5,000 / Enterprise 1,000 회/월)
limit_for() { # $1=service, $2=quota id/metric (소문자)
  case "$1:$2" in
    places*:*photo*)                         echo 30 ;;  # 장소 사진 (Enterprise 1,000/월)
    places*:*getplace*|places*:*details*)    echo 30 ;;  # 장소 상세+평점+리뷰 (Enterprise 1,000/월)
    places*:*autocomplete*)                  echo 300 ;; # 자동완성 (Essentials 10,000/월)
    places*:*searchtext*|places*:*textsearch*) echo 150 ;; # 텍스트 검색 (Pro 5,000/월)
    places*:*)                               echo 30 ;;  # 그 외 장소 API (가장 비싼 기준)
    routes*:*computeroutes*)                 echo 300 ;; # 경로 (Essentials 10,000/월)
    routes*:*)                               echo 30 ;;
    maps-backend*:*)                         echo 300 ;; # 지도 로드 (Essentials 10,000/월)
    *)                                       echo 30 ;;
  esac
}

gcloud services enable cloudquotas.googleapis.com --project "$P" >/dev/null 2>&1 || true

for SVC in maps-backend.googleapis.com places.googleapis.com routes.googleapis.com; do
  echo "--- $SVC"
  INFO=$(gcloud beta quotas info list --service="$SVC" --project="$P" --format=json 2>/dev/null)
  if [ -z "$INFO" ] || [ "$INFO" = "[]" ]; then
    echo "  한도 정보를 읽지 못함"
    REPORT+="| $SVC | (조회 실패) | - | ❌ |"$'\n'
    OK=0
    continue
  fi
  # 하루 단위로 초기화되는 한도만 대상
  DAILY=$(echo "$INFO" | jq -r '.[] | select((.refreshInterval // "" | ascii_downcase) | test("day")) | .quotaId')
  if [ -z "$DAILY" ]; then
    echo "  하루 단위 한도 항목이 없음"
    REPORT+="| $SVC | (하루 한도 항목 없음) | - | ❌ |"$'\n'
    OK=0
    continue
  fi
  while IFS= read -r QID; do
    [ -z "$QID" ] && continue
    METRIC=$(echo "$INFO" | jq -r --arg q "$QID" '.[] | select(.quotaId == $q) | .metric' | head -n1)
    KEY=$(echo "$QID $METRIC" | tr '[:upper:]' '[:lower:]')
    VAL=$(limit_for "$SVC" "$KEY")
    PREF_ID="trip-cap-$(echo "$SVC-$QID" | tr '[:upper:]' '[:lower:]' | tr -c 'a-z0-9-' '-' | cut -c1-55)"
    echo "  $QID → 하루 $VAL"
    ARGS=(--service="$SVC" --project="$P" --quota-id="$QID" --preferred-value="$VAL"
          --ignore-safety-checks=QUOTA_DECREASE_BELOW_USAGE,QUOTA_DECREASE_PERCENTAGE_TOO_HIGH --quiet)
    if gcloud beta quotas preferences create --preference-id="$PREF_ID" "${ARGS[@]}" >/dev/null 2>/tmp/qerr \
       || gcloud beta quotas preferences update "$PREF_ID" "${ARGS[@]}" >/dev/null 2>>/tmp/qerr; then
      REPORT+="| $SVC | $QID | $VAL/일 | ✅ |"$'\n'
    else
      echo "  실패: $(tail -n2 /tmp/qerr)"
      REPORT+="| $SVC | $QID | $VAL/일 | ❌ |"$'\n'
      OK=0
    fi
  done <<< "$DAILY"
done

if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  {
    echo "### 💰 지도 API 하루 한도 (요금 방지)"
    echo ""
    echo "| API | 항목 | 하루 한도 | 적용 |"
    echo "|---|---|---|---|"
    printf '%s' "$REPORT"
    echo ""
  } >> "$GITHUB_STEP_SUMMARY"
fi

[ "$OK" = 1 ]

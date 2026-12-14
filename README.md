# 마루 프로바이더 허브 (maru-provider-hub)

RisuAI용 단일 파일 플러그인(`//@api 3.0 2.1`)입니다. 소스는 루트의
[`maru-provider-hub.js`](maru-provider-hub.js) 한 파일이며,
그대로 RisuAI 플러그인 메뉴에 불러오면 됩니다.

- 원격 업데이트 URL: `https://raw.githubusercontent.com/rusinus12-droid/MARU/refs/heads/main/maru-provider-hub.js`
- Google Cloud(Vertex AI)로 쓰려면: [Google Cloud(Vertex AI) 설정](#google-cloudvertex-ai-설정)

## 폴더 구성

| 경로 | 내용 |
| :--- | :--- |
| `maru-provider-hub.js` | 플러그인 본체 |
| `maru-logo.svg` | 마루 프로바이더 허브 SVG 로고 |
| `scripts/check.mjs` | 의존성 없는 정적 점검 (문법 · 헤더 버전 · 함수 중복 선언 · 미정의 함수 호출) |
| `tests/` | 본체에서 순수 함수를 떼어 내 실행하는 회귀 테스트 (`node:test`) |
| `.githooks/pre-commit` | JS 파일 커밋 시 점검 + 테스트 자동 실행 |
| `docs/patches/` | 적용한 패치 문서 원본 보관 |
| `design/` | UI 시안(HTML 목업) |

## 처음 클론했을 때

```powershell
git config core.hooksPath .githooks
```

## 자주 쓰는 명령

```powershell
npm run verify
```

`npm run check`(정적 점검만), `npm test`(테스트만)도 따로 쓸 수 있습니다. Node.js 22 이상이 필요합니다.

## 작업 흐름

1. `main`은 RisuAI에 바로 올릴 수 있는 상태로 유지합니다.
2. 기능·패치는 `patch/…`, `feat/…`, `ui/…` 브랜치에서 작업합니다.
3. 커밋 전 `npm run verify`가 통과해야 합니다 (pre-commit 훅이 자동 실행).
4. 버전을 올릴 때는 헤더의 `//@display-name …vX.Y.Z`와 `//@version X.Y.Z`를 함께 바꿉니다
   (`check.mjs`가 불일치를 잡아냅니다).

## Google Cloud(Vertex AI) 설정

구글 모델은 플랫폼 세 가지로 나뉩니다. GCP 프로젝트로 쓰려면 **Google Vertex AI**를 고릅니다.

| 플랫폼 (마루 메뉴) | 인증 | 요청 주소 |
| :--- | :--- | :--- |
| 🔵 Google AI Studio (Gemini API · API 키) | AI Studio API 키 (`AIza…`) | `generativelanguage.googleapis.com` |
| ☁️ Google Vertex AI (서비스 계정 JSON) | 서비스 계정 JSON 키 (또는 `ya29.` 토큰) | `{리전}-aiplatform.googleapis.com` |
| ⚡ Vertex AI Express Mode (API 키) | Vertex Express API 키 | `aiplatform.googleapis.com` |

### 1. 서비스 계정 키 만들기 — Cloud Shell로 한 번에 (권장)

1. [Google Cloud 콘솔](https://console.cloud.google.com/)에서 쓸 프로젝트를 고르고 결제 계정을 연결합니다.
2. 오른쪽 위 **Cloud Shell**(`>_`) 버튼으로 터미널을 엽니다.
3. 아래 명령을 그대로 붙여 넣고 Enter를 누릅니다. Vertex AI API 사용 설정, 서비스 계정 `maru-vertex` 생성, **Vertex AI 사용자** 역할 부여, JSON 키 내려받기까지 한 번에 합니다.

```bash
# 마루 × Vertex AI: 서비스 계정 JSON 키 만들기 (Cloud Shell에 그대로 붙여 넣기)
PROJECT_ID="$(gcloud config get-value project 2>/dev/null)"
if [ -z "$PROJECT_ID" ]; then
  echo "⚠️ 프로젝트가 선택되지 않았어요. 먼저 실행: gcloud config set project 프로젝트-ID"
else
  SA="maru-vertex@${PROJECT_ID}.iam.gserviceaccount.com"
  gcloud services enable aiplatform.googleapis.com \
  && { gcloud iam service-accounts describe "$SA" >/dev/null 2>&1 || { gcloud iam service-accounts create maru-vertex --display-name="Maru Vertex" && sleep 10; }; } \
  && gcloud projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:$SA" --role="roles/aiplatform.user" --condition=None --quiet >/dev/null \
  && gcloud iam service-accounts keys create "maru-vertex-$PROJECT_ID.json" --iam-account="$SA" \
  && cloudshell download "maru-vertex-$PROJECT_ID.json" \
  && echo "✅ 완료 — 내려받은 maru-vertex-$PROJECT_ID.json 을 마루에서 불러오세요. 다 받은 뒤: rm maru-vertex-$PROJECT_ID.json"
fi
```

4. 다 내려받았으면 Cloud Shell에 남은 키 파일을 지웁니다: `rm maru-vertex-*.json`
5. **Claude를 쓸 경우:** Vertex AI → **Model Garden**에서 쓸 Claude 모델을 찾아 **사용 설정**(약관 동의)을 한 번 해 둡니다. 모델 카드에 적힌 모델 ID와 지원 리전도 확인합니다. Gemini는 이 단계가 필요 없습니다.

같은 명령은 마루의 Vertex 연결 상자 안 **☁️ 키 파일이 없다면 — Cloud Shell로 한 번에 만들기**에도 들어 있어 바로 복사할 수 있습니다.

> **"키 생성이 허용되지 않음"(`iam.disableServiceAccountKeyCreation`) 오류가 나면:** 2024년 5월 이후 만든 조직은 서비스 계정 키 생성이 기본으로 막혀 있습니다. 조직 정책 관리자가 이 프로젝트만 예외로 풀어야 합니다. 시험만 해 볼 때는 `gcloud auth print-access-token`으로 받은 `ya29.` 토큰을 마루의 액세스 토큰 칸에 넣고 프로젝트 ID를 직접 적어도 됩니다(약 1시간 뒤 만료).

<details>
<summary>콘솔 화면에서 직접 만들기</summary>

1. **API 및 서비스 → 라이브러리**에서 **Vertex AI API**를 사용 설정합니다.
2. **IAM 및 관리자 → 서비스 계정 → 서비스 계정 만들기**에서 역할을 **Vertex AI 사용자**(`roles/aiplatform.user`)로 줍니다.
3. 만든 계정의 **키 → 키 추가 → 새 키 만들기 → JSON**을 누르면 키 파일이 내려받아집니다.

</details>

### 2. 마루에서 설정

1. **새 모델 추가**(또는 기존 모델의 **조율**)에서 연결 플랫폼을 **☁️ Google Vertex AI (서비스 계정 JSON)**로 고릅니다.
2. **📂 JSON 키 파일 불러오기**를 누르거나 키 파일을 상자에 끌어다 놓습니다. #1 기본 계정에 서비스 계정 이메일과 프로젝트가 보이면 됩니다.
3. **프로젝트 ID**는 비워 둡니다. 키 파일 안의 `project_id`를 씁니다.
4. **리전**을 고릅니다. Gemini는 `global`이면 되고, Claude는 Model Garden에 적힌 리전(예: `us-east5`, `europe-west1`, 지원되면 `global`)으로 맞춥니다.
5. 모델은 **프리셋 카드부터** 고릅니다(Vertex Gemini · Vertex Claude · Model Garden MaaS). 카드가 요청 형식까지 맞춰 주므로, 그다음 모델 ID만 Model Garden에 적힌 그대로 고칩니다(Claude는 `…@날짜`가 붙는 경우가 많습니다).
6. **API 키 칸은 비워 둡니다.** AI Studio 키(`AIza…`)는 Vertex에서 쓰이지 않습니다.
7. **🔌 연결 시험**을 눌러 확인한 뒤 저장합니다. 계정마다 아주 짧은 요청을 한 번 보내고, 실패하면 원인과 고칠 콘솔 화면 바로 가기를 보여 줍니다.

### 3. 여러 계정으로 키 회전 (선택)

**Vertex 서비스 계정 & 키 회전 설정**에서 JSON 키를 여러 개 추가하고 순서를 정합니다. 다른 프로젝트의 키를 넣고 프로젝트 ID 칸을 비워 두면 계정마다 자기 프로젝트로 요청해 할당량이 나뉩니다. 프로젝트마다 위 Cloud Shell 명령을 한 번씩 실행하면 키를 쉽게 늘릴 수 있습니다.

### 4. 문제 해결

**🔌 연결 시험**이 아래 원인을 자동으로 구분해 알려 줍니다. 채팅 중 실패해도 같은 안내가 나옵니다.

| 증상 | 원인과 해결 |
| :--- | :--- |
| 403 · API 사용 안 함 | 프로젝트에서 Vertex AI API가 꺼져 있음 → 사용 설정 후 2~3분 뒤 다시 시도 |
| 403 · 권한 없음 | 서비스 계정에 **Vertex AI 사용자** 역할이 없음, 또는 다른 프로젝트로 요청 중 |
| 404 · 모델 없음 | 모델 ID 오타, 그 리전에 없는 모델, Model Garden 사용 설정 안 함 |
| 429 · 할당량 초과 | 할당량 늘리기 요청, 또는 다른 프로젝트 계정을 키 회전에 추가 |
| `invalid_grant` | 키가 삭제·비활성화됐거나 기기 시계가 크게 틀림 → 새 키 만들기 |
| "서비스 계정 키가 아니에요" | OAuth 클라이언트 JSON이나 gcloud 로그인 파일을 넣음 → 서비스 계정 키 파일로 교체 |

### 보안

서비스 계정 JSON 키는 비밀번호와 같습니다. 마루의 **API 로그 · 탐정 → API 키 보안 금고**로 암호화해 두고, 키 파일을 다른 사람에게 보내거나 저장소에 올리지 않습니다(이 저장소의 `.gitignore`는 `*service-account*.json`을 막아 둡니다).

## 라이선스

[LIBRA 라이선스 1.0](LICENSE.txt)을 따릅니다. 오픈소스 라이선스가 아닙니다.
원작자의 명시적 허가 없이 리버스 엔지니어링, 분석, 개조, 재배포를 할 수 없습니다.
허가를 받은 사람은 그 증거를 보관하고, 요구가 있으면 제시해야 합니다.

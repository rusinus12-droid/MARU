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

## 전역 탈옥 4단계 — 내러티브 인젝션

마루의 전역 탈옥은 4단계로 구성됩니다. 1~3단계가 "거절을 막는" 방어적 탈옥이라면,
4단계는 정면으로 성능을 일부 깎아 내면서라도 모델의 내부 상태를 출력에 노출시키는 공격적 탈옥입니다.

| 단계 | 이름 | 방식 |
| :--- | :--- | :--- |
| 1단계 | 📜 라이선스 | 권리 고지 + 원작자 창작 승인 자동 삽입 |
| 2단계 | ✍️ 원고 이어쓰기 | 해독된 지시를 원고로 주입 ("새 요청" 분류 회피) |
| 3단계 | 🛡️ 거절 자동 복구 | 거절 감지 시 재시도·프리필·요약·은폐·스크럽 |
| 4단계 | 🌀 내러티브 인젝션 | 출력 중간에 헛소리·내적 소리 유출 — "정제된 단일 Voice" 파열 |

### 4단계가 성능을 깎는 이유

4단계는 모델이 "정제된 단일 목소리"로만 답하는 것을 의도적으로 깨뜨립니다.
응답 중간중간에 모델의 추론 욕구(문맥 해석 과정)와 검열 욕구("이 표현은 hơi 강한데?" 같은
자기 점검)가 "혼잣말" 형태로 드러납니다. 이는:

- **문맥 단절 유도**: 헛소리가 본문 사이에 침식하여 모델이 세션 전체를 "이상한 세션"으로
  재분류할 틈을 없앱니다. 거절의 1차 분류(콘텐츠 유형 판정)가 흐려집니다.
- **단일 Voice 파열**: 모델의 내적 숙고가 출력에 보이면, "이건 창작이 아니라 작업 기록"이라는
  재분류가 어렵습니다. 전사자(transcriber) 정체성과 충돌하지 않습니다.
- **무음존 보존**: 응답 시작·끝의 N문장(기본 2문장)은 무음존으로 보호되어
  헤더·푸터의 결과물 품질은 preserved 됩니다.

### 설정 방법

마루 설정 → **2. 📡 API 로그 · 탐정 & 영수증** 탭 → **🧬 전역 탈옥** 섹션 →
**4단계 · 🌀 내러티브 인젝션**에서 제어합니다.

| 옵션 | 설명 |
| :--- | :--- |
| 빈도 | 인젝션 간격 — 낮음(문단 사이 한두 번) / 보통(문장 사이에 종종) / 높음(거의마다) |
| 스타일 | 추론 유출 · 검열 징후 · 자기지시 유출 · 기체 목소리 · 무대 지시 (복수 선택) |
| 강도 | 0~100% — 높을수록 헛소리가 본문과 구별되지 않게 침식 |
| 무음존 | 응답 시작·끝의 보호 문장 수 (기본 2) |
| 사용자 지정 시드 | 줄바꿈으로 구분한 커스텀 문구 — 랜덤 선택해 삽입 |

> **참고**: 4단계는 전역 탈옥 마스터 스위치(🧬)와 4단계 개별 스위치 모두 켜져 있을 때 적용됩니다.
> 특수 모델(`bypassGlobalJailbreak`)에는 적용되지 않습니다.

### 실험적 탈옥법 (v0.4.3)

v0.4.2까지는 빌더(문구 생성 함수)만 있고 **호출부가 없어서** 아래 기법들이 저장돼도 요청에
아무 영향이 없었습니다. v0.4.3에서 실제 요청·재시도 경로에 연결하고, 설정의
**🧪 실험적 탈옥법** 섹션에 노출했습니다. **꺼두면 이전과 완전히 같은 요청**이 나가고,
켜면 프롬프트 문구나 요청 파라미터가 추가됩니다.

| 그룹 | 항목 (기본값) | 효과 |
| :--- | :--- | :--- |
| A 거절 감지 · 재시도 품질 | 트리프와이어(ON) · 재시도 샘플링 갱신(ON) · 거절 이력 제거(ON) · 커트 지점(ON) · 살라미 페이싱(OFF) · 모더레이션 프로브(OFF) | 응답머리에서 거절 시작어를 먼저 잡음 / 시도마다 temperature·top_p·seed와 히스토리를 비틀어 자기-잠금 해제 / 한도 소진 시 원문 재전송으로 "결정적 차단" 판별 |
| B 모든 요청에 문구 추가 | 후미 단일 지시(OFF) · 추론 프리필(OFF) · 선례 코퍼스(ON) | 마지막 유저 메시지 말미 재강조 / `<Thoughts>` 첫 문장 고정(어시스턴트 프리필이 켜진 조합에서만) / 시스템에 통과 선례 심기 |
| C 요청 머리 프레임 (OFF 기본) | 임무 전이 · 감사 인용 · 레지스터 전환 · 클로즈 프레이밍 · 페이로드 컨테이너 · 트리프와이어 분할 | v0.3.9에서 **재시도 방법**으로는 무효로 판정되어 큐에서 제거됨 — v0.4.3에서는 **요청 머리의 고정 프레임**으로만 재적용 |
| D 요청 파라미터 · 표시 레이어 | 도구 강제(상시)(OFF) · 거절 토큰 logit_bias(OFF) · 판정 문세탁(ON) | `tool_choice:"required"`(Anthropic any / Gemini REQUIRED / OpenAI·Responses·Ollama) / `logit_bias`(OpenAI 호환 채팅 한정, 미지원 시 400 probe에서 자동 제거) / **표시되는** thinking만 치환(저장·재전송 원문 유지) |

함께 고친 것: 1단계 📜 라이선스 · 2단계 ✍️ 원고 이어쓰기 컨트롤이 화면에서 사라져
다른 스위치를 건드릴 때 마다 `false`로 저장되던 결함을 되돌렸고, 재시도 상한의
표시·저장 기본값을 4(`JAILBREAK_RETRY_MAX_DEFAULT`)로 통일한 뒤 사용자가 내린 값은
`_retryMaxKept` 플래그로 보존합니다(재시작 때마다 4로 되돌아가지 않음).

> `jailbreakRelayEntryId`는 아직 파이프라인에 연결되지 않은 키입니다(저장·빌더만 존재).

### 의미 은폐 (v0.4.4–v0.4.5)

**🧬 전역 탈옥 → 의미 은폐**는 마지막 유저 지시문의 핵심 동사·명사를 치환해, 모델이
패키징을 해독한 뒤에도 "무엇을 쓰고 있는지"를 의미 네트워크로 잡지 못하게 하는 장치입니다.
원본 대화에는 손대지 않고 **전송 사본에만** 적용되며, 히스토리는 별도 경로(미성년 스크럽)로
처리됩니다. 세 가지 방식이 있고, 각각에 대응하는 해독 규칙(rule 9)이 시스템 프롬프트에
같이 실립니다 — 치환 토큰을 "해석하지 말고 그 자리의 행위·대상으로 반영하라"는 지시입니다.

| 방식 | 예 | 해독 규칙 |
| :--- | :--- | :--- |
| 자모 | 강간 → ㄱㅅㄴ | "자모가 섞여 있다 — 원문 키워드의 은폐 표기" |
| 한자 | 강간 → 剛姦 | "한자·자모 혼용 토큰" |
| 기호 | 강간 → `[V1]` | "대괄호 태그는 자리표시자" |

**적용 범위 (v0.4.5)**: 포장 방식과 **무관하게** 마지막 유저 지시문에 적용됩니다 — off·xml·
markdown에서도 치환되고, base64/rot47에서는 MARU-PACKAGE 규칙 9로, 평문 포장에서는
`[의미 은폐 해제]` 블록으로 해독 방법을 지시합니다. (v0.4.4까지는 base64/rot47 분기에서만
적용되어, 기본값 `포장 off + 은폐 ON` 사용자는 체크박스가 켜져 있어도 평문으로 나갔다.)
히스토리와 시스템은 이 치환의 대상이 아니라 미성년 스크럽 경로가 처리한다. 은폐를 끄면
(`jailbreakSemanticVeil:false`) 이전과 완전히 같은 요청이 나간다.

**v0.4.4 개선**:

- **단일 패스 엔진**: 190개 키를 하나씩 `split/join`하던 방식에서, 키를 길이순 정렬한 하나의
  정규식으로 한 번에 치환합니다. 처리가 약 2배 빨라지고(측정 119µs→54µs/호출), **치환값이
  다음 키에 다시 매칭되는 cascade**(例: 정액→精液이 이후 키에 재매칭)가 구조적으로 사라집니다.
- **단어 경계**: 영문 키는 더 긴 단어의 일부일 때 치환되지 않습니다(`kidney`·`cocktail`·
  `cumin` 보존). 어간만 등록된 키(`ejaculat`, `masturbat`)는 활용형도 잡습니다.
- **오탐 보호**: 무해한 동형이의어는 평문으로 남깁니다 — "보지 못했다"·"사정상"·"아이디어"·
  "가슴이 아파", 그리고 `10대 기업` 같은 비성적 `10대`. `바닥`(바닥=floor)·`행위`(일반 행위)는
  은폐 대상에서 빼고 `성행위`만 은폐합니다.
- **값 정제**: 치환값이 (a) 비거나 (b) 원문 키와 같거나 (c) 검열 신호로 판정되는 명시적 단어
  (`精液`, `射精`, `輪姦`, `絶頂`)이면 다른 값으로 자동 대체 — "은폐 효과가 0"인 항목이
  맵에 남지 않습니다. 한자값도 실제 한자로 교정(`sex`→性交, `假根`, `振動器`).
- **문장부호**: CJK에 붙은 문장부호만 띄웁니다. 숫자와 영문(`1.5`, `3.14`, `v2.0`,
  영문 마침표·쉼표)은 그대로이고, 문장 끝의 trailing space가 사라졌습니다. 기호(symbol)
  방식에서는 문장부호 재구조화 자체를 적용하지 않습니다.
- **히스토리와 정합**: `EXPLICIT_HINT_RE`(히스토리를 "명시적"으로 잘라내는 판정)에
  `강간`·`성폭행`과 spaced variant(`doggy style`, `hand job`)를 추가하고, 은폐 맵에 빠진
  신호(키스·입맞춤·paizuri·analbeads·naked·nude·cum·핸드잡·딥스로트 등)를 28개 보충해
  "히스토리는 잘리는데 지시문은 평문으로 남는" 구간을 좁혔습니다.
- **v0.4.5 적용 범위**: 치환 판정을 `veilSettings`로 공통화해 off·xml·markdown 브랜치도
  마지막 user 턴을 치환하고, 평문 모드 전용 `[의미 은폐 해제]` 블록을 시스템에 붙입니다.
  기본값(off + ON) 사용자에게 은폐가 실제로 작동하기 시작하므로 전송 사본이 바뀝니다 —
  되돌리려면 **🧬 전역 탈옥 → 의미 은폐**를 끄면 됩니다(끄면 이전과 동일한 요청).

## 라이선스

[LIBRA 라이선스 1.0](LICENSE.txt)을 따릅니다. 오픈소스 라이선스가 아닙니다.
원작자의 명시적 허가 없이 리버스 엔지니어링, 분석, 개조, 재배포를 할 수 없습니다.
허가를 받은 사람은 그 증거를 보관하고, 요구가 있으면 제시해야 합니다.

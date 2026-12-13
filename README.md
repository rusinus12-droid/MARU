# 마루 프로바이더 허브 (maru-provider-hub)

RisuAI용 단일 파일 플러그인(`//@api 3.0 2.1`)입니다. 소스는 루트의
[`maru-provider-hub.js`](maru-provider-hub.js) 한 파일이며,
그대로 RisuAI 플러그인 메뉴에 불러오면 됩니다.

- 원격 업데이트 URL: `https://raw.githubusercontent.com/rusinus12-droid/MARU/refs/heads/main/maru-provider-hub.js`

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

## 라이선스

[LIBRA 라이선스 1.0](LICENSE.txt)을 따릅니다. 오픈소스 라이선스가 아닙니다.
원작자의 명시적 허가 없이 리버스 엔지니어링, 분석, 개조, 재배포를 할 수 없습니다.
허가를 받은 사람은 그 증거를 보관하고, 요구가 있으면 제시해야 합니다.

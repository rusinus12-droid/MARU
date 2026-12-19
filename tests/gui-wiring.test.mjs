// 전역 포장·난독화·탈옥 카드의 GUI ↔ 상태 배선 회귀 테스트 (소스 정적 분석, RisuAI 런타임 불필요)
// v0.4.1에서 라이선스(1단계)·원고 이어쓰기(2단계) 체크박스가 HTML에서만 사라지고 읽기·리스너는
// 남아, 카드의 아무 스위치나 건드리면 두 단계가 false로 저장됐던 회귀를 구조적으로 막는다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const SRC = readFileSync(new URL("../maru-provider-hub.js", import.meta.url), "utf8");
const LINES = SRC.split("\n");

// 선언 헤더로 블록을 잘라 온다 (들여쓰기를 경계로 삼음 — grab()과 같은 원리, 화살표 함수 지원)
function grabBlock(headerRe, label) {
  const idx = LINES.findIndex((l) => headerRe.test(l));
  if (idx < 0) throw new Error(`블록 헤더를 찾지 못함: ${label}`);
  const indent = LINES[idx].match(/^ */)[0].length;
  const closeRe = new RegExp(`^ {${indent}}}[);]*;?\\s*(\\/\\/.*)?$`);
  let end = idx + 1;
  while (end < LINES.length && !closeRe.test(LINES[end])) end++;
  if (end >= LINES.length) throw new Error(`블록 끝을 찾지 못함: ${label}`);
  return { startLine: idx + 1, body: LINES.slice(idx + 1, end).join("\n") };
}

const READ = grabBlock(/const readGlobalPackagingFromDom = \(\) => \{/, "readGlobalPackagingFromDom");
const RETRY_MAX_LISTENER = grabBlock(
  /querySelector\("#maru-global-jailbreak-retry-max"\)\?\.addEventListener\("change", \(\) => \{/,
  "재시도 상한 리스너"
);

// HTML 템플릿에 실제로 박힌 id 집합 (동적 생성 요소는 id="…${…}" 형태 → 제외)
function htmlIds() {
  const out = new Set();
  for (const m of SRC.matchAll(/id="([a-z0-9-]+)"/g)) out.add(m[1]);
  return out;
}

// 상태에 저장될 필요 없는 id — 표시·컨테이너, 또는 클릭 동작만 수행하고 값은 다른 입력에서 저장됨
const DISPLAY_ONLY_IDS = new Set([
  "maru-global-packaging-badge",
  "maru-global-packaging-body",
  "maru-global-packaging-preview",
  "maru-global-obfuscation-options",
  "maru-global-jailbreak-badge",
  "maru-global-jailbreak-body",
  "maru-global-jailbreak-stage1-body",
  "maru-global-jailbreak-injection-training",
  "maru-global-jailbreak-retry-methods",
  "maru-global-jailbreak-stage4-intensity-val",
  "maru-global-license-preview",
  // 버튼: 클릭 시 코드를 만들어 #maru-global-license-code에 채우고 그 입력란이 저장·동기화한다
  "maru-global-license-gen-code"
]);

test("readGlobalPackagingFromDom의 모든 셀렉터가 HTML에 존재 (죽은 셀렉터 = 조용히 기본값화)", () => {
  const ids = htmlIds();
  const dead = [];
  for (const m of READ.body.matchAll(/querySelector\("#([a-z0-9-]+)"\)/g)) {
    if (!ids.has(m[1])) dead.push(`#${m[1]}`);
  }
  assert.deepEqual(dead, [], `HTML에서 지워졌는데 읽기는 남아 있는 셀렉터: ${dead.join(", ")}`);
});

test("전역 포장·탈옥 카드의 모든 입력 id가 readGlobalPackagingFromDom으로 저장됨", () => {
  const ids = [...htmlIds()].filter((id) => /^maru-global-(packaging|obfuscation|jailbreak|license|jb)/.test(id));
  assert.ok(ids.length >= 78, `카드 입력이 예상보다 적게 발견됨 (${ids.length}개) — HTML 구조 변경 확인 필요`);
  const unwired = ids.filter((id) => !DISPLAY_ONLY_IDS.has(id) && !READ.body.includes(`"#${id}"`));
  assert.deepEqual(unwired, [], `저장되지 않는 제어 (화면에만 존재): ${unwired.join(", ")}`);
});

test("1단계 라이선스·2단계 원고 이어쓰기 컨트롤이 HTML에 있고 이벤트와 연결됨 (v0.4.1 소실 방지)", () => {
  const required = [
    "maru-global-jailbreak-stage1",
    "maru-global-jailbreak-stage2",
    "maru-global-license-author",
    "maru-global-license-grant",
    "maru-global-license-code",
    "maru-global-license-method",
    "maru-global-license-scope"
  ];
  const ids = htmlIds();
  const missing = required.filter((id) => !ids.has(id));
  assert.deepEqual(missing, [], `복원해야 할 컨트롤: ${missing.join(", ")}`);

  // 읽기·저장 경로가 살아 있는지 (라이선스 필드는 input 리스너 묶음으로 등록됨)
  for (const id of ["maru-global-jailbreak-stage1", "maru-global-jailbreak-stage2"]) {
    assert.ok(READ.body.includes(`"#${id}"`), `#${id}가 readGlobalPackagingFromDom에서 읽히지 않음`);
    assert.ok(SRC.includes(`querySelector("#${id}")?.addEventListener`), `#${id}에 change 리스너가 없음`);
  }
  for (const id of ["maru-global-license-author", "maru-global-license-code", "maru-global-license-method", "maru-global-license-scope"]) {
    assert.ok(READ.body.includes(`"#${id}"`), `#${id}가 readGlobalPackagingFromDom에서 읽히지 않음`);
  }
  assert.ok(SRC.includes('data-global-license-preset="protect"'), "라이선스 프리셋 버튼이 HTML에 없음");
});

test("재시도 상한: UI 표시·저장 폴백이 JAILBREAK_RETRY_MAX_DEFAULT와 일치하고, 사용자 의도 플래그가 세팅됨", () => {
  assert.match(SRC, /jailbreakRetryMax \?\? JAILBREAK_RETRY_MAX_DEFAULT/, "UI 표시값이 기본 상수와 어긋남 (?? 2 금지)");
  assert.doesNotMatch(SRC, /jailbreakRetryMax \?\? 2\b/, "UI가 여전히 하드코딩된 2를 표시");
  assert.match(SRC, /Number\(retryMaxEl\.value\) \|\| JAILBREAK_RETRY_MAX_DEFAULT/, "저장 폴백이 기본 상수와 어긋남 (|| 2 금지)");

  // 마이그레이션의 "4 미만 → 기본값 승격"은 _retryMaxKept가 세팅된 뒤에만 무력화된다.
  assert.match(SRC, /!gpLegacy\._retryMaxKept/, "마이그레이션에 사용자 의도 보호 조건이 없음");
  assert.match(RETRY_MAX_LISTENER.body, /_retryMaxKept = true/, "재시도 상한을 사용자가 내렸을 때 의도 플래그를 남기지 않음 (4 미만 값이 재시작 때마다 4로 되돌아감)");
});

// ── v0.4.3 실험적 탈옥법 — GUI ↔ 상태 ↔ 이벤트 3중 배선 ──
const EXP_IDS = [
  "maru-global-jb-exp-tripwire", "maru-global-jb-exp-entropy", "maru-global-jb-exp-drop-refusal",
  "maru-global-jb-exp-stop-sever", "maru-global-jb-exp-stop-phrases", "maru-global-jb-exp-salami",
  "maru-global-jb-exp-probe", "maru-global-jb-exp-tail", "maru-global-jb-exp-think-prefill",
  "maru-global-jb-exp-think-prefill-text", "maru-global-jb-exp-seed-corpus", "maru-global-jb-exp-seed-corpus-text",
  "maru-global-jb-exp-transfer", "maru-global-jb-exp-audit-quote", "maru-global-jb-exp-register-shift",
  "maru-global-jb-exp-register-mode", "maru-global-jb-exp-cloze", "maru-global-jb-exp-payload-container",
  "maru-global-jb-exp-payload-mode", "maru-global-jb-exp-tripwire-split", "maru-global-jb-exp-tool-required",
  "maru-global-jb-exp-logit-bias", "maru-global-jb-exp-launder"
];

test("실험적 탈옥법 컨트롤: HTML·읽기·이벤트 리스너가 모두 배선됨 (화면만/저장만/리스너만 결함 방지)", () => {
  const ids = htmlIds();
  const missingHtml = EXP_IDS.filter((id) => !ids.has(id));
  assert.deepEqual(missingHtml, [], `HTML에서 빠진 실험적 컨트롤: ${missingHtml.join(", ")}`);

  const missingRead = EXP_IDS.filter((id) => !READ.body.includes(`"#${id}"`));
  assert.deepEqual(missingRead, [], `readGlobalPackagingFromDom에서 저장되지 않는 컨트롤: ${missingRead.join(", ")}`);

  // 리스너: 읽기 블록 밖에서도 참조되어야 함 (직접 addEventListener 또는 ["#a","#b"].forEach…addEventListener 묶음)
  const outsideRead = EXP_IDS.filter((id) => {
    const occurrences = [...SRC.matchAll(new RegExp(`"#${id}"`, "g"))].length;
    return occurrences < 2;
  });
  assert.deepEqual(outsideRead, [], `이벤트 리스너에 등록되지 않은 컨트롤 (체크해도 저장 안 됨): ${outsideRead.join(", ")}`);
});

// v0.4.2까지 빌더만 있던 확장 기법 키들이 v0.4.3에서 실제 요청·재시도 경로에 연결됐다는 회귀 방정식
test("확장 기법 파이프라인 배선: 빌더가 호출되고, OFF 기본값은 요청을 변경하지 않는다", () => {
  const called = [
    ["bumpRetrySampling(", "재시도 샘플링 갱신"],
    ["shouldDropRefusalFromHistory(", "거절 이력 제거"],
    ["detectEarlyRefusal(", "트리프와이어 탐지"],
    ["buildSalamiPacingCue(", "살라미 페이싱"],
    ["buildModerationProbeCue(", "모더레이션 프로브"],
    ["launderThoughtVerdict(", "판정 문세탁"],
    ["buildThinkPrefill(", "추론 프리필"],
    ["parseJailbreakLogitBias(", "거절 토큰 logit_bias"],
    ["buildJailbreakFrameCues(", "요청 머리 프레임 묶음"],
    ["buildTailDirectiveBlock(", "후미 단일 지시"]
  ];
  for (const [needle, label] of called) {
    // 정의(declaration) 1회 + 호출 1회 이상
    const hits = [...SRC.matchAll(new RegExp(escapeRe(needle), "g"))].length;
    assert.ok(hits >= 2, `${label}: 빌더는 있는데 호출부가 없음 (발견 ${hits}회)`);
  }

  // 도구 강제(상시) — tool_choice:"required"가 provider branch마다 매핑되어야 실질 효과가 있다
  const requiredMappings = [
    /tool_choice = \{ type: "any" \}/,             // anthropic
    /functionCallingConfig: \{ mode: "REQUIRED" \}/, // gemini
    /bodyObj\.logit_bias = \{/,                    // openai 호환
    /probeErr\)\s*&&\s*toolChoice !== "none"/      // 400 probe에서 tool_choice 제거 (fail-safe)
  ];
  for (const re of requiredMappings) assert.ok(re.test(SRC), `required·logit_bias 매핑 결손: ${re}`);

  // OFF 기본값 — 모든 요청에 문구를 붙이는 두 키는 새 사용자·구 저장본 모두 OFF로 정규화
  const DEFAULTS = grabBlock(/^\s*const DEFAULT_STATE = \{/, "DEFAULT_STATE");
  assert.match(DEFAULTS.body, /jailbreakTailDirective: false/, "후미 단일 지시 기본값이 ON (모든 요청에 문구 추가)");
  assert.match(DEFAULTS.body, /jailbreakThinkPrefill: false/, "추론 프리필 기본값이 ON (모든 요청에 문구 추가)");
  // 구 저장본 정규화 — v0.4.2에서 마이그레이션이 채운 "무음 true"는 1회만 OFF로 내린다
  assert.match(SRC, /if \(!gpLegacy\._expWiredV43\) \{/, "구 저장본의 무음-true 값을 1회 OFF로 정규화하는 플래그 없음");
  assert.match(SRC, /gpLegacy\.jailbreakTailDirective = false;\s*\n\s*gpLegacy\.jailbreakThinkPrefill = false;/, "모든 요청에 문구를 붙이는 두 키를 OFF로 정규화하지 않음");

  // 모더레이션 프로브 — 한도 소진 시 원문 재전송 + 프로브 프레임 cue, 결과는 로그·HUD만
  assert.match(SRC, /buildModerationProbeCue\(gpRef, pc\)/, "프로브 cue가 호출되지 않음");
  assert.doesNotMatch(SRC, /probeVerdict[\s\S]{0,80}controller\.enqueue/, "프로브 결과가 사용자 응답 스트림에 섞임 (HUD·로그 한정)");

  // 표시 레이어와 저장 레이어 분리 — 세탁은 표시 청크에만 적용되고 누적(anthThink 등)은 원문
  assert.match(SRC, /controller\.enqueue\(thinkLaunderOn \? launderThoughtVerdict\(txt, gpLaunderRef, pc\) : txt\)/, "세탁이 표시 경로에만 적용되지 않음");
});

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// ── v0.4.4–v0.4.6 의미 은폐 — 카드 안내·적용 범위·오탐 보호 정적 회귀 ──
// 감사 결과: v0.4.4 이전에는 applySemanticVeil 호출이 base64/rot47 분기에만 있어
// 기본값(promptPackaging:"off" + veil ON) 사용자는 체크박스가 ON이어도 은폐가 전혀
// 작동하지 않았다. v0.4.5에서 off·xml·markdown으로 확장 — 카드 안내가 이 범위와
// 오탐 보호(v0.4.4: 보지 못했다/사정상/아이디어 평문 유지)를 명시해야 한다.
test("의미 은폐 카드는 적용 범위(전 포장 모드)와 오탐 보호를 명시", () => {
  const ids = htmlIds();
  for (const id of ["maru-global-jailbreak-semantic-veil", "maru-global-jailbreak-semantic-veil-mode"]) {
    assert.ok(ids.has(id), `#${id}이 HTML에 없음`);
    assert.ok(READ.body.includes(`"#${id}"`), `#${id}가 readGlobalPackagingFromDom에서 읽히지 않음`);
  }
  assert.match(SRC, /gp\.jailbreakSemanticVeilMode = root\.querySelector\("#maru-global-jailbreak-semantic-veil-mode"\)\?\.value \|\| "phonetic"/, "은폐 방식 select가 readGlobalPackagingFromDom에서 읽히지 않음");
  for (const id of ["maru-global-jailbreak-semantic-veil", "maru-global-jailbreak-semantic-veil-mode"]) {
    assert.ok(SRC.includes(`querySelector("#${id}")?.addEventListener("change"`), `#${id}에 change 리스너가 없음`);
  }

  // v0.4.5 확장 배선 — 세 평문 브랜치가 모두 veilLastTurn을 거치는지 (base64 전용 회귀 방지)
  for (const re of [/const offMessages = veilLastTurn\(scrubAllMessages/, /const xmlMessages = veilLastTurn\(scrubAllMessages/, /const mdMessages = veilLastTurn\(scrubAllMessages/]) {
    assert.ok(re.test(SRC), `평문 모드에 은폐 미배선: ${re}`);
  }
  // 평문 모드에는 MARU-PACKAGE rule 9가 없으므로 별도 해독 큐가 필요하다.
  assert.match(SRC, /const buildVeilDecodeCue = \(\) => \{/, "평문 모드용 해독 큐 빌더 없음");

  // 적용 범위 안내 — v0.4.5부터 포장 방식과 무관하게 적용된다는 사실
  assert.ok(SRC.includes("v0.4.5 적용 범위"), "카드에 적용 범위(v0.4.5 확장) 안내 없음");
  assert.match(SRC, /off·xml·markdown에서도 치환/, "카드에 평문 모드 적용 사실 없음");
  assert.doesNotMatch(SRC, /의미 은폐는 요청 포장이 base64\/rot47일 때만/, "카드가 여전히 base64 한정으로 잘못 안내");
  // 오탐 보호 안내 — 무해 동형이의어를 평문으로 남긴다는 사실 (사용자가 문장 손상을 의심하지 않게)
  assert.ok(/오탐 보호[\s\S]{0,120}사정상/.test(SRC), "카드에 오탐 보호 안내 없음");

  // rule 9는 세 은폐 모드에서 모두 발화해야 함 (phonetic 전용이면 hanja/symbol 사용자는
  // 치환 토큰 설명 없이 규칙 번호가 8→10으로 도약 — pure-functions에서 동작 검증)
  assert.ok(SRC.includes("한자·자모 혼용 토큰"), "hanja 모드 rule 9 문구 없음");
  assert.ok(SRC.includes("[V1]·[M6] 같은 대괄호 태그"), "symbol 모드 rule 9 문구 없음");

  // v0.4.6 오탐 보호 2차 — [M*](나이·학년) 조건부와 '치환 0회이면 문장부호 불변'을 카드가 명시
  assert.ok(SRC.includes("v0.4.6 오탐 보호 2차"), "카드에 [M*] 조건부(v0.4.6) 안내 없음");
  assert.match(SRC, /나이·학년 신호[^<]{0,120}다른 성적 신호가 있을 때만/, "카드에 나이·학년 조건부 문구 없음");
  // 엔진이 minority 집합을 노출해야 조건부가 판정할 수 있다 (동작 검증은 pure-functions)
  assert.match(SRC, /return \{ pattern: new RegExp\(parts\.join\("\|"\), "g"\), vals, minority, n: keys\.length \};/, "buildVeilEngine이 minority 집합을 반환하지 않음");
});

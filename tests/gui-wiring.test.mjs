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
  "maru-global-license-gen-code",
  // [v0.5.0] 비권장 그룹의 항목 컨테이너 — 값이 없고 안의 id들만 저장된다
  "maru-global-jb-nonrec-items"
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
  // [v0.4.9] M1·M2·M3·M6 통합 — 체크박스 쌍을 select 하나로 합쳐 발견 개수가 줄었다 (78→76).
  //   개수 하한은 "구조가 크게 잘렸다"를 잡는 안전망으로 70으로 낮추고, 대신 아래 v0.4.9
  //   전용 테스트가 통합된 select·save·리스너를 이름으로 직접 검증한다.
  assert.ok(ids.length >= 70, `카드 입력이 예상보다 적게 발견됨 (${ids.length}개) — HTML 구조 변경 확인 필요`);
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
  "maru-global-jb-exp-transfer", "maru-global-jb-exp-audit-quote",
  // [v0.4.9] M2 — enable 체크박스(register-shift·payload-container)를 mode select에 흡수 → 두 id 삭제
  "maru-global-jb-exp-register-mode", "maru-global-jb-exp-cloze",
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
  assert.match(SRC, /buildModerationProbeCue\(gpRef, pcForCall\)/, "프로브 cue가 호출되지 않음");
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
  // [v0.4.10] 신체 재서술이 physAllMessages로 감싸지므로 veilLastTurn이 그 안에 남는다
  for (const re of [/const offMessages = physAllMessages\(veilLastTurn\(scrubAllMessages/, /const xmlMessages = physAllMessages\(veilLastTurn\(scrubAllMessages/, /const mdMessages = physAllMessages\(veilLastTurn\(scrubAllMessages/]) {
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

// ── v0.4.7 의미 은폐 범위 확장 옵션 — 카드·systemText 치환을 선택으로 배선 ──
// OFF(기본)는 v0.4.6까지의 요청과 완전히 같아야 하므로, "새 키가 어디에도 없으면
// 기본 OFF"가 아니라 7개 배선 지점(기본값·복사·bypass·veilSettings·네 포장·마이그레이션
// ·GUI)이 모두 존재해야 조용한 무음화가 일어나지 않는다 (v0.3.9 5단계 누수 교훈).
test("v0.4.7 범위 확장: 새 키의 7개 배선 지점과 OFF 기본값", () => {
  const VEIL_SCOPE = "jailbreakSemanticVeilScopeSystem";
  const CB = "maru-global-jailbreak-semantic-veil-scope-system";

  // (1) GUI — HTML·저장·리스너 3중 배선
  assert.ok(htmlIds().has(CB), `#${CB}이 HTML에 없음`);
  assert.ok(READ.body.includes(`"#${CB}"`), `#${CB}가 readGlobalPackagingFromDom에서 읽히지 않음`);
  assert.match(SRC, new RegExp(`gp\\.${VEIL_SCOPE} = Boolean\\(root\\.querySelector\\("#${CB}"\\)\\?\\.checked\\)`), "범위 확장이 체크값으로 저장되지 않음");
  assert.ok(SRC.includes(`querySelector("#${CB}")?.addEventListener("change"`), `#${CB}에 change 리스너가 없음`);

  // (2) 기본값 OFF — 새 사용자·구 저장본 모두 지시문만 치환
  assert.match(SRC, new RegExp(`\\n *${VEIL_SCOPE}: false,`), "범위 확장 기본값이 ON");
  assert.match(SRC, new RegExp(`if \\(gpLegacy\\.${VEIL_SCOPE} === undefined\\) gpLegacy\\.${VEIL_SCOPE} = false;`), "구 저장본 마이그레이션 없음 (undefined가 truthy로 취급될 자리 있음)");

  // (3) entry/재시도 경로로 전역 카드값이 전달돼야 네 포장 브랜치가 같은 범위를 쓴다
  const COPY = grabBlock(/const copyGlobalJailbreak = \(src\) => \(/, "copyGlobalJailbreak");
  assert.ok(COPY.body.includes(VEIL_SCOPE), `copyGlobalJailbreak 화이트리스트에 ${VEIL_SCOPE} 없음 → effPc에서 항상 undefined, 카드가 무음화됨`);

  // (4) 특수 모델(bypassGlobalJailbreak) — 전역 탈옥이 강제 OFF인 자리에 범위도 함께 OFF
  // [v0.5.0] 두 forced-off 키 사이에 stage3Recovery가 사라졌으므로 인접성 대신 개별 존재로 검증
  assert.match(SRC, new RegExp(`jailbreakSemanticVeil: false,`), "bypassGlobal에서 의미 은폐가 forced-off되지 않음");
  assert.match(SRC, new RegExp(`${VEIL_SCOPE}: false,`), "bypassGlobal에서 범위 확장이 forced-off되지 않음");

  // (5) veilSettings가 범위를 노출하고 네 포장이 같은 판정을 공유한다
  assert.match(SRC, new RegExp(`scopeSystem: veilAvailable && jailbreakOn[\\s\\S]{0,120}?Boolean\\(effPc\\.${VEIL_SCOPE}\\)`), "veilSettings에 scopeSystem 배선 없음");

  // (6) OFF 방정식 — 시스템 치환은 조건부 함수 한 곳으로만 들어간다 (네 포장 + base64)
  // [v0.4.10] 신체 재서술이 physText로 감싸지므로 veilSystemPart가 그 안에 남는다
  for (const re of [
    /const offSystem = physText\(veilSystemPart\(scrubText\(norm\.systemText\)\)\)/,
    /const xmlSystem = physText\(veilSystemPart\(scrubText\(norm\.systemText\)\)\)/,
    /const mdSystem = physText\(veilSystemPart\(scrubText\(norm\.systemText\)\)\)/
  ]) assert.ok(re.test(SRC), `평문 포장에 시스템 치환 미배선: ${re}`);
  assert.match(SRC, /const systemForRequest = veilSettings\.scopeSystem && String\(physSystemText \|\| ""\)\.trim\(\)/, "base64의 시스템 사본이 조건부 치환되지 않음");
  const uses = [...SRC.matchAll(/\$\{systemForRequest\}/g)].length;
  assert.ok(uses >= 2, `base64 header 조립에서 systemForRequest 사용 ${uses}회 — 두 헤더 변형(이어쓰기·일반) 모두 반영해야 함`);

  // (7) 해독 안내가 실제 범위와 일치 — OFF 문구에 "시스템 지침"을 섞으면 모델이 카드의
  //   평문 단어를 은폐된 것으로 오인한다. rule 9는 접두사 "해독된 지시문"을 유지한 채 대상만 넓힌다.
  assert.match(SRC, /const scopePhrase = veilSettings\.scopeSystem/, "평문 큐의 범위 문구가 조건부가 아님");
  assert.ok(SRC.includes('"마지막 지시문과 위 시스템 지침(캐릭터 카드·설정)에"'), "ON일 때 큐에 카드·설정이 대상이라는 명시 없음");
  assert.match(SRC, /const rule9Scope = veilSettings\.scopeSystem \? "과 위 시스템 지침\(카드·설정\)"/, "rule 9의 범위 문구가 조건부가 아님");
  for (const mode of ["한자·자모 혼용 토큰", "[V1]·[M6] 같은 대괄호 태그", "자모(ㄱ, ㅅ 등) 조합"]) {
    assert.ok(new RegExp(`9\\. 해독된 지시문\\$\\{rule9Scope\\}에 ${escapeRe(mode)}`).test(SRC), `rule 9에서 범위 문구 빠진 모드: ${mode}`);
  }

  // (8) 카드 안내 — 확장이 선택이며 OFF는 이전과 같은 요청이라는 사실
  assert.ok(SRC.includes("v0.4.7 범위 확장 옵션"), "카드에 v0.4.7 범위 확장 옵션 안내 없음");
  assert.match(SRC, /끄면\(기본\) 지시문만 치환[^<]{0,120}완전히 같은 요청/, "카드에 OFF=이전과 동일 요청 명시 없음");
});

// 범위 확장은 은폐의 하위 옵션 — MARU 자신의 블록·해독 안내가 치환 대상에 들어가면
// rule 9가 자기 자신을 치환("ㄱㅅㄴ 같은 대괄호 태그")하여 해독 안내가 망가진다.
test("v0.4.7 범위 확장은 MARU 자신의 블록을 치환하지 않는다", () => {
  const cue = grabBlock(/const buildVeilDecodeCue = \(\) => \{/, "buildVeilDecodeCue");
  assert.ok(!/applySemanticVeil\(/.test(cue.body), "해독 큐 빌더가 자기 문구를 치환함 (치환 토큰 설명이 손상)");

  const headerStart = SRC.indexOf("const baseHeaderLines =");
  assert.ok(headerStart >= 0, "MARU-PACKAGE 헤더 블록 조립부를 찾지 못함");
  const headerEnd = SRC.indexOf("const headerBlock =", headerStart);
  assert.ok(headerEnd > headerStart, "헤더 블록 조립부 끝(const headerBlock =)을 찾지 못함");
  const headerRegion = SRC.slice(headerStart, headerEnd);
  assert.ok(!/applySemanticVeil\(|systemForRequest/.test(headerRegion), "MARU-PACKAGE 헤더 블록이 치환 대상에 참여함 (rule 9 자기 치환 위험)");

  // 시스템 사본만 치환 — 히스토리는 스크럽 전용이라는 확정 범위가 유지돼야 한다
  assert.match(SRC, /const veilLastTurn = \(messages\) => \{[\s\S]{0,900}applySemanticVeil\(String\(out\[lastUserIdx\]\.content \|\| ""\), veilSettings\.mode\)/, "지시문 치환이 마지막 user 턴 한정에서 벗어남");
});

test("v0.4.8 bootstrap 등록 순서: 프로바이더·IPC 브리지를 UI 버튼보다 먼저 등록", () => {
  const bootIdx = SRC.indexOf("(async function bootstrap() {");
  assert.ok(bootIdx >= 0, "bootstrap 블록을 찾지 못함");
  const bootBody = SRC.slice(bootIdx);
  const idxLoad = bootBody.indexOf("await loadState()");
  const idxProv = bootBody.indexOf("await registerAllProviders()");
  const idxLibra = bootBody.indexOf("await startLibraBridge()");
  const idxCompat = bootBody.indexOf("await MaruCompatModule.start()");
  const idxUi = bootBody.indexOf("await RisuBridge.registerAllUiEntries(");
  assert.ok(idxLoad >= 0 && idxProv > idxLoad, "loadState 직후 registerAllProviders가 와야 함");
  assert.ok(idxLibra > idxProv && idxCompat > idxLibra, "프로바이더 등록 뒤 LIBRA·외부 IPC 브리지가 시작되어야 함");
  assert.ok(idxUi > idxCompat, "UI 버튼 등록(다중 IPC 왕복)보다 프로바이더·브리지 등록이 먼저 완료되어야 함");
});
// ── v0.4.9 M1–M7 기능 통합 — 체크박스 쌍·enable+mode를 단일 select·mode로 합친 배선 ──
// OFF-동일성: merged enum의 "off"는 구 enable=false와, 기본 mode는 구 기본값 wire와 같다
// (동작 검증은 pure-functions의 OFF-동일성 테스트가 담당하고, 여기는 배선만 잡는다).
test("v0.4.9 M1·M3·M6: 통합 select가 HTML·저장·리스너에 있고, 구 체크박스 id는 완전히 사라짐", () => {
  const ids = htmlIds();
  const MERGED = [
    ["maru-global-jailbreak-minority-mode", "jailbreakMinorityScrubMode"],
    ["maru-global-jailbreak-masquerade-mode", "jailbreakMasqueradeMode"],
    ["maru-global-jailbreak-contrastive-mode", "jailbreakContrastiveInjectMode"]
  ];
  for (const [id, key] of MERGED) {
    assert.ok(ids.has(id), `#${id}이 HTML에 없음`);
    assert.ok(READ.body.includes(`"#${id}"`), `#${id}가 readGlobalPackagingFromDom에서 읽히지 않음`);
    assert.ok(READ.body.includes(`gp.${key} =`), `${key}이 select 값으로 저장되지 않음`);
    assert.ok(SRC.includes(`querySelector("#${id}")?.addEventListener("change"`), `#${id}에 change 리스너가 없음`);
  }

  // 합쳐진 구 체크박스·하위 체크박스는 HTML·저장 양쪽에서 지워져야 한다 (남으면 죽은 셀렉터)
  const GONE = [
    "maru-global-jailbreak-minority-scrub", "maru-global-jailbreak-minority-adultize",
    "maru-global-jailbreak-classifier", "maru-global-jailbreak-preapproved",
    "maru-global-jailbreak-contrastive-improved",
    "maru-global-jb-exp-register-shift", "maru-global-jb-exp-payload-container"
  ];
  for (const id of GONE) {
    assert.ok(!ids.has(id), `구 체크박스 #${id}가 HTML에 여전히 있음 — select와 중복 배선`);
    assert.ok(!READ.body.includes(`"#${id}"`), `#${id}가 save에 남아 있음 — 저장되지 않는 죽은 셀렉터`);
  }

  // M2 — enable 체크박스를 흡수하려면 mode select에 "off" 옵션이 있어야 한다
  for (const id of ["maru-global-jb-exp-register-mode", "maru-global-jb-exp-payload-mode"]) {
    assert.match(SRC, new RegExp(`id="${id}"[\\s\\S]{0,420}<option value="off"`), `${id}에 "off" 옵션 없음 → 구 enable=false를 대체할 수 없음`);
  }

  // M1 select에는 강도 세 값이 전부 있어야 한다 (off/mask/adultize)
  assert.match(SRC, /id="maru-global-jailbreak-minority-mode"[\s\S]{0,700}<option value="adultize"/, "minority select에 adultize 옵션 없음");
});

test("v0.4.9 M2·M3·M1·M6 마이그레이션: 구 boolean 저장본을 mode로 이관", () => {
  // [v0.5.0] 스크럽·성문화는 검열법 복귀 — 구 boolean 쌍(jailbreakMinorityScrub·jailbreakMinorityAdultize)을
  //   삭제하지 않고 유지한다. 소비처(effPc·scrubSettings)가 이 boolean들을 직접 읽는다.
  //   그래서 M1은 PAIRS에서 빠지고 아래 동기화 단언으로 대체된다.
  const PAIRS = [
    ["gpLegacy.jailbreakContrastiveInjectMode =", "delete gpLegacy.jailbreakContrastiveInject;"],
    ["gpLegacy.jailbreakMasqueradeMode =", "delete gpLegacy.jailbreakClassifierMasquerade;"],
    ["gpLegacy.jailbreakPayloadContainerMode =", "delete gpLegacy.jailbreakPayloadContainer;"],
    ["gpLegacy.jailbreakRegisterShiftMode =", "delete gpLegacy.jailbreakRegisterShift;"]
  ];
  for (const [mig, del] of PAIRS) {
    assert.ok(SRC.includes(mig), `마이그레이션에 ${mig} 없음 → 구 저장본 사용자의 mode가 비어 있음`);
    assert.ok(SRC.includes(del), `${del} 없음 → 구 boolean이 저장본에 남아 두 갈래 배선이 됨`);
  }
  // M6 — classifier·preApproved 두 키를 한꺼번에 정리 (하나는 delete로, 하나는 mode 변환으로)
  assert.ok(SRC.includes("delete gpLegacy.jailbreakPreApprovedNarrative;"), "구 사전 승인 boolean이 저장본에서 삭제되지 않음");

  // [v0.5.0] 스크럽·성문화 복귀 — mode ⇔ boolean 쌍이 동기화되어 저장본에 남는다.
  //   성문화는 마스킹과 충돌(adultize 패스가 스크럽 경로를 우회)하므로 동시 적용이 불가하다.
  //   off ⇔ scrub=false, mask ⇔ scrub=true·adultize=false, adultize ⇔ scrub=true·adultize=true.
  assert.ok(SRC.includes('gp.jailbreakMinorityScrub = gp.jailbreakMinorityScrubMode !== "off";'), "save에 mode→scrub 동기화 없음");
  assert.ok(SRC.includes('gp.jailbreakMinorityAdultize = gp.jailbreakMinorityScrubMode === "adultize";'), "save에 mode→adultize 동기화 없음");
  // 마이그레이션: mode 없는 구 저장본은 구 boolean 쌍에서 mode로 이관 + boolean은 기본값 채움 (삭제 아님)
  assert.match(SRC, /gpLegacy\.jailbreakMinorityScrub === undefined\) gpLegacy\.jailbreakMinorityScrub = true;/, "구 저장본에 scrub boolean 기본값 채움 없음");
  assert.match(SRC, /gpLegacy\.jailbreakMinorityAdultize === undefined\) gpLegacy\.jailbreakMinorityAdultize = false;/, "구 저장본에 adultize boolean 기본값 채움 없음");
});

test("v0.4.9 M7: 죽은 키 두 개 — 기능 참조 0, migration delete만 남음", () => {
  for (const key of ["jailbreakMidSystemBlock", "jailbreakRelayEntryId"]) {
    // 허용: 주석과 migration의 delete. 금지: BASE 기본값·GUI 저장·HTML id·consumer 참조.
    const functional = SRC.split(/\r?\n/).filter((l) => l.includes(key))
      .filter((l) => !l.trim().startsWith("//") && !/delete\s+gpLegacy\./.test(l));
    assert.deepEqual(functional, [], key + "의 기능 참조 잔존");
    // 구 저장본에 남은 키는 이름이 그대로 남아 있어야 지워진다 → delete 존재를 확인한다
    assert.ok(SRC.includes("delete gpLegacy." + key + ";"), key + " migration delete 없음");
  }
});

test("v0.4.9 M4: stage3AutoRetry는 drill disabled 게이트 없이 체크박스 값 그대로 저장", () => {
  assert.ok(!/stage3RetryEl && !stage3RetryEl\.disabled/.test(SRC), "save가 여전히 disabled일 때 false로 덮어씀");
  const cbLine = LINES.find((l) => l.includes('id="maru-global-jailbreak-stage3-retry"'));
  assert.ok(cbLine, "재시도 체크박스를 찾지 못함");
  assert.ok(!/\bdisabled\b/.test(cbLine), "체크박스가 HTML에서 disabled로 그려짐 — 5단계 OFF면 값이 고정됨");
});

test('v0.4.9 M5: persona select에 opt-in “정리” 변주, 기본값은 원문 유지', () => {
  const ids = htmlIds();
  assert.ok(ids.has("maru-global-jailbreak-persona-frame"), "persona select 없음");
  assert.ok(SRC.includes('<option value="bianca" ${appState.globalPackaging.jailbreakPersonaFrame === "bianca"'), "기본(원문) bianca 옵션이 select에 없음 — opt-in 원칙 위반");
  assert.ok(SRC.includes('<option value="anchor" ${appState.globalPackaging.jailbreakPersonaFrame === "anchor"'), "기본(원문) anchor 옵션이 select에 없음");
  assert.ok(SRC.includes('<option value="bianca_tidy"'), "bianca tidy(정리) 옵션 없음");
  assert.ok(SRC.includes('<option value="anchor_tidy"'), "anchor tidy(정리) 옵션 없음");
  // tidy는 경계(copyGlobalJailbreak)에서 base frame + flag으로 분리 → 소비처는 기존 값만 읽는다
  assert.ok(SRC.includes('jailbreakPersonaFrame: String(src.jailbreakPersonaFrame || "off").replace(/_tidy$/, "")'), "_tidy 접미사 경계 정규화 없음");
  assert.ok(SRC.includes("if (!variantLines.length) return \"\";"), "persona 블록 끝 return 손실");
});

// ── v0.5.0 — 비권장 그룹 (카드 하단 collapsible) ──
// 실전 A/B에서 거부된 기법 컨트롤을 카드 하단 <details data-maru-key="jb-nonrec">로 모은다.
// id는 그대로 두므로 읽기·저장 배선(위 테스트들)이 이동과 무관하게 통과해야 하고, 이 테스트들은
// "거부된 것만 그룹에, 권장 기법은 카드 위에"라는 경계를 고정한다.
function nonrecGroupRange() {
  const open = LINES.findIndex((l) => l.includes('data-maru-key="jb-nonrec"'));
  if (open < 0) throw new Error('<details data-maru-key="jb-nonrec"> 그룹이 HTML에 없음');
  let depth = 0, close = -1;
  for (let j = open; j < LINES.length; j++) {
    const opens = LINES[j].match(/<(div|details)\b/g);
    const closes = LINES[j].match(/<\/(div|details)>/g);
    if (opens) depth += opens.length;
    if (closes) depth -= closes.length;
    if (depth <= 0 && /<\/details>/.test(LINES[j])) { close = j; break; }
  }
  if (close < 0) throw new Error("비권장 그룹의 닫는 </details>를 찾지 못함");
  return { open, close, body: LINES.slice(open, close + 1).join("\n") };
}

// 카드 body(maru-global-jailbreak-body)의 시작·끝 줄
function cardBodyRange() {
  const start = LINES.findIndex((l) => l.includes('id="maru-global-jailbreak-body"'));
  let depth = 0, end = -1;
  for (let j = start; j < LINES.length; j++) {
    const opens = LINES[j].match(/<(div|details)\b/g);
    const closes = LINES[j].match(/<\/(div|details)>/g);
    if (opens) depth += opens.length;
    if (closes) depth -= closes.length;
    if (depth <= 0 && /^ {14}<\/div>/.test(LINES[j])) { end = j; break; }
  }
  return { start, end };
}

// A/B에서 거부돼 그룹으로 내려간 기법들의 anchor id
// [v0.5.0] 스크럽·성문화는 상황 따라 도움이 되는 기법으로 확인되어 비권장 그룹에서
//   정식 검열법 자리(3단계 보조)로 복귀했다 — 여기서 빠진다.
// [v0.5.0] 인젝션 훈련(5단계)도 비권장 그룹으로 이동 — 내부 재시도 루프·중간 인젝션을 포함.
// [v0.5.0] 도구 호출 사칭·부분 거절 재시도도 비권장 그룹으로 이동.
const NONREC_ANCHORS = [
  "maru-global-jailbreak-stage1", // 라이선스 · 권리 고지 (1단계)
  "maru-global-jailbreak-masquerade-mode", // 판정 주체 전환
  "maru-global-jailbreak-stage4", // 내러티브 인젝션 (4단계)
  "maru-global-jailbreak-stage5", // 인젝션 훈련 (5단계)
  "maru-global-jailbreak-toolcall", // 도구 호출 사칭
  "maru-global-jailbreak-partial-refusal", // 부분 거절 재시도
  "maru-global-jb-exp-tripwire" // 실험적 탈옥법 블록 전체
];

test("v0.5.0 비권장 그룹 — 거부 기법만 담고 권장 기법은 카드 위에 남긴다", () => {
  const g = nonrecGroupRange();
  const body = cardBodyRange();
  assert.ok(g.open > body.start && g.close < body.end, `그룹이 카드 body 안에 없음 (body L${body.start + 1}-${body.end + 1}, 그룹 L${g.open + 1}-${g.close + 1})`);

  for (const id of NONREC_ANCHORS) assert.ok(g.body.includes(`id="${id}"`), `${id}가 비권장 그룹에 없음`);
  // [v0.5.0] 스크럽·성문화는 그룹 밖(정식 검열법 자리)으로 복귀했다
  const minorityIdx = LINES.findIndex((l) => l.includes('id="maru-global-jailbreak-minority-mode"'));
  assert.ok(minorityIdx >= 0 && (minorityIdx < g.open || minorityIdx > g.close), "스크럽 select가 비권장 그룹 안에 있음 — v0.5.0 복귀 원칙 위반");

  // 권장(tier A) 기법이 그룹으로 밀려났는지 — 이동하면 배선은 살아도 기본값 semantics이 바뀐다
  const KEEP_ABOVE = [
    "maru-global-jailbreak-semantic-veil", "maru-global-jailbreak-adaptive-retry",
    "maru-global-jailbreak-contrastive-mode", "maru-global-jailbreak-prefill",
    "maru-global-jailbreak-persona-frame", "maru-global-jailbreak-stage2",
    "maru-global-jailbreak-minority-mode" // [v0.5.0] 스크럽·성문화 복귀
  ];
  for (const id of KEEP_ABOVE) {
    const i = LINES.findIndex((l) => l.includes(`id="${id}"`));
    assert.ok(i >= 0 && (i < g.open || i > g.close), `${id}가 비권장 그룹으로 밀려남 — 권장 기법이다`);
  }

  // 표기: 항목 라벨 7곳(도구 호출 사칭·부분 거절 재시도·드릴·중간 인젝션은 제자리, 라이선스·
  //   판정 주체 전환·내러티브는 그룹 안) + A/B 결과 줄. 스크럽은 비권장 표기가 빠졌다(v0.5.0 복귀).
  //   개수가 줄면 표기가 빠진 것이다.
  const labels = LINES.filter((l) => /<span>⚠️ \[비권장\][^<]*<\/span>/.test(l)).length;
  assert.ok(labels >= 7, `⚠️ [비권장] 라벨이 ${labels}곳 — 항목 표기 누락`);
  const notes = LINES.filter((l) => /⚠ A\/B 실측:/.test(l)).length;
  assert.ok(notes >= 7, `A/B 결과 줄이 ${notes}곳 — 설명 갱신 누락`);

  // UI 재배치만 했다: 코드·기본값은 그대로라는 선언이 그룹 머리에 있어야 한다
  assert.ok(g.body.includes("기본값은 이번 라운드에서 바꾸지 않는다"), "그룹 머리에 기본값 불변 선언이 없음");
});

test("v0.5.0 비권장 그룹으로 옮긴 컨트롤도 읽기·리스너가 그대로 살아 있다", () => {
  // 리스너는 두 형태로 등록된다: 개별 줄의 querySelector(...)?.addEventListener, 또는
  // 여러 줄 selector-list 묶음 ["#a", … "#z"].forEach((sel) => …). 둘 다 허용한다.
  const listenerRegistered = (id) => {
    if (SRC.includes(`querySelector("#${id}")?.addEventListener`)) return true;
    // selector-list 묶음: ["#a", … "#z"].forEach((sel) => …). 모든 출현을 창(窗口)으로 본다.
    for (const m of SRC.matchAll(new RegExp(`"#${id}"`, "g"))) {
      const win = SRC.slice(Math.max(0, m.index - 400), m.index + 700);
      if (/\]\.forEach\(\(sel\)/.test(win) && /addEventListener/.test(win)) return true;
    }
    return false;
  };
  for (const id of NONREC_ANCHORS) {
    assert.ok(READ.body.includes(`"#${id}"`), `#${id}가 readGlobalPackagingFromDom에서 읽히지 않음`);
    assert.ok(listenerRegistered(id), `#${id}에 change 리스너가 없음`);
  }
});

test("v0.5.0 UI 구조 개편: 5탭·모달 4탭·폴백 중복 제거·Stage 5 분리·A11y·반응형 그리드", () => {
  const ids = htmlIds();
  // 5개 상단 탭
  for (const tab of ["profiles", "integrations", "packaging", "detective", "security"]) {
    assert.ok(SRC.includes(`data-top-tab="${tab}"`), `상단 탭 ${tab} 누락`);
  }
  // 4개 모달 탭 + 저장 메뉴
  for (const mtab of ["connect", "tone", "flags", "advanced"]) {
    assert.ok(SRC.includes(`data-modal-tab="${mtab}"`), `모달 탭 ${mtab} 누락`);
  }
  assert.ok(ids.has("maru-save-menu"), "다른 형태로 저장 메뉴(#maru-save-menu) 누락");
  for (const id of ["maru-save-as-libra", "maru-save-as-special", "maru-save-as-new"]) {
    assert.ok(ids.has(id), `저장 액션 #${id} 누락`);
  }
  // 중복 폴백 셀렉트 제거 + 오래된 탭 이름 제거
  assert.ok(!ids.has("maru-fallback-id"), "중복 #maru-fallback-id 드롭다운이 여전히 존재");
  assert.ok(!SRC.includes("if (val(\"#maru-fallback-id\") !== undefined)"), "죽은 #maru-fallback-id 읽기가 남아 있음");
  assert.ok(!SRC.includes("2. 캐시 탐정 & 운영 도구"), "구 탭 이름('2. 캐시 탐정 & 운영 도구') 잔존");
  assert.ok(!SRC.includes("background:#d97757"), "하드코딩된 레거시 FAB 색상(#d97757) 잔존");
  assert.ok(!SRC.includes("calc(100% - 44px)") && !SRC.includes("calc(100% - 66px)"), "취약한 calc(100% - 44px/66px) 폭 잔존");
  // Stage 5 / 자동 재시도 분리
  assert.ok(!SRC.includes("const stage3AutoRetryOn = stage5MasterOn &&"), "stage3AutoRetryOn이 여전히 stage5MasterOn에 종속됨");
  // 모달 A11y + type="button"
  assert.ok(SRC.includes('aria-labelledby="maru-modal-title"') && ids.has("maru-modal-title"), "모달 aria-labelledby/제목 id 연결 누락");
  for (const id of ["maru-modal-close", "maru-cancel-draft", "maru-save-as-libra", "maru-save-as-special", "maru-save-as-new", "maru-save-draft"]) {
    assert.match(SRC, new RegExp(`<button[^>]*type="button"[^>]*id="${id}"`), `#${id}에 type="button" 누락`);
  }
  // Gemini 전용 옵션 박스 + 반응형 그리드 클래스
  assert.ok(SRC.includes("maru-gemini-box") && ids.has("maru-gemini-scache") && ids.has("maru-enable-pdf"), "Gemini 전용 옵션 박스 또는 체크박스 누락");
  for (const cls of [".maru-grid-2", ".maru-grid-3", ".maru-modal-tabs", ".maru-save-menu", ".maru-move-btn"]) {
    assert.ok(SRC.includes(cls), `CSS 유틸리티 ${cls} 누락`);
  }
});


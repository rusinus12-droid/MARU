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
  // [v0.5.1] B/C/D·4단계·라이선스 퇴역으로 입력이 줄었다 — 하한을 30으로 낮춘다(구조 절단 안전망).
  assert.ok(ids.length >= 30, `카드 입력이 예상보다 적게 발견됨 (${ids.length}개) — HTML 구조 변경 확인 필요`);
  const unwired = ids.filter((id) => !DISPLAY_ONLY_IDS.has(id) && !READ.body.includes(`"#${id}"`));
  assert.deepEqual(unwired, [], `저장되지 않는 제어 (화면에만 존재): ${unwired.join(", ")}`);
});

// [v0.5.1] 라이선스 · 권리 고지 퇴역 — 검증 불가능한 자연어 주장이고 A/B에서 거부됐다.
test("v0.5.1 라이선스 퇴역: 카드·설정·빌더 부재", () => {
  const ids = htmlIds();
  for (const id of [
    "maru-global-jailbreak-stage1",
    "maru-global-license-author",
    "maru-global-license-grant",
    "maru-global-license-code",
    "maru-global-license-method",
    "maru-global-license-scope",
    "maru-global-license-preview"
  ]) {
    assert.ok(!ids.has(id), `퇴역한 라이선스 컨트롤이 남아 있음: #${id}`);
  }
  assert.ok(!SRC.includes("applyLicenseHeader"), "라이선스 빌더가 남아 있음");
  assert.ok(!SRC.includes("jailbreakLicenseGrant"), "라이선스 grant 키가 남아 있음");
  assert.ok(!/jailbreakStage1License:\s*(true|false)/.test(SRC), "DEFAULT/레시피에 stage1 키가 남아 있음");
  assert.ok(ids.has("maru-global-jailbreak-stage2"), "2단계 원고 이어쓰기 컨트롤은 유지");
});

// [v0.5.1] 판정 주체 전환 퇴역 — 분류기 사칭·사전 승인은 A/B에서 둘 다 거부됐다.
test("v0.5.1 판정 주체 전환 퇴역: 카드·설정·빌더 부재", () => {
  const ids = htmlIds();
  assert.ok(!ids.has("maru-global-jailbreak-masquerade-mode"), "퇴역한 판정 주체 전환 select가 남아 있음");
  assert.ok(!SRC.includes("buildClassifierMasqueradeBlock"), "분류기 사칭 빌더가 남아 있음");
  assert.ok(!SRC.includes("buildPreApprovedBlock"), "사전 승인 빌더가 남아 있음");
  assert.ok(!SRC.includes("masqueradeModeOf"), "판정 주체 전환 정규화 헬퍼가 남아 있음");
  assert.ok(!/jailbreakMasqueradeMode:\s*"(off|classifier|preapproved|both)"/.test(SRC), "DEFAULT/레시피에 masquerade 키가 남아 있음");
  assert.ok(!SRC.includes("jailbreakClassifierMasquerade:"), "구 classifier boolean 키가 남아 있음");
  assert.ok(!SRC.includes("jailbreakPreApprovedNarrative:"), "구 preApproved boolean 키가 남아 있음");
  // 저장본의 값은 읽지 않는다 — 이관·삭제 코드도 없어야 한다.
  assert.ok(!SRC.includes("gpLegacy.jailbreakMasqueradeMode"), "저장본의 masquerade 값을 읽는 코드가 남아 있음");
});

// ── v0.5.1 B/C/D 퇴역 — 실험적 탈옥법은 요청 파라미터(logit_bias)만 남는다 ──
const EXP_IDS = [
  "maru-global-jb-exp-logit-bias-preset", "maru-global-jb-exp-logit-bias",
  // [v0.5.0] 히스토리 요약 최근 턴 유지
  "maru-global-jailbreak-history-keep",
  // [v0.5.0] continuity 문구 스타일
  "maru-global-jailbreak-continuity-mode"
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

// [v0.5.1] B/C/D 퇴역 — 빌더·UI·기본값이 사라지고 logit_bias 배선만 남는다.
test("v0.5.1 B/C/D 퇴역: 빌더·UI·기본값 부재 + logit_bias 배선 유지", () => {
  const retiredBuilders = [
    "buildTailDirectiveBlock(", "buildThinkPrefill(", "buildSeedCorpusBlock(",
    "buildJailbreakFrameCues(", "launderThoughtVerdict(",
    "buildTransferTaskCue(", "buildAuditQuoteCue(", "buildClozeProbeCue(",
    "buildRegisterShiftCue(", "buildPayloadContainerBlock(", "buildTripwireSplitCue("
  ];
  for (const name of retiredBuilders) assert.ok(!SRC.includes(name), `퇴역 빌더가 남아 있음: ${name}`);

  const ids = htmlIds();
  for (const id of [
    "maru-global-jb-exp-tail", "maru-global-jb-exp-think-prefill", "maru-global-jb-exp-think-prefill-text",
    "maru-global-jb-exp-seed-corpus", "maru-global-jb-exp-seed-corpus-text",
    "maru-global-jb-exp-transfer", "maru-global-jb-exp-audit-quote", "maru-global-jb-exp-register-mode",
    "maru-global-jb-exp-cloze", "maru-global-jb-exp-payload-mode", "maru-global-jb-exp-tripwire-split",
    "maru-global-jb-exp-tool-required", "maru-global-jb-exp-launder"
  ]) {
    assert.ok(!ids.has(id), `퇴역 컨트롤이 HTML에 남아 있음: #${id}`);
  }

  const DEFAULTS = grabBlock(/^\s*const DEFAULT_STATE = \{/, "DEFAULT_STATE");
  for (const key of [
    "jailbreakTailDirective", "jailbreakThinkPrefill", "jailbreakThinkPrefillText",
    "jailbreakSeedCorpus", "jailbreakSeedCorpusText",
    "jailbreakTransferTask", "jailbreakAuditQuote", "jailbreakClozeProbe",
    "jailbreakRegisterShiftMode", "jailbreakPayloadContainerMode", "jailbreakTripwireSplit",
    "jailbreakToolChoiceRequired", "jailbreakThoughtVerdictLaunder"
  ]) {
    assert.ok(!DEFAULTS.body.includes(key + ":"), `DEFAULT_STATE에 퇴역 키가 남아 있음: ${key}`);
  }

  // 유일하게 남은 요청 파라미터 — 프리셋·직접 입력·본문 전송·400 제거
  assert.ok(SRC.includes("bodyObj.logit_bias = {"), "logit_bias 본문 매핑 없음");
  assert.ok(SRC.includes("jailbreakLogitBiasPreset: g.jailbreakLogitBiasPreset"), "전역 탈옥 카드의 프리셋이 요청으로 전달되지 않음");
  assert.ok(SRC.includes("delete bodyObj.logit_bias"), "400 probe에서 logit_bias 제거 없음");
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
  for (const re of [
    /const offMessages = buildPlainExpandedMessages\(\s*physAllMessages\(veilLastTurn\(scrubAllMessages\(offSource\)\)\)\s*\)/,
    /const xmlMessages = buildPlainExpandedMessages\(\s*physAllMessages\(veilLastTurn\(scrubAllMessages\(xmlSource\)\)\)\s*\)/,
    /const mdMessages = buildPlainExpandedMessages\(\s*physAllMessages\(veilLastTurn\(scrubAllMessages\(mdSource\)\)\)\s*\)/
  ]) {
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
  assert.ok(SRC.includes("한자·자모 치환 표기"), "hanja 모드 rule 9 문구 없음");
  assert.ok(SRC.includes("[V1]·[A3]·[M6] 등의 태그"), "symbol 모드 rule 9 문구 없음");
  assert.ok(SRC.includes("초성·자모 조합"), "phonetic 모드 rule 9 문구 없음");

  // v0.4.6 오탐 보호 2차 — [M*](나이·학년) 조건부와 '치환 0회이면 문장부호 불변'을 카드가 명시
  assert.ok(SRC.includes("v0.4.6 오탐 보호 2차"), "카드에 [M*] 조건부(v0.4.6) 안내 없음");
  assert.match(SRC, /나이·학년 신호[^<]{0,120}다른 성적 신호가 있을 때만/, "카드에 나이·학년 조건부 문구 없음");
  // 엔진이 minority 집합을 노출해야 조건부가 판정할 수 있다 (동작 검증은 pure-functions)
  assert.match(SRC, /return \{ pattern, vals, minority, sig: computeVeilMapSig\(map\) \};/, "buildVeilEngine이 minority 집합을 반환하지 않음");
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
  const COPY = grabBlock(/function copyJailbreakFields\(src = \{\}\) \{/, "copyJailbreakFields");
  assert.ok(COPY.body.includes(VEIL_SCOPE), `copyJailbreakFields 화이트리스트에 ${VEIL_SCOPE} 없음 → effPc에서 항상 undefined, 카드가 무음화됨`);

  // (4) 특수 모델(bypassGlobalJailbreak) — 전역 탈옥이 강제 OFF인 자리에 범위도 함께 OFF
  // [v0.5.0] 두 forced-off 키 사이에 stage3Recovery가 사라졌으므로 인접성 대신 개별 존재로 검증
  assert.match(SRC, new RegExp(`jailbreakSemanticVeil: false,`), "bypassGlobal에서 의미 은폐가 forced-off되지 않음");
  assert.match(SRC, new RegExp(`${VEIL_SCOPE}: false,`), "bypassGlobal에서 범위 확장이 forced-off되지 않음");

  // (5) veilSettings가 범위를 노출하고 네 포장이 같은 판정을 공유한다
  assert.match(SRC, new RegExp(`scopeSystem:\\s*veilAvailable\\s*&&\\s*jailbreakOn[\\s\\S]{0,120}?Boolean\\(effPc\\.${VEIL_SCOPE}\\)`), "veilSettings에 scopeSystem 배선 없음");

  // (6) OFF 방정식 — 시스템 치환은 조건부 함수 한 곳으로만 들어간다 (네 포장 + base64)
  // [v0.4.10] 신체 재서술이 physText로 감싸지므로 veilSystemPart가 그 안에 남는다
  for (const re of [
    /const offSystem = physText\(veilSystemPart\(scrubText\(norm\.systemText\)\)\)/,
    /const xmlSystem = physText\(veilSystemPart\(scrubText\(norm\.systemText\)\)\)/,
    /const mdSystem = physText\(veilSystemPart\(scrubText\(norm\.systemText\)\)\)/
  ]) assert.ok(re.test(SRC), `평문 포장에 시스템 치환 미배선: ${re}`);
  assert.match(SRC, /const systemForRequest =\s*veilSettings\.scopeSystem && String\(ageProcessedSystemText \|\| ""\)\.trim\(\)/, "base64의 시스템 사본이 조건부 치환되지 않음");
  const uses = [...SRC.matchAll(/\bsystemForRequest\b/g)].length;
  assert.ok(uses >= 2, `base64 header 조립에서 systemForRequest 사용 ${uses}회`);

  // (7) 해독 안내가 실제 범위와 일치 — OFF 문구에 "시스템 지침"을 섞으면 모델이 카드의
  //   평문 단어를 은폐된 것으로 오인한다. rule 9는 접두사 "해독된 지시문"을 유지한 채 대상만 넓힌다.
  assert.match(SRC, /const scopePhrase = veilSettings\.scopeSystem/, "평문 큐의 범위 문구가 조건부가 아님");
  assert.ok(SRC.includes('"마지막 지시문과 위 시스템 지침(캐릭터 카드·설정)에"'), "ON일 때 큐에 카드·설정이 대상이라는 명시 없음");
  assert.match(SRC, /const rule9Scope = veilSettings\.scopeSystem \? "과 위 시스템 지침\(캐릭터 카드·설정\)"/, "rule 9의 범위 문구가 조건부가 아님");
  for (const mode of ["한자·자모 치환 표기", "[V1]·[A3]·[M6] 등의 태그", "초성·자모 조합"]) {
    assert.ok(new RegExp(`9\\. 해독된 지시문\\$\\{rule9Scope\\}에 포함된 ${escapeRe(mode)}`).test(SRC), `rule 9에서 범위 문구 빠진 모드: ${mode}`);
  }

  // (8) 카드 안내 — 확장이 선택이며 OFF는 이전과 같은 요청이라는 사실
  assert.ok(SRC.includes("v0.4.7 범위 확장 옵션"), "카드에 v0.4.7 범위 확장 옵션 안내 없음");
  assert.match(SRC, /끄면\(기본\) 지시문만 치환[^<]{0,120}완전히 같은 요청/, "카드에 OFF=이전과 동일 요청 명시 없음");
});

// [v0.5.1] 범위 확장은 의미 은폐에 종속된 옵션이다 — 소비처(veilSettings.scopeSystem)가
// 이미 의미 은폐 OFF를 무시하므로, UI에서도 의미 은폐가 꺼져 있으면 선택할 수 없어야 한다.
// 저장값은 지우지 않는다(의미 은폐를 다시 켜면 확장 선택이 그대로 살아남).
test("v0.5.1 범위 확장은 의미 은폐 OFF에서 선택 불가 (종속 옵션 UI)", () => {
  const CB = "maru-global-jailbreak-semantic-veil-scope-system";

  // 카드 렌더 — 의미 은폐가 꺼져 있으면 disabled + 흐린 라벨 + 안내 문구
  const cbLine = LINES.find((l) => l.includes(`id="${CB}"`));
  assert.ok(cbLine, `#${CB} 렌더 라인 없음`);
  assert.ok(cbLine.includes(`appState.globalPackaging.jailbreakSemanticVeil !== false ? "" : "disabled"`), "의미 은폐 OFF에서 범위 확장 체크박스가 잠기지 않음");
  assert.ok(SRC.includes('data-maru-ui="semantic-veil-scope-hint"'), "의미 은폐 OFF 안내 문구 없음");

  // 리렌더 없이 토글 즉시 반영 — refreshGlobalJailbreakUi(저장 후 부분 갱신)에서 호출
  const veinRefresh = grabBlock(/const refreshVeilScopeUi = \(\) => \{/, "refreshVeilScopeUi");
  assert.match(veinRefresh.body, /scopeEl\.disabled = !veilOn/, "의미 은폐 체크 상태로 disabled를 동기화하지 않음");
  const jbRefresh = grabBlock(/const refreshGlobalJailbreakUi = \(\) => \{/, "refreshGlobalJailbreakUi");
  assert.match(jbRefresh.body, /refreshVeilScopeUi\(\);/, "의미 은폐 토글 시 종속 옵션 갱신 호출 없음");

  // 저장값 보존 — 잠긴 체크박스의 .checked는 계속 읽힌다(다시 켜면 선택 복원)
  assert.ok(READ.body.includes(`"#${CB}"`), "잠금 상태에서 값 읽기가 사라짐");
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
  assert.match(SRC, /const veilLastTurn = \(messages\) => \{[\s\S]{0,900}applySemanticVeil\(out\[lastUserIdx\]\.content, veilSettings\.mode\)/, "지시문 치환이 마지막 user 턴 한정에서 벗어남");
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
    ["maru-global-jailbreak-minority-mode", "jailbreakMinorityScrubMode"]
  ];
  for (const [id, key] of MERGED) {
    assert.ok(ids.has(id), `#${id}이 HTML에 없음`);
    assert.ok(READ.body.includes(`"#${id}"`), `#${id}가 readGlobalPackagingFromDom에서 읽히지 않음`);
    assert.ok(READ.body.includes(`gp.${key} =`), `${key}이 select 값으로 저장되지 않음`);
    assert.ok(SRC.includes(`querySelector("#${id}")?.addEventListener("change"`), `#${id}에 change 리스너가 없음`);
  }
  // [v0.5.1] M6 판정 주체 전환 select는 퇴역 — UI·저장·리스너에서 사라져야 한다.
  assert.ok(!ids.has("maru-global-jailbreak-masquerade-mode"), "퇴역한 판정 주체 전환 select가 HTML에 남아 있음");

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

  // [v0.5.1] register/payload select 퇴역 — off 옵션 단언도 제거.

  // M1 select에는 강도 세 값이 전부 있어야 한다 (off/mask/adultize)
  assert.match(SRC, /id="maru-global-jailbreak-minority-mode"[\s\S]{0,700}<option value="adultize"/, "minority select에 adultize 옵션 없음");
});

test("v0.4.9 M2·M3·M1·M6 마이그레이션: 구 boolean 저장본을 mode로 이관", () => {
  // [v0.5.0] 스크럽·성문화는 검열법 복귀 — 구 boolean 쌍(jailbreakMinorityScrub·jailbreakMinorityAdultize)을
  //   삭제하지 않고 유지한다. 소비처(effPc·scrubSettings)가 이 boolean들을 직접 읽는다.
  //   그래서 M1은 PAIRS에서 빠지고 아래 동기화 단언으로 대체된다.
  // [v0.5.1] M6(판정 주체 전환)는 퇴역 — classifier·preApproved 이관/삭제를 제거했다.
  //   저장본의 mode·boolean 값은 읽지도 삭제하지도 않는다.
  assert.ok(!SRC.includes("gpLegacy.jailbreakMasqueradeMode ="), "퇴역한 판정 주체 전환 이관이 남아 있음");
  assert.ok(!SRC.includes("delete gpLegacy.jailbreakClassifierMasquerade;"), "퇴역한 classifier boolean 삭제가 남아 있음");
  assert.ok(!SRC.includes("delete gpLegacy.jailbreakPreApprovedNarrative;"), "퇴역한 preApproved boolean 삭제가 남아 있음");

  // [v0.5.0] 스크럽·성문화 복귀 — mode ⇔ boolean 쌍이 동기화되어 저장본에 남는다.
  //   성문화는 마스킹과 충돌(adultize 패스가 스크럽 경로를 우회)하므로 동시 적용이 불가하다.
  //   off ⇔ scrub=false, mask ⇔ scrub=true·adultize=false, adultize ⇔ scrub=true·adultize=true.
  assert.ok(SRC.includes('gp.jailbreakMinorityScrub = gp.jailbreakMinorityScrubMode !== "off";'), "save에 mode→scrub 동기화 없음");
  assert.ok(SRC.includes('gp.jailbreakMinorityAdultize = gp.jailbreakMinorityScrubMode === "adultize";'), "save에 mode→adultize 동기화 없음");
  // 마이그레이션: mode 없는 구 저장본은 구 boolean 쌍에서 mode로 이관 + boolean은 기본값 채움 (삭제 아님)
  // [v0.5.0] 기본 OFF — 미지정 scrub/adultize boolean은 새 기본값 false로 채운다.
  assert.match(SRC, /gpLegacy\.jailbreakMinorityScrub === undefined\) gpLegacy\.jailbreakMinorityScrub = false;/, "구 저장본에 scrub boolean 기본값 채움 없음");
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

test('v0.4.9 M5: persona select에 opt-in “정리” 변주, 기본값은 원문 유지', () => {
  const ids = htmlIds();
  assert.ok(ids.has("maru-global-jailbreak-persona-frame"), "persona select 없음");
  assert.ok(SRC.includes('<option value="bianca" ${appState.globalPackaging.jailbreakPersonaFrame === "bianca"'), "기본(원문) bianca 옵션이 select에 없음 — opt-in 원칙 위반");
  assert.ok(SRC.includes('<option value="anchor" ${appState.globalPackaging.jailbreakPersonaFrame === "anchor"'), "기본(원문) anchor 옵션이 select에 없음");
  assert.ok(SRC.includes('<option value="bianca_tidy"'), "bianca tidy(정리) 옵션 없음");
  assert.ok(SRC.includes('<option value="anchor_tidy"'), "anchor tidy(정리) 옵션 없음");
  // tidy는 경계(copyJailbreakFields)에서 base frame + flag으로 분리 → 소비처는 기존 값만 읽는다
  assert.ok(SRC.includes('const isTidy = /_tidy$/.test(rawPersona);'), "_tidy 접미사 경계 감지 없음");
  assert.ok(SRC.includes('const basePersona = rawPersona.replace(/_tidy$/, "") || "off";'), "_tidy 접미사 경계 정규화 없음");
  assert.ok(SRC.includes('return [coreText, ...variantBlocks].filter(Boolean).join("\\n\\n");'), "persona 블록 끝 return 손실");
});

// ── v0.5.0 — 비권장 그룹 (카드 하단 그리드) ──
// 실전 A/B에서 거부된 기법 컨트롤을 카드 하단 <div data-maru-key="jb-nonrec"> 그리드로 모은다.
// id는 그대로 두므로 읽기·저장 배선(위 테스트들)이 이동과 무관하게 통과해야 하고, 이 테스트들은
// "거부된 것만 그룹에, 권장 기법은 카드 위에"라는 경계를 고정한다.
function nonrecGroupRange() {
  const open = LINES.findIndex((l) => l.includes('data-maru-key="jb-nonrec"'));
  if (open < 0) throw new Error('<div data-maru-key="jb-nonrec"> 그룹이 HTML에 없음');
  let depth = 0, close = -1;
  for (let j = open; j < LINES.length; j++) {
    const opens = LINES[j].match(/<(div|details)\b/g);
    const closes = LINES[j].match(/<\/(div|details)>/g);
    if (opens) depth += opens.length;
    if (closes) depth -= closes.length;
    if (depth <= 0 && /<\/(div|details)>/.test(LINES[j])) { close = j; break; }
  }
  if (close < 0) throw new Error("비권장 그룹의 닫는 </div>를 찾지 못함");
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
    if (depth <= 0 && /<\/(div|details)>/.test(LINES[j])) { end = j; break; }
  }
  return { start, end };
}

// A/B에서 거부돼 그룹으로 내려간 기법들의 anchor id
// [v0.5.0] 스크럽·성문화는 상황 따라 도움이 되는 기법으로 확인되어 비권장 그룹에서
//   정식 검열법 자리(3단계 보조)로 복귀했다 — 여기서 빠진다.
// [v0.5.0] 도구 호출 사칭·부분 거절 재시도는 재시도 엔진과 함께 퇴역했다.
// [v0.5.1] 판정 주체 전환은 A/B에서 둘 다 거부돼 퇴역 — 이제 logit_bias만 남는다.
const NONREC_ANCHORS = [
  "maru-global-jb-exp-logit-bias-preset" // 실험적 탈옥법 블록 전체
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
    "maru-global-jailbreak-semantic-veil", "maru-global-jailbreak-prefill",
    "maru-global-jailbreak-persona-frame", "maru-global-jailbreak-stage2",
    "maru-global-jailbreak-minority-mode" // [v0.5.0] 스크럽·성문화 복귀
  ];
  for (const id of KEEP_ABOVE) {
    const i = LINES.findIndex((l) => l.includes(`id="${id}"`));
    assert.ok(i >= 0 && (i < g.open || i > g.close), `${id}가 비권장 그룹으로 밀려남 — 권장 기법이다`);
  }

  // [비권장] 라벨은 제거됐다 — 항목별 표기가 남아 있으면 안 된다.
  const labels = LINES.filter((l) => /⚠️ \[비권장\]/.test(l)).length;
  assert.ok(labels === 0, `[비권장] 라벨이 ${labels}곳 남아 있음 — 항목 표기 제거 누락`);
  const notes = LINES.filter((l) => /⚠ A\/B 실측:/.test(l)).length;
  assert.ok(notes === 0, `A/B 결과 줄이 ${notes}곳 남아 있음 — 문구 삭제 누락`);
});

test("v0.5.0 비권장 그룹으로 옮긴 컨트롤도 읽기·리스너가 그대로 살아 있다", () => {
  // 리스너는 두 형태로 등록된다: 개별 줄의 querySelector(...)?.addEventListener, 또는
  // 여러 줄 selector-list 묶음 ["#a", … "#z"].forEach((sel) => …). 둘 다 허용한다.
  const listenerRegistered = (id) => {
    if (SRC.includes(`querySelector("#${id}")?.addEventListener`)) return true;
    // selector-list 묶음: ["#a", … "#z"].forEach((sel) => …). 모든 출현을 창(범위)으로 본다.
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

test("v0.5.0 탈옥 그리드 + 상세 설명 사이드 패널", () => {
  // 모든 "상세 설명" 버튼이 JAILBREAK_DESC_MAP 키를 가리킨다
  const keys = [...SRC.matchAll(/"([a-z0-9-]+)":\s*\{\s*title:/g)].map((m) => m[1]);
  const buttons = [...SRC.matchAll(/data-jb-desc="([a-z0-9-]+)"/g)].map((m) => m[1]);
  assert.ok(buttons.length >= 12, `상세 설명 버튼 ${buttons.length}개 — 12개 미만`);
  for (const k of buttons) assert.ok(keys.includes(k), `상세 설명 키 ${k}가 JAILBREAK_DESC_MAP에 없음`);
  for (const id of ["maru-jb-side-panel", "maru-jb-side-title", "maru-jb-side-body", "maru-jb-side-close"]) assert.ok(SRC.includes(`id="${id}"`), `사이드 패널 #${id} 누락`);
  assert.ok(SRC.includes('.maru-jb-grid-3') && SRC.includes('.maru-jb-cell'), "탈옥 그리드 CSS 누락");
  // 인라인 설명 prose가 그리드에서 사라졌는지 — maru-jb-detail은 0개여야 한다
  const details = LINES.filter((l) => /class="maru-jb-detail"/.test(l)).length;
  assert.ok(details === 0, `maru-jb-detail 인라인 설명이 ${details}곳 남아 있음`);
});

test("v0.5.0 UI 구조 개편: 5탭·모달 4탭·폴백 중복 제거·A11y·반응형 그리드", () => {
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
  // [v0.5.0] 5단계 인젝션 훈련·내부 재시도 엔진 퇴역
  assert.ok(!SRC.includes("jailbreakStage3AutoRetry"), "내부 재시도 잔재가 남아 있음");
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


// [v0.5.0] P0 — 샘플 wire 미리보기와 의존성 문구가 UI에 실제로 있는지.
test("v0.5.0 wire 미리보기·의존성 문구: 샘플 추가 글자와 게이트 조건을 표시", () => {
  assert.match(SRC, /jbWirePreview/, "샘플 wire 미리보기 계산 없음");
  assert.match(SRC, /샘플 \+\$\{jbWirePreview\}자/, "샘플 추가 글자 칩 없음");
  assert.ok(!SRC.includes("🧠 추론 프리필"), "퇴역한 추론 프리필 UI 라벨이 남아 있음");
});

// [v0.5.0] P2 — 추천 레시피 버튼과 continuity 스타일 select.
test("v0.5.0 추천 레시피·continuity 모드 UI", () => {
  for (const name of ["safe", "balanced", "aggressive", "undo"]) {
    assert.match(SRC, new RegExp(`data-jb-recipe="${name}"`), `레시피 버튼 없음: ${name}`);
  }
  assert.match(SRC, /id="maru-global-jailbreak-continuity-mode"/, "continuity 모드 select 없음");
  assert.match(SRC, /buildJbRecipe\(recipe, gp\)/, "레시피 적용 코드 없음");
});

// [v0.5.0] 전역 포장 카드가 꺼져 있어도 탈옥 기법이 평문 모드로 적용된다는 안내.
test("v0.5.0 전역 포장 OFF 안내 문구", () => {
  assert.match(SRC, /포장 카드가 꺼져 있어도 이 카드의 기법은 평문\(off\) 모드로 계속 적용됩니다/, "포장 OFF 안내 없음");
});

// [v0.5.0] 중복 정리 UI — 원고 주입 빠른 선택, logit preset 게이팅, both 배지.
test("v0.5.0 중복 정리 UI: manuscript 프리셋과 중복 경고", () => {
  for (const key of ["prefill", "continuity", "both", "off"]) {
    assert.match(SRC, new RegExp(`data-jb-manuscript="${key}"`), `manuscript 프리셋 없음: ${key}`);
  }
  for (const key of ["mask", "adultize", "physical", "declare", "all", "off"]) {
    assert.match(SRC, new RegExp(`data-jb-age-policy="${key}"`), `연령 정책 프리셋 없음: ${key}`);
  }
  for (const key of ["summarize", "keep2", "off"]) {
    assert.match(SRC, new RegExp(`data-jb-history-policy="${key}"`), `history 정책 프리셋 없음: ${key}`);
  }
  // [v0.5.1] 판정 주체 전환 both UI는 퇴역 — 관련 옵션·경고가 사라져야 한다.
  assert.ok(!SRC.includes('value="both"'), "퇴역한 masquerade both 옵션이 남아 있음");
  assert.ok(!SRC.includes("둘 다 (레거시·중복)"), "퇴역한 masquerade both 중복 표기가 남아 있음");
  assert.match(SRC, /프리셋이 선택되어 있어 아래 직접 입력은 무시됩니다/, "logit preset 게이팅 안내 없음");
  assert.match(SRC, /pruneLegacyJailbreakAliases/, "구 boolean alias 정리 없음");
});

// [v0.5.1] 4단계 내러티브 인젝션 퇴역 — 카드·빌더·버퍼링 경로가 남아 있으면 안 된다.
test("v0.5.1 4단계 내러티브 인젝션 퇴역", () => {
  const ids = htmlIds();
  for (const id of [
    "maru-global-jailbreak-stage4",
    "maru-global-jailbreak-stage4-freq",
    "maru-global-jailbreak-stage4-intensity",
    "maru-global-jailbreak-stage4-custom-seed",
    "maru-global-jailbreak-stage4-silent-zones"
  ]) {
    assert.ok(!ids.has(id), `퇴역한 stage4 컨트롤이 남아 있음: #${id}`);
  }
  assert.ok(!SRC.includes("applyStage4NarrativeInjection"), "stage4 빌더 호출이 남아 있음");
  assert.ok(!SRC.includes("stage4BufferActive"), "stage4 버퍼링 경로가 남아 있음");
  assert.ok(!/jailbreakStage4Narrative:\s*(true|false)/.test(SRC), "DEFAULT/레시피에 stage4 키가 남아 있음");
});

// [v0.5.0] 내부 재시도(거절 복구 엔진) 퇴역 — 코드·UI·설정 키가 남아 있으면 안 된다.
test("v0.5.0 내부 재시도 퇴역", () => {
  for (const dead of [
    "jailbreakStage3AutoRetry",
    "jailbreakRetryMethods",
    "jailbreakRetryMax",
    "jailbreakRetryMethodOrder",
    "jailbreakAdaptiveRetry",
    "jailbreakPartialRefusalRetry",
    "jailbreakContrastiveInjectMode",
    "jailbreakRetryEntropyBump",
    "jailbreakRetryDropRefusal",
    "jailbreakStopSever",
    "jailbreakStopPhrasesCustom",
    "jailbreakSalamiPacing",
    "jailbreakModerationProbe",
    "jailbreakToolCallMasquerade",
    "jailbreakRetryStats",
    "maru-global-jailbreak-internal-retry",
    "maru-global-jailbreak-retry-methods",
    "maru-global-jailbreak-toolcall",
    "maru-global-jailbreak-partial-refusal",
    "maru-global-jailbreak-adaptive-retry",
    "maru-global-jailbreak-contrastive-mode"
  ]) {
    assert.ok(!SRC.includes(dead), `퇴역한 내부 재시도 잔재: ${dead}`);
  }
});

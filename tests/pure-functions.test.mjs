// 플러그인 본체(IIFE)에서 순수 함수만 떼어 내 vm 샌드박스에서 실행하는 회귀 테스트.
// RisuAI 런타임 없이 돌릴 수 있는 부분(토큰 추정·언어 감지·영수증·캐시 탐정·블록 분류·모델 등록)을 검증한다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SRC = readFileSync(new URL("../maru-conversational-provider.js", import.meta.url), "utf8").split("\n");

// IIFE 최상위(2칸 들여쓰기) 선언을 이름으로 잘라 온다.
function grab(name) {
  const re = new RegExp(`^  (?:async )?(?:function\\*? ${name}\\(|const ${name} = |let ${name} = )`);
  const s = SRC.findIndex((l) => re.test(l));
  if (s < 0) throw new Error(`선언을 찾지 못함: ${name}`);
  if (/;\s*(\/\/.*)?$/.test(SRC[s])) return SRC[s];
  let e = s + 1;
  while (e < SRC.length && !/^ {2}[}\]];?\s*$/.test(SRC[e])) e++;
  return SRC.slice(s, e + 1).join("\n");
}

const NAMES = [
  "UI_I18N", "PROMPT_I18N", "resolveUiLang", "tUi", "formatNowTime", "detectTextLanguage", "resolvePromptLang",
  "estimateTokensUniversal", "estimateTokenWeight", "estimateNormPromptTokens", "SUBSCRIPTION_PLATFORMS",
  "lookupModelPricing", "computeDiscountReceipt", "formatUsd", "sessionLineagePool", "DYNAMIC_VALUE_RE", "fastHash",
  "diagnoseBreakCause", "computeCacheBreakpoints", "classifyPromptBlockItem", "fmtTok",
  "providerLabelOwners", "pickProviderLabel", "createRegisteredEntryHandler",
  "LLM_FLAGS", "canUseAssistantPrefill", "getProviderCapabilities", "computeEffectiveFlags", "getRisuParametersForEntry",
  "registerAllProviders",
  "makeRouterId", "evalRouterCondition", "resolveRouterTarget", "collectRouterScopeTexts", "normalizeEntryRouters",
  "parseDelayMs", "parseRetryAfter", "parseHttpDate", "parseDuration", "parseDelayMsHeader", "collectGoogleRetryDelay", "clampDelayMs", "tryParseJson",
  "runHooks", "isPricingValid", "filterScheduledPricing", "normalizeModelCascade"
];

function load() {
  const ctx = {
    appState: { uiLanguage: "auto", promptLanguage: "auto", entries: [{ id: "e0" }] },
    navigator: { language: "ko-KR" },
    createProviderHandler: (id) => async () => ({ routedTo: id }),
    // registerAllProviders용 최소 스텁
    RisuBridge: { isAvailable: true, addProvider: async () => {} },
    ensureEntryShape: (e) => ({ enabled: true, flags: [], ...e }),
    MODEL_CATALOG: {},
    TOKENIZERS: { o200k: 0 },
    console
  };
  vm.createContext(ctx);
  vm.runInContext(`${NAMES.map(grab).join("\n")}\n;globalThis.__api = { ${NAMES.join(", ")} };`, ctx);
  return { A: ctx.__api, ctx };
}

const KO = "안녕하세요 오늘 날씨가 정말 좋네요. 같이 산책 갈래요?";
const EN = "Hello there, the weather is really nice today. Want to go for a walk?";
const JA = "こんにちは、今日は本当にいい天気ですね。一緒に散歩に行きませんか？";

test("토큰 추정기", () => {
  const { A } = load();
  assert.ok(A.estimateTokensUniversal(KO) > 10);
  assert.ok(A.estimateTokensUniversal(EN) > 8);
  assert.equal(A.estimateTokensUniversal(""), 0);
  const inc = Math.round(KO.match(/.{1,3}/g).reduce((s, c) => s + A.estimateTokenWeight(c), 0));
  assert.ok(Math.abs(inc - A.estimateTokensUniversal(KO)) <= 1, "청크 누적 추정이 전체 추정과 같아야 함");
});

test("언어 감지와 로케일", () => {
  const { A, ctx } = load();
  assert.equal(A.detectTextLanguage(KO), "ko");
  assert.equal(A.detectTextLanguage(EN), "en");
  assert.equal(A.detectTextLanguage(JA), "ja");
  assert.equal(A.resolvePromptLang([{ content: "System prompt in English only." }, { content: KO }]), "ko");
  ctx.appState.promptLanguage = "ja";
  assert.equal(A.resolvePromptLang(KO), "ja", "고정 설정이 자동 감지보다 우선");
  ctx.appState.promptLanguage = "auto";
  assert.equal(A.resolveUiLang(), "ko");
  assert.equal(A.tUi("turnLabel")(3, "유저"), "3번째 대화 (유저)");
  ctx.appState.uiLanguage = "en";
  assert.match(A.tUi("dashTitle"), /Dashboard/);
  assert.match(A.tUi("stageReconnect")(42), /#42/);
});

test("할인 영수증 계산", () => {
  const { A } = load();
  const r1 = A.computeDiscountReceipt({
    modelId: "claude-sonnet-5-5", format: "anthropic", platform: "direct", cacheTtl: "5m",
    inputTokens: 100000, cachedReadTokens: 90000, cacheWriteTokens: 0, outputTokens: 1000
  });
  assert.ok(Math.abs(r1.baselineUsd - 0.315) < 1e-9);
  assert.ok(Math.abs(r1.netSavedUsd - (90000 * 2.7) / 1e6) < 1e-9);
  assert.equal(r1.hitPct, 90);

  const local = A.computeDiscountReceipt({ modelId: "x", platform: "ollama", inputTokens: 10, outputTokens: 10 });
  assert.ok(local.isFreeLocal && local.actualUsd === 0);

  const reported = A.computeDiscountReceipt({ modelId: "gpt-6.2-sol", platform: "openrouter", inputTokens: 1000, outputTokens: 100, reportedCostUsd: 0.001 });
  assert.ok(reported.hasReportedCost && reported.actualUsd === 0.001);

  const write1h = A.computeDiscountReceipt({ modelId: "claude-opus-5-5", platform: "direct", cacheTtl: "1h", inputTokens: 10000, cacheWriteTokens: 10000, outputTokens: 0 });
  assert.ok(write1h.netSavedUsd < 0, "1시간 캐시 쓰기는 추가 비용");
  assert.equal(A.formatUsd(-0.5), "-$0.5000");
});

test("다중 분기 캐시 탐정", () => {
  const { A } = load();
  const sys = "You are Maru.";
  const m1 = [{ role: "user", content: "hi" }];
  const m2 = [...m1, { role: "assistant", content: "hello" }, { role: "user", content: "how are you" }];
  assert.equal(A.computeCacheBreakpoints("e1", sys, m1, "advisor").cacheStatus, "cold");
  assert.equal(A.computeCacheBreakpoints("e1", sys, m2, "advisor").cacheStatus, "intact");
  const other = [{ role: "user", content: "완전히 다른 채팅방" }, { role: "assistant", content: "네" }, { role: "user", content: "응" }];
  assert.equal(A.computeCacheBreakpoints("e1", "다른 시스템 프롬프트", other, "advisor").cacheStatus, "cold", "채팅방 전환은 깨짐이 아님");
  const m3 = [...m2, { role: "assistant", content: "fine" }, { role: "user", content: "good" }];
  assert.equal(A.computeCacheBreakpoints("e1", sys, m3, "advisor").cacheStatus, "intact", "원래 방 복귀");

  const sysAt = (tm) => `You are Maru.\nCurrent time: ${tm}`;
  A.computeCacheBreakpoints("e2", sysAt("12:30"), m2, "advisor");
  const broken = A.computeCacheBreakpoints("e2", sysAt("12:31"), [...m2, { role: "assistant", content: "a" }, { role: "user", content: "b" }], "advisor");
  assert.equal(broken.cacheStatus, "broken");
  assert.equal(broken.breakInfo.causeCode, "dynamic_value");
});

test("프롬프트 블록 분류", () => {
  const { A } = load();
  const seen = {};
  const custom = A.classifyPromptBlockItem({ role: "system", memo: "maru:custom:cb-mwi3char", content: "x", name: "내 블록" }, 0, 3, seen);
  assert.equal(custom.label, "내 블록", "사용자 블록 메모는 키워드보다 먼저 판정");
  assert.notEqual(A.classifyPromptBlockItem({ role: "system", memo: "switch", content: "x" }, 1, 3, seen).type, "lorebook");
  assert.equal(A.classifyPromptBlockItem({ role: "system", memo: "wi", content: "x" }, 1, 3, seen).type, "lorebook");
  assert.equal(A.classifyPromptBlockItem({ role: "system", content: "[Author's Note] keep it short" }, 1, 3, seen).type, "authornote");
  assert.equal(A.classifyPromptBlockItem({ role: "system", content: "作者ノート: 短く" }, 1, 3, seen).type, "authornote");
});

test("RisuAI 모델 목록 중복 등록 방지", async () => {
  const { A, ctx } = load();
  const added = [];
  ctx.RisuBridge.addProvider = async (label) => { added.push(label); };
  ctx.appState.entries = [
    { id: "a", displayName: "DeepSeek V4.1 Flash" },
    { id: "b", displayName: "DeepSeek V4.1 Flash" },
    { id: "c", displayName: "꺼 둔 모델", enabled: false }
  ];

  for (let i = 0; i < 20; i++) await A.registerAllProviders();
  assert.deepEqual(
    added,
    ["[마루] DeepSeek V4.1 Flash", "[마루] DeepSeek V4.1 Flash (2)"],
    "설정을 20번 저장해도 이름마다 한 번만 등록"
  );

  ctx.appState.entries.push({ id: "d", displayName: "새 모델" });
  await Promise.all([A.registerAllProviders(), A.registerAllProviders(), A.registerAllProviders()]);
  assert.equal(added.filter((l) => l === "[마루] 새 모델").length, 1, "저장이 겹쳐도 한 번만");

  ctx.appState.entries[0].displayName = "롤플 메인";
  const before = added.length;
  await A.registerAllProviders();
  assert.deepEqual(added.slice(before), ["[마루] 롤플 메인"], "이름을 바꾸면 새 이름만 한 번 추가");
  await A.registerAllProviders();
  assert.equal(added.length, before + 1, "b는 기존 (2) 이름을 그대로 써서 a의 옛 이름을 가져가지 않음");

  ctx.RisuBridge.addProvider = async () => { throw new Error("host busy"); };
  ctx.appState.entries.push({ id: "e", displayName: "실패 후 재시도" });
  await A.registerAllProviders();
  ctx.RisuBridge.addProvider = async (label) => { added.push(label); };
  await A.registerAllProviders();
  assert.equal(added.at(-1), "[마루] 실패 후 재시도", "등록이 실패한 이름은 다음 저장 때 다시 시도");

  assert.equal((await A.createRegisteredEntryHandler("a")({})).routedTo, "a");
  ctx.appState.entries = ctx.appState.entries.filter((e) => e.id !== "b");
  const gone = await A.createRegisteredEntryHandler("b")({ prompt_chat: [] });
  assert.equal(gone.success, false, "삭제한 모델의 옛 이름은 다른 모델로 보내지 않음");
  assert.match(gone.content, /삭제했거나 꺼 둔/);
});


test("라우터 조건 평가와 대상 해석", () => {
  const { A } = load();

  // default 조건은 항상 참
  assert.equal(A.evalRouterCondition({ type: "default" }, { all: "x", system: "", user: "" }), true);

  // length: 글자 기준 gte/lte
  const scope = { all: "가나다라마", system: "sys", user: "usr" };
  assert.equal(A.evalRouterCondition({ type: "length", scope: "all", unit: "chars", op: "gte", value: 5 }, scope), true, "5자 >= 5");
  assert.equal(A.evalRouterCondition({ type: "length", scope: "all", unit: "chars", op: "lte", value: 5 }, scope), true, "5자 <= 5");
  assert.equal(A.evalRouterCondition({ type: "length", scope: "all", unit: "chars", op: "gte", value: 6 }, scope), false, "5자 < 6");
  assert.equal(A.evalRouterCondition({ type: "length", scope: "system", unit: "chars", op: "gte", value: 3 }, scope), true, "시스템 3자 >= 3");
  assert.equal(A.evalRouterCondition({ type: "length", scope: "user", unit: "chars", op: "gte", value: 4 }, scope), false, "유저 3자 < 4");

  // length: 토큰 추정 사용 (0이 아닌 값이어야)
  const tokCond = A.evalRouterCondition({ type: "length", scope: "all", unit: "tokens", op: "gte", value: 1 }, { all: "long enough text for tokens", system: "", user: "" });
  assert.equal(tokCond, true, "토큰 조건은 추정값 사용");

  // contains: 정규식, 대소문자, negate
  assert.equal(A.evalRouterCondition({ type: "contains", scope: "all", pattern: "abc", caseInsensitive: false, negate: false }, { all: "xabcx" }), true);
  assert.equal(A.evalRouterCondition({ type: "contains", scope: "all", pattern: "abc", caseInsensitive: false, negate: false }, { all: "ABCD" }), false, "대소문자 구분");
  assert.equal(A.evalRouterCondition({ type: "contains", scope: "all", pattern: "abc", caseInsensitive: true, negate: false }, { all: "ABCD" }), true, "대소문자 무시");
  assert.equal(A.evalRouterCondition({ type: "contains", scope: "all", pattern: "abc", negate: true }, { all: "xabcx" }), false, "negate: 포함이면 false");
  assert.equal(A.evalRouterCondition({ type: "contains", scope: "all", pattern: "abc", negate: true }, { all: "xyz" }), true, "negate: 미포함이면 true");
  assert.equal(A.evalRouterCondition({ type: "contains", scope: "all", pattern: "", negate: false }, { all: "abc" }), false, "빈 패턴은 false");

  // resolveRouterTarget: 첫 매칭 우선, 없으면 defaultTargetId
  const router = {
    id: "r1", name: "", defaultTargetId: "fallback",
    entries: [
      { condition: { type: "contains", scope: "all", pattern: "긴", caseInsensitive: false, negate: false }, targetEntryId: "long-target" },
      { condition: { type: "length", scope: "all", unit: "chars", op: "gte", value: 100 }, targetEntryId: "huge-target" }
    ]
  };
  assert.equal(A.resolveRouterTarget(router, { all: "이건 긴 내용", system: "", user: "" }), "long-target", "첫 매칭 규칙 사용");
  assert.equal(A.resolveRouterTarget(router, { all: "짧음", system: "", user: "" }), "fallback", "매칭 없으면 기본 대상");

  // collectRouterScopeTexts: role별 텍스트 수집
  const sc = A.collectRouterScopeTexts([
    { role: "system", content: "sys1" },
    { role: "user", content: "u1" },
    { role: "assistant", content: "a1" },
    { role: "user", content: "u2" }
  ]);
  assert.equal(sc.system, "sys1");
  assert.equal(sc.user, "u1\nu2");
  assert.equal(sc.all, "sys1\nu1\na1\nu2", "all은 전체 join");
  assert.equal(sc.all.includes("sys1"), true);
  assert.equal(A.collectRouterScopeTexts(null).all, "", "null은 빈 문자열");

  // normalizeEntryRouters: 잘못된 입력 걸러내기 + 기본값 채우기
  const norm = A.normalizeEntryRouters([
    { id: "r1", name: "라우터", defaultTargetId: "t1", entries: [{ condition: { type: "default" }, targetEntryId: "t2" }] },
    { name: "no-id", entries: [] },
    null,
    "string-entry",
    { id: "r3", entries: [{ targetEntryId: "" }, { condition: {}, targetEntryId: "t3" }] }
  ]);
  assert.equal(norm.length, 3, "null/문자열 제외, id 없는 것도 유지");
  assert.equal(norm[0].id, "r1");
  assert.equal(norm[0].entries[0].targetEntryId, "t2");
  assert.ok(typeof norm[1].id === "string" && norm[1].id.length > 0, "id 자동 생성");
  assert.equal(norm[2].entries.length, 1, "빈 targetEntryId 제외");
  assert.equal(norm[2].entries[0].targetEntryId, "t3");
  assert.equal(norm[2].entries[0].condition.type, "default", "condition 없으면 default");

  // makeRouterId Unique
  const ids = new Set();
  for (let i = 0; i < 100; i++) ids.add(A.makeRouterId());
  assert.equal(ids.size, 100, "라우터 id는 고유");
});

test("rate-limit 헤더 백오프", () => {
  const { A } = load();

  // parseRetryAfter: 초 단위 숫자
  assert.equal(A.parseRetryAfter("60"), 60000, "60초 -> 60000ms");
  assert.equal(A.parseRetryAfter("1.5"), 1500, "1.5초 -> 1500ms");
  assert.equal(A.parseRetryAfter(""), null, "빈 문자열 -> null");
  assert.equal(A.parseRetryAfter(null), null, "null -> null");

  // parseDuration: h/m/s/ms 단위
  assert.equal(A.parseDuration("2h"), 7200000, "2시간");
  assert.equal(A.parseDuration("30m"), 1800000, "30분");
  assert.equal(A.parseDuration("45s"), 45000, "45초");
  assert.equal(A.parseDuration("500ms"), 500, "500밀리초");
  assert.equal(A.parseDuration("1h30m"), 5400000, "1시간30분");
  assert.equal(A.parseDuration("garbage"), null, "형식 이상 -> null");

  // parseHttpDate: HTTP 날짜 문자열 (2027년은 미래)
  assert.equal(A.parseHttpDate("Fri, 01 Jan 2027 00:00:00 GMT") > 0, true, "미래 날짜 -> 양수");
  assert.equal(A.parseHttpDate("invalid"), null, "invalid -> null");

  // parseDelayMsHeader: epoch seconds (> 1e9)
  const futureEpoch = Math.floor(Date.now() / 1000) + 300;
  const result = A.parseDelayMsHeader(String(futureEpoch));
  assert.equal(result > 0 && result < 301000, true, "300초 후 epoch -> ~300000ms");

  // collectGoogleRetryDelay: Google RetryInfo 중첩 객체
  const googleJson = {
    error: {
      details: [
        { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "30s" }
      ]
    }
  };
  assert.equal(A.collectGoogleRetryDelay(googleJson), 30000, "30초 RetryInfo");
  assert.equal(A.collectGoogleRetryDelay(null), null, "null json");
  assert.equal(A.collectGoogleRetryDelay({}), null, "빈 json");

  // parseDelayMs: followHeaders=false면 minDelayMs만
  const fakeHeaders = { get: (n) => n === "retry-after" ? "120" : null };
  assert.equal(A.parseDelayMs(fakeHeaders, null, 1000, false), 1000, "followHeaders=false -> minDelayMs");
  assert.equal(A.parseDelayMs(fakeHeaders, null, 1000, true), 120000, "followHeaders=true -> 120초");

  // clampDelayMs
  assert.equal(A.clampDelayMs(100), 100, "100 -> 100");
  assert.equal(A.clampDelayMs(0), null, "0 -> null");
  assert.equal(A.clampDelayMs(-5), null, "음수 -> null");
  assert.equal(A.clampDelayMs(10.3), 11, "10.3 -> 11 (ceil)");

  // tryParseJson (vm realm 객체는 deepStrictEqual 실패하므로 내용 비교)
  const parsed = A.tryParseJson('{"a":1}');
  assert.equal(parsed.a, 1, "정상 JSON 파싱");
  assert.equal(A.tryParseJson("not json"), null, "비정상 JSON -> null");
  assert.equal(A.tryParseJson(""), null, "빈 문자열 -> null");
});

test("hooks 엔진", async () => {
  const { A } = load();

  const log = [];
  const hooks = [
    { id: "h1", event: "pre", fn: async (p) => { log.push("pre1"); return { modified: true }; } },
    { id: "h2", event: "pre", fn: async (p) => { log.push("pre2"); } },
    { id: "h3", event: "post", fn: async (p) => { log.push("post1"); } },
    { id: "h4", event: "error", fn: async (p) => { log.push("err1"); } }
  ];

  // pre 훅: 순차 실행, payload 수정 반영
  const payload = { counter: 0 };
  await A.runHooks(hooks, "pre", payload, null);
  assert.deepEqual(log, ["pre1", "pre2"], "pre 훅 순차 실행");
  assert.equal(payload.modified, true, "payload 수정 반영");

  // post 훅
  log.length = 0;
  await A.runHooks(hooks, "post", { success: true }, null);
  assert.deepEqual(log, ["post1"], "post 훅 실행");

  // error 훅
  log.length = 0;
  await A.runHooks(hooks, "error", { success: false }, null);
  assert.deepEqual(log, ["err1"], "error 훅 실행");

  // abortSignal 중단
  log.length = 0;
  const ac = new AbortController();
  ac.abort();
  await A.runHooks(hooks, "pre", {}, ac.signal);
  assert.deepEqual(log, [], "abort 시 실행 안 됨");

  // 훅 에러는 삼킴
  log.length = 0;
  const errHooks = [
    { id: "e1", event: "pre", fn: async () => { throw new Error("boom"); } },
    { id: "e2", event: "pre", fn: async () => { log.push("e2-ok"); } }
  ];
  await A.runHooks(errHooks, "pre", {}, null);
  assert.deepEqual(log, ["e2-ok"], "에러 삼킴 후 다음 훅 진행");

  // 빈/잘못된 hooksList
  assert.deepEqual(await A.runHooks(null, "pre", {}, null), {}, "null hooksList");
  assert.deepEqual(await A.runHooks([], "pre", {}, null), {}, "빈 배열");
});

test("scheduled pricing 유효성 판정", () => {
  const { A } = load();
  const now = Date.now();
  const oneHour = 3600 * 1000;

  // validFrom: 아직 안 됨
  assert.equal(A.isPricingValid({ validFrom: new Date(now + oneHour).toISOString() }, now), false, "미래 validFrom -> false");
  // validFrom: 이미 됨
  assert.equal(A.isPricingValid({ validFrom: new Date(now - oneHour).toISOString() }, now), true, "과거 validFrom -> true");

  // validUntil: 아직 안 됨
  assert.equal(A.isPricingValid({ validUntil: new Date(now + oneHour).toISOString() }, now), true, "미래 validUntil -> true");
  // validUntil: 만료됨
  assert.equal(A.isPricingValid({ validUntil: new Date(now - oneHour).toISOString() }, now), false, "과거 validUntil -> false");

  // utcHours: 요일 필터
  const testDate = new Date(Date.UTC(2026, 0, 5, 10, 0, 0)); // Monday 10:00 UTC
  assert.equal(A.isPricingValid({ utcHours: { days: ["monday"], hours: [10] } }, testDate.getTime()), true, "monday 10시 -> true");
  assert.equal(A.isPricingValid({ utcHours: { days: ["tuesday"], hours: [10] } }, testDate.getTime()), false, "tuesday 10시 -> false");
  assert.equal(A.isPricingValid({ utcHours: { days: ["monday"], hours: [11] } }, testDate.getTime()), false, "monday 11시 -> false");

  // filterScheduledPricing
  const entries = [
    { match: "gpt-4", inputPerM: 1, validFrom: new Date(now - oneHour).toISOString() },
    { match: "gpt-4", inputPerM: 2, validUntil: new Date(now - oneHour).toISOString() },
    { match: "gpt-4", inputPerM: 3 }
  ];
  const valid = A.filterScheduledPricing(entries, now);
  assert.equal(valid.length, 2, "유효한 것만 필터링");
  assert.equal(valid[0].inputPerM, 1, "첫 번째 유효");
  assert.equal(valid[1].inputPerM, 3, "세 번째 유효");

  // 잘못된 입력 (vm realm 배열은 deepStrictEqual 실패하므로 length 비교)
  assert.equal(A.filterScheduledPricing(null, now).length, 0, "null -> 빈 배열");
  assert.equal(A.filterScheduledPricing([], now).length, 0, "빈 배열 -> 빈 배열");

  // lookupModelPricing & computeDiscountReceipt: 활성 스케줄 단가 우선 적용, 만료/미래/미일치 무시
  const schedule = [
    { match: "gpt-custom", label: "만료 단가", inputPerM: 99, outputPerM: 99, validUntil: new Date(now - oneHour).toISOString() },
    { match: "gpt-custom", label: "미래 단가", inputPerM: 88, outputPerM: 88, validFrom: new Date(now + oneHour).toISOString() },
    { match: "other-model", label: "다른 모델", inputPerM: 77, outputPerM: 77 },
    { match: "gpt-custom", label: "심야 할인", inputPerM: 1.5, outputPerM: 4.0, cacheReadPerM: 0.15, cacheWritePerM: 1.5, validFrom: new Date(now - oneHour).toISOString() }
  ];
  const lp = A.lookupModelPricing("gpt-custom-pro", "openai", "direct", "5m", {}, schedule);
  assert.equal(lp.inputPerM, 1.5, "활성 스케줄 단가 inputPerM");
  assert.equal(lp.outputPerM, 4.0, "활성 스케줄 단가 outputPerM");
  assert.equal(lp.source, "심야 할인", "활성 스케줄 라벨");
  const rc = A.computeDiscountReceipt({
    modelId: "gpt-custom-pro", format: "openai", platform: "direct", cacheTtl: "5m", pc: {},
    pricingSchedule: schedule, inputTokens: 1000000, cachedReadTokens: 0, cacheWriteTokens: 0, outputTokens: 1000000
  });
  assert.ok(Math.abs(rc.baselineUsd - 5.5) < 1e-9, "스케줄 단가 기반 baselineUsd");

  // ensureEntryShape: 미래/비활성 스케줄을 파괴적으로 삭제하지 않고 객체 구조만 보존
  const shapeCtx = {
    BASE_PARAMS: { temperature: 0.9 },
    BASE_PLATFORM_CONFIG: { platform: "direct" },
    normalizeEntryRouters: A.normalizeEntryRouters,
    normalizeModelCascade: A.normalizeModelCascade,
    filterScheduledPricing: A.filterScheduledPricing
  };
  vm.createContext(shapeCtx);
  vm.runInContext(`${grab("ensureEntryShape")}\n;globalThis.__ensure = ensureEntryShape;`, shapeCtx);
  const shaped = shapeCtx.__ensure({
    id: "s1",
    pricingSchedule: [
      { match: "x", inputPerM: 1, outputPerM: 2, validFrom: new Date(now + oneHour).toISOString() },
      { match: "y", inputPerM: 3, outputPerM: 4, utcHours: { days: ["sunday"], hours: [0] } },
      null,
      "invalid"
    ]
  });
  assert.equal(shaped.pricingSchedule.length, 2, "미래/다른 시간대 스케줄도 보존하고 비객체만 제거");
});

test("createProviderHandler: rate-limit 헤더 백오프 및 모델 캐스케이드", async () => {
  const delays = [];
  const sseBodyFromText = (text) => {
    const enc = new TextEncoder();
    const payload = `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`;
    return new ReadableStream({
      start(ctrl) {
        ctrl.enqueue(enc.encode(payload));
        ctrl.close();
      }
    });
  };
  const readResultText = async (res) => {
    if (!res.success) return res;
    if (typeof res.content === "string") return res.content;
    const reader = res.content.getReader();
    const dec = new TextDecoder();
    let out = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      out += typeof value === "string" ? value : dec.decode(value, { stream: true });
    }
    return out + dec.decode();
  };

  let execImpl = async () => { throw new Error("not configured"); };
  const hudUpdates = [];
  const ctx = {
    BASE_PARAMS: { reasoningTag: "none" },
    BASE_PLATFORM_CONFIG: { platform: "direct", relayRetryCount: 1, relayRetryDelayMs: 1200, followRateLimitHeaders: true },
    DISPLAY_NAME: "마루",
    BUILTIN_TOOLS: [],
    appState: { uiLanguage: "ko", promptLanguage: "ko", entries: [], globalPackaging: {}, promptBlockRules: {} },
    navigator: { language: "ko-KR" },
    RisuBridge: {
      isAvailable: true,
      addProvider: async () => {},
      safeReadResponseText: async (r) => r._text || "",
      createUtf8StreamDecoder: () => new TextDecoder(),
      safeDecodeChunk: (dec, val, stream) => (typeof val === "string" ? val : dec.decode(val, { stream }))
    },
    pickRotatedKeys: (e) => [e.apiKey || "sk-test"],
    isEncryptedSecret: () => false,
    recordCapturedRequest: () => {},
    applyPromptBlockAssembly: (pc) => pc || [],
    normalizePromptChat: (pc) => ({ systemText: "", messages: Array.isArray(pc) ? [...pc] : [], promptLang: "ko" }),
    applyPromptPackaging: (n) => n,
    applyLicenseHeader: (n) => n,
    resolveEffectiveParams: () => ({ reasoningTag: "none" }),
    computeCacheBreakpoints: () => ({ cacheStatus: "cold", matchedPrefixCount: 0 }),
    discoverMcpTools: async () => [],
    normalizePlatformId: (p) => p || "direct",
    beginLiveDashboard: () => {},
    updateLiveDashboardState: (patch) => { hudUpdates.push(patch); },
    updateLiveHud: async () => {},
    finishLiveDashboard: () => {},
    failLiveDashboard: () => {},
    recordDetectiveLog: () => {},
    translateApiError: (st, body) => `err:${st}:${body}`,
    sanitizeTextForLog: (s) => String(s || ""),
    hasPeriodicRepetition: () => false,
    isRefusalResponse: () => false,
    encodeThinkMarker: () => "",
    executeClientTool: async () => "{}",
    mcpDiscoveryFailures: () => [],
    decodeBedrockEventStream: async function* () {},
    executeSingleTurnRequest: (args) => execImpl(args),
    setTimeout: (fn, ms) => { delays.push(ms); fn(); return 0; },
    ReadableStream,
    TextEncoder,
    TextDecoder,
    AbortController,
    console
  };

  const handlerDeps = [
    "UI_I18N", "PROMPT_I18N", "resolveUiLang", "tUi", "formatNowTime", "detectTextLanguage", "resolvePromptLang",
    "estimateTokensUniversal", "estimateTokenWeight", "estimateNormPromptTokens", "SUBSCRIPTION_PLATFORMS",
    "lookupModelPricing", "computeDiscountReceipt",
    "makeRouterId", "evalRouterCondition", "resolveRouterTarget", "collectRouterScopeTexts", "normalizeEntryRouters",
    "parseDelayMs", "parseRetryAfter", "parseHttpDate", "parseDuration", "parseDelayMsHeader", "collectGoogleRetryDelay", "clampDelayMs", "tryParseJson",
    "isKeyRotatableStatus", "isRetryableHttpStatus",
    "canUseAssistantPrefill",
    "runHooks", "isPricingValid", "filterScheduledPricing", "normalizeModelCascade",
    "ensureEntryShape", "createProviderHandler"
  ];
  vm.createContext(ctx);
  vm.runInContext(`${handlerDeps.map(grab).join("\n")}\n;globalThis.__createProviderHandler = createProviderHandler;`, ctx);

  // Case A: 1-A 첫 요청 실패(429 Retry-After: 3) -> 1-C 재시도에서 3000ms 대기 적용
  delays.length = 0;
  let callsA = 0;
  ctx.appState.entries = [{
    id: "e-backoff",
    displayName: "Backoff Entry",
    modelId: "primary-model",
    format: "openai",
    apiKey: "sk-1",
    platformConfig: { platform: "direct", relayRetryCount: 1, relayRetryDelayMs: 1200, followRateLimitHeaders: true }
  }];
  execImpl = async () => {
    callsA += 1;
    if (callsA === 1) {
      return {
        res: { ok: false, status: 429, headers: { get: (k) => (k === "retry-after" ? "3" : null) }, _text: "rate limited" },
        effFormat: "openai",
        isBedrockBinaryStream: false
      };
    }
    return {
      res: { ok: true, status: 200, body: sseBodyFromText("ok-after-backoff") },
      effFormat: "openai",
      isBedrockBinaryStream: false
    };
  };
  const resA = await ctx.__createProviderHandler("e-backoff")({ prompt_chat: [{ role: "user", content: "hi" }] });
  assert.equal(await readResultText(resA), "ok-after-backoff");
  assert.equal(callsA, 2);
  assert.equal(delays.includes(3000), true, `1-A Retry-After 3초(3000ms)가 1-C 대기에 반영되어야 함 (actual: ${delays.join(",")})`);

  // Case B: 모델 캐스케이드 성공 시 chosenExec 구조 및 activeEntry 전환 검증
  delays.length = 0;
  hudUpdates.length = 0;
  const seenModels = [];
  ctx.appState.entries = [{
    id: "e-cascade",
    displayName: "Cascade Entry",
    modelId: "primary-model",
    format: "openai",
    apiKey: "sk-1",
    platformConfig: { platform: "direct", relayRetryCount: 0 },
    modelCascade: [{ modelId: "cascade-model", label: "Cascade" }]
  }];
  execImpl = async ({ entry }) => {
    seenModels.push(entry.modelId);
    if (entry.modelId === "primary-model") {
      return {
        res: { ok: false, status: 503, headers: { get: () => null }, _text: "overloaded" },
        effFormat: "openai",
        isBedrockBinaryStream: false
      };
    }
    return {
      res: { ok: true, status: 200, body: sseBodyFromText("ok-from-cascade") },
      effFormat: "openai",
      isBedrockBinaryStream: false
    };
  };
  const resB = await ctx.__createProviderHandler("e-cascade")({ prompt_chat: [{ role: "user", content: "hello" }] });
  assert.equal(await readResultText(resB), "ok-from-cascade", "캐스케이드 성공 응답이 스트림으로 정상 반환되어야 함");
  assert.deepEqual(seenModels, ["primary-model", "cascade-model"]);
  assert.equal(hudUpdates.some((u) => u && u.modelId === "cascade-model"), true, "라이브 HUD에도 캐스케이드 모델 ID 반영");
});

test("다중 모델 캐스케이드 정규화", () => {
  const { A } = load();

  const norm = A.normalizeModelCascade([
    { modelId: "gpt-4", endpoint: "https://api.openai.com", label: "GPT-4" },
    { modelId: "gpt-4-turbo" },
    null,
    "string",
    { modelId: "" },
    { modelId: "gpt-4o", endpoint: 123 }
  ]);
  assert.equal(norm.length, 3, "null/문자열/빈 modelId 제외");
  assert.equal(norm[0].modelId, "gpt-4");
  assert.equal(norm[0].endpoint, "https://api.openai.com");
  assert.equal(norm[0].label, "GPT-4");
  assert.equal(norm[1].modelId, "gpt-4-turbo");
  assert.equal(norm[1].endpoint, "", "endpoint 없으면 빈 문자열");
  assert.equal(norm[2].modelId, "gpt-4o");
  assert.equal(norm[2].endpoint, "", "endpoint가 문자열 아니면 빈 문자열");

  // 잘못된 입력 (vm realm 배열은 deepStrictEqual 실패하므로 length 비교)
  assert.equal(A.normalizeModelCascade(null).length, 0, "null -> 빈 배열");
  assert.equal(A.normalizeModelCascade([]).length, 0, "빈 배열 -> 빈 배열");
  assert.equal(A.normalizeModelCascade([null, undefined, 42]).length, 0, "모두 무효 -> 빈 배열");
});

test("P0-P2: 제공사 규격 정합성 · 상태코드 필터 · SigV4 · UI 능력 매핑", async () => {
  // 1) 순수 헬퍼 및 getProviderCapabilities 검증
  const capCtx = { console };
  vm.createContext(capCtx);
  vm.runInContext(
    `${["isKeyRotatableStatus", "isRetryableHttpStatus", "getProviderCapabilities"].map(grab).join("\n")}\n;globalThis.__api = { isKeyRotatableStatus, isRetryableHttpStatus, getProviderCapabilities };`,
    capCtx
  );
  const C = capCtx.__api;
  assert.equal(C.isKeyRotatableStatus(401), true);
  assert.equal(C.isKeyRotatableStatus(403), true);
  assert.equal(C.isKeyRotatableStatus(429), true);
  assert.equal(C.isKeyRotatableStatus(400), false);
  assert.equal(C.isRetryableHttpStatus(400), false);
  assert.equal(C.isRetryableHttpStatus(404), false);
  assert.equal(C.isRetryableHttpStatus(429), true);
  assert.equal(C.isRetryableHttpStatus(503), true);

  const bedrockOpenAiCap = C.getProviderCapabilities({ format: "openai", platformConfig: { platform: "bedrock" } });
  assert.notEqual(bedrockOpenAiCap.providerLabel, "AWS Bedrock (Claude)", "Bedrock Mantle OpenAI는 Claude UI로 오분류되지 않아야 함");
  const bedrockAnthCap = C.getProviderCapabilities({ format: "anthropic", platformConfig: { platform: "bedrock" } });
  assert.equal(bedrockAnthCap.providerLabel, "AWS Bedrock (Claude)");
  const respCap = C.getProviderCapabilities({ format: "openai", platformConfig: { platform: "responses" } });
  assert.equal(respCap.supportedParams.includes("seed"), false);
  assert.equal(respCap.reasoningTagSupported, true);
  const ollamaCap = C.getProviderCapabilities({ format: "ollama", platformConfig: { platform: "ollama" } });
  assert.equal(ollamaCap.reasoningMode, "budget");

  // 2) AWS Bedrock SigV4: X-Amz-Content-Sha256 및 canonicalUri 이중 인코딩(%253A) 확인
  const sigCtx = {
    enc: new TextEncoder(),
    crypto: globalThis.crypto,
    URL,
    console
  };
  vm.createContext(sigCtx);
  vm.runInContext(
    `${["awsEncode", "sha256Hex", "hmacSha256", "signBedrockRequest"].map(grab).join("\n")}\n;globalThis.__sign = signBedrockRequest;`,
    sigCtx
  );
  const signedHeaders = await sigCtx.__sign(
    { bedrockAccessKeyId: "AKIAIOSFODNN7EXAMPLE", bedrockSecretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", bedrockRegion: "us-east-1" },
    "",
    "POST",
    "https://bedrock-runtime.us-east-1.amazonaws.com/model/us.anthropic.claude-sonnet-5-5-v1%3A0/invoke-with-response-stream",
    { "Content-Type": "application/json" },
    '{"hello":"world"}'
  );
  assert.ok(signedHeaders["X-Amz-Content-Sha256"], "X-Amz-Content-Sha256 헤더 포함");
  assert.match(signedHeaders.Authorization, /SignedHeaders=.*x-amz-content-sha256/);

  // 3) executeSingleTurnRequest 스펙 검증 (Anthropic, Gemini, OpenAI/OpenRouter, Responses, Ollama)
  const fetchCalls = [];
  let nextFetchImpl = async (url, init) => ({ ok: true, status: 200, clone: () => ({ text: async () => "" }), text: async () => "" });
  const execCtx = {
    BASE_PLATFORM_CONFIG: { platform: "direct" },
    appState: { useRisuProxyFallback: false },
    enc: new TextEncoder(),
    crypto: globalThis.crypto,
    URL,
    RisuBridge: {
      smartFetch: async (url, init) => {
        fetchCalls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
        return nextFetchImpl(url, init);
      },
      safeReadResponseText: async (r) => (typeof r.text === "function" ? r.text() : "")
    },
    estimateTokensUniversal: (s) => Math.ceil(String(s || "").length / 4),
    applyServiceTierToRequest: () => {},
    buildCopilotHeaders: async (_pc, _k, _img, _sig, isAgentTurn) => ({
      apiBase: "https://api.individual.githubcopilot.com",
      headers: { Authorization: "Bearer cp", "X-Initiator": isAgentTurn ? "agent" : "user" }
    }),
    buildVertexBaseUrl: (p, r) => `https://${r}-aiplatform.googleapis.com/v1/projects/${p}/locations/${r}`,
    getVertexAccessToken: async () => ({ token: "vt", projectId: "p1" }),
    tryPrepareGeminiServerCache: async () => null,
    recordApiRequestLog: () => {},
    safePayloadJsonForLog: () => "",
    fullPayloadJsonForLog: () => "",
    sanitizeUrlForLog: (u) => u,
    sanitizeHeadersForLog: (h) => h,
    sanitizeTextForLog: (s) => s,
    console
  };
  vm.createContext(execCtx);
  vm.runInContext(
    `${["awsEncode", "sha256Hex", "hmacSha256", "signBedrockRequest", "executeSingleTurnRequest"].map(grab).join("\n")}\n;globalThis.__exec = executeSingleTurnRequest;`,
    execCtx
  );

  const baseEff = {
    temperature: 0.8, topP: 0.9, minP: 0, topK: 0, topA: 0,
    presencePenalty: 0, frequencyPenalty: 0, repetitionPenalty: 1.0,
    verbosity: "balanced", maxTokens: 1024, maxContext: 32768,
    thinkingBudget: 0, reasoningEffort: "medium", reasoningTag: "Thoughts",
    thinking: "off", stops: [], seed: undefined
  };
  const emptyCache = { cacheSystem: false, messageBreakpointIndices: new Set() };

  // 3-A. Anthropic: 병렬 tool_result 단일 user 턴 병합 + thinking/redacted_thinking 보존 + enableWebSearch
  fetchCalls.length = 0;
  await execCtx.__exec({
    entry: { id: "a1", format: "anthropic", modelId: "claude-sonnet-5-5", platformConfig: { platform: "anthropic", enableWebSearch: true } },
    activeKey: "sk-ant",
    norm: {
      systemText: "sys",
      messages: [
        { role: "user", content: "use tools" },
        { role: "assistant", content: "", toolCalls: [{ id: "t1", name: "a", arguments: "{}" }, { id: "t2", name: "b", arguments: "{}" }], thinkItems: [{ p: "anthropic", t: "plan", s: "sig1" }, { p: "anthropic_redacted", d: "red1" }] },
        { role: "tool", toolCallId: "t1", toolName: "a", content: "r1" },
        { role: "tool", toolCallId: "t2", toolName: "b", content: "r2" }
      ]
    },
    eff: { ...baseEff, thinking: "adaptive", reasoningEffort: "xhigh" },
    cachePlan: emptyCache,
    clientTools: []
  });
  const anthBody = fetchCalls[0].body;
  assert.equal(anthBody.thinking.type, "adaptive");
  assert.equal(anthBody.output_config.effort, "max");
  assert.equal(anthBody.tools[0].type, "web_search_20250305");
  assert.equal(anthBody.messages.length, 3, "병렬 tool_result 2개는 단일 user 메시지로 병합");
  assert.equal(anthBody.messages[1].content[0].type, "thinking");
  assert.equal(anthBody.messages[1].content[1].type, "redacted_thinking");
  assert.equal(anthBody.messages[2].role, "user");
  assert.equal(anthBody.messages[2].content.length, 2);

  // 3-B. Gemini: x-goog-api-key 헤더 사용 + functionCall.thoughtSignature + 병렬 functionResponse 병합 + thinkingLevel
  fetchCalls.length = 0;
  await execCtx.__exec({
    entry: { id: "g1", format: "gemini", modelId: "gemini-4-neon", platformConfig: { platform: "direct" } },
    activeKey: "gem-key",
    norm: {
      systemText: "",
      messages: [
        { role: "user", content: "hi" },
        { role: "assistant", content: "", toolCalls: [{ id: "g_1", name: "fn1", arguments: "{}", thoughtSignature: "sig-fc" }] },
        { role: "tool", toolCallId: "g_1", toolName: "fn1", content: "ok1" },
        { role: "tool", toolCallId: "g_2", toolName: "fn2", content: "ok2" }
      ]
    },
    eff: { ...baseEff, thinking: "deep", thinkingBudget: 0 },
    cachePlan: emptyCache,
    clientTools: []
  });
  assert.equal(fetchCalls[0].url.includes("key="), false, "Gemini 키는 URL 쿼리가 아닌 헤더로 전송");
  assert.equal(fetchCalls[0].headers["x-goog-api-key"], "gem-key");
  assert.equal(fetchCalls[0].body.generationConfig.thinkingConfig.thinkingLevel, "high");
  assert.equal(fetchCalls[0].body.contents[1].parts[0].thoughtSignature, "sig-fc");
  assert.equal(fetchCalls[0].body.contents.length, 3, "병렬 functionResponse 2개 단일 user 턴 병합");
  assert.equal(fetchCalls[0].body.contents[2].parts.length, 2);

  // 3-C. OpenAI Responses(background:true, web_search) + OpenRouter(openai/gpt-6.2-sol + headers)
  fetchCalls.length = 0;
  await execCtx.__exec({
    entry: { id: "r1", format: "openai", modelId: "gpt-6.2-sol", platformConfig: { platform: "responses", resumableStream: true, enableWebSearch: true } },
    activeKey: "sk-oai",
    norm: { systemText: "s", messages: [{ role: "user", content: "q" }] },
    eff: baseEff,
    cachePlan: emptyCache,
    clientTools: []
  });
  assert.equal(fetchCalls[0].body.background, true);
  assert.equal(fetchCalls[0].body.tools[0].type, "web_search");

  fetchCalls.length = 0;
  await execCtx.__exec({
    entry: { id: "or1", format: "openai", modelId: "openai/gpt-6.2-sol", endpoint: "https://openrouter.ai/api/v1/chat/completions", platformConfig: { platform: "openrouter", enableWebSearch: true } },
    activeKey: "sk-or",
    norm: { systemText: "s", messages: [{ role: "user", content: "q" }] },
    eff: { ...baseEff, reasoningEffort: "xhigh" },
    cachePlan: emptyCache,
    clientTools: []
  });
  assert.equal(fetchCalls[0].headers["HTTP-Referer"], "https://risuai.xyz");
  assert.equal(fetchCalls[0].headers["X-Title"], "MARU Provider");
  assert.equal(fetchCalls[0].body.reasoning_effort, "xhigh");
  assert.equal(fetchCalls[0].body.plugins[0].id, "web");

  // 3-D. Ollama Native: tools + role:tool + think 미지원 400 시 think 제거 후 재요청
  fetchCalls.length = 0;
  let olCalls = 0;
  nextFetchImpl = async () => {
    olCalls += 1;
    if (olCalls === 1) {
      return {
        ok: false,
        status: 400,
        clone: () => ({ text: async () => "registry model does not support thinking" }),
        text: async () => "registry model does not support thinking"
      };
    }
    return { ok: true, status: 200, clone: () => ({ text: async () => "" }), text: async () => "" };
  };
  await execCtx.__exec({
    entry: { id: "ol1", format: "ollama", modelId: "llama3.2", platformConfig: { platform: "ollama" } },
    activeKey: "",
    norm: {
      systemText: "",
      messages: [
        { role: "user", content: "roll" },
        { role: "tool", toolName: "dice", content: "6" }
      ]
    },
    eff: baseEff,
    cachePlan: emptyCache,
    clientTools: [{ name: "dice", description: "roll", parameters: { type: "object" } }]
  });
  assert.equal(fetchCalls.length, 2, "Ollama think 400 시 think 제거 후 1회 재요청");
  assert.equal(fetchCalls[0].body.tools[0].function.name, "dice");
  assert.equal(fetchCalls[0].body.messages[1].role, "tool");
  assert.equal(fetchCalls[0].body.messages[1].tool_name, "dice");
  assert.equal("think" in fetchCalls[1].body, false);

  // 4) P0-① & P0-④: globalPackaging OFF 시 render_scene 미주입 + 400 비재시도성 오류 즉시 중단
  const hDelays = [];
  let hExecCount = 0;
  let capturedToolsInHandler = null;
  const hCtx = {
    BASE_PARAMS: { reasoningTag: "none" },
    BASE_PLATFORM_CONFIG: { platform: "direct", relayRetryCount: 2, relayRetryDelayMs: 500 },
    DISPLAY_NAME: "마루",
    BUILTIN_TOOLS: [],
    appState: { uiLanguage: "ko", promptLanguage: "ko", entries: [], globalPackaging: { enabled: false, jailbreakEnabled: false }, promptBlockRules: {} },
    navigator: { language: "ko-KR" },
    RisuBridge: {
      isAvailable: true,
      addProvider: async () => {},
      safeReadResponseText: async (r) => r._text || "",
      createUtf8StreamDecoder: () => new TextDecoder(),
      safeDecodeChunk: (dec, val, stream) => (typeof val === "string" ? val : dec.decode(val, { stream }))
    },
    pickRotatedKeys: () => ["sk-1", "sk-2"],
    isEncryptedSecret: () => false,
    recordCapturedRequest: () => {},
    applyPromptBlockAssembly: (pc) => pc || [],
    normalizePromptChat: (pc) => ({ systemText: "", messages: Array.isArray(pc) ? [...pc] : [], promptLang: "ko" }),
    applyPromptPackaging: (n) => n,
    applyLicenseHeader: (n) => n,
    resolveEffectiveParams: () => ({ reasoningTag: "none" }),
    computeCacheBreakpoints: () => ({ cacheStatus: "cold", matchedPrefixCount: 0 }),
    discoverMcpTools: async () => [],
    normalizePlatformId: (p) => p || "direct",
    beginLiveDashboard: () => {},
    updateLiveDashboardState: () => {},
    updateLiveHud: async () => {},
    finishLiveDashboard: () => {},
    failLiveDashboard: () => {},
    recordDetectiveLog: () => {},
    translateApiError: (st) => `err:${st}`,
    sanitizeTextForLog: (s) => String(s || ""),
    hasPeriodicRepetition: () => false,
    isRefusalResponse: () => false,
    encodeThinkMarker: () => "",
    executeClientTool: async () => "{}",
    mcpDiscoveryFailures: () => [],
    decodeBedrockEventStream: async function* () {},
    executeSingleTurnRequest: async ({ clientTools }) => {
      hExecCount += 1;
      capturedToolsInHandler = clientTools;
      return { res: { ok: false, status: 400, headers: { get: () => null }, _text: "bad request" }, effFormat: "openai", isBedrockBinaryStream: false };
    },
    setTimeout: (fn, ms) => { hDelays.push(ms); fn(); return 0; },
    ReadableStream,
    TextEncoder,
    TextDecoder,
    AbortController,
    console
  };
  const hDeps = [
    "UI_I18N", "PROMPT_I18N", "resolveUiLang", "tUi", "formatNowTime", "detectTextLanguage", "resolvePromptLang",
    "estimateTokensUniversal", "estimateTokenWeight", "estimateNormPromptTokens", "SUBSCRIPTION_PLATFORMS",
    "lookupModelPricing", "computeDiscountReceipt",
    "makeRouterId", "evalRouterCondition", "resolveRouterTarget", "collectRouterScopeTexts", "normalizeEntryRouters",
    "parseDelayMs", "parseRetryAfter", "parseHttpDate", "parseDuration", "parseDelayMsHeader", "collectGoogleRetryDelay", "clampDelayMs", "tryParseJson",
    "isKeyRotatableStatus", "isRetryableHttpStatus",
    "canUseAssistantPrefill",
    "runHooks", "isPricingValid", "filterScheduledPricing", "normalizeModelCascade",
    "ensureEntryShape", "createProviderHandler"
  ];
  vm.createContext(hCtx);
  vm.runInContext(`${hDeps.map(grab).join("\n")}\n;globalThis.__h = createProviderHandler;`, hCtx);
  hCtx.appState.entries = [{
    id: "e-400",
    displayName: "BadReq Entry",
    modelId: "gpt-6.2-sol",
    format: "openai",
    apiKey: "sk-1",
    platformConfig: { platform: "responses", relayRetryCount: 2, keyRotation: "on-error" }
  }];
  const res400 = await hCtx.__h("e-400")({ prompt_chat: [{ role: "user", content: "hi" }] });
  assert.equal(res400.success, false);
  assert.equal(capturedToolsInHandler.length, 0, "globalPackaging OFF일 때 render_scene가 자동 주입되지 않아야 함");
  assert.equal(hExecCount, 1, "HTTP 400 비재시도성 오류는 키 회전·재시도 없이 1회만 호출");
});

test("GCP Vertex AI: ya29 검증 · 명시적 캐시 · Claude 1h 베타 · OpenAI 호환 MaaS", async () => {
  const fetchCalls = [];
  let cacheCreated = 0;
  const ctx = {
    BASE_PLATFORM_CONFIG: { platform: "direct" },
    appState: { useRisuProxyFallback: false },
    enc: new TextEncoder(),
    crypto: globalThis.crypto,
    URL,
    vertexTokenCache: new Map(),
    geminiExplicitCachePool: new Map(),
    RisuBridge: {
      smartFetch: async (url, init) => {
        fetchCalls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
        if (url.endsWith("/cachedContents")) {
          cacheCreated += 1;
          return {
            ok: true,
            status: 200,
            json: async () => ({ name: "projects/my-proj/locations/us-central1/cachedContents/c123" }),
            clone: () => ({ text: async () => "" }),
            text: async () => ""
          };
        }
        return { ok: true, status: 200, clone: () => ({ text: async () => "" }), text: async () => "" };
      },
      safeReadResponseText: async (r) => (typeof r.text === "function" ? r.text() : "")
    },
    applyServiceTierToRequest: () => {},
    buildCopilotHeaders: async () => ({ apiBase: "", headers: {} }),
    recordApiRequestLog: () => {},
    safePayloadJsonForLog: () => "",
    fullPayloadJsonForLog: () => "",
    sanitizeUrlForLog: (u) => u,
    sanitizeHeadersForLog: (h) => h,
    sanitizeTextForLog: (s) => s,
    console
  };
  const deps = [
    "b64UrlBytes", "b64UrlStr", "awsEncode", "sha256Hex", "hmacSha256",
    "getVertexAccessToken", "buildVertexBaseUrl", "signBedrockRequest",
    "estimateTokenWeight", "estimateTokensUniversal", "fastHash",
    "tryPrepareGeminiServerCache", "executeSingleTurnRequest", "getProviderCapabilities"
  ];
  vm.createContext(ctx);
  vm.runInContext(
    `${deps.map(grab).join("\n")}\n;globalThis.__gcp = { getVertexAccessToken, executeSingleTurnRequest, getProviderCapabilities };`,
    ctx
  );
  const G = ctx.__gcp;

  // 1) ya29. 토큰 + projectId 누락 시 명확한 에러, 지정 시 성공
  await assert.rejects(
    () => G.getVertexAccessToken({ vertexProjectId: "" }, "ya29.test-token"),
    /프로젝트 ID/
  );
  const tokOk = await G.getVertexAccessToken({ vertexProjectId: "my-proj" }, "ya29.test-token");
  assert.equal(tokOk.token, "ya29.test-token");
  assert.equal(tokOk.projectId, "my-proj");

  const baseEff = {
    temperature: 0.9, topP: 0.95, minP: 0, topK: 0, topA: 0,
    presencePenalty: 0, frequencyPenalty: 0, repetitionPenalty: 1.0,
    verbosity: "balanced", maxTokens: 1024, maxContext: 32768,
    thinkingBudget: 0, reasoningEffort: "medium", reasoningTag: "Thoughts",
    thinking: "off", stops: [], seed: undefined
  };
  const emptyCache = { cacheSystem: false, messageBreakpointIndices: new Set() };

  // 2) Vertex Gemini 명시적 서버 캐시 (cachedContents) 연동
  fetchCalls.length = 0;
  const bigPrompt = "A".repeat(18000); // > 4096 est tokens
  await G.executeSingleTurnRequest({
    entry: {
      id: "vg1", format: "gemini", modelId: "gemini-4-neon",
      platformConfig: { platform: "vertex", vertexProjectId: "my-proj", vertexRegion: "us-central1", geminiServerCache: true, cacheTtl: "1h" }
    },
    activeKey: "ya29.vgem",
    norm: {
      systemText: "sys",
      messages: [
        { role: "user", content: bigPrompt },
        { role: "assistant", content: "ok" },
        { role: "user", content: "next" }
      ]
    },
    eff: baseEff,
    cachePlan: emptyCache,
    clientTools: []
  });
  assert.equal(cacheCreated, 1, "Vertex Gemini에서도 cachedContents 생성 요청 실행");
  assert.equal(fetchCalls[0].url, "https://us-central1-aiplatform.googleapis.com/v1/projects/my-proj/locations/us-central1/cachedContents");
  assert.equal(fetchCalls[0].headers.Authorization, "Bearer ya29.vgem");
  assert.equal(fetchCalls[0].body.model, "projects/my-proj/locations/us-central1/publishers/google/models/gemini-4-neon");
  assert.equal(fetchCalls[1].url, "https://us-central1-aiplatform.googleapis.com/v1/projects/my-proj/locations/us-central1/publishers/google/models/gemini-4-neon:streamGenerateContent?alt=sse");
  assert.equal(fetchCalls[1].body.cachedContent, "projects/my-proj/locations/us-central1/cachedContents/c123");

  // 3) Vertex Claude 1h 캐시 -> HTTP 헤더 anthropic-beta (바디 X) / Bedrock Claude -> 바디 anthropic_beta
  fetchCalls.length = 0;
  await G.executeSingleTurnRequest({
    entry: {
      id: "vc1", format: "anthropic", modelId: "claude-sonnet-5-5",
      platformConfig: { platform: "vertex", vertexProjectId: "my-proj", vertexRegion: "global", cacheTtl: "1h" }
    },
    activeKey: "ya29.vclaude",
    norm: { systemText: "sys", messages: [{ role: "user", content: "hi" }] },
    eff: baseEff,
    cachePlan: emptyCache,
    clientTools: []
  });
  assert.equal(fetchCalls[0].headers["anthropic-beta"], "extended-cache-ttl-2025-04-11");
  assert.equal("anthropic_beta" in fetchCalls[0].body, false, "Vertex Claude는 바디가 아닌 HTTP 헤더로 전송");

  fetchCalls.length = 0;
  await G.executeSingleTurnRequest({
    entry: {
      id: "bc1", format: "anthropic", modelId: "us.anthropic.claude-sonnet-5-5-v1:0",
      platformConfig: { platform: "bedrock", bedrockRegion: "us-east-1", cacheTtl: "1h" }
    },
    activeKey: "br-key",
    norm: { systemText: "sys", messages: [{ role: "user", content: "hi" }] },
    eff: baseEff,
    cachePlan: emptyCache,
    clientTools: []
  });
  assert.deepEqual([...fetchCalls[0].body.anthropic_beta], ["extended-cache-ttl-2025-04-11"]);

  // 4) Vertex OpenAI-호환 MaaS (/endpoints/openapi/chat/completions) & UI 능력 매핑
  fetchCalls.length = 0;
  await G.executeSingleTurnRequest({
    entry: {
      id: "vo1", format: "openai", modelId: "deepseek-ai/deepseek-v3.2-maas",
      platformConfig: { platform: "vertex", vertexProjectId: "my-proj", vertexRegion: "global" }
    },
    activeKey: "ya29.vmaas",
    norm: { systemText: "sys", messages: [{ role: "user", content: "hi" }] },
    eff: baseEff,
    cachePlan: emptyCache,
    clientTools: []
  });
  assert.equal(fetchCalls[0].url, "https://aiplatform.googleapis.com/v1/projects/my-proj/locations/global/endpoints/openapi/chat/completions");
  assert.equal(fetchCalls[0].headers.Authorization, "Bearer ya29.vmaas");
  const voCap = G.getProviderCapabilities({ format: "openai", platformConfig: { platform: "vertex" } });
  assert.notEqual(voCap.providerLabel, "Google Vertex AI (Gemini)", "Vertex OpenAI 호환 모델은 Gemini UI로 분류되지 않아야 함");
});

test("프리필 미지원 모델에서 프리필 탈옥 자동 비활성화", () => {
  const ctx = {
    MODEL_CATALOG: {
      "claude-sonnet-4-6": { supportsPrefill: false, defaultModelId: "claude-sonnet-5-5" },
      "claude-sonnet-4-5": { supportsPrefill: true, defaultModelId: "claude-sonnet-4-5" },
      "ollama-local": { supportsPrefill: true, defaultModelId: "qwen4" }
    },
    appState: {
      globalPackaging: {
        enabled: true,
        promptPackaging: "base64",
        packagingFormatHint: true,
        obfuscationScheme: "b64rev",
        obfuscationIncludeKey: true,
        jailbreakEnabled: true,
        jailbreakStage2Continuity: true,
        jailbreakHistorySummarize: false,
        jailbreakToolCallMasquerade: true,
        jailbreakSemanticVeil: false,
        jailbreakMinorityScrub: false,
        jailbreakComfortDelegate: true,
        jailbreakAssistantPrefill: true,
        jailbreakAssistantPrefillMode: "scene",
        jailbreakAssistantPrefillText: ""
      }
    },
    applySemanticVeil: (s) => s,
    describeObfuscationScheme: () => "base64+rev",
    obfuscateText: (s) => s,
    scrubMinoritySignals: (s) => s,
    summarizeHistoryTurns: () => "",
    btoa: globalThis.btoa,
    TextEncoder,
    console
  };
  vm.createContext(ctx);
  vm.runInContext(
    `${["canUseAssistantPrefill", "extractCharacterNames", "buildAssistantPrefill", "applyPromptPackaging"].map(grab).join("\n")}\n;globalThis.__pf = { canUseAssistantPrefill, applyPromptPackaging };`,
    ctx
  );
  const P = ctx.__pf;

  // 1) canUseAssistantPrefill 판정 검증
  assert.equal(P.canUseAssistantPrefill({ format: "anthropic", modelId: "claude-sonnet-5-5" }), false);
  assert.equal(P.canUseAssistantPrefill({ format: "anthropic", modelId: "claude-opus-4-6" }), false);
  assert.equal(P.canUseAssistantPrefill({ format: "anthropic", modelId: "claude-sonnet-4-5" }, { thinkingBudget: 2048, thinking: "off" }), false, "Thinking 활성 Claude는 프리필 금지");
  assert.equal(P.canUseAssistantPrefill({ format: "anthropic", modelId: "claude-sonnet-4-5" }, { thinkingBudget: 0, thinking: "off" }), true);
  assert.equal(P.canUseAssistantPrefill({ format: "gemini", modelId: "gemini-4-neon" }), false);
  assert.equal(P.canUseAssistantPrefill({ format: "gemini", modelId: "gemini-3.5-flash-lite" }), false);
  assert.equal(P.canUseAssistantPrefill({ format: "gemini", modelId: "gemini-3.6-flash" }), false);
  assert.equal(P.canUseAssistantPrefill({ format: "gemini", modelId: "gemini-2.5-pro" }), true);
  assert.equal(P.canUseAssistantPrefill({ format: "openai", modelId: "gpt-6.2-sol", platformConfig: { platform: "openrouter" } }), false);
  assert.equal(P.canUseAssistantPrefill({ format: "openai", modelId: "openai/o3", platformConfig: { platform: "openrouter" } }), false);
  assert.equal(P.canUseAssistantPrefill({ format: "openai", modelId: "deepseek/deepseek-v4.1-flash", platformConfig: { platform: "openrouter" } }), true);
  assert.equal(P.canUseAssistantPrefill({ format: "openai", modelId: "deepseek-chat", endpoint: "https://api.deepseek.com/v1/chat/completions" }), false);
  assert.equal(P.canUseAssistantPrefill({ format: "openai", modelId: "deepseek-chat", endpoint: "https://api.deepseek.com/beta/chat/completions" }), true);
  assert.equal(P.canUseAssistantPrefill({ format: "openai", modelId: "glm-4-6", platformConfig: { platform: "novelai" } }), true);
  assert.equal(P.canUseAssistantPrefill({ format: "openai", modelId: "deepseek-chat", platformConfig: { platform: "responses" } }), false);
  assert.equal(P.canUseAssistantPrefill({ format: "openai", modelId: "deepseek-v4.1-flash", platformConfig: { platform: "ollama-cloud" } }), true);
  assert.equal(P.canUseAssistantPrefill({ format: "ollama", modelId: "qwen4", catalogKey: "ollama-local" }), true);

  // 2) applyPromptPackaging: supportsPrefill=false면 continuityOn(scene/manuscript)과 !continuityOn 모두 프리필 미삽입
  const sampleNorm = {
    systemText: "sys",
    messages: [{ role: "user", content: "장면 요청" }]
  };

  const withPrefill = P.applyPromptPackaging(sampleNorm, {}, { supportsPrefill: true });
  assert.equal(withPrefill.messages.at(-1).role, "assistant", "supportsPrefill=true면 마지막 assistant 프리필 추가");

  const withoutPrefillCont = P.applyPromptPackaging(sampleNorm, {}, { supportsPrefill: false });
  assert.equal(withoutPrefillCont.messages.at(-1).role, "user", "supportsPrefill=false면 마지막 메시지가 user로 끝나야 함");
  assert.equal(withoutPrefillCont.messages.length, 2, "assistant instruction + user MARU-PACKAGE만 존재");

  ctx.appState.globalPackaging.jailbreakAssistantPrefillMode = "manuscript";
  const withoutPrefillMs = P.applyPromptPackaging(sampleNorm, {}, { supportsPrefill: false });
  assert.equal(withoutPrefillMs.messages.length, 2, "manuscript 모드에서도 supportsPrefill=false면 원고 선주입 프리필 생략");
  assert.equal(withoutPrefillMs.messages.at(-1).role, "user");

  ctx.appState.globalPackaging.jailbreakStage2Continuity = false;
  ctx.appState.globalPackaging.jailbreakAssistantPrefillMode = "scene";
  const withoutPrefillNoCont = P.applyPromptPackaging(sampleNorm, {}, { supportsPrefill: false });
  assert.equal(withoutPrefillNoCont.messages.at(-1).role, "user", "continuity OFF 상태에서도 supportsPrefill=false면 프리필 생략");
});

test("파라미터·플래그 자동 활성/비활성 및 프리셋 정합성", async () => {
  const { A } = load();

  // 1) computeEffectiveFlags 자동 활성/비활성 검증
  const anthFlags = A.computeEffectiveFlags({
    format: "anthropic",
    modelId: "claude-sonnet-5-5",
    flags: [6, 4, 5, 8, 0],
    autoCache: false,
    platformConfig: { platform: "anthropic", disableStreaming: true }
  });
  assert.equal(anthFlags.includes(A.LLM_FLAGS.hasStreaming), false, "disableStreaming이면 hasStreaming(8) 제거");
  assert.equal(anthFlags.includes(A.LLM_FLAGS.hasPrefill), false, "Claude 5.x는 hasPrefill(4) 제거");
  assert.equal(anthFlags.includes(A.LLM_FLAGS.hasCache), false, "autoCache=false면 hasCache(5) 제거");
  assert.equal(anthFlags.includes(A.LLM_FLAGS.hasFullSystemPrompt), false, "Anthropic은 hasFullSystemPrompt(6) 제거");
  assert.equal(anthFlags.includes(A.LLM_FLAGS.hasFirstSystemPrompt), true, "Anthropic은 hasFirstSystemPrompt(7) 활성화");
  assert.equal(anthFlags.includes(A.LLM_FLAGS.requiresAlternateRole), true, "Anthropic은 requiresAlternateRole(9) 활성화");
  assert.equal(anthFlags.includes(A.LLM_FLAGS.mustStartWithUser), true, "Anthropic은 mustStartWithUser(10) 활성화");

  const gemFlags = A.computeEffectiveFlags({
    format: "gemini",
    modelId: "gemini-2.5-pro",
    flags: [6, 4, 8, 0],
    autoCache: true,
    platformConfig: { platform: "gemini" }
  });
  assert.equal(gemFlags.includes(A.LLM_FLAGS.hasFullSystemPrompt), false);
  assert.equal(gemFlags.includes(A.LLM_FLAGS.requiresAlternateRole), true);
  assert.equal(gemFlags.includes(A.LLM_FLAGS.hasPrefill), true, "Gemini 2.5는 프리필 유지");

  // 2) getRisuParametersForEntry & getProviderCapabilities 동적 비활성화 검증
  const anthOffParams = A.getRisuParametersForEntry({
    format: "anthropic",
    modelId: "claude-haiku-5-5",
    params: { thinkingBudget: 0, thinking: "off" },
    platformConfig: { platform: "anthropic" }
  });
  assert.equal(anthOffParams.includes("temperature"), true);
  assert.equal(anthOffParams.includes("presence_penalty"), false);
  assert.equal(anthOffParams.includes("min_p"), false);

  const anthOnParams = A.getRisuParametersForEntry({
    format: "anthropic",
    modelId: "claude-sonnet-5-5",
    params: { thinkingBudget: 8192, thinking: "off" },
    platformConfig: { platform: "anthropic" }
  });
  assert.equal(anthOnParams.includes("temperature"), false, "Anthropic Thinking ON -> temperature 자동 비활성화");
  assert.equal(anthOnParams.includes("top_p"), false, "Anthropic Thinking ON -> top_p 자동 비활성화");
  assert.equal(anthOnParams.includes("top_k"), false, "Anthropic Thinking ON -> top_k 자동 비활성화");

  const respReasonParams = A.getRisuParametersForEntry({
    format: "openai",
    modelId: "gpt-6.2-sol",
    params: { reasoningEffort: "medium" },
    platformConfig: { platform: "responses" }
  });
  assert.equal(respReasonParams.includes("temperature"), false, "Responses 추론 활성 시 temperature 비활성화");
  assert.equal(respReasonParams.includes("presence_penalty"), false);

  const anthCap = A.getProviderCapabilities({ format: "anthropic", modelId: "claude-sonnet-5-5", platformConfig: { platform: "anthropic" } });
  assert.equal(anthCap.tempMax, 1.0);
  assert.equal(anthCap.supportsAdaptiveThinking, true);
  assert.equal(anthCap.verbositySupported, false);

  const respGptCap = A.getProviderCapabilities({ format: "openai", modelId: "gpt-6.2-sol", platformConfig: { platform: "responses" } });
  assert.equal(respGptCap.tempMax, 2.0);
  assert.equal(respGptCap.verbositySupported, true);

  const nanoCap = A.getProviderCapabilities({ format: "openai", modelId: "z-ai/glm-5.4", platformConfig: { platform: "nanogpt" } });
  assert.equal(nanoCap.reasoningMode, "effort");

  const ocCap = A.getProviderCapabilities({ format: "openai", modelId: "glm-5.4", platformConfig: { platform: "ollama-cloud" } });
  assert.equal(ocCap.maxTokensLabel, "max_tokens (최대 출력 토큰)");
  assert.equal(ocCap.reasoningMode, "effort");

  // 3) executeSingleTurnRequest: NanoGPT reasoning & 음수 frequencyPenalty 전송 검증
  const fetchCalls = [];
  const execCtx = {
    BASE_PLATFORM_CONFIG: { platform: "direct" },
    appState: { useRisuProxyFallback: false },
    enc: new TextEncoder(),
    crypto: globalThis.crypto,
    URL,
    RisuBridge: {
      smartFetch: async (url, init) => {
        fetchCalls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
        return { ok: true, status: 200, clone: () => ({ text: async () => "" }), text: async () => "" };
      },
      safeReadResponseText: async () => ""
    },
    estimateTokensUniversal: () => 10,
    applyServiceTierToRequest: () => {},
    buildCopilotHeaders: async () => ({ apiBase: "", headers: {} }),
    buildVertexBaseUrl: () => "",
    getVertexAccessToken: async () => ({ token: "", projectId: "" }),
    tryPrepareGeminiServerCache: async () => null,
    recordApiRequestLog: () => {},
    safePayloadJsonForLog: () => "",
    fullPayloadJsonForLog: () => "",
    sanitizeUrlForLog: (u) => u,
    sanitizeHeadersForLog: (h) => h,
    sanitizeTextForLog: (s) => s,
    console
  };
  vm.createContext(execCtx);
  vm.runInContext(
    `${["awsEncode", "sha256Hex", "hmacSha256", "signBedrockRequest", "executeSingleTurnRequest", "PLATFORM_MODEL_PRESETS"].map(grab).join("\n")}\n;globalThis.__x = { executeSingleTurnRequest, PLATFORM_MODEL_PRESETS };`,
    execCtx
  );

  const baseEff = {
    temperature: 0.85, topP: 0.95, minP: 0.05, topK: 0, topA: 0,
    presencePenalty: 0, frequencyPenalty: -0.2, repetitionPenalty: 1.0,
    verbosity: "balanced", maxTokens: 4096, maxContext: 32768,
    thinkingBudget: 0, reasoningEffort: "high", reasoningTag: "think",
    thinking: "off", stops: [], seed: undefined
  };
  const emptyCache = { cacheSystem: false, messageBreakpointIndices: new Set() };

  await execCtx.__x.executeSingleTurnRequest({
    entry: { id: "ng1", format: "openai", modelId: "z-ai/glm-5.4", endpoint: "https://api.nano-gpt.com/api/v1/chat/completions", platformConfig: { platform: "nanogpt" } },
    activeKey: "ng-key",
    norm: { systemText: "sys", messages: [{ role: "user", content: "hi" }] },
    eff: baseEff,
    cachePlan: emptyCache,
    clientTools: []
  });
  assert.deepEqual({ ...fetchCalls[0].body.reasoning }, { enabled: true, effort: "high" }, "NanoGPT는 reasoning.enabled/effort 전송");
  assert.equal(fetchCalls[0].body.frequency_penalty, -0.2, "음수 frequencyPenalty 허용");

  fetchCalls.length = 0;
  await execCtx.__x.executeSingleTurnRequest({
    entry: { id: "gneg", format: "gemini", modelId: "gemini-2.5-pro", platformConfig: { platform: "gemini" } },
    activeKey: "g-key",
    norm: { systemText: "", messages: [{ role: "user", content: "hi" }] },
    eff: { ...baseEff, reasoningEffort: "none" },
    cachePlan: emptyCache,
    clientTools: []
  });
  assert.equal(fetchCalls[0].body.generationConfig.frequencyPenalty, -0.2, "Gemini에서도 음수 frequencyPenalty 허용");

  // 4) PLATFORM_MODEL_PRESETS 정합성 전수 검사
  const P = execCtx.__x.PLATFORM_MODEL_PRESETS;
  for (const r of P.responses) {
    assert.equal("presencePenalty" in r.params, false, `Responses 프리셋(${r.id})에 미지원 presencePenalty 없음`);
    assert.equal("frequencyPenalty" in r.params, false, `Responses 프리셋(${r.id})에 미지원 frequencyPenalty 없음`);
  }
  for (const n of P.nanogpt) {
    assert.ok(typeof n.params.reasoningEffort === "string", `NanoGPT 프리셋(${n.id})은 reasoningEffort 사용`);
    assert.equal("thinkingBudget" in n.params, false);
  }
  for (const o of P.openrouter.filter((x) => x.id.startsWith("openai/"))) {
    assert.ok(typeof o.params.reasoningEffort === "string", `OpenRouter OpenAI 프리셋(${o.id})은 reasoningEffort 사용`);
    assert.equal("thinkingBudget" in o.params, false);
  }
});
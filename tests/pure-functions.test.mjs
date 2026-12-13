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
  "providerLabelOwners", "pickProviderLabel", "createRegisteredEntryHandler", "registerAllProviders",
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
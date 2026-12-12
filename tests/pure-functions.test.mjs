// 플러그인 본체(IIFE)에서 순수 함수만 떼어 내 vm 샌드박스에서 실행하는 회귀 테스트.
// RisuAI 런타임 없이 돌릴 수 있는 부분(토큰 추정·언어 감지·영수증·캐시 탐정·블록 분류·라우터·모델 등록)을 검증한다.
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
  "diagnoseBreakCause", "computeCacheBreakpoints", "classifyPromptBlockItem", "createRouterHandler", "fmtTok",
  "providerLabelOwners", "pickProviderLabel", "createRegisteredEntryHandler", "registerAllProviders"
];

function load() {
  const ctx = {
    appState: { uiLanguage: "auto", promptLanguage: "auto", routers: [], entries: [{ id: "e0" }] },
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

test("자동 배역 라우터", async () => {
  const { A, ctx } = load();
  ctx.appState.routers = [{ id: "r1", keywordPattern: "Battle, 전투", shortLimitChars: 20, fastEntryId: "fast", heavyEntryId: "heavy" }];
  const route = async (txt) => (await A.createRouterHandler("r1")({ prompt_chat: [{ role: "user", content: txt }] })).routedTo;
  assert.equal(await route("안녕"), "fast");
  assert.equal(await route("BATTLE start"), "heavy", "키워드는 대소문자 무시");
  assert.equal(await route("가".repeat(21)), "heavy", "기본 단위는 글자 수 (설정 화면과 일치)");
  ctx.appState.routers[0].shortLimitUnit = "tokens";
  assert.equal(await route("가".repeat(21)), "fast", "토큰 기준을 고르면 21자 ≈ 13토큰");
  const missing = await A.createRouterHandler("nope")({ prompt_chat: [] });
  assert.match(missing.content, /찾을 수 없어요/);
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
  ctx.appState.routers = [{ id: "r1", name: "일상·하이라이트", enabled: true }];

  for (let i = 0; i < 20; i++) await A.registerAllProviders();
  assert.deepEqual(
    added,
    ["[마루] DeepSeek V4.1 Flash", "[마루] DeepSeek V4.1 Flash (2)", "[마루 자동배역] 일상·하이라이트"],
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

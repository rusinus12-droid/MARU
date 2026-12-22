// 플랫폼 공용 API 키 저장소의 순수 로직 회귀 테스트.
// 실제 요청 빌더는 RisuAI 런타임이 필요하므로, 저장소 해석·이관·저장 규칙만 vm에서 검사한다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SRC = readFileSync(new URL("../maru-provider-hub.js", import.meta.url), "utf8").split("\n");

function grab(name) {
  const re = new RegExp(`^  (?:async )?(?:function\\*? ${name}\\(|const ${name} = |let ${name} = )`);
  const s = SRC.findIndex((l) => re.test(l));
  if (s < 0) throw new Error(`선언을 찾지 못함: ${name}`);
  let snippet;
  if (/;\s*(\/\/.*)?\r?$/.test(SRC[s])) snippet = SRC[s];
  else {
    let e = s + 1;
    while (e < SRC.length && !/^ {2}[}\]];?\s*\r?$/.test(SRC[e])) e++;
    snippet = SRC.slice(s, e + 1).join("\n");
  }
  return snippet;
}

const NAMES = [
  "PLATFORM_CREDENTIAL_FIELDS",
  "PLATFORM_CREDENTIAL_PC_FIELDS",
  "PLATFORM_CRITICAL_CREDENTIAL_FIELD",
  "normalizePlatformKeys",
  "getPlatformKeyId",
  "getPlatformKeyRecord",
  "ensurePlatformKeyRecord",
  "isSharedPlatformKeyEnabled",
  "resolveEntryCredentialField",
  "getPlatformSecretOverrides",
  "getEffectivePlatformConfig",
  "getEntryEffectiveSecretValues",
  "entryHasLockedSecrets",
  "clearDraftSecretFields",
  "applySharedPlatformKeysToDraft",
  "commitSharedPlatformCredentials",
  "migratePlatformKeysFromEntries",
  "parseKeyList",
  "getAllEntryKeys"
];

function normalizePlatformIdStub(platform, format, endpoint) {
  if (platform && platform !== "direct") return platform;
  const ep = String(endpoint || "").toLowerCase();
  if (ep.includes("openrouter.ai")) return "openrouter";
  if (ep.includes("api.anthropic.com") || format === "anthropic") return "anthropic";
  if (ep.includes("generativelanguage.googleapis.com") || format === "gemini") return "gemini";
  return "openai";
}

function load() {
  const ctx = {
    appState: { entries: [], platformKeys: {} },
    normalizePlatformId: normalizePlatformIdStub,
    DIRECT_LLM_PROVIDERS: {},
    isEncryptedSecret: (value) => typeof value === "string" && value.startsWith("maru_enc_v1:"),
    URL,
    console
  };
  vm.createContext(ctx);
  vm.runInContext(`${NAMES.map(grab).join("\n")}\n;globalThis.__api = { ${NAMES.join(", ")} };`, ctx);
  return { A: ctx.__api, ctx };
}

function anthropicEntry(id, apiKey, extra = {}) {
  return {
    id,
    format: "anthropic",
    endpoint: "https://api.anthropic.com/v1/messages",
    apiKey,
    platformConfig: { platform: "anthropic", extraApiKeys: "", ...extra }
  };
}

test("공용 키가 모델 자체 키보다 우선하고, 개별 모드에서는 모델 키를 쓴다", () => {
  const { A, ctx } = load();
  const entry = anthropicEntry("a", "sk-own", { extraApiKeys: "sk-own-extra" });
  ctx.appState.entries = [entry];
  ctx.appState.platformKeys = { anthropic: { apiKey: "sk-shared", extraApiKeys: "sk-shared-extra" } };
  assert.equal(A.resolveEntryCredentialField(entry, "apiKey"), "sk-shared");
  assert.deepEqual([...A.getAllEntryKeys(entry)], ["sk-shared", "sk-shared-extra"]);

  entry.platformConfig.sharedPlatformKey = false;
  assert.equal(A.resolveEntryCredentialField(entry, "apiKey"), "sk-own");
  assert.deepEqual([...A.getAllEntryKeys(entry)], ["sk-own", "sk-own-extra"]);
});

test("공용 키 저장소가 비어 있으면 모델 키로 안전하게 폴백한다", () => {
  const { A, ctx } = load();
  const entry = anthropicEntry("a", "sk-own");
  ctx.appState.entries = [entry];
  ctx.appState.platformKeys = { anthropic: { apiKey: "   ", extraApiKeys: "" } };
  assert.equal(A.resolveEntryCredentialField(entry, "apiKey"), "sk-own");
  assert.deepEqual([...A.getAllEntryKeys(entry)], ["sk-own"]);
});

test("플랫폼 ID: direct 커스텀 주소는 호스트별로 분리한다", () => {
  const { A } = load();
  assert.equal(
    A.getPlatformKeyId({ format: "anthropic", endpoint: "https://api.anthropic.com/v1/messages", platformConfig: { platform: "direct" } }),
    "anthropic"
  );
  assert.equal(
    A.getPlatformKeyId({ format: "openai", endpoint: "https://openrouter.ai/api/v1/chat/completions", platformConfig: { platform: "direct" } }),
    "openrouter"
  );
  assert.equal(
    A.getPlatformKeyId({ format: "openai", endpoint: "https://my-proxy.example/v1/chat/completions", platformConfig: { platform: "direct" } }),
    "custom:my-proxy.example"
  );
  assert.equal(
    A.getPlatformKeyId({ format: "openai", endpoint: "https://api.openai.com/v1/chat/completions", platformConfig: { platform: "direct" } }),
    "openai"
  );
  assert.equal(
    A.getPlatformKeyId({ format: "openai", endpoint: "https://x", platformConfig: { platform: "vertex" } }),
    "vertex"
  );
});

test("요청용 platformConfig에 공용 Vertex/Bedrock 자격 증명이 덮어써진다", () => {
  const { A, ctx } = load();
  const entry = {
    id: "v",
    format: "openai",
    endpoint: "https://aiplatform.googleapis.com",
    apiKey: "",
    platformConfig: { platform: "vertex", vertexServiceAccountJson: "", vertexRegion: "global" }
  };
  ctx.appState.entries = [entry];
  ctx.appState.platformKeys = { vertex: { vertexServiceAccountJson: '{"type":"service_account"}' } };
  const effective = A.getEffectivePlatformConfig(entry);
  assert.equal(effective.vertexServiceAccountJson, '{"type":"service_account"}');
  assert.equal(effective.vertexRegion, "global");
  assert.equal(entry.platformConfig.vertexServiceAccountJson, "", "원본 설정은 변하지 않아야 함");

  entry.platformConfig.sharedPlatformKey = false;
  assert.equal(A.getEffectivePlatformConfig(entry).vertexServiceAccountJson, "");
});

test("이관: 한 플랫폼의 키가 모두 같으면 공용 키로 승격한다", () => {
  const { A, ctx } = load();
  ctx.appState.entries = [anthropicEntry("a", "sk-same"), anthropicEntry("b", "sk-same")];
  ctx.appState.platformKeys = {};
  A.migratePlatformKeysFromEntries();
  assert.equal(ctx.appState.platformKeys.anthropic.apiKey, "sk-same");
  assert.equal(ctx.appState.entries[0].platformConfig.sharedPlatformKey, undefined);
  assert.equal(ctx.appState.entries[1].platformConfig.sharedPlatformKey, undefined);
});

test("이관: 키가 서로 다르면 자동 통합하지 않고 개별 키 모드로 고정한다", () => {
  const { A, ctx } = load();
  ctx.appState.entries = [anthropicEntry("a", "sk-one"), anthropicEntry("b", "sk-two")];
  ctx.appState.platformKeys = {};
  A.migratePlatformKeysFromEntries();
  assert.equal(ctx.appState.platformKeys.anthropic, undefined);
  assert.equal(ctx.appState.entries[0].platformConfig.sharedPlatformKey, false);
  assert.equal(ctx.appState.entries[1].platformConfig.sharedPlatformKey, false);
});

test("이관: 암호화된 키는 자동 승격하지 않는다", () => {
  const { A, ctx } = load();
  ctx.appState.entries = [anthropicEntry("a", "maru_enc_v1:AAAA")];
  ctx.appState.platformKeys = {};
  A.migratePlatformKeysFromEntries();
  assert.equal(ctx.appState.platformKeys.anthropic, undefined);
});

test("저장: 공용 모드면 모델에서 비밀 값을 지우고 저장소로 옮긴다", () => {
  const { A, ctx } = load();
  const draft = {
    id: "a",
    format: "anthropic",
    endpoint: "https://api.anthropic.com/v1/messages",
    apiKey: " sk-shared ",
    platformConfig: { platform: "anthropic", sharedPlatformKey: true, extraApiKeys: "sk-extra" }
  };
  A.commitSharedPlatformCredentials(draft);
  assert.equal(ctx.appState.platformKeys.anthropic.apiKey, "sk-shared");
  assert.equal(ctx.appState.platformKeys.anthropic.extraApiKeys, "sk-extra");
  assert.equal(draft.apiKey, "");
  assert.equal(draft.platformConfig.extraApiKeys, "");

  const individual = { ...draft, apiKey: "sk-own", platformConfig: { ...draft.platformConfig, sharedPlatformKey: false, extraApiKeys: "own-extra" } };
  A.commitSharedPlatformCredentials(individual);
  assert.equal(ctx.appState.platformKeys.anthropic.apiKey, "sk-shared", "개별 키는 저장소를 건드리지 않는다");
  assert.equal(individual.apiKey, "sk-own");
});

test("초안 적용: 공용 키가 있으면 채우고, 플랫폼 전환 시 이전 값은 비운다", () => {
  const { A, ctx } = load();
  ctx.appState.platformKeys = { anthropic: { apiKey: "sk-shared" } };
  const draft = {
    id: "a",
    format: "anthropic",
    endpoint: "https://api.anthropic.com/v1/messages",
    apiKey: "sk-own",
    platformConfig: { platform: "anthropic", sharedPlatformKey: true, extraApiKeys: "own-extra" }
  };
  A.applySharedPlatformKeysToDraft(draft);
  assert.equal(draft.apiKey, "sk-shared");

  ctx.appState.platformKeys = {};
  A.applySharedPlatformKeysToDraft(draft, { clearWhenStoreEmpty: true });
  assert.equal(draft.apiKey, "", "공용 키가 없는 플랫폼으로 바뀌면 이전 키를 비운다");
  assert.equal(draft.platformConfig.extraApiKeys, "");

  const manual = { apiKey: "typed", platformConfig: { platform: "anthropic", vertexServiceAccountJson: "{}" } };
  A.clearDraftSecretFields(manual);
  assert.equal(manual.apiKey, "");
  assert.equal(manual.platformConfig.vertexServiceAccountJson, "");
});

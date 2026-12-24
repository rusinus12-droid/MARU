#!/usr/bin/env node
// 마루 플러그인 정적 점검 스크립트 (외부 의존성 없음)
//  1) node --check 로 문법 검사
//  2) 헤더 메타데이터(@name / @display-name / @version) 버전 일치 확인
//  3) IIFE 최상위 함수 중복 선언 탐지 (strict 모드에서도 조용히 덮어써지는 버그 방지)
//  4) 선언된 적 없는 함수 호출 탐지 (예: splitApiKeys 같은 오타·미정의 호출)
//  5) 병합 충돌 표식(<<<<<<< / >>>>>>>) 잔존 여부
import { readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_TARGETS = ["maru-provider-hub.js"];
const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const targets = (args.length ? args : DEFAULT_TARGETS).map((p) => resolve(ROOT, p));

// 브라우저/플랫폼 전역 및 내장 함수 (미정의 호출 검사에서 제외)
const KNOWN_GLOBALS = new Set([
  "Array", "Boolean", "Date", "Error", "JSON", "Map", "Math", "Number", "Object", "Promise", "Proxy",
  "Reflect", "RegExp", "Set", "String", "Symbol", "TypeError", "RangeError", "URL", "URLSearchParams",
  "Uint8Array", "Uint16Array", "Uint32Array", "Int32Array", "Float32Array", "ArrayBuffer", "DataView",
  "TextEncoder", "TextDecoder", "ReadableStream", "WritableStream", "TransformStream", "AbortController",
  "Blob", "File", "FileReader", "FormData", "Headers", "Request", "Response", "WeakMap", "WeakSet",
  "BigInt", "Intl", "atob", "btoa", "clearInterval", "clearTimeout", "console", "crypto", "decodeURI",
  "decodeURIComponent", "encodeURI", "encodeURIComponent", "escape", "unescape", "eval", "fetch",
  "isFinite", "isNaN", "parseFloat", "parseInt", "queueMicrotask", "requestAnimationFrame",
  "cancelAnimationFrame", "setInterval", "setTimeout", "structuredClone", "alert", "confirm", "prompt",
  "getComputedStyle", "matchMedia", "require", "import", "super", "Function", "AggregateError",
  "SyntaxError", "EvalError", "ReferenceError", "URIError", "globalThis", "Image", "Event",
  "CustomEvent", "MutationObserver", "ResizeObserver", "IntersectionObserver", "Notification",
  // RisuAI 플러그인 런타임 전역 (API 2.1 / 3.0)
  "addProvider", "getArg", "setArg", "getChar", "setChar", "risuFetch", "nativeFetch", "addRisuEventHandler",
  "addRisuScriptHandler", "removeRisuScriptHandler", "onUnload", "getDatabase", "setDatabase",
  // [v0.5.3] 텍스트→PDF 변환(캔버스 렌더)
  "OffscreenCanvas", "CanvasRenderingContext2D", "document", "window", "Node", "Element"
]);
const KEYWORDS = new Set([
  "if", "for", "while", "switch", "catch", "function", "return", "typeof", "await", "new", "delete",
  "void", "in", "of", "do", "else", "try", "with", "yield", "case", "async", "instanceof", "throw"
]);

let failed = false;
const fail = (msg) => { failed = true; console.error(`  ✖ ${msg}`); };
const warn = (msg) => console.warn(`  ⚠ ${msg}`);
const ok = (msg) => console.log(`  ✔ ${msg}`);

// 직전까지 출력된 코드로 보아 이 위치의 `/`가 나눗셈이 아니라 정규식 시작인지 판정
function isRegexStart(prev) {
  const trimmed = prev.replace(/\s+$/, "");
  if (!trimmed) return true;
  const last = trimmed[trimmed.length - 1];
  if ("([{,;:=!&|?+-*%<>~^".includes(last)) return true;
  return /(?:^|[^\w$])(?:return|typeof|instanceof|in|of|new|delete|void|throw|case|do|else|yield|await)$/.test(trimmed);
}

function stripStringsAndComments(src) {
  // 정밀 파서가 아닌 휴리스틱: 주석과 문자열 리터럴을 공백으로 치환해 오탐을 줄인다.
  // 템플릿 리터럴 내부 ${...} 표현식은 유지한다.
  let out = "";
  let i = 0;
  const n = src.length;
  const tplStack = [];
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (tplStack.length && tplStack[tplStack.length - 1] === 0 && c === "`") {
      tplStack.pop(); out += " "; i++; continue;
    }
    if (tplStack.length && tplStack[tplStack.length - 1] === 0) {
      if (c === "\\") { out += "  "; i += 2; continue; }
      if (c === "$" && d === "{") { tplStack.push(1); out += "${"; i += 2; continue; }
      out += c === "\n" ? "\n" : " "; i++; continue;
    }
    if (c === "/" && d === "/") { while (i < n && src[i] !== "\n") { out += " "; i++; } continue; }
    if (c === "/" && d === "*") {
      out += "  "; i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) { out += src[i] === "\n" ? "\n" : " "; i++; }
      out += "  "; i += 2; continue;
    }
    if (c === '"' || c === "'") {
      const q = c; out += " "; i++;
      while (i < n && src[i] !== q && src[i] !== "\n") { if (src[i] === "\\") { out += " "; i++; } out += " "; i++; }
      if (src[i] === q) { out += " "; i++; } // 줄바꿈에서 끊긴 경우(정규식 리터럴 등)는 줄 번호 보존을 위해 소비하지 않음
      continue;
    }
    if (c === "`") { tplStack.push(0); out += " "; i++; continue; }
    if (c === "/" && isRegexStart(out)) {
      // 정규식 리터럴: 문자 클래스 안의 / 와 이스케이프를 건너뛰며 끝 / 와 플래그까지 공백 처리
      out += " "; i++;
      let inClass = false;
      while (i < n && src[i] !== "\n") {
        const ch = src[i];
        if (ch === "\\") { out += "  "; i += 2; continue; }
        if (ch === "[") inClass = true;
        else if (ch === "]") inClass = false;
        else if (ch === "/" && !inClass) break;
        out += " "; i++;
      }
      if (src[i] === "/") { out += " "; i++; }
      while (i < n && /[a-z]/i.test(src[i])) { out += " "; i++; }
      continue;
    }
    if (tplStack.length && c === "{") { tplStack[tplStack.length - 1]++; out += c; i++; continue; }
    if (tplStack.length && c === "}") {
      const top = tplStack[tplStack.length - 1];
      if (top === 1) { tplStack.pop(); out += "}"; i++; continue; }
      tplStack[tplStack.length - 1]--; out += c; i++; continue;
    }
    out += c; i++;
  }
  return out;
}

function checkFile(file) {
  console.log(`\n▶ ${file.replace(ROOT, ".")}`);
  if (!existsSync(file)) { fail("파일이 없습니다"); return; }
  const src = readFileSync(file, "utf8");

  // 1) 문법
  const r = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  if (r.status !== 0) fail(`문법 오류\n${(r.stderr || "").split("\n").slice(0, 8).join("\n")}`);
  else ok("node --check 문법 통과");

  // 2) 헤더 메타데이터
  const meta = {};
  for (const line of src.split("\n").slice(0, 12)) {
    const m = /^\/\/@([\w-]+)\s+(.*)$/.exec(line.trim());
    if (m) meta[m[1]] = m[2].trim();
  }
  if (!meta.name || !meta.version) fail("헤더에 //@name 또는 //@version 이 없습니다");
  else {
    const dispVer = /v(\d+\.\d+\.\d+)/.exec(meta["display-name"] || "")?.[1];
    if (dispVer && dispVer !== meta.version) fail(`@display-name 버전(v${dispVer})과 @version(${meta.version})이 다릅니다`);
    else ok(`헤더 메타데이터: ${meta.name} @ ${meta.version}`);
  }

  // 3) 병합 충돌 표식
  const conflict = src.split("\n").findIndex((l) => /^(<{7}|>{7}|={7})(\s|$)/.test(l));
  if (conflict >= 0) fail(`병합 충돌 표식이 남아 있습니다 (${conflict + 1}줄)`);

  // 4) IIFE 최상위(2칸 들여쓰기) 함수 중복 선언
  const fnLines = new Map();
  src.split("\n").forEach((l, idx) => {
    const m = /^ {2}(?:async\s+)?function\*?\s+([A-Za-z_$][\w$]*)\s*\(/.exec(l);
    if (m) fnLines.set(m[1], [...(fnLines.get(m[1]) || []), idx + 1]);
  });
  const dups = [...fnLines].filter(([, lines]) => lines.length > 1);
  if (dups.length) dups.forEach(([name, lines]) => fail(`최상위 함수 중복 선언: ${name} (${lines.join(", ")}줄)`));
  else ok(`최상위 함수 ${fnLines.size}개, 중복 선언 없음`);

  // 5) 선언된 적 없는 함수 호출
  const code = stripStringsAndComments(src);
  const declared = new Set();
  const addAll = (re) => { for (const m of code.matchAll(re)) declared.add(m[1]); };
  addAll(/\bfunction\*?\s+([A-Za-z_$][\w$]*)/g);
  addAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)/g);
  addAll(/\bclass\s+([A-Za-z_$][\w$]*)/g);
  // 객체/클래스 메서드 축약 정의: `name(args) {` 형태로 줄이 시작하는 경우
  addAll(/^\s*(?:static\s+)?(?:async\s+)?\*?\s*([A-Za-z_$][\w$]*)\s*\([^()]*\)\s*\{/gm);
  addAll(/\bcatch\s*\(\s*([A-Za-z_$][\w$]*)/g);
  addAll(/([A-Za-z_$][\w$]*)\s*=>/g);
  for (const m of code.matchAll(/\b(?:const|let|var)\s*[{[]([^=]*?)[}\]]\s*=/g)) {
    for (const part of m[1].split(",")) {
      const name = part.split(":").pop().split("=")[0].replace(/[{}[\].\s]/g, "");
      if (name) declared.add(name);
    }
  }
  for (const m of code.matchAll(/(?:\bfunction\*?\s*[\w$]*\s*|(?:^|[^\w$.])\s*)\(([^()]*)\)\s*(?:=>|\{)/gm)) {
    for (const part of m[1].split(",")) {
      const name = part.split("=")[0].replace(/[{}[\].\s]/g, "").split(":").pop();
      if (/^[A-Za-z_$][\w$]*$/.test(name || "")) declared.add(name);
    }
  }
  const undeclared = new Map();
  code.split("\n").forEach((l, idx) => {
    for (const m of l.matchAll(/(^|[^\w$.?])([A-Za-z_$][\w$]*)\s*\(/g)) {
      const name = m[2];
      if (declared.has(name) || KNOWN_GLOBALS.has(name) || KEYWORDS.has(name)) continue;
      undeclared.set(name, [...(undeclared.get(name) || []), idx + 1]);
    }
  });
  if (undeclared.size) {
    [...undeclared].forEach(([name, lines]) =>
      fail(`선언되지 않은 함수 호출: ${name}() — ${lines.slice(0, 5).join(", ")}줄${lines.length > 5 ? " …" : ""}`)
    );
  } else ok("미정의 함수 호출 없음");
}

console.log("마루 플러그인 점검");
for (const t of targets) checkFile(t);
if (failed) {
  console.error("\n점검 실패 — 위 항목을 확인해 주세요.");
  process.exit(1);
}
console.log("\n모든 점검 통과");

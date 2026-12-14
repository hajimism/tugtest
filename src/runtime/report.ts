// Pure JUnit XML (Bun, Vitest, Playwright) and Jest JSON report parsers (zero filesystem I/O).
import { isAbsolute, relative } from "node:path";
import type { FailureKind } from "../core/types.ts";

export type Case = {
  file: string;
  /** The describes, outside in, then the test's own name. */
  path: string[];
  status: "pass" | "fail" | "skip";
  kind?: FailureKind;
  message?: string;
  ms: number;
};

export type RunResult = {
  /** The named tests that ran (skipped ones left out). */
  cases: Case[];
  /** Named test files that reported no test at all: they failed to load. */
  unloaded: string[];
  exitCode: number | null;
  /** tug stopped the run: it went past the time allowed. */
  killed: boolean;
  ms: number;
  /** The last lines printed by the runner. */
  tail: string;
};

const TIMEOUT = /timed? ?out|timeout\b.*exceeded|exceeded.*timeout/i;
const ASSERTION = /^(?:Error:\s*)?(?:AssertionError\b|expect\s*\()/;

export function failureKind(type: string, message: string): FailureKind {
  if (type === "TimeoutError") return "timeout";
  if (type === "AssertionError") return "assertion";
  if (TIMEOUT.test(message)) return "timeout";
  if (ASSERTION.test(message)) return "assertion";
  return "exception";
}

const unxml = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#10;/g, "\n")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&");

type XmlTag = {
  name: string;
  closing: boolean;
  selfClosing: boolean;
  attrs: Record<string, string>;
  start: number;
  end: number;
};

/** Quote-aware XML tag tokenizer: handles `>` and `=>` inside double- or single-quoted attributes. */
function scanXmlTags(xml: string): XmlTag[] {
  const tags: XmlTag[] = [];
  let i = 0;
  const n = xml.length;
  while (i < n) {
    const lt = xml.indexOf("<", i);
    if (lt < 0) break;
    if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt + 4);
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (xml.startsWith("<![CDATA[", lt)) {
      const end = xml.indexOf("]]>", lt + 9);
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (xml[lt + 1] === "?" || xml[lt + 1] === "!") {
      const gt = xml.indexOf(">", lt + 2);
      i = gt < 0 ? n : gt + 1;
      continue;
    }
    let j = lt + 1;
    let quote: string | null = null;
    while (j < n) {
      const ch = xml[j] as string;
      if (quote !== null) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === ">") {
        break;
      }
      j++;
    }
    if (j >= n) break;
    const raw = xml.slice(lt + 1, j).trim();
    const tagEnd = j + 1;
    i = tagEnd;
    if (!raw) continue;
    const closing = raw.startsWith("/");
    const selfClosing = !closing && raw.endsWith("/");
    const inner = raw.slice(closing ? 1 : 0, selfClosing ? -1 : undefined).trim();
    const space = inner.search(/\s/);
    const name = space < 0 ? inner : inner.slice(0, space);
    const attrs: Record<string, string> = {};
    if (!closing && space >= 0) {
      let k = space;
      while (k < inner.length) {
        while (k < inner.length && /\s/.test(inner[k] as string)) k++;
        if (k >= inner.length) break;
        const eq = inner.indexOf("=", k);
        if (eq < 0) break;
        const key = inner.slice(k, eq).trim();
        let vStart = eq + 1;
        while (vStart < inner.length && /\s/.test(inner[vStart] as string)) vStart++;
        const q = inner[vStart];
        if (q === '"' || q === "'") {
          const vEnd = inner.indexOf(q, vStart + 1);
          if (vEnd < 0) break;
          attrs[key] = unxml(inner.slice(vStart + 1, vEnd));
          k = vEnd + 1;
        } else {
          let vEnd = vStart;
          while (vEnd < inner.length && !/\s/.test(inner[vEnd] as string)) vEnd++;
          attrs[key] = unxml(inner.slice(vStart, vEnd));
          k = vEnd;
        }
      }
    }
    tags.push({ name, closing, selfClosing, attrs, start: lt, end: tagEnd });
  }
  return tags;
}

const FILE_LIKE = /\.[cm]?[jt]sx?$/;

type ReportNormalizeOptions = {
  baseDir?: string;
  root?: string;
  /** Optional realpath-resolved root (e.g. macOS `/private/var` vs `/var`). */
  realRoot?: string;
};

function stripLeadingPrivate(p: string): string {
  return p.startsWith("/private/") ? p.slice("/private".length) : p;
}

function normalizeCaseFile(raw: string, opts: ReportNormalizeOptions = {}): string {
  let f = raw.replaceAll("\\", "/").replace(/^\.\//, "");
  if (opts.root && isAbsolute(f)) {
    const candidates = [
      relative(opts.root, f),
      ...(opts.realRoot ? [relative(opts.realRoot, f)] : []),
      relative(stripLeadingPrivate(opts.root), stripLeadingPrivate(f)),
    ].map((r) => r.replaceAll("\\", "/"));
    const match = candidates.find((r) => !r.startsWith(".."));
    if (match !== undefined) f = match;
  }
  if (opts.baseDir) {
    const prefix = opts.baseDir.replaceAll("\\", "/").replace(/\/+$/, "");
    if (prefix && f && !isAbsolute(f) && f !== prefix && !f.startsWith(`${prefix}/`)) {
      f = `${prefix}/${f}`;
    }
  }
  return f;
}

/** Parses JUnit XML from Bun, Vitest, or Playwright into normalized Case records. */
export function parseJunit(xml: string, opts: ReportNormalizeOptions = {}): Case[] {
  const cases: Case[] = [];
  const stack: { name: string; file?: string }[] = [];
  let current: Case | undefined;
  let openFailure: { type: string; message: string; bodyStart: number } | undefined;

  for (const tag of scanXmlTags(xml)) {
    if (tag.name === "testsuite") {
      if (tag.closing) stack.pop();
      else if (!tag.selfClosing) {
        stack.push({
          name: tag.attrs.name ?? "",
          ...(tag.attrs.file ? { file: tag.attrs.file } : {}),
        });
      }
    } else if (tag.name === "testcase") {
      if (tag.closing) {
        if (current) cases.push(current);
        current = undefined;
        openFailure = undefined;
      } else {
        const stackFile = [...stack].reverse().find((s) => s.file)?.file;
        const classFile =
          tag.attrs.classname && FILE_LIKE.test(tag.attrs.classname)
            ? tag.attrs.classname
            : undefined;
        const outerNameFile =
          stack[0]?.name && FILE_LIKE.test(stack[0].name) ? stack[0].name : undefined;
        const rawFile = tag.attrs.file ?? stackFile ?? classFile ?? outerNameFile ?? "";
        const rawName = tag.attrs.name ?? "";
        // Bun emits nested <testsuite> per describe; Vitest/Playwright join describes in testcase name.
        const describes = stack.slice(1).map((s) => s.name);
        const path =
          describes.length > 0
            ? [...describes, rawName]
            : rawName.includes(" > ") || rawName.includes(" › ")
              ? rawName.split(/\s*(?:>|›)\s*/).filter(Boolean)
              : [rawName];
        const c: Case = {
          file: normalizeCaseFile(rawFile, opts),
          path,
          status: "pass",
          ms: Math.round(Number(tag.attrs.time ?? 0) * 1000),
        };
        if (tag.selfClosing) cases.push(c);
        else current = c;
      }
    } else if (current && tag.name === "skipped" && !tag.closing) {
      current.status = "skip";
    } else if (current && (tag.name === "failure" || tag.name === "error")) {
      if (!tag.closing) {
        const type = tag.attrs.type ?? "Error";
        const message = (tag.attrs.message ?? "").trim();
        current.status = "fail";
        current.kind = failureKind(type, message);
        current.message = (current.kind === "assertion" ? message : `${type}: ${message}`).slice(
          0,
          1000,
        );
        if (!tag.selfClosing) openFailure = { type, message, bodyStart: tag.end };
      } else if (openFailure) {
        if (!openFailure.message) {
          const body = unxml(xml.slice(openFailure.bodyStart, tag.start)).trim();
          const kind = failureKind(openFailure.type, body);
          current.kind = kind;
          current.message = (kind === "assertion" ? body : `${openFailure.type}: ${body}`).slice(
            0,
            1000,
          );
        }
        openFailure = undefined;
      }
    }
  }
  if (current) cases.push(current);
  return cases;
}

type JestJson = {
  testResults?: {
    name?: string;
    status?: string;
    assertionResults?: {
      ancestorTitles?: string[];
      title?: string;
      status?: string;
      duration?: number | null;
      failureMessages?: string[];
    }[];
  }[];
};

/** Parses Jest's native `--json --outputFile=<path>` report (zero extra plugins needed). */
export function parseJestJson(text: string, root: string, realRoot?: string): Case[] {
  let doc: JestJson;
  try {
    doc = JSON.parse(text) as JestJson;
  } catch {
    return [];
  }
  const cases: Case[] = [];
  for (const suite of doc.testResults ?? []) {
    const file = normalizeCaseFile(suite.name ?? "", {
      root,
      ...(realRoot ? { realRoot } : {}),
    });
    for (const a of suite.assertionResults ?? []) {
      const path = [...(a.ancestorTitles ?? []), a.title ?? ""];
      const ms = Math.round(Number(a.duration ?? 0));
      if (a.status === "passed") {
        cases.push({ file, path, status: "pass", ms });
      } else if (a.status === "failed") {
        const rawMsg = (a.failureMessages?.[0] ?? "").trim();
        const cleaned = rawMsg.replace(/^Error:\s*/, "");
        const type = /^(\w+Error):/.exec(rawMsg)?.[1] ?? "Error";
        const kind = failureKind(type, rawMsg);
        cases.push({
          file,
          path,
          status: "fail",
          kind,
          message: (kind === "assertion" ? cleaned : rawMsg).slice(0, 1000),
          ms,
        });
      } else {
        cases.push({ file, path, status: "skip", ms });
      }
    }
  }
  return cases;
}

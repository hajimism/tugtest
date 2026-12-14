// Shared domain types referenced across AST, runtime, ledger, engine, and command layers.

export type RunnerKind = "bun" | "vitest" | "jest" | "playwright";
export type RunnerOption = RunnerKind | "auto";
export type FailureKind = "assertion" | "exception" | "timeout";

export type Span = { start: number; end: number };
export type Edit = { start: number; end: number; text: string };
export type TestRef = { file: string; name?: string; raw: string };

export type BreakKind =
  | "delete-call"
  | "replace-call"
  | "delete-assignment"
  | "delete-property"
  | "delete-jsx-prop"
  | "return-early"
  | "drop-term"
  | "false"
  | "true"
  | "swap-order"
  | "ledger"
  // Hidden breaks (src/ast/hidden.ts): applied by tug guard only.
  | "drop-arg"
  | "undefined-arg"
  | "negate"
  | "swap-op"
  | "flip-compare"
  | "undefined-value";

export type Break = {
  kind: BreakKind;
  edit: Edit;
  /** The node the break is about: the candidate `tug find` groups it under. */
  site: Span;
  /** Human-readable action phrase (e.g. "deleting it", "replacing with undefined"). */
  doing: string;
  /** True when the break sits on a module boundary (imported call, payload prop, JSX prop). */
  boundary?: boolean;
};

export type BreakOutcome =
  | "detected"
  | "survived"
  | "invalid"
  | "timeout"
  | "slow"
  | "unstable"
  | "error";

export type Failure = {
  test: string;
  kind: FailureKind;
  message: string;
};

export type BreakResult = {
  kind: BreakKind;
  from: "generated" | "ledger" | "hidden" | "disclosed";
  doing: string;
  replaces: string;
  with: string;
  outcome: BreakOutcome;
  ms: number;
  runs: number;
  failures?: Failure[];
  note?: string;
};

export type JoinState = "held" | "survived" | "unreached" | "undetermined";
export type ClaimState = JoinState | "untested";

export type JoinResult = {
  adapted?: "structural" | "template";
  in: string;
  code: string;
  /** sha256 of the symbol's text when proved; a change means the claim needs proving again. */
  symbolHash: string;
  reached: boolean;
  /** Which sink heard the probe. */
  via: ("file" | "http")[];
  state: JoinState;
  breaks: BreakResult[];
};

export type ClaimResult = {
  id: string;
  state: ClaimState;
  reason?: string;
  /** When the tests fail with nothing broken: which ones. */
  failing?: Failure[];
  tests: string[];
  joins: JoinResult[];
};

export type Proof = {
  version: 1;
  commit?: string;
  dirty: boolean;
  startedAt: string;
  ms: number;
  testRuns: number;
  claims: ClaimResult[];
};

export type DisclosedBreak = {
  claim: string;
  in: string;
  code: string;
  kind: string;
  replaces: string;
  with: string;
  doing: string;
};

export const MARK: Record<ClaimState, string> = {
  held: "●",
  survived: "◍",
  unreached: "◌",
  untested: "○",
  undetermined: "?",
};

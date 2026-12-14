import { sha256Hex } from "../core/hash.ts";
import type { Claim, Problem } from "./schema.ts";

// Keep the check independent of git history so a shallow CI checkout can replay a claim.
export function captureKey(fix: string, target: string, code: string, prior: string) {
  const hash = sha256Hex(JSON.stringify([fix, target, code, prior])).slice(0, 16);
  return `fix-${fix.slice(0, 12)}#${hash}`;
}
export const isCaptured = (id: string) => /^defects\/fix-[0-9a-f]{12}#[0-9a-f]{16}$/.test(id);

export function captureProblem(c: Claim): Problem | undefined {
  if (!isCaptured(c.id)) return;
  const fix = /^defect ([a-f0-9]{40}|[a-f0-9]{64})$/.exec(c.source ?? "")?.[1];
  const seam = c.seams[0];
  const prior = seam?.breaks[0];
  if (
    fix &&
    c.seams.length === 1 &&
    seam?.code &&
    !seam.generate &&
    seam.breaks.length === 1 &&
    prior !== undefined &&
    c.id === `defects/${captureKey(fix, seam.in, seam.code, prior)}` &&
    c.tests.length > 0
  )
    return;
  return {
    level: "error",
    code: "E108",
    ledger: c.ledger,
    claim: c.id,
    message: "Captured defect no longer matches its historical edit or has no selected tests.",
    fix: "Restore the recorded source and inverse, or retire the claim with a reason and capture its replacement.",
  };
}

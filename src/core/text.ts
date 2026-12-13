// Pure text, line-offset, and display-width utilities shared across commands and formatters.

export const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();

export const truncateLine = (s: string, max = 60): string => {
  const t = oneLine(s);
  return t.length > max ? `${t.slice(0, max - 3)}…` : t;
};

export function lineAt(text: string, pos: number): number {
  let line = 1;
  for (let i = 0; i < pos && i < text.length; i++) if (text[i] === "\n") line++;
  return line;
}

export function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") starts.push(i + 1);
  return starts;
}

export function lineTextAt(text: string, pos: number): string {
  const a = text.lastIndexOf("\n", pos - 1) + 1;
  const b = text.indexOf("\n", pos);
  return text.slice(a, b === -1 ? text.length : b).trim();
}

export const width = (s: string): number =>
  [...s].reduce((w, ch) => w + ((ch.codePointAt(0) ?? 0) > 0xff ? 2 : 1), 0);

export const pad = (s: string, n: number): string => s + " ".repeat(Math.max(1, n - width(s)));

export const slug = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "seam";

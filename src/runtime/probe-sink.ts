// Runtime probe sinks: file sink I/O and local HTTP fallback server for browser environments.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

export type HttpSink = {
  url: string;
  hits: Set<number>;
  stop: () => void;
};

export function readHits(file: string): Set<number> {
  if (!existsSync(file)) return new Set();
  return new Set(readFileSync(file, "utf8").split(/\s+/).filter(Boolean).map(Number));
}

export function clearHits(file: string): void {
  writeFileSync(file, "");
}

export function startHttpSink(host = "127.0.0.1"): HttpSink {
  const hits = new Set<number>();
  const server = Bun.serve({
    hostname: host,
    port: 0,
    fetch(req) {
      const id = Number(new URL(req.url).pathname.split("/").pop());
      if (Number.isInteger(id)) hits.add(id);
      return new Response(null, { status: 204, headers: { "access-control-allow-origin": "*" } });
    },
  });
  return { url: `http://${host}:${server.port}/p`, hits, stop: () => server.stop(true) };
}

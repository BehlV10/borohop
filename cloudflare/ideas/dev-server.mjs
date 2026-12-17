// Local test server for the ideas Worker: runs src/index.js in Node against a SQLite file,
// with a small shim for the parts of Cloudflare's D1 API the Worker uses.
//   node cloudflare/ideas/dev-server.mjs [port] [dbFile]
// Organizer passcode for local testing: "dev-admin".
import http from "node:http";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import worker from "./src/index.js";

const port = Number(process.argv[2] || 8787);
const dbFile = process.argv[3] || join(tmpdir(), "borohop-ideas-dev.sqlite");
const sqlite = new DatabaseSync(dbFile);
sqlite.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));

class Stmt {
  constructor(sql, args = []) { this.sql = sql; this.args = args; }
  bind(...args) { return new Stmt(this.sql, args); }
  async first() { return sqlite.prepare(this.sql).get(...this.args) ?? null; }
  async all() { return { results: sqlite.prepare(this.sql).all(...this.args) }; }
  async run() {
    const r = sqlite.prepare(this.sql).run(...this.args);
    return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }
}
const DB = {
  prepare: sql => new Stmt(sql),
  async batch(stmts) {
    sqlite.exec("BEGIN");
    try { const out = []; for (const s of stmts) out.push(await s.run()); sqlite.exec("COMMIT"); return out; }
    catch (e) { sqlite.exec("ROLLBACK"); throw e; }
  },
};
const env = { DB, ADMIN_TOKEN: "dev-admin", IP_SALT: "dev", ALLOWED_ORIGINS: "" };

http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const request = new Request(`http://localhost:${port}${req.url}`, {
    method: req.method,
    headers: req.headers,
    body: ["GET", "HEAD"].includes(req.method) ? undefined : body,
  });
  const response = await worker.fetch(request, env);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(port, () => console.log(`borohop-ideas dev server on http://localhost:${port} (db: ${dbFile})`));

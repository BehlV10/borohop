// Cloudflare Worker: BoroHop ideas board. Anyone can suggest a hop and upvote others;
// suggestions stay hidden until an organizer approves them. Storage is a D1 database
// (schema.sql). See README.md to deploy.
//
// Public:
//   GET    /ideas?voter=<id>      approved ideas (open, planned, done), with `voted` for that browser
//   POST   /ideas                 { title, details?, borough?, link?, name? } -> pending suggestion
//   POST   /ideas/:id/vote        { voter }  upvote (idempotent)
//   DELETE /ideas/:id/vote        { voter }  remove upvote
// Organizers (Authorization: Bearer <ADMIN_TOKEN>):
//   GET    /admin/ideas           every idea, pending first
//   PATCH  /admin/ideas/:id       { status?, eventUrl? }
//   DELETE /admin/ideas/:id

const STATUSES = ["pending", "open", "planned", "done", "rejected"];
const PUBLIC_STATUSES = ["open", "planned", "done"];
const BOROUGHS = ["", "Manhattan", "Brooklyn", "Queens", "Bronx", "Staten Island", "Outside NYC"];
const LIMITS = {
  suggest: { max: 5, windowSec: 86400 }, // suggestions per network per day
  vote: { max: 60, windowSec: 3600 },    // vote changes per network per hour
};

const IDEA_COLUMNS = "i.id, i.title, i.details, i.borough, i.link, i.name, i.status, i.event_url AS eventUrl, i.votes, i.created_at AS createdAt";

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    try {
      const res = await route(request, env);
      for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
      return res;
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, err.status, cors);
      console.error(err);
      return json({ error: "Something went wrong" }, 500, cors);
    }
  },
};

async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const m = request.method;
  let match;

  if (path === "/" && m === "GET") return text("borohop-ideas: see /ideas\n");
  if (path === "/ideas" && m === "GET") return listIdeas(env, url.searchParams.get("voter"));
  if (path === "/ideas" && m === "POST") return suggest(request, env);
  if ((match = path.match(/^\/ideas\/(\d+)\/vote$/)) && (m === "POST" || m === "DELETE")) {
    return vote(request, env, Number(match[1]), m === "POST");
  }
  if (path.startsWith("/admin/")) {
    requireAdmin(request, env);
    if (path === "/admin/ideas" && m === "GET") return adminList(env);
    if ((match = path.match(/^\/admin\/ideas\/(\d+)$/))) {
      if (m === "PATCH") return adminUpdate(request, env, Number(match[1]));
      if (m === "DELETE") return adminDelete(env, Number(match[1]));
    }
  }
  throw new HttpError(404, "Not found");
}

/* ---------- public ---------- */

async function listIdeas(env, voter) {
  const voterId = validVoter(voter) ? voter : "";
  const placeholders = PUBLIC_STATUSES.map(() => "?").join(",");
  const { results } = await env.DB.prepare(
    `SELECT ${IDEA_COLUMNS}, (v.voter_id IS NOT NULL) AS voted
       FROM ideas i LEFT JOIN votes v ON v.idea_id = i.id AND v.voter_id = ?
      WHERE i.status IN (${placeholders})
      ORDER BY i.votes DESC, i.created_at DESC
      LIMIT 200`
  ).bind(voterId, ...PUBLIC_STATUSES).all();
  return json({ ideas: results.map(r => ({ ...r, voted: Boolean(r.voted) })) });
}

async function suggest(request, env) {
  const body = await readJson(request);
  // Honeypot: a hidden field people never see; bots fill it in. Pretend it worked.
  if (body.website) return json({ id: 0, status: "pending" }, 201);

  const title = clean(body.title, 80);
  if (title.length < 3) throw new HttpError(400, "Give your idea a title (at least 3 characters).");
  const details = clean(body.details, 500, true);
  const borough = BOROUGHS.includes(body.borough) ? body.borough : "";
  const name = clean(body.name, 40);
  const link = clean(body.link, 300);
  if (link && !/^https?:\/\/\S+$/i.test(link)) throw new HttpError(400, "The link should start with http:// or https://");

  await rateLimit(request, env, "suggest");
  const row = await env.DB.prepare(
    "INSERT INTO ideas (title, details, borough, link, name) VALUES (?, ?, ?, ?, ?) RETURNING id"
  ).bind(title, details, borough, link, name).first();
  return json({ id: row.id, status: "pending" }, 201);
}

async function vote(request, env, id, add) {
  const { voter } = await readJson(request);
  if (!validVoter(voter)) throw new HttpError(400, "Missing voter id");
  const idea = await env.DB.prepare("SELECT status FROM ideas WHERE id = ?").bind(id).first();
  if (!idea || !["open", "planned"].includes(idea.status)) throw new HttpError(404, "That idea isn't open for votes");

  await rateLimit(request, env, "vote");
  const change = add
    ? await env.DB.prepare("INSERT OR IGNORE INTO votes (idea_id, voter_id) VALUES (?, ?)").bind(id, voter).run()
    : await env.DB.prepare("DELETE FROM votes WHERE idea_id = ? AND voter_id = ?").bind(id, voter).run();
  if (change.meta.changes) {
    await env.DB.prepare(`UPDATE ideas SET votes = MAX(0, votes ${add ? "+" : "-"} 1) WHERE id = ?`).bind(id).run();
  }
  const { votes } = await env.DB.prepare("SELECT votes FROM ideas WHERE id = ?").bind(id).first();
  return json({ id, votes, voted: add });
}

/* ---------- organizers ---------- */

async function adminList(env) {
  const { results } = await env.DB.prepare(
    `SELECT ${IDEA_COLUMNS} FROM ideas i
      ORDER BY (i.status = 'pending') DESC, i.votes DESC, i.created_at DESC
      LIMIT 500`
  ).all();
  return json({ ideas: results });
}

async function adminUpdate(request, env, id) {
  const body = await readJson(request);
  const sets = [];
  const args = [];
  if (body.status !== undefined) {
    if (!STATUSES.includes(body.status)) throw new HttpError(400, "Unknown status");
    sets.push("status = ?"); args.push(body.status);
  }
  if (body.eventUrl !== undefined) {
    const eventUrl = clean(body.eventUrl, 300);
    if (eventUrl && !/^https?:\/\/\S+$/i.test(eventUrl)) throw new HttpError(400, "Event link should start with https://");
    sets.push("event_url = ?"); args.push(eventUrl);
  }
  if (!sets.length) throw new HttpError(400, "Nothing to update");
  const row = await env.DB.prepare(`UPDATE ideas SET ${sets.join(", ")} WHERE id = ? RETURNING id`).bind(...args, id).first();
  if (!row) throw new HttpError(404, "No such idea");
  return json({ ok: true });
}

async function adminDelete(env, id) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM votes WHERE idea_id = ?").bind(id),
    env.DB.prepare("DELETE FROM ideas WHERE id = ?").bind(id),
  ]);
  return json({ ok: true });
}

function requireAdmin(request, env) {
  const given = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!env.ADMIN_TOKEN || !timingSafeEqual(given, env.ADMIN_TOKEN)) throw new HttpError(401, "Wrong organizer passcode");
}

/* ---------- helpers ---------- */

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}
function text(body) {
  return new Response(body, { headers: { "content-type": "text/plain" } });
}

async function readJson(request) {
  try { return (await request.json()) || {}; } catch { throw new HttpError(400, "Expected a JSON body"); }
}

// Trim, collapse whitespace (keeping line breaks only where allowed), strip control characters, cap length.
function clean(value, max, multiline = false) {
  let s = String(value ?? "").replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, "");
  s = multiline ? s.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n") : s.replace(/\s+/g, " ");
  return s.trim().slice(0, max);
}

function validVoter(v) {
  return typeof v === "string" && /^[A-Za-z0-9-]{16,64}$/.test(v);
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Limits per network, keyed by a salted hash of the IP that changes daily (the raw IP is never stored).
async function rateLimit(request, env, action) {
  const { max, windowSec } = LIMITS[action];
  const ip = request.headers.get("CF-Connecting-IP") || "local";
  const day = new Date().toISOString().slice(0, 10);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${ip}|${env.IP_SALT || ""}|${day}`));
  const key = `${action}:${[...new Uint8Array(digest)].slice(0, 12).map(b => b.toString(16).padStart(2, "0")).join("")}`;
  const now = Math.floor(Date.now() / 1000);

  const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM hits WHERE key = ? AND at > ?").bind(key, now - windowSec).first();
  if (n >= max) throw new HttpError(429, action === "suggest" ? "That's a lot of ideas for one day! Try again tomorrow." : "Slow down a little and try again soon.");
  await env.DB.batch([
    env.DB.prepare("INSERT INTO hits (key, at) VALUES (?, ?)").bind(key, now),
    env.DB.prepare("DELETE FROM hits WHERE at < ?").bind(now - 86400),
  ]);
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
  const ok = allowed.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return ok ? {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  } : { Vary: "Origin" };
}

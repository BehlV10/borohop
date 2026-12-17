// Cloudflare Worker: dispatches BoroHop's GitHub workflows on a cron, as a backup
// to GitHub Actions' own scheduler. See wrangler.toml for setup.

const SYNC = "sync_meetup.yml";
const HEALTH = "sync_health.yml";

async function dispatch(env, workflow) {
  const res = await fetch(
    `https://api.github.com/repos/${env.GITHUB_REPO}/actions/workflows/${workflow}/dispatches`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.GITHUB_TOKEN}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "borohop-sync-trigger",
      },
      body: JSON.stringify({ ref: env.GITHUB_REF || "main" }),
    }
  );
  // GitHub answers 204 on success. A thrown error marks the cron invocation as failed in
  // the Cloudflare dashboard, where you can turn on failure notifications.
  if (res.status !== 204) {
    throw new Error(`Dispatch of ${workflow} failed: ${res.status} ${await res.text()}`);
  }
  return `${workflow} dispatched`;
}

export default {
  async scheduled(controller, env, ctx) {
    const workflow = controller.cron.startsWith("50 ") ? HEALTH : SYNC;
    ctx.waitUntil(dispatch(env, workflow).then(console.log));
  },

  // Visiting the Worker URL only reports status; it never triggers anything.
  async fetch() {
    return new Response("borohop-sync-trigger: runs on a cron schedule.\n", {
      headers: { "content-type": "text/plain" },
    });
  },
};

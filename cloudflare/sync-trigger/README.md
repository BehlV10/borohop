# BoroHop sync trigger (Cloudflare Worker)

GitHub Actions' scheduler can silently stop firing (it did on 28 Nov 2026). This Worker
calls the workflows' manual-run endpoint on its own cron, so the sync keeps going even then.

| Cron (UTC)     | Runs                                    |
| -------------- | --------------------------------------- |
| `7 7,19 * * *` | `sync_meetup.yml` (Meetup sync)         |
| `50 15 * * *`  | `sync_health.yml` (stall / failure check) |

## Deploy (once)

1. Create a fine-grained GitHub token: repository `BehlV10/borohop` only, permission
   **Actions: Read and write**.
2. From this folder:
   ```bash
   npx wrangler login
   npx wrangler secret put GITHUB_TOKEN
   npx wrangler deploy
   ```
3. Optional: in the Cloudflare dashboard, turn on notifications for Worker cron failures.

Email alerts come from GitHub: when either workflow fails, GitHub emails you
(Settings → Notifications → Actions → "Only notify for failed workflows").

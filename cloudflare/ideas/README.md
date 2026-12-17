# BoroHop ideas board (Cloudflare Worker + D1)

Backs the **💡 Ideas** view on the site: anyone can suggest a hop and upvote others.
New suggestions stay hidden until an organizer approves them.

- **Votes:** one per idea per browser (a random ID kept in localStorage), plus a per-network cap
  of 60 vote changes an hour. Good enough for a friendly group; not tamper-proof.
- **Suggestions:** max 5 per network per day, with a hidden honeypot field to catch bots.
- **Rate limits** use a salted hash of the IP that rotates daily; raw IPs are never stored.

## Deploy (once)

From this folder:

```bash
npx wrangler login
npx wrangler d1 create borohop-ideas            # paste the printed database_id into wrangler.toml
npx wrangler d1 execute borohop-ideas --remote --file=schema.sql
npx wrangler secret put ADMIN_TOKEN             # organizer passcode
npx wrangler secret put IP_SALT                 # any random string
npx wrangler deploy
```

Then put the Worker URL (e.g. `https://borohop-ideas.<you>.workers.dev`) in the
`borohop-ideas-api` meta tag in `index.html`. Until that's set, the Ideas view says the board
isn't connected yet.

## Moderating

On the site, open **💡 Ideas → Organizer** at the bottom and enter `ADMIN_TOKEN`. You can then
approve or reject pending suggestions, mark ideas **Planned** (with a link to the Meetup event)
or **Done**, and delete them.

## API

| Method | Path | Body | Notes |
| --- | --- | --- | --- |
| GET | `/ideas?voter=<id>` | | Approved ideas with `voted` for that browser |
| POST | `/ideas` | `{title, details?, borough?, link?, name?}` | Creates a pending suggestion |
| POST / DELETE | `/ideas/:id/vote` | `{voter}` | Add / remove an upvote |
| GET | `/admin/ideas` | | All ideas (Bearer `ADMIN_TOKEN`) |
| PATCH | `/admin/ideas/:id` | `{status?, eventUrl?}` | `pending`, `open`, `planned`, `done`, `rejected` |
| DELETE | `/admin/ideas/:id` | | |

Testing locally without a Cloudflare account: `node cloudflare/ideas/dev-server.mjs`
runs the Worker against a local SQLite file on port 8787.

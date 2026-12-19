# Deploying

Diffinitely runs as one container on the home lab, behind Pangolin. A
release tag builds an image to GHCR, and Watchtower on the home lab pulls
it. Nobody logs in to update it.

## Release

```sh
git tag v0.1.0 && git push origin v0.1.0
```

The `Release` workflow runs the checks, then builds
`ghcr.io/dkomeza/diffinitely` with the tags `0.1.0`, `0.1` and `latest`.
The home lab follows `latest`, so every release goes live within about five
minutes. Pushes to `main` publish nothing.

To hold a version, change the image in `compose.yaml` to a fixed tag such
as `:0.1.0` and run `docker compose up -d`. Watchtower updates a fixed tag
only if that tag itself is re-pushed, which a release never does.

## First setup

1. **GitHub App** (the existing `diffinitely` app, under Developer
   settings > GitHub Apps):
   - Webhook: active, URL `https://<host>/webhook`, and a new random secret
     of 32 characters or more (`openssl rand -hex 32`).
   - Repository permissions: Pull requests read and write, Checks read and
     write, Contents read, Issues read and write, Metadata read.
   - Events: Pull request, Pull request review comment, Issue comment,
     Check run.
   - Generate a private key and keep the `.pem`.
2. **Claude token**: run `claude setup-token` on any machine signed in to
   the Pro account and copy the token.
3. **Home lab**: in a folder of its own, put `compose.yaml` from this repo,
   the private key as `github-app.pem` (readable by uid 1000, the `node`
   user in the image), and a `.env`:

   ```sh
   GITHUB_APP_ID=123456
   GITHUB_WEBHOOK_SECRET=...
   CLAUDE_CODE_OAUTH_TOKEN=...
   ```

   Then `docker compose up -d`. `docker compose logs -f diffinitely` shows
   one JSON line per event and job; the first lines say `listening`.
4. **Image access**: the GHCR package starts private. Either make it public
   (package settings > Change visibility), or run
   `docker login ghcr.io` on the home lab with a token that has
   `read:packages`, so both Compose and Watchtower can pull.
5. **Pangolin**: add a resource for the container's port 3000. GitHub
   can't sign in to Pangolin, so add a bypass rule for the path `/webhook`
   only. Every delivery is checked against the webhook secret, and nothing
   else is exposed. `/healthz` can stay behind auth.
6. **Check**: the App's Advanced tab lists recent deliveries; the ping
   should show 202. Then open a test PR.

## Operating

- Data is the `diffinitely-data` volume: `jobs.db` (the queue, pruned of
  jobs finished more than 30 days ago) and `work/` (checkouts, cleared at
  every start).
- `docker compose stop` sends SIGTERM. Running reviews are aborted and run
  again at the next start; nothing is posted twice.
- To turn reviews off for one repo, add `.diffinitely.yml` with
  `enabled: false` on its default branch.

# Set Up a League Site with an AI Agent

This guide is for the AI agent. The person asked you for a fantasy baseball league site of their own: drafts, lineups,
waivers, trades, live scoring and standings. Do everything you can yourself and tell them in a line what you are doing.

**How sure this is.** The site's own part (from "Finish the Setup" on) and the Docker way are
tested from an empty database. A free site on Render with a free Supabase database was set up for real on December 28,
2026, in a browser. The API steps, Stripe Projects and Railway were written on December 22, 2026 from what those companies
publish and were not run. Read a company's current docs before you call its API, and go by them where they differ from
this page.

## Rules

1. The person signs in, agrees to terms, enters payment details and chooses passwords. You do not.
2. Everything needed is free. Before anything that costs money, say what it costs and wait for a yes.
3. Keep secrets out of the chat. Write them to a file only the person can read, such as `~/.league-site/env` with mode 600,
   and pass them from there. Never commit them, and never print them.
4. Make new projects. Never reuse or delete a database or service that was there before.

## Pick Where It Runs

- **On their own computer or server, with Docker.** One command, no accounts and no keys: go to
  "Their Own Computer or Server". Pick it when they want to try the site, or have a server.
- **Online for free, on Render and Supabase.** Start at "What You Need". Pick it when their league should play on it and they
  have no server.

## Their Own Computer or Server

Docker with Compose has to be there: check `docker compose version`. If it is not, ask before you install it.

1. In a new folder, get `compose.yaml` from the top of the [public repository](https://github.com/coach-meadow/fanranked-leagues). Read it before you run it.
2. On a server with a domain, also get `.env.example`, save it as `.env` and set `SITE_DOMAIN`. The domain has to point at
   the server first. On their own computer, leave this out.
3. `docker compose up -d`. It makes its own passwords and keys, in a Docker volume.
4. `docker compose logs site` prints the setup link with a one-time code. That code is your key to the site's setup tools:
   use it as `SETUP_CODE` in step 4 of this guide, "Finish the Setup". The site is at `http://localhost:8080`, or at their
   domain.

Steps 1 to 3 below are for the other way, so skip them. When you hand over, say that `docker compose down -v` deletes the
league, that updates are `docker compose pull` and `docker compose up -d`, and that a site at `localhost` opens only on
that computer.

## What You Need

| Setting | Where It Comes From |
|---|---|
| `DATABASE_URL` | Supabase, **Connect**, **Session pooler**, with the database password in it. Not the direct connection |
| `SUPABASE_SECRET_KEY` | Supabase, **Project Settings**, **API Keys**, starts with `sb_secret_` |
| `SUPABASE_PUBLISHABLE_KEY` | The same page, starts with `sb_publishable_` |
| `TOKEN_ENCRYPTION_KEY` | Make it: `openssl rand -hex 32`. Render's blueprint makes its own |
| `SETUP_CODE` | Make it: `openssl rand -hex 24`. Render's blueprint makes its own. It is your key to the site's setup tools |
| `PUBLIC_SITE_URL` | The site's full address. Render's free address needs none |

## 1. The Database (Supabase)

Use the first of these you can. All three make the same thing: one new, empty project.

- **Stripe Projects**, if the person has or wants a Stripe account. It signs them in to several companies from one place and
  puts the keys in `.env`. It is a developer preview.
  `stripe plugin install projects`, `stripe projects init`, `stripe projects catalog` to see what it offers, then
  `stripe projects add supabase/project`. Pick the free tier. It has a spending cap for each company: leave it on.
- **Supabase's Management API** (`https://api.supabase.com/v1`). The person makes an access token at
  supabase.com/dashboard/account/tokens and saves it to your file. Then:
  1. `GET /organizations` and ask which one if there are several.
  2. Make a database password of letters and numbers only, since symbols break the address:
     `openssl rand -hex 20`.
  3. `POST /projects` with `name`, the organization, `db_pass` and a region near the person. Wait until it is healthy.
  4. `GET /projects/{ref}/api-keys?reveal=true` for the publishable and secret keys. If there is no secret key, `POST` to
     the same path with `{"type":"secret","name":"default"}`.
  5. The Session pooler address is on the project's **Connect** panel. It looks like
     `postgresql://postgres.{ref}:{password}@aws-0-{region}.pooler.supabase.com:5432/postgres`. The start of the host name
     differs between projects, so read it rather than guess.
- **By hand.** Open supabase.com/dashboard/new for the person and walk them through [the README](README.md), step 1.

A free organization holds two active projects. Tell the person when both are taken. Do not pause one yourself.

## 2. The Server

### Render, Free

Render's API does not make free services, so the person presses one button. Open the **Deploy to Render** link from the
[README](README.md) for them. Render asks for one value, `SITE_KEY`, and makes the last two
settings itself. `SITE_KEY` is the first three settings above in one line with a space between them. Write that line to a
file for the person, so they can paste it without the chat seeing it. If you can use their browser, fill the
form in and let them press **Deploy Blueprint**.

When it is up, ask them to copy `SETUP_CODE` from the service's **Environment** page into your file. With a Render API
key you can read it yourself: `GET https://api.render.com/v1/services/{id}/env-vars`.

### Render Starter, $7 a Month

The same button works: afterwards the person changes the plan under **Settings**. Or make it with
`POST https://api.render.com/v1/services`: a `web_service` with the `docker` runtime, the `starter` plan,
`./league-site/Dockerfile`, health check `/healthz`, automatic deploys off, and every setting in the table.

### Railway, from $5 a Month

Railway has a command line and an MCP server (mcp.railway.com). Make a project and a service from the
[public repository](https://github.com/coach-meadow/fanranked-leagues).
Set the variable `RAILWAY_DOCKERFILE_PATH` to `league-site/Dockerfile`, give the service an address, set `PUBLIC_SITE_URL`
to it, and add every other setting in the table. The health check is `/healthz`.

### Their Own Domain

Optional, paid by the year. Search for the name and show the person the price for the first year and after. Buy it only on
their yes, through Cloudflare Registrar or wherever they like. Add the domain to the service (**Custom Domains** on Render),
create the DNS record the host asks for, and set `PUBLIC_SITE_URL` to `https://` and the domain. In Cloudflare, leave the
record as DNS only until the host has made its certificate.

## 3. Check It Is Up

`GET {site}/healthz` answers `{"status":"ok"}`. If it says `"settings"`, a setting is missing or wrong: `POST {site}/mcp`
says which, and where it comes from. A free Render site takes about a minute to wake.

## 4. Finish the Setup

The site has its own setup tools, an MCP server at `{site}/mcp`. Your key is `SETUP_CODE`.

With curl, which works at once:

```
curl -s {site}/mcp -H "Authorization: Bearer $SETUP_CODE" -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"setup_status","arguments":{}}}'
```

`"method":"tools/list"` lists every tool and what it takes. To add it to Claude Code instead:

```
claude mcp add --transport http league-site {site}/mcp --header "Authorization: Bearer $SETUP_CODE"
```

Then follow `setup_status`. It says what is next after every step:

1. `build_database`
2. `create_owner` with the person's name and email. It answers a one-time link. Give it to them straight away and do not
   open it: it is where they choose their password.
3. `load_players`, which runs for several minutes. Go on with the rest while it does.
4. `choose_values`, `name_site`, and the notices. The free choice for each needs nothing from them.
5. `start_league`, once the players are loaded. Ask how their league works, read `league_options`, and show them the
   preview before you make it.
6. `finish_setup`, once they have chosen their password. Your key stops working.

Your key also stops 48 hours after the owner's account is made, or when they press **Take over** on the site. They can make
you a new one on the site's setup page.

## 5. Hand It Over

Tell the person:

- The site's address, and the league's invite link for their managers.
- What they pay, by company, or that it is all free.
- That they should keep `TOKEN_ENCRYPTION_KEY` and the database password. Say which file they are in.
- On free plans: the site sleeps after 15 quiet minutes, and backups are theirs to download from **Site Health**.

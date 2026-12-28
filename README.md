# Fantasy Baseball League Site

Run your own fantasy baseball leagues on your own site: drafts, lineups, waivers, trades, live scoring and standings.
Free, with no ads and nothing locked.

![The draft room](docs/draft-room.png)

**[Try a sample league](https://www.fanranked.com/leagues/sample)** on FanRanked, which this code comes from.

## What You Get

- **Formats:** dynasty, keeper, redraft, salary cap contracts, best ball and guillotine
- **Scoring:** head-to-head points, categories, roto and season points, with your own weights
- **Drafts:** snake and auction, live or over several days, with auto-draft, trades during the draft and a TV board
- **Season:** daily or weekly lineups, bidding or priority waivers, trade review, playoffs, and box scores as games are played
- **Players:** every major and minor leaguer, updated daily from MLB's public feed, plus the college and high school players MLB clubs follow
- **Members:** an invite link and a password. Alerts by browser, Discord or email
- **Many leagues:** as many as you like on one site, each with its own commissioner
- **Yours:** your name, color, logo and domain, and a backup you can download at any time

| My Team | Setup |
|---|---|
| ![A team's page](docs/my-team.png) | ![The setup checklist](docs/setup.png) |

## Install

| | What You Need | Cost | Good For |
|---|---|---|---|
| [**On Your Computer**](#on-your-computer) | Docker | Free | Trying it in a few minutes |
| [**Online, for Free**](#online-for-free) | A browser and an email address | Free | One or two leagues |
| [**On Your Own Server**](#on-your-own-server) | Docker, a server and a domain | What the server costs | A site that never sleeps |

You can start on your computer and [move the league](#back-up-and-move) later.

**Or have an AI agent do it.** Give Claude Code, Codex, Cursor or another agent that can run commands
[SETUP-WITH-AI.md](SETUP-WITH-AI.md), and say "follow this guide to set up my league site".

### On Your Computer

Install [Docker Desktop](https://docs.docker.com/get-started/get-docker/), open a terminal in a new folder, and run:

```
curl -fsSLO https://raw.githubusercontent.com/coach-meadow/fanranked-leagues/main/compose.yaml
docker compose up -d
docker compose logs site
```

On Windows, or without `curl`, [download compose.yaml](https://github.com/coach-meadow/fanranked-leagues/releases/latest/download/compose.yaml) into the folder in place
of the first line.

The last line prints a link. Open it, and the setup takes you from there: it builds the database, makes your account, loads
the players and starts your first league. There is nothing to sign up for and no settings to fill in.

Only your own computer can open the site at `localhost`. For your league to play on it, put it online with one of the next
two.

### Online, for Free

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/coach-meadow/fanranked-leagues)

This uses the free plans of two companies: **Supabase** keeps the data and the sign-ins, and **Render** runs the site. You
never open a terminal.

#### 1. Make the Database (Supabase)

1. Sign up at [supabase.com](https://supabase.com) and press **New project**.
2. Pick a database password of **letters and numbers only**, and keep it for a minute. Symbols break the address you
   build in the next step.
3. When the project is ready, press **Connect** at the top and choose **Session pooler**. Copy the connection string and
   put your password where it says `[YOUR-PASSWORD]`. Use this one and not "Direct connection": the direct one needs a
   kind of network address (IPv6) that many hosts do not have.
4. Open **Project Settings**, then **API Keys**. You need two: the **publishable** key and the **secret** key. The secret
   key opens everything in the project, so paste it into Render and nowhere else.

#### 2. Put the Site Online (Render)

1. Sign up at [render.com](https://render.com).
2. Press the **Deploy to Render** button above and type any Blueprint Name. Render reads `render.yaml` and asks for one
   value, `SITE_KEY`. Paste all three into its box, one after another with a space between them: the Session pooler string
   with your password in it, the secret key and the publishable key.
3. Press **Deploy Blueprint** and wait for the build to finish. Your site's address is at the top of the page and ends in
   `.onrender.com`.

If a value is missing or wrong, the site's own page says which one and where to find it. Fix it in Render under
**Environment**.

#### 3. Prove It's Yours

Open your site. It asks for a one-time code, so that nobody who finds the address first can take it. In Render, open your
site, then **Environment**, and copy the value of `SETUP_CODE`.

The setup then takes you through the rest: it builds the database, makes your account, loads the players, names the site
and starts your first league.

### On Your Own Server

Any computer that stays on will do: a rented server with 2 GB of memory, or a machine at home. The same three
containers run the site, its database and its sign-in.

1. Buy a domain, and point it at the server with an **A record**.
2. On the server, install [Docker](https://docs.docker.com/engine/install/) and get the two files:

   ```
   curl -fsSLO https://raw.githubusercontent.com/coach-meadow/fanranked-leagues/main/compose.yaml
   curl -fsSL https://raw.githubusercontent.com/coach-meadow/fanranked-leagues/main/.env.example -o .env
   ```

3. Open `.env` and put your domain in `SITE_DOMAIN`.
4. Run `docker compose up -d`, then `docker compose logs site`, and open the link it prints.

The certificate for `https://` is made and renewed for you. Ports 80 and 443 have to be open to the internet. If you already
run a web server such as Nginx or Caddy, leave `COMPOSE_PROFILES` out and send your domain to port 8080.

<details>
<summary>Railway, Fly or another host that runs a Docker image</summary>

The image is `ghcr.io/coach-meadow/fanranked-leagues`. Bring a database from Supabase, since the sign-in is Supabase's, and set `DATABASE_URL`,
`SUPABASE_SECRET_KEY`, `SUPABASE_PUBLISHABLE_KEY`, `TOKEN_ENCRYPTION_KEY` (make one with `openssl rand -hex 32`) and
`PUBLIC_SITE_URL`. The site listens on `PORT`, or 5000. With no `SETUP_CODE` it prints its setup link in the log.

</details>

## Run Many Leagues

One site holds as many leagues as you like, each with its own commissioner, rules and members. A person has one account for
all of them. A company, a podcast or a group of friends can run one site for everybody.

Open **All Leagues** in your account menu:

- **Invite Someone to Run a League** makes a link. Whoever you send it to makes an account and starts their own league.
- **Who Can Start a League** is any member, or only the people you invite.
- The list has every league on the site. Opening one shows it as its commissioner sees it, so you can help.

For more than a league or two, use [your own server](#on-your-own-server) or a paid plan.

## Update

Your site tells you when a newer version is out: a line over every page, for you alone, and an email if the site sends email.
What changed is in the [change log](CHANGELOG.md). Download a backup from **Site Health** first.

| Where It Runs | How to Update |
|---|---|
| Docker | `docker compose pull` and then `docker compose up -d` |
| Render | Press **Manual Deploy** |

The site updates its own database as it starts. Pick a day with no draft.

**Did you change the code?** You can still take every new version. [UPDATING.md](UPDATING.md) says how, and an AI agent can
follow it for you.

## What the Site Connects To

**Data Sources**, in setup and in your account menu, shows every one of these on one page: what it is for, what is in use,
whether it is working and what else you could use.

| Source | From | Address |
|---|---|---|
| Player Values | Last season's stats, your spreadsheet or a FanRanked key | `www.fanranked.com`, with a key only |
| Projected Stats | Your spreadsheets | |
| Players and Rosters | MLB | `statsapi.mlb.com` |
| Box Scores and Stats | MLB | `statsapi.mlb.com` |
| Schedule and Lineups | MLB | `statsapi.mlb.com` |
| Injuries and Transactions | MLB | `statsapi.mlb.com` |
| First-Year Players | MLB | `statsapi.mlb.com` |
| Hitter Splits | Baseball Savant | `baseballsavant.mlb.com` |
| Hosting | Render, Railway or your own server | |
| Database | Supabase or your own server | Your own |
| Sign-In | Supabase or your own server | Your own |
| Browser Alerts | Each member's browser | The browser maker's own: Google, Apple, Mozilla or Microsoft |
| Discord | Discord, if you connect it | `discord.com`, `cdn.discordapp.com` |
| Email | Resend, if you connect it | `api.resend.com` |
| AI | Claude, if you add a key | `api.anthropic.com` |
| Update Notices | GitHub | `api.github.com` |
| Visitor Addresses | The lists Cloudflare, Google and Bing publish | `www.cloudflare.com`, `developers.google.com`, `www.bing.com` |
| Daily Count to FanRanked | This site, unless you switch it off | `www.fanranked.com` |

### Use Your Own Projections

Open **Data Sources**, press **Change** beside **Projected Stats**, and choose two CSV files: one of hitters, one of pitchers.
A projection site's own export usually works as it is. Each file needs a column named `Player`, `Name` or `MLB ID`, and these:

| File | Needs | Also Reads |
|---|---|---|
| Hitters | `AB`, or `PA` and `BB`; `H` or `AVG` | `G`, `2B`, `3B`, `HR`, `R`, `RBI`, `SB`, `CS`, `SO`, `HBP`, `SF`, `IBB`, `GDP` |
| Pitchers | `IP`; `ERA` or `ER` | `G`, `GS`, `W`, `L`, `SV`, `HLD`, `BS`, `QS`, `SO`, `BB`, `H`, `R`, `HR`, `HBP`, `WHIP`, `TBF`, `IBB` |

They show in the draft room, on player cards and on team pages as next season's stats. They do not set dollar values or draft
order: those come from **Player Values**. Rest-of-season projections during a season are not read yet. Only upload projections
you have the right to share with your league.

## What the Site Sends to FanRanked

Once a day the site tells FanRanked its version and how many leagues and teams it has, under a random id. It sends no names,
emails or web address. The switch is at the end of setup and in **Site Health**. The code is
[dailyCount.ts](league-site/server/health/dailyCount.ts).

A site started from FanRanked's Host Your Own page also sends its web address there until its owner has made an account, so
that page can show the button that opens the new site. FanRanked forgets the address two hours after it last hears it and
does not join it to the daily count. A site set up any other way never sends its address.

Each page also links to FanRanked at the bottom.

## Back Up and Move

Open **Site Health** and press **Download backup**. The file holds everything but passwords.

To move the league, or to put it back, start a new site and choose **Restore a backup** at **Build the Database** in its
setup. You choose a new password for yourself there. Everyone else gets a reset link from you, under **Members**.

With Docker, `docker compose down` stops the site and keeps your league. `docker compose down -v` deletes it for good.

## Alerts for Members

- **Browser alerts** work from the start on any site with `https://`. Each member turns them on in their team's settings.
- **Discord** is free. Setup lists what to copy from Discord's developer page and tries each key before it keeps it.
- **Email** needs an account at [resend.com](https://resend.com) and a domain name you own. Without a domain, Resend only
  sends to your own inbox. The site runs fine without email and hides its email choices.

## What the Free Plans Limit

Read on December 22, 2026, from search results that quote each company's own pages. Plans change, so follow the link
before you count on a number.

| Plan | Limit | What It Means for Your League |
|---|---|---|
| [Render Free](https://render.com/docs/free) | Sleeps after 15 minutes with no visitors, and takes up to a minute to wake | The first page after a quiet spell is slow. The site has your database wake it a couple of minutes before anything is due, such as a draft or a waiver run |
| | 750 hours a month for all your free sites together | Enough for one site that never sleeps. A second free site can use it up, and Render then stops both until the next month |
| | [512 MB of memory](https://render.com/docs/compute-plans) | |
| [Supabase Free](https://supabase.com/pricing) | 500 MB of database | |
| | Two active projects | |
| | [Pauses a project after a week with no activity](https://supabase.com/kb/faqs/platform/free-project-pausing), and keeps its data | The site calls its database every day once it is set up, which is meant to prevent this. If it happens anyway, press Restore in Supabase |
| | [Two sign-in emails an hour, and only to your own team](https://supabase.com/docs/guides/auth/rate-limits) | Members sign in with a password instead |
| [Resend Free](https://resend.com/docs/knowledge-base/what-is-resend-pricing) | 3,000 emails a month, 100 a day | |

## If Something Goes Wrong

| What You See | What to Do |
|---|---|
| Port 8080 is already in use | Put `SITE_PORT=8090` in a file named `.env` beside `compose.yaml` and start again |
| You lost the setup link | `docker compose logs site` prints it at each start until the site has an owner |
| The site lists missing settings | Its page says where each one comes from. On Render they are under **Environment** |
| A member forgot their password | Make them a reset link under **Members** |
| <a name="forgot-your-own-password"></a>Forgot Your Own Password | With Docker: `docker compose exec site node --env-file=/keys/site.env index.cjs reset-link you@example.com`. With Supabase: its dashboard, under **Authentication**, **Users** |
| Something else | `docker compose logs --tail 50 site`, then [open an issue](https://github.com/coach-meadow/fanranked-leagues/issues/new/choose) |

**Keep `TOKEN_ENCRYPTION_KEY`** if you use Render. It locks the Discord and email keys you save in setup. If you move the
site to a new Render service, copy the old value over, or enter those keys again. For your own domain on Render, add it
under **Settings**, **Custom Domains**, and set `PUBLIC_SITE_URL` to the full address.

## Working on the Code

To run your own changes, clone the repo and use `docker compose up -d --build`. To work faster you need Node 22 and any
empty Postgres, and `fakeSupabase.ts` stands in for the sign-in.

```
npm ci
npm run check        # typecheck
npm test
npm run build        # writes dist/league-site
npx tsx script/league-site/fakeSupabase.ts
```

Then start the site with `DATABASE_URL`, `SUPABASE_URL=http://127.0.0.1:5998`, `SUPABASE_SECRET_KEY=x`,
`SUPABASE_PUBLISHABLE_KEY=x`, `TOKEN_ENCRYPTION_KEY` and `PUBLIC_SITE_URL=http://localhost:5000` set:

```
node dist/league-site/index.cjs
```

| Folder | What It Holds |
|---|---|
| `league-site/` | The site itself: its first pages, setup, accounts, backups, and the tools an AI agent uses |
| `shared/hosted/` | The league rules: scoring, waivers, keepers, trades, auctions, drafts |
| `server/hosted/` | The same rules at work on the database |
| `client/src/pages/hosted/` | The league pages |
| `migrations/` | The database, from empty |

## Contributing

Bug reports, ideas and changes are welcome: [CONTRIBUTING.md](CONTRIBUTING.md). Report a security problem privately, as
[SECURITY.md](SECURITY.md) says.

This is the league code of [FanRanked](https://www.fanranked.com), written out from its private repo, baseball only. A
change that is accepted here goes into that repo by hand and comes back with the next version.

## License

[AGPL-3.0](LICENSE). You may run it, change it and share it. If you change it and other people use your site, offer them
your changed code. The FanRanked name and logo are not part of the license.

The fonts in `client/public/fonts` are Bebas Neue and Inter, under the
[SIL Open Font License](https://openfontlicense.org). Player and game facts are read from MLB's public addresses when your
site runs, and none are in this repo. This project is not affiliated with MLB.

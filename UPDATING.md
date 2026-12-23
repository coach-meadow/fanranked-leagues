# If You Changed the Code

You can change anything in this code and still take every new version. You keep your own linked copy on GitHub (a fork), and
Git puts the two sets of changes together. It stops only where you and the new version changed the same lines.

**You may not need to change the code.** The site's name, color, logo, domain, notices, player values, who can start leagues
and every league's rules are settings. They are kept in the database, and an update never touches them.

**Have an AI agent do it.** Open your copy in Claude Code, Codex, Cursor or another agent that can run commands, and say
"follow UPDATING.md to bring this copy up to the newest version".

## Once: Set Up Your Copy

1. Press **Fork** at the top of [the project's page](https://github.com/coach-meadow/fanranked-leagues).
2. Clone your fork, and tell it where new versions come from:

   ```
   git clone https://github.com/YOUR-NAME/fanranked-leagues
   cd fanranked-leagues
   git remote add upstream https://github.com/coach-meadow/fanranked-leagues
   ```

3. Run your copy in place of the ready-made one:

   | Where It Runs | How |
   |---|---|
   | Docker | In your clone, `docker compose up -d --build`. Do not run `docker compose pull`, which fetches the ready-made one |
   | Render | In your service's **Settings**, change the repository to your fork |

4. On your site, open **Site Health** and put your fork's address in **Source Code Link**. The [license](LICENSE) asks you to
   offer your visitors the code you run. The site still tells you about new versions of this project.

## Changes That Update Easily

- Put new code in new files, and touch the existing ones in as few lines as you can.
- Commit each change on its own, with a message that says why.
- Number your own database changes from `9001`, as in `migrations/9001_my_change.sql`. The site runs each file once as it
  starts, and numbers up to `9000` belong to the project. Add tables and columns; do not rename or remove the project's.
- If a change would help everyone, [send it in](CONTRIBUTING.md). Once it is in the project, you no longer carry it.

## Each New Version

Your site tells you when one is out. Pick a day with no draft.

1. On your site, open **Site Health** and press **Download backup**.
2. Read the [change log](CHANGELOG.md).
3. Bring the version into a branch of its own, so your running copy stays as it is until you are happy. Put the new version's
   number in place of `1.1.0`:

   ```
   git fetch upstream --tags
   git switch -c update-1.1.0
   git merge v1.1.0
   ```

4. If Git reports a conflict, `git status` lists the files. In each one, keep the new version's lines and put your change back
   on top of them. Then `git add` the files and `git commit`. `git merge --abort` puts everything back.
   For `package-lock.json`, take the new version's and rebuild it: `git checkout --theirs package-lock.json && npm install`.
5. Check it:

   ```
   npm ci
   npm run check
   npm test
   npm run build
   ```

6. Put it live:

   ```
   git switch main
   git merge update-1.1.0
   git push
   ```

   With Docker, run `docker compose up -d --build` next. Render builds it by itself, or when you press **Manual Deploy**.
7. Open **Site Health**. It shows the new version number.

With only a few changes you can press **Sync fork** on your fork's page on GitHub in place of steps 3 to 6. It brings in
everything on the project's main branch. Never press **Discard commits** there: it deletes your changes.

## If the New Version Goes Wrong

The database has been updated, so going back takes your backup as well as your old code. Put the old code back, start it on an
empty database, and choose **Restore a backup** in its setup. See [Back Up and Move](README.md#back-up-and-move).

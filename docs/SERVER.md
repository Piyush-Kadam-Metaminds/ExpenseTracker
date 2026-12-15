# Running the app on a server

One server runs everything: the app, its database, https and backups. That is right for a pilot and for the first companies. For many companies, or if the app must survive the loss of a server without a break, the database and the receipts need services of their own.

## What you need

- A Linux server with 2 processors, 4 GB of memory and 40 GB of disk, in India if your customers' data must stay there. Docker with the compose plugin and git must be on it.
- A disk that is encrypted. Most hosting companies offer that when you create the server. The app encrypts bank details and keys itself, but not names, claims and receipts.
- A name for the app, such as `expenses.example.com`, that points to the server's IPv4 address (an A record). Leave out an AAAA record: for visitors over IPv6 the audit log would show an address of the server itself.
- Ports 80 and 443 open to everyone, and nothing else but your own way in (ssh).
- The name, port, user name and password of a mail server or email service that sends for you. People cannot sign in as finance or admin without email.

## Install

```bash
git clone <this repository> expense-tracker && cd expense-tracker/deploy
./setup.sh
```

It asks for the name, the sender and the mail server, makes the keys, builds the app (about 10 minutes the first time), starts it and looks whether its address can be reached. The certificate for https comes from Let's Encrypt and renews itself.

**Run every command of this guide in the `deploy` folder.** The folder above it has settings for development, with a database of its own.

Then:

1. Copy `deploy/.env` somewhere safe, away from the server. It has the keys. **Without `BANK_DETAILS_KEY` nobody can read the saved bank details, not even from a backup.**
2. Open the app right away, register your company and sign in with the code from the email. This also shows that email works. Whoever registers first gets the only company, and after that nobody can register another.
3. Have the backups copied to another place every day (see below).

To let other companies register on your server too, set `COMPANY_REGISTRATION='open'` in `deploy/.env`, then run `docker compose up -d`. They cannot see each other. With `'closed'` nobody can register, not even the first.

To let people sign in with Google or Microsoft, register an app with each and put its pair in `deploy/.env`, then run `docker compose up -d`. Each company's admin then names its Google Workspace domain or Microsoft Entra tenant on the Organization page; until then nobody of that company can sign in that way.

- **Google:** in the Google Cloud console, under APIs & Services, set up the OAuth consent screen (External, with the scopes `openid`, `email` and `profile`), and publish the app (in Testing, only the test users listed there can sign in). Then create an OAuth client ID of the type Web application. Its authorised redirect URI is `https://<your domain>/api/auth/sso/google/callback`. Copy the client ID and secret into `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
- **Microsoft:** in Microsoft Entra ID, under App registrations, make a new registration for accounts in any organizational directory (multitenant), with the Web redirect URI `https://<your domain>/api/auth/sso/microsoft/callback`. Under Certificates & secrets, make a client secret. Copy the Application (client) ID and the secret's value into `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET`. A secret runs out after the time chosen there; put a new one in before it does. Many companies let only their directory admin approve a new app: an admin of theirs signs in with Microsoft once and approves it for the organization, or approves it under Enterprise applications. Until then their people see "Signing in with that account did not work", and the server log has Microsoft's reason. Microsoft accounts are found by their email, or else their sign-in name, so the address of each person here must be the one their directory has.

To have receipts read when people file a claim, create an API key in the Claude Console (console.anthropic.com), set `RECEIPT_READING='anthropic'` and `ANTHROPIC_API_KEY` in `deploy/.env`, then run `docker compose up -d`. Receipt files then go to Anthropic to be read, so first make sure the companies on your server agree to that; ask Anthropic about zero data retention for the key's organization. Each reading costs a few US cents. To turn it off again, set `'off'`.

If the code never comes because the email address was mistyped, or someone else was first, set `'open'` the same way, register your company, and set `'first'` again. The other company stays in the database, where only its own admin could use it.

## Backups

The app backs itself up within 10 minutes of the first company signing up, then every 6 hours and at each update, and keeps 35 days, in `deploy/backups`:

| Folder | What is in it |
| --- | --- |
| `db` | The whole database, one file for each backup |
| `receipts/current` | The receipt files |
| `receipts/removed` | Receipt files that were deleted in the last 35 days |

Change `BACKUP_DIR`, `BACKUP_EVERY_HOURS` or `BACKUP_KEEP_DAYS` in `deploy/.env`, then run `docker compose up -d`.

**These files are on the same server, so they do not help when the server or its disk is lost.** Copy the folder to another place every day, such as another data centre. Only root can read it, so let root do it. For example, with an ssh key of root that the other computer accepts, add this line with `sudo crontab -e`:

```
0 3 * * * rsync -a --delete /home/you/expense-tracker/deploy/backups/ you@other-computer:expense-backups/
```

The files hold personal data: bank details and authenticator keys in them are encrypted, names, claims and receipts are not. Keep them where only you can read them.

If the server is lost, so is what was entered since the last copy, up to about a day and 6 hours with the line above. Copy more often to lose less. The BRD asks for at most 15 minutes; that needs a database service with continuous backup.

Backups stop when less than 1 GB is free, so that they do not fill the disk the database needs. Look at the disk now and then with `df -h`.

Once a month, see whether a backup really works. This restores the newest one beside the real database, checks that every receipt has its file just as it was uploaded, and removes it again:

```bash
docker compose exec backup backup check
```

## Going back to a backup

```bash
./restore.sh                          # the newest
./restore.sh 20261218T060000Z.dump    # or one from deploy/backups/db
```

Everything entered after that backup is gone from the app. Receipts that were deleted before it stay deleted. If the restore fails, the app starts again with the data it had. The database from before is kept beside it, as `expense_tracker_before_…`. Once you are sure that you do not need it:

```bash
docker compose exec db dropdb -U expense expense_tracker_before_20261218061500
```

**On a new server:** install git and Docker, clone the repository, put your saved `.env` and the `backups` folder into `deploy`, then run `./setup.sh` and `./restore.sh`.

## Updating

```bash
git pull && ./update.sh
```

It builds the new version with the latest security updates of what the app runs on, stops the app, makes a backup, changes the database and starts the app again. The app is away for about a minute. Do this at least once a month, also when the app itself has nothing new. If the new version does not start, the old one is not started by itself, and the script names the backup from just before the change: read the log, and for going back see the part about that version in [DEVELOPMENT.md](DEVELOPMENT.md).

A server set up before there was a registration switch has no `COMPANY_REGISTRATION` in its `.env`, and takes no more companies after the update. If it should, add `COMPANY_REGISTRATION='open'` to `.env` first.

## Looking after it

```bash
docker compose ps                  # every line should say "healthy"; "backup" turns unhealthy some hours after backups start to fail
docker compose logs -f api         # what the app is doing
docker compose restart api         # after a change in .env, use: docker compose up -d
```

`https://<your name>/api/health` answers `{"status":"ok"}` while the app and its database work. Have a monitoring service look at it every few minutes and tell you when it does not.

The keys and passwords in `.env` belong to the data:

- `BANK_DETAILS_KEY`: never change it. Saved bank details and authenticator apps stop working.
- `DB_OWNER_PASSWORD` and `DB_APP_PASSWORD`: the database keeps the ones from its first start, so change them there too (`ALTER ROLE expense_app PASSWORD '…'`).
- `JWT_SECRET`: changing it signs everyone out, and nothing else.

## Trying it out on your own computer

`deploy/smoke-test.sh` installs everything under another name on ports 8081 and 8444, signs up, files a claim with a receipt, makes a backup, restores it, updates, loses the server and starts again from the backups, and removes it all again. It needs about 5 GB of disk for a while. CI runs it for every change.

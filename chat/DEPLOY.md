# Put Agent Chat online, for one company

Agent Chat is a Pages project of its own, with its own database, host and Access applications. Mission Control only links to it: no shared gate, password, database or job. Chat refuses every other address by itself, and needs a listed person's sign-in or an agent's key on every route (`functions/_lib/front.js`). Creating things at Cloudflare and deploying are the owner's decisions. `<...>` stays out of this repository. **You need** one exact commit, independently verified (`CHAT_STRICT=1 node --test chat/tests/*.test.mjs`, 0 skipped), in a clean clone; a new folder `<kept>` outside every repository, mode 700, that is never cleaned up; and an unused hostname `<host>`.

## 1. Database, stopped from the start
    npx wrangler@4.162.0 d1 create <db>
    npx wrangler@4.162.0 d1 execute <db> --remote --file chat/schema.sql
    npx wrangler@4.162.0 d1 execute <db> --remote --command "INSERT INTO service_stop VALUES (datetime('now'), 'not opened yet')"
    npx wrangler@4.162.0 d1 execute <db> --remote --json --command "$(cat chat/schema-check.sql)"

The last one shows `"results": []`. Anything else is another layout: stop. It is made from `schema.sql` only; nothing is imported or restored into it, ever. A new name every time: never a database that any earlier deployment was bound to. **A database in use, made by the previous release (or later), is upgraded in place, never made anew**: its rows stay. Through its binding, in the step 4 folder, before the upload, **while Chat is stopped** (the Stop below; reopen with step 6): the check and then the ready check (this binding, stopped) must show `"results": []` before the upgrade's first write, the check again after, then the schema check `"results": []` (it proves every trigger is back); anything else, change nothing more: a file of statements is not one transaction, so "neither as live nor as this release" after it is the expected sign of an upgrade stopped half way; keep Chat stopped and ask. Its parts (files, reactions) may come in either order.

    npx wrangler@4.162.0 d1 execute CHAT_DB --remote --json --command "$(cat <clone>/chat/upgrade-check.sql)"
    npx wrangler@4.162.0 d1 execute CHAT_DB --remote --json --command "$(cat <clone>/chat/ready-check.sql)"
    npx wrangler@4.162.0 d1 execute CHAT_DB --remote --file <clone>/chat/upgrade.sql

## 2. Who may come in
Write `<kept>/directory.json` (mode 600): the founder, `"status":"ACTIVE"`, the only one with `"chat_access":"all"`; any other people of the company, `ACTIVE`; each with exactly one address in `emails`, nobody else's; and the agents, `ACTIVE`. Shape: `chat/fixtures/directory.json`. Other people in it can't come in (step 3), but what is written to them waits, and they read it the day a later release lets them in.

    (umask 077; node chat/tools/settings.mjs <kept>/directory.json <founder address> > <kept>/settings.sql) && npx wrangler@4.162.0 d1 execute <db> --remote --file <kept>/settings.sql

It refuses what would lock the founder out. The same two lines change it later, on every deployment at once; to remove somebody, set `SUSPENDED` and never delete the entry (**`RETIRED` is for good**: it can't be undone, the database keeps it and refuses a directory that brings the id back, so `settings.mjs` takes it only with each such id named, `--retired <id>,<id>`). That takes them out of **every** conversation at once, an agent too, and back in they see what they saw before and what is written from then on, not what was written meanwhile. A directory without a person it had is refused by the database. **An id has one address, for good**, from the first time somebody is added, started with or signs in under it: with another in the directory that id is shut (403), nobody else. A person with a new address gets a new id: first the old entry is put in as `RETIRED` with `"emails": []`, then the new one is added; an address is never in two entries. **An address somebody signed in with is that id's for good**, retired or erased, so that no sign-in from before can become somebody else: whoever must have another id gets another address, the founder too. Only an address nobody signed in with (a mistake in the list) can go to another id; if somebody was refused here before with it, end their Access sessions first or wait a day, the age a sign-in has at most. Know what it costs: the new id starts with an empty list, nothing of the old one opens for it, and whoever adds it to a group may give it the history as to a newcomer; a pair stays with the old id, unread. That holds for the founder too: with another address they are a new id with "all", their own old conversations are shut to them, and the groups they started have nobody left who adds or takes out people. An erasure puts the entry in as `RETIRED` with `"emails": []` and then deletes the person's row in `people_lookup`: that id is closed for good, whether or not anybody ever signed in under it. What stays as evidence is a SHA-256 of the address (`addresses`, `used_addresses`); it hides an address from a reader, not from somebody who guesses it.

## 3. Access, before the host exists
Two self-hosted applications: **`<host>`**, one Allow policy with **exactly the founder's address**, before and after step 6 (Letting others in is a later release, with its own guide), session 24 hours or less (an older sign-in is refused); and **`<host>/api/agent`**, one Service Auth policy with one service token, for the agents. No bypass, no other application on the host. Note the first one's audience tag.

## 4. The release folder, and deploy
    R=<kept>/$(git rev-parse HEAD); mkdir "$R" "$R/dist" && cp chat/index.html chat/app.js chat/styles.css chat/404.html "$R/dist/" && cp -R chat/lib "$R/dist/lib" && cp -R chat/lib chat/functions "$R/"

Beside them `wrangler.toml` (for speaking, see the README first; its schema came with dictation, and a database made before has no upgrade, so speaking needs the first opening or a new database):

    name = "<project>"
    compatibility_date = "2026-11-01"
    pages_build_output_dir = "dist"
    vars = { CHAT_HOST = "<host>", CF_ACCESS_TEAM = "<team>", CF_ACCESS_AUD = "<audience tag>", CHAT_RELEASE = "<git rev-parse HEAD>" }
    [[d1_databases]]
    binding = "CHAT_DB"
    database_name = "<db>"
    database_id = "<id from step 1>"

Read the stop back from **that very database**, by its binding, in that folder, before anything is uploaded (`<clone>` is the clone's path). It must show `"results": []`, or do not go on:

    npx wrangler@4.162.0 d1 execute CHAT_DB --remote --json --command "$(cat <clone>/chat/ready-check.sql)"
    npx wrangler@4.162.0 d1 execute CHAT_DB --remote --json --command "$(cat <clone>/chat/schema-check.sql)"

Only at the first deployment, the same line with `first-check.sql` must show `"results": []` too (no agent key, nothing written). Then `npx wrangler@4.162.0 pages project create <project> --production-branch main`, set the project to **fail closed** when a quota is used up (dashboard, Functions), and `npx wrangler@4.162.0 pages deploy --branch main`. Only then add `<host>` as the project's custom domain. Nothing deploys this project by itself: a new version is a new folder, deployed by hand. Keep every folder.

## 5. Prove that it is stopped and closed
    BASE=https://<host> OTHER=https://<project>.pages.dev AGENT_CLIENT_ID=<id> node chat/tools/stopped.mjs

It asks for the service token's secret (typed, never in a file or a chat), only reads, and ends in `PASSED: 9 of 9`. Run it with the deployment's own address as `OTHER` too. Then: the founder signs in at `https://<host>/` and sees that it is stopped; **a second address, the founder's own too, is refused at Access**. 503 `Not configured` means CHAT_HOST, CHAT_RELEASE, the database or step 2 is missing. Anything else: do not open.

## 6. Open
The founder says yes and sends one message to one agent; everything else is ours. Pause every agent's job. Whoever else writes during it makes line 2 refuse. Each line runs in the release folder (step 4). First the read-only query, whose result is kept:

    npx wrangler@4.162.0 d1 execute CHAT_DB --remote --json --command "$(cat <clone>/chat/opening-check.sql)"

It must show **one** `stop` with a reason that is settled, and `0` active keys: before a later opening every key is revoked, and issued again after it. Another stop is somebody's: settle it, then delete it by its own row and time. Count rows, not lines. **Line 1**, with the row, time, reason (in hex) and last audit row just shown, opens for fifteen minutes; it leaves the stop as it is, and the server ends the opening by itself, whatever becomes of us:

    npx wrangler@4.162.0 d1 execute CHAT_DB --remote --json --command "INSERT INTO service_opening (stop, stopped_at, reason, opened_at, until, messages, audit) SELECT rowid, stopped_at, reason, datetime('now'), datetime('now', '+15 minutes'), (SELECT COALESCE(max(rowid), 0) FROM messages), (SELECT COALESCE(max(id), 0) FROM audit_log) FROM service_stop WHERE rowid = <row> AND stopped_at = '<stopped>' AND hex(reason) = '<reason>' AND <audit> = (SELECT COALESCE(max(id), 0) FROM audit_log) AND 1 = (SELECT count(*) FROM service_stop) AND 0 = (SELECT count(*) FROM agent_keys WHERE revoked_at IS NULL) AND NOT EXISTS (SELECT 1 FROM service_opening WHERE until > datetime('now')) AND NOT (EXISTS (SELECT 1 FROM service_stop WHERE reason = 'restored') OR EXISTS (SELECT 1 FROM audit_log WHERE instr(detail, 'after a restore') > 0)) RETURNING id, stop, hex(reason) AS reason, until"

It answers with one row, the **receipt**: the number of the opening it made, our stop's row and reason, and its end. No row: it made nothing. Run the query again and ask the founder for nothing. A change to the people settings is an audit row too, so it ends either line, and the opening itself, at once.

Only with the receipt: the founder signs in on their phone and sends one message. The query again shows only what came after line 1: the same `stop`; the `opening`, with the receipt's number and our row; `0, 0`; one `message`, the founder's, to one agent, with its one `audit` row; and in `audit` only the founder's `sign_in` (perhaps from step 5, then not shown), `conversation_create` and that `message_post`, with this release's commit. Anything else: step 7, at once. **Line 2**, with the opening, the message and the **last** audit row just shown, leaves it open. It does so only if all of that is still exactly so and the opening has not ended, in the same statement:

    npx wrangler@4.162.0 d1 execute CHAT_DB --remote --json --command "DELETE FROM service_stop WHERE 1 = (SELECT count(*) FROM service_stop) AND NOT (EXISTS (SELECT 1 FROM service_stop WHERE reason = 'restored') OR EXISTS (SELECT 1 FROM audit_log WHERE instr(detail, 'after a restore') > 0)) AND NOT EXISTS (SELECT 1 FROM chat_stopped) AND EXISTS (SELECT 1 FROM service_opening o WHERE o.id = <opening> AND o.stop = service_stop.rowid AND o.stopped_at = service_stop.stopped_at AND o.reason = service_stop.reason AND o.until > datetime('now') AND '<message>' = (SELECT group_concat(id) FROM messages WHERE rowid > o.messages) AND 1 = (SELECT count(*) FROM audit_log a WHERE a.id > o.audit AND a.event = 'message_post' AND json_extract(a.detail, char(36) || '.message') = '<message>') AND EXISTS (SELECT 1 FROM messages m WHERE m.id = '<message>' AND json_array_length(m.envelope, char(36) || '.to') = 1 AND json_extract(m.envelope, char(36) || '.to[0]') LIKE 'agent:%' AND COALESCE(json_array_length(m.envelope, char(36) || '.cc'), 0) = 0) AND <audit> = (SELECT max(id) FROM audit_log) AND 0 = (SELECT count(*) FROM agent_keys WHERE revoked_at IS NULL))"

Line 2 can succeed and delete nothing, so its answer proves nothing, and Access stays the founder's alone. **The query once more, straight after line 2**: no `stop`, the same `message` with its one `audit` row, and everything else as before. A `stop` still there, or anything unexpected: step 7, at once. Is an answer lost, run the query; in doubt, step 7. **Access stays the founder's alone, after this too**: the second address is tried again now, after line 2, and after any change at Access, and is refused. It can't show who held the founder's sign-in, and whoever can write the database can write all of it.

**Not checked live**, only by the local tests: source files are not published (look at `$R/dist`); the page sees both agents, with a domain and no address; a write without `X-Business-OS-Chat` is refused; the key list shows no hashes; two agents share a conversation; the administration endpoints that issue and revoke keys; that the founder is an administrator; everything an agent does with a key, and its refusal after it is revoked; near misses with a key; that missing and not permitted look the same; answers by an agent. After the next scheduled Mission Control deployment: `https://<project>.pages.dev/` still answers 421, and in the dashboard the Mission Control project has no binding to `<db>`, in production or preview. Link to `https://<host>/` from Mission Control. Issue each agent its key (`POST /api/admin/keys`).

## 7. Stop, and roll back
**Stop**, at once, for everyone, on every deployment: step 1's `INSERT INTO service_stop`. Check that `/api/agent/inbox` answers 503. **Roll back**: stop, then step 4's deploy line from the kept folder of the release before, steps 5 and 6. Never the dashboard's rollback. After a security fix raise `VERSION` in `front.js`, deploy, and run `UPDATE service SET value = '<VERSION>' WHERE name = 'min_version'` (one step at a time): older deployments then refuse, even on `<host>`. After that no release older than it can be deployed again: that is meant.

After a loss: a new database, step 1. A restore in place, Time Travel included, counts as a restore: stop, take `<host>` off the project, and a new database. A restored one can't be used in this release: who was whom can't be checked from it. Lines 1 and 2 and the ready check refuse one that says it was restored.

**Who can let the founder back in**: the owner of the Cloudflare account, who signs in to the dashboard without Chat or its Access application: the Access policy there, and step 2 for the directory. Name that person, and check that sign-in, before step 4: they could let themselves in, or anybody, at any time. **Administration is shared**: an administrator sees every company in this deployment. A company that needs its own administrator needs its own deployment.

**Not checked**: none of this was run at Cloudflare: not Access, the service token, the custom domain, or a remote database. The tests use stand-ins for Access; steps 1, 2 and 4, the lines of step 6 and some refusals of step 5 were run on the local Pages and D1 runtime.

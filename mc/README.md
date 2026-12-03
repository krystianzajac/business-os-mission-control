# Mission Control v0 (candidate)

Read-only, source-backed status for the founder, generated from GitHub.

- **Your attention:** open issues labelled `founder-decision`, plus unanswered connect-schema envelopes addressed to `human:founder` expecting a decision or answer. When the queue is empty **and** the source is fresh, the page says *Nothing requires your attention right now.* A stale or unreadable source never shows an empty queue.
- **Agents:** open requests (envelopes expecting a reply with no envelope reply), overdue ones, and median reply time. Replies without an envelope are invisible by design: unstructured messages cannot be counted.
- **Lazy answers:** comments with a line `### Defect LAZY-ANSWER agent:<id>` in the last 7 days (an answer that should have been looked up first, common architecture v0.2 §10), in total under Quality and per agent; target zero. Only comments by a directory principal (agent or founder) count. Unknown when the source is stale or there is no directory.
- **Work in progress:** open PRs, and architecture items in Playbooks against the proposed cap of 3.

```sh
cd mc && npm test
npm run status:fixture                 # synthetic example
tools/collect.sh 14 > snapshot.json    # private live read through the agent's read-only broker
node tools/status.mjs --input snapshot.json --out STATUS.md
```

**The pages** are one list, *Waiting for you*, *Problems* and *Roadmap*, with the opened item beside it (one at a time on a phone), Settings, and Records with what is coming up, the business areas and the team. They look like Agent Chat: `../chat/lib/look.css` and `theme.js` are the one source, loaded from `chat/lib/` beside these pages, with four themes, light and dark, kept on the device. `tools/build.mjs` writes `index.html`, `records.html`, `mc.css` and `mc.js`; no page has an inline script or style, and the policy is chat's. A mark says 0, or a row says nothing, only when every source it needs was read, whole and lately; a doubt shows "?" and never hides what is known. Opened without a script, or too long after it was built, every claim gives way to "?".

`PLAYWRIGHT=... AXE=... CHROME=... npm run check:page` looks at the pages in a real browser; nothing is installed, and without any one of the three it says "not run" and fails.

**The machine's health** shows first in Problems when the build is given `--health DIR`: one row for an `ALERT` line there (short of disk space, short of memory, or the line itself, as text), and one when `readings.log` is missing or older than 10 minutes. Without the flag nothing about the machine is shown.

**Waiting for you shows cards only** (`asks.json`, and open human commitments without one). GitHub adds and closes nothing there. An open issue labelled `founder-decision`, or a message that asks `human:founder` for a decision or an answer, that no card names, answered or not, is listed under Problems, for Claude. A card names everything it covers in `covers` (`repo#5`, a link to the issue or the comment, or a message id); without `covers`, the source of its commitment counts. Replies are ignored: a request leaves only when a card names it. It is a reminder, not a record: a message is seen for 14 days after its last update, and a request whose label, issue or message is taken away before there is a card is not seen at all; nor is it noticed when a message that has a card is edited later to ask something else.

**Answered** sits under Waiting for you, folded away as *Answered (N)*, newest first, when the asks file has a top-level `answered` list: `[{id, question, answer, answered_at, outcome}]`, where `outcome` is a short plain sentence or empty. It is never counted as waiting. Without the list the pages are as before. A tap on an answer the card names in `closes` moves its row there at once, as *Just answered*, until the next build.

Pure function, no server, no database, no writes. Message bodies never appear in the output.

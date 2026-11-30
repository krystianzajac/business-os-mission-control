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

Pure function, no server, no database, no writes. Message bodies never appear in the output.

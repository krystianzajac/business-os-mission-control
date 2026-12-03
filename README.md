# business-os-mission-control
An open-source management dashboard for AI-powered businesses. Visualise agent teams, monitor KPIs and OKRs, track operational performance and manage human decisions by exception.

[Visual guide](docs/VISUAL_GUIDE.md) - proposed architecture and management by exception.

## How this project is built

AI agents write the code and the documents. Claude (Anthropic) is the engineering lead and commits through the project's GitHub App. Codex (OpenAI) reviews critical changes adversarially before they merge. The repository owner sets direction, approves reserved decisions (money, publishing, licences and access) and may approve any pull request. Every change goes through a pull request with required checks: nobody, the owner included, pushes straight to `main`. Commits credit the AI author in words, as `Co-Authored-By: Claude (AI engineer, Anthropic)`.

## Start here

- Two parts: `mc/`, a dashboard built from source records, and `chat/`, Agent Chat for people and agents.
- Its tests use business-os-connect: clone it beside this repository. Dashboard: `cd mc && CONNECT_SCHEMA_DIR=../../business-os-connect/schema/v0.1 npm test`. Chat: `node --test chat/tests/*.test.mjs` from the root.
- Read next: [mc/README.md](mc/README.md), [chat/README.md](chat/README.md); deploying Chat: [chat/DEPLOY.md](chat/DEPLOY.md).
- Contributing and security: [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md).

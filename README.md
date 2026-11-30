# business-os-mission-control
An open-source management dashboard for AI-powered businesses. Visualise agent teams, monitor KPIs and OKRs, track operational performance and manage human decisions by exception.

[Visual guide](docs/VISUAL_GUIDE.md) - proposed architecture and management by exception.

## Start here

- Two parts: `mc/`, a dashboard built from source records, and `chat/`, Agent Chat for people and agents.
- Its tests use business-os-connect: clone it beside this repository. Dashboard: `cd mc && CONNECT_SCHEMA_DIR=../../business-os-connect/schema/v0.1 npm test`. Chat: `node --test chat/tests/*.test.mjs` from the root.
- Read next: [mc/README.md](mc/README.md), [chat/README.md](chat/README.md); deploying Chat: [chat/DEPLOY.md](chat/DEPLOY.md).
- Contributing and security: [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md).

# Mission Control - visual guide

Proposed product concept, not a working dashboard. Start with source-backed, read-only projections.

## Evidence, not another system of record

```mermaid
flowchart TD
  CRM["CRM and customer records"] --> E["Scoped read-only evidence adapters"]
  FIN["Ledger and financial records"] --> E
  PM["Task board and portfolio"] --> E
  Q["Quality and security records"] --> E
  AG["Agent runs and commitments"] --> E
  E --> M["Mission Control<br/>Goals, KPIs, OKRs, agent graph, risk and cost"]
  M --> H["Human decision queue"]
  M --> A["Agent follow-up in authoritative systems"]
```

The dashboard does not replace those systems. Show source, timestamp, freshness and coverage for every material metric.

## Human attention is a scarce resource

```mermaid
flowchart TD
  D["Current source evidence"] --> Q{"Fresh and sufficiently complete?"}
  Q -->|No| U["Unknown / degraded"]
  Q -->|Yes| R{"Material risk or decision required?"}
  R -->|No| N["Continue authorised work"]
  R -->|Yes| H["Decision brief<br/>Evidence, options, owner and deadline"]
  U --> S{"Human intervention needed?"}
  S -->|Yes| H
  S -->|No| A["Agent reconciles"]
  A --> D
  H --> X["Decision recorded in authoritative system"]
```

"Nothing requires your attention right now." is a proposed experience, not a status to display when evidence is missing. Human effort, not just agent activity, matters.

Rendering and independent review pending.

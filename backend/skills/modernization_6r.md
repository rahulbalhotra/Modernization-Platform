# TIME & 6R Application Modernization Rubric

Use this rubric after gathering full graph evidence (`get_portfolio_modernization_matrix` or `get_application_360`) to classify each application into both a **TIME Quadrant** (`INVEST`, `MIGRATE`, `TOLERATE`, `ELIMINATE / RETIRE`) and a concrete **6R Strategy** (`Retire`, `Replace`, `Refactor`, `Replatform`, `Rehost`, `Retain`).

## 1. TIME Disposition Matrix (Portfolio Level)

- **INVEST** (*High Business Value + High Technical Health*)
  - Strategic `BusinessCapability` (`SUPPORTS` primary)
  - `maintainabilityRating` `A` or `B`, low `technicalDebtRatioPercent` (< 4%), high `coveragePercent` (>= 65%)
  - `Supported` / `Long-Term Support` technology stack, low critical incidents
  - **Typical 6R:** `Retain` (expand capabilities, optimize licenses) or targeted `Refactor`

- **MIGRATE** (*High Business Value + Low/Aging Technical Health*)
  - Critical `BusinessCapability` and/or high `DEPENDS_ON` centrality
  - `maintainabilityRating` `C`, `D`, or `E`, high `technicalDebtRatioPercent` (>= 5%), frequent/critical `AFFECTS` incidents, or `Out of Support` / approaching-EOS `Technology`
  - **Typical 6R:** `Refactor`, `Replatform`, or `Replace`

- **TOLERATE** (*Moderate/Supporting Value + Acceptable Technical Health*)
  - `maintainabilityRating` `B` or `C`, manageable incident volume, `Supported` or `Extended Support` stack without immediate critical exposure
  - **Typical 6R:** `Retain` or `Rehost` (keep stable, monitor cost & EOS dates)

- **ELIMINATE / RETIRE** (*Low/Redundant Business Value + High Cost or Technical Risk*)
  - Redundant `BusinessCapability` coverage (another strategic app already supports the capability)
  - Minimal or zero active inbound `DEPENDS_ON` edges (low blast radius)
  - High `CostItem` annual spend, `Out of Support` stack, or brittle `User Interface Automation` (`RDP`) / legacy batch coupling
  - **Typical 6R:** `Retire` (decommission & consolidate) or `Replace`

## 2. 6R Strategy Criteria

1. **Retire** (`TIME: ELIMINATE / RETIRE`) — Decommission redundant or low-value app with minimal inbound `DEPENDS_ON` edges and consolidate into strategic platforms.
2. **Replace** (`TIME: MIGRATE` or `ELIMINATE`) — Swap high-debt (`D`/`E`, >= 7% ratio) or `Out of Support` app supporting standard capabilities with modern SaaS/COTS.
3. **Refactor / Re-architect** (`TIME: MIGRATE` or `INVEST`) — Modernize strategic, high-centrality app suffering high debt (>= 7% or < 55% coverage) and critical incidents; decouple synchronous/RDP/SFTP bottlenecks into modular APIs/events.
4. **Replatform** (`TIME: MIGRATE`) — Healthy/moderate codebase (`B` or `C`) on aging or approaching-EOS runtime/framework (e.g., Spring Boot 2.7 -> 3.x, Java 11 -> 21, .NET 8 -> LTS); upgrade runtime or move to managed containers without full rewrite.
5. **Rehost (Lift & Shift)** (`TIME: TOLERATE`) — Stable app (`A` or `B`) on supported stack needing fast cloud migration.
6. **Retain** (`TIME: INVEST` or `TOLERATE`) — Modern SaaS or healthy custom app (`A`, supported lifecycle, < 3% debt ratio) needing only ongoing governance and cost optimization.

## 3. Prioritization Waves
- **Wave 1 (Immediate / High Risk):** `Out of Support` tech + `D`/`E` maintainability + Critical incidents or Critical dependencies
- **Wave 2 (Near-Term / High Value):** High annual spend (`CostItem`), `C`/`D` debt, or EOS within 12–18 months
- **Wave 3 (Optimize / Monitor):** `INVEST` / `TOLERATE` platforms focusing on license rationalization and integration hardening

# Dependency Blast Radius & Resilience Playbook

Use this playbook when analyzing `DEPENDS_ON` chains, single points of failure, or incident propagation across applications.

## Analysis Steps
1. **Direct & Multi-Hop Traversal**
   - Run `run_read_only_cypher` to inspect 1-hop and 2-hop upstream (`(up)-[:DEPENDS_ON*1..2]->(target)`) and downstream (`(target)-[:DEPENDS_ON*1..2]->(down)`) paths.
2. **Coupling & Protocol Risk**
   - Flag synchronous, fragile, or legacy integration patterns:
     - `User Interface Automation` over `RDP` (brittle RPA coupling)
     - `Batch File` over `SFTP` (latency/stale data risk)
     - `Synchronous` `REST API` or `SQL Query` chains with `criticality = 'Critical'`
3. **Correlate with Incidents & Tech Debt**
   - Check whether hub applications with high inbound `DEPENDS_ON` degree also suffer frequent `AFFECTS` incidents or `D`/`E` maintainability ratings.
4. **Actionable Hardening Recommendations**
   - Suggest decoupling patterns grounded in the observed edges: async event/queue mediation, API gateway/circuit breakers, replacing UI automation with native APIs, or dual-running during modernization waves.

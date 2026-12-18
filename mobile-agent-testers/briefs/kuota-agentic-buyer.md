# Brief: End-to-End Kuota Agentic Commerce Buyer & MCP Flow

Read `AGENT_BRIEF.md` first: its tools, rules, numbered screenshots, and final report files (`report.md` and `findings.json`) all apply.

Your mission is to test **Kuota's Phase 1 Agentic Commerce Buyer Flow** end to end:
1. From the initial launch screen, choose **«Quiero comprar»**.
2. Register a new buyer test account (`9994827XX`, name, e-mail `success+<persona>@simulator.amazonses.com`, valid 6-digit PIN `482915`, legal consent checkboxes, and mandatory spending limits e.g. S/ 150 per purchase and S/ 600 monthly).
3. On Buyer Home (`B1`), verify that the monthly spending cupo card, **Pedir a mi agente (Rocki)**, and **Red de Comercios** render cleanly without cutoffs on your device.
4. Open **Red de Comercios**, inspect a live store and its products with real stock, and check that filtering or opening a store works smoothly.
5. Open **Agente (Rocki IA)** (`B2`), verify Rocki's mandatory AI disclosure badge/notice, send a product query (e.g. *"Busco casaca o café disponible hoy"*), and check the proposals/360 Pay flow.
6. Open the **MCP** tab (`B9`), verify that the 1-click **Claude.ai / ChatGPT OAuth 2.1 URL** (`/mcp/buyer`) is visible and copyable, and test generating a direct 1-click connector with PIN `482915`.
7. Record every layout issue, accessibility warning (`accessibility check`), console/HTTP error, or friction point in `report.md` and `findings.json`.

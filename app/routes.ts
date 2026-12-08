import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("api/rpc", "routes/api.rpc.ts"),
  route("api/swap", "routes/api.swap.ts"),
  route("api/deposit", "routes/api.deposit.ts"),
  route("api/withdraw", "routes/api.withdraw.ts"),
  route("api/loan", "routes/api.loan.ts"),
  route("api/stats", "routes/api.stats.ts"),
  route("api/test-db", "routes/api.test-db.ts"),
  route("api/check-data", "routes/api.check-data.ts"),
  route("api/v1/markets", "routes/api.v1.markets.ts"),
  route("api/v1/recommend", "routes/api.v1.recommend.ts"),
  route("api/v1/positions", "routes/api.v1.positions.ts"),
  route("api/v1/plan", "routes/api.v1.plan.ts"),
  route("api/mcp", "routes/api.mcp.ts"),
  route("api/base/vaults", "routes/api.base.vaults.ts"),
  route("base", "routes/base-layout.tsx", [index("routes/base.index.tsx")]),
  route("dashboard", "routes/dashboard-layout.tsx", [
    index("routes/dashboard.index.tsx"),
    route("bridge", "routes/dashboard.bridge.tsx"),
    route("yield", "routes/dashboard.yield.tsx"),
    route("loans", "routes/dashboard.loans.tsx"),
    route("history", "routes/dashboard.history.tsx"),
    route("settings", "routes/dashboard.settings.tsx"),
    route("staking", "routes/dashboard.staking.tsx"),
    route("agent", "routes/dashboard.agent.tsx"),
  ]),
  route("swap", "routes/swap.tsx"),
  route("docs", "routes/docs.tsx"),
  route("support", "routes/support.tsx"),
  route(
    ".well-known/appspecific/com.chrome.devtools.json",
    "routes/chrome-devtools-json.ts"
  ),
] satisfies RouteConfig;

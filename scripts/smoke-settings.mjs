const DEFAULT_LOCAL_BASE_URL = "http://localhost:3000";
const DEFAULT_PRODUCTION_BASE_URL = "https://tangzihang.top";

function getArgValue(argv, name) {
  const prefix = `${name}=`;
  const found = argv.find((item) => item.startsWith(prefix));
  return found ? found.slice(prefix.length) : "";
}

function normalizeBaseUrl(value) {
  const url = URL.canParse(value) ? new URL(value) : null;
  if (!url || !["https:", "http:"].includes(url.protocol) || url.username || url.password ||
    url.search || url.hash || url.pathname !== "/") {
    throw new Error("Use a site origin without credentials, path, query or fragment");
  }
  return url.origin;
}

export function resolveSmokeSettings({ argv = process.argv, env = process.env } = {}) {
  const productionMode = argv.includes("--prod");
  const baseUrl = normalizeBaseUrl(
    getArgValue(argv, "--base-url") ||
      env.SMOKE_BASE_URL ||
      env.BASE_URL ||
      (productionMode ? env.NEXT_PUBLIC_BASE_URL || DEFAULT_PRODUCTION_BASE_URL : DEFAULT_LOCAL_BASE_URL)
  );
  const url = new URL(baseUrl);
  const localTarget = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  const trusted = localTarget || (url.protocol === "https:" &&
    baseUrl === normalizeBaseUrl(env.NEXT_PUBLIC_BASE_URL || DEFAULT_PRODUCTION_BASE_URL));
  const adminKey = trusted ? (env.ADMIN_KEY || env.ADMIN_SECRET_KEY || "") : "";

  return {
    baseUrl,
    adminKey,
    checkRateLimit: localTarget && env.CHECK_RATE_LIMIT === "1",
    allowAdminWrites: localTarget || (trusted && env.SMOKE_ALLOW_WRITES === "1"),
    productionMode,
    localTarget,
  };
}

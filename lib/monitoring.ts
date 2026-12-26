type ErrorPayload = {
  scope: string;
  message: string;
  path?: string;
  meta?: Record<string, unknown>;
};

type ApiFailure = Omit<ErrorPayload, "message"> & (
  | { error: unknown; message?: never }
  | { message: string; error?: never }
);

export function errorSummary(error: unknown) {
  if (!(error instanceof Error)) return "UnknownError";
  const { name, code, $metadata } = error as Error & {
    code?: unknown;
    $metadata?: { httpStatusCode?: unknown };
  };
  const status = $metadata?.httpStatusCode;
  const parts = [/^[A-Za-z]{1,36}(?:Error|Exception)$/.test(name) ? name : "Error"];
  if (typeof code === "string" && /^(SQLITE_[A-Z_]{1,36}|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN)$/.test(code)) {
    parts.push(code);
  }
  if (typeof status === "number" && Number.isInteger(status) && status >= 400 && status < 600) {
    parts.push(`HTTP ${status}`);
  }
  return parts.join(" ");
}

type MetricPayload = {
  scope: string;
  value: number;
  path?: string;
  meta?: Record<string, unknown>;
};

function emit(kind: "error" | "metric", payload: ErrorPayload | MetricPayload) {
  const event = {
    kind,
    timestamp: new Date().toISOString(),
    ...payload,
  };

  if (kind === "error") {
    console.error("[monitor]", JSON.stringify(event));
  } else {
    console.log("[monitor]", JSON.stringify(event));
  }

  const webhook = process.env.MONITORING_WEBHOOK_URL;
  if (!webhook) return;

  fetch(webhook, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(event),
    cache: "no-store",
    signal: AbortSignal.timeout(3000),
    redirect: "error",
  }).catch(() => {});
}

export function reportApiError({ error, message, ...payload }: ApiFailure) {
  emit("error", { ...payload, message: message ?? errorSummary(error) });
}

export function reportMetric(payload: MetricPayload) {
  emit("metric", payload);
}


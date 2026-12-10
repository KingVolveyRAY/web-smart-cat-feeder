export function webApi(path = "", method = "GET", data?: unknown, signal = AbortSignal.timeout(12_000)) {
  return fetch("/api/dashboard" + path, {
    method, cache: "no-store", signal,
    headers: data === undefined ? undefined : { "Content-Type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
}

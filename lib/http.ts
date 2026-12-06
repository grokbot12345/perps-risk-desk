export async function getJson(url: string, timeoutMs = 8000): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        accept: "application/json",
        "user-agent": "perps-risk-desk/0.1",
      },
      cache: "no-store",
    });
    if (!response.ok) {
      throw new Error(`${response.status} ${url}`);
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

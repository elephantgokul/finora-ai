export async function edgeErrorMessage(error, fallback) {
  const context = error?.context;
  if (context && typeof context.json === 'function') {
    try {
      const body = await context.json();
      if (typeof body?.error === 'string' && body.error.trim()) return body.error;
    } catch {
      // The response may already be consumed or may not contain JSON.
    }
  }
  return fallback;
}

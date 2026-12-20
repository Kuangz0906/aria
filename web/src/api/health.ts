export type HealthResponse = { status: 'ok'; service: string };

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch('/api/health');
  if (!res.ok) throw new Error(`health responded ${res.status}`);
  const data = (await res.json()) as HealthResponse;
  if (data.status !== 'ok') throw new Error('health status is not ok');
  return data;
}

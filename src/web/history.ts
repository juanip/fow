/** Whether the History has no Points, as the server tells. */
export async function fetchHistoryIsEmpty(): Promise<boolean> {
  const response = await fetch("/api/history");
  if (!response.ok) throw new Error(`Reading the History failed (${String(response.status)})`);
  return ((await response.json()) as { empty: boolean }).empty;
}

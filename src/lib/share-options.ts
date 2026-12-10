export function shareExpiresAt(hours: number): string | null {
  return hours ? new Date(Date.now() + hours * 3_600_000).toISOString() : null
}

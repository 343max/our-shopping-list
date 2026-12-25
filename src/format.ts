const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "just now", "4 min ago", "2 h ago", "yesterday", or "21 Dec". */
export function formatRelativeTime(timestamp: number, now: number = Date.now()): string {
  const diff = Math.max(0, now - timestamp)
  const minute = 60_000
  const hour = 3_600_000
  const day = 86_400_000
  if (diff < 45_000) return 'just now'
  if (diff < hour) return `${Math.max(1, Math.round(diff / minute))} min ago`
  if (diff < day) return `${Math.max(1, Math.round(diff / hour))} h ago`
  if (diff < 2 * day) return 'yesterday'
  const date = new Date(timestamp)
  return `${date.getDate()} ${MONTHS[date.getMonth()]}`
}

export function startsAtNight(day: string | null, now = new Date()) {
  if (day === '0' || day === '1') return day === '0';
  const hour = now.getHours();
  return hour < 7 || hour >= 18;
}

/** 毫秒 -> `mm:ss`（超过 1 小时显示 `h:mm:ss`） */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '00:00';
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** `YYYY-MM-DD HH:mm` 语义的「今天 18:20 / 昨天 09:12 / 3 月 8 日」 */
export function formatMoment(ts: number, now: number = Date.now()): string {
  const d = new Date(ts);
  const today = new Date(now);
  const sameDay =
    d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (sameDay) return `今天 ${hh}:${mm}`;
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const isYesterday =
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate();
  if (isYesterday) return `昨天 ${hh}:${mm}`;
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const fixed = value >= 100 || unit === 0 ? value.toFixed(0) : value.toFixed(1);
  return `${fixed} ${units[unit]}`;
}

/** 毫秒 -> `mm:ss:ff`。ff 是秒内的名义帧序号。 */
export function formatFrameClock(ms: number, frameMs: number = 33): string {
  if (!Number.isFinite(ms) || ms <= 0 || frameMs <= 0) return '00:00:00';
  const frame = Math.min(29, Math.floor((Math.round(ms) % 1000) / frameMs));
  const total = Math.floor(Math.round(ms) / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const clock = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}:${String(frame).padStart(2, '0')}`;
  return h > 0 ? `${h}:${clock}` : clock;
}

/** 把任意标题变成安全的目录名（不用于磁盘，仅用于导出目录与展示） */
export function sanitizeName(input: string, fallback = '未命名'): string {
  const cleaned = input
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length ? cleaned.slice(0, 60) : fallback;
}

/** 拆解页时间码，保留不足一秒的部分。 */
export function formatClipTime(ms: number): string {
  const value = Math.max(0, Math.round(ms));
  return formatDuration(Math.floor(value / 1000) * 1000) + '.' + String(value % 1000).padStart(3, '0');
}

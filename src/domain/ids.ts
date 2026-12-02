let counter = 0;

/** 本地唯一 id：毫秒时间戳 36 进制 + 进程内自增 + 随机后缀，避免同毫秒冲突 */
export function newId(prefix: string): string {
  counter = (counter + 1) % 4096;
  const time = Date.now().toString(36);
  const seq = counter.toString(36).padStart(2, '0');
  const rand = Math.floor(Math.random() * 1296).toString(36).padStart(2, '0');
  return `${prefix}-${time}${seq}${rand}`;
}

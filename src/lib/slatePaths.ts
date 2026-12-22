// 只在本地 JSON 边界转换。内存始终使用本次启动的绝对 URI，路径校验仍由各业务层执行。
const keys = new Set(['uri','thumbUri','sourceUri','targetUri']);
const media = /^(?:plans\/[\w-]+\/(?:shots\/[\w-]+|extras|references)\/[\w-]+\.[a-z0-9]{2,5}|thumbs\/[\w-]+\.jpg)$/i;
const movie = /^capture-[\w-]+\.mov$/;
const container = /^file:\/\/\/(?:(?:private\/)?var\/mobile|Users\/[^/]+\/Library\/Developer\/CoreSimulator\/Devices\/[\da-f-]+\/data)\/Containers\/Data\/Application\/[\da-f-]+\//i;
const documents = 'Documents/Slate/';
const locations = [
  { folder:documents, prefix:'slate:/', accepts:media },
  { folder:'tmp/', prefix:'slate-tmp:/', accepts:movie },
  { folder:'Library/Caches/ImagePicker/', prefix:'slate-picker:/',
    accepts:/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}\.[a-z0-9]{2,5}$/i },
];

function transform(root: string, writing: boolean) {
  const current = root?.match(container)?.[0];
  if (!current || root.replace(/\/?$/, '/') !== current + documents) return undefined;
  return (key: string, value: unknown) => {
    if (!keys.has(key) || typeof value !== 'string') return value;
    // 旧版数据库、入库日志和交付快照可能仍指向升级前的容器。
    const previous = value.match(container)?.[0];
    for (const { folder, prefix, accepts } of locations) {
      // 缓存只能作为入库来源，不能成为目标或缩略图。缓存已清空时仍需核验副本。
      if (folder !== documents && key !== 'uri' && key !== 'sourceUri') continue;
      const base = previous ? previous + folder : prefix;
      if (!value.startsWith(base)) continue;
      const path = value.slice(base.length);
      if (accepts.test(path)) return (writing ? prefix : current + folder) + path;
    }
    return value;
  };
}

export function stringifyLocal(value: unknown, root: string): string {
  return JSON.stringify(value, transform(root, true));
}

export function parseLocal<T = unknown>(text: string, root: string): T {
  return JSON.parse(text, transform(root, false));
}

export function resolveLocalUri(uri: string, root: string): string {
  const resolved = transform(root, false)?.('uri', uri);
  return typeof resolved === 'string' ? resolved : uri;
}

// Web 预览用的 expo-file-system 垫片。
// 原生端不受影响：Metro 在 web 平台会把 'expo-file-system' 解析到本文件。
// 存储：文本走 localStorage（刷新后数据还在），二进制只放内存（预览够用）。

type Part = string | { uri?: string };

const LS_PREFIX = 'slate-fs:';
const binary = new Map<string, Uint8Array>();

const joinUri = (parts: Part[]): string =>
  parts
    .map((part) => (typeof part === 'string' ? part : (part?.uri ?? '')))
    .filter((part) => part.length > 0)
    .join('/')
    .replace(/([^:])\/{2,}/g, '$1/');

const lsGet = (uri: string): string | null => {
  try {
    return globalThis.localStorage?.getItem(LS_PREFIX + uri) ?? null;
  } catch {
    return null;
  }
};

const lsSet = (uri: string, value: string | null) => {
  try {
    if (value === null) globalThis.localStorage?.removeItem(LS_PREFIX + uri);
    else globalThis.localStorage?.setItem(LS_PREFIX + uri, value);
  } catch {
    // 预览环境不保证 localStorage 可用，忽略
  }
};

const encodeBase64 = (bytes: Uint8Array): string => {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return globalThis.btoa(text);
};

const decodeBase64 = (value: string): Uint8Array => {
  const text = globalThis.atob(value);
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i);
  return out;
};

export class File {
  uri: string;

  constructor(...parts: Part[]) {
    this.uri = joinUri(parts);
  }

  get name(): string {
    return this.uri.split('/').pop() ?? '';
  }

  info() {
    return { exists: this.exists, size: this.size };
  }

  get extension(): string {
    const name = this.name;
    const dot = name.lastIndexOf('.');
    return dot > 0 ? name.slice(dot) : '';
  }

  get parentDirectory(): Directory {
    return new Directory(this.uri.slice(0, this.uri.lastIndexOf('/')));
  }

  get exists(): boolean {
    return binary.has(this.uri) || lsGet(this.uri) !== null;
  }

  get size(): number {
    if (binary.has(this.uri)) return binary.get(this.uri)!.length;
    return lsGet(this.uri)?.length ?? 0;
  }

  create(): void {}

  delete(): void {
    binary.delete(this.uri);
    lsSet(this.uri, null);
  }

  async write(data: string | Uint8Array): Promise<void> {
    if (typeof data === 'string') {
      lsSet(this.uri, data);
      binary.delete(this.uri);
    } else {
      binary.set(this.uri, data);
      lsSet(this.uri, `base64:${encodeBase64(data)}`);
    }
  }

  async text(): Promise<string> {
    if (binary.has(this.uri)) return new TextDecoder().decode(binary.get(this.uri)!);
    const stored = lsGet(this.uri) ?? '';
    if (stored.startsWith('base64:')) return new TextDecoder().decode(decodeBase64(stored.slice(7)));
    return stored;
  }

  async bytes(): Promise<Uint8Array> {
    if (binary.has(this.uri)) return binary.get(this.uri)!;
    const stored = lsGet(this.uri) ?? '';
    return stored.startsWith('base64:') ? decodeBase64(stored.slice(7)) : new TextEncoder().encode(stored);
  }

  async copy(dest: File): Promise<void> {
    const data = await this.bytes();
    await dest.write(data);
  }

  copySync(dest: File): void {
    binary.set(dest.uri, binary.get(this.uri) ?? new Uint8Array(0));
  }

  async move(dest: File): Promise<void> {
    await this.copy(dest);
    this.delete();
    this.uri = dest.uri;
  }

  moveSync(dest: File, options?: { overwrite?: boolean }): void {
    if (!this.exists || (dest.exists && !options?.overwrite)) throw Error('文件移动失败');
    const data = lsGet(this.uri);
    if (data !== null) {
      lsSet(dest.uri, data);
      if (lsGet(dest.uri) !== data) throw Error('浏览器存储空间不足');
    }
    const bytes = binary.get(this.uri);
    if (bytes) binary.set(dest.uri, bytes);
    this.delete();
    this.uri = dest.uri;
  }

  readableStream(): ReadableStream<Uint8Array> {
    const chunks = this.getChunks();
    let index = 0;
    return new ReadableStream<Uint8Array>({
      pull: (controller) => {
        if (index >= chunks.length) {
          controller.close();
          return;
        }
        controller.enqueue(chunks[index++]!);
      },
    });
  }

  writableStream(): WritableStream<Uint8Array> {
    const chunks: Uint8Array[] = [];
    const uri = this.uri;
    return new WritableStream<Uint8Array>({
      write: (chunk) => {
        chunks.push(chunk.slice());
      },
      close: () => {
        const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
        const merged = new Uint8Array(total);
        let offset = 0;
        for (const chunk of chunks) {
          merged.set(chunk, offset);
          offset += chunk.length;
        }
        binary.set(uri, merged);
        lsSet(uri, `base64:${encodeBase64(merged)}`);
      },
    });
  }

  private getChunks(): Uint8Array[] {
    const all = binary.get(this.uri);
    if (!all) return [];
    const chunkSize = 64 * 1024;
    const chunks: Uint8Array[] = [];
    for (let offset = 0; offset < all.length; offset += chunkSize) {
      chunks.push(all.slice(offset, offset + chunkSize));
    }
    return chunks;
  }
}

export class Directory {
  uri: string;

  constructor(...parts: Part[]) {
    this.uri = joinUri(parts);
  }

  get name(): string {
    return this.uri.split('/').pop() ?? '';
  }

  get exists(): boolean {
    return true;
  }

  create(): void {}

  delete(): void {}

  list(): (File | Directory)[] {
    return [];
  }
}

export const Paths = {
  get document() {
    return new Directory('file:///documents');
  },
  get cache() {
    return new Directory('file:///cache');
  },
  get availableDiskSpace() {
    return 2 * 1024 * 1024 * 1024;
  },
};

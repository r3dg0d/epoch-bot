import { gzipSync } from 'node:zlib';
import { Header } from 'tar';

export function tarFixture(entries: Array<{ name: string; data?: string | Buffer; symlink?: boolean }>) {
  const chunks: Buffer[] = [];
  for (const entry of entries) {
    const data = Buffer.from(entry.data ?? '');
    const header = Buffer.alloc(512);
    new Header({
      path: entry.name,
      type: entry.symlink ? 'SymbolicLink' : 'File',
      size: data.length,
      mode: 0o644,
      linkpath: entry.symlink ? 'somewhere' : undefined,
    }).encode(header);
    chunks.push(header, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  return gzipSync(Buffer.concat([...chunks, Buffer.alloc(1024)]));
}

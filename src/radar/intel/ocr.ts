/**
 * Text from publicly published screenshots, read with Tesseract when it is installed. Images are
 * fetched over HTTPS with the guarded public-stream client (private networks blocked, size-capped),
 * written to a private temporary file, read and deleted; nothing is re-hosted. Findings cite the post
 * the image was published in.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fetchPublicStream } from '../../security/net.js';

export interface Ocr {
  available(): Promise<boolean>;
  read(imageUrl: string): Promise<string>;
}

const MAX_IMAGE = 8_000_000;
const IMAGE_TYPE = /^image\/(?:png|jpe?g|webp|gif|bmp|tiff)\b/;

function run(cmd: string, args: string[], timeout: number): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile(
      cmd,
      args,
      { timeout, maxBuffer: 1_000_000, env: { PATH: process.env.PATH ?? '' } },
      (err, stdout) => (err ? reject(new Error(err.message)) : resolve(stdout)),
    ),
  );
}

export class TesseractOcr implements Ocr {
  private present: Promise<boolean> | undefined;

  constructor(
    private readonly userAgent: string,
    private readonly command = 'tesseract',
  ) {}

  available() {
    this.present ??= run(this.command, ['--version'], 10_000).then(
      () => true,
      () => false,
    );
    return this.present;
  }

  async read(imageUrl: string): Promise<string> {
    if (!(await this.available())) return '';
    const res = await fetchPublicStream(
      imageUrl,
      {
        permit: (u) => u.protocol === 'https:',
        maxBytes: MAX_IMAGE,
        timeoutMs: 20_000,
        userAgent: this.userAgent,
        headers: { accept: 'image/png,image/jpeg,image/webp,image/*;q=0.8' },
      },
      async (body, headers) => {
        if (!IMAGE_TYPE.test(String(headers['content-type'] ?? ''))) return null;
        const chunks: Buffer[] = [];
        for await (const c of body) chunks.push(c);
        return Buffer.concat(chunks);
      },
    );
    if (!res.value) return '';
    const dir = await mkdtemp(join(tmpdir(), 'epoch-ocr-'));
    try {
      const file = join(dir, 'image');
      await writeFile(file, res.value, { mode: 0o600 });
      const text = await run(this.command, [file, 'stdout', '--psm', '3', '-l', 'eng'], 45_000);
      return text
        .replace(/[^\S\n]+/g, ' ')
        .trim()
        .slice(0, 4000);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}

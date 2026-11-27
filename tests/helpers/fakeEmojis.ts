import type { Slots } from '../../src/emojis/presets.js';
import type { EmojiGateway, RemoteEmoji } from '../../src/emojis/uploader.js';

export const BOT_ID = '900000000000000001';
export const OTHER_USER = '900000000000000002';

/** In-memory guild emoji list with failure injection. */
export class FakeEmojiGateway implements EmojiGateway {
  readonly botUserId = BOT_ID;
  emojis: RemoteEmoji[] = [];
  creates: string[] = [];
  deletes: string[] = [];
  renames: Array<[string, string]> = [];
  allowCreate = true;
  /** name → errors to throw on successive create attempts. */
  failCreate = new Map<string, Error[]>();
  /** Throw after Discord accepted the upload (simulates a crash before the DB write). */
  crashAfterCreate = new Set<string>();
  private seq = 1000;

  constructor(
    readonly scope = '111111111111111111',
    public total: Slots = { static: 50, animated: 50 },
  ) {}

  /** Seed an emoji created by someone (default: another user). */
  seed(
    name: string,
    opts: { animated?: boolean; creatorId?: string | null; managed?: boolean } = {},
  ): RemoteEmoji {
    const e: RemoteEmoji = {
      id: String(this.seq++),
      name,
      animated: !!opts.animated,
      creatorId: opts.creatorId === undefined ? OTHER_USER : opts.creatorId,
      managed: !!opts.managed,
    };
    this.emojis.push(e);
    return e;
  }

  list() {
    return Promise.resolve(this.emojis.map((e) => ({ ...e })));
  }
  slots() {
    return Promise.resolve(this.total);
  }
  canCreate() {
    return Promise.resolve(this.allowCreate);
  }
  create(name: string, image: Buffer): Promise<RemoteEmoji> {
    const queue = this.failCreate.get(name);
    if (queue?.length) return Promise.reject(queue.shift()!);
    if (!image.length) return Promise.reject(new Error('empty image'));
    const used = this.emojis.filter(
      (e) => !!e.animated === image.subarray(0, 3).equals(Buffer.from('GIF')),
    ).length;
    const animated = image.subarray(0, 3).equals(Buffer.from('GIF'));
    if (used >= (animated ? this.total.animated : this.total.static))
      return Promise.reject(
        Object.assign(new Error('Maximum number of emojis reached'), {
          code: animated ? 30018 : 30008,
          status: 400,
        }),
      );
    const e = this.seed(name, { animated, creatorId: BOT_ID });
    this.creates.push(name);
    if (this.crashAfterCreate.has(name)) {
      this.crashAfterCreate.delete(name);
      return Promise.reject(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }));
    }
    return Promise.resolve({ ...e });
  }
  rename(id: string, name: string) {
    const e = this.emojis.find((x) => x.id === id);
    if (!e) return Promise.reject(Object.assign(new Error('Unknown Emoji'), { code: 10014, status: 404 }));
    if (e.creatorId !== BOT_ID)
      return Promise.reject(Object.assign(new Error('Missing Permissions'), { code: 50013, status: 403 }));
    this.renames.push([id, name]);
    e.name = name;
    return Promise.resolve();
  }
  delete(id: string) {
    const e = this.emojis.find((x) => x.id === id);
    if (!e) return Promise.reject(Object.assign(new Error('Unknown Emoji'), { code: 10014, status: 404 }));
    if (e.creatorId !== BOT_ID)
      return Promise.reject(Object.assign(new Error('Missing Permissions'), { code: 50013, status: 403 }));
    this.deletes.push(e.name);
    this.emojis = this.emojis.filter((x) => x.id !== id);
    return Promise.resolve();
  }
}

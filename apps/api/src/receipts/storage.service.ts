import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { createReadStream, ReadStream } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { APP_ENV, AppEnv } from '../config/env';

const KEY = /^[0-9a-f-]{36}\/[0-9a-f-]{36}$/;

/**
 * Local-disk receipt storage for development. Swap for object storage with write-once
 * retention (BRD RCP-07) before production; callers only use save / open / remove.
 */
@Injectable()
export class StorageService {
  private readonly root: string;

  constructor(@Inject(APP_ENV) env: AppEnv) {
    this.root = resolve(process.cwd(), env.receiptStorageDir);
  }

  async save(tenantId: string, data: Buffer): Promise<string> {
    const key = `${tenantId}/${randomUUID()}`;
    const path = this.pathFor(key);
    await mkdir(join(this.root, tenantId), { recursive: true });
    await writeFile(path, data, { flag: 'wx' });
    return key;
  }

  open(key: string): ReadStream {
    return createReadStream(this.pathFor(key));
  }

  async remove(key: string): Promise<void> {
    await rm(this.pathFor(key), { force: true });
  }

  private pathFor(key: string): string {
    if (!KEY.test(key)) throw new Error('Invalid storage key');
    const path = resolve(this.root, key);
    if (!path.startsWith(this.root + sep)) throw new Error('Invalid storage key');
    return path;
  }
}

import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { NativeReport } from '@logbridge/protocol';
import { isNativeEvent } from './nativeEvents.js';

const fileName = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.json$/i;
const pageSize = 60;
type FileInfo = { id: string; receivedAt: number };

// Reports are immutable. Index by receipt time so a late crash appears on the next refresh.
export class NativeHistory {
  private index: FileInfo[] = [];
  private version = '';
  private updating?: Promise<void>;

  private async refresh(directory: string) {
    const version = directory + ':' + (await stat(directory, { bigint: true })).mtimeNs;
    if (this.version === version) return;
    const known = new Map(this.index.map(item => [item.id, item]));
    const names = (await readdir(directory, { withFileTypes: true }))
      .filter(entry => entry.isFile() && fileName.test(entry.name)).map(entry => entry.name.slice(0, -5));
    const files: FileInfo[] = [];
    for (let i = 0; i < names.length; i += 32) {
      const part = await Promise.all(names.slice(i, i + 32).map(async id => {
        const cached = known.get(id);
        if (cached) return cached;
        const info = await stat(join(directory, id + '.json')).catch(() => null);
        return info && info.size <= 65536 ? { id, receivedAt: Math.floor(info.mtimeMs) } : null;
      }));
      for (const file of part) if (file) files.push(file);
    }
    this.index = files.sort((a, b) => b.receivedAt - a.receivedAt || b.id.localeCompare(a.id));
    this.version = version;
  }

  async page(directory: string, before: string | null, latest: string | null) {
    const update = this.updating ??= this.refresh(directory).finally(() => { this.updating = undefined; });
    try {
      await update;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { events: [], next: null };
      throw err;
    }
    const start = before ? this.index.findIndex(file => file.id === before) + 1 : 0;
    if (!before && latest && latest === this.index[0]?.id) return { unchanged: true };
    const slice = this.index.slice(start, start + pageSize);
    const rows = await Promise.all(slice.map(async file => {
      try {
        const data = JSON.parse(await readFile(join(directory, file.id + '.json'), 'utf8'));
        if (isNativeEvent(data) && data.eventId === file.id) {
          return { ...data, receivedAt: file.receivedAt } satisfies NativeReport;
        }
      } catch {
        // A single removed or corrupt file must not hide other reports.
      }
      return null;
    }));
    return {
      events: rows.filter(row => row !== null),
      next: start + slice.length < this.index.length ? slice.at(-1)?.id : null
    };
  }
}

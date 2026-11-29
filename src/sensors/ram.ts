import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import { SensorReading } from '../config.js';

Gio._promisify(Gio.File.prototype, 'query_filesystem_info_async', 'query_filesystem_info_finish');

type StorageDisplayMode = "percent" | "used" | "available";

export class RAMSensor {
  private _displayMode: StorageDisplayMode = "available";

  setDisplayMode(mode: StorageDisplayMode): void {
    this._displayMode = mode;
  }

  async getValue(): Promise<SensorReading> {
    try {
      const file = Gio.File.new_for_path("/mnt/ram");
      const info = await file.query_filesystem_info_async(
        "filesystem::size,filesystem::free",
        GLib.PRIORITY_DEFAULT,
        null
      );

      const sizeBytes = info.get_attribute_uint64("filesystem::size");
      const freeBytes = info.get_attribute_uint64("filesystem::free");
      if (sizeBytes <= 0) return { percent: 0, display: "0%" };

      const usedBytes = Math.max(0, sizeBytes - freeBytes);
      const percent = (usedBytes / sizeBytes) * 100;
      const usedMiB = usedBytes / (1024 * 1024);
      const availableMiB = freeBytes / (1024 * 1024);

      const clamped = Math.max(0, Math.min(100, percent));
      const rounded = Math.round(clamped);

      let display = `${rounded}%`;
      if (this._displayMode === "used") {
        display = this._formatStorage(usedMiB);
      } else if (this._displayMode === "available") {
        display = this._formatStorage(availableMiB);
      }

      return { percent: clamped, display };
    } catch (e) {
      return { percent: 0, display: "0%" };
    }
  }

  private _formatStorage(valueMiB: number): string {
    const valueGiB = valueMiB / 1024;

    if (valueGiB >= 1000) { // 1000 GiB triggers TiB display
      const tib = valueGiB / 1024;
      return tib >= 100 ? `${Math.round(tib)} T` : `${tib.toFixed(1)} T`;
    }

    if (valueMiB < 1000) {
      return `${Math.round(valueMiB)} M`;
    }

    if (valueGiB < 10) return `${valueGiB.toFixed(1)} G`;
    return `${Math.round(valueGiB)} G`;
  }
}

/*
export class RAMSensor {
    async getValue(): Promise<SensorReading> {
        try {
            const file = Gio.File.new_for_path('/proc/meminfo');
            const [contents] = await file.load_contents_async(null);
            
            if (!contents) return { percent: 0, display: '0%' };

            // Decode Uint8Array to string
            const data = new TextDecoder().decode(contents as any);
            const lines = data.split('\n');
            let memTotal = 0, memAvailable = 0;

            for (const line of lines) {
                if (line.startsWith('MemTotal:')) memTotal = this._parseMemValue(line);
                else if (line.startsWith('MemAvailable:')) memAvailable = this._parseMemValue(line);
                if (memTotal > 0 && memAvailable > 0) break;
            }

            const percent = memTotal === 0 ? 0 : Math.max(0, Math.min(100, ((memTotal - memAvailable) / memTotal) * 100));
            const rounded = Math.round(percent);
            return { percent, display: `${rounded}%` };
        } catch (e) {
            return { percent: 0, display: '0%' };
        }
    }

    private _parseMemValue(line: string): number {
        const match = line.match(/:\s*(\d+)/);
        return match ? parseInt(match[1]) : 0;
    }
}
*/
import Gio from "gi://Gio";
import { SensorReading } from "../config.js";

Gio._promisify(Gio.Subprocess.prototype, "communicate_utf8_async", "communicate_utf8_finish");

type StorageDisplayMode = "percent" | "used" | "available";

export class StorageSensor {
  private _displayMode: StorageDisplayMode = "available";

  setDisplayMode(mode: StorageDisplayMode): void {
    this._displayMode = mode;
  }

  async getValue(): Promise<SensorReading> {
    try {
      // Async subprocess for df command
      const path = "/mnt/y";
      const proc = Gio.Subprocess.new(
        ["df", path],
        Gio.SubprocessFlags.STDOUT_PIPE
      );
      const [stdout] = await proc.communicate_utf8_async(null, null);

      if (!stdout) return { percent: 0, display: "0%" };
      const lines = stdout.split("\n");
      if (lines.length < 2) return { percent: 0, display: "0%" };

      const columns = lines[1].split(/\s+/);
      const usageStr = columns.find((c) => c.includes("%"));
      const parsed = usageStr ? parseInt(usageStr) : 0;
      const percent = isNaN(parsed) ? 0 : parsed;

      const usedKb = columns[2] ? parseInt(columns[2]) : NaN;
      const availableKb = columns[3] ? parseInt(columns[3]) : NaN;
      const usedMiB = Number.isFinite(usedKb) ? usedKb / 1024 : null;
      const availableMiB = Number.isFinite(availableKb) ? availableKb / 1024 : null;

      const clamped = Math.max(0, Math.min(100, percent));
      const rounded = Math.round(clamped);

      let display = `${rounded}%`;
      if (this._displayMode === "used" && usedMiB !== null) {
        display = this._formatStorage(usedMiB);
      } else if (this._displayMode === "available" && availableMiB !== null) {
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

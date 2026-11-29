import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import { SensorReading } from '../config.js';

Gio._promisify(Gio.DataInputStream.prototype, 'read_line_async', 'read_line_finish');

export class GPUSensor {
    private _gpuType: 'nvidia' | 'amd_sysfs' | 'amd_radeontop' | 'none' = 'none';
    private _sysfsPath: string = '';
    private _errorCount: number = 0;
    private _maxErrors: number = 5;
    private _disabled: boolean = false;
    private _nvidiaProc: Gio.Subprocess | null = null;
    private _nvidiaCancellable: Gio.Cancellable | null = null;
    private _nvidiaRestartId: number = 0;
    private _nvidiaInterval: number = 2000;
    private _latestVramPercent: number | null = null;

    constructor() {
        this._detectGPU();
    }

    start(interval: number): void {
        if (this._gpuType !== 'nvidia') return;
        this.stop();
        this._nvidiaInterval = interval;
        this._errorCount = 0;
        this._disabled = false;
        this._spawnNvidiaSmi();
    }

    stop(): void {
        if (this._nvidiaRestartId) {
            GLib.source_remove(this._nvidiaRestartId);
            this._nvidiaRestartId = 0;
        }
        this._nvidiaCancellable?.cancel();
        this._nvidiaCancellable = null;
        this._nvidiaProc?.force_exit();
        this._nvidiaProc = null;
        this._latestVramPercent = null;
    }

    destroy(): void {
        this.stop();
    }

    private _detectGPU(): void {
        const nvidiaSmiPath = GLib.find_program_in_path('nvidia-smi');
        if (nvidiaSmiPath) {
            this._gpuType = 'nvidia';
            return;
        }

        for (let i = 0; i < 10; i++) {
            const path = `/sys/class/drm/card${i}/device/gpu_busy_percent`;
            if (Gio.File.new_for_path(path).query_exists(null)) {
                this._gpuType = 'amd_sysfs';
                this._sysfsPath = path;
                return;
            }
        }
        
        if (GLib.find_program_in_path('radeontop')) {
            this._gpuType = 'amd_radeontop';
            return;
        }
        this._gpuType = 'none';
    }

    async getValue(): Promise<SensorReading> {
        if (this._disabled || this._gpuType === 'none') {
            return { percent: 0, display: '0%' };
        }

        let percent = 0;
        switch (this._gpuType) {
            case 'nvidia': percent = this._latestVramPercent ?? 0; break;
            case 'amd_sysfs': percent = await this._getAmdSysfsUsage(); break;
            case 'amd_radeontop': percent = await this._getAmdRadeontopUsage(); break;
            default: percent = 0; break;
        }

        percent = isNaN(percent) ? 0 : percent;
        const clamped = Math.max(0, Math.min(100, percent));
        const rounded = Math.round(clamped);
        return { percent: clamped, display: `${rounded}%` };
    }

    private _spawnNvidiaSmi(): void {
        try {
            const proc = Gio.Subprocess.new(
                [
                    'nvidia-smi',
                    '--query-gpu=memory.used,memory.total',
                    '--format=csv,noheader,nounits',
                    '-lms',
                    `${this._nvidiaInterval}`,
                ],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE
            );
            const cancellable = new Gio.Cancellable();
            const stream = new Gio.DataInputStream({
                base_stream: proc.get_stdout_pipe()!,
                close_base_stream: true,
            });
            this._nvidiaProc = proc;
            this._nvidiaCancellable = cancellable;
            this._readNvidiaLines(proc, stream, cancellable);
        } catch (e) {
            this._handleNvidiaExit(e);
        }
    }

    private async _readNvidiaLines(
        proc: Gio.Subprocess,
        stream: Gio.DataInputStream,
        cancellable: Gio.Cancellable
    ): Promise<void> {
        let failure: unknown = null;
        try {
            const decoder = new TextDecoder();
            while (true) {
                const [bytes] = await stream.read_line_async(GLib.PRIORITY_DEFAULT, cancellable);
                if (bytes === null) break;
                const percent = this._parseVramPercent(decoder.decode(bytes));
                if (percent !== null) {
                    this._latestVramPercent = percent;
                    this._errorCount = 0;
                }
            }
        } catch (e) {
            failure = e;
        }

        if (this._nvidiaProc !== proc) return;
        proc.force_exit();
        this._nvidiaProc = null;
        this._nvidiaCancellable = null;
        this._handleNvidiaExit(failure);
    }

    private _parseVramPercent(line: string): number | null {
        const [used, total] = line.split(',').map((v) => parseFloat(v));
        if (!Number.isFinite(used) || !Number.isFinite(total) || total <= 0) return null;
        return (used / total) * 100;
    }

    private _handleNvidiaExit(e: unknown): void {
        this._handleError(e);
        if (this._disabled) return;
        this._nvidiaRestartId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this._nvidiaInterval, () => {
            this._nvidiaRestartId = 0;
            this._spawnNvidiaSmi();
            return GLib.SOURCE_REMOVE;
        });
    }

    private async _getAmdSysfsUsage(): Promise<number> {
        try {
            const file = Gio.File.new_for_path(this._sysfsPath);
            const [contents] = await file.load_contents_async(null);
            if (!contents) return 0;
            
            const data = new TextDecoder().decode(contents as unknown as Uint8Array);
            const usage = parseInt(data.trim());
            
            this._errorCount = 0;
            return isNaN(usage) ? 0 : usage;
        } catch (e) {
            this._handleError(e);
            return 0;
        }
    }

    private async _getAmdRadeontopUsage(): Promise<number> {
        try {
            const proc = Gio.Subprocess.new(
                ['radeontop', '-d', '-', '-l', '1'],
                Gio.SubprocessFlags.STDOUT_PIPE
            );
            const [stdout] = await proc.communicate_utf8_async(null, null);
            const match = stdout?.match(/gpu\s+(\d+(?:\.\d+)?)%/);
            return match ? Math.round(parseFloat(match[1])) : 0;
        } catch (e) {
            return 0;
        }
    }

    private _handleError(e: any): void {
        this._errorCount++;
        if (this._errorCount >= this._maxErrors) this._disabled = true;
    }
}
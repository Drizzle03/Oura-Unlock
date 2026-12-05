import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { HealthMapper } from '../health/mapper.ts';
import type { HealthSink, Sample, SampleSource, SourceState, SourceStatus } from '../types.ts';

const BIN = new URL('../../../ring-stream/target/release/ring-stream', import.meta.url).pathname;

/** Automatic reconnects after a failure: 3 s, 6 s, 12 s, then every 30 s, at most this many. */
export const MAX_ATTEMPTS = 10;
const backoffMs = (attempt: number) => [3000, 6000, 12000][attempt - 1] ?? 30000;

/** ring-stream's (English) failure → what the user can do about it, in Korean. */
export function ringErrorHint(text: string): string | undefined {
  if (/no matching oura ring found/i.test(text)) return '링을 찾지 못했어요. 아이폰 블루투스를 끄고, 링을 맥 가까이 두거나 충전기에 올려 주세요.';
  if (/connect timeout|timed out connecting/i.test(text)) return '링이 응답하지 않아요. 아이폰이 링을 잡고 있을 수 있어요 (설정 앱에서 블루투스 끄기).';
  if (/authenticat|auth key|key file/i.test(text)) return '링 인증에 실패했어요. 키 파일을 확인해 주세요.';
  if (/no bluetooth adapter|bluetooth.*(off|unavailable|powered)/i.test(text)) return '맥의 블루투스가 꺼져 있어요. 블루투스를 켜 주세요.';
  return undefined;
}

/**
 * Real ring, read through the ring-stream binary (one JSON object per stdout
 * line): accelerometer samples plus history lines mapped to health events.
 * While selected it keeps trying to (re)connect with backoff.
 */
export class RingSource implements SampleSource {
  readonly kind = 'ring' as const;
  private child: ChildProcess | undefined;
  private keyFile: string;
  private nameFilter: string;
  private wanted = false;
  private attempt = 0;
  private hint: string | undefined;
  private retryTimer: NodeJS.Timeout | undefined;
  private onSample: (s: Sample) => void = () => {};
  private onStatus: (s: SourceStatus) => void = () => {};
  private sink: HealthSink | undefined;
  private mapper: HealthMapper | undefined;

  constructor(keyFile: string, nameFilter = 'Oura') {
    this.keyFile = keyFile;
    this.nameFilter = nameFilter;
  }

  start(onSample: (s: Sample) => void, onStatus: (s: SourceStatus) => void, health: HealthSink): void {
    this.onSample = onSample;
    this.onStatus = onStatus;
    this.sink = health;
    this.mapper = new HealthMapper((e) => health.event(e));
    this.wanted = true;
    this.attempt = 0;
    this.hint = undefined;
    this.spawnOnce();
  }

  /** Kill any running ring-stream and try again right away, with a fresh backoff. */
  reconnect(): void {
    if (!this.wanted) return;
    clearTimeout(this.retryTimer);
    this.attempt = 0;
    this.hint = undefined;
    const child = this.child;
    this.child = undefined;
    this.report('connecting');
    if (!child) return this.spawnOnce();
    // The BLE link must be free before the next attempt connects.
    terminate(child).then(() => {
      if (this.wanted && !this.child) this.spawnOnce();
    });
  }

  stop(): void {
    this.wanted = false;
    clearTimeout(this.retryTimer);
    this.mapper?.stop();
    const child = this.child;
    this.child = undefined;
    if (child) void terminate(child);
  }

  private report(state: SourceState, message?: string): void {
    const s: SourceStatus = { kind: 'ring', state };
    const retrying = this.attempt > 0 && state !== 'streaming';
    if (message) s.message = message;
    else if (state === 'connecting') s.message = retrying ? `링을 찾는 중… (재시도 ${this.attempt}/${MAX_ATTEMPTS})` : '링을 찾는 중…';
    else if (state === 'connected') s.message = '링에 연결됨, 센서를 켜는 중…';
    if (retrying || state === 'error') {
      if (this.hint) s.hint = this.hint;
      if (retrying) {
        s.attempt = this.attempt;
        s.maxAttempts = MAX_ATTEMPTS;
      }
    }
    this.onStatus(s);
  }

  private spawnOnce(): void {
    if (!existsSync(BIN)) {
      this.report('error', 'ring-stream이 빌드되지 않았어요: npm run build:ring');
      return;
    }
    if (!existsSync(this.keyFile)) {
      this.hint = '링 인증에 실패했어요. 키 파일을 확인해 주세요.';
      this.report('error', `키 파일을 찾을 수 없어요: ${this.keyFile}`);
      return;
    }
    this.report('connecting');
    const child = spawn(BIN, [this.keyFile, this.nameFilter], { stdio: ['ignore', 'pipe', 'pipe'] });
    this.child = child;
    const mapper = this.mapper!;

    createInterface({ input: child.stdout! }).on('line', (line) => {
      if (this.child !== child) return;
      let msg: any;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      switch (msg.type) {
        case 'sample':
          this.onSample({ t: msg.t, x: msg.x, y: msg.y, z: msg.z });
          break;
        case 'status':
          if (msg.state === 'streaming') {
            this.attempt = 0;
            this.hint = undefined;
          }
          this.report(msg.state);
          break;
        case 'history':
          if (typeof msg.name === 'string' && typeof msg.ts === 'number' && msg.decoded && typeof msg.decoded === 'object') {
            mapper.history({ name: msg.name, ts: msg.ts, unix: typeof msg.unix === 'number' ? msg.unix : null, decoded: msg.decoded });
          }
          break;
        case 'battery':
          mapper.battery(Number(msg.percent));
          break;
        case 'device':
          this.sink?.device({ model: String(msg.model ?? ''), firmware: String(msg.firmware ?? ''), serial: String(msg.serial ?? '') });
          break;
        case 'clock':
          console.log(`[ring] clock: ring ts ${msg.ts} = ${new Date(Number(msg.unix) * 1000).toISOString()}`);
          break;
      }
    });
    let errText = '';
    createInterface({ input: child.stderr! }).on('line', (line) => {
      errText = (errText + '\n' + line).slice(-2000);
      console.error('[ring-stream]', line);
    });
    child.on('exit', (code) => {
      if (this.child !== child) return; // stopped or replaced on purpose
      this.child = undefined;
      mapper.flush();
      if (!this.wanted) return;
      this.hint = ringErrorHint(errText) ?? this.hint;
      this.attempt += 1;
      if (this.attempt > MAX_ATTEMPTS) {
        this.attempt = 0;
        this.hint ??= `ring-stream이 종료됐어요 (code ${code}).`;
        this.report('error', `링에 연결하지 못해 자동 재시도를 멈췄어요. '다시 연결'을 눌러 주세요.`);
        return;
      }
      this.report('connecting');
      this.retryTimer = setTimeout(() => {
        if (this.wanted && !this.child) this.spawnOnce();
      }, backoffMs(this.attempt));
    });
  }
}

/** SIGINT lets ring-stream switch the real-time stream off; if the BLE write hangs, force it. */
function terminate(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    const force = setTimeout(() => child.kill('SIGKILL'), 3000);
    child.once('exit', () => {
      clearTimeout(force);
      resolve();
    });
    child.kill('SIGINT');
  });
}

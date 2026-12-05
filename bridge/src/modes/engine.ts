import {
  ACTION_PERMISSION,
  GESTURES,
  PERMISSIONS,
  type Action,
  type ActionLogEntry,
  type GestureId,
  type HealthEvent,
  type HealthSnapshot,
  type Mode,
  type ModeState,
  type PermissionId,
  type ServerMessage,
  type SystemStatus,
} from '../../../shared/protocol.ts';
import { executeAction } from '../actions/execute.ts';
import { checkAccessibility } from '../actions/native.ts';
import { actionIcon, Hud, TONE } from '../hud.ts';
import { hasBuild, removePlugin } from '../plugins/workspace.ts';
import { ScriptProcess } from '../sandbox/host.ts';
import { DATA_DIR, readJson, writeJsonAtomic } from '../storage.ts';
import type { Sample } from '../types.ts';
import { GrantStore } from './grants.ts';
import { ModeStore } from './store.ts';
import { parseAction, validateMode } from './validate.ts';

const STATE_FILE = DATA_DIR + 'state.json';
/** One physical gesture can be seen more than once; ignore repeats this close together. */
const COOLDOWN_MS = 400;
/** A script may request at most this many actions per second; the rest are blocked. */
const SCRIPT_ACTIONS_PER_SEC = 10;
/** Script errors (e.g. a throwing sample handler at 50 Hz) are reported at most this often. */
const SCRIPT_ERROR_EVERY_MS = 1000;

type Send = (msg: ServerMessage) => void;

/**
 * Modes, permission grants, and gesture → action dispatch. The server feeds it
 * client messages and detector gestures; it answers through `reply` (the
 * requesting client) and `broadcast` (everyone).
 */
export class ModeEngine {
  private modes = new ModeStore();
  private grants = new GrantStore();
  private activeModeId: string | null = null;
  /** Default on, so nothing fires on the developer's Mac until asked. */
  private dryRun = true;
  /** On-screen gesture HUD on the Mac; persisted, default on. */
  private overlay = true;
  /**
   * Clients that asked to suspend actions (a web game handling gestures
   * itself). In memory only; a client's entry goes when its socket closes.
   */
  private suspendedBy = new Set<object>();
  private hud = new Hud();
  private system: SystemStatus = { accessibility: null };
  private lastFired = new Map<GestureId, number>();
  private broadcast: Send;
  /** The active mode's script, if it has one and is granted. */
  private script: ScriptProcess | undefined;
  private scriptActions: number[] = [];
  private scriptRateNoticeAt = 0;
  private scriptErrorAt = 0;
  private healthSnapshot: () => HealthSnapshot | undefined;

  constructor(broadcast: Send, healthSnapshot: () => HealthSnapshot | undefined = () => undefined) {
    this.broadcast = broadcast;
    this.healthSnapshot = healthSnapshot;
    const saved = readJson<{ activeModeId?: string | null; dryRun?: boolean; overlay?: boolean }>(STATE_FILE, {});
    if (typeof saved.dryRun === 'boolean') this.dryRun = saved.dryRun;
    if (typeof saved.overlay === 'boolean') this.overlay = saved.overlay;
    this.hud.setEnabled(this.overlay);
    const active = saved.activeModeId ? this.modes.get(saved.activeModeId) : undefined;
    if (active && this.grants.missing(active).length === 0) this.activeModeId = active.id;
    this.syncScript();
  }

  /** Kills the script and HUD processes; call on bridge shutdown. */
  shutdown(): void {
    this.script?.stop();
    this.script = undefined;
    this.hud.stop();
  }

  /** A WebSocket closed: drop its suspension so a closed game tab never leaves the ring dead. */
  clientClosed(client: object): void {
    if (this.suspendedBy.delete(client) && this.suspendedBy.size === 0) {
      console.log('[modes] actions resumed (suspending client disconnected)');
      this.changed();
    }
  }

  private get suspended(): boolean {
    return this.suspendedBy.size > 0;
  }

  /** Pid of the running script process (for diagnostics and tests). */
  /** A saved mode (builtin or user), for the plugin HTTP server. */
  mode(id: string): Mode | undefined {
    return this.modes.get(id);
  }

  scriptPid(): number | undefined {
    return this.script?.pid;
  }

  state(): ModeState {
    const modes = this.modes.all();
    return {
      modes,
      activeModeId: this.activeModeId,
      grants: this.grants.list(modes),
      dryRun: this.dryRun,
      overlay: this.overlay,
      actionsSuspended: this.suspended,
      system: { ...this.system },
    };
  }

  /**
   * Returns false for message types that aren't the engine's. `client`
   * identifies the sender (its socket) for per-client state like suspension.
   */
  handle(msg: any, reply: Send, client: object = reply): boolean {
    switch (msg?.type) {
      case 'mode.activate':
        this.activate(String(msg.id), reply);
        return true;
      case 'mode.deactivate':
        this.setActive(null);
        return true;
      case 'permission.grant': {
        const mode = this.modes.get(String(msg.modeId));
        if (!mode) return this.error(reply, '모드를 찾을 수 없습니다.');
        this.grants.grant(mode);
        this.changed();
        return true;
      }
      case 'permission.revoke': {
        const id = String(msg.modeId);
        this.grants.revoke(id);
        if (this.activeModeId === id) this.setActive(null);
        else this.changed();
        return true;
      }
      case 'mode.save':
        this.save(msg.mode, reply);
        return true;
      case 'mode.delete': {
        const id = String(msg.id);
        if (this.modes.isBuiltin(id)) return this.error(reply, '기본 제공 모드는 삭제할 수 없습니다.');
        if (!this.modes.remove(id)) return this.error(reply, '모드를 찾을 수 없습니다.');
        removePlugin(id);
        this.grants.revoke(id);
        if (this.activeModeId === id) this.setActive(null);
        else this.changed();
        return true;
      }
      case 'settings.dryRun':
        if (typeof msg.value !== 'boolean') return true;
        this.dryRun = msg.value;
        this.persist();
        this.changed();
        return true;
      case 'settings.overlay':
        if (typeof msg.value !== 'boolean') return true;
        this.overlay = msg.value;
        this.hud.setEnabled(this.overlay);
        this.persist();
        this.changed();
        if (this.overlay) this.hud.show({ title: '제스처 표시 켜짐', subtitle: '동작할 때마다 화면에 표시합니다', icon: '✓', tone: 'ok' });
        return true;
      case 'actions.suspend': {
        if (typeof msg.value !== 'boolean') return true;
        const was = this.suspended;
        // true: this client takes the ring over. false: actions resume for everyone.
        if (msg.value) this.suspendedBy.add(client);
        else this.suspendedBy.clear();
        if (was !== this.suspended) {
          console.log(`[modes] actions ${this.suspended ? 'suspended' : 'resumed'}`);
          this.changed();
        }
        return true;
      }
      case 'action.test': {
        if (!(msg.gesture in GESTURES)) return this.error(reply, '알 수 없는 제스처입니다.');
        const mode = this.active();
        if (!mode) return this.error(reply, '활성화된 모드가 없습니다.');
        if (this.suspended) return this.error(reply, '다른 화면이 제스처를 쓰는 중이라 동작이 일시 중지되어 있습니다.');
        if (!mode.bindings.some((b) => b.gesture === msg.gesture) && !mode.script) {
          return this.error(reply, `'${GESTURES[msg.gesture as GestureId].label}'에 연결된 동작이 없습니다.`);
        }
        this.onGesture(msg.gesture);
        return true;
      }
      case 'system.check':
        void this.checkSystem();
        return true;
    }
    return false;
  }

  /** Called for every detector gesture. Unbound gestures are silently ignored. */
  onGesture(gesture: string): void {
    if (!(gesture in GESTURES)) return;
    void this.dispatch(gesture as GestureId);
    this.script?.gesture(gesture);
  }

  /** Every raw sample, for scripts that use ring.onSample. */
  onSample(s: Sample): void {
    this.script?.sample(s);
  }

  /** Every health ingredient, for scripts that use ring.onHealth / ring.health(). */
  onHealth(e: HealthEvent): void {
    this.script?.health(e);
  }

  /** The source changed (values reset): ring.health() must not keep the old source's values. */
  onHealthSnapshot(s: HealthSnapshot): void {
    this.script?.healthSnapshot(s.latest);
  }

  async checkSystem(): Promise<void> {
    this.system = { accessibility: await checkAccessibility() };
    this.changed();
  }

  private async dispatch(gesture: GestureId): Promise<void> {
    if (this.suspended) return;
    const mode = this.active();
    const binding = mode?.bindings.find((b) => b.gesture === gesture);
    if (!mode || !binding) return;

    const t = Date.now();
    if (t - (this.lastFired.get(gesture) ?? -Infinity) < COOLDOWN_MS) return;
    this.lastFired.set(gesture, t);
    await this.perform(mode, gesture, binding.label, binding.action);
  }

  /** An action request from the active mode's script. The child is untrusted, so everything is re-checked. */
  private async scriptAction(proc: ScriptProcess, raw: unknown, rawLabel: string | undefined): Promise<void> {
    const mode = this.active();
    if (proc !== this.script || !mode || mode.id !== proc.modeId || !mode.script) return;
    // Suspended: the script keeps running (and seeing the ring) but its actions are dropped unlogged.
    if (this.suspended) return;
    const t = Date.now();
    this.scriptActions = this.scriptActions.filter((x) => t - x < 1000);
    const r = parseAction(raw);
    if ('error' in r) {
      this.scriptError(r.error);
      return;
    }
    const label = (rawLabel ?? '').trim().slice(0, 40) || `스크립트: ${r.action.type}`;
    if (this.scriptActions.length >= SCRIPT_ACTIONS_PER_SEC) {
      // Report the first excess per second; a runaway loop shouldn't flood the log.
      if (t - this.scriptRateNoticeAt < 1000) return;
      this.scriptRateNoticeAt = t;
      await this.perform(mode, 'script', label, r.action, `스크립트 동작이 너무 많습니다 (초당 최대 ${SCRIPT_ACTIONS_PER_SEC}회).`);
      return;
    }
    this.scriptActions.push(t);
    await this.perform(mode, 'script', label, r.action);
  }

  /** The single path every action takes, from a binding or a script. */
  private async perform(mode: Mode, gesture: GestureId | 'script', label: string, action: Action, blocked?: string): Promise<void> {
    const entry: ActionLogEntry = { t: Date.now(), modeId: mode.id, gesture, label, action, result: 'dry_run' };
    // Activation already checked this; re-check here so a stale or tampered
    // state can never run an action the user didn't approve.
    const need = ACTION_PERMISSION[action.type];
    const missing = this.grants.missing(mode);
    if (blocked) {
      entry.result = 'blocked';
      entry.message = blocked;
    } else if (missing.length > 0 || !mode.permissions.includes(need)) {
      entry.result = 'blocked';
      entry.message = `권한이 없습니다: ${[...new Set<PermissionId>([...missing, need])].map((p) => PERMISSIONS[p].label).join(', ')}`;
    } else if (!this.dryRun) {
      try {
        entry.message = await executeAction(action);
        entry.result = 'executed';
      } catch (e) {
        entry.result = 'error';
        entry.message = (e as Error).message;
      }
    }
    if (entry.message === undefined) delete entry.message;
    console.log('[action]', mode.id, gesture, action.type, entry.result, entry.message ?? '');
    this.broadcast({ type: 'action', ...entry });
    // After dispatch, so the card can never delay the action itself.
    const failed = entry.result === 'blocked' || entry.result === 'error';
    this.hud.show({
      title: label,
      subtitle: failed && entry.message ? entry.message : gesture === 'script' ? '스크립트' : GESTURES[gesture].label,
      icon: actionIcon(action),
      tone: TONE[entry.result],
    });
  }

  private activate(id: string, reply: Send): void {
    const mode = this.modes.get(id);
    if (!mode) {
      this.error(reply, '모드를 찾을 수 없습니다.');
      return;
    }
    const missing = this.grants.missing(mode);
    if (missing.length > 0) {
      reply({ type: 'permission.request', modeId: id, missing });
      return;
    }
    this.setActive(id);
  }

  private save(input: unknown, reply: Send): void {
    const r = validateMode(input);
    if ('error' in r) {
      this.error(reply, r.error);
      return;
    }
    if (this.modes.isBuiltin(r.mode.id)) {
      this.error(reply, '기본 제공 모드는 덮어쓸 수 없습니다. 복사본으로 저장하세요.');
      return;
    }
    // uiHash must name a screen the bridge built itself (see plugins/workspace.ts).
    if (r.mode.uiHash && !hasBuild(r.mode.id, r.mode.uiHash)) {
      this.error(reply, '이 모드의 화면 파일을 찾을 수 없습니다. AI에게 화면을 다시 만들어 달라고 해 주세요.');
      return;
    }
    this.modes.put(r.mode);
    // A behavior change voids the grant (its hash no longer matches); an
    // active mode must stop rather than keep running unapproved bindings.
    if (this.activeModeId === r.mode.id && this.grants.missing(r.mode).length > 0) this.setActive(null);
    else this.changed();
  }

  private active(): Mode | undefined {
    return this.activeModeId ? this.modes.get(this.activeModeId) : undefined;
  }

  private setActive(id: string | null): void {
    const before = this.active();
    this.activeModeId = id;
    this.lastFired.clear();
    this.persist();
    this.syncScript();
    this.changed();
    const now = this.active();
    if (now) {
      this.hud.show({
        title: `${now.name} 적용됨`,
        subtitle: this.dryRun ? '실제 입력은 보내지 않습니다' : '링 제스처로 제어합니다',
        icon: '✓',
        tone: this.dryRun ? 'test' : 'ok',
      });
    } else if (before) {
      this.hud.show({ title: `${before.name} 해제됨`, subtitle: '제스처 동작이 꺼졌습니다', icon: '⏻', tone: 'ok' });
    }
  }

  /**
   * Runs the active mode's script iff it has one and its grant is valid; kills
   * any other. Re-activating a mode whose script died starts it again.
   */
  private syncScript(): void {
    const mode = this.active();
    const want = mode?.script && this.grants.missing(mode).length === 0 ? mode : undefined;
    if (this.script && this.script.modeId !== want?.id) {
      this.script.stop();
      this.script = undefined;
    }
    if (!want || this.script) return;
    this.scriptActions = [];
    const proc: ScriptProcess = new ScriptProcess(want.id, want.script!, this.healthSnapshot()?.latest ?? {}, {
      action: (a, label) => void this.scriptAction(proc, a, label),
      log: (text) => console.log(`[script ${want.id}]`, text),
      error: (message) => {
        if (proc === this.script) this.scriptError(message);
      },
      exit: (reason) => {
        if (proc !== this.script) return;
        this.script = undefined;
        if (reason) {
          console.warn(`[script ${want.id}]`, reason);
          this.broadcast({ type: 'mode.error', message: reason });
        }
      },
    });
    this.script = proc;
    console.log(`[script ${want.id}] started pid ${proc.pid}`);
  }

  private scriptError(message: string): void {
    const t = Date.now();
    if (t - this.scriptErrorAt < SCRIPT_ERROR_EVERY_MS) return;
    this.scriptErrorAt = t;
    console.warn('[script error]', message);
    this.broadcast({ type: 'mode.error', message: `스크립트 오류: ${message.split('\n').slice(0, 3).join('\n')}` });
  }

  private persist(): void {
    writeJsonAtomic(STATE_FILE, { activeModeId: this.activeModeId, dryRun: this.dryRun, overlay: this.overlay });
  }

  private changed(): void {
    this.broadcast({ type: 'modes', ...this.state() });
  }

  private error(reply: Send, message: string): true {
    reply({ type: 'mode.error', message });
    return true;
  }
}

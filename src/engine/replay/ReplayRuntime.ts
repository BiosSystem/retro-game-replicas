import Phaser from 'phaser';
import { InputManager } from '../InputManager';
import { ReplayPlayer, ReplayRecorder, signReplay, verifyReplay, type ReplayLedger, type SignedReplay } from './ReplayEngine';
import { loadGameScene, OVERLAY_SCENES } from '../../sceneRegistry';
import { isPanelShortcut } from '../../ui/shortcuts';
import type { HighScoreProof } from '../../core/crypto/HighScoreProof';

export class ReplayRuntime {
  private recorder?: ReplayRecorder; private scene = ''; private player?: ReplayPlayer; private loadedLedger?: ReplayLedger; private root?: HTMLElement; private readonly game: Phaser.Game;
  constructor(game: Phaser.Game) { this.game = game; this.installHud(); window.addEventListener('keydown', event => { if (isPanelShortcut(event, 'KeyR') && (!this.root?.hidden || this.game.scene.isActive('LobbyScene'))) this.toggleHud(); }); }
  sample() { if (this.player && this.game.scene.getScene(this.scene).sys.settings.status >= Phaser.Scenes.SHUTDOWN) this.endGame(); if (this.player) { const state = this.player.step(); InputManager.setReplayMask(state.mask); this.syncHud(state.tick, state.progress); if (state.progress >= 1) { this.player.pause(); this.player = undefined; InputManager.setReplayMask(null); } } else this.record(); }
  private record() {
    const scenes = this.game.scene.getScenes(true);
    if (scenes.some(scene => scene.scene.key === 'GameOverScene')) return this.endRecording();
    // A menu over a game only interrupts it: keep the recorder and add nothing until the game runs again.
    if (scenes.some(scene => OVERLAY_SCENES.has(scene.scene.key))) return;
    const scene = scenes.find(candidate => candidate.scene.key !== 'LobbyScene')?.scene.key ?? '';
    if (scene !== this.scene) { this.endRecording(); this.scene = scene; if (scene) { this.recorder = new ReplayRecorder(scene, 0x42594f53); this.endOnRestart(scene); } }
    this.recorder?.record(InputManager.getP1Mask());
  }
  private endRecording = () => { if (this.recorder) void this.persist(this.recorder.finish()); this.recorder = undefined; this.scene = ''; };
  private endGame() { this.endRecording(); if (this.player) InputManager.setReplayMask(null); this.player = undefined; this.showHud(false); }
  // A restart keeps the scene key, so the start event separates two games. A start on a higher level is the next floor of the same game.
  private endOnRestart(key: string) { const { events, settings } = this.game.scene.getScene(key).sys; const level = () => Number((settings.data as { level?: number }).level ?? 1); const before = level(); events.once('start', () => level() > before ? this.endOnRestart(key) : this.endGame()); }
  async load(ledger: ReplayLedger) { if (!this.game.scene.keys[ledger.scene]) this.game.scene.add(ledger.scene, await loadGameScene(ledger.scene), false); this.recorder = undefined; this.loadedLedger = ledger; for (const running of this.game.scene.getScenes(false)) if (running.scene.isActive() || running.scene.isPaused()) this.game.scene.stop(running.scene.key); this.game.scene.start(ledger.scene, { seed: ledger.seed, replay: true, difficulty: 'NORMAL', mode: 'SOLO' }); this.scene = ledger.scene; this.endOnRestart(ledger.scene); this.player = new ReplayPlayer(ledger); this.player.play(); InputManager.setReplayMask(0); this.showHud(true); }
  async prove(scene: string, score: number) { if (!this.recorder || this.scene !== scene || !Number.isFinite(score)) return; const ledger = this.recorder.finish(); const crypto = await import('../../core/crypto/HighScoreProof'); const { VerifiedScoreStore } = await import('../../core/leaderboard/VerifiedScoreStore'); const proof = await crypto.signProof(scene, Math.max(0, Math.floor(score)), crypto.compressReplay(ledger), await crypto.createProofIdentity()); new VerifiedScoreStore().put(proof); window.dispatchEvent(new CustomEvent('arcade-proof-ready', { detail: proof })); return proof; }
  async watchProof(proof: HighScoreProof) { const { expandReplay } = await import('../../core/crypto/HighScoreProof'); const masks = expandReplay(proof.replay); const inputs: ReplayLedger['inputs'] = []; for (let tick = 0; tick < masks.length; tick++) if (tick === 0 || masks[tick] !== masks[tick - 1]) inputs.push({ tick, mask: masks[tick] }); await this.load({ version: 1, scene: proof.game, seed: proof.replay.seed, tickRate: 60, durationTicks: proof.replay.ticks, inputs }); }
  private async persist(ledger: ReplayLedger) { const signed = await signReplay(ledger); const json = JSON.stringify(signed); if (json.length < 262144) localStorage.setItem('retro_replay_latest_v1', json); }
  private installHud() { const root = document.createElement('aside'); root.className = 'replay-hud'; root.hidden = true; root.dataset.arcadeOverlay = 'true'; root.innerHTML = '<strong>REPLAY SPECTATOR</strong><button data-play>PLAY</button><button data-pause>PAUSE</button><button data-rewind>-5S</button><button data-forward>+5S</button><input data-timeline type="range" min="0" max="1000" value="0"><output data-time>0</output><button data-close>ESC EXIT</button>'; document.body.appendChild(root); this.root = root; root.querySelector('[data-close]')?.addEventListener('click', () => this.showHud(false)); root.querySelector('[data-play]')?.addEventListener('click', () => this.player?.play()); root.querySelector('[data-pause]')?.addEventListener('click', () => this.player?.pause()); root.querySelector('[data-rewind]')?.addEventListener('click', () => this.seekRelative(-300)); root.querySelector('[data-forward]')?.addEventListener('click', () => this.seekRelative(300)); root.querySelector<HTMLInputElement>('[data-timeline]')?.addEventListener('input', event => { const target = event.target as HTMLInputElement; if (this.loadedLedger && this.player) this.player.seek(Math.floor(Number(target.value) / 1000 * this.loadedLedger.durationTicks)); }); window.addEventListener('arcade-watch-proof', event => void this.watchProof((event as CustomEvent<HighScoreProof>).detail)); window.addEventListener('keydown', event => { if (event.code === 'Escape' && !root.hidden) this.showHud(false); }); }
  private readLatest() { try { return JSON.parse(localStorage.getItem('retro_replay_latest_v1') ?? 'null') as SignedReplay | null; } catch { return null; } }
  private toggleHud() { this.showHud(Boolean(this.root?.hidden)); if (!this.player) void this.openLatest(); }
  private async openLatest() { const replay = this.readLatest(); if (!replay || !await verifyReplay(replay)) { this.root?.querySelector<HTMLOutputElement>('[data-time]')?.setAttribute('value', 'INVALID'); return; } await this.load(replay.ledger); }
  private showHud(show: boolean) { if (this.root) this.root.hidden = !show; }
  private seekRelative(delta: number) { if (!this.player) return; const state = this.player.state(); this.player.seek(state.tick + delta); }
  private syncHud(tick: number, progress: number) { const slider = this.root?.querySelector<HTMLInputElement>('[data-timeline]'); const output = this.root?.querySelector<HTMLOutputElement>('[data-time]'); if (slider) slider.value = String(Math.floor(progress * 1000)); if (output) output.value = `${(tick / 60).toFixed(1)}S`; }
}

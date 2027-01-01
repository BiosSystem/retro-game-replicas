import { afterEach, describe, expect, it, vi } from 'vitest';
import { AudioEngine, getEffectPlan } from './AudioEngine';

describe('procedural audio plans', () => {
  it('builds a descending laser envelope', () => {
    const plan = getEffectPlan('LASER');
    expect(plan.noise).toBe(false);
    expect(plan.tones[0]).toMatchObject({ frequency: 880, endFrequency: 220, type: 'square' });
  });

  it('layers filtered noise into explosions', () => {
    const plan = getEffectPlan('EXPLOSION');
    expect(plan.noise).toBe(true);
    expect(plan.tones[0].endFrequency).toBeLessThan(plan.tones[0].frequency);
  });

  it('schedules stage notes in ascending order', () => {
    const notes = getEffectPlan('STAGE_CLEAR').tones;
    expect(notes.map(note => note.frequency)).toEqual([523, 659, 784, 1047]);
    expect(notes.map(note => note.delay)).toEqual([0, 0.11, 0.22, 0.33]);
  });
});

describe('sound switch', () => {
  afterEach(() => { vi.unstubAllGlobals(); Reflect.set(AudioEngine, 'masterGain', null); });

  function player(stored: Record<string, string>) {
    const values = new Map(Object.entries(stored));
    vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } });
    const gain = { value: 1 };
    Reflect.set(AudioEngine, 'masterGain', { gain });
    return { values, gain };
  }

  it('restores the chosen volume after sound is switched off and on', () => {
    const { values, gain } = player({ retro_master_volume: '0.8' });
    AudioEngine.setMuted(true);
    expect([gain.value, values.get('retro_master_volume'), values.get('retro_sound_muted')]).toEqual([0, '0.8', 'true']);
    AudioEngine.setMuted(false);
    expect([gain.value, values.get('retro_sound_muted')]).toEqual([0.8, 'false']);
  });

  it('stays silent when the volume changes while sound is off', () => {
    const { values, gain } = player({ retro_master_volume: '0.5', retro_sound_muted: 'true' });
    AudioEngine.setVolume(0.6);
    expect([gain.value, values.get('retro_master_volume')]).toEqual([0, '0.6']);
  });

  it('recovers a zero volume stored by an older version', () => {
    const { gain } = player({ retro_master_volume: '0', retro_sound_muted: 'true' });
    AudioEngine.setMuted(false);
    expect(gain.value).toBe(0.5);
  });
});

import type Phaser from 'phaser';

// A panel shortcut stays quiet while the player types, and while a scene on screen listens to the same key.
export function isPanelShortcut(event: KeyboardEvent, code: `Key${string}`) {
  if (event.code !== code || event.ctrlKey || event.metaKey || event.altKey) return false;
  if ((event.target as Element | null)?.matches?.('input, textarea, select')) return false;
  const scenes = (window as typeof window & { game?: Phaser.Game }).game?.scene.getScenes(true) ?? [];
  return !scenes.some(({ scene, input }) => {
    const keyboard = input.keyboard;
    if (!keyboard) return false;
    // The lobby listens to every key only to notice activity.
    return keyboard.listenerCount(`keydown-${code.slice(3)}`) > 0 || (scene.key !== 'LobbyScene' && keyboard.listenerCount('keydown') > 0);
  });
}

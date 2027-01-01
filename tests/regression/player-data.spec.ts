import { expect, test, type Page } from '@playwright/test';

interface TestScene { options: string[]; selectedIndex: number; selectOption(): void; scene: { launch(key: string, data: unknown): void; pause(): void } }
type TestWindow = Window & { game: { scene: { getScene(key: string): unknown; isActive(key: string): boolean } } };

test('keeps achievements after a reload and adds to them', async ({ page }) => {
  await open(page);
  await page.evaluate(() => localStorage.setItem('retro_achievements_v1', JSON.stringify({ unlocked: ['first_blood'], gamesPlayed: ['PongScene', 'TetrisScene'], totalPlays: 7 })));
  await page.reload();
  await page.locator('#app canvas').first().waitFor();
  await startSnake(page);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('retro_achievements_v1')!))).toEqual({ unlocked: ['first_blood'], gamesPlayed: ['PongScene', 'TetrisScene', 'SnakeScene'], totalPlays: 8 });
});

test('saves the score when the player quits from Game Over', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('bios_arcade_profile_v1', JSON.stringify({ version: 1, name: 'ZED', avatarSeed: 'seed-1234' })));
  await open(page);
  await startSnake(page);
  await gameOver(page, 777);
  await page.keyboard.press('Escape');
  await expectActive(page, 'LobbyScene');
  const ledger = await page.evaluate(() => JSON.parse(localStorage.getItem('bios_arcade_ledger_v3') ?? '{}'));
  expect(ledger['SnakeScene:NORMAL']).toEqual([expect.objectContaining({ score: 777, name: 'ZED' })]);
});

test('records the whole game across a pause and replays it from the lobby', async ({ page }) => {
  await open(page);
  await startSnake(page);
  const before = await page.evaluate(() => new Promise<number>(resolve => {
    const started = performance.now(); let frames = 0;
    const count = () => { frames++; if (performance.now() - started < 600) requestAnimationFrame(count); else resolve(frames); };
    requestAnimationFrame(count);
  }));
  await page.keyboard.press('Escape');
  await expectActive(page, 'PauseScene');
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  await expectActive(page, 'SnakeScene');
  await gameOver(page, 5);
  await expect.poll(() => latestReplay(page)).toMatchObject({ scene: 'SnakeScene' });
  await page.keyboard.press('Escape');
  await expectActive(page, 'LobbyScene');
  await page.waitForTimeout(200);
  const replay = await latestReplay(page);
  expect(replay.scene).toBe('SnakeScene');
  expect(replay.durationTicks).toBeGreaterThanOrEqual(before - 5);
  await page.keyboard.press('r');
  await expectActive(page, 'SnakeScene');
  expect(await isActive(page, 'LobbyScene')).toBe(false);
  expect(await isActive(page, 'GameOverScene')).toBe(false);
});

test('starts a new recording when a paused game is restarted', async ({ page }) => {
  await open(page);
  await startSnake(page);
  await page.waitForTimeout(700);
  await page.keyboard.press('Escape');
  await expectActive(page, 'PauseScene');
  await page.waitForTimeout(300);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expectActive(page, 'SnakeScene');
  await expect.poll(() => latestReplay(page)).toMatchObject({ scene: 'SnakeScene' });
  const first = await latestReplay(page);
  await gameOver(page, 5);
  await expect.poll(async () => (await latestReplay(page)).durationTicks).not.toBe(first.durationTicks);
});

test('wipes scores and save states from every store', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    localStorage.setItem('bios_arcade_ledger_v3', JSON.stringify({ 'SnakeScene:NORMAL': [{ name: 'ME', score: 4321, recordedAt: 1 }] }));
    for (const [name, version, store, keyPath] of [['retro_swarm_scores_v1', 2, 'scores', 'id'], ['bios_arcade_save_states_v1', 1, 'states', 'slot']] as const) {
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open(name, version);
        request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(store)) request.result.createObjectStore(store, { keyPath }); };
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const transaction = request.result.transaction(store, 'readwrite');
          transaction.objectStore(store).put({ [keyPath]: 'probe', clock: 1 });
          transaction.oncomplete = () => { request.result.close(); resolve(); };
        };
      });
    }
  });
  // Opening the panel makes the page itself hold the save state database open.
  await page.locator('#save-state-toggle').click();
  await page.waitForTimeout(200);
  const dialogs: string[] = [];
  page.on('dialog', dialog => { dialogs.push(dialog.type()); void dialog.accept(); });
  const reloaded = page.waitForEvent('load');
  await page.keyboard.press('Escape');
  await page.keyboard.press('s');
  await expectActive(page, 'SettingsScene');
  await page.evaluate(() => {
    const settings = (window as unknown as TestWindow).game.scene.getScene('SettingsScene') as TestScene;
    settings.selectedIndex = settings.options.indexOf('WIPE SAVE DATA');
    setTimeout(() => settings.selectOption());
  });
  await reloaded;
  await page.locator('#app canvas').first().waitFor();
  expect(dialogs).toEqual(['confirm']);
  const left = await page.evaluate(async () => {
    const count = (name: string, store: string) => new Promise<number>((resolve, reject) => {
      const request = indexedDB.open(name);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        if (!request.result.objectStoreNames.contains(store)) { request.result.close(); resolve(0); return; }
        const total = request.result.transaction(store).objectStore(store).count();
        total.onsuccess = () => { request.result.close(); resolve(total.result); };
      };
    });
    return [localStorage.getItem('bios_arcade_ledger_v3'), await count('retro_swarm_scores_v1', 'scores'), await count('bios_arcade_save_states_v1', 'states')];
  });
  expect(left).toEqual([null, 0, 0]);
});

async function open(page: Page) {
  await page.addInitScript(() => localStorage.setItem('bios_arcade_free_play', 'true'));
  await page.goto('/');
  await page.locator('#app canvas').first().waitFor();
}
async function startSnake(page: Page) {
  await page.evaluate(() => { const lobby = (window as unknown as TestWindow).game.scene.getScene('LobbyScene') as { handleSpace(): void }; lobby.handleSpace(); lobby.handleSpace(); });
  await expectActive(page, 'SnakeScene');
}
async function gameOver(page: Page, score: number) {
  await page.evaluate(value => {
    const snake = (window as unknown as TestWindow).game.scene.getScene('SnakeScene') as TestScene;
    snake.scene.pause();
    snake.scene.launch('GameOverScene', { scene: 'SnakeScene', title: 'TEST', score: value, difficulty: 'NORMAL', submitScore: true });
  }, score);
  await expectActive(page, 'GameOverScene');
  await page.waitForTimeout(250);
}
function latestReplay(page: Page) { return page.evaluate(() => (JSON.parse(localStorage.getItem('retro_replay_latest_v1') ?? 'null') as { ledger: { scene: string; durationTicks: number } } | null)?.ledger ?? { scene: '', durationTicks: 0 }); }
function isActive(page: Page, key: string) { return page.evaluate(name => (window as unknown as TestWindow).game.scene.isActive(name), key); }
function expectActive(page: Page, key: string) { return expect.poll(() => isActive(page, key)).toBe(true); }

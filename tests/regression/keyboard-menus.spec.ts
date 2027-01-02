import { expect, test, type Page } from '@playwright/test';

interface TestScene { selectedIndex: number; selectedGameIndex: number; mode: string; initials: string[]; scene: { launch(key: string, data: unknown): void; pause(): void } }
interface TestGame { scene: { getScene(key: string): unknown; isActive(key: string): boolean; start(key: string, data?: unknown): void } }
type TestWindow = Window & { game: TestGame };

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('bios_arcade_free_play', 'true'));
  await page.goto('/');
  await page.locator('#app canvas').first().waitFor();
});

test('moves the pause, settings and controller menus with the arrow keys', async ({ page }) => {
  await startSnake(page);
  await page.keyboard.press('Escape');
  await expectActive(page, 'PauseScene');
  await expectListening(page, 'PauseScene');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => read(page, 'PauseScene', 'selectedIndex')).toBe(2);
  await page.keyboard.press('ArrowUp');
  await expect.poll(() => read(page, 'PauseScene', 'selectedIndex')).toBe(1);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expectActive(page, 'SettingsScene');
  await expectListening(page, 'SettingsScene');
  for (let step = 0; step < 4; step++) await page.keyboard.press('ArrowDown');
  await expect.poll(() => read(page, 'SettingsScene', 'selectedIndex')).toBe(4);
  await page.keyboard.press('Enter');
  await expectActive(page, 'ControllerConfigScene');
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => read(page, 'ControllerConfigScene', 'selectedIndex')).toBe(1);
});

test('leaves the lobby alone while settings are open over it', async ({ page }) => {
  await page.keyboard.press('s');
  await expectActive(page, 'SettingsScene');
  await expectListening(page, 'SettingsScene');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('bios_arcade_preferences_v1') ?? '{}').theme)).toBe('CYBER');
  expect(await read(page, 'LobbyScene', 'selectedGameIndex')).toBe(0);
  expect(await read(page, 'LobbyScene', 'mode')).toBe('GAME_SELECT');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => read(page, 'LobbyScene', 'selectedGameIndex')).toBe(1);
});

test('keeps attract mode off while settings are open over the lobby', async ({ page }) => {
  await page.keyboard.press('s');
  await expectActive(page, 'SettingsScene');
  await expectListening(page, 'SettingsScene');
  await page.evaluate(() => {
    const lobby = (window as unknown as TestWindow).game.scene.getScene('LobbyScene') as unknown as { attract: { registerInput(now: number): void }; nextAttractCycle: number };
    lobby.attract.registerInput(-60_000);
    lobby.nextAttractCycle = 0;
  });
  await page.waitForTimeout(300);
  expect(await read(page, 'LobbyScene', 'selectedGameIndex')).toBe(0);
});

test('enters initials for a high score with the arrow keys', async ({ page }) => {
  await startSnake(page);
  await page.evaluate(() => {
    const snake = (window as unknown as TestWindow).game.scene.getScene('SnakeScene') as TestScene;
    snake.scene.pause();
    snake.scene.launch('NameEntryScene', { scene: 'SnakeScene', difficulty: 'NORMAL', score: 900 });
  });
  await expectActive(page, 'NameEntryScene');
  await expectListening(page, 'NameEntryScene');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => read(page, 'NameEntryScene', 'initials')).toEqual(['B', ' ', 'A']);
});

async function startSnake(page: Page) {
  await page.evaluate(() => { const lobby = (window as unknown as TestWindow).game.scene.getScene('LobbyScene') as { handleSpace(): void }; lobby.handleSpace(); lobby.handleSpace(); });
  await expectActive(page, 'SnakeScene');
}
function expectActive(page: Page, key: string) { return expect.poll(() => page.evaluate(name => (window as unknown as TestWindow).game.scene.isActive(name), key)).toBe(true); }
function read(page: Page, key: string, field: keyof TestScene) { return page.evaluate(([name, property]) => ((window as unknown as TestWindow).game.scene.getScene(name) as Record<string, unknown>)[property], [key, field] as const); }
// Menus ignore keys for a moment after they open, on the game's clock, which runs late on a slow machine.
function expectListening(page: Page, key: string) {
  return expect.poll(() => page.evaluate(name => {
    const { input } = (window as unknown as TestWindow).game.scene.getScene(name) as { input: { keyboard: { listenerCount(event: string): number } } };
    return input.keyboard.listenerCount('keydown-SPACE');
  }, key)).toBeGreaterThan(0);
}

import { test, expect, Page } from '@playwright/test';

const id = (n: number) => n.toString().padStart(32, '0');
const titles = ['The Last Lighthouse', 'A Place Between', 'Sunday in the City', 'Small Hours', 'The Long Way Home', 'Wild Coast', 'A Quiet Orbit', 'After the Rain'];
const drama = { id: id(80), title: 'Drama' };
const items = titles.map((title, i) => ({ id: id(i + 1), title, type: i === 5 ? 'Series' : 'Movie', year: 2020 + i % 5,
  overview: 'An unexpected journey brings old friends together, finding a little wonder in the places they thought they knew.',
  duration: 5400 + i * 120, genres: i < 2 ? ['Drama'] : [], audio: [{ index: 1, title: 'English · Stereo' }], subtitles: [{ index: 2, title: 'English' }], artwork: null }));
const basePlayer = { current: null, queue: [], state: 'idle', position: 0, volume: 70, audio: 1, subtitle: -1,
  channel_name: null, can_control: true, available: true, error: '', metrics: {} };

async function setup(page: Page, options: { loggedIn?: boolean; control?: boolean; playing?: boolean; seerrUrl?: string } = {}) {
  const state: any = { ...basePlayer, can_control: options.control ?? true };
  if (options.playing) Object.assign(state, { current: { ...items[0], key: 'current', requested_by: 'Alex', requester: { id: '123', name: 'Alex', avatar: '/test-avatar.svg' } }, state: 'playing', position: 1340, channel_name: 'Movie night', queue: [{ ...items[2], key: 'queued', requested_by: 'Sam', requester: { id: '456', name: 'Sam', avatar: '/missing-avatar.png' } }] });
  const actions: any[] = [];
  // Deterministic SSE source: production uses the real same-origin EventSource endpoint.
  await page.addInitScript(({ state }) => {
    class MockEvents extends EventTarget {
      onerror: any;
      timer: ReturnType<typeof setInterval>;
      constructor() {
        super();
        this.timer = setInterval(() => this.dispatchEvent(new MessageEvent('player', { data: JSON.stringify((window as any).__player || state) })), 100);
      }
      close() { clearInterval(this.timer); }
    }
    (window as any).EventSource = MockEvents;
  }, { state });
  await page.route('**/test-avatar.svg', route => route.fulfill({ contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#ec4899"/></svg>' }));
  await page.route('**/missing-avatar.png', route => route.fulfill({ status: 404, body: '' }));
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    let data: any;
    if (url.pathname === '/api/meta') data = { instance: 'https://community.example.test', seerr_url: options.seerrUrl ?? null, branding: { name: 'Test Community', color: '#ec4899', icon: '/test-avatar.svg', favicon: '/test-avatar.svg' } };
    else if (url.pathname === '/api/me') {
      if (options.loggedIn === false) return route.fulfill({ status: 401, json: { error: 'Sign in with Test Community.' } });
      data = { id: '123', name: 'Alex' };
    } else if (url.pathname === '/api/libraries') data = [{ id: id(90), title: 'Movies' }, { id: id(91), title: 'TV Shows' }];
    else if (url.pathname === '/api/genres') data = [drama];
    else if (url.pathname === '/api/featured') data = [];
    else if (url.pathname === '/api/items') {
      const q = (url.searchParams.get('q') || '').toLowerCase();
      const letter = url.searchParams.get('letter');
      const genre = url.searchParams.get('genre');
      const sort = url.searchParams.get('sort');
      const results = items.filter(i => i.title.toLowerCase().includes(q) &&
        (!letter || i.title.startsWith(letter)) && (!genre || i.genres.includes(drama.title)));
      if (sort === 'newest') results.sort((a, b) => b.year - a.year);
      data = { items: results, total: results.length };
    } else if (url.pathname.startsWith('/api/items/')) data = items.find(i => i.id === url.pathname.split('/').at(-1));
    else if (url.pathname === '/api/action') {
      const action = route.request().postDataJSON();
      actions.push(action);
      if (action.action === 'play') { state.current = { ...items.find(i => i.id === action.item_id), key: 'current', requested_by: 'Alex', requester: { id: '123', name: 'Alex', avatar: '/test-avatar.svg' } }; state.state = 'playing'; state.channel_name = 'Movie night'; }
      if (action.action === 'pause') state.state = 'paused';
      if (action.action === 'resume') state.state = 'playing';
      if (action.action === 'seek') state.position = action.position;
      if (action.action === 'tracks') Object.assign(state, { audio: action.audio, subtitle: action.subtitle });
      await page.evaluate(s => { (window as any).__player = s; }, state);
      data = state;
    } else data = state;
    await route.fulfill({ json: data });
  });
  return actions;
}

test('sign-in screen and responsive layout', async ({ page }, testInfo) => {
  await setup(page, { loggedIn: false });
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Sign in with Test Community' })).toHaveAttribute('href', '/auth/login');
  await expect(page.getByRole('heading', { name: 'Sign in to Cinema' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('welcome.png'), fullPage: true });
});

test('browse, search, details and play', async ({ page }, testInfo) => {
  const actions = await setup(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible();
  await expect(page.getByText('No title playing.')).toBeVisible();
  await expect(page.getByText('Queue is empty.')).toBeVisible();
  await expect(page.locator('.title-card')).toHaveCount(8);
  const first = await page.locator('.title-card').nth(0).boundingBox();
  const second = await page.locator('.title-card').nth(1).boundingBox();
  expect(second!.y).toBe(first!.y);
  await page.screenshot({ path: testInfo.outputPath('library.png'), fullPage: true });
  await page.getByRole('textbox', { name: 'Search library' }).fill('Lighthouse');
  await expect(page.locator('.title-card')).toHaveCount(1);
  await page.locator('.title-card').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Start watching' }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  expect(actions[0]).toMatchObject({ action: 'play', item_id: items[0].id });
});

test('viewers outside voice cannot use controls', async ({ page }) => {
  await setup(page, { control: false, playing: true });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeDisabled();
  await expect(page.getByLabel('Playback position')).toBeDisabled();
  await expect(page.getByLabel('Subtitle track')).toBeDisabled();
  await expect(page.getByText('Join Movie night to use the controls.')).toBeVisible();
});

test('shared controls and track selection', async ({ page }, testInfo) => {
  const actions = await setup(page, { playing: true });
  await page.goto('/');
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
  await page.getByLabel('Subtitle track').selectOption('2');
  expect(actions.some(a => a.action === 'tracks' && a.subtitle === 2)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('playing.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});


test('default theme and requester identities survive image failures', async ({ page }) => {
  await setup(page, { playing: true });
  await page.goto('/');
  await expect(page).toHaveTitle('Test Community Cinema');
  await expect(page.locator('.credit')).toContainText('Requested by Alex');
  await expect(page.locator('.credit .avatar img')).toBeVisible();
  await expect(page.locator('.queue .requester')).toContainText('Requested by Sam');
  await expect(page.locator('.queue .avatar')).toHaveText('S');
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim())).toBe('#6948d8');
  await expect(page.locator('body')).not.toContainText('Fluxer');
});


test('failed artwork retries the same URL and recovers', async ({ page }) => {
  await setup(page);
  await page.clock.install();
  await page.route('**/api/items?**', route => route.fulfill({ json: {
    items: [{ ...items[0], artwork: '/api/artwork/poster' }], total: 1,
  } }));
  let requests = 0;
  await page.route('**/api/artwork/poster', route => {
    requests++;
    return requests === 1 ? route.fulfill({ status: 429, headers: { 'Retry-After': '5' }, body: '' })
      : route.fulfill({ contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="60"><rect width="40" height="60" fill="red"/></svg>' });
  });
  await page.goto('/');
  await expect.poll(() => requests).toBe(1);
  await expect(page.locator('.title-card .poster-fallback')).toBeVisible();
  await page.clock.runFor(6500);
  await expect(page.locator('.title-card .poster img')).toBeVisible();
  await expect.poll(() => page.locator('.title-card .poster img').evaluate(
    (img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  expect(requests).toBe(2);
});

test('permanently missing artwork stops retrying', async ({ page }) => {
  await setup(page);
  await page.clock.install();
  await page.route('**/api/items?**', route => route.fulfill({ json: {
    items: [{ ...items[0], artwork: '/api/artwork/missing' }], total: 1,
  } }));
  let requests = 0;
  await page.route('**/api/artwork/missing', route => {
    requests++;
    return route.fulfill({ status: 404, body: '' });
  });
  await page.goto('/');
  await expect.poll(() => requests).toBe(1);
  for (const [index, delay] of [6500, 11500, 21500].entries()) {
    await expect(page.locator('.title-card .poster-fallback')).toBeVisible();
    await page.clock.runFor(delay);
    await expect.poll(() => requests).toBe(index + 2);
  }
  await page.clock.runFor(60000);
  expect(requests).toBe(4);
  await expect(page.locator('.title-card .poster-fallback')).toBeVisible();
});


test('failed season navigation clears stale cards and retries without duplicate breadcrumbs', async ({ page }) => {
  await setup(page);
  const show = { ...items[5], title: 'The Office' };
  const season = { ...items[0], id: id(70), title: 'Season 1', type: 'Season' };
  let seasonAttempts = 0;
  await page.route('**/api/items?**', route => {
    const parent = new URL(route.request().url()).searchParams.get('parent');
    if (parent === season.id) {
      seasonAttempts++;
      if (seasonAttempts === 1) return route.fulfill({ status: 503,
        json: { error: 'Test Community membership is being synchronized.' } });
      return route.fulfill({ json: { items: [{ ...items[0], type: 'Episode', title: 'Pilot' }], total: 1 } });
    }
    return route.fulfill({ json: { items: parent === show.id ? [season] : [show], total: 1 } });
  });
  await page.goto('/');
  await page.locator('.title-card').filter({ hasText: 'The Office' }).click();
  await page.locator('.title-card').filter({ hasText: 'Season 1' }).click();
  await expect(page.getByRole('heading', { name: 'Could not load titles' })).toBeVisible();
  await expect(page.locator('.title-card')).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Library navigation' })
    .getByRole('button', { name: 'Season 1', exact: true })).toHaveCount(1);
  await page.getByRole('button', { name: 'Retry loading titles' }).click();
  await expect(page.locator('.title-card').filter({ hasText: 'Pilot' })).toBeVisible();
  expect(seasonAttempts).toBe(2);
  await expect(page.locator('.breadcrumbs button')).toHaveText(['Library', 'The Office', 'Season 1']);
});

test('letter, genre, search, and sort compose', async ({ page }) => {
  await setup(page);
  await page.goto('/');
  const filters = page.getByRole('navigation', { name: 'Filter by first letter' });
  await filters.getByRole('button', { name: 'A', exact: true }).click();
  await expect(page.locator('.title-card')).toHaveCount(3);
  await page.getByLabel('Genre').selectOption(drama.id);
  await expect(page.locator('.title-card > strong')).toHaveText(['A Place Between']);
  await filters.getByRole('button', { name: 'All', exact: true }).click();
  await page.getByLabel('Sort by').selectOption('newest');
  await expect(page.locator('.title-card > strong')).toHaveText(['A Place Between', 'The Last Lighthouse']);
  await page.getByRole('textbox', { name: 'Search library' }).fill('Lighthouse');
  await expect(page.locator('.title-card > strong')).toHaveText(['The Last Lighthouse']);
});

test('appearance is black with a violet accent by default and persists locally', async ({ page }) => {
  await setup(page);
  await page.goto('/');
  const accent = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
  await expect.poll(accent).toBe('#6948d8');
  expect(await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--accent-text').trim())).toBe('#ffffff');
  await page.getByRole('button', { name: 'Appearance settings' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByText('Forest', { exact: true }).click();
  await expect.poll(accent).toBe('#258463');
  await page.reload();
  await expect.poll(accent).toBe('#258463');
});

test('jump buttons and keyboard scrubbing send precise seek requests', async ({ page }) => {
  const actions = await setup(page, { playing: true });
  await page.goto('/');
  await page.getByRole('button', { name: 'Forward 30 seconds' }).click();
  await expect.poll(() => actions.at(-1)).toMatchObject({ action: 'seek', key: 'current', position: 1370 });
  await page.getByRole('button', { name: 'Back 30 seconds' }).click();
  await expect.poll(() => actions.at(-1)).toMatchObject({ action: 'seek', key: 'current', position: 1340 });
  const slider = page.getByLabel('Playback position');
  await expect(slider).toHaveAttribute('step', '0.1');
  await slider.press('ArrowRight');
  await expect.poll(() => actions.at(-1)).toMatchObject({ action: 'seek', key: 'current', position: 1341 });
  expect(actions.filter(action => action.action === 'seek')).toHaveLength(3);
});

test('dragging previews the timeline and seeks once on release', async ({ page }) => {
  const actions = await setup(page, { playing: true });
  await page.goto('/');
  const slider = page.getByLabel('Playback position');
  await expect(slider).toBeEnabled();
  await slider.scrollIntoViewIfNeeded();
  const box = (await slider.boundingBox())!;
  await page.mouse.move(box.x + box.width * .25, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * .75, box.y + box.height / 2, { steps: 5 });
  const preview = Number(await slider.inputValue());
  expect(preview).toBeGreaterThan(3900);
  expect(actions).toHaveLength(0);
  await page.mouse.up();
  await expect.poll(() => actions.at(-1)).toMatchObject({ action: 'seek', position: preview });
  expect(actions).toHaveLength(1);
  const seekEnd = page.waitForResponse(response => response.url().endsWith('/api/action'));
  await slider.press('End');
  await seekEnd;
  await expect.poll(() => actions.at(-1)).toMatchObject({ action: 'seek', position: 5399.9 });
});


test('scrolling appends pages, retries in place, and resets for a search', async ({ page }) => {
  await setup(page);
  const catalog = Array.from({ length: 97 }, (_, index) => ({
    ...items[0], id: id(1000 + index), title: 'Movie ' + String(index + 1).padStart(2, '0'),
  }));
  const offsets: number[] = [];
  let fail = true;
  await page.route('**/api/items?**', route => {
    const params = new URL(route.request().url()).searchParams;
    const start = Number(params.get('start') ?? '0');
    offsets.push(start);
    if (start === 40 && fail) {
      fail = false;
      return route.fulfill({ status: 503, json: { error: 'Temporary catalog error.' } });
    }
    const matches = catalog.filter(item => item.title.includes(params.get('q') ?? ''));
    return route.fulfill({ json: { items: matches.slice(start, start + 40), total: matches.length } });
  });

  await page.goto('/');
  const cards = page.locator('.title-card');
  await expect(cards).toHaveCount(40);
  await cards.last().scrollIntoViewIfNeeded();
  await expect(page.getByRole('button', { name: 'Retry loading titles' })).toBeVisible();
  await expect(cards).toHaveCount(40);
  await page.getByRole('button', { name: 'Retry loading titles' }).click();
  await expect(cards).toHaveCount(80);
  await expect(cards.first().locator('strong')).toHaveText('Movie 01');
  await cards.last().scrollIntoViewIfNeeded();
  await expect(cards).toHaveCount(97);
  expect(offsets).toEqual([0, 40, 40, 80]);
  await page.getByRole('textbox', { name: 'Search library' }).fill('97');
  await expect(cards.locator('strong')).toHaveText(['Movie 97']);
  expect(offsets.at(-1)).toBe(0);
});

test('featured previews rotate, can be paused, and support manual navigation', async ({ page }, testInfo) => {
  await setup(page, { playing: true });
  if (testInfo.project.name === 'desktop') await page.setViewportSize({ width: 1672, height: 941 });
  await page.clock.install();
  const featured = [items[3], items[6], items[1]].map(item => ({
    ...item, artwork: '/test-avatar.svg', backdrop: '/test-avatar.svg',
  }));
  await page.route('**/api/featured', route => route.fulfill({ json: featured }));
  await page.goto('/');
  const feature = page.getByRole('region', { name: 'Featured titles' });
  await expect(feature.getByRole('heading')).toHaveText(featured[0].title);
  await expect(feature.locator('.feature-backdrop img')).toBeVisible();
  await expect(feature.locator('.feature-content')).toHaveCSS('animation-name', 'feature-fade');
  await page.clock.runFor(7100);
  await expect(feature.getByRole('heading')).toHaveText(featured[1].title);
  await feature.getByRole('button', { name: 'Pause featured rotation' }).click();
  await page.mouse.move(0, 0);
  await page.getByRole('textbox', { name: 'Search library' }).focus();
  await page.clock.runFor(7500);
  await expect(feature.getByRole('heading')).toHaveText(featured[1].title);
  await feature.getByRole('button', { name: 'Next featured title' }).click();
  await expect(feature.getByRole('heading')).toHaveText(featured[2].title);
  await feature.getByRole('button', { name: 'View details' }).click();
  await expect(page.getByRole('dialog').getByRole('heading')).toHaveText(featured[2].title);

  if (testInfo.project.name === 'desktop') {
    const panel = await page.getByRole('complementary', { name: 'Now playing' }).boundingBox();
    const gallery = await page.locator('.poster-grid').boundingBox();
    const seek = await page.getByLabel('Playback position').boundingBox();
    expect(gallery!.width).toBeGreaterThan(1550);
    expect(panel!.x + panel!.width).toBeLessThanOrEqual(gallery!.x + gallery!.width + 1);
    expect(seek!.width).toBeGreaterThan(345);
  }
});

test('reduced motion pauses the featured rotation by default', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await setup(page);
  await page.clock.install();
  await page.route('**/api/featured', route => route.fulfill({
    json: items.slice(0, 3).map(item => ({ ...item, artwork: '/test-avatar.svg' })),
  }));
  await page.goto('/');
  const feature = page.getByRole('region', { name: 'Featured titles' });
  await expect(feature.getByRole('button', { name: 'Resume featured rotation' })).toBeVisible();
  await expect(feature.locator('.feature-content')).toHaveCSS('animation-name', 'none');
  await page.clock.runFor(8000);
  await expect(feature.getByRole('heading')).toHaveText(titles[0]);
});


test('the configured Seerr request opens a new tab alongside the relocated search', async ({ page }, testInfo) => {
  const destination = 'https://requests.example.test/seerr';
  await setup(page, { seerrUrl: destination });
  await page.context().route(destination, route => route.fulfill({ body: 'Request portal', contentType: 'text/plain' }));
  await page.goto('/');
  const tools = page.locator('.catalog-tools');
  await expect(tools.getByRole('button', { name: 'All titles' })).toBeVisible();
  await expect(tools.getByRole('textbox', { name: 'Search library' })).toBeVisible();
  await expect(page.locator('.title-card strong').first()).toHaveCSS('font-size', testInfo.project.name === 'desktop' ? '17px' : '16px');
  const link = page.getByRole('link', { name: 'Request something new' });
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  if (testInfo.project.name === 'desktop') {
    const search = (await tools.getByRole('textbox', { name: 'Search library' }).boundingBox())!;
    const request = (await link.boundingBox())!;
    expect(request.x).toBeGreaterThan(search.x + search.width);
    const panel = (await page.getByRole('complementary', { name: 'Now playing' }).boundingBox())!;
    expect(request.x).toBeCloseTo(panel.x, 0);
    expect(request.width).toBeCloseTo(panel.width, 0);
  }
  const popupPromise = page.waitForEvent('popup');
  await link.click();
  const popup = await popupPromise;
  await expect(popup).toHaveURL(destination);
  await expect(page).toHaveURL('/');
});


test('long featured titles wrap without clipping and hovered posters use the accent', async ({ page }, testInfo) => {
  await setup(page);
  const longTitle = 'American Pie Presents: Beta House and the Surprisingly Long Name for a Featured Movie';
  await page.route('**/api/featured', route => route.fulfill({
    json: [{ ...items[0], title: longTitle, artwork: '/test-avatar.svg' }],
  }));
  await page.goto('/');
  const title = page.getByRole('heading', { name: longTitle, exact: true });
  await expect(title).toBeVisible();
  expect(await title.evaluate(element => {
    const hero = element.closest('.library-feature')!.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(element);
    return getComputedStyle(element).webkitLineClamp === 'none' &&
      Array.from(range.getClientRects()).every(line =>
        line.left >= hero.left && line.right <= hero.right && line.top >= hero.top && line.bottom <= hero.bottom);
  })).toBe(true);
  if (testInfo.project.name === 'desktop') {
    const card = page.locator('.title-card').first();
    await card.hover();
    await expect(card.locator('.poster')).toHaveCSS('box-shadow', /rgb\(105, 72, 216\)/);
  }
});

test('poster context menus queue a movie and a season in one action each', async ({ page }, testInfo) => {
  const actions = await setup(page, { playing: true });
  const show = items[5];
  const season = { ...items[0], id: id(170), title: 'Season 1', type: 'Season' };
  await page.route('**/api/items?**', route => {
    const parent = new URL(route.request().url()).searchParams.get('parent');
    const result = parent === show.id ? [season] : [items[0], show];
    return route.fulfill({ json: { items: result, total: result.length } });
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeEnabled();
  const movie = page.locator('.title-card').filter({ hasText: items[0].title });
  if (testInfo.project.name === 'desktop') await movie.click({ button: 'right' });
  else await movie.press('Shift+F10');
  const menu = page.getByRole('menu', { name: 'Queue actions' });
  await expect(menu.getByRole('menuitem', { name: 'Add to queue', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(movie).toBeFocused();
  await movie.press('Shift+F10');
  await menu.getByRole('menuitem', { name: 'Add to queue', exact: true }).click();
  await expect.poll(() => actions[0]).toMatchObject({ action: 'add', item_id: items[0].id });
  await page.locator('.title-card').filter({ hasText: show.title }).click();
  const seasonCard = page.locator('.title-card').filter({ hasText: season.title });
  if (testInfo.project.name === 'desktop') await seasonCard.click({ button: 'right' });
  else await seasonCard.press('Shift+F10');
  await menu.getByRole('menuitem', { name: 'Add season to queue', exact: true }).click();
  await expect.poll(() => actions[1]).toMatchObject({ action: 'add_season', item_id: season.id });
  expect(actions).toHaveLength(2);
});

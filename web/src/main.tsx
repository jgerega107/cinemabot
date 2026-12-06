import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowDown, ArrowRight, ArrowUp, Check, ChevronRight, CirclePlay, Clapperboard,
  ExternalLink, Film, ListVideo, LogOut, Play, Plus, Search, Users, Volume2, X } from 'lucide-react';
import { CatalogFilters, type CatalogSort, type Genre } from './library';
import { FeatureCarousel } from './feature-carousel';
import { useInfiniteCatalog } from './use-infinite-catalog';
import { QueueMenu, type QueueMenuPosition } from './queue-menu';
import { PlaybackControls } from './playback-controls';
import { ThemeSettings } from './theme-settings';
import './style.css';

type Track = { index: number; title: string };
type Item = { id: string; title: string; type: string; year?: number; overview: string; duration: number;
  artwork?: string; backdrop?: string | null; genres?: string[]; series?: string; season?: number; episode?: number; audio: Track[]; subtitles: Track[] };
type Row = Item & { key: string; requested_by: string; requester?: User };
type Player = { current: Row | null; queue: Row[]; state: string; position: number; volume: number;
  audio: number | null; subtitle: number; channel_name: string | null; can_control: boolean; available: boolean;
  error: string; metrics: { fps?: number; av_drift_ms?: number } };
type User = { id: string; name: string; avatar?: string | null };
type Brand = { name: string; color: string; logo?: string | null; icon?: string | null;
  favicon?: string | null; favicon_dark?: string | null; backdrop?: string | null };

function Avatar({ person }: { person: User }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [person.avatar]);
  return <span className="avatar" aria-hidden="true">
    {person.avatar && !failed ? <img src={person.avatar} alt="" loading="lazy" referrerPolicy="no-referrer"
      onError={() => setFailed(true)} /> : Array.from(person.name)[0]?.toUpperCase() || '?'}
  </span>;
}

function Requester({ row }: { row: Row }) {
  const person = row.requester || { id: '', name: row.requested_by };
  return <span className="requester"><Avatar person={person} /><span>Requested by <strong>{person.name}</strong></span></span>;
}

const empty: Player = { current: null, queue: [], state: 'idle', position: 0, volume: 70, audio: null,
  subtitle: -1, channel_name: null, can_control: false, available: false, error: '', metrics: {} };
async function api<T>(path: string, body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, { credentials: 'same-origin', signal, ...(body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : {}) });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || 'That request could not be completed.'), { status: response.status });
  return data;
}

function Poster({ item, large = false }: { item: Item; large?: boolean }) {
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => { setFailed(false); setAttempt(0); }, [item.id, item.artwork]);
  useEffect(() => {
    if (!failed || attempt >= 3) return;
    // A rate-limit response asks clients to wait at least five seconds.
    // Remount the same URL so successful responses still use the browser cache.
    const timer = setTimeout(() => { setAttempt(n => n + 1); setFailed(false); },
      5000 * 2 ** attempt + Math.random() * 1000);
    return () => clearTimeout(timer);
  }, [failed, attempt, item.id, item.artwork]);
  return <div className={`poster ${large ? 'large' : ''}`}>
    {item.artwork && !failed ? <img key={attempt} src={item.artwork} alt="" loading="lazy" onError={() => setFailed(true)} /> :
      <div className="poster-fallback"><Film size={large ? 56 : 32} strokeWidth={1} /><span>{item.title}</span></div>}
    <span className="poster-type">{item.type === 'Series' ? 'SERIES' : item.type === 'Episode' ? `EPISODE ${item.episode ?? ''}` : item.year ?? 'FILM'}</span>
  </div>;
}

function App() {
  const [user, setUser] = useState<User | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [instance, setInstance] = useState('your community');
  const [brand, setBrand] = useState<Brand>({ name: 'Cinema', color: '#4641d9' });
  const [brandImageFailed, setBrandImageFailed] = useState(false);
  const [player, setPlayer] = useState<Player>(empty);
  const [libraries, setLibraries] = useState<Item[]>([]);
  const [featured, setFeatured] = useState<Item[]>([]);
  const [seerrUrl, setSeerrUrl] = useState<string | null>(null);
  const [crumbs, setCrumbs] = useState<Item[]>([]);
  const [query, setQuery] = useState('');
  const [letter, setLetter] = useState('');
  const [genre, setGenre] = useState('');
  const [sort, setSort] = useState<CatalogSort>('title');
  const [genres, setGenres] = useState<Genre[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [selected, setSelected] = useState<Item | null>(null);
  const [queueMenu, setQueueMenu] = useState<(QueueMenuPosition & {item: Item}) | null>(null);
  const closeQueueMenu = useCallback(() => setQueueMenu(null), []);
  const [connected, setConnected] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const parent = crumbs.at(-1);
  const canFilter = !parent || libraries.some(library => library.id === parent.id);
  const filtered = Boolean(query.trim() || letter || genre);
  const showFeature = !parent && featured.length > 0;
  const params = new URLSearchParams({ q: query.trim() });
  if (parent) params.set('parent', parent.id);
  if (canFilter) {
    if (letter) params.set('letter', letter);
    if (genre) params.set('genre', genre);
    if (sort !== 'title') params.set('sort', sort);
  }
  const catalogQuery = params.toString();
  const fetchPage = useCallback((start: number, signal: AbortSignal) =>
    api<{ items: Item[]; total: number }>('/api/items?' + catalogQuery + '&start=' + start, undefined, signal),
  [catalogQuery]);
  const { items, total, loading, error: catalogError, retry, sentinelRef, hasMore } = useInfiniteCatalog(
    user ? user.id + ':' + catalogQuery : null, fetchPage, query.trim() ? 250 : 0);
  const controls = player.can_control && connected && !busy;

  useEffect(() => {
    api<{ instance: string; branding?: Brand; seerr_url?: string | null }>('/api/meta').then(m => {
      const name = m.branding?.name || new URL(m.instance).hostname;
      setInstance(name);
      setSeerrUrl(m.seerr_url ?? null);
      setBrand(m.branding || { name, color: '#4641d9' });
      document.title = name + ' Cinema';
      document.querySelector('meta[name="description"]')?.setAttribute('content', 'Browse Jellyfin and control shared playback in ' + name + '.');
      [m.branding?.favicon, m.branding?.favicon_dark].forEach((url, i) => {
        if (!url) return;
        const link = document.createElement('link');
        link.rel = 'icon'; link.href = url;
        if (i) link.media = '(prefers-color-scheme: dark)';
        document.head.append(link);
      });
    }).catch(() => {});
    api<User>('/api/me').then(setUser).catch(e => { if (e.status !== 401) setError(e.message); }).finally(() => setInitializing(false));
  }, []);

  useEffect(() => {
    if (!user) return;
    api<Item[]>('/api/libraries').then(setLibraries).catch(e => setError(e.message));
    const featuredRequest = new AbortController();
    api<Item[]>('/api/featured', undefined, featuredRequest.signal)
      .then(data => { if (!featuredRequest.signal.aborted && Array.isArray(data)) setFeatured(data); })
      .catch(() => {});
    const events = new EventSource('/api/events');
    events.addEventListener('player', e => { setPlayer(JSON.parse(e.data)); setConnected(true); });
    events.addEventListener('session', e => {
      const data = JSON.parse(e.data);
      if ([401, 403].includes(data.status)) { setUser(null); setFeatured([]); events.close(); }
      setError(data.error);
    });
    events.onerror = () => setConnected(false);
    return () => { featuredRequest.abort(); events.close(); };
  }, [user?.id]);

  useEffect(() => {
    setGenres([]);
    if (!user || !canFilter) return;
    const abort = new AbortController();
    const params = new URLSearchParams();
    if (parent) params.set('parent', parent.id);
    api<Genre[]>(`/api/genres?${params}`, undefined, abort.signal)
      .then(data => { if (!abort.signal.aborted && Array.isArray(data)) setGenres(data); })
      .catch(() => { /* Search and letter filters remain available. */ });
    return () => abort.abort();
  }, [user?.id, parent?.id, canFilter]);

  useEffect(() => {
    if (selected && dialogRef.current && !dialogRef.current.open) dialogRef.current.showModal();
    if (!selected) dialogRef.current?.close();
  }, [selected]);
  useEffect(() => { if (notice) { const t = setTimeout(() => setNotice(''), 3500); return () => clearTimeout(t); } }, [notice]);

  async function act(action: string, fields: object = {}) {
    setBusy(true); setError('');
    try {
      const result = await api<Player>('/api/action', { action, key: player.current?.key, ...fields });
      setPlayer(result);
      if (action === 'add') setNotice('Added to the watch queue');
      if (action === 'add_season') setNotice('Season added in episode order');
      if (action === 'play') setSelected(null);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  function navigate(path: Item[]) {
    setCrumbs(path);
    setQuery('');
    setLetter('');
    setGenre('');
    setSort('title');
  }

  async function open(item: Item) {
    if (['Series', 'Season', 'CollectionFolder'].includes(item.type)) {
      const existing = crumbs.findIndex(crumb => crumb.id === item.id);
      navigate(existing < 0 ? [...crumbs, item] : crumbs.slice(0, existing + 1));
      return;
    }
    try { setSelected(await api<Item>(`/api/items/${item.id}`)); }
    catch (e) { setError((e as Error).message); }
  }

  return <div className="app">
    <header className="topbar">
      <a className="brand" href="/" aria-label={instance + ' Cinema home'}>
        {(brand.logo || brand.icon) && !brandImageFailed
          ? <img className={brand.logo ? 'brand-logo' : 'brand-symbol'} src={(brand.logo || brand.icon)!}
              alt={brand.logo ? instance : ''} onError={() => setBrandImageFailed(true)} />
          : <span className="brand-icon"><Clapperboard size={23} /></span>}
        <span>{(!brand.logo || brandImageFailed) && instance}<span className="brand-light">cinema</span></span></a>
      <div className="header-end"><span className="instance"><span className={`dot ${connected ? 'online' : ''}`} />{instance}</span>
        <ThemeSettings />
        {user && <><Avatar person={user} /><span className="username">{user.name}</span>
          <button className="icon-button" aria-label="Sign out" onClick={() => api('/auth/logout', {}).then(() => { setUser(null); setFeatured([]); setPlayer(empty); }).catch(e => setError(e.message))}><LogOut size={17} /></button></>}
      </div>
    </header>
    <main>
      {error && <div className="alert" role="alert">{error}<button className="icon-button" aria-label="Dismiss error" onClick={() => setError('')}><X size={16} /></button></div>}
      {notice && <div className="toast" role="status"><Check size={17} />{notice}</div>}
      {!user ? <section className="welcome">
        <div className="welcome-copy"><h1>Sign in to Cinema</h1>
          <p>Browse Jellyfin and control shared playback in a voice channel.</p>
          <a className="button primary" href="/auth/login"><CirclePlay size={19} />{initializing ? 'Connecting…' : 'Sign in with ' + instance}<ArrowRight size={17} /></a>
        </div>
        <div className="cinema-art" aria-hidden="true">{brand.backdrop && <img className="instance-backdrop" src={brand.backdrop} alt="" onError={e => { e.currentTarget.hidden = true; }} />}<div className="film-perfs" /><div className="screen"><span className="screen-mark"><Play size={46} fill="currentColor" /></span></div><div className="seats"><i /><i /><i /><i /><i /></div></div>
      </section> : <>
        <div className="page-heading"><h1>Library</h1>
          <div className="heading-actions">
            <span className="room-badge"><Users size={16} />{player.channel_name || 'Join a voice channel to begin'}</span>
            <a className="now-link" href="#now-playing"><ListVideo size={16} />Now playing</a>
          </div>
        </div>
        <div className="layout">
          <div className={showFeature ? 'library-spotlight' : 'library-spotlight without-feature'}>
            {showFeature && <FeatureCarousel items={featured} onOpen={open} />}
            <aside className="watch-panel" id="now-playing" aria-label="Now playing">
              <div className="panel-heading"><span className="eyebrow">NOW PLAYING</span>{player.state !== 'idle' && <span className={`status ${player.state === 'playing' ? 'live' : ''}`}>{player.state.toUpperCase()}</span>}</div>
              {player.current ? <><div className="now-media"><button className="now-art" onClick={() => open(player.current!)}><Poster item={player.current} large /><span className="now-overlay"><Play size={25} /></span></button><div className="now-media-copy"><h2 className="now-title">{player.current.title}</h2><div className="credit"><Requester row={player.current} /></div></div></div>
                <PlaybackControls key={player.current.key}
                  position={player.position} duration={player.current.duration}
                  canControl={controls} canSeek={controls && player.current.duration > 0}
                  paused={player.state === 'paused' || player.state === 'error'}
                  onSeek={position => act('seek', { position })} onStop={() => act('stop')}
                  onToggle={() => act(player.state === 'paused' || player.state === 'error' ? 'resume' : 'pause')}
                  onSkip={() => act('skip')} />
                <label className="volume"><Volume2 size={17} /><input aria-label="Shared volume" type="range" min="0" max="100" value={player.volume} disabled={!controls} onChange={e => setPlayer({ ...player, volume: Number(e.target.value) })} onPointerUp={e => act('volume', { value: Number(e.currentTarget.value) })} onKeyUp={e => act('volume', { value: Number(e.currentTarget.value) })} /><span>{player.volume}%</span></label>
                <div className="track-selects"><label>Audio<select aria-label="Audio track" value={player.audio ?? ''} disabled={!controls} onChange={e => act('tracks', { audio: e.target.value ? Number(e.target.value) : null, subtitle: player.subtitle })}><option value="">Default</option>{player.current.audio.map(t => <option key={t.index} value={t.index}>{t.title}</option>)}</select></label>
                  <label>Subtitles<select aria-label="Subtitle track" value={player.subtitle} disabled={!controls} onChange={e => act('tracks', { audio: player.audio, subtitle: Number(e.target.value) })}><option value={-1}>Off</option>{player.current.subtitles.map(t => <option key={t.index} value={t.index}>{t.title}</option>)}</select></label></div>
                <p className="shared-note">Playback and track choices are shared by everyone.</p>
              </> : <p className="empty-player">No title playing.</p>}
              {!connected && <p className="connection-note">Connecting to the player…</p>}
              {connected && !player.can_control && <p className="connection-note">Join {player.channel_name || 'a permitted ' + instance + ' voice channel'} to use the controls.</p>}
              {player.error && <p className="player-error" role="status">{player.error}</p>}
              <div className="queue-heading"><h3><ListVideo size={18} />Up next</h3><span>{player.queue.length}</span></div>
              {player.queue.length ? <ol className="queue">{player.queue.map((row, i) => <li key={row.key}><span className="queue-number">{String(i + 1).padStart(2, '0')}</span><div><strong>{row.title}</strong><Requester row={row} /></div><div className="queue-actions"><button className="icon-button" aria-label={`Move ${row.title} up`} disabled={!controls || i === 0} onClick={() => act('move', { key: row.key, index: i - 1 })}><ArrowUp size={14} /></button><button className="icon-button" aria-label={`Move ${row.title} down`} disabled={!controls || i === player.queue.length - 1} onClick={() => act('move', { key: row.key, index: i + 1 })}><ArrowDown size={14} /></button><button className="icon-button" aria-label={`Remove ${row.title}`} disabled={!controls} onClick={() => act('remove', { key: row.key })}><X size={14} /></button></div></li>)}</ol> : <p className="empty-queue">Queue is empty.</p>}
              <div className="panel-footer"><span className="dot online" />Video and audio play in {instance}</div>
            </aside>
          </div>
          <section className="catalog" aria-label="Jellyfin library">
            <div className="catalog-toolbar">
              <div className="catalog-tools">
                <div className="tabs">
                  <button className={!parent ? 'active' : ''} onClick={() => navigate([])}><Film size={15} />All titles</button>
                  {libraries.map(l => <button key={l.id} className={crumbs[0]?.id === l.id ? 'active' : ''} onClick={() => navigate([l])}>{l.title}</button>)}
                </div>
                <label className="search"><Search size={17} />
                  <input aria-label="Search library" placeholder="Find a film or show" value={query} onChange={e => setQuery(e.target.value)} />
                  {query && <button className="icon-button" aria-label="Clear search" onClick={() => setQuery('')}><X size={14} /></button>}
                </label>
              </div>
              {seerrUrl && <a className="button primary request-new" href={seerrUrl} target="_blank" rel="noopener noreferrer">
                Request something new<ExternalLink size={15} aria-hidden="true" />
              </a>}
            </div>
            {parent && <nav className="breadcrumbs" aria-label="Library navigation"><button onClick={() => navigate([])}>Library</button>{crumbs.map((c, i) => <React.Fragment key={c.id}><ChevronRight size={13} /><button onClick={() => navigate(crumbs.slice(0, i + 1))}>{c.title}</button></React.Fragment>)}</nav>}
            {canFilter && <CatalogFilters letter={letter} genre={genre} sort={sort} genres={genres}
              onLetter={setLetter} onGenre={setGenre} onSort={setSort} />}
            <div className="section-line"><h2>{query ? `Results for “${query}”` : parent?.title || 'All titles'}</h2><span>{total} titles</span></div>
            {items.length ?
              <div className="poster-grid">{items.map(item => {
                const queueable = ['Movie', 'Episode', 'Season'].includes(item.type);
                return <button className="title-card" key={item.id} onClick={() => open(item)}
                  aria-haspopup={queueable ? 'menu' : undefined}
                  onContextMenu={queueable ? event => {
                    event.preventDefault();
                    setQueueMenu({ item, anchor: event.currentTarget, x: event.clientX, y: event.clientY });
                  } : undefined}
                  onKeyDown={queueable ? event => {
                    if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
                    event.preventDefault();
                    const anchor = event.currentTarget;
                    const bounds = anchor.getBoundingClientRect();
                    setQueueMenu({ item, anchor, x: bounds.left, y: bounds.bottom });
                  } : undefined}>
                  <Poster item={item} />
                  <strong>{item.title}</strong>
                  <span>{item.type === 'Series' ? 'TV series' : item.type === 'Season' ? 'Season' : item.type === 'Episode'
                    ? 'Episode ' + (item.episode ?? '') : item.year ?? 'Movie'}{item.duration > 0
                    ? ' · ' + Math.round(item.duration / 60) + ' min' : ''}</span>
                </button>;
              })}</div> :
              loading ? <div className="poster-grid" aria-label="Loading titles">{Array.from({ length: 12 }, (_, i) => <div className="skeleton" key={i} />)}</div> :
              !catalogError && <div className="empty-catalog"><Search size={30} /><h3>{filtered ? 'No matching titles' : 'No titles available'}</h3>{filtered && <p>Try another search or change your filters.</p>}</div>}
            {catalogError && <div className="catalog-fetch-status" role="alert"><h3>Could not load titles</h3><p>{catalogError}</p><button className="button secondary" onClick={retry}>Retry loading titles</button></div>}
            {items.length > 0 && loading && <p className="catalog-fetch-status" role="status">Loading more titles…</p>}
            {hasMore && <div className="catalog-sentinel" ref={sentinelRef} aria-hidden="true" />}
          </section>
        </div>
      </>}
    </main>
    {user && queueMenu && <QueueMenu {...queueMenu}
      label={queueMenu.item.type === 'Season' ? 'Add season to queue' : 'Add to queue'}
      enabled={controls} onClose={closeQueueMenu}
      onQueue={() => act(queueMenu.item.type === 'Season' ? 'add_season' : 'add', { item_id: queueMenu.item.id })} />}
    <dialog ref={dialogRef} onCancel={() => setSelected(null)} onClick={e => { if (e.target === e.currentTarget) setSelected(null); }}>
      {selected && <div className="detail"><button className="icon-button detail-close" aria-label="Close title details" onClick={() => setSelected(null)}><X size={21} /></button><Poster item={selected} large /><div className="detail-copy"><span className="eyebrow">{selected.series || (selected.type === 'Movie' ? 'FEATURE FILM' : 'EPISODE')}</span><h2>{selected.title}</h2><p className="detail-meta">{selected.year}{selected.duration ? ` · ${Math.round(selected.duration / 60)} min` : ''}</p><p className="overview">{selected.overview || 'No description available for this title.'}</p><div className="detail-buttons"><button className="button primary" disabled={!controls} onClick={() => act('play', { item_id: selected.id })}><Play size={17} fill="currentColor" />{player.current ? 'Play now' : 'Start watching'}</button><button className="button secondary" disabled={!controls} onClick={() => act('add', { item_id: selected.id })}><Plus size={18} />Add to queue</button></div>{!controls && <p className="shared-note">Join the active voice channel to play this title.</p>}</div></div>}
    </dialog>
  </div>;
}

createRoot(document.getElementById('root')!).render(<App />);

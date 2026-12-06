import { useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { Pause, Play, RotateCcw, RotateCw, SkipForward, Square } from 'lucide-react';

type PlaybackControlsProps = {
  position: number;
  duration: number;
  canSeek: boolean;
  canControl: boolean;
  paused: boolean;
  onSeek: (value: number) => void;
  onStop: () => void;
  onToggle: () => void;
  onSkip: () => void;
};

const STEP = 0.1;
const KEY_STEPS: Record<string, number> = {
  ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -5, PageUp: 5,
};

function formatTime(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(whole / 60);
  const remainder = String(whole % 60).padStart(2, '0');
  return minutes >= 60
    ? `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}:${remainder}`
    : `${minutes}:${remainder}`;
}

export function PlaybackControls({ position, duration, canSeek, canControl, paused,
  onSeek, onStop, onToggle, onSkip }: PlaybackControlsProps) {
  const max = Math.max(0, (Math.ceil(duration / STEP) - 1) / 10);
  const seekable = canSeek && Number.isFinite(max) && max > 0;
  const clamp = (value: number) => Math.max(0, Math.min(max, value));
  const [preview, setPreview] = useState<number | null>(null);
  const pending = useRef<number | null>(null);
  const gesture = useRef<'pointer' | 'keyboard' | null>(null);
  const shown = preview ?? position;
  const elapsed = formatTime(shown) + (preview === null ? "" : "." + Math.round(shown * 10) % 10);
  const progress = duration > 0 ? Math.min(100, shown / duration * 100) : 0;

  function update(value: number) {
    pending.current = clamp(Math.round(value * 10) / 10);
    setPreview(pending.current);
  }

  function finish(commit: boolean) {
    const value = pending.current;
    pending.current = null;
    gesture.current = null;
    setPreview(null);
    if (commit && seekable && value !== null) onSeek(value);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape') {
      finish(false);
      return;
    }
    if (!seekable || gesture.current === 'pointer') return;
    const step = KEY_STEPS[event.key];
    if (step === undefined && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    gesture.current = 'keyboard';
    if (event.key === 'Home') update(0);
    else if (event.key === 'End') update(max);
    else update((pending.current ?? position) + step);
  }

  return <>
    <div className="seek">
      <input type="range" aria-label="Playback position"
        aria-valuetext={duration > 0 ? `${elapsed} of ${formatTime(duration)}` : 'Duration unavailable'}
        min={0} max={seekable ? max : Math.max(1, duration)} step={STEP}
        value={seekable ? clamp(shown) : shown} disabled={!seekable}
        style={{ '--progress': `${progress}%` } as CSSProperties}
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0) return;
          gesture.current = 'pointer';
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onChange={event => {
          const value = Number(event.currentTarget.value);
          if (gesture.current) update(value);
          else if (seekable) onSeek(clamp(value));
        }}
        onPointerUp={() => { if (gesture.current === 'pointer') finish(true); }}
        onPointerCancel={() => finish(false)}
        onLostPointerCapture={() => { if (gesture.current === 'pointer') finish(false); }}
        onKeyDown={onKeyDown}
        onKeyUp={event => {
          if (gesture.current === 'keyboard' &&
              (KEY_STEPS[event.key] !== undefined || event.key === 'Home' || event.key === 'End')) finish(true);
        }}
        onBlur={() => finish(false)} />
      <div className="seek-times"><span>{elapsed}</span><span>{duration > 0 ? formatTime(duration) : '—'}</span></div>
    </div>
    <div className="playback-buttons">
      <button type="button" className="icon-button" aria-label="Stop and disconnect" disabled={!canControl} onClick={onStop}><Square size={18} /></button>
      <button type="button" className="icon-button jump-button" aria-label="Back 30 seconds" disabled={!seekable} onClick={() => onSeek(clamp(position - 30))}>
        <span className="jump-icon" aria-hidden="true"><RotateCcw size={28} /><span>30</span></span>
      </button>
      <button type="button" className="play-button" aria-label={paused ? 'Resume' : 'Pause'} disabled={!canControl} onClick={onToggle}>
        {paused ? <Play size={22} fill="currentColor" /> : <Pause size={22} fill="currentColor" />}
      </button>
      <button type="button" className="icon-button jump-button" aria-label="Forward 30 seconds" disabled={!seekable} onClick={() => onSeek(clamp(position + 30))}>
        <span className="jump-icon" aria-hidden="true"><RotateCw size={28} /><span>30</span></span>
      </button>
      <button type="button" className="icon-button" aria-label="Skip title" disabled={!canControl} onClick={onSkip}><SkipForward size={20} /></button>
    </div>
  </>;
}

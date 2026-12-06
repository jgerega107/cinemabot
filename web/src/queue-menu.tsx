import { useEffect, useLayoutEffect, useRef } from 'react';
import { ListPlus } from 'lucide-react';

export type QueueMenuPosition = {
  x: number;
  y: number;
  anchor: HTMLButtonElement;
};

type QueueMenuProps = QueueMenuPosition & {
  label: string;
  enabled: boolean;
  onQueue: () => void;
  onClose: () => void;
};

export function QueueMenu({ x, y, anchor, label, enabled, onQueue, onClose }: QueueMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const actionRef = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const inset = 6;
    const { width, height } = menu.getBoundingClientRect();
    menu.style.left = Math.max(inset, Math.min(x, window.innerWidth - width - inset)) + 'px';
    menu.style.top = Math.max(inset, Math.min(y, window.innerHeight - height - inset)) + 'px';
    actionRef.current?.focus({ preventScroll: true });
  }, [x, y, anchor]);

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        anchor.focus({ preventScroll: true });
      } else if (event.key === 'Tab') {
        anchor.focus({ preventScroll: true });
        onClose();
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('resize', onClose);
    };
  }, [anchor, onClose]);

  return <div ref={menuRef} className="title-context-menu" role="menu" aria-label="Queue actions" style={{ position: 'fixed' }}>
    <button ref={actionRef} type="button" role="menuitem" aria-disabled={!enabled}
      title={enabled ? undefined : 'Join the active voice channel to queue titles'}
      onClick={() => {
        if (!enabled) return;
        onClose();
        anchor.focus({ preventScroll: true });
        onQueue();
      }}>
      <ListPlus size={17} aria-hidden="true" />{label}
    </button>
  </div>;
}

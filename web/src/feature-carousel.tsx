import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Film, Pause, Play } from "lucide-react";

type FeatureItem = {
  id: string;
  title: string;
  artwork?: string | null;
  backdrop?: string | null;
  overview?: string | null;
  year?: number | null;
  genres?: string[];
  duration: number;
};

type FeatureCarouselProps<T extends FeatureItem> = {
  items: readonly T[];
  onOpen: (item: T) => void;
};

const ROTATION_MS = 7000;

export function FeatureCarousel<T extends FeatureItem>({
  items,
  onOpen,
}: FeatureCarouselProps<T>) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [rotateOverride, setRotateOverride] = useState<boolean | null>(null);
  const [reducedMotion, setReducedMotion] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [hovering, setHovering] = useState(false);
  const [focused, setFocused] = useState(false);

  const [failedUrls, setFailedUrls] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const handler = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  useEffect(() => {
    if (!items.length) return;
    setActiveIndex((prev) => Math.min(prev, items.length - 1));
  }, [items.length]);

  const rotationEnabled = rotateOverride ?? !reducedMotion;
  const shouldRotate = rotationEnabled && !hovering && !focused && items.length > 1;

  useEffect(() => {
    if (!shouldRotate) return;
    const timer = window.setTimeout(() => {
      setActiveIndex((index) => (index + 1) % items.length);
    }, ROTATION_MS);
    return () => window.clearTimeout(timer);
  }, [activeIndex, shouldRotate, items.length]);

  if (!items.length) return null;

  const index = Math.min(activeIndex, items.length - 1);
  const item = items[index];
  const backdropUrl = item.backdrop;
  const posterUrl = item.artwork;
  const meta = [
    ...(item.genres?.slice(0, 2) ?? []),
    item.year,
    item.duration > 0 ? String(Math.round(item.duration / 60)) + " min" : undefined,
  ].filter(Boolean);

  function step(offset: number) {
    setActiveIndex((index) => (index + offset + items.length) % items.length);
  }

  function hideImage(url: string) {
    setFailedUrls((current) => new Set(current).add(url));
  }

  return (
    <section
      aria-label="Featured titles"
      className="library-feature featured-carousel"
      onPointerEnter={(event) => { if (event.pointerType === 'mouse') setHovering(true); }}
      onPointerLeave={() => setHovering(false)}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) {
          setFocused(false);
        }
      }}
    >
      {backdropUrl && !failedUrls.has(backdropUrl) && (
        <div key={item.id + "-feature-backdrop"} className="feature-backdrop" aria-hidden="true">
          <img key={backdropUrl} src={backdropUrl} alt="" onError={() => hideImage(backdropUrl)} />
        </div>
      )}
      <div key={item.id + "-feature-content"} className="feature-content">
        <p className="feature-meta">{meta.join(" · ")}</p>
        <h2 className="feature-title">{item.title}</h2>
        {item.overview && <p className="feature-overview">{item.overview}</p>}
        <button type="button" className="button primary feature-action" onClick={() => onOpen(item)}>
          View details
        </button>
      </div>
      <div key={item.id + "-feature-art"} className="feature-art" aria-hidden="true">
        {posterUrl && !failedUrls.has(posterUrl) ? (
          <img key={posterUrl} src={posterUrl} alt="" onError={() => hideImage(posterUrl)} />
        ) : <div className="feature-fallback"><Film size={50} strokeWidth={1.25} /></div>}
      </div>

      {items.length > 1 && <div className="feature-controls">
        <button
          type="button"
          className="feature-nav"
          onClick={() => step(-1)}
          aria-label="Previous featured title"
        >
          <ChevronLeft size={20} />
        </button>

        <button
          type="button"
          className="feature-nav"
          onClick={() => setRotateOverride(!rotationEnabled)}
          aria-label={rotationEnabled ? "Pause featured rotation" : "Resume featured rotation"}
        >
          {rotationEnabled ? <Pause size={15} /> : <Play size={15} />}
        </button>

        <div className="feature-dots">
          {items.map((dot, i) => (
            <button
              key={dot.id}
              type="button"
              className="feature-dot"
              aria-pressed={i === index}
              aria-label={`Go to ${dot.title}`}
              onClick={() => setActiveIndex(i)}
            />
          ))}
        </div>

        <button
          type="button"
          className="feature-nav"
          onClick={() => step(1)}
          aria-label="Next featured title"
        >
          <ChevronRight size={20} />
        </button>
      </div>}
    </section>
  );
}

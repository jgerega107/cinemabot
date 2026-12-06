import { useState, useLayoutEffect, useRef } from "react";
import { Settings, X } from "lucide-react";

const PRESETS = [
  { id: "dark-purple", label: "Black & Violet", hex: "#6948d8" },
  { id: "ocean", label: "Ocean", hex: "#247ab2" },
  { id: "forest", label: "Forest", hex: "#258463" },
  { id: "rose", label: "Rose", hex: "#ab466f" },
] as const;

const STORAGE_KEY = "fluxer-cinema:accent";

function isValidHex(v: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(v);
}

function loadAccent(): string {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored && isValidHex(stored)) return stored.toLowerCase();
  } catch {}
  return PRESETS[0].hex;
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return `#${((1 << 24) | (clamp(r) << 16) | (clamp(g) << 8) | clamp(b)).toString(16).slice(1)}`;
}

function mix(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function luminance(r: number, g: number, b: number): number {
  const s = [r / 255, g / 255, b / 255].map((c) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * s[0] + 0.7152 * s[1] + 0.0722 * s[2];
}

function applyTheme(hex: string) {
  const [r, g, b] = hexToRgb(hex);
  const root = document.documentElement;

  const bgBase: [number, number, number] = [9, 9, 11];
  const bg = bgBase;
  const panel = mix([17, 17, 20], [r, g, b], 0.08);
  const raised = mix(panel, [r, g, b], 0.06);
  const selected = mix(raised, [r, g, b], 0.15);
  const highlight = mix([240, 230, 255], [r, g, b], 0.42);

  const accentText = luminance(r, g, b) > 0.179 ? "#000000" : "#ffffff";

  const text = mix([230, 228, 240], [r, g, b], 0.1);
  const muted = mix(text, bgBase, 0.25);
  const line = mix([46, 46, 53], [r, g, b], 0.14);

  root.style.setProperty("--accent", hex);
  root.style.setProperty("--accent-text", accentText);
  root.style.setProperty("--text", rgbToHex(...text));
  root.style.setProperty("--muted", rgbToHex(...muted));
  root.style.setProperty("--line", rgbToHex(...line));
  root.style.setProperty("--bg", rgbToHex(...bg));
  root.style.setProperty("--panel", rgbToHex(...panel));
  root.style.setProperty("--raised", rgbToHex(...raised));
  root.style.setProperty("--selected", rgbToHex(...selected));
  root.style.setProperty("--highlight", rgbToHex(...highlight));

  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", rgbToHex(...bg));
}

export function ThemeSettings() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [accent, setAccent] = useState(loadAccent);

  useLayoutEffect(() => { applyTheme(accent); }, [accent]);

  function persist(hex: string) {
    if (!isValidHex(hex)) return;
    try { localStorage.setItem(STORAGE_KEY, hex); } catch {}
    setAccent(hex);
  }

  const handleCustomChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value.toLowerCase();
    if (isValidHex(val)) persist(val);
  };

  return (
    <>
      <button
        type="button"
        className="icon-button"
        aria-label="Appearance settings"
        onClick={() => dialog.current?.showModal()}
      >
        <Settings size={20} />
      </button>

      <dialog ref={dialog} className="theme-dialog" aria-labelledby="theme-title"
        onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
        <div className="theme-content">
          <h2 id="theme-title" className="theme-title">Appearance</h2>

          <button
            type="button"
            aria-label="Close appearance settings"
            className="icon-button detail-close"
            onClick={() => dialog.current?.close()}
          >
            <X size={16} />
          </button>

          <div className="theme-options">
            {PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`theme-option${accent === p.hex ? " selected" : ""}`}
                aria-pressed={accent === p.hex}
                onClick={() => persist(p.hex)}
              >
                <span className="theme-swatch" style={{ background: p.hex }} />
                {p.label}
              </button>
            ))}

            <label className="custom-color">
              Custom color
              <input
                type="color"
                value={accent}
                onChange={handleCustomChange}
                aria-label="Custom color"
              />
              <span>{accent}</span>
            </label>
          </div>
        </div>
      </dialog>
    </>
  );
}

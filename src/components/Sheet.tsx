import { useEffect, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import { DotsThreeIcon, XIcon } from '@phosphor-icons/react';

interface Props {
  title: string;
  closing: boolean;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  /** Less used actions, behind one "⋯" button in the header. */
  menu?: MenuItem[];
}

export interface MenuItem { label: string; onClick: () => void; danger?: boolean; hidden?: boolean }

/** Where a flick would come to rest (scroll-style deceleration). */
const project = (v: number, rate = 0.998) => ((v / 1000) * rate) / (1 - rate);
/** Past the top edge the sheet resists more the further it's pulled. */
const rubberband = (x: number, d: number, c = 0.55) => (x * d * c) / (d + c * Math.abs(x));

/**
 * Bottom sheet. Closing is driven by the app (history-aware), so Android "back" closes it too.
 * The top of the sheet can be dragged down to close it: it follows the finger, and a flick
 * carries it the rest of the way.
 */
export function Sheet({ title, closing, onClose, children, footer, menu }: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const items = menu?.filter((m) => !m.hidden) ?? [];
  const ref = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [entered, setEntered] = useState(false);
  const drag = useRef<{ id: number; y0: number; dy: number; trail: { y: number; t: number }[] } | null>(null);

  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeRef.current();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  function down(e: RPointerEvent<HTMLDivElement>) {
    if (closing || (e.target as HTMLElement).closest('button') || e.button !== 0) return;
    const el = ref.current;
    if (!el) return;
    // Grab it where it is right now (it may still be settling).
    const now = new DOMMatrixReadOnly(getComputedStyle(el).transform).m42 || 0;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, y0: e.clientY - now, dy: now, trail: [{ y: e.clientY, t: e.timeStamp }] };
    setEntered(true);
    el.style.transition = 'none';
    if (scrim.current) scrim.current.style.transition = 'none';
  }

  function move(e: RPointerEvent<HTMLDivElement>) {
    const d = drag.current;
    const el = ref.current;
    if (!d || !el || e.pointerId !== d.id) return;
    const raw = e.clientY - d.y0;
    d.dy = raw < 0 ? rubberband(raw, el.offsetHeight) : raw;
    d.trail.push({ y: e.clientY, t: e.timeStamp });
    if (d.trail.length > 6) d.trail.shift();
    el.style.transform = `translateY(${d.dy}px)`;
    if (scrim.current) scrim.current.style.opacity = String(Math.max(0, 1 - d.dy / el.offsetHeight));
  }

  function up(e: RPointerEvent<HTMLDivElement>) {
    const d = drag.current;
    const el = ref.current;
    if (!d || !el || e.pointerId !== d.id) return;
    drag.current = null;
    const a = d.trail[0];
    const b = d.trail[d.trail.length - 1];
    const v = b.t > a.t ? ((b.y - a.y) / (b.t - a.t)) * 1000 : 0; // px/s
    const h = el.offsetHeight;
    if (d.dy > 4 && (d.dy + project(v) > h * 0.5 || v > 900)) {
      el.style.transition = '';
      closeRef.current();
      return;
    }
    el.style.transition = 'transform 0.45s var(--ease-sheet)';
    el.style.transform = 'translateY(0)';
    if (scrim.current) {
      scrim.current.style.transition = 'opacity 0.3s ease';
      scrim.current.style.opacity = '';
    }
  }

  return (
    <>
      <div ref={scrim} className={`scrim${closing ? ' closing' : ''}`} onClick={onClose} aria-hidden="true" />
      <div
        ref={ref}
        className={`sheet${entered ? ' entered' : ''}${closing ? ' closing' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onAnimationEnd={(e) => e.target === e.currentTarget && !closing && setEntered(true)}
      >
        <div className="sheet-drag" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          <div className="sheet-grab" aria-hidden="true" />
          <div className="sheet-head">
            <h2 className="sheet-title">{title}</h2>
            <div className="flex" style={{ gap: 8 }}>
              {items.length > 0 && (
                <button className="icon-btn" onClick={() => setMenuOpen(!menuOpen)} aria-label="עוד פעולות" aria-expanded={menuOpen}>
                  <DotsThreeIcon size={22} weight="bold" />
                </button>
              )}
              <button className="icon-btn" onClick={onClose} aria-label="סגירה">
                <XIcon size={18} weight="bold" />
              </button>
            </div>
          </div>
        </div>
        {menuOpen && (
          <>
            <div className="menu-scrim" onClick={() => setMenuOpen(false)} aria-hidden="true" />
            <div className="menu" role="menu">
              {items.map((m) => (
                <button
                  key={m.label}
                  role="menuitem"
                  className={m.danger ? 'danger' : undefined}
                  onClick={() => {
                    setMenuOpen(false);
                    m.onClick();
                  }}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </>
        )}
        <div className="sheet-body">{children}</div>
        {footer && <div className="sheet-foot">{footer}</div>}
      </div>
    </>
  );
}

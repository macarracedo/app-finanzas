import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

interface TooltipState {
  text: string;
  left: number;
  top: number;
  placement: 'above' | 'below';
}

const LONG_PRESS_MS = 380;
const MOVE_TOLERANCE_PX = 16;
const HIDE_AFTER_RELEASE_MS = 2000;
const BUTTON_SELECTOR = 'button, a.btn, a[title], a[aria-label], [role="button"]';

function extractTooltipText(el: HTMLElement): string {
  const hiddenLabel = el.querySelector<HTMLElement>('.btn-label')?.textContent?.trim();
  const title = el.getAttribute('title')?.trim();
  const ariaLabel = el.getAttribute('aria-label')?.trim();
  const imgAlt = el.querySelector<HTMLImageElement>('img[alt]')?.getAttribute('alt')?.trim();
  return hiddenLabel || title || ariaLabel || imgAlt || '';
}

function isNarrowViewport(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(max-width: 768px)').matches;
}

/**
 * Global long-press tooltip for mobile/touch view:
 * holding an icon or collapsed button briefly displays its desktop label / title / aria-label / alt text
 * and suppresses the trailing click so the user can inspect actions safely.
 */
export function MobileButtonTooltip() {
  const [tip, setTip] = useState<TooltipState | null>(null);
  const pressTimerRef = useRef<number | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const startPosRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClickUntilRef = useRef<number>(0);
  const activeTargetRef = useRef<HTMLElement | null>(null);
  const usingTouchRef = useRef<boolean>(false);

  useEffect(() => {
    const clearPressTimer = () => {
      if (pressTimerRef.current !== null) {
        window.clearTimeout(pressTimerRef.current);
        pressTimerRef.current = null;
      }
    };
    const clearHideTimer = () => {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };
    const dismiss = () => {
      clearPressTimer();
      clearHideTimer();
      startPosRef.current = null;
      activeTargetRef.current = null;
      setTip(null);
    };

    const startPress = (rawTarget: EventTarget | null, x: number, y: number) => {
      clearPressTimer();
      clearHideTimer();
      const raw = rawTarget as HTMLElement | null;
      const target = raw?.closest<HTMLElement>(BUTTON_SELECTOR);
      if (!target) {
        setTip(null);
        return;
      }
      const text = extractTooltipText(target);
      if (!text) {
        setTip(null);
        return;
      }
      setTip(null);
      startPosRef.current = { x, y };
      activeTargetRef.current = target;
      pressTimerRef.current = window.setTimeout(() => {
        pressTimerRef.current = null;
        const rect = target.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) return;
        const safeMargin = Math.min(96, window.innerWidth / 4);
        const centerX = Math.max(safeMargin, Math.min(window.innerWidth - safeMargin, rect.left + rect.width / 2));
        const showBelow = rect.top < 56;
        const top = showBelow ? rect.bottom + 8 : rect.top - 8;
        suppressClickUntilRef.current = Date.now() + 900;
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          try {
            navigator.vibrate(15);
          } catch {
            /* ignore */
          }
        }
        setTip({
          text,
          left: centerX,
          top,
          placement: showBelow ? 'below' : 'above',
        });
      }, LONG_PRESS_MS);
    };

    const checkMove = (x: number, y: number) => {
      if (pressTimerRef.current === null || !startPosRef.current) return;
      if (Math.hypot(x - startPosRef.current.x, y - startPosRef.current.y) > MOVE_TOLERANCE_PX) {
        clearPressTimer();
        startPosRef.current = null;
      }
    };

    const endPress = () => {
      clearPressTimer();
      startPosRef.current = null;
      if (Date.now() < suppressClickUntilRef.current) {
        clearHideTimer();
        hideTimerRef.current = window.setTimeout(() => {
          hideTimerRef.current = null;
          setTip(null);
        }, HIDE_AFTER_RELEASE_MS);
      }
    };

    // Touch events (real phones/tablets & DevTools touch emulation)
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        clearPressTimer();
        return;
      }
      usingTouchRef.current = true;
      const t = e.touches[0];
      startPress(e.target, t.clientX, t.clientY);
    };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      checkMove(t.clientX, t.clientY);
    };
    const onTouchEnd = () => {
      endPress();
    };

    // Mouse fallback when previewing mobile width in desktop browser without touch emulation
    const onMouseDown = (e: MouseEvent) => {
      if (usingTouchRef.current || e.button !== 0 || !isNarrowViewport()) return;
      startPress(e.target, e.clientX, e.clientY);
    };
    const onMouseMove = (e: MouseEvent) => {
      if (usingTouchRef.current) return;
      checkMove(e.clientX, e.clientY);
    };
    const onMouseUp = () => {
      if (usingTouchRef.current) return;
      endPress();
    };

    const onClickCapture = (e: MouseEvent) => {
      if (Date.now() <= suppressClickUntilRef.current) {
        e.preventDefault();
        e.stopPropagation();
        suppressClickUntilRef.current = 0;
      }
    };

    const onContextMenu = (e: MouseEvent) => {
      if (activeTargetRef.current && (pressTimerRef.current !== null || Date.now() <= suppressClickUntilRef.current)) {
        e.preventDefault();
      }
    };

    document.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
    document.addEventListener('touchmove', onTouchMove, { capture: true, passive: true });
    document.addEventListener('touchend', onTouchEnd, true);
    document.addEventListener('touchcancel', onTouchEnd, true);
    document.addEventListener('mousedown', onMouseDown, true);
    document.addEventListener('mousemove', onMouseMove, true);
    document.addEventListener('mouseup', onMouseUp, true);
    document.addEventListener('click', onClickCapture, true);
    document.addEventListener('contextmenu', onContextMenu, true);
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', dismiss);

    return () => {
      clearPressTimer();
      clearHideTimer();
      document.removeEventListener('touchstart', onTouchStart, true);
      document.removeEventListener('touchmove', onTouchMove, true);
      document.removeEventListener('touchend', onTouchEnd, true);
      document.removeEventListener('touchcancel', onTouchEnd, true);
      document.removeEventListener('mousedown', onMouseDown, true);
      document.removeEventListener('mousemove', onMouseMove, true);
      document.removeEventListener('mouseup', onMouseUp, true);
      document.removeEventListener('click', onClickCapture, true);
      document.removeEventListener('contextmenu', onContextMenu, true);
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('resize', dismiss);
    };
  }, []);

  if (!tip) return null;
  return createPortal(
    <div
      className={`mobile-longpress-tooltip ${tip.placement}`}
      role="tooltip"
      style={{ left: tip.left, top: tip.top }}
    >
      {tip.text}
    </div>,
    document.body,
  );
}

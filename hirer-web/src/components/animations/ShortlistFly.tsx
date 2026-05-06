'use client';
import { useRef, useCallback } from 'react';

interface AnimationOptions {
  onComplete?: () => void;
}

/**
 * Shortlist animation — slide right with strong teal glow + matches panel pulse.
 */
export function useShortlistFly() {
  const cardRef = useRef<HTMLDivElement>(null);

  const triggerFly = useCallback(({ onComplete }: AnimationOptions = {}) => {
    const card = cardRef.current;
    const matchesPanel = document.getElementById('matches-panel');
    if (!card || !matchesPanel) {
      onComplete?.();
      return;
    }

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      card.style.opacity = '0';
      setTimeout(() => { card.style.opacity = '1'; onComplete?.(); }, 50);
      return;
    }

    // Slide right with visible teal glow
    const animation = card.animate([
      {
        transform: 'translateX(0) scale(1)',
        opacity: 1,
        boxShadow: '0 4px 24px rgba(0,0,0,0.06)',
        filter: 'brightness(1)',
      },
      {
        transform: 'translateX(30px) scale(1.02)',
        opacity: 1,
        boxShadow: '0 0 40px rgba(15,155,142,0.4), 0 0 80px rgba(15,155,142,0.2)',
        filter: 'brightness(1.05)',
        offset: 0.35,
      },
      {
        transform: 'translateX(120%) scale(0.9)',
        opacity: 0,
        boxShadow: '0 0 60px rgba(15,155,142,0.5)',
        filter: 'brightness(1.1)',
      },
    ], {
      duration: 450,
      easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
      fill: 'forwards',
    });

    animation.onfinish = () => {
      animation.cancel();
      // Strong pulse on matches panel
      matchesPanel.animate([
        { boxShadow: 'inset 0 0 0 0 rgba(15,155,142,0)', backgroundColor: 'white' },
        { boxShadow: 'inset 0 0 0 3px rgba(15,155,142,0.3)', backgroundColor: 'rgba(225,245,238,0.5)' },
        { boxShadow: 'inset 0 0 0 0 rgba(15,155,142,0)', backgroundColor: 'white' },
      ], { duration: 600, easing: 'ease-out' });
      onComplete?.();
    };
  }, []);

  return { cardRef, triggerFly };
}

/**
 * Pass animation — slide left with subtle fade. Neutral, dignified.
 */
export function usePassAnimation() {
  const cardRef = useRef<HTMLDivElement>(null);

  const triggerPass = useCallback(({ onComplete }: AnimationOptions = {}) => {
    const card = cardRef.current;
    if (!card) { onComplete?.(); return; }

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      card.style.opacity = '0';
      setTimeout(() => { card.style.opacity = '1'; onComplete?.(); }, 50);
      return;
    }

    const animation = card.animate([
      { transform: 'translateX(0) scale(1)', opacity: 1 },
      { transform: 'translateX(-60%) scale(0.95)', opacity: 0 },
    ], {
      duration: 250,
      easing: 'ease-in',
      fill: 'forwards',
    });

    animation.onfinish = () => { animation.cancel(); onComplete?.(); };
  }, []);

  return { cardRef, triggerPass };
}

/**
 * Skip animation — shrink and fade in place. "Dismissed for now."
 */
export function useSkipAnimation() {
  const cardRef = useRef<HTMLDivElement>(null);

  const triggerSkip = useCallback(({ onComplete }: AnimationOptions = {}) => {
    const card = cardRef.current;
    if (!card) { onComplete?.(); return; }

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      card.style.opacity = '0';
      setTimeout(() => { card.style.opacity = '1'; onComplete?.(); }, 50);
      return;
    }

    const animation = card.animate([
      { transform: 'scale(1)', opacity: 1 },
      { transform: 'scale(0.9)', opacity: 0 },
    ], {
      duration: 200,
      easing: 'ease-in',
      fill: 'forwards',
    });

    animation.onfinish = () => { animation.cancel(); onComplete?.(); };
  }, []);

  return { cardRef, triggerSkip };
}

/**
 * Next card slide-up animation.
 */
export function useNextCardSlideUp() {
  const nextCardRef = useRef<HTMLDivElement>(null);

  const triggerSlideUp = useCallback((delay = 300) => {
    const card = nextCardRef.current;
    if (!card) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    card.animate([
      { transform: 'translateY(40px)', opacity: 0 },
      { transform: 'translateY(0)', opacity: 1 },
    ], {
      duration: 250,
      delay,
      easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
      fill: 'backwards',
    });
  }, []);

  return { nextCardRef, triggerSlideUp };
}

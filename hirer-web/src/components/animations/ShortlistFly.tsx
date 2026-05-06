'use client';
import { useRef, useCallback } from 'react';

interface ShortlistFlyOptions {
  onComplete?: () => void;
}

/**
 * Hook that provides a ref for the candidate card and a trigger function
 * to animate the card flying to the matches panel.
 */
export function useShortlistFly() {
  const cardRef = useRef<HTMLDivElement>(null);

  const triggerFly = useCallback(({ onComplete }: ShortlistFlyOptions = {}) => {
    const card = cardRef.current;
    const matchesPanel = document.getElementById('matches-panel');
    if (!card || !matchesPanel) {
      onComplete?.();
      return;
    }

    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      card.style.opacity = '0';
      setTimeout(() => {
        card.style.opacity = '1';
        onComplete?.();
      }, 50);
      return;
    }

    // Slide right with green tint — "accepted" feel
    const animation = card.animate([
      {
        transform: 'translateX(0) scale(1)',
        opacity: 1,
        boxShadow: '0 4px 24px rgba(0,0,0,0.06)',
      },
      {
        transform: 'translateX(20px) scale(1.01)',
        opacity: 1,
        boxShadow: '0 4px 32px rgba(15,155,142,0.2)',
        offset: 0.3,
      },
      {
        transform: 'translateX(100%) scale(0.95)',
        opacity: 0,
        boxShadow: '0 4px 32px rgba(15,155,142,0.3)',
      },
    ], {
      duration: 400,
      easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
      fill: 'forwards',
    });

    animation.onfinish = () => {
      animation.cancel();
      // Pulse the matches panel to signal "received"
      if (matchesPanel) {
        matchesPanel.animate([
          { boxShadow: '0 0 0 0 rgba(15,155,142,0)' },
          { boxShadow: '0 0 0 6px rgba(15,155,142,0.25)' },
          { boxShadow: '0 0 0 0 rgba(15,155,142,0)' },
        ], { duration: 500, easing: 'ease-out' });
      }
      onComplete?.();
    };
  }, []);

  return { cardRef, triggerFly };
}

/**
 * Hook for the pass animation (slide left and fade out).
 */
export function usePassAnimation() {
  const cardRef = useRef<HTMLDivElement>(null);

  const triggerPass = useCallback(({ onComplete }: ShortlistFlyOptions = {}) => {
    const card = cardRef.current;
    if (!card) {
      onComplete?.();
      return;
    }

    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      card.style.opacity = '0';
      setTimeout(() => {
        card.style.opacity = '1';
        onComplete?.();
      }, 50);
      return;
    }

    const animation = card.animate([
      { transform: 'translateX(0)', opacity: 1 },
      { transform: 'translateX(-120%)', opacity: 0 },
    ], {
      duration: 200,
      easing: 'ease-in',
      fill: 'forwards',
    });

    animation.onfinish = () => {
      animation.cancel();
      onComplete?.();
    };
  }, []);

  return { cardRef, triggerPass };
}

/**
 * Hook for the next card slide-up animation.
 */
export function useNextCardSlideUp() {
  const nextCardRef = useRef<HTMLDivElement>(null);

  const triggerSlideUp = useCallback((delay = 300) => {
    const card = nextCardRef.current;
    if (!card) return;

    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion) return;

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

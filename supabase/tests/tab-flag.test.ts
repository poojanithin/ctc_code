/**
 * Tab-flag invalidation logic
 *
 * Validates: Requirements 3.5, 3.6
 *
 * The tab-flag logic:
 *   - Each tab-switch increments tab_flag_count by 1.
 *   - When tab_flag_count reaches TAB_FLAG_INVALIDATION_THRESHOLD (3),
 *     the assessment is invalidated (mcq_invalidated = true).
 *
 * Uses Jest for unit testing.
 */

// ---------------------------------------------------------------------------
// Helper — pure tab-flag logic extracted for testability
// ---------------------------------------------------------------------------

/** Number of tab switches that triggers assessment invalidation. Requirement 3.6 */
export const TAB_FLAG_INVALIDATION_THRESHOLD = 3;

/**
 * Processes a single tab-switch event given the current flag count.
 *
 * Mirrors the logic in the mcq-tab-flag Edge Function:
 *   newCount = currentCount + 1
 *   shouldInvalidate = newCount >= TAB_FLAG_INVALIDATION_THRESHOLD
 *
 * @param currentCount - The current tab_flag_count before this event.
 * @returns An object with the new count and whether the assessment should be invalidated.
 */
export function processTabFlag(currentCount: number): {
  newCount: number;
  shouldInvalidate: boolean;
} {
  const newCount = currentCount + 1;
  return {
    newCount,
    shouldInvalidate: newCount >= TAB_FLAG_INVALIDATION_THRESHOLD,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Tab-flag invalidation logic (Requirements 3.5, 3.6)', () => {
  // -------------------------------------------------------------------------
  // Invalidation threshold
  // -------------------------------------------------------------------------

  describe('Invalidation threshold', () => {
    it('starting at 0 flags: after 1 flag → count=1, not invalidated', () => {
      const result = processTabFlag(0);
      expect(result.newCount).toBe(1);
      expect(result.shouldInvalidate).toBe(false);
    });

    it('starting at 0 flags: after 2 flags → count=2, not invalidated', () => {
      const result = processTabFlag(processTabFlag(0).newCount);
      expect(result.newCount).toBe(2);
      expect(result.shouldInvalidate).toBe(false);
    });

    it('starting at 0 flags: after 3 flags → count=3, INVALIDATED', () => {
      const after1 = processTabFlag(0);
      const after2 = processTabFlag(after1.newCount);
      const after3 = processTabFlag(after2.newCount);
      expect(after3.newCount).toBe(3);
      expect(after3.shouldInvalidate).toBe(true);
    });

    it('starting at 1 flag: after 1 more → count=2, not invalidated', () => {
      const result = processTabFlag(1);
      expect(result.newCount).toBe(2);
      expect(result.shouldInvalidate).toBe(false);
    });

    it('starting at 2 flags: after 1 more → count=3, INVALIDATED', () => {
      const result = processTabFlag(2);
      expect(result.newCount).toBe(3);
      expect(result.shouldInvalidate).toBe(true);
    });

    it('starting at 3 flags (already at threshold): after 1 more → count=4, still invalidated', () => {
      const result = processTabFlag(3);
      expect(result.newCount).toBe(4);
      expect(result.shouldInvalidate).toBe(true);
    });
  });

  // -------------------------------------------------------------------------
  // Boundary
  // -------------------------------------------------------------------------

  describe('Boundary', () => {
    it('exactly at threshold (count becomes 3) → invalidated', () => {
      const result = processTabFlag(2);
      expect(result.newCount).toBe(3);
      expect(result.shouldInvalidate).toBe(true);
    });

    it('one below threshold (count becomes 2) → NOT invalidated', () => {
      const result = processTabFlag(1);
      expect(result.newCount).toBe(2);
      expect(result.shouldInvalidate).toBe(false);
    });

    it('one above threshold (count becomes 4) → invalidated', () => {
      const result = processTabFlag(3);
      expect(result.newCount).toBe(4);
      expect(result.shouldInvalidate).toBe(true);
    });
  });

  // -------------------------------------------------------------------------
  // Constant verification
  // -------------------------------------------------------------------------

  describe('Constant', () => {
    it('TAB_FLAG_INVALIDATION_THRESHOLD equals 3', () => {
      expect(TAB_FLAG_INVALIDATION_THRESHOLD).toBe(3);
    });
  });
});

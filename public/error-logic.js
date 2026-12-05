// Shared error handling logic for bay-board
// DOM-free module that can be imported by both the app and tests

/**
 * Maximum number of consecutive failures before showing ERROR state.
 * @type {number}
 */
export const MAX_CONSECUTIVE_FAILURES = 3;

/**
 * Determines if an error should be shown for a board.
 *
 * @param {boolean} hasGoodData - Whether we've ever received good data for this board
 * @param {number} consecutiveFailures - Number of consecutive failures
 * @param {number} [maxConsecutiveFailures=MAX_CONSECUTIVE_FAILURES] - Maximum allowed consecutive failures before showing error
 * @returns {boolean} - True if error should be shown
 */
export function shouldShowError(hasGoodData, consecutiveFailures, maxConsecutiveFailures = MAX_CONSECUTIVE_FAILURES) {
  return !hasGoodData || consecutiveFailures >= maxConsecutiveFailures;
}

/**
 * Resets the consecutive failure count for a mode.
 *
 * @param {Object<string, number>} consecutiveFailures - Object mapping mode names to failure counts
 * @param {string} mode - Mode to reset
 */
export function resetConsecutiveFailures(consecutiveFailures, mode) {
  if (consecutiveFailures[mode] !== undefined) {
    consecutiveFailures[mode] = 0;
  }
}

/**
 * Marks a mode as having received good data.
 *
 * @param {Object<string, boolean>} hasGoodData - Object mapping mode names to boolean flags
 * @param {string} mode - Mode to mark
 */
export function markGoodDataReceived(hasGoodData, mode) {
  if (hasGoodData[mode] !== undefined) {
    hasGoodData[mode] = true;
  }
}

/** Poller placeholder error before the first fetch completes (src/poller.js, src/server.js). */
export const NO_DATA_YET = "No data yet";

/**
 * Decides what poll() should do with one board from the /api/board aggregate (issue #45).
 *
 * A board carrying an `error` (poller failure, "511 budget exceeded", or "No data yet"
 * after a server restart) is a per-board failure: it must not wipe the client's last
 * good rows or reset the 3-strikes counter.
 *
 * @param {object|undefined|null} board - data[mode] from /api/board
 * @param {boolean} hasGoodData - whether this board has rendered good data before
 * @returns {"skip"|"render"|"render-stale"|"wait"|"fail"}
 *   skip: no board for this mode; render: genuine data (success path);
 *   render-stale: error, but the server still holds rows and we have none yet: show them stale;
 *   wait: server says "No data yet" (just started) and we have nothing: leave the board as is;
 *   fail: error with rows already on screen, or a real error we must count (failure path).
 */
export function decideBoardAction(board, hasGoodData) {
  if (!board) return "skip";
  if (!board.error || board.unconfigured) return "render";
  const hasRows = Array.isArray(board.departures) && board.departures.length > 0;
  if (hasGoodData) return "fail";
  if (hasRows) return "render-stale";
  if (board.error === NO_DATA_YET && !board.updatedAt) return "wait";
  return "fail";
}

import { COLS, ROWS } from "@koi/engine";

export type Shape = "stacked" | "wide" | "sideways";
export interface Layout { shape: Shape; board: number; side: number; gap: number; key: number }

const MASTHEAD = 114;
const PAD_EDGES = 28;
const KEY = { min: 56, max: 88 };

/** Sizes the board for the space inside the safe area. The shapes match the web game's. */
export function layoutFor(width: number, height: number): Layout {
  const fit = (space: number) => (space * COLS) / ROWS;
  const landscape = width / height >= 1.1;
  if (landscape && height <= 520) {
    const gap = 24;
    const board = Math.min(fit(height - 8), width - 200 - gap - 32);
    return { shape: "sideways", board, side: Math.min(280, width - board - gap - 32), gap, key: 60 };
  }
  if (landscape && width >= 900) {
    return { shape: "wide", board: Math.min(fit(height - 40), width * 0.62), side: 272, gap: 40, key: 72 };
  }
  // Everything else, including narrow iPad windows: tally, board and control pad from top to bottom.
  const board = Math.max(200, Math.min(width, fit(height - MASTHEAD - PAD_EDGES - 2 * KEY.min), 920));
  const left = height - MASTHEAD - PAD_EDGES - (board * ROWS) / COLS;
  return { shape: "stacked", board, side: 0, gap: 0, key: Math.max(KEY.min, Math.min(KEY.max, left / 2)) };
}

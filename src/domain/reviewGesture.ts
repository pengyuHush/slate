export type ReviewStart = { x: number; y: number; width: number; height: number; fingers: number };
export type SwipeAction = 'preferred' | 'backup' | 'rejected' | 'skip';

export function validReviewStart({ x, y, width, height, fingers }: ReviewStart) {
  return fingers === 1 && x >= 24 && x <= width - 24 && y >= 24 && y <= height - 24;
}

export function reviewGesture(start: ReviewStart | null, dx: number, dy: number): SwipeAction | null {
  if (!start || !validReviewStart(start)) return null;
  const x = Math.abs(dx);
  const y = Math.abs(dy);
  if (x >= 56 && x >= y * 1.5) return dx < 0 ? 'rejected' : 'backup';
  if (y >= 56 && y >= x * 1.5) return dy < 0 ? 'preferred' : 'skip';
  return null;
}

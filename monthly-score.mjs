// Oylik KPI usuli (hamma muassasa uchun bir xil):
// 2026-yil dekabrdan boshlab har mezonning oy davomidagi ENG YUQORI bahosi olinadi.
// Undan oldingi oylar o‘z eski usulida qoladi, yopilgan natijalar o‘zgarmaydi.
export const BEST_SCORE_FROM_MONTH = "2026-12";

export function usesBestScore(monthKey) {
  return /^\d{4}-\d{2}$/.test(String(monthKey)) && String(monthKey) >= BEST_SCORE_FROM_MONTH;
}

export const BEST_SCORE_SQL = "MAX(LEAST(2,GREATEST(0,score)))::float8 AS score";
export const LATEST_SCORE_SQL = "(ARRAY_AGG(LEAST(2,GREATEST(0,score)) ORDER BY evaluation_date DESC, updated_at DESC))[1]::float8 AS score";
export const AVERAGE_SCORE_SQL = "AVG(LEAST(2,GREATEST(0,score)))::float8 AS score";

export function monthlyScoreSql(monthKey, legacy = "latest") {
  if (usesBestScore(monthKey)) return BEST_SCORE_SQL;
  return legacy === "average" ? AVERAGE_SCORE_SQL : LATEST_SCORE_SQL;
}

/** Bitta mezonning oy ichidagi ikki yozuvidan qaysi biri oylik natijaga kirishini tanlaydi. */
export function pickMonthlyEvaluation(current, next, monthKey) {
  if (!current) return next;
  if (usesBestScore(monthKey) && Number(next.score) !== Number(current.score)) {
    return Number(next.score) > Number(current.score) ? next : current;
  }
  if (next.evaluationDate !== current.evaluationDate) return next.evaluationDate > current.evaluationDate ? next : current;
  return next.updatedAt > current.updatedAt ? next : current;
}

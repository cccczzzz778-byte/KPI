export const BEST_SCORE_FROM_MONTH: string;
export const BEST_SCORE_SQL: string;
export const LATEST_SCORE_SQL: string;
export const AVERAGE_SCORE_SQL: string;
export function usesBestScore(monthKey: string): boolean;
export function monthlyScoreSql(monthKey: string, legacy?: "latest" | "average"): string;
export function pickMonthlyEvaluation<T extends { score: number; evaluationDate: string; updatedAt: string }>(current: T | undefined, next: T, monthKey: string): T;

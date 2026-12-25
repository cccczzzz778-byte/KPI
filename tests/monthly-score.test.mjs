import test from "node:test";
import assert from "node:assert/strict";
import { AVERAGE_SCORE_SQL, BEST_SCORE_SQL, LATEST_SCORE_SQL, monthlyScoreSql, pickMonthlyEvaluation, usesBestScore } from "../monthly-score.mjs";

const day = (d, score) => ({ score, evaluationDate: d, updatedAt: d + "T10:00:00Z" });

test("eng yuqori baho usuli 2026-yil dekabrdan boshlanadi", () => {
  assert.equal(usesBestScore("2026-11"), false);
  assert.equal(usesBestScore("2026-12"), true);
  assert.equal(usesBestScore("2027-01"), true);
  assert.equal(usesBestScore(""), false);
});

test("oldingi oylar eski usulida qoladi", () => {
  assert.equal(monthlyScoreSql("2026-12", "average"), BEST_SCORE_SQL);
  assert.equal(monthlyScoreSql("2026-12"), BEST_SCORE_SQL);
  assert.equal(monthlyScoreSql("2026-11", "average"), AVERAGE_SCORE_SQL);
  assert.equal(monthlyScoreSql("2026-11"), LATEST_SCORE_SQL);
});

test("keyingi past baho oylik eng yuqori natijani tushirmaydi", () => {
  const pick = (month) => [day("2026-12-01", 1), day("2026-12-05", 2), day("2026-12-09", 0)].reduce((c, n) => pickMonthlyEvaluation(c, n, month), undefined).score;
  assert.equal(pick("2026-12"), 2);
  assert.equal(pick("2026-11"), 0);
});

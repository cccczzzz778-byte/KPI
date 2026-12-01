import { criteria, defaultInstitutions, type CommissionKey } from "@/lib/kpi-data";
import { getKpiDatabase } from "@/lib/netlify-db";
import { sessionDigest, sessionTokenFromRequest } from "@/lib/server-auth";
import { ensureApplicabilityTable } from "@/lib/institution-applicability";
import { getMonthOverride, KPI_MONTH_OVERRIDES } from "@/lib/kpi-month-overrides";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type PeriodMode = "daily" | "monthly";

const COMMISSION_MAX: Record<CommissionKey, number> = { ijro: 10.6, birlamchi: 27.3, statsionar: 19.7, raqam: 22.7, moliya: 19.7 };
const COMMISSION_KEYS = Object.keys(COMMISSION_MAX) as CommissionKey[];
const CRITERIA_BY_COMMISSION = Object.fromEntries(
  COMMISSION_KEYS.map((key) => [key, criteria.filter((item) => item.commission === key).map((item) => item.id)]),
) as Record<CommissionKey, string[]>;

function commissionPoints(raw: number, key: CommissionKey) {
  const count = CRITERIA_BY_COMMISSION[key].length;
  if (!count) return 0;
  const value = Number(((raw / (count * 2)) * COMMISSION_MAX[key]).toFixed(1));
  return Math.max(0, Math.min(COMMISSION_MAX[key], value));
}

// Barcha oylar bo'yicha jami: har oy uchun so'nggi saqlangan baho (Excel "JAMI OYLAR" bilan bir xil hisob).
function buildCumulative(
  institutionIds: string[],
  rows: Array<{ month: string; institutionId: string; criterionId: string; score: number }>,
  exclusions: Array<{ institutionId: string; commission: string }>,
  currentMonth: string,
) {
  const months = Array.from(new Set<string>([currentMonth, ...Object.keys(KPI_MONTH_OVERRIDES), ...rows.map((row) => row.month)]))
    .filter((month) => /^\d{4}-\d{2}$/.test(month) && month <= currentMonth)
    .sort();
  const scores = new Map<string, number>(rows.map((row) => [`${row.month}|${row.institutionId}|${row.criterionId}`, row.score]));
  const excluded = new Set<string>(exclusions.map((row) => `${row.institutionId}|${row.commission}`));
  return {
    months,
    institutions: institutionIds.map((id) => {
      const periods = months.map((month) => {
        const override = getMonthOverride(month, id);
        const parts = Object.fromEntries(COMMISSION_KEYS.map((key) => {
          if (override ? override[key] === null : excluded.has(`${id}|${key}`)) return [key, null];
          if (override) return [key, Number(override[key] || 0)];
          const raw = CRITERIA_BY_COMMISSION[key].reduce((sum, criterionId) => sum + (scores.get(`${month}|${id}|${criterionId}`) ?? 0), 0);
          return [key, commissionPoints(raw, key)];
        })) as Record<CommissionKey, number | null>;
        const assessed = Boolean(override) || criteria.some((item) => parts[item.commission] !== null && scores.has(`${month}|${id}|${item.id}`));
        const max = COMMISSION_KEYS.reduce((sum, key) => sum + (parts[key] === null ? 0 : COMMISSION_MAX[key]), 0);
        const total = assessed && max > 0 ? Number((COMMISSION_KEYS.reduce((sum, key) => sum + (parts[key] ?? 0), 0) / max * 100).toFixed(1)) : null;
        return { month, total };
      });
      const available = periods.flatMap((period) => (period.total === null ? [] : [period.total]));
      return {
        institutionId: id,
        periods,
        monthsCount: available.length,
        sum: available.length ? Number(available.reduce((a, b) => a + b, 0).toFixed(1)) : null,
        average: available.length ? Number((available.reduce((a, b) => a + b, 0) / available.length).toFixed(1)) : null,
      };
    }),
  };
}

function tashkentDate() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Tashkent",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function monthKeyForDate(date: string) {
  if (date < "2026-10-05") return "2026-09";
  return date.slice(0, 7);
}

function monthBounds(key: string) {
  if (key === "2026-09") return { start: "2000-01-01", end: "2026-10-04" };
  if (key === "2026-10") return { start: "2026-10-05", end: "2026-10-31" };
  const match = /^(\d{4})-(\d{2})$/.exec(key);
  if (!match) return { start: "2026-10-05", end: "2026-10-31" };
  const year = Number(match[1]);
  const month = Number(match[2]);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { start: `${key}-01`, end: `${key}-${String(lastDay).padStart(2, "0")}` };
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const requestedPeriod = String(url.searchParams.get("period") || "daily");
    const period: PeriodMode = requestedPeriod === "monthly" ? "monthly" : "daily";
    const currentDate = tashkentDate();
    const currentMonthKey = monthKeyForDate(currentDate);
    const requestedMonth = String(url.searchParams.get("month") || currentMonthKey);
    const selectedMonth = /^\d{4}-\d{2}$/.test(requestedMonth) ? requestedMonth : currentMonthKey;
    const selectedBounds = monthBounds(selectedMonth);
    const selectedEnd = selectedMonth === currentMonthKey && currentDate < selectedBounds.end ? currentDate : selectedBounds.end;

    const db = getKpiDatabase();

    // Muassasa foydalanuvchilari rahbariyat dashboardini ko'rmaydi (o'z sahifasiga yo'naltiriladi).
    const dashboardSessionToken = sessionTokenFromRequest(request);
    if (dashboardSessionToken) {
      const dashboardSession = await db.pool.query(
        `SELECT u.role
           FROM sessions s
           JOIN users u ON u.email = s.user_email
          WHERE s.token = $1
            AND s.expires_at > NOW()
            AND u.active = 1
          LIMIT 1`,
        [sessionDigest(dashboardSessionToken)],
      );
      if (String(dashboardSession.rows[0]?.role || "") === "institution") {
        return Response.json(
          { error: "Muassasa foydalanuvchilari uchun Dashboard yopiq.", code: "INSTITUTION_DASHBOARD_BLOCKED" },
          { status: 403, headers: { "cache-control": "no-store" } },
        );
      }
    }

    const institutionPromise = db.pool.query(`
      SELECT i.id, i.name, i.district, i.type, i.active,
             r.responsible_name AS "responsibleName",
             r.responsible_phone AS "responsiblePhone"
      FROM institutions i
      LEFT JOIN institution_responsibles r ON r.institution_id = i.id
      ORDER BY LOWER(i.name)
    `);

    const evaluationPromise = period === "monthly"
      ? db.pool.query(
          `SELECT institution_id AS "institutionId",
                  criterion_id AS "criterionId",
                  (ARRAY_AGG(LEAST(2, GREATEST(0, score)) ORDER BY evaluation_date DESC, updated_at DESC))[1]::float8 AS score
             FROM daily_evaluations
            WHERE evaluation_date BETWEEN $1::date AND $2::date
            GROUP BY institution_id, criterion_id`,
          [selectedBounds.start, selectedEnd],
        )
      : db.pool.query(
          `SELECT institution_id AS "institutionId",
                  criterion_id AS "criterionId",
                  LEAST(2, GREATEST(0, score))::float8 AS score
             FROM daily_evaluations
            WHERE evaluation_date = $1::date`,
          [currentDate],
        );

    const monthPromise = db.pool.query(
      `SELECT DISTINCT
          CASE
            WHEN evaluation_date < DATE '2026-10-05' THEN '2026-09'
            ELSE TO_CHAR(evaluation_date, 'YYYY-MM')
          END AS key
       FROM daily_evaluations
       WHERE evaluation_date <= $1::date
       ORDER BY key DESC`,
      [currentDate],
    );

    const exclusionPromise = db.pool.query("SELECT institution_id AS \"institutionId\", commission FROM institution_commission_exclusions");
    const cumulativePromise = db.pool.query(
      `WITH source AS (
         SELECT institution_id, criterion_id, evaluation_date, updated_at, score,
                CASE WHEN evaluation_date < DATE '2026-10-05' THEN '2026-09' ELSE TO_CHAR(evaluation_date, 'YYYY-MM') END AS month
           FROM daily_evaluations
          WHERE evaluation_date <= $1::date
       )
       SELECT DISTINCT ON (month, institution_id, criterion_id)
              month, institution_id AS "institutionId", criterion_id AS "criterionId",
              LEAST(2, GREATEST(0, score))::float8 AS score
         FROM source
        ORDER BY month, institution_id, criterion_id, evaluation_date DESC, updated_at DESC`,
      [currentDate],
    );
    const [institutionResult, evaluationResult, monthResult, exclusionResult, cumulativeResult] = await Promise.all([
      institutionPromise,
      evaluationPromise,
      monthPromise,
      exclusionPromise,
      cumulativePromise,
    ]);

    const institutionMap = new Map<string, Record<string, unknown>>(
      defaultInstitutions.map((item) => [item.id, { ...item, active: 1 }]),
    );
    for (const row of institutionResult.rows) institutionMap.set(String(row.id), row);
    const institutions = Array.from(institutionMap.values())
      .filter((item) => Number(item.active) === 1)
      .sort((a, b) => String(a.name).localeCompare(String(b.name), "uz"));

    const validCriterionIds = new Set(criteria.map((item) => item.id));
    const evaluations = evaluationResult.rows
      .filter((row) => validCriterionIds.has(String(row.criterionId)))
      .map((row) => ({
        institutionId: String(row.institutionId),
        roundDay: 10,
        criterionId: String(row.criterionId),
        score: Number(Number(row.score || 0).toFixed(3)),
      }));

    const monthKeys = new Set<string>([currentMonthKey, ...monthResult.rows.map((row) => String(row.key))]);
    const months = Array.from(monthKeys)
      .filter((key) => /^\d{4}-\d{2}$/.test(key))
      .sort((a, b) => b.localeCompare(a))
      .map((key) => ({ key, ...monthBounds(key) }));

    const exclusions = exclusionResult.rows.map((row) => ({
      institutionId: String(row.institutionId),
      commission: String(row.commission),
    }));
    const cumulative = buildCumulative(
      institutions.map((item) => String(item.id)),
      cumulativeResult.rows
        .filter((row) => validCriterionIds.has(String(row.criterionId)))
        .map((row) => ({
          month: String(row.month),
          institutionId: String(row.institutionId),
          criterionId: String(row.criterionId),
          score: Number(row.score || 0),
        })),
      exclusions,
      currentMonthKey,
    );

    return Response.json(
      {
        institutions,
        evaluations,
        exclusions,
        cumulative,
        period,
        currentDate,
        selectedMonth,
        currentMonth: currentMonthKey,
        months,
        accumulation: period === "monthly" ? "selected-month-average-on-100-point-scale" : "today",
      },
      { headers: { "cache-control": "no-store, no-cache, must-revalidate" } },
    );
  } catch (error) {
    console.error("public dashboard failed", error);
    const message = error instanceof Error ? error.message : "Dashboard ma’lumotlarini yuklab bo‘lmadi.";
    return Response.json({ error: message }, { status: 500, headers: { "cache-control": "no-store" } });
  }
}

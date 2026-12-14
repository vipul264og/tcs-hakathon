import type { DatabaseSync } from 'node:sqlite';
import type {
  AlertRecord,
  BranchRecord,
  DashboardOverviewResponse,
  PriorityLevel,
  RecommendationEvidence,
  RecommendationRecord,
  ServiceCategory,
  TrafficLevel,
} from '../../src/types/banking.ts';
import {
  classifyDailyTrafficLevel,
  predictBranchFootfallForDate,
} from '../ml/footfallModel.ts';
import {
  classifyWaitCategory,
  predictWaitingTime,
} from '../ml/waitingTimeModel.ts';
import { SERVICE_PROFILE } from '../data/generator.ts';

function formatDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getTomorrowDateString(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  if (d.getDay() === 0) d.setDate(d.getDate() + 1); // Skip Sunday
  return formatDate(d);
}

// Haversine distance on sample demonstration coordinates (km)
export function calculateSampleDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number((R * c).toFixed(2));
}

export function parseBranchRow(row: Record<string, unknown>): BranchRecord {
  let services: ServiceCategory[] = [];
  try {
    services = JSON.parse(String(row.available_services)) as ServiceCategory[];
  } catch {
    services = [];
  }
  return {
    branch_id: String(row.branch_id),
    branch_name: String(row.branch_name),
    city: String(row.city),
    address: String(row.address),
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    available_services: services,
    total_staff: Number(row.total_staff),
    operating_hours: String(row.operating_hours),
    created_at: String(row.created_at),
  };
}

export function listBranchesWithSummary(db: DatabaseSync): BranchRecord[] {
  const rows = db
    .prepare(`SELECT * FROM branches ORDER BY branch_id ASC`)
    .all() as Record<string, unknown>[];

  const staffStats = db
    .prepare(`
      SELECT branch_id,
        SUM(CASE WHEN availability_status IN ('Available', 'Busy') THEN 1 ELSE 0 END) AS active_staff,
        SUM(CASE WHEN availability_status = 'Available' THEN 1 ELSE 0 END) AS available_staff
      FROM staff
      GROUP BY branch_id
    `)
    .all() as Array<{ branch_id: string; active_staff: number; available_staff: number }>;
  const staffMap = new Map(staffStats.map((s) => [s.branch_id, s]));

  const queueStats = db
    .prepare(`
      SELECT branch_id, SUM(current_queue_length) AS total_queue
      FROM queue_records
      GROUP BY branch_id
    `)
    .all() as Array<{ branch_id: string; total_queue: number }>;
  const queueMap = new Map(queueStats.map((q) => [q.branch_id, q.total_queue]));

  const visitStats = db
    .prepare(`
      SELECT branch_id,
        AVG(waiting_time) AS avg_wait,
        AVG(service_duration) AS avg_duration,
        COUNT(*) * 1.0 / MAX(1, COUNT(DISTINCT visit_date)) AS daily_footfall
      FROM customer_visits
      GROUP BY branch_id
    `)
    .all() as Array<{
    branch_id: string;
    avg_wait: number;
    avg_duration: number;
    daily_footfall: number;
  }>;
  const visitMap = new Map(visitStats.map((v) => [v.branch_id, v]));

  const feedbackStats = db
    .prepare(`
      SELECT branch_id, AVG(satisfaction_score) AS avg_score
      FROM customer_feedback
      GROUP BY branch_id
    `)
    .all() as Array<{ branch_id: string; avg_score: number }>;
  const fbMap = new Map(feedbackStats.map((f) => [f.branch_id, f.avg_score]));

  return rows.map((row) => {
    const b = parseBranchRow(row);
    const st = staffMap.get(b.branch_id);
    const q = queueMap.get(b.branch_id) ?? 0;
    const vs = visitMap.get(b.branch_id);
    const fb = fbMap.get(b.branch_id);
    const dailyFootfall = Math.round(vs?.daily_footfall ?? 0);

    return {
      ...b,
      available_staff_count: st?.active_staff ?? b.total_staff,
      current_queue_total: q,
      avg_wait_time: Number((vs?.avg_wait ?? 0).toFixed(1)),
      avg_service_time: Number((vs?.avg_duration ?? 0).toFixed(1)),
      recent_daily_footfall: dailyFootfall,
      satisfaction_score: Number((fb ?? 0).toFixed(2)),
      traffic_status: classifyDailyTrafficLevel(dailyFootfall),
    };
  });
}

export function buildDashboardOverview(
  db: DatabaseSync,
  filters: {
    startDate?: string;
    endDate?: string;
    branchId?: string;
    serviceCategory?: string;
    timePeriod?: string;
  }
): DashboardOverviewResponse {
  const dateBounds = db
    .prepare(`SELECT MIN(visit_date) AS min_d, MAX(visit_date) AS max_d FROM customer_visits`)
    .get() as { min_d: string | null; max_d: string | null };

  const endDate = filters.endDate && /^\d{4}-\d{2}-\d{2}$/.test(filters.endDate)
    ? filters.endDate
    : dateBounds.max_d ?? formatDate(new Date());

  const defaultStart = (() => {
    const d = new Date(`${endDate}T12:00:00`);
    d.setDate(d.getDate() - 29);
    return formatDate(d);
  })();

  const startDate = filters.startDate && /^\d{4}-\d{2}-\d{2}$/.test(filters.startDate)
    ? filters.startDate
    : defaultStart;

  const branchId = filters.branchId && filters.branchId !== 'ALL' ? filters.branchId : 'ALL';
  const serviceCategory =
    filters.serviceCategory && filters.serviceCategory !== 'ALL' ? filters.serviceCategory : 'ALL';
  const timePeriodRaw = filters.timePeriod ? filters.timePeriod.trim() : 'ALL';
  const timePeriod = timePeriodRaw.toLowerCase() === 'all' ? 'ALL' : timePeriodRaw.toLowerCase();

  const whereClauses: string[] = ['v.visit_date >= ?', 'v.visit_date <= ?'];
  const params: (string | number)[] = [startDate, endDate];

  if (branchId !== 'ALL') {
    whereClauses.push('v.branch_id = ?');
    params.push(branchId);
  }
  if (serviceCategory !== 'ALL') {
    whereClauses.push('v.service_category = ?');
    params.push(serviceCategory);
  }
  if (timePeriod === 'morning') {
    whereClauses.push('v.arrival_hour >= 9 AND v.arrival_hour < 12');
  } else if (timePeriod === 'midday') {
    whereClauses.push('v.arrival_hour >= 12 AND v.arrival_hour < 15');
  } else if (timePeriod === 'afternoon') {
    whereClauses.push('v.arrival_hour >= 15 AND v.arrival_hour <= 18');
  }

  const whereSql = whereClauses.join(' AND ');

  const summary = db
    .prepare(`
      SELECT
        COUNT(*) AS total_visits,
        AVG(v.waiting_time) AS avg_wait,
        AVG(v.service_duration) AS avg_service
      FROM customer_visits v
      WHERE ${whereSql}
    `)
    .get(...params) as { total_visits: number; avg_wait: number | null; avg_service: number | null };

  const allBranches = listBranchesWithSummary(db);
  const scopedBranches =
    branchId === 'ALL' ? allBranches : allBranches.filter((b) => b.branch_id === branchId);

  // Predicted tomorrow footfall across scoped branches using trained ML model
  const tomorrow = getTomorrowDateString();
  let expectedDailyFootfall = 0;
  let highTrafficBranches = 0;

  const branchExpectedMap = new Map<string, { expected: number; status: TrafficLevel }>();
  for (const b of scopedBranches) {
    const forecast = predictBranchFootfallForDate(db, b.branch_id, tomorrow);
    expectedDailyFootfall += forecast.totalExpectedCustomers;
    if (forecast.dailyTrafficCategory === 'High' || forecast.dailyTrafficCategory === 'Critical') {
      highTrafficBranches++;
    }
    branchExpectedMap.set(b.branch_id, {
      expected: forecast.totalExpectedCustomers,
      status: forecast.dailyTrafficCategory,
    });
  }

  // Staff counts
  const staffSummary = db
    .prepare(`
      SELECT
        COUNT(*) AS total_staff,
        SUM(CASE WHEN availability_status IN ('Available', 'Busy') THEN 1 ELSE 0 END) AS active_staff
      FROM staff
      ${branchId !== 'ALL' ? 'WHERE branch_id = ?' : ''}
    `)
    .get(...(branchId !== 'ALL' ? [branchId] : [])) as {
    total_staff: number;
    active_staff: number | null;
  };

  // Satisfaction & Alerts
  const fbSummary = db
    .prepare(`
      SELECT AVG(satisfaction_score) AS avg_score
      FROM customer_feedback
      WHERE feedback_date >= ? AND feedback_date <= ?
      ${branchId !== 'ALL' ? 'AND branch_id = ?' : ''}
      ${serviceCategory !== 'ALL' ? 'AND service_category = ?' : ''}
    `)
    .get(
      startDate,
      endDate,
      ...(branchId !== 'ALL' ? [branchId] : []),
      ...(serviceCategory !== 'ALL' ? [serviceCategory] : [])
    ) as { avg_score: number | null };

  const activeAlertsCount = (
    db
      .prepare(`
        SELECT COUNT(*) AS cnt FROM alerts
        WHERE is_read = 0
        ${branchId !== 'ALL' ? 'AND branch_id = ?' : ''}
      `)
      .get(...(branchId !== 'ALL' ? [branchId] : [])) as { cnt: number }
  ).cnt;

  // Chart 1: Footfall over time
  const footfallOverTime = db
    .prepare(`
      SELECT v.visit_date AS date, COUNT(*) AS visits, ROUND(AVG(v.waiting_time), 1) AS avgWait
      FROM customer_visits v
      WHERE ${whereSql}
      GROUP BY v.visit_date
      ORDER BY v.visit_date ASC
    `)
    .all(...params) as Array<{ date: string; visits: number; avgWait: number }>;

  // Chart 2: Branch-wise traffic comparison
  const branchVisitsRows = db
    .prepare(`
      SELECT v.branch_id, COUNT(*) AS visits, ROUND(AVG(v.waiting_time), 1) AS actual_wait
      FROM customer_visits v
      WHERE ${whereSql}
      GROUP BY v.branch_id
    `)
    .all(...params) as Array<{ branch_id: string; visits: number; actual_wait: number }>;
  const branchVisitMap = new Map(branchVisitsRows.map((r) => [r.branch_id, r]));

  const branchTrafficComparison = scopedBranches.map((b) => {
    const exp = branchExpectedMap.get(b.branch_id);
    return {
      branchId: b.branch_id,
      branchName: b.branch_name,
      visits: branchVisitMap.get(b.branch_id)?.visits ?? 0,
      expectedFootfall: exp?.expected ?? 0,
      trafficStatus: exp?.status ?? 'Low',
    };
  });

  // Chart 3: Actual vs Predicted Waiting Time by branch
  const avgWaitByBranch = scopedBranches.map((b) => {
    const actualWait = branchVisitMap.get(b.branch_id)?.actual_wait ?? b.avg_wait_time ?? 0;
    const sampleQueue = Math.max(2, Math.round((b.current_queue_total ?? 12) / Math.max(1, b.available_services.length)));
    const predicted = predictWaitingTime(db, {
      branchId: b.branch_id,
      serviceCategory:
        serviceCategory !== 'ALL'
          ? (serviceCategory as ServiceCategory)
          : b.available_services[0] ?? 'Cash deposit',
      currentQueueLength: sampleQueue,
      availableEmployees: Math.max(2, b.available_staff_count ?? 5),
      activeCounters: Math.max(2, Math.round((b.available_staff_count ?? 5) * 0.8)),
      expectedArrivalRate: Math.max(3, Math.round((b.recent_daily_footfall ?? 40) / 8)),
      hour: 12,
    });
    return {
      branchId: b.branch_id,
      branchName: b.branch_name,
      actualWait: Number(actualWait.toFixed(1)),
      predictedWait: predicted.predictedWaitMinutes,
    };
  });

  // Chart 4: Service category distribution
  const serviceDistribution = db
    .prepare(`
      SELECT
        v.service_category AS service,
        COUNT(*) AS count,
        ROUND(AVG(v.waiting_time), 1) AS avgWait,
        ROUND(AVG(v.service_duration), 1) AS avgDuration
      FROM customer_visits v
      WHERE ${whereSql}
      GROUP BY v.service_category
      ORDER BY count DESC
    `)
    .all(...params) as Array<{ service: string; count: number; avgWait: number; avgDuration: number }>;

  // Chart 5: Staff utilization by branch
  const staffOptimization = computeStaffOptimization(db, tomorrow);
  const staffUtilization = staffOptimization.branches
    .filter((s) => branchId === 'ALL' || s.branchId === branchId)
    .map((s) => ({
      branchId: s.branchId,
      branchName: s.branchName,
      utilizationPct: s.utilizationPct,
      availableStaff: s.currentAvailableStaff,
      totalStaff: s.totalStaff,
    }));

  // Chart 6: Customer satisfaction trends
  const satisfactionTrends = db
    .prepare(`
      SELECT
        feedback_date AS date,
        ROUND(AVG(satisfaction_score), 2) AS avgScore,
        SUM(CASE WHEN sentiment_label = 'Positive' THEN 1 ELSE 0 END) AS positiveCount,
        SUM(CASE WHEN sentiment_label = 'Negative' THEN 1 ELSE 0 END) AS negativeCount
      FROM customer_feedback
      WHERE feedback_date >= ? AND feedback_date <= ?
      ${branchId !== 'ALL' ? 'AND branch_id = ?' : ''}
      ${serviceCategory !== 'ALL' ? 'AND service_category = ?' : ''}
      GROUP BY feedback_date
      ORDER BY feedback_date ASC
    `)
    .all(
      startDate,
      endDate,
      ...(branchId !== 'ALL' ? [branchId] : []),
      ...(serviceCategory !== 'ALL' ? [serviceCategory] : [])
    ) as Array<{ date: string; avgScore: number; positiveCount: number; negativeCount: number }>;

  return {
    isDemoData: true,
    filtersApplied: {
      startDate,
      endDate,
      branchId,
      serviceCategory,
      timePeriod,
    },
    kpis: {
      totalBranches: scopedBranches.length,
      totalCustomersServed: summary.total_visits ?? 0,
      expectedDailyFootfall,
      avgWaitingTime: Number((summary.avg_wait ?? 0).toFixed(1)),
      avgServiceTime: Number((summary.avg_service ?? 0).toFixed(1)),
      availableStaff: staffSummary.active_staff ?? 0,
      totalStaff: staffSummary.total_staff ?? 0,
      highTrafficBranches,
      customerSatisfactionScore: Number((fbSummary.avg_score ?? 0).toFixed(2)),
      activeAlertsCount,
    },
    charts: {
      footfallOverTime,
      branchTrafficComparison,
      avgWaitByBranch,
      serviceDistribution,
      staffUtilization,
      satisfactionTrends,
    },
  };
}

// ---------- MODULE 4: STAFF OPTIMIZATION ENGINE ----------

export interface BranchStaffOptimization {
  branchId: string;
  branchName: string;
  city: string;
  totalStaff: number;
  currentAvailableStaff: number;
  recommendedStaff: number;
  staffGap: number; // positive = shortage, negative = surplus
  status: 'Shortage' | 'Balanced' | 'Surplus';
  utilizationPct: number;
  expectedDailyCustomers: number;
  peakHours: string[];
  peakHourRequiredStaff: number;
  avgServiceDuration: number;
  advisoryNote: string;
}

export function computeStaffOptimization(db: DatabaseSync, targetDateStr?: string) {
  const dateStr = targetDateStr || getTomorrowDateString();
  const branches = listBranchesWithSummary(db);

  const svcMixRows = db
    .prepare(`
      SELECT branch_id, AVG(service_duration) AS avg_dur
      FROM customer_visits
      GROUP BY branch_id
    `)
    .all() as Array<{ branch_id: string; avg_dur: number }>;
  const avgDurMap = new Map(svcMixRows.map((r) => [r.branch_id, r.avg_dur]));

  const results: BranchStaffOptimization[] = [];
  let totalShortage = 0;
  let totalSurplus = 0;

  for (const b of branches) {
    const forecast = predictBranchFootfallForDate(db, b.branch_id, dateStr);
    const avgDuration = Number((avgDurMap.get(b.branch_id) ?? 11.5).toFixed(1));
    const currentAvailable = Math.max(1, b.available_staff_count ?? Math.round(b.total_staff * 0.65));

    // Peak hourly workload includes customer handling time plus compliance/queue buffer (~1.8x factor)
    // and minimum multi-service counter coverage for branches offering complex services
    const maxHourlyCustomers = Math.max(
      ...forecast.hourlyForecast.map((h) => h.expectedCustomers),
      1
    );
    const serviceCoverageFloor = Math.max(3, Math.ceil(b.available_services.length * 0.65));
    const effectiveWorkMinutesPerVisit = avgDuration * 3.35;
    const peakDemandMinutes = maxHourlyCustomers * effectiveWorkMinutesPerVisit;
    const avgHourlyDemandMinutes =
      (forecast.totalExpectedCustomers / Math.max(1, forecast.hourlyForecast.length)) *
      effectiveWorkMinutesPerVisit;

    // Target 78% optimal utilization with Erlang-C peak queue buffer
    const dailyBaselineStaff = Math.ceil(avgHourlyDemandMinutes / 42);
    const peakHourRequiredStaff = Math.max(
      serviceCoverageFloor,
      Math.ceil(peakDemandMinutes / 38)
    );

    const recommendedStaff = Math.max(
      serviceCoverageFloor,
      Math.round(dailyBaselineStaff * 0.3 + peakHourRequiredStaff * 0.7)
    );
    const staffGap = recommendedStaff - currentAvailable;
    const utilizationPct = Math.min(
      135,
      Math.max(
        40,
        Math.round(((peakDemandMinutes + serviceCoverageFloor * 12) / (currentAvailable * 44)) * 100)
      )
    );

    let status: 'Shortage' | 'Balanced' | 'Surplus' = 'Balanced';
    let advisoryNote = 'Current staffing aligns with predicted workload across operating hours.';

    const topHourLabel =
      forecast.hourlyForecast.reduce(
        (max, h) => (h.expectedCustomers > max.expectedCustomers ? h : max),
        forecast.hourlyForecast[0]
      )?.hourLabel ?? '';
    const peakSummary = forecast.peakHours.length > 0 ? forecast.peakHours.join(', ') : topHourLabel;

    if (staffGap >= 2) {
      status = 'Shortage';
      totalShortage += staffGap;
      advisoryNote = `Consider reallocating ${staffGap} available staff member(s) during predicted peak hours (${peakSummary}), subject to manager approval.`;
    } else if (staffGap === 1 && utilizationPct >= 88) {
      status = 'Shortage';
      totalShortage += 1;
      advisoryNote = `Peak utilization reaches ${utilizationPct}%. Consider adding 1 relief teller during peak window, subject to manager approval.`;
    } else if (staffGap <= -2 && utilizationPct < 68) {
      status = 'Surplus';
      totalSurplus += Math.abs(staffGap);
      advisoryNote = `Low projected utilization (${utilizationPct}%). Up to ${Math.abs(staffGap)} staff could be considered for cross-branch peak support or back-office tasks, pending manager review.`;
    }

    results.push({
      branchId: b.branch_id,
      branchName: b.branch_name,
      city: b.city,
      totalStaff: b.total_staff,
      currentAvailableStaff: currentAvailable,
      recommendedStaff,
      staffGap,
      status,
      utilizationPct,
      expectedDailyCustomers: forecast.totalExpectedCustomers,
      peakHours: forecast.peakHours,
      peakHourRequiredStaff,
      avgServiceDuration: avgDuration,
      advisoryNote,
    });
  }

  return {
    isDemoData: true,
    targetDate: dateStr,
    summary: {
      branchesWithShortage: results.filter((r) => r.status === 'Shortage').length,
      branchesWithSurplus: results.filter((r) => r.status === 'Surplus').length,
      totalStaffShortage: totalShortage,
      totalStaffSurplus: totalSurplus,
      avgUtilizationPct: Math.round(
        results.reduce((sum, r) => sum + r.utilizationPct, 0) / Math.max(1, results.length)
      ),
    },
    branches: results.sort((a, b) => b.staffGap - a.staffGap),
  };
}

// ---------- MODULE 5: SERVICE BOTTLENECK DETECTION ----------

export interface BottleneckItem {
  id: string;
  branchId: string;
  branchName: string;
  serviceCategory: ServiceCategory;
  avgWaitTime: number;
  networkServiceAvgWait: number;
  waitZScore: number;
  avgServiceDuration: number;
  currentQueueLength: number;
  assignedStaff: number;
  visitDemand: number;
  peakDelayHour: string;
  severity: PriorityLevel;
  explanation: string;
}

export function detectServiceBottlenecks(db: DatabaseSync, branchFilter?: string) {
  // Service-level network stats
  const serviceAggs = db
    .prepare(`
      SELECT
        service_category,
        COUNT(*) AS total_visits,
        AVG(waiting_time) AS avg_wait,
        AVG(service_duration) AS avg_duration
      FROM customer_visits
      GROUP BY service_category
      ORDER BY avg_wait DESC
    `)
    .all() as Array<{
    service_category: ServiceCategory;
    total_visits: number;
    avg_wait: number;
    avg_duration: number;
  }>;

  // Branch x Service granular metrics for Z-score anomaly detection
  const branchSvcRows = db
    .prepare(`
      SELECT
        v.branch_id,
        b.branch_name,
        v.service_category,
        COUNT(*) AS visit_count,
        AVG(v.waiting_time) AS avg_wait,
        AVG(v.service_duration) AS avg_duration
      FROM customer_visits v
      JOIN branches b ON v.branch_id = b.branch_id
      GROUP BY v.branch_id, v.service_category
    `)
    .all() as Array<{
    branch_id: string;
    branch_name: string;
    service_category: ServiceCategory;
    visit_count: number;
    avg_wait: number;
    avg_duration: number;
  }>;

  const queueRows = db
    .prepare(`SELECT branch_id, service_category, current_queue_length, available_staff FROM queue_records`)
    .all() as Array<{
    branch_id: string;
    service_category: ServiceCategory;
    current_queue_length: number;
    available_staff: number;
  }>;
  const queueMap = new Map(queueRows.map((q) => [`${q.branch_id}|${q.service_category}`, q]));

  const peakHourRows = db
    .prepare(`
      SELECT branch_id, service_category, arrival_hour, AVG(waiting_time) AS hr_wait
      FROM customer_visits
      GROUP BY branch_id, service_category, arrival_hour
    `)
    .all() as Array<{
    branch_id: string;
    service_category: ServiceCategory;
    arrival_hour: number;
    hr_wait: number;
  }>;

  const peakMap = new Map<string, { hour: number; wait: number }>();
  for (const r of peakHourRows) {
    const key = `${r.branch_id}|${r.service_category}`;
    const prev = peakMap.get(key);
    if (!prev || r.hr_wait > prev.wait) {
      peakMap.set(key, { hour: r.arrival_hour, wait: r.hr_wait });
    }
  }

  // Compute mean & std per service across branches for statistical Z-score anomaly detection
  const svcStats = new Map<string, { mean: number; std: number }>();
  for (const sa of serviceAggs) {
    const matching = branchSvcRows.filter((r) => r.service_category === sa.service_category);
    const mean = matching.reduce((s, r) => s + r.avg_wait, 0) / Math.max(1, matching.length);
    const variance =
      matching.reduce((s, r) => s + Math.pow(r.avg_wait - mean, 2), 0) /
      Math.max(1, matching.length);
    svcStats.set(sa.service_category, { mean, std: Math.max(1.5, Math.sqrt(variance)) });
  }

  const bottlenecks: BottleneckItem[] = [];

  for (const row of branchSvcRows) {
    if (branchFilter && branchFilter !== 'ALL' && row.branch_id !== branchFilter) continue;
    const stats = svcStats.get(row.service_category) ?? { mean: 15, std: 4 };
    const zScore = (row.avg_wait - stats.mean) / stats.std;
    const qInfo = queueMap.get(`${row.branch_id}|${row.service_category}`);
    const queueLen = qInfo?.current_queue_length ?? 0;
    const assignedStaff = qInfo?.available_staff ?? 1;
    const peak = peakMap.get(`${row.branch_id}|${row.service_category}`);
    const peakHourStr = peak ? `${String(peak.hour).padStart(2, '0')}:00` : '12:00';

    // Flag as bottleneck if Z-score >= 0.85 OR absolute avg wait >= 24 min OR high queue-to-staff ratio
    const isAnomaly = zScore >= 0.85 || row.avg_wait >= 24 || (queueLen >= 7 && assignedStaff <= 2);
    if (!isAnomaly) continue;

    let severity: PriorityLevel = 'Medium';
    if (row.avg_wait >= 32 || zScore >= 1.8) severity = 'Critical';
    else if (row.avg_wait >= 24 || zScore >= 1.2) severity = 'High';

    const diffMin = Number((row.avg_wait - stats.mean).toFixed(1));
    const explanation = `${row.service_category} at ${row.branch_name} averages ${row.avg_wait.toFixed(1)} min wait (${diffMin >= 0 ? '+' : ''}${diffMin} min vs network mean of ${stats.mean.toFixed(1)} min, Z = ${zScore.toFixed(2)}). Current queue holds ${queueLen} customer(s) with ${assignedStaff} assigned staff; delays peak around ${peakHourStr}.`;

    bottlenecks.push({
      id: `BN-${row.branch_id}-${row.service_category.replace(/\s+/g, '')}`,
      branchId: row.branch_id,
      branchName: row.branch_name,
      serviceCategory: row.service_category,
      avgWaitTime: Number(row.avg_wait.toFixed(1)),
      networkServiceAvgWait: Number(stats.mean.toFixed(1)),
      waitZScore: Number(zScore.toFixed(2)),
      avgServiceDuration: Number(row.avg_duration.toFixed(1)),
      currentQueueLength: queueLen,
      assignedStaff,
      visitDemand: row.visit_count,
      peakDelayHour: peakHourStr,
      severity,
      explanation,
    });
  }

  bottlenecks.sort((a, b) => b.avgWaitTime - a.avgWaitTime);

  return {
    isDemoData: true,
    serviceBenchmarks: serviceAggs.map((s) => ({
      serviceCategory: s.service_category,
      totalVisits: s.total_visits,
      avgWaitTime: Number(s.avg_wait.toFixed(1)),
      avgServiceDuration: Number(s.avg_duration.toFixed(1)),
      complexityIndex: SERVICE_PROFILE[s.service_category]?.complexity ?? 1.0,
    })),
    bottlenecks,
  };
}

// ---------- MODULE 6: CUSTOMER REDIRECTION ENGINE ----------

export function computeRedirectionRecommendations(
  db: DatabaseSync,
  sourceBranchId: string,
  requestedService: ServiceCategory
) {
  const branches = listBranchesWithSummary(db);
  const source = branches.find((b) => b.branch_id === sourceBranchId);
  if (!source) {
    return null;
  }

  const queueRows = db
    .prepare(`SELECT branch_id, service_category, current_queue_length, active_counters, available_staff FROM queue_records`)
    .all() as Array<{
    branch_id: string;
    service_category: ServiceCategory;
    current_queue_length: number;
    active_counters: number;
    available_staff: number;
  }>;
  const queueMap = new Map(queueRows.map((q) => [`${q.branch_id}|${q.service_category}`, q]));

  const currentHour = Math.min(16, Math.max(9, new Date().getHours()));

  const evaluateBranch = (b: BranchRecord) => {
    const q = queueMap.get(`${b.branch_id}|${requestedService}`);
    const queueLen = q?.current_queue_length ?? 4;
    const availStaff = Math.max(1, q?.available_staff ?? Math.round((b.available_staff_count ?? 4) / 2));
    const counters = Math.max(1, q?.active_counters ?? Math.min(availStaff, 2));

    const waitPred = predictWaitingTime(db, {
      branchId: b.branch_id,
      serviceCategory: requestedService,
      currentQueueLength: queueLen,
      availableEmployees: Math.max(2, b.available_staff_count ?? 5),
      activeCounters: Math.max(2, counters + 1),
      expectedArrivalRate: Math.max(3, Math.round((b.recent_daily_footfall ?? 40) / 8)),
      hour: currentHour,
    });

    const sampleDistKm =
      b.branch_id === source.branch_id
        ? 0
        : calculateSampleDistanceKm(source.latitude, source.longitude, b.latitude, b.longitude);

    return {
      branchId: b.branch_id,
      branchName: b.branch_name,
      city: b.city,
      address: b.address,
      supportsService: b.available_services.includes(requestedService),
      sampleDistanceKm: sampleDistKm,
      estimatedTravelMinutes: Math.round(sampleDistKm * 3.2), // synthetic urban drive estimate
      predictedWaitMinutes: waitPred.predictedWaitMinutes,
      waitCategory: waitPred.waitCategory,
      currentQueueLength: queueLen,
      availableStaff: b.available_staff_count ?? 0,
      trafficStatus: b.traffic_status ?? 'Medium',
      // Combined score balances wait time + sample travel overhead
      totalEstimatedTime: Number((waitPred.predictedWaitMinutes + sampleDistKm * 1.8).toFixed(1)),
    };
  };

  const sourceEval = evaluateBranch(source);

  // CRITICAL RULE: Never recommend a branch that does not support the requested service!
  const eligibleAlternatives = branches
    .filter(
      (b) => b.branch_id !== source.branch_id && b.available_services.includes(requestedService)
    )
    .map(evaluateBranch)
    .sort((a, b) => a.totalEstimatedTime - b.totalEstimatedTime);

  const ineligibleCount = branches.filter(
    (b) => b.branch_id !== source.branch_id && !b.available_services.includes(requestedService)
  ).length;

  const bestAlt = eligibleAlternatives[0] ?? null;
  const timeSaved = bestAlt
    ? Number((sourceEval.predictedWaitMinutes - bestAlt.predictedWaitMinutes).toFixed(1))
    : 0;

  let summaryRecommendation: string;
  if (!sourceEval.supportsService) {
    summaryRecommendation = bestAlt
      ? `${source.branch_name} does not offer ${requestedService}. Redirect customer to ${bestAlt.branchName} (${bestAlt.sampleDistanceKm} km sample distance, predicted wait ${bestAlt.predictedWaitMinutes} min).`
      : `${source.branch_name} does not offer ${requestedService}, and no eligible alternative branch was found.`;
  } else if (bestAlt && timeSaved >= 5) {
    summaryRecommendation = `Consider redirecting customer to ${bestAlt.branchName} because it supports ${requestedService} and has a lower predicted waiting time (${bestAlt.predictedWaitMinutes} min vs ${sourceEval.predictedWaitMinutes} min at ${source.branch_name}, saving ~${timeSaved} min, sample distance ${bestAlt.sampleDistanceKm} km).`;
  } else {
    summaryRecommendation = `${source.branch_name} currently offers competitive waiting time (${sourceEval.predictedWaitMinutes} min) for ${requestedService}; redirection is optional.`;
  }

  return {
    isDemoData: true,
    distanceDisclaimer:
      'Distances shown are sample demonstration distances computed from fictional branch coordinates, not live driving routes.',
    requestedService,
    sourceBranch: sourceEval,
    recommendedAlternatives: eligibleAlternatives.slice(0, 6),
    excludedUnsupportedBranches: ineligibleCount,
    summaryRecommendation,
  };
}

// ---------- MODULE 8 & 10: EXPLAINABLE AI RECOMMENDATION & ALERT ENGINE ----------

interface StaffBreakdownRow {
  branch_id: string;
  total_staff_rows: number;
  available_staff: number;
  busy_staff: number;
  on_break_staff: number;
  off_duty_staff: number;
}

interface QueueSnapshotRow {
  branch_id: string;
  service_category: ServiceCategory;
  current_queue_length: number;
  active_counters: number;
  available_staff: number;
}

interface GeneratedRecommendationRow extends Omit<RecommendationRecord, 'recommendation_id' | 'evidence'> {
  evidence: RecommendationEvidence;
}

function parseHourFromLabel(label: string | undefined, fallback = 11): number {
  if (!label) return fallback;
  const parsed = Number.parseInt(label.split(':')[0] ?? '', 10);
  return Number.isFinite(parsed) && parsed >= 9 && parsed <= 16 ? parsed : fallback;
}

function computePriorityFromSignals(params: {
  staffGap?: number;
  utilizationPct?: number;
  predictedWaitMinutes?: number;
  footfallCategory?: TrafficLevel;
  bottleneckZScore?: number;
  waitSavingsMinutes?: number;
  negativeFeedbackPct?: number;
  avgSatisfactionScore?: number;
}): { priority: PriorityLevel; priorityScore: number; priorityRationale: string } {
  let score = 0;
  const reasons: string[] = [];

  if ((params.staffGap ?? 0) > 0) {
    const pts = Math.min(34, (params.staffGap ?? 0) * 14);
    score += pts;
    reasons.push(`staff shortage of ${params.staffGap} (+${pts})`);
  }
  if ((params.utilizationPct ?? 0) >= 95) {
    const pts = (params.utilizationPct ?? 0) >= 115 ? 20 : 12;
    score += pts;
    reasons.push(`peak utilization ${params.utilizationPct}% (+${pts})`);
  }
  if ((params.predictedWaitMinutes ?? 0) >= 15) {
    const w = params.predictedWaitMinutes ?? 0;
    const pts = w >= 28 ? 30 : w >= 20 ? 22 : 12;
    score += pts;
    reasons.push(`predicted wait ${w} min (+${pts})`);
  }
  if (params.footfallCategory === 'Critical') {
    score += 18;
    reasons.push('Critical predicted footfall (+18)');
  } else if (params.footfallCategory === 'High') {
    score += 10;
    reasons.push('High predicted footfall (+10)');
  }
  if ((params.bottleneckZScore ?? 0) >= 1.1) {
    const z = params.bottleneckZScore ?? 0;
    const pts = z >= 2.2 ? 26 : z >= 1.6 ? 18 : 10;
    score += pts;
    reasons.push(`bottleneck Z=${z.toFixed(2)} (+${pts})`);
  }
  if ((params.waitSavingsMinutes ?? 0) >= 5) {
    const pts = (params.waitSavingsMinutes ?? 0) >= 10 ? 18 : 10;
    score += pts;
    reasons.push(`modeled redirection savings ${params.waitSavingsMinutes} min (+${pts})`);
  }
  if ((params.negativeFeedbackPct ?? 0) >= 45) {
    const pts = (params.avgSatisfactionScore ?? 5) <= 2.3 ? 26 : 16;
    score += pts;
    reasons.push(`${params.negativeFeedbackPct}% negative feedback (+${pts})`);
  }

  const clampedScore = Math.max(10, Math.min(100, Math.round(score)));
  const priority: PriorityLevel =
    clampedScore >= 72
      ? 'Critical'
      : clampedScore >= 48
        ? 'High'
        : clampedScore >= 26
          ? 'Medium'
          : 'Low';

  const priorityRationale =
    reasons.length > 0
      ? `Composite severity score ${clampedScore}/100 driven by: ${reasons.join('; ')}.`
      : `Composite severity score ${clampedScore}/100 (proactive optimization opportunity).`;

  return { priority, priorityScore: clampedScore, priorityRationale };
}

export function regenerateRecommendationsAndAlerts(db: DatabaseSync): {
  recommendationsCount: number;
  alertsCount: number;
} {
  const nowIso = new Date().toISOString();
  const tomorrow = getTomorrowDateString();

  // 1. Live branch catalog (services, operating hours, coordinates, queues)
  const branches = listBranchesWithSummary(db);
  const branchMap = new Map(branches.map((b) => [b.branch_id, b]));

  // 2. Live staff status breakdown per branch from SQLite
  const staffBreakdowns = db
    .prepare(`
      SELECT
        branch_id,
        COUNT(*) AS total_staff_rows,
        SUM(CASE WHEN availability_status = 'Available' THEN 1 ELSE 0 END) AS available_staff,
        SUM(CASE WHEN availability_status = 'Busy' THEN 1 ELSE 0 END) AS busy_staff,
        SUM(CASE WHEN availability_status = 'On Break' THEN 1 ELSE 0 END) AS on_break_staff,
        SUM(CASE WHEN availability_status = 'Off Duty' THEN 1 ELSE 0 END) AS off_duty_staff
      FROM staff
      GROUP BY branch_id
    `)
    .all() as unknown as StaffBreakdownRow[];
  const staffBreakdownMap = new Map(staffBreakdowns.map((s) => [s.branch_id, s]));

  // 3. Live queue_records per branch & service
  const queueRows = db
    .prepare(`
      SELECT branch_id, service_category, current_queue_length, active_counters, available_staff
      FROM queue_records
    `)
    .all() as unknown as QueueSnapshotRow[];
  const queueByBranchService = new Map<string, QueueSnapshotRow>();
  const queuesByBranch = new Map<string, QueueSnapshotRow[]>();
  for (const q of queueRows) {
    queueByBranchService.set(`${q.branch_id}|${q.service_category}`, q);
    const list = queuesByBranch.get(q.branch_id) ?? [];
    list.push(q);
    queuesByBranch.set(q.branch_id, list);
  }

  // 4. Actual trained Footfall ML predictions per branch for tomorrow
  const footfallByBranch = new Map<string, ReturnType<typeof predictBranchFootfallForDate>>();
  for (const b of branches) {
    footfallByBranch.set(b.branch_id, predictBranchFootfallForDate(db, b.branch_id, tomorrow));
  }

  // 5. Staff optimization (derived from Footfall ML + live staff availability)
  const staffOpt = computeStaffOptimization(db, tomorrow);
  const staffOptMap = new Map(staffOpt.branches.map((s) => [s.branchId, s]));
  const surplusBranches = staffOpt.branches.filter((s) => s.status === 'Surplus');
  const shortageBranches = staffOpt.branches.filter((s) => s.status === 'Shortage');

  // 6. Statistical Bottleneck Detection (Z-score anomaly vs network mean)
  const bottlenecks = detectServiceBottlenecks(db);
  const bottleneckByBranch = new Map<string, BottleneckItem[]>();
  const bottleneckByBranchService = new Map<string, BottleneckItem>();
  for (const bn of bottlenecks.bottlenecks) {
    const list = bottleneckByBranch.get(bn.branchId) ?? [];
    list.push(bn);
    bottleneckByBranch.set(bn.branchId, list);
    bottleneckByBranchService.set(`${bn.branchId}|${bn.serviceCategory}`, bn);
  }

  // 7. Corroborated Negative Customer Feedback clusters from SQLite
  const negFeedback = db
    .prepare(`
      SELECT
        f.branch_id,
        b.branch_name,
        f.service_category,
        COUNT(*) AS total_fb,
        SUM(CASE WHEN f.sentiment_label = 'Negative' THEN 1 ELSE 0 END) AS neg_fb,
        ROUND(AVG(f.satisfaction_score), 2) AS avg_score
      FROM customer_feedback f
      JOIN branches b ON f.branch_id = b.branch_id
      GROUP BY f.branch_id, f.service_category
      HAVING neg_fb >= 3 AND (neg_fb * 1.0 / total_fb) >= 0.45
      ORDER BY neg_fb DESC
      LIMIT 6
    `)
    .all() as Array<{
    branch_id: string;
    branch_name: string;
    service_category: ServiceCategory;
    total_fb: number;
    neg_fb: number;
    avg_score: number;
  }>;

  // Helpers to build structured evidence blocks strictly from live ML & DB outputs
  const getFootfallEvidence = (branchId: string) => {
    const f = footfallByBranch.get(branchId);
    if (!f) return null;
    const peakHourObj = f.hourlyForecast.reduce(
      (max, h) => (h.expectedCustomers > max.expectedCustomers ? h : max),
      f.hourlyForecast[0]
    );
    const totalScheduledAppts = f.hourlyForecast.reduce(
      (sum, h) => sum + h.scheduledAppointments,
      0
    );
    return {
      raw: f,
      peakHourInt: peakHourObj?.hour ?? 11,
      peakHourExpected: peakHourObj?.expectedCustomers ?? 0,
      evidence: {
        modelName: f.modelName,
        modelSource: f.modelProvenance.source,
        predictedDailyCustomers: f.totalExpectedCustomers,
        trafficCategory: f.dailyTrafficCategory,
        peakHours: f.peakHours.length > 0 ? f.peakHours : peakHourObj ? [peakHourObj.hourLabel] : [],
        peakHourExpected: peakHourObj?.expectedCustomers ?? 0,
        peakHourRange: [
          peakHourObj?.lowerBound ?? 0,
          peakHourObj?.upperBound ?? 0,
        ] as [number, number],
        scheduledAppointments: totalScheduledAppts,
      },
    };
  };

  const pickPrimarySupportedService = (
    branch: BranchRecord
  ): { service: ServiceCategory; queue: QueueSnapshotRow | null } => {
    // Prefer a detected bottleneck service supported by the branch
    const branchBns = (bottleneckByBranch.get(branch.branch_id) ?? []).filter((bn) =>
      branch.available_services.includes(bn.serviceCategory)
    );
    if (branchBns.length > 0) {
      const topBn = branchBns[0];
      return {
        service: topBn.serviceCategory,
        queue: queueByBranchService.get(`${branch.branch_id}|${topBn.serviceCategory}`) ?? null,
      };
    }
    // Otherwise pick the highest-queue supported service in queue_records
    const branchQueues = (queuesByBranch.get(branch.branch_id) ?? [])
      .filter((q) => branch.available_services.includes(q.service_category))
      .sort((a, b) => b.current_queue_length - a.current_queue_length);
    if (branchQueues.length > 0) {
      return { service: branchQueues[0].service_category, queue: branchQueues[0] };
    }
    const fallbackSvc = branch.available_services[0] ?? 'Account opening';
    return {
      service: fallbackSvc,
      queue: queueByBranchService.get(`${branch.branch_id}|${fallbackSvc}`) ?? null,
    };
  };

  const buildStaffEvidence = (branchId: string) => {
    const sb = staffBreakdownMap.get(branchId);
    const opt = staffOptMap.get(branchId);
    const branch = branchMap.get(branchId);
    return {
      totalStaff: branch?.total_staff ?? sb?.total_staff_rows ?? 0,
      availableStaff: sb?.available_staff ?? 0,
      busyStaff: sb?.busy_staff ?? 0,
      onBreakStaff: sb?.on_break_staff ?? 0,
      offDutyStaff: sb?.off_duty_staff ?? 0,
      recommendedStaff: opt?.recommendedStaff ?? 0,
      staffGap: opt?.staffGap ?? 0,
      utilizationPct: opt?.utilizationPct ?? 0,
    };
  };

  const newRecs: GeneratedRecommendationRow[] = [];
  const newAlerts: Omit<AlertRecord, 'alert_id'>[] = [];

  // ---------- FAMILY 1: STAFF ALLOCATION (SHORTAGES GROUNDED IN FOOTFALL + COUNTERFACTUAL WAIT ML) ----------
  for (const s of staffOpt.branches) {
    const branch = branchMap.get(s.branchId);
    if (!branch) continue;
    const ff = getFootfallEvidence(s.branchId);
    if (!ff) continue;
    const staffEv = buildStaffEvidence(s.branchId);

    if (s.status === 'Shortage') {
      const { service: targetService, queue } = pickPrimarySupportedService(branch);
      const topBn = bottleneckByBranchService.get(`${s.branchId}|${targetService}`) ??
        (bottleneckByBranch.get(s.branchId)?.[0] ?? null);

      const liveQueueLen = queue?.current_queue_length ?? Math.max(1, Math.round((branch.current_queue_total ?? 4) / Math.max(1, branch.available_services.length)));
      const liveCounters = Math.max(1, queue?.active_counters ?? Math.min(s.currentAvailableStaff, 3));
      const liveEmployees = Math.max(1, s.currentAvailableStaff);
      const arrivalRate = Math.max(1, Math.round(ff.peakHourExpected));

      // Actual trained Waiting-Time model baseline prediction
      const baselineWait = predictWaitingTime(db, {
        branchId: s.branchId,
        serviceCategory: targetService,
        currentQueueLength: liveQueueLen,
        availableEmployees: liveEmployees,
        activeCounters: liveCounters,
        expectedArrivalRate: arrivalRate,
        hour: ff.peakHourInt,
      });

      // Actual counterfactual Waiting-Time model run with +staffGap staff & added counter(s)
      const addStaff = Math.max(1, s.staffGap);
      const addedCounters = Math.min(addStaff, 2);
      const counterfactualWait = predictWaitingTime(db, {
        branchId: s.branchId,
        serviceCategory: targetService,
        currentQueueLength: liveQueueLen,
        availableEmployees: liveEmployees + addStaff,
        activeCounters: liveCounters + addedCounters,
        expectedArrivalRate: arrivalRate,
        hour: ff.peakHourInt,
      });
      const waitDelta = Number(
        (baselineWait.predictedWaitMinutes - counterfactualWait.predictedWaitMinutes).toFixed(1)
      );
      const projectedUtilPct = Math.max(
        40,
        Math.round(s.utilizationPct * (liveEmployees / Math.max(1, liveEmployees + addStaff)))
      );

      // Find nearest live surplus donor branch (if any)
      let nearestDonor:
        | {
            branchId: string;
            branchName: string;
            surplusStaff: number;
            utilizationPct: number;
            sampleDistanceKm: number;
          }
        | undefined;
      if (surplusBranches.length > 0) {
        const rankedDonors = surplusBranches
          .map((donor) => {
            const dbBranch = branchMap.get(donor.branchId);
            const dist = dbBranch
              ? calculateSampleDistanceKm(
                  branch.latitude,
                  branch.longitude,
                  dbBranch.latitude,
                  dbBranch.longitude
                )
              : 999;
            return {
              branchId: donor.branchId,
              branchName: donor.branchName,
              surplusStaff: Math.abs(donor.staffGap),
              utilizationPct: donor.utilizationPct,
              sampleDistanceKm: dist,
            };
          })
          .sort((a, b) => a.sampleDistanceKm - b.sampleDistanceKm);
        nearestDonor = rankedDonors[0];
      }

      const signalsUsed = [
        `Footfall ML (${ff.evidence.modelName})`,
        `Waiting-Time ML (${baselineWait.modelName})`,
        'Live Staff Availability',
        'Branch Service Catalog',
      ];
      if (topBn) signalsUsed.push('Bottleneck Detection');

      const { priority, priorityScore, priorityRationale } = computePriorityFromSignals({
        staffGap: s.staffGap,
        utilizationPct: s.utilizationPct,
        predictedWaitMinutes: baselineWait.predictedWaitMinutes,
        footfallCategory: ff.evidence.trafficCategory,
        bottleneckZScore: topBn?.waitZScore,
      });

      const donorClause = nearestDonor
        ? ` Reallocate up to ${Math.min(addStaff, nearestDonor.surplusStaff)} staff from surplus branch ${nearestDonor.branchName} (${nearestDonor.surplusStaff} surplus staff, ${nearestDonor.utilizationPct}% projected utilization, ${nearestDonor.sampleDistanceKm} km sample distance)`
        : ` Assign ${addStaff} relief staff member(s) or stagger the ${staffEv.onBreakStaff} on-break / ${staffEv.offDutyStaff} off-duty shift(s)`;

      const peakWindowText = ff.evidence.peakHours.join(', ') || `${String(ff.peakHourInt).padStart(2, '0')}:00`;
      const benefitWaitText =
        waitDelta > 0
          ? `Counterfactual inference using trained ${baselineWait.modelName} projects ${targetService} waiting time decreasing from ${baselineWait.predictedWaitMinutes} min to ${counterfactualWait.predictedWaitMinutes} min (-${waitDelta} min)`
          : `Trained ${baselineWait.modelName} holds ${targetService} predicted wait at ${counterfactualWait.predictedWaitMinutes} min (vs ${baselineWait.predictedWaitMinutes} min baseline) while adding ${addedCounters} counter(s)`;

      newRecs.push({
        branch_id: s.branchId,
        branch_name: s.branchName,
        category: 'Staff Allocation',
        problem_title: `Staffing shortfall of ${s.staffGap} during ${peakWindowText} peak (${baselineWait.predictedWaitMinutes} min modeled wait)`,
        supporting_data: `${ff.evidence.modelName} forecasts ${ff.evidence.predictedDailyCustomers} customers on ${tomorrow} (${ff.evidence.trafficCategory}, peak ${ff.evidence.peakHourExpected}/hr at ${peakWindowText}, ${ff.evidence.scheduledAppointments} appointments). Live roster shows ${staffEv.availableStaff} Available, ${staffEv.busyStaff} Busy (${s.currentAvailableStaff} active vs ${s.recommendedStaff} recommended; ${s.utilizationPct}% utilization). ${baselineWait.modelName} predicts ${baselineWait.predictedWaitMinutes} min (${baselineWait.lowerBound}–${baselineWait.upperBound} min) wait for supported service ${targetService} (queue ${liveQueueLen}, ${liveCounters} active counters)${topBn ? `; bottleneck Z=${topBn.waitZScore} detected` : ''}.`,
        recommended_action: `${donorClause.trim()} to cover ${targetService} counters during ${peakWindowText} (${branch.operating_hours}), opening +${addedCounters} counter(s), pending authorized manager approval.`,
        expected_benefit: `${benefitWaitText}; peak staff utilization moves from ${s.utilizationPct}% to ~${projectedUtilPct}% across ${branch.available_services.length} branch services.`,
        priority,
        status: 'Pending',
        evidence: {
          targetDate: tomorrow,
          signalsUsed,
          priorityScore,
          priorityRationale,
          footfall: ff.evidence,
          waitingTime: {
            modelName: baselineWait.modelName,
            modelSource: baselineWait.modelProvenance.source,
            serviceCategory: targetService,
            baselinePredictedMinutes: baselineWait.predictedWaitMinutes,
            baselineRange: [baselineWait.lowerBound, baselineWait.upperBound],
            waitCategory: baselineWait.waitCategory,
            historicalAvgWait: baselineWait.historicalAvgWait,
            counterfactualLabel: `+${addStaff} staff, +${addedCounters} counter(s)`,
            counterfactualPredictedMinutes: counterfactualWait.predictedWaitMinutes,
            modeledWaitDeltaMinutes: waitDelta,
          },
          staffing: {
            ...staffEv,
            surplusDonorBranch: nearestDonor,
          },
          branchService: {
            operatingHours: branch.operating_hours,
            supportedServicesCount: branch.available_services.length,
            targetService,
            targetServiceSupported: branch.available_services.includes(targetService),
            currentQueueLength: liveQueueLen,
            activeCounters: liveCounters,
          },
          bottleneck: topBn
            ? {
                serviceCategory: topBn.serviceCategory,
                branchAvgWait: topBn.avgWaitTime,
                networkServiceAvgWait: topBn.networkServiceAvgWait,
                waitZScore: topBn.waitZScore,
                peakDelayHour: topBn.peakDelayHour,
                severity: topBn.severity,
              }
            : undefined,
        },
        created_at: nowIso,
        updated_at: nowIso,
      });

      newAlerts.push({
        branch_id: s.branchId,
        branch_name: s.branchName,
        title: `Staff Shortage Forecast at ${s.branchName} (${s.staffGap} gap)`,
        description: `${ff.evidence.modelName} predicts ${ff.evidence.predictedDailyCustomers} visits on ${tomorrow}; ${s.currentAvailableStaff} active staff vs ${s.recommendedStaff} recommended (${s.utilizationPct}% util) and ${baselineWait.predictedWaitMinutes} min predicted ${targetService} wait.`,
        category: 'Staff Shortage',
        priority,
        suggested_action: nearestDonor
          ? `Review reallocation from surplus branch ${nearestDonor.branchName} (${nearestDonor.surplusStaff} surplus staff).`
          : `Review shift schedule and add peak relief coverage during ${peakWindowText}.`,
        is_read: 0,
        created_at: nowIso,
      });
    } else if (s.status === 'Surplus') {
      // Connect surplus branch to nearest shortage branch if one exists
      const nearestShortage = shortageBranches
        .map((sh) => {
          const shBranch = branchMap.get(sh.branchId);
          const dist = shBranch
            ? calculateSampleDistanceKm(
                branch.latitude,
                branch.longitude,
                shBranch.latitude,
                shBranch.longitude
              )
            : 999;
          return { ...sh, sampleDistanceKm: dist };
        })
        .sort((a, b) => a.sampleDistanceKm - b.sampleDistanceKm)[0];

      const surplusCount = Math.abs(s.staffGap);
      const projectedUtilAfterRebalance = Math.min(
        100,
        Math.round(
          s.utilizationPct *
            (s.currentAvailableStaff / Math.max(1, s.currentAvailableStaff - Math.min(surplusCount, 2)))
        )
      );

      const { priority, priorityScore, priorityRationale } = computePriorityFromSignals({
        footfallCategory: ff.evidence.trafficCategory,
      });

      newRecs.push({
        branch_id: s.branchId,
        branch_name: s.branchName,
        category: 'Staff Utilization',
        problem_title: `Surplus capacity of ${surplusCount} staff (${s.utilizationPct}% projected utilization)`,
        supporting_data: `${ff.evidence.modelName} forecasts ${ff.evidence.predictedDailyCustomers} visits on ${tomorrow} (${ff.evidence.trafficCategory}, ${ff.evidence.scheduledAppointments} appointments). Live roster has ${staffEv.availableStaff} Available and ${staffEv.busyStaff} Busy (${s.currentAvailableStaff} active vs ${s.recommendedStaff} recommended across ${branch.available_services.length} services).`,
        recommended_action: nearestShortage
          ? `Approve temporary peak-window loan of ${Math.min(surplusCount, nearestShortage.staffGap)} cross-trained staff to nearby shortage branch ${nearestShortage.branchName} (${nearestShortage.staffGap} staff gap, ${nearestShortage.sampleDistanceKm} km sample distance), or assign back-office queue clearance.`
          : `Reassign up to ${surplusCount} available staff to back-office KYC/loan documentation processing or cross-training during non-peak hours (${branch.operating_hours}), pending manager approval.`,
        expected_benefit: `Raises ${s.branchName} labor utilization from ${s.utilizationPct}% toward ~${projectedUtilAfterRebalance}% while releasing ${surplusCount} staff capacity${nearestShortage ? ` to relieve ${nearestShortage.branchName}` : ''}.`,
        priority: nearestShortage ? 'Medium' : priority,
        status: 'Pending',
        evidence: {
          targetDate: tomorrow,
          signalsUsed: [
            `Footfall ML (${ff.evidence.modelName})`,
            'Live Staff Availability',
            'Branch Service Catalog',
          ],
          priorityScore: nearestShortage ? Math.max(32, priorityScore) : priorityScore,
          priorityRationale: nearestShortage
            ? `Medium network-rebalancing priority: ${surplusCount} surplus staff available while nearby ${nearestShortage.branchName} faces a ${nearestShortage.staffGap}-staff shortage.`
            : priorityRationale,
          footfall: ff.evidence,
          staffing: staffEv,
          branchService: {
            operatingHours: branch.operating_hours,
            supportedServicesCount: branch.available_services.length,
            targetServiceSupported: true,
            currentQueueLength: branch.current_queue_total ?? 0,
            activeCounters: Math.max(1, Math.min(staffEv.availableStaff + staffEv.busyStaff, branch.available_services.length)),
          },
        },
        created_at: nowIso,
        updated_at: nowIso,
      });
    }
  }

  // ---------- FAMILY 2: SERVICE BOTTLENECK MITIGATION (BOTTLENECK Z-SCORE + COUNTERFACTUAL WAIT ML) ----------
  for (const bn of bottlenecks.bottlenecks.slice(0, 6)) {
    const branch = branchMap.get(bn.branchId);
    if (!branch) continue;
    // Verify branch service information
    const supportsService = branch.available_services.includes(bn.serviceCategory);
    if (!supportsService) continue;

    const ff = getFootfallEvidence(bn.branchId);
    const staffEv = buildStaffEvidence(bn.branchId);
    const opt = staffOptMap.get(bn.branchId);
    const queue = queueByBranchService.get(`${bn.branchId}|${bn.serviceCategory}`);
    const liveQueueLen = queue?.current_queue_length ?? bn.currentQueueLength;
    const liveCounters = Math.max(1, queue?.active_counters ?? 2);
    const liveEmployees = Math.max(1, opt?.currentAvailableStaff ?? staffEv.availableStaff + staffEv.busyStaff);
    const peakDelayHourInt = parseHourFromLabel(bn.peakDelayHour, ff?.peakHourInt ?? 11);
    const arrivalRate = Math.max(1, Math.round(ff?.peakHourExpected ?? 6));

    // Actual baseline & counterfactual Waiting-Time ML runs for this specific bottlenecked service
    const baselineWait = predictWaitingTime(db, {
      branchId: bn.branchId,
      serviceCategory: bn.serviceCategory,
      currentQueueLength: liveQueueLen,
      availableEmployees: liveEmployees,
      activeCounters: liveCounters,
      expectedArrivalRate: arrivalRate,
      hour: peakDelayHourInt,
    });

    const counterfactualWait = predictWaitingTime(db, {
      branchId: bn.branchId,
      serviceCategory: bn.serviceCategory,
      currentQueueLength: Math.max(0, liveQueueLen - 2),
      availableEmployees: liveEmployees + 1,
      activeCounters: liveCounters + 1,
      expectedArrivalRate: arrivalRate,
      hour: peakDelayHourInt,
    });
    const waitDelta = Number(
      (baselineWait.predictedWaitMinutes - counterfactualWait.predictedWaitMinutes).toFixed(1)
    );

    // Check if redirection is also viable for this bottlenecked service
    const redir = computeRedirectionRecommendations(db, bn.branchId, bn.serviceCategory);
    const bestAlt = redir?.recommendedAlternatives[0];
    const altSavings = bestAlt
      ? Number((baselineWait.predictedWaitMinutes - bestAlt.predictedWaitMinutes).toFixed(1))
      : 0;

    const { priority, priorityScore, priorityRationale } = computePriorityFromSignals({
      staffGap: staffEv.staffGap > 0 ? staffEv.staffGap : undefined,
      utilizationPct: staffEv.utilizationPct,
      predictedWaitMinutes: baselineWait.predictedWaitMinutes,
      footfallCategory: ff?.evidence.trafficCategory,
      bottleneckZScore: bn.waitZScore,
    });

    const benefitDetail =
      waitDelta > 0
        ? `Counterfactual ${baselineWait.modelName} inference (+1 counter, +1 staff, -2 queued via triage) projects ${bn.serviceCategory} wait moving from ${baselineWait.predictedWaitMinutes} min to ${counterfactualWait.predictedWaitMinutes} min (-${waitDelta} min), closing the gap toward the ${bn.networkServiceAvgWait} min network benchmark.`
        : `Opening an auxiliary counter increases throughput capacity for ${bn.serviceCategory} (historical ${bn.avgWaitTime} min vs ${bn.networkServiceAvgWait} min network benchmark; trained ${baselineWait.modelName} projects ${counterfactualWait.predictedWaitMinutes} min wait under peak queue ${liveQueueLen}).`;

    newRecs.push({
      branch_id: bn.branchId,
      branch_name: bn.branchName,
      category: 'Service Bottleneck',
      problem_title: `${bn.serviceCategory} bottleneck at ${bn.peakDelayHour} (Z=${bn.waitZScore}, ${baselineWait.predictedWaitMinutes} min predicted wait)`,
      supporting_data: `Bottleneck detector flagged ${bn.serviceCategory} at ${bn.avgWaitTime} min historical wait vs ${bn.networkServiceAvgWait} min network mean (Z=${bn.waitZScore}, peak delay ${bn.peakDelayHour}). Live queue holds ${liveQueueLen} customers on ${liveCounters} counter(s) with ${staffEv.availableStaff} Available / ${staffEv.busyStaff} Busy staff. ${baselineWait.modelName} predicts ${baselineWait.predictedWaitMinutes} min (${baselineWait.lowerBound}–${baselineWait.upperBound} min)${ff ? `; ${ff.evidence.modelName} forecasts ${ff.evidence.predictedDailyCustomers} daily visits` : ''}.`,
      recommended_action: `Open +1 dedicated auxiliary counter for ${bn.serviceCategory} during ${bn.peakDelayHour} and pre-screen documentation in queue${bestAlt && altSavings >= 5 ? `; optionally advise walk-ins of nearby ${bestAlt.branchName} (${bestAlt.predictedWaitMinutes} min predicted wait, supports ${bn.serviceCategory})` : ''}, pending manager approval.`,
      expected_benefit: benefitDetail,
      priority,
      status: 'Pending',
      evidence: {
        targetDate: tomorrow,
        signalsUsed: [
          'Bottleneck Detection',
          `Waiting-Time ML (${baselineWait.modelName})`,
          ...(ff ? [`Footfall ML (${ff.evidence.modelName})`] : []),
          'Live Staff Availability',
          'Branch Service Catalog',
        ],
        priorityScore,
        priorityRationale,
        footfall: ff?.evidence,
        waitingTime: {
          modelName: baselineWait.modelName,
          modelSource: baselineWait.modelProvenance.source,
          serviceCategory: bn.serviceCategory,
          baselinePredictedMinutes: baselineWait.predictedWaitMinutes,
          baselineRange: [baselineWait.lowerBound, baselineWait.upperBound],
          waitCategory: baselineWait.waitCategory,
          historicalAvgWait: baselineWait.historicalAvgWait,
          counterfactualLabel: '+1 counter, +1 staff, pre-triage (-2 queue)',
          counterfactualPredictedMinutes: counterfactualWait.predictedWaitMinutes,
          modeledWaitDeltaMinutes: waitDelta,
        },
        staffing: staffEv,
        branchService: {
          operatingHours: branch.operating_hours,
          supportedServicesCount: branch.available_services.length,
          targetService: bn.serviceCategory,
          targetServiceSupported: true,
          currentQueueLength: liveQueueLen,
          activeCounters: liveCounters,
          alternativeBranch:
            bestAlt && altSavings >= 4
              ? {
                  branchId: bestAlt.branchId,
                  branchName: bestAlt.branchName,
                  sampleDistanceKm: bestAlt.sampleDistanceKm,
                  supportsTargetService: bestAlt.supportsService,
                  predictedWaitMinutes: bestAlt.predictedWaitMinutes,
                  availableStaff: bestAlt.availableStaff,
                  currentQueueLength: bestAlt.currentQueueLength,
                  waitSavingsMinutes: altSavings,
                }
              : undefined,
        },
        bottleneck: {
          serviceCategory: bn.serviceCategory,
          branchAvgWait: bn.avgWaitTime,
          networkServiceAvgWait: bn.networkServiceAvgWait,
          waitZScore: bn.waitZScore,
          peakDelayHour: bn.peakDelayHour,
          severity: bn.severity,
        },
      },
      created_at: nowIso,
      updated_at: nowIso,
    });

    if (priority === 'Critical' || priority === 'High') {
      newAlerts.push({
        branch_id: bn.branchId,
        branch_name: bn.branchName,
        title: `${bn.serviceCategory} Bottleneck at ${bn.branchName}`,
        description: `Historical wait ${bn.avgWaitTime} min (network ${bn.networkServiceAvgWait} min, Z=${bn.waitZScore}) and ${baselineWait.predictedWaitMinutes} min ML-predicted wait on ${liveCounters} active counter(s).`,
        category: 'Service Bottleneck',
        priority,
        suggested_action: `Inspect ${bn.serviceCategory} desk coverage around ${bn.peakDelayHour} and evaluate opening an auxiliary counter.`,
        is_read: 0,
        created_at: nowIso,
      });
    }
  }

  // ---------- FAMILY 3: SERVICE-VERIFIED CUSTOMER REDIRECTION (OVERLOADED BRANCHES) ----------
  for (const ob of branches) {
    const ff = getFootfallEvidence(ob.branch_id);
    const staffEv = buildStaffEvidence(ob.branch_id);
    const { service: targetService, queue } = pickPrimarySupportedService(ob);
    const redir = computeRedirectionRecommendations(db, ob.branch_id, targetService);
    if (!redir) continue;

    const topAlt = redir.recommendedAlternatives[0];
    if (!topAlt || !topAlt.supportsService) continue;

    const waitSavings = Number(
      (redir.sourceBranch.predictedWaitMinutes - topAlt.predictedWaitMinutes).toFixed(1)
    );
    const isCongested =
      ob.traffic_status === 'Critical' ||
      ob.traffic_status === 'High' ||
      ff?.evidence.trafficCategory === 'Critical' ||
      ff?.evidence.trafficCategory === 'High' ||
      redir.sourceBranch.predictedWaitMinutes >= 18;

    if (!isCongested || waitSavings < 4.0) continue;

    const topBn = bottleneckByBranchService.get(`${ob.branch_id}|${targetService}`) ?? null;
    const waitModelInfo = predictWaitingTime(db, {
      branchId: ob.branch_id,
      serviceCategory: targetService,
      currentQueueLength: redir.sourceBranch.currentQueueLength,
      availableEmployees: Math.max(1, redir.sourceBranch.availableStaff),
      activeCounters: Math.max(1, queue?.active_counters ?? 2),
      expectedArrivalRate: Math.max(1, Math.round(ff?.peakHourExpected ?? 6)),
      hour: ff?.peakHourInt ?? 11,
    });

    const { priority, priorityScore, priorityRationale } = computePriorityFromSignals({
      predictedWaitMinutes: redir.sourceBranch.predictedWaitMinutes,
      footfallCategory: ff?.evidence.trafficCategory,
      bottleneckZScore: topBn?.waitZScore,
      waitSavingsMinutes: waitSavings,
    });

    newRecs.push({
      branch_id: ob.branch_id,
      branch_name: ob.branch_name,
      category: 'Customer Redirection',
      problem_title: `Redirect ${targetService} overflow to ${topAlt.branchName} (-${waitSavings} min modeled wait)`,
      supporting_data: `${ob.branch_name} carries ${redir.sourceBranch.currentQueueLength} queued customers for ${targetService} with ${waitModelInfo.modelName} predicting ${redir.sourceBranch.predictedWaitMinutes} min wait (${staffEv.availableStaff} Available staff${ff ? `; ${ff.evidence.modelName} predicts ${ff.evidence.predictedDailyCustomers} daily visits` : ''}). Verified alternative ${topAlt.branchName} (${topAlt.sampleDistanceKm} km sample distance) explicitly supports ${targetService} with ${topAlt.currentQueueLength} queued, ${topAlt.availableStaff} active staff, and ${topAlt.predictedWaitMinutes} min predicted wait (${redir.excludedUnsupportedBranches} unsupported branches excluded).`,
      recommended_action: `Enable advisory customer redirection prompts for ${targetService} toward ${topAlt.branchName} during ${ff?.evidence.peakHours.join(', ') || 'peak hours'}, verifying customer preference before rerouting, pending manager approval.`,
      expected_benefit: `Trained ${waitModelInfo.modelName} outputs indicate a ${waitSavings} min waiting-time reduction (${redir.sourceBranch.predictedWaitMinutes} min → ${topAlt.predictedWaitMinutes} min) for redirected ${targetService} visitors while relieving congestion at ${ob.branch_name}.`,
      priority,
      status: 'Pending',
      evidence: {
        targetDate: tomorrow,
        signalsUsed: [
          `Waiting-Time ML (${waitModelInfo.modelName})`,
          ...(ff ? [`Footfall ML (${ff.evidence.modelName})`] : []),
          'Branch Service Verification',
          'Live Staff Availability',
          ...(topBn ? ['Bottleneck Detection'] : []),
        ],
        priorityScore,
        priorityRationale,
        footfall: ff?.evidence,
        waitingTime: {
          modelName: waitModelInfo.modelName,
          modelSource: waitModelInfo.modelProvenance.source,
          serviceCategory: targetService,
          baselinePredictedMinutes: redir.sourceBranch.predictedWaitMinutes,
          baselineRange: [waitModelInfo.lowerBound, waitModelInfo.upperBound],
          waitCategory: redir.sourceBranch.waitCategory,
          historicalAvgWait: waitModelInfo.historicalAvgWait,
          counterfactualLabel: `Redirect to ${topAlt.branchName}`,
          counterfactualPredictedMinutes: topAlt.predictedWaitMinutes,
          modeledWaitDeltaMinutes: waitSavings,
        },
        staffing: staffEv,
        branchService: {
          operatingHours: ob.operating_hours,
          supportedServicesCount: ob.available_services.length,
          targetService,
          targetServiceSupported: true,
          currentQueueLength: redir.sourceBranch.currentQueueLength,
          activeCounters: queue?.active_counters ?? 2,
          alternativeBranch: {
            branchId: topAlt.branchId,
            branchName: topAlt.branchName,
            sampleDistanceKm: topAlt.sampleDistanceKm,
            supportsTargetService: topAlt.supportsService,
            predictedWaitMinutes: topAlt.predictedWaitMinutes,
            availableStaff: topAlt.availableStaff,
            currentQueueLength: topAlt.currentQueueLength,
            waitSavingsMinutes: waitSavings,
          },
        },
        bottleneck: topBn
          ? {
              serviceCategory: topBn.serviceCategory,
              branchAvgWait: topBn.avgWaitTime,
              networkServiceAvgWait: topBn.networkServiceAvgWait,
              waitZScore: topBn.waitZScore,
              peakDelayHour: topBn.peakDelayHour,
              severity: topBn.severity,
            }
          : undefined,
      },
      created_at: nowIso,
      updated_at: nowIso,
    });

    if (priority === 'Critical' || priority === 'High') {
      newAlerts.push({
        branch_id: ob.branch_id,
        branch_name: ob.branch_name,
        title: `Congestion & Redirection Advisory: ${ob.branch_name}`,
        description: `${targetService} predicted wait is ${redir.sourceBranch.predictedWaitMinutes} min (${redir.sourceBranch.currentQueueLength} queued) vs ${topAlt.predictedWaitMinutes} min at nearby ${topAlt.branchName}.`,
        category: 'High Workload',
        priority,
        suggested_action: `Review Customer Redirection toward ${topAlt.branchName} (${topAlt.sampleDistanceKm} km sample distance) for ${targetService}.`,
        is_read: 0,
        created_at: nowIso,
      });
    }
  }

  // ---------- FAMILY 4: PEAK DEMAND PREPARATION (HIGH FOOTFALL ON BALANCED BRANCHES) ----------
  for (const s of staffOpt.branches) {
    if (s.status !== 'Balanced') continue;
    const branch = branchMap.get(s.branchId);
    const ff = getFootfallEvidence(s.branchId);
    if (!branch || !ff) continue;
    if (ff.evidence.trafficCategory !== 'High' && ff.evidence.trafficCategory !== 'Critical') continue;

    const staffEv = buildStaffEvidence(s.branchId);
    const { service: targetService, queue } = pickPrimarySupportedService(branch);
    const liveQueueLen = queue?.current_queue_length ?? 4;
    const liveCounters = Math.max(1, queue?.active_counters ?? 2);
    const peakWindowText = ff.evidence.peakHours.join(', ') || `${String(ff.peakHourInt).padStart(2, '0')}:00`;

    const baselineWait = predictWaitingTime(db, {
      branchId: s.branchId,
      serviceCategory: targetService,
      currentQueueLength: liveQueueLen,
      availableEmployees: Math.max(1, s.currentAvailableStaff),
      activeCounters: liveCounters,
      expectedArrivalRate: Math.max(1, Math.round(ff.peakHourExpected)),
      hour: ff.peakHourInt,
    });

    const staggeredWait = predictWaitingTime(db, {
      branchId: s.branchId,
      serviceCategory: targetService,
      currentQueueLength: liveQueueLen,
      availableEmployees: Math.max(1, s.currentAvailableStaff + Math.min(1, staffEv.onBreakStaff)),
      activeCounters: liveCounters + 1,
      expectedArrivalRate: Math.max(1, Math.round(ff.peakHourExpected)),
      hour: ff.peakHourInt,
    });
    const waitDelta = Number(
      (baselineWait.predictedWaitMinutes - staggeredWait.predictedWaitMinutes).toFixed(1)
    );

    const { priority, priorityScore, priorityRationale } = computePriorityFromSignals({
      utilizationPct: s.utilizationPct,
      predictedWaitMinutes: baselineWait.predictedWaitMinutes,
      footfallCategory: ff.evidence.trafficCategory,
    });

    newRecs.push({
      branch_id: s.branchId,
      branch_name: s.branchName,
      category: 'Peak Demand Preparation',
      problem_title: `${ff.evidence.trafficCategory} footfall forecast (${ff.evidence.predictedDailyCustomers} visits) with peak at ${peakWindowText}`,
      supporting_data: `${ff.evidence.modelName} projects ${ff.evidence.predictedDailyCustomers} daily visits on ${tomorrow} (peak ${ff.evidence.peakHourExpected}/hr, 90% interval ${ff.evidence.peakHourRange[0]}–${ff.evidence.peakHourRange[1]}/hr, ${ff.evidence.scheduledAppointments} scheduled appointments). Roster is balanced (${s.currentAvailableStaff}/${s.recommendedStaff} staff, ${s.utilizationPct}% util; ${staffEv.onBreakStaff} currently On Break). ${baselineWait.modelName} predicts ${baselineWait.predictedWaitMinutes} min peak wait for ${targetService}.`,
      recommended_action: `Stagger staff breaks outside ${peakWindowText} and keep +1 counter pre-staged for ${targetService} ahead of the ${ff.evidence.scheduledAppointments} scheduled appointments (${branch.operating_hours}), pending manager approval.`,
      expected_benefit:
        waitDelta > 0
          ? `Counterfactual ${baselineWait.modelName} run projects ${targetService} peak wait moving from ${baselineWait.predictedWaitMinutes} min to ${staggeredWait.predictedWaitMinutes} min (-${waitDelta} min) without requiring cross-branch headcount.`
          : `Maintains full counter availability across ${branch.available_services.length} services during ${peakWindowText} (trained ${baselineWait.modelName} projects ${staggeredWait.predictedWaitMinutes} min wait under peak arrival rate ${Math.round(ff.peakHourExpected)}/hr).`,
      priority,
      status: 'Pending',
      evidence: {
        targetDate: tomorrow,
        signalsUsed: [
          `Footfall ML (${ff.evidence.modelName})`,
          `Waiting-Time ML (${baselineWait.modelName})`,
          'Live Staff Availability',
          'Branch Service Catalog',
        ],
        priorityScore,
        priorityRationale,
        footfall: ff.evidence,
        waitingTime: {
          modelName: baselineWait.modelName,
          modelSource: baselineWait.modelProvenance.source,
          serviceCategory: targetService,
          baselinePredictedMinutes: baselineWait.predictedWaitMinutes,
          baselineRange: [baselineWait.lowerBound, baselineWait.upperBound],
          waitCategory: baselineWait.waitCategory,
          historicalAvgWait: baselineWait.historicalAvgWait,
          counterfactualLabel: 'Staggered breaks (+1 active counter at peak)',
          counterfactualPredictedMinutes: staggeredWait.predictedWaitMinutes,
          modeledWaitDeltaMinutes: waitDelta,
        },
        staffing: staffEv,
        branchService: {
          operatingHours: branch.operating_hours,
          supportedServicesCount: branch.available_services.length,
          targetService,
          targetServiceSupported: true,
          currentQueueLength: liveQueueLen,
          activeCounters: liveCounters,
        },
      },
      created_at: nowIso,
      updated_at: nowIso,
    });
  }

  // ---------- FAMILY 5: CUSTOMER EXPERIENCE (FEEDBACK CORROBORATED WITH LIVE WAIT & BOTTLENECKS) ----------
  for (const nf of negFeedback.slice(0, 4)) {
    const branch = branchMap.get(nf.branch_id);
    if (!branch) continue;
    const ff = getFootfallEvidence(nf.branch_id);
    const staffEv = buildStaffEvidence(nf.branch_id);
    const opt = staffOptMap.get(nf.branch_id);
    const queue = queueByBranchService.get(`${nf.branch_id}|${nf.service_category}`);
    const bn = bottleneckByBranchService.get(`${nf.branch_id}|${nf.service_category}`) ?? null;
    const negPct = Math.round((nf.neg_fb / Math.max(1, nf.total_fb)) * 100);

    const liveWait = predictWaitingTime(db, {
      branchId: nf.branch_id,
      serviceCategory: nf.service_category,
      currentQueueLength: queue?.current_queue_length ?? 4,
      availableEmployees: Math.max(1, opt?.currentAvailableStaff ?? staffEv.availableStaff + staffEv.busyStaff),
      activeCounters: Math.max(1, queue?.active_counters ?? 2),
      expectedArrivalRate: Math.max(1, Math.round(ff?.peakHourExpected ?? 5)),
      hour: ff?.peakHourInt ?? 11,
    });

    const { priority, priorityScore, priorityRationale } = computePriorityFromSignals({
      predictedWaitMinutes: liveWait.predictedWaitMinutes,
      bottleneckZScore: bn?.waitZScore,
      negativeFeedbackPct: negPct,
      avgSatisfactionScore: nf.avg_score,
    });

    newRecs.push({
      branch_id: nf.branch_id,
      branch_name: nf.branch_name,
      category: 'Customer Experience',
      problem_title: `${nf.service_category} negative sentiment cluster (${negPct}% negative, ${nf.avg_score}/5 avg)`,
      supporting_data: `${nf.neg_fb} of ${nf.total_fb} logged reviews (${negPct}%) for ${nf.service_category} are Negative (avg ${nf.avg_score}/5). Corroborating operational metrics: ${liveWait.modelName} predicts ${liveWait.predictedWaitMinutes} min wait (queue ${queue?.current_queue_length ?? 0}, ${queue?.active_counters ?? 2} counters, ${staffEv.availableStaff} Available staff)${bn ? `, and bottleneck Z=${bn.waitZScore} peaks at ${bn.peakDelayHour}` : ''}.`,
      recommended_action: `Audit ${nf.service_category} counter workflow and proactive queue-time updates at ${nf.branch_name}${bn ? ` focusing on ${bn.peakDelayHour}` : ''}, verifying specialist coverage across its ${branch.available_services.length} offered services, pending manager approval.`,
      expected_benefit: `Directly targets the operational friction behind ${nf.neg_fb} negative ${nf.service_category} reviews while monitoring ${liveWait.predictedWaitMinutes} min modeled wait times against historical ${liveWait.historicalAvgWait} min baseline.`,
      priority,
      status: 'Pending',
      evidence: {
        targetDate: tomorrow,
        signalsUsed: [
          'Customer Feedback NLP',
          `Waiting-Time ML (${liveWait.modelName})`,
          ...(ff ? [`Footfall ML (${ff.evidence.modelName})`] : []),
          'Live Staff Availability',
          ...(bn ? ['Bottleneck Detection'] : []),
        ],
        priorityScore,
        priorityRationale,
        footfall: ff?.evidence,
        waitingTime: {
          modelName: liveWait.modelName,
          modelSource: liveWait.modelProvenance.source,
          serviceCategory: nf.service_category,
          baselinePredictedMinutes: liveWait.predictedWaitMinutes,
          baselineRange: [liveWait.lowerBound, liveWait.upperBound],
          waitCategory: liveWait.waitCategory,
          historicalAvgWait: liveWait.historicalAvgWait,
        },
        staffing: staffEv,
        branchService: {
          operatingHours: branch.operating_hours,
          supportedServicesCount: branch.available_services.length,
          targetService: nf.service_category,
          targetServiceSupported: branch.available_services.includes(nf.service_category),
          currentQueueLength: queue?.current_queue_length ?? 0,
          activeCounters: queue?.active_counters ?? 2,
        },
        bottleneck: bn
          ? {
              serviceCategory: bn.serviceCategory,
              branchAvgWait: bn.avgWaitTime,
              networkServiceAvgWait: bn.networkServiceAvgWait,
              waitZScore: bn.waitZScore,
              peakDelayHour: bn.peakDelayHour,
              severity: bn.severity,
            }
          : undefined,
        feedback: {
          totalReviews: nf.total_fb,
          negativeReviews: nf.neg_fb,
          negativePct: negPct,
          avgScore: nf.avg_score,
        },
      },
      created_at: nowIso,
      updated_at: nowIso,
    });

    newAlerts.push({
      branch_id: nf.branch_id,
      branch_name: nf.branch_name,
      title: `Negative Feedback Spike: ${nf.service_category}`,
      description: `${nf.neg_fb}/${nf.total_fb} negative reviews (${nf.avg_score}/5) corroborated by ${liveWait.predictedWaitMinutes} min predicted wait.`,
      category: 'Customer Feedback',
      priority,
      suggested_action: `Inspect customer feedback logs and ${nf.service_category} desk throughput at ${nf.branch_name}.`,
      is_read: 0,
      created_at: nowIso,
    });
  }

  // Sort generated recommendations by transparent composite priority score descending
  newRecs.sort((a, b) => b.evidence.priorityScore - a.evidence.priorityScore);

  // Replace pending auto-generated recommendations while preserving Approved/Completed/Rejected records
  // and avoiding duplicate Pending rows for already-Approved branch/category/title items.
  db.exec('BEGIN TRANSACTION;');
  try {
    const decidedRows = db
      .prepare(`
        SELECT branch_id, category, problem_title
        FROM recommendations
        WHERE status IN ('Approved', 'Completed')
      `)
      .all() as Array<{ branch_id: string; category: string; problem_title: string }>;
    const existingApprovedKeys = new Set(
      decidedRows.map((r) => `${r.branch_id}|${r.category}|${r.problem_title}`)
    );

    db.prepare(`DELETE FROM recommendations WHERE status = 'Pending'`).run();
    const insertRec = db.prepare(`
      INSERT INTO recommendations (
        recommendation_id, branch_id, branch_name, category, problem_title,
        supporting_data, recommended_action, expected_benefit, priority, status,
        evidence_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const tsSuffix = Date.now().toString().slice(-5);
    let insertedCount = 0;
    newRecs.forEach((r) => {
      const dedupeKey = `${r.branch_id}|${r.category}|${r.problem_title}`;
      if (existingApprovedKeys.has(dedupeKey)) return;
      insertedCount += 1;
      insertRec.run(
        `REC-${tsSuffix}-${String(insertedCount).padStart(3, '0')}`,
        r.branch_id,
        r.branch_name,
        r.category,
        r.problem_title,
        r.supporting_data,
        r.recommended_action,
        r.expected_benefit,
        r.priority,
        r.status,
        JSON.stringify(r.evidence),
        r.created_at,
        r.updated_at
      );
    });

    db.prepare(`DELETE FROM alerts WHERE is_read = 0`).run();
    const insertAlert = db.prepare(`
      INSERT INTO alerts (
        alert_id, branch_id, branch_name, title, description,
        category, priority, suggested_action, is_read, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    newAlerts.forEach((a, idx) => {
      insertAlert.run(
        `ALT-${tsSuffix}-${String(idx + 1).padStart(3, '0')}`,
        a.branch_id,
        a.branch_name,
        a.title,
        a.description,
        a.category,
        a.priority,
        a.suggested_action,
        a.is_read,
        a.created_at
      );
    });

    db.exec('COMMIT;');
    return {
      recommendationsCount: insertedCount,
      alertsCount: newAlerts.length,
    };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

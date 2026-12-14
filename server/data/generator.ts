import type { DatabaseSync } from 'node:sqlite';
import { clearOperationalData } from '../db/database.ts';
import { SERVICE_CATEGORIES } from '../../src/types/banking.ts';
import type {
  SentimentLabel,
  ServiceCategory,
  StaffAvailability,
} from '../../src/types/banking.ts';

export interface ServiceProfileEntry {
  avgDuration: number;
  stdDuration: number;
  weight: number;
  complexity: number;
}

export const SERVICE_PROFILE: Record<ServiceCategory, ServiceProfileEntry> = {
  'Cash deposit': { avgDuration: 5.5, stdDuration: 1.8, weight: 0.22, complexity: 0.8 },
  'Cash withdrawal': { avgDuration: 5.0, stdDuration: 1.6, weight: 0.2, complexity: 0.8 },
  'Account opening': { avgDuration: 22.0, stdDuration: 5.0, weight: 0.1, complexity: 1.65 },
  'Loan enquiry': { avgDuration: 16.5, stdDuration: 4.0, weight: 0.08, complexity: 1.35 },
  'Loan processing': { avgDuration: 30.0, stdDuration: 6.5, weight: 0.06, complexity: 2.1 },
  'KYC updates': { avgDuration: 13.5, stdDuration: 3.5, weight: 0.12, complexity: 1.3 },
  'Fund transfers': { avgDuration: 7.5, stdDuration: 2.2, weight: 0.1, complexity: 0.95 },
  'Customer support': { avgDuration: 11.0, stdDuration: 3.2, weight: 0.07, complexity: 1.15 },
  'Cheque-related services': { avgDuration: 14.0, stdDuration: 3.8, weight: 0.05, complexity: 1.4 },
};

interface BranchSpec {
  id: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  totalStaff: number;
  trafficFactor: number;
  bottleneckService: ServiceCategory | null;
  understaffedBias: number;
  omittedServices: ServiceCategory[];
}

const BRANCH_SPECS: BranchSpec[] = [
  {
    id: 'BR-001',
    name: 'Central Financial Plaza',
    city: 'Metro Core',
    address: '100 Meridian Ave, Suite 100',
    lat: 40.7128,
    lng: -74.006,
    totalStaff: 11,
    trafficFactor: 1.55,
    bottleneckService: 'Loan processing',
    understaffedBias: 1.35,
    omittedServices: [],
  },
  {
    id: 'BR-002',
    name: 'Midtown Commerce Center',
    city: 'Metro Core',
    address: '450 Lexington Blvd',
    lat: 40.7549,
    lng: -73.984,
    totalStaff: 10,
    trafficFactor: 1.42,
    bottleneckService: 'Account opening',
    understaffedBias: 1.25,
    omittedServices: [],
  },
  {
    id: 'BR-003',
    name: 'Harborview Exchange',
    city: 'Metro Core',
    address: '88 Pierfront Way',
    lat: 40.7033,
    lng: -74.017,
    totalStaff: 10,
    trafficFactor: 0.85,
    bottleneckService: null,
    understaffedBias: 1.0,
    omittedServices: ['Loan processing'],
  },
  {
    id: 'BR-004',
    name: 'Westgate Retail Hub',
    city: 'West District',
    address: '712 Westgate Pkwy',
    lat: 40.7412,
    lng: -74.032,
    totalStaff: 8,
    trafficFactor: 1.28,
    bottleneckService: 'KYC updates',
    understaffedBias: 1.22,
    omittedServices: ['Loan processing'],
  },
  {
    id: 'BR-005',
    name: 'Tech Park Innovation Branch',
    city: 'North Innovation Zone',
    address: '1200 Innovation Dr',
    lat: 40.7831,
    lng: -73.9712,
    totalStaff: 8,
    trafficFactor: 0.72,
    bottleneckService: null,
    understaffedBias: 1.0,
    omittedServices: ['Cheque-related services'],
  },
  {
    id: 'BR-006',
    name: 'Eastside Community Branch',
    city: 'East District',
    address: '305 Eastside Commons',
    lat: 40.7282,
    lng: -73.954,
    totalStaff: 9,
    trafficFactor: 1.15,
    bottleneckService: 'Cheque-related services',
    understaffedBias: 1.05,
    omittedServices: [],
  },
  {
    id: 'BR-007',
    name: 'Northpoint Corporate Center',
    city: 'North Innovation Zone',
    address: '900 Northpoint Tower',
    lat: 40.7955,
    lng: -73.962,
    totalStaff: 11,
    trafficFactor: 0.94,
    bottleneckService: null,
    understaffedBias: 1.0,
    omittedServices: [],
  },
  {
    id: 'BR-008',
    name: 'Southbank Meridian',
    city: 'South District',
    address: '215 Southbank Promenade',
    lat: 40.6892,
    lng: -73.991,
    totalStaff: 8,
    trafficFactor: 1.32,
    bottleneckService: 'Account opening',
    understaffedBias: 1.18,
    omittedServices: ['Loan processing'],
  },
  {
    id: 'BR-009',
    name: 'Airport Concourse Branch',
    city: 'East District',
    address: 'Terminal 4 Concourse B',
    lat: 40.6413,
    lng: -73.7781,
    totalStaff: 7,
    trafficFactor: 0.78,
    bottleneckService: null,
    understaffedBias: 1.0,
    omittedServices: ['Loan processing', 'Loan enquiry'],
  },
  {
    id: 'BR-010',
    name: 'Riverfront Heritage',
    city: 'South District',
    address: '62 Riverfront Plaza',
    lat: 40.696,
    lng: -73.978,
    totalStaff: 10,
    trafficFactor: 0.88,
    bottleneckService: null,
    understaffedBias: 1.0,
    omittedServices: [],
  },
  {
    id: 'BR-011',
    name: 'Oakridge Suburban',
    city: 'West District',
    address: '540 Oakridge Rd',
    lat: 40.758,
    lng: -74.055,
    totalStaff: 9,
    trafficFactor: 0.68,
    bottleneckService: null,
    understaffedBias: 1.0,
    omittedServices: ['Loan processing'],
  },
  {
    id: 'BR-012',
    name: 'University District Branch',
    city: 'North Innovation Zone',
    address: '18 Campus Square',
    lat: 40.8075,
    lng: -73.9626,
    totalStaff: 8,
    trafficFactor: 1.08,
    bottleneckService: 'Loan enquiry',
    understaffedBias: 1.05,
    omittedServices: ['Loan processing'],
  },
];

const HOUR_MULTIPLIERS: Record<number, number> = {
  9: 0.78,
  10: 1.08,
  11: 1.34,
  12: 1.42,
  13: 1.24,
  14: 1.02,
  15: 1.14,
  16: 0.86,
};

const DOW_MULTIPLIERS: Record<number, number> = {
  0: 0.35,
  1: 1.24,
  2: 0.96,
  3: 1.02,
  4: 1.05,
  5: 1.28,
  6: 0.74,
};

const FEEDBACK_TEMPLATES: Array<{
  sentiment: SentimentLabel;
  text: string;
  topics: string[];
  scoreRange: [number, number];
}> = [
  {
    sentiment: 'Positive',
    text: 'Quick turnaround at the counter and very polite staff who explained every step clearly.',
    topics: ['Waiting time', 'Staff behavior'],
    scoreRange: [4, 5],
  },
  {
    sentiment: 'Positive',
    text: 'Smooth and efficient service, clean lobby with organized signage and minimal wait.',
    topics: ['Service quality', 'Branch facilities'],
    scoreRange: [4, 5],
  },
  {
    sentiment: 'Positive',
    text: 'Helpful officer resolved my enquiry rapidly and accurately without unnecessary paperwork.',
    topics: ['Staff behavior', 'Service quality'],
    scoreRange: [5, 5],
  },
  {
    sentiment: 'Positive',
    text: 'Fast digital kiosk transfer and courteous teller support made the visit effortless.',
    topics: ['Digital banking', 'Staff behavior'],
    scoreRange: [4, 5],
  },
  {
    sentiment: 'Neutral',
    text: 'Service was accurate and staff were courteous, though the midday queue took around 15 minutes.',
    topics: ['Waiting time', 'Service quality'],
    scoreRange: [3, 4],
  },
  {
    sentiment: 'Neutral',
    text: 'Standard counter process. Lobby seating was adequate and my request was completed.',
    topics: ['Branch facilities', 'Service quality'],
    scoreRange: [3, 3],
  },
  {
    sentiment: 'Neutral',
    text: 'Completed my KYC update at the desk; paperwork was clear enough once my turn arrived.',
    topics: ['Service quality'],
    scoreRange: [3, 4],
  },
  {
    sentiment: 'Negative',
    text: 'Waited too long in a slow moving line during lunch rush; counters appeared understaffed.',
    topics: ['Waiting time', 'Service quality'],
    scoreRange: [1, 2],
  },
  {
    sentiment: 'Negative',
    text: 'Severe bottleneck at loan processing with long delays and crowded lobby seating.',
    topics: ['Waiting time', 'Loan processing', 'Branch facilities'],
    scoreRange: [1, 2],
  },
  {
    sentiment: 'Negative',
    text: 'Frustrating delay for a simple enquiry; staff seemed overwhelmed and rushed through details.',
    topics: ['Waiting time', 'Staff behavior'],
    scoreRange: [1, 2],
  },
  {
    sentiment: 'Negative',
    text: 'Unclear documentation checklist caused extra waiting and repeated trips to the counter.',
    topics: ['Service quality', 'Loan processing'],
    scoreRange: [1, 2],
  },
];

function createRng(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = (mean = 0, std = 1) => {
    const u1 = Math.max(1e-7, next());
    const u2 = next();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    return mean + z * std;
  };
  const poisson = (lambda: number) => {
    const l = Math.exp(-lambda);
    let k = 0;
    let p = 1;
    do {
      k++;
      p *= next();
    } while (p > l && k < 120);
    return k - 1;
  };
  return { next, normal, poisson };
}

function formatIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function generateSyntheticDataset(
  db: DatabaseSync,
  options: { seed?: number; daysBack?: number } = {}
): {
  seed: number;
  daysBack: number;
  branchesCreated: number;
  visitsCreated: number;
  staffCreated: number;
  appointmentsCreated: number;
  feedbackCreated: number;
  queuesCreated: number;
} {
  const seed = options.seed ?? 20261214;
  const daysBack = options.daysBack ?? 45;
  const rng = createRng(seed);
  const now = new Date();
  const nowIso = now.toISOString();

  clearOperationalData(db);

  const insertBranch = db.prepare(`
    INSERT INTO branches (
      branch_id, branch_name, city, address, latitude, longitude,
      available_services, total_staff, operating_hours, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertStaff = db.prepare(`
    INSERT INTO staff (
      employee_id, branch_id, staff_role, assigned_service,
      shift_start, shift_end, availability_status, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertVisit = db.prepare(`
    INSERT INTO customer_visits (
      visit_id, branch_id, visit_date, arrival_time, arrival_hour,
      day_of_week, is_weekend, is_holiday, service_category,
      token_number, waiting_time, service_duration, service_status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertAppt = db.prepare(`
    INSERT INTO appointments (
      appointment_id, branch_id, appointment_date, appointment_time,
      service_category, appointment_status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const insertQueue = db.prepare(`
    INSERT INTO queue_records (
      queue_id, branch_id, service_category, current_queue_length,
      active_counters, available_staff, timestamp
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const insertFeedback = db.prepare(`
    INSERT INTO customer_feedback (
      feedback_id, branch_id, feedback_date, service_category,
      feedback_text, sentiment_label, sentiment_confidence,
      detected_topics, satisfaction_score, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  let staffSeq = 1;
  let visitSeq = 1;
  let apptSeq = 1;
  let queueSeq = 1;
  let feedbackSeq = 1;

  const branchServicesMap = new Map<string, ServiceCategory[]>();

  db.exec('BEGIN');
  try {
    // 1. Branches & Staff
    for (const spec of BRANCH_SPECS) {
      const supported = SERVICE_CATEGORIES.filter((s) => !spec.omittedServices.includes(s));
      branchServicesMap.set(spec.id, supported);

      insertBranch.run(
        spec.id,
        spec.name,
        spec.city,
        spec.address,
        spec.lat,
        spec.lng,
        JSON.stringify(supported),
        spec.totalStaff,
        '09:00 - 17:00',
        nowIso
      );

      for (let i = 0; i < spec.totalStaff; i++) {
        const svc = supported[i % supported.length];
        const role =
          i === 0
            ? 'Branch Supervisor'
            : svc === 'Loan processing' || svc === 'Loan enquiry'
            ? 'Loan Officer'
            : svc === 'Account opening' || svc === 'KYC updates'
            ? 'Relationship Associate'
            : 'Service Teller';

        const r = rng.next();
        let status: StaffAvailability = 'Available';
        if (spec.understaffedBias > 1.15) {
          status = r < 0.35 ? 'Available' : r < 0.72 ? 'Busy' : r < 0.86 ? 'On Break' : 'Off Duty';
        } else {
          status = r < 0.56 ? 'Available' : r < 0.8 ? 'Busy' : r < 0.9 ? 'On Break' : 'Off Duty';
        }

        insertStaff.run(
          `EMP-${String(staffSeq++).padStart(4, '0')}`,
          spec.id,
          role,
          svc,
          i % 2 === 0 ? '09:00' : '09:30',
          i % 2 === 0 ? '17:00' : '17:30',
          status,
          nowIso
        );
      }

      // Live queue snapshot for each supported service
      for (const svc of supported) {
        const isBottleneck = spec.bottleneckService === svc;
        const baseQ = isBottleneck
          ? Math.round(8 + spec.trafficFactor * 7 + rng.next() * 5)
          : Math.max(0, Math.round(spec.trafficFactor * 4 + rng.normal(0, 2)));
        const counters = Math.max(1, Math.min(4, Math.round(spec.totalStaff * 0.25)));
        const availStaff = Math.max(1, Math.min(counters + 1, Math.round(spec.totalStaff * 0.3)));

        insertQueue.run(
          `QUE-${String(queueSeq++).padStart(5, '0')}`,
          spec.id,
          svc,
          baseQ,
          counters,
          availStaff,
          nowIso
        );
      }
    }

    // 2. Historical Visits & Appointments
    for (let offset = daysBack; offset >= 1; offset--) {
      const curDate = new Date(now);
      curDate.setDate(now.getDate() - offset);
      const dow = curDate.getDay();
      if (dow === 0) continue; // Closed Sundays

      const isWeekend = dow === 6 ? 1 : 0;
      const isHoliday = curDate.getDate() === 15 && (curDate.getMonth() + 1) % 2 === 1 ? 1 : 0;
      const isMonthEnd = curDate.getDate() >= 27 || curDate.getDate() <= 2 ? 1 : 0;
      const hours = isWeekend ? [9, 10, 11, 12, 13] : [9, 10, 11, 12, 13, 14, 15, 16];
      const isoDate = formatIsoDate(curDate);

      for (const spec of BRANCH_SPECS) {
        const supported = branchServicesMap.get(spec.id) ?? SERVICE_CATEGORIES;
        const weights = supported.map((s) => SERVICE_PROFILE[s].weight);
        const totalW = weights.reduce((a, b) => a + b, 0);

        const pickService = (): ServiceCategory => {
          let target = rng.next() * totalW;
          for (let i = 0; i < supported.length; i++) {
            target -= weights[i];
            if (target <= 0) return supported[i];
          }
          return supported[0];
        };

        for (const hour of hours) {
          const lam =
            5.2 *
            spec.trafficFactor *
            (HOUR_MULTIPLIERS[hour] ?? 1.0) *
            (DOW_MULTIPLIERS[dow] ?? 1.0) *
            (isMonthEnd ? 1.18 : 1.0) *
            (isHoliday ? 0.72 : 1.0);
          const arrivals = Math.max(1, rng.poisson(Math.max(0.8, lam)));

          const shiftRatio = hour === 12 || hour === 13 ? 0.54 : 0.66;
          const availableStaff = Math.max(2, Math.round(spec.totalStaff * shiftRatio));
          const activeCounters = Math.max(2, Math.min(availableStaff, Math.round(spec.totalStaff * 0.58)));
          const queueLen = Math.max(1, Math.round(arrivals * 0.72 + rng.normal(0, 0.8)));

          // Appointments (~20% of arrivals)
          const apptCount = Math.max(0, Math.round(arrivals * 0.2));
          for (let a = 0; a < apptCount; a++) {
            const minute = Math.floor(rng.next() * 4) * 15;
            insertAppt.run(
              `APT-${String(apptSeq++).padStart(6, '0')}`,
              spec.id,
              isoDate,
              `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
              pickService(),
              'Completed',
              nowIso
            );
          }

          for (let v = 0; v < arrivals; v++) {
            const svc = pickService();
            const prof = SERVICE_PROFILE[svc];
            const serviceDuration = Math.min(
              55,
              Math.max(2.5, Number((prof.avgDuration + rng.normal(0, prof.stdDuration)).toFixed(1)))
            );
            const bottleneckBoost = svc === spec.bottleneckService ? 1.42 : 1.0;
            const queuePressure = (queueLen / Math.max(1, activeCounters)) * (prof.avgDuration * 0.42);
            const baseWait =
              (2.8 + queuePressure * 1.15 + (arrivals / Math.max(1, availableStaff)) * 2.4) *
              prof.complexity *
              spec.understaffedBias *
              bottleneckBoost;
            const waitingTime = Math.min(
              78,
              Math.max(1.5, Number((baseWait + rng.normal(0, 2.2)).toFixed(1)))
            );
            const minute = Math.floor(rng.next() * 60);

            insertVisit.run(
              `VIS-${String(visitSeq++).padStart(6, '0')}`,
              spec.id,
              isoDate,
              `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
              hour,
              dow,
              isWeekend,
              isHoliday,
              svc,
              `T-${String((visitSeq % 899) + 100)}`,
              waitingTime,
              serviceDuration,
              'Completed'
            );
          }
        }
      }
    }

    // 3. Upcoming Scheduled Appointments (next 3 days)
    for (let future = 1; future <= 3; future++) {
      const fDate = new Date(now);
      fDate.setDate(now.getDate() + future);
      if (fDate.getDay() === 0) continue;
      const isoFuture = formatIsoDate(fDate);
      for (const spec of BRANCH_SPECS) {
        const supported = branchServicesMap.get(spec.id) ?? SERVICE_CATEGORIES;
        const count = Math.round(4 + spec.trafficFactor * 4);
        for (let k = 0; k < count; k++) {
          const hour = 9 + Math.floor(rng.next() * 7);
          const min = Math.floor(rng.next() * 4) * 15;
          const svc = supported[Math.floor(rng.next() * supported.length)];
          insertAppt.run(
            `APT-${String(apptSeq++).padStart(6, '0')}`,
            spec.id,
            isoFuture,
            `${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}`,
            svc,
            'Scheduled',
            nowIso
          );
        }
      }
    }

    // 4. Customer Feedback (~240 entries across 12 branches)
    for (let i = 0; i < 240; i++) {
      const spec = BRANCH_SPECS[i % BRANCH_SPECS.length];
      const supported = branchServicesMap.get(spec.id) ?? SERVICE_CATEGORIES;
      const svc = spec.bottleneckService && rng.next() < 0.35
        ? spec.bottleneckService
        : supported[Math.floor(rng.next() * supported.length)];

      const negBias = spec.understaffedBias > 1.15 ? 0.42 : 0.22;
      const roll = rng.next();
      const targetSentiment: SentimentLabel =
        roll < negBias ? 'Negative' : roll < negBias + 0.26 ? 'Neutral' : 'Positive';

      const candidates = FEEDBACK_TEMPLATES.filter((t) => t.sentiment === targetSentiment);
      const tpl = candidates[Math.floor(rng.next() * candidates.length)];

      const daysAgo = 1 + Math.floor(rng.next() * Math.min(30, daysBack));
      const fDate = new Date(now);
      fDate.setDate(now.getDate() - daysAgo);
      const score =
        tpl.scoreRange[0] === tpl.scoreRange[1]
          ? tpl.scoreRange[0]
          : tpl.scoreRange[0] + Math.round(rng.next() * (tpl.scoreRange[1] - tpl.scoreRange[0]));
      const confidence = Number((0.78 + rng.next() * 0.2).toFixed(3));

      insertFeedback.run(
        `FBK-${String(feedbackSeq++).padStart(5, '0')}`,
        spec.id,
        formatIsoDate(fDate),
        svc,
        tpl.text,
        tpl.sentiment,
        confidence,
        JSON.stringify(tpl.topics),
        score,
        nowIso
      );
    }

    db.prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES ('dataset_seed', ?)`).run(
      String(seed)
    );
    db.prepare(
      `INSERT OR REPLACE INTO app_meta (key, value) VALUES ('dataset_generated_at', ?)`
    ).run(nowIso);

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return {
    seed,
    daysBack,
    branchesCreated: BRANCH_SPECS.length,
    visitsCreated: visitSeq - 1,
    staffCreated: staffSeq - 1,
    appointmentsCreated: apptSeq - 1,
    feedbackCreated: feedbackSeq - 1,
    queuesCreated: queueSeq - 1,
  };
}

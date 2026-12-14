export type UserRole = 'admin' | 'branch_manager' | 'operations_manager';

export type ServiceCategory =
  | 'Cash deposit'
  | 'Cash withdrawal'
  | 'Account opening'
  | 'Loan enquiry'
  | 'Loan processing'
  | 'KYC updates'
  | 'Fund transfers'
  | 'Customer support'
  | 'Cheque-related services';

export const SERVICE_CATEGORIES: ServiceCategory[] = [
  'Cash deposit',
  'Cash withdrawal',
  'Account opening',
  'Loan enquiry',
  'Loan processing',
  'KYC updates',
  'Fund transfers',
  'Customer support',
  'Cheque-related services',
];

export type TrafficLevel = 'Low' | 'Medium' | 'High' | 'Critical';
export type WaitCategory = 'Short' | 'Moderate' | 'Long' | 'Critical';
export type PriorityLevel = 'Low' | 'Medium' | 'High' | 'Critical';
export type RecommendationStatus = 'Pending' | 'Approved' | 'Rejected' | 'Completed';
export type StaffAvailability = 'Available' | 'Busy' | 'On Break' | 'Off Duty';
export type SentimentLabel = 'Positive' | 'Neutral' | 'Negative';

export interface AuthUser {
  id: string;
  username: string;
  fullName: string;
  email: string;
  role: UserRole;
  assignedBranchId: string | null;
  assignedBranchName?: string | null;
}

export interface BranchRecord {
  branch_id: string;
  branch_name: string;
  city: string;
  address: string;
  latitude: number;
  longitude: number;
  available_services: ServiceCategory[];
  total_staff: number;
  operating_hours: string;
  created_at: string;
  // Computed summaries returned on list/detail endpoints
  available_staff_count?: number;
  current_queue_total?: number;
  avg_wait_time?: number;
  avg_service_time?: number;
  recent_daily_footfall?: number;
  satisfaction_score?: number;
  traffic_status?: TrafficLevel;
}

export interface StaffRecord {
  employee_id: string;
  branch_id: string;
  branch_name?: string;
  staff_role: string;
  assigned_service: ServiceCategory;
  shift_start: string;
  shift_end: string;
  availability_status: StaffAvailability;
  updated_at: string;
}

export interface AppointmentRecord {
  appointment_id: string;
  branch_id: string;
  branch_name?: string;
  appointment_date: string;
  appointment_time: string;
  service_category: ServiceCategory;
  appointment_status: 'Scheduled' | 'Completed' | 'Cancelled' | 'No-Show';
  created_at: string;
}

export interface QueueRecord {
  queue_id: string;
  branch_id: string;
  service_category: ServiceCategory;
  current_queue_length: number;
  active_counters: number;
  available_staff: number;
  timestamp: string;
}

export interface FeedbackRecord {
  feedback_id: string;
  branch_id: string;
  branch_name?: string;
  feedback_date: string;
  service_category: ServiceCategory;
  feedback_text: string;
  sentiment_label: SentimentLabel;
  sentiment_confidence: number;
  detected_topics: string[];
  satisfaction_score: number;
  created_at: string;
}

export interface RecommendationEvidence {
  targetDate: string;
  signalsUsed: string[];
  priorityScore: number;
  priorityRationale: string;
  footfall?: {
    modelName: string;
    modelSource: string;
    predictedDailyCustomers: number;
    trafficCategory: TrafficLevel;
    peakHours: string[];
    peakHourExpected: number;
    peakHourRange: [number, number];
    scheduledAppointments: number;
  };
  waitingTime?: {
    modelName: string;
    modelSource: string;
    serviceCategory: ServiceCategory;
    baselinePredictedMinutes: number;
    baselineRange: [number, number];
    waitCategory: WaitCategory;
    historicalAvgWait: number;
    counterfactualLabel?: string;
    counterfactualPredictedMinutes?: number;
    modeledWaitDeltaMinutes?: number;
  };
  staffing?: {
    totalStaff: number;
    availableStaff: number;
    busyStaff: number;
    onBreakStaff: number;
    offDutyStaff: number;
    recommendedStaff: number;
    staffGap: number;
    utilizationPct: number;
    surplusDonorBranch?: {
      branchId: string;
      branchName: string;
      surplusStaff: number;
      utilizationPct: number;
      sampleDistanceKm: number;
    };
  };
  branchService?: {
    operatingHours: string;
    supportedServicesCount: number;
    targetService?: ServiceCategory;
    targetServiceSupported: boolean;
    currentQueueLength: number;
    activeCounters: number;
    alternativeBranch?: {
      branchId: string;
      branchName: string;
      sampleDistanceKm: number;
      supportsTargetService: boolean;
      predictedWaitMinutes: number;
      availableStaff: number;
      currentQueueLength: number;
      waitSavingsMinutes: number;
    };
  };
  bottleneck?: {
    serviceCategory: ServiceCategory;
    branchAvgWait: number;
    networkServiceAvgWait: number;
    waitZScore: number;
    peakDelayHour: string;
    severity: PriorityLevel;
  };
  feedback?: {
    totalReviews: number;
    negativeReviews: number;
    negativePct: number;
    avgScore: number;
  };
}

export interface RecommendationRecord {
  recommendation_id: string;
  branch_id: string;
  branch_name: string;
  category: string;
  problem_title: string;
  supporting_data: string;
  recommended_action: string;
  expected_benefit: string;
  priority: PriorityLevel;
  status: RecommendationStatus;
  evidence?: RecommendationEvidence;
  decided_by?: string | null;
  decided_by_name?: string | null;
  decision_note?: string | null;
  decided_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface AlertRecord {
  alert_id: string;
  branch_id: string;
  branch_name: string;
  title: string;
  description: string;
  category: string;
  priority: PriorityLevel;
  suggested_action: string;
  is_read: number;
  created_at: string;
}

export interface ModelMetricRecord {
  metric_id: string;
  task_name: 'footfall' | 'waiting_time' | 'sentiment_nlp';
  model_name: string;
  is_baseline: number;
  is_active: number;
  mae: number | null;
  rmse: number | null;
  r2: number | null;
  accuracy: number | null;
  f1_score: number | null;
  train_size: number;
  test_size: number;
  split_strategy: string;
  trained_at: string;
}

export interface DashboardOverviewResponse {
  isDemoData: boolean;
  filtersApplied: {
    startDate: string;
    endDate: string;
    branchId: string;
    serviceCategory: string;
    timePeriod: string;
  };
  kpis: {
    totalBranches: number;
    totalCustomersServed: number;
    expectedDailyFootfall: number;
    avgWaitingTime: number;
    avgServiceTime: number;
    availableStaff: number;
    totalStaff: number;
    highTrafficBranches: number;
    customerSatisfactionScore: number;
    activeAlertsCount: number;
  };
  charts: {
    footfallOverTime: Array<{ date: string; visits: number; avgWait: number }>;
    branchTrafficComparison: Array<{
      branchId: string;
      branchName: string;
      visits: number;
      expectedFootfall: number;
      trafficStatus: TrafficLevel;
    }>;
    avgWaitByBranch: Array<{
      branchId: string;
      branchName: string;
      actualWait: number;
      predictedWait: number;
    }>;
    serviceDistribution: Array<{
      service: string;
      count: number;
      avgWait: number;
      avgDuration: number;
    }>;
    staffUtilization: Array<{
      branchId: string;
      branchName: string;
      utilizationPct: number;
      availableStaff: number;
      totalStaff: number;
    }>;
    satisfactionTrends: Array<{
      date: string;
      avgScore: number;
      positiveCount: number;
      negativeCount: number;
    }>;
  };
}

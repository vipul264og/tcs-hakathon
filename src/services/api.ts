import type {
  AlertRecord,
  AppointmentRecord,
  AuthUser,
  BranchRecord,
  DashboardOverviewResponse,
  ModelMetricRecord,
  RecommendationRecord,
  RecommendationStatus,
  ServiceCategory,
  StaffAvailability,
  UserRole,
} from '../types/banking';

// In-memory session token (never written to localStorage or sessionStorage)
let sessionToken: string | null = null;

export function setSessionToken(token: string | null): void {
  sessionToken = token;
}

export function getSessionToken(): string | null {
  return sessionToken;
}

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (sessionToken) {
    headers.set('Authorization', `Bearer ${sessionToken}`);
  }

  const res = await fetch(url, { ...options, headers });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }

  if (!res.ok) {
    const errMsg =
      data && typeof data === 'object' && 'error' in data
        ? String((data as { error: unknown }).error)
        : `Request failed with status ${res.status}`;
    throw new Error(errMsg);
  }
  return data as T;
}

export const api = {
  // Auth
  getAuthStatus: () =>
    request<{
      adminClaimed: boolean;
      usesEnvPasscode: boolean;
      demoPersonas: Array<{
        id: string;
        username: string;
        role: UserRole;
        label: string;
        fullName: string;
        assignedBranchId: string | null;
        assignedBranchName: string | null;
        requiresPassword?: boolean;
      }>;
    }>('/api/auth/status'),

  startDemoSession: (role: 'operations_manager' | 'branch_manager') =>
    request<{ token: string; user: AuthUser }>('/api/auth/demo-session', {
      method: 'POST',
      body: JSON.stringify({ role }),
    }),

  claimAdmin: (password: string) =>
    request<{ token: string; user: AuthUser }>('/api/auth/claim-admin', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),

  login: (username: string, password: string) =>
    request<{ token: string; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),

  // Dashboard
  getDashboardOverview: (params: {
    startDate?: string;
    endDate?: string;
    branchId?: string;
    serviceCategory?: string;
    timePeriod?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params.startDate) qs.set('startDate', params.startDate);
    if (params.endDate) qs.set('endDate', params.endDate);
    if (params.branchId) qs.set('branchId', params.branchId);
    if (params.serviceCategory) qs.set('serviceCategory', params.serviceCategory);
    if (params.timePeriod) qs.set('timePeriod', params.timePeriod);
    return request<DashboardOverviewResponse>(`/api/dashboard/overview?${qs.toString()}`);
  },

  // Branches & Queues
  getBranches: (params?: { city?: string; search?: string }) => {
    const qs = new URLSearchParams();
    if (params?.city && params.city !== 'ALL') qs.set('city', params.city);
    if (params?.search?.trim()) qs.set('search', params.search.trim());
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ isDemoData: boolean; branches: BranchRecord[]; cities?: string[] }>(
      `/api/branches${suffix}`
    );
  },

  getBranchDetail: (branchId: string) =>
    request<{
      isDemoData: boolean;
      branch: BranchRecord;
      staff: Array<{
        employee_id: string;
        staff_role: string;
        assigned_service: ServiceCategory;
        shift_start: string;
        shift_end: string;
        availability_status: StaffAvailability;
      }>;
      queues: Array<{
        queue_id: string;
        service_category: ServiceCategory;
        current_queue_length: number;
        active_counters: number;
        available_staff: number;
        timestamp: string;
      }>;
      appointments: AppointmentRecord[];
    }>(`/api/branches/${encodeURIComponent(branchId)}`),

  createBranch: (payload: {
    branch_name: string;
    city: string;
    address: string;
    latitude: number;
    longitude: number;
    total_staff: number;
    operating_hours: string;
    available_services: ServiceCategory[];
  }) =>
    request<BranchRecord>('/api/branches', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateBranch: (
    branchId: string,
    payload: {
      branch_name?: string;
      city?: string;
      address?: string;
      operating_hours?: string;
      total_staff?: number;
      available_services?: ServiceCategory[];
    }
  ) =>
    request<BranchRecord>(`/api/branches/${encodeURIComponent(branchId)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteBranch: (branchId: string) =>
    request<{ deleted: boolean }>(`/api/branches/${encodeURIComponent(branchId)}`, {
      method: 'DELETE',
    }),

  updateQueue: (
    queueId: string,
    payload: {
      current_queue_length: number;
      active_counters: number;
      available_staff: number;
    }
  ) =>
    request(`/api/queues/${encodeURIComponent(queueId)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  // Appointments
  createAppointment: (payload: {
    branch_id: string;
    appointment_date: string;
    appointment_time: string;
    service_category: ServiceCategory;
  }) =>
    request<AppointmentRecord>('/api/appointments', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateAppointmentStatus: (id: string, appointment_status: string) =>
    request(`/api/appointments/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify({ appointment_status }),
    }),

  // Footfall Prediction
  predictFootfall: (params: { branchId: string; date: string; isHoliday?: boolean }) => {
    const qs = new URLSearchParams({
      branchId: params.branchId,
      date: params.date,
      isHoliday: params.isHoliday ? 'true' : 'false',
    });
    return request<{
      isDemoData: boolean;
      branchName: string;
      isHoliday: boolean;
      forecast: {
        branchId: string;
        targetDate: string;
        modelName: string;
        modelProvenance?: {
          source: 'in_app_trained_artifact' | 'python_sklearn_artifact' | 'external_fastapi_service';
          trainingRuntime: string;
          artifactPath: string;
          trainedAt: string;
          isSyntheticTrainingData: boolean;
          pureModelInference: boolean;
        };
        totalExpectedCustomers: number;
        dailyTrafficCategory: 'Low' | 'Medium' | 'High' | 'Critical';
        peakHours: string[];
        confidenceNote: string;
        hourlyForecast: Array<{
          hour: number;
          hourLabel: string;
          expectedCustomers: number;
          lowerBound: number;
          upperBound: number;
          trafficCategory: 'Low' | 'Medium' | 'High' | 'Critical';
          scheduledAppointments: number;
          isPeakHour: boolean;
        }>;
      };
      branchComparison: Array<{
        branchId: string;
        branchName: string;
        city: string;
        expectedCustomers: number;
        trafficCategory: 'Low' | 'Medium' | 'High' | 'Critical';
        peakHours: string[];
      }>;
      modelComparison: Array<{
        modelName: string;
        isBaseline: boolean;
        isActive: boolean;
        metrics: { mae: number; rmse: number; r2: number; mape?: number };
      }>;
    }>(`/api/footfall/predict?${qs.toString()}`);
  },

  // Waiting Time Prediction
  predictWaitingTime: (params: {
    branchId: string;
    serviceCategory: ServiceCategory;
    queueLength?: number;
    availableEmployees?: number;
    activeCounters?: number;
    arrivalRate?: number;
    hour?: number;
  }) => {
    const qs = new URLSearchParams({
      branchId: params.branchId,
      serviceCategory: params.serviceCategory,
    });
    if (params.queueLength !== undefined) qs.set('queueLength', String(params.queueLength));
    if (params.availableEmployees !== undefined) {
      qs.set('availableEmployees', String(params.availableEmployees));
    }
    if (params.activeCounters !== undefined) qs.set('activeCounters', String(params.activeCounters));
    if (params.arrivalRate !== undefined) qs.set('arrivalRate', String(params.arrivalRate));
    if (params.hour !== undefined) qs.set('hour', String(params.hour));
    return request<{
      isDemoData: boolean;
      liveBranchSnapshot: {
        currentQueueLength: number;
        availableEmployees: number;
        activeCounters: number;
        expectedArrivalRate: number;
      };
      inputs: {
        branchId: string;
        branchName: string;
        serviceCategory: ServiceCategory;
        currentQueueLength: number;
        availableEmployees: number;
        activeCounters: number;
        expectedArrivalRate: number;
        hour: number;
      };
      prediction: {
        predictedWaitMinutes: number;
        lowerBound: number;
        upperBound: number;
        waitCategory: 'Short' | 'Moderate' | 'Long' | 'Critical';
        historicalAvgWait: number;
        queuePerCounter?: number;
        modelName: string;
        modelProvenance?: {
          source: 'in_app_trained_artifact' | 'python_sklearn_artifact' | 'external_fastapi_service';
          trainingRuntime: string;
          artifactPath: string;
          trainedAt: string;
          isSyntheticTrainingData: boolean;
          pureModelInference: boolean;
        };
      };
      hourlyTrend: Array<{
        hourLabel: string;
        actualMeasuredWait: number | null;
        predictedWait: number;
      }>;
      branchComparison: Array<{
        branchId: string;
        branchName: string;
        actualMeasuredWait: number;
        predictedWait: number;
        waitCategory: 'Short' | 'Moderate' | 'Long' | 'Critical';
      }>;
      modelComparison: Array<{
        modelName: string;
        isBaseline: boolean;
        isActive: boolean;
        metrics: { mae: number; rmse: number; r2: number; mape?: number };
      }>;
    }>(`/api/waiting-time/predict?${qs.toString()}`);
  },

  getPredictionHistory: (params?: { modelType?: 'footfall' | 'waiting_time'; branchId?: string }) => {
    const qs = new URLSearchParams();
    if (params?.modelType) qs.set('modelType', params.modelType);
    if (params?.branchId && params.branchId !== 'ALL') qs.set('branchId', params.branchId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{
      isDemoData: boolean;
      predictions: Array<{
        prediction_id: string;
        model_type: 'footfall' | 'waiting_time';
        branch_id: string;
        branch_name: string;
        target_date: string;
        target_hour: number;
        service_category: string | null;
        predicted_value: number;
        lower_bound: number;
        upper_bound: number;
        category_label: string;
        model_name: string;
        created_at: string;
      }>;
    }>(`/api/predictions/history${suffix}`);
  },

  // Staff Optimization
  getStaffOptimization: (params: {
    date?: string;
    branchId?: string;
    availability?: string;
    search?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params.date) qs.set('date', params.date);
    if (params.branchId) qs.set('branchId', params.branchId);
    if (params.availability && params.availability !== 'ALL') {
      qs.set('availability', params.availability);
    }
    if (params.search?.trim()) qs.set('search', params.search.trim());
    return request<{
      isDemoData: boolean;
      targetDate: string;
      summary: {
        branchesWithShortage: number;
        branchesWithSurplus: number;
        totalStaffShortage: number;
        totalStaffSurplus: number;
        avgUtilizationPct: number;
      };
      branches: Array<{
        branchId: string;
        branchName: string;
        city: string;
        totalStaff: number;
        currentAvailableStaff: number;
        recommendedStaff: number;
        staffGap: number;
        status: 'Shortage' | 'Balanced' | 'Surplus';
        utilizationPct: number;
        expectedDailyCustomers: number;
        peakHours: string[];
        peakHourRequiredStaff: number;
        avgServiceDuration: number;
        advisoryNote: string;
      }>;
      staffRoster: Array<{
        employee_id: string;
        branch_id: string;
        branch_name: string;
        staff_role: string;
        assigned_service: ServiceCategory;
        shift_start: string;
        shift_end: string;
        availability_status: StaffAvailability;
      }>;
    }>(`/api/staff/optimization?${qs.toString()}`);
  },

  updateStaffAvailability: (employeeId: string, availability_status: StaffAvailability) =>
    request(`/api/staff/${encodeURIComponent(employeeId)}/availability`, {
      method: 'PUT',
      body: JSON.stringify({ availability_status }),
    }),

  // Bottlenecks
  getBottlenecks: (branchId = 'ALL') =>
    request<{
      isDemoData: boolean;
      serviceBenchmarks: Array<{
        serviceCategory: ServiceCategory;
        totalVisits: number;
        avgWaitTime: number;
        avgServiceDuration: number;
        complexityIndex: number;
      }>;
      bottlenecks: Array<{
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
        severity: 'Low' | 'Medium' | 'High' | 'Critical';
        explanation: string;
      }>;
    }>(`/api/bottlenecks?branchId=${encodeURIComponent(branchId)}`),

  // Customer Redirection
  getRedirection: (branchId: string, serviceCategory: ServiceCategory) =>
    request<{
      isDemoData: boolean;
      distanceDisclaimer: string;
      requestedService: ServiceCategory;
      sourceBranch: {
        branchId: string;
        branchName: string;
        city: string;
        address: string;
        supportsService: boolean;
        sampleDistanceKm: number;
        estimatedTravelMinutes: number;
        predictedWaitMinutes: number;
        waitCategory: 'Short' | 'Moderate' | 'Long' | 'Critical';
        currentQueueLength: number;
        availableStaff: number;
        trafficStatus: string;
        totalEstimatedTime: number;
      };
      recommendedAlternatives: Array<{
        branchId: string;
        branchName: string;
        city: string;
        address: string;
        supportsService: boolean;
        sampleDistanceKm: number;
        estimatedTravelMinutes: number;
        predictedWaitMinutes: number;
        waitCategory: 'Short' | 'Moderate' | 'Long' | 'Critical';
        currentQueueLength: number;
        availableStaff: number;
        trafficStatus: string;
        totalEstimatedTime: number;
      }>;
      excludedUnsupportedBranches: number;
      summaryRecommendation: string;
    }>(
      `/api/redirection/recommendations?branchId=${encodeURIComponent(branchId)}&serviceCategory=${encodeURIComponent(serviceCategory)}`
    ),

  // Feedback Analytics
  getFeedbackAnalytics: (params?: {
    branchId?: string;
    sentiment?: string;
    serviceCategory?: string;
    search?: string;
  }) => {
    const qs = new URLSearchParams();
    qs.set('branchId', params?.branchId || 'ALL');
    qs.set('sentiment', params?.sentiment || 'ALL');
    if (params?.serviceCategory && params.serviceCategory !== 'ALL') {
      qs.set('serviceCategory', params.serviceCategory);
    }
    if (params?.search?.trim()) qs.set('search', params.search.trim());
    return request<{
      isDemoData: boolean;
      nlpModelInfo: {
        modelName: string;
        accuracy: number;
        macroF1: number;
        trainSize: number;
        testSize: number;
      };
      sentimentDistribution: Array<{ label: string; count: number }>;
      topicBreakdown: Array<{ topic: string; mentions: number; negativeMentions: number }>;
      complaintsByService: Array<{
        service: string;
        totalReviews: number;
        negativeCount: number;
        negativePct: number;
        avgScore: number;
      }>;
      satisfactionTrends: Array<{
        date: string;
        avgScore: number;
        totalCount: number;
        negativeCount: number;
      }>;
      samplePrompts: string[];
      entries: Array<{
        feedback_id: string;
        branch_id: string;
        branch_name: string;
        feedback_date: string;
        service_category: ServiceCategory;
        feedback_text: string;
        sentiment_label: 'Positive' | 'Neutral' | 'Negative';
        sentiment_confidence: number;
        detected_topics: string[];
        satisfaction_score: number;
      }>;
    }>(`/api/feedback/analytics?${qs.toString()}`);
  },

  submitFeedback: (payload: {
    branch_id: string;
    service_category: ServiceCategory;
    feedback_text: string;
    satisfaction_score?: number;
  }) =>
    request<{
      feedback_id: string;
      sentiment_label: 'Positive' | 'Neutral' | 'Negative';
      sentiment_confidence: number;
      detected_topics: string[];
      satisfaction_score: number;
      piiRedacted: boolean;
    }>('/api/feedback', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Recommendations
  getRecommendations: (params: {
    branchId?: string;
    status?: string;
    priority?: string;
    category?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params.branchId) qs.set('branchId', params.branchId);
    if (params.status) qs.set('status', params.status);
    if (params.priority) qs.set('priority', params.priority);
    if (params.category) qs.set('category', params.category);
    return request<{
      isDemoData: boolean;
      recommendations: RecommendationRecord[];
      summary: {
        total: number;
        pending: number;
        approved: number;
        rejected: number;
        completed: number;
        highPriorityPending: number;
      };
      categories: string[];
      modelSources: {
        footfallModel: string;
        footfallSource: string;
        footfallTrainedAt: string;
        waitingTimeModel: string;
        waitingTimeSource: string;
        waitingTimeTrainedAt: string;
        targetForecastDate: string;
      };
    }>(`/api/recommendations?${qs.toString()}`);
  },

  updateRecommendationStatus: (
    id: string,
    status: RecommendationStatus,
    decision_note?: string
  ) =>
    request<{
      recommendation_id: string;
      status: RecommendationStatus;
      updated_at: string;
      recommendation: RecommendationRecord;
    }>(`/api/recommendations/${encodeURIComponent(id)}/status`, {
      method: 'PUT',
      body: JSON.stringify({ status, decision_note }),
    }),

  approveRecommendation: (id: string, decision_note?: string) =>
    request<{
      recommendation_id: string;
      status: RecommendationStatus;
      updated_at: string;
      recommendation: RecommendationRecord;
    }>(`/api/recommendations/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      body: JSON.stringify({ decision_note }),
    }),

  rejectRecommendation: (id: string, decision_note?: string) =>
    request<{
      recommendation_id: string;
      status: RecommendationStatus;
      updated_at: string;
      recommendation: RecommendationRecord;
    }>(`/api/recommendations/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      body: JSON.stringify({ decision_note }),
    }),

  refreshRecommendations: () =>
    request<{ refreshed: boolean; recommendationsCount: number; alertsCount: number }>(
      '/api/recommendations/refresh',
      { method: 'POST' }
    ),

  // Alerts
  getAlerts: (params: { branchId?: string; priority?: string; unreadOnly?: boolean }) => {
    const qs = new URLSearchParams();
    if (params.branchId) qs.set('branchId', params.branchId);
    if (params.priority) qs.set('priority', params.priority);
    if (params.unreadOnly) qs.set('unreadOnly', 'true');
    return request<{ isDemoData: boolean; unreadCount: number; alerts: AlertRecord[] }>(
      `/api/alerts?${qs.toString()}`
    );
  },

  setAlertRead: (id: string, is_read: boolean) =>
    request(`/api/alerts/${encodeURIComponent(id)}/read`, {
      method: 'PUT',
      body: JSON.stringify({ is_read }),
    }),

  markAllAlertsRead: () => request('/api/alerts/mark-all-read', { method: 'PUT' }),

  // Model Performance & Saved Artifacts
  getModelPerformance: () =>
    request<{
      isDemoData: boolean;
      datasetStats: {
        branches: number;
        visits: number;
        appointments: number;
        feedback: number;
        seed: string;
        generatedAt: string;
      };
      metrics: ModelMetricRecord[];
      artifacts: Array<{
        taskName: 'footfall' | 'waiting_time';
        exists: boolean;
        artifactPath: string;
        sizeBytes: number;
        modelSource: 'in_app_trained_artifact' | 'python_sklearn_artifact' | 'external_fastapi_service' | null;
        trainingRuntime: string | null;
        activeModelName: string | null;
        trainedAt: string | null;
        datasetSeed: string | null;
        isSyntheticTrainingData: boolean;
        splitStrategy: string | null;
        trainSize: number;
        testSize: number;
        featureNames: string[];
        featureImportances: Array<{ feature: string; importance: number }>;
      }>;
      featureImportances: {
        footfall: Array<{ feature: string; importance: number }>;
        waiting_time: Array<{ feature: string; importance: number }>;
      };
      runtimeEnvironment: {
        nodeVersion: string;
        pythonScikitLearnAvailableInContainer: boolean;
        externalFastApiConfigured: boolean;
        activeInferenceModes: {
          footfall: string;
          waiting_time: string;
        };
      };
      externalColabIntegration: {
        supported: boolean;
        scriptPath: string;
        footfallScriptPath: string;
        waitingTimeScriptPath: string;
        fastApiPath: string;
        notebooks: Array<{ title: string; path: string; task: string }>;
        artifactContract: string;
        notes: string;
      };
    }>('/api/models/performance'),

  retrainModels: () =>
    request<{
      retrained: boolean;
      footfallActive: string;
      waitingTimeActive: string;
      nlpAccuracy: number;
      artifactsSaved?: string[];
    }>('/api/models/retrain', { method: 'POST' }),

  importModelArtifact: (artifactJson: unknown) =>
    request<{
      imported: boolean;
      taskName: 'footfall' | 'waiting_time';
      activeModelName: string;
      modelSource: string;
      trainingRuntime: string;
      artifactPath: string;
      trainedAt: string;
    }>('/api/models/import-artifact', {
      method: 'POST',
      body: JSON.stringify(artifactJson),
    }),

  importExternalModel: (payload: {
    task_name: 'footfall' | 'waiting_time' | 'sentiment_nlp';
    model_name: string;
    mae?: number | null;
    rmse?: number | null;
    r2?: number | null;
    accuracy?: number | null;
    f1_score?: number | null;
    train_size: number;
    test_size: number;
    split_strategy?: string;
  }) =>
    request<{ imported: boolean; metric_id: string; model_name: string }>(
      '/api/models/import-external',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  // Admin
  getDatasetStatus: () =>
    request<{
      seed: string;
      generatedAt: string;
      dateRangeStart: string;
      dateRangeEnd: string;
      activeVisitDays: number;
      counts: {
        branches: number;
        visits: number;
        staff: number;
        appointments: number;
        feedback: number;
        queues: number;
        predictions: number;
        recommendations: number;
        alerts: number;
      };
    }>('/api/admin/dataset/status'),

  regenerateDataset: (payload: { seed?: number; daysBack?: number }) =>
    request<{
      regenerated: boolean;
      dataset: {
        seed: number;
        branchesCreated: number;
        visitsCreated: number;
        staffCreated: number;
        feedbackCreated: number;
      };
    }>('/api/admin/dataset/regenerate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getAdminUsers: () =>
    request<{
      users: Array<{
        id: string;
        username: string;
        full_name: string;
        email: string;
        role: UserRole;
        assigned_branch_id: string | null;
        branch_name: string | null;
        created_at: string;
      }>;
    }>('/api/admin/users'),

  createAdminUser: (payload: {
    username: string;
    full_name: string;
    email: string;
    role: UserRole;
    assigned_branch_id?: string | null;
    password: string;
  }) =>
    request('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteAdminUser: (userId: string) =>
    request<{ deleted: boolean; id: string }>(`/api/admin/users/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
    }),
};

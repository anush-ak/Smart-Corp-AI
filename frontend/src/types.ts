export type Role = 'Admin' | 'Manager' | 'HR' | 'Employee';

export interface User {
  id: number;
  email: string;
  name: string;
  role: Role;
  org_id: number;
  org_name: string;
  department?: string;
  designation?: string;
  phone?: string | null;
  bio?: string | null;
  has_avatar?: boolean;
  avatar_url?: string | null;
  is_active?: boolean;
  last_login?: string | null;
  created_at?: string | null;
}

export interface AuthResponse {
  access_token: string;
  token_type: string;
  user: User;
}

export interface AuthContextType {
  user: User | null;
  token: string | null;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
  refreshUser: () => Promise<void>;
  updateUserState: (updated: User) => void;
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
}

export interface TaskStatusCount {
  status: string;
  count: number;
}

export interface TeamWorkloadMember {
  user_id: number;
  full_name: string;
  role: Role;
  department?: string;
  avatar_url?: string | null;
  est_hours: number;
}

export interface TeamMember {
  id: number;
  name: string;
  email: string;
  role: Role;
  department: string;
  designation?: string;
  has_avatar?: boolean;
  avatar_url?: string | null;
  est_hours: number;
  open_tasks: number;
}

export interface DashboardSummary {
  kpis: {
    total_tasks?: number;
    active_projects: number;
    overdue_tasks: number;
    completed_tasks: number;
    pending_approvals: number;
  };
  total_tasks?: number;
  active_projects: number;
  overdue_tasks: number;
  completed_tasks: number;
  pending_approvals: number;
  task_status_breakdown: TaskStatusCount[];
  team_workload: TeamWorkloadMember[];
  completion_trend?: Array<{ date: string; total: number; completed: number }>;
  project_health?: Array<{
    id: number;
    name: string;
    status: string;
    department: string;
    progress: number;
    health: 'On Track' | 'At Risk' | 'Critical' | string;
    total_tasks: number;
    completed_tasks: number;
    overdue_tasks: number;
    deadline?: string | null;
  }>;
  department_performance?: Array<{
    department: string;
    members: number;
    total_tasks: number;
    completed_tasks: number;
    active_hours: number;
    completion_rate: number;
  }>;
  upcoming_items?: Array<{
    id: string;
    title: string;
    type: string;
    date: string;
    meta: string;
  }>;
  recent_activities?: Array<{
    id: number;
    actor: string;
    action: string;
    details: string;
    timestamp: string;
  }>;
  announcements?: Array<{
    id: number;
    title: string;
    content: string;
    priority: string;
    created_at?: string | null;
  }>;
  insights?: Array<{
    severity: 'critical' | 'warning' | 'info' | 'positive' | string;
    title: string;
    detail: string;
    link: string;
  }>;
  my_summary?: {
    my_total_tasks: number;
    my_completed_tasks: number;
    my_overdue_tasks: number;
    my_open_hours: number;
    my_leave_remaining: number;
    latest_payslip_month?: string | null;
    latest_payslip_status?: string | null;
    hr_pending_leaves: number;
    hr_approved_leaves: number;
    total_employees: number;
  };
}

export interface AuditEvent {
  id: number;
  org_id: number;
  user_id?: number;
  user_name?: string;
  action: string;
  resource_type?: string;
  resource_id?: string;
  details?: string;
  status?: 'SUCCESS' | 'FAILURE' | string;
  old_values?: any;
  new_values?: any;
  metadata?: any;
  timestamp: string;
}

export interface DocumentItem {
  id: number;
  org_id: number;
  title: string;
  filename: string;
  file_size: number;
  category: string;
  access_level?: 'all' | 'management' | 'hr_only' | 'admin_only' | string;
  description?: string | null;
  chunk_count: number;
  created_at: string;
  uploaded_by?: number;
  uploader_name?: string;
}

export interface DocumentPage {
  page: number;
  content: string;
}

export interface RelatedDocument {
  id: number;
  title: string;
  filename: string;
  category: string;
}

export interface DocumentDetail extends DocumentItem {
  has_pdf_file: boolean;
  pages: DocumentPage[];
  related_documents: RelatedDocument[];
}

export interface KnowledgeSearchResult {
  query: string;
  documents: Array<{
    id: number;
    title: string;
    filename: string;
    category: string;
    access_level?: string;
    chunk_count: number;
    file_size: number;
    created_at: string;
  }>;
  chunks: Array<{
    id: string;
    filename: string;
    page: number;
    excerpt: string;
    relevance: number;
  }>;
}

export interface Citation {
  id: string;
  filename: string;
  page: number;
  excerpt: string;
  access_level?: string;
}

export interface KnowledgeResponse {
  answer: string;
  citations: Citation[];
  related_documents?: RelatedDocument[];
  has_evidence?: boolean;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations?: Citation[];
  related_documents?: RelatedDocument[];
  has_evidence?: boolean;
  tool_used?: string;
  pending_confirmation?: {
    action_type: string;
    title: string;
    description: string;
    route: string;
    policy_citation?: Citation | null;
    proposed_payload?: Record<string, any>;
  } | null;
  executed_result?: string | null;
  timestamp: string;
}

export interface SubtaskItem {
  id: string;
  title: string;
  completed: boolean;
}

export interface TaskItem {
  id: number;
  org_id: number;
  project_id?: number | null;
  project_name?: string | null;
  assignee_id?: number | null;
  assignee_name?: string | null;
  assignee_role?: Role | null;
  assignee_avatar_url?: string | null;
  title: string;
  description?: string | null;
  status: 'Todo' | 'In Progress' | 'Pending Approval' | 'In Review' | 'Done' | string;
  priority: 'Low' | 'Medium' | 'High' | 'Urgent' | string;
  estimated_hours: number;
  logged_hours?: number;
  subtasks?: SubtaskItem[];
  comments_count?: number;
  due_date?: string | null;
  created_at: string;
}

export interface DraftTask {
  title: string;
  assignee: string;
  priority: 'Low' | 'Medium' | 'High' | 'Urgent' | string;
  due_date: string | null;
  est_hours: number;
}

export interface MeetingRecordItem {
  id: number;
  org_id: number;
  title: string;
  meeting_date?: string | null;
  participants: string[];
  transcript: string;
  summary: string;
  key_points: string[];
  decisions: string[];
  tasks: DraftTask[];
  minutes_markdown: string;
  source_type: string;
  source_filename?: string | null;
  published_task_ids: number[];
  creator_name: string;
  created_at?: string | null;
}

export interface ProjectMilestoneItem {
  id: number;
  title: string;
  due_date?: string | null;
  completed: boolean;
}

export interface ProjectItem {
  id: number;
  org_id: number;
  name: string;
  description?: string | null;
  status: 'Planning' | 'In Progress' | 'On Hold' | 'Completed' | string;
  department: string;
  owner_id?: number | null;
  owner_name: string;
  deadline?: string | null;
  budget_hours: number;
  allocated_hours?: number;
  logged_hours?: number;
  progress: number;
  health: 'On Track' | 'At Risk' | 'Critical' | string;
  total_tasks: number;
  completed_tasks: number;
  overdue_tasks: number;
  members: Array<{
    id: number;
    name: string;
    role: string;
    department: string;
    avatar_url?: string | null;
  }>;
  milestones: ProjectMilestoneItem[];
  created_at?: string | null;
}

export interface DepartmentItem {
  id: number;
  org_id: number;
  name: string;
  code: string;
  description?: string | null;
  head_user_id?: number | null;
  head_name: string;
  member_count: number;
  project_count: number;
  task_count: number;
  completed_task_count: number;
}

export interface CompanyStatutoryInfo {
  company_name: string;
  company_address: string;
  company_pan: string;
  company_tan: string;
  pf_code: string;
  esic_code: string;
}

export interface AnnualCtcBreakup {
  annual_ctc: number;
  part_a_monthly: number;
  part_a_annual: number;
  basic_fixed_monthly: number;
  basic_fixed_annual: number;
  hra_fixed_monthly: number;
  hra_fixed_annual: number;
  lta_fixed_monthly: number;
  lta_fixed_annual: number;
  special_fixed_monthly: number;
  special_fixed_annual: number;
  part_b_monthly: number;
  part_b_annual: number;
  employer_pf_monthly: number;
  employer_pf_annual: number;
  gratuity_monthly: number;
  gratuity_annual: number;
  insurance_monthly: number;
  insurance_annual: number;
  employer_esi_annual: number;
  part_c_monthly: number;
  part_c_annual: number;
  variable_pay_pct: number;
  pf_capped: boolean;
  is_metro: boolean;
}

export interface PayrollRecordItem {
  id: number;
  org_id: number;
  user_id: number;
  employee_code: string;
  employee_name: string;
  employee_email?: string | null;
  employee_role?: string | null;
  department: string;
  designation: string;
  pan_number?: string | null;
  uan_number?: string | null;
  esic_number?: string | null;
  date_of_joining?: string | null;
  work_location: string;
  is_metro: boolean;
  bank_name?: string | null;
  bank_account_masked?: string | null;
  ifsc_code?: string | null;
  company_statutory: CompanyStatutoryInfo;
  pay_month: string;
  total_days: number;
  paid_days: number;
  lop_days: number;
  payment_mode: string;
  basic_salary: number;
  hra: number;
  lta: number;
  special_allowance: number;
  allowances: number;
  bonus: number;
  gross_salary: number;
  tax_deduction: number;
  pf_deduction: number;
  pt_deduction: number;
  esi_employee: number;
  esi_employer: number;
  esi_applicable: boolean;
  lwf_deduction: number;
  other_deductions: number;
  total_deductions: number;
  net_salary: number;
  net_pay_words: string;
  basic_pct: number;
  hra_pct: number;
  pf_capped: boolean;
  annual_ctc: number;
  variable_pay_pct: number;
  tax_regime?: 'new' | 'old' | string;
  sec_80c?: number;
  sec_80d?: number;
  hra_exemption?: number;
  tax_comparison?: {
    annual_gross: number;
    new_regime: {
      standard_deduction: number;
      taxable_income: number;
      annual_tax: number;
      monthly_tds: number;
      effective_rate_pct: number;
    };
    old_regime: {
      standard_deduction: number;
      pt_deduction: number;
      sec_80c_claimed: number;
      sec_80d_claimed: number;
      hra_exemption: number;
      total_deductions: number;
      taxable_income: number;
      annual_tax: number;
      monthly_tds: number;
      effective_rate_pct: number;
    };
    recommended_regime: 'new' | 'old' | string;
    annual_savings: number;
  };
  batch_id?: number | null;
  ctc_breakup: AnnualCtcBreakup;
  currency: string;
  status: 'Draft' | 'Processed' | 'Paid' | string;
  is_demo: boolean;
  notes?: string | null;
  created_at?: string | null;
}

export interface PayrollBatchRunItem {
  id: number;
  org_id: number;
  pay_month: string;
  status: 'Draft' | 'Approved' | 'Disbursed' | string;
  total_employees: number;
  total_gross: number;
  total_deductions: number;
  total_net_pay: number;
  approved_at?: string | null;
  disbursed_at?: string | null;
  created_at?: string | null;
}

export interface RbacCapability {
  key: string;
  label: string;
  category: string;
}

export interface RbacMatrixResponse {
  roles: Role[];
  capabilities: RbacCapability[];
  matrix: Record<string, Record<string, boolean>>;
  can_edit: boolean;
}

export interface FeatureCatalogItem {
  key: string;
  label: string;
  category: 'Workspace' | 'Intelligence & AI' | 'People & Operations' | 'Governance' | string;
}

export interface FeaturePermissionsMeResponse {
  user_id: number;
  user_email: string;
  role: Role;
  allowed_features: string[];
  catalog: FeatureCatalogItem[];
}

export interface FeaturePermissionsMatrixResponse {
  catalog: FeatureCatalogItem[];
  roles: Role[];
  role_matrix: Record<string, Record<string, boolean>>;
  user_overrides: Record<string, Record<string, boolean>>;
  users: Array<{
    id: number;
    name: string;
    email: string;
    role: Role;
    department: string;
  }>;
}

export interface PayrollEmployeeProfile {
  user_id: number;
  name: string;
  email: string;
  role: Role;
  department: string;
  designation: string;
  employee_code: string;
  pan_number: string;
  uan_number: string;
  esic_number: string;
  date_of_joining: string;
  work_location: string;
  is_metro: boolean;
  bank_name: string;
  bank_account_masked: string;
  ifsc_code: string;
  annual_ctc: number;
  basic_pct: number;
  lta_monthly: number;
  variable_pay_pct: number;
  pf_capped: boolean;
  monthly_tds: number;
  lwf_monthly: number;
  company_statutory: CompanyStatutoryInfo;
}

export interface NotificationItem {
  id: number;
  title: string;
  message: string;
  category: string;
  link?: string | null;
  is_read: boolean;
  created_at?: string | null;
}

export interface DatasetAnalysis {
  filename: string;
  row_count: number;
  column_count: number;
  columns: string[];
  column_profiles: Array<{
    name: string;
    type: 'numeric' | 'categorical' | 'date';
    non_null_count: number;
    missing_count: number;
    unique_count: number;
    stats: {
      mean: number;
      median: number;
      min: number;
      max: number;
      sum: number;
      std: number;
    } | null;
    top_values: Array<{ value: string; count: number }>;
  }>;
  correlations: Array<{ col_a: string; col_b: string; pearson_r: number }>;
  charts: Array<{
    id: string;
    title: string;
    type: 'bar' | 'line';
    x_key: string;
    y_key: string;
    data: Array<Record<string, any>>;
  }>;
  insights: string[];
  preview_rows: Array<Record<string, any>>;
}

export type EmailMessageType =
  | 'Professional email'
  | 'Internal company message'
  | 'Meeting follow-up'
  | 'Leave request'
  | 'Project update'
  | 'Announcement';

export type EmailTone =
  | 'Formal'
  | 'Friendly'
  | 'Concise'
  | 'Persuasive'
  | 'Professional';

export type EmailAction = 'generate' | 'rewrite' | 'shorten' | 'improve' | 'regenerate';

export interface EmailWriterRequest {
  description: string;
  message_type: EmailMessageType;
  tone: EmailTone;
  recipient?: string;
  subject?: string;
  important_points?: string;
  action: EmailAction;
  current_draft?: string;
}

export interface EmailWriterResponse {
  subject: string;
  body: string;
  message_type: string;
  tone: string;
  action: string;
}

export type CalendarCategory = 'meeting' | 'deadline' | 'review' | 'company' | 'focus' | 'leave';

export interface CalendarEventItem {
  id: string;
  source: 'event' | 'task' | 'leave';
  source_id: number;
  org_id: number;
  title: string;
  description?: string | null;
  category: CalendarCategory;
  start_time: string;
  end_time: string;
  all_day: boolean;
  location?: string | null;
  attendees: string[];
  created_by?: number | null;
  creator_name?: string | null;
  editable: boolean;
  task_status?: string;
  task_priority?: string;
}

export type LeaveType = 'Casual Leave' | 'Sick Leave' | 'Earned Leave' | 'Unpaid Leave';
export type LeaveStatus = 'Pending' | 'Approved' | 'Rejected' | 'Cancelled';

export interface LeaveBalance {
  id: number;
  user_id: number;
  user_name?: string;
  department?: string;
  role?: Role;
  leave_type: string;
  year: number;
  total_days: number;
  used_days: number;
  remaining_days: number;
}

export interface LeaveRequestItem {
  id: number;
  org_id: number;
  user_id: number;
  employee_name: string;
  employee_email?: string | null;
  employee_role?: Role | null;
  department: string;
  leave_type: LeaveType | string;
  start_date: string;
  end_date: string;
  days_count: number;
  reason: string;
  status: LeaveStatus;
  reviewed_by?: number | null;
  reviewer_name?: string | null;
  review_note?: string | null;
  reviewed_at?: string | null;
  created_at?: string | null;
}

export interface LeaveSummary {
  year: number;
  my_counts: {
    pending: number;
    approved: number;
    rejected: number;
  };
  org_counts: {
    pending: number;
    approved: number;
    rejected: number;
  };
  balances: LeaveBalance[];
}

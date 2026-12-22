export const STATUSES = ["pending", "in_progress", "concluded", "rejected"] as const;
export type TicketStatus = (typeof STATUSES)[number];

export const CHANNELS = ["gmail", "google_chat"] as const;
export type Channel = (typeof CHANNELS)[number];

export const STATUS_LABEL: Record<TicketStatus, string> = {
  pending: "Pendente de análise",
  in_progress: "Em atendimento",
  concluded: "Concluído",
  rejected: "Rejeitado",
};

export const CHANNEL_LABEL: Record<Channel, string> = {
  gmail: "Gmail",
  google_chat: "Google Chat",
};

export interface BusinessHours {
  /** "HH:MM", company-local time; `end` may be "24:00". */
  start: string;
  end: string;
  /** 0 = Sunday ... 6 = Saturday */
  workdays: number[];
  /** "YYYY-MM-DD" */
  holidays: string[];
  /** Company UTC offset in minutes (Manaus = -240; Brazil has no DST). */
  utcOffsetMinutes: number;
}

export interface Settings {
  priorityMinutes: number;
  businessHours: BusinessHours;
  categories: string[];
}

export interface AdminRef {
  id: number;
  name: string;
}

export interface Ticket {
  id: number;
  requesterName: string;
  requesterContact: string | null;
  sector: string;
  unit: string;
  subject: string;
  description: string;
  category: string | null;
  channel: Channel;
  status: TicketStatus;
  receivedAt: string;
  createdAt: string;
  createdBy: AdminRef | null;
  acceptedBy: AdminRef | null;
  acceptedAt: string | null;
  assignedTo: AdminRef | null;
  rejectedBy: AdminRef | null;
  rejectedAt: string | null;
  rejectionReason: string | null;
  concludedBy: AdminRef | null;
  concludedAt: string | null;
  solution: string | null;
  priorityClearedAt: string | null;
  priorityClearedBy: AdminRef | null;
  priorityClearedReason: string | null;
}

export type TicketEventType =
  | "created"
  | "accepted"
  | "rejected"
  | "assigned"
  | "commented"
  | "concluded"
  | "priority_cleared";

export interface TicketEvent {
  id: number;
  type: TicketEventType;
  admin: AdminRef | null;
  data: Record<string, unknown>;
  createdAt: string;
}

export interface Stats {
  byStatus: Record<TicketStatus, number>;
  priority: number;
  byAdmin: { admin: AdminRef; accepted: number; concluded: number; inProgress: number }[];
}

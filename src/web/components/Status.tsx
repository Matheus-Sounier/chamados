import { STATUS_LABEL, type TicketStatus } from "../../shared/types";

export const statusColor = (s: TicketStatus) => `var(--st-${s})`;

export function StatusTag({ status }: { status: TicketStatus }) {
  return (
    <span className="status">
      <span className="dot" style={{ background: statusColor(status) }} />
      {STATUS_LABEL[status]}
    </span>
  );
}

export function PriorityFlag() {
  return <span className="flag">Prioridade</span>;
}

import { Badge } from "@/ui/primitives/Badge";

interface StatusBadgeProps {
  label: string;
  status: string;
}

const TONES: Record<string, "positive" | "negative" | "warning" | "neutral"> = {
  active: "positive",
  pending: "warning",
  suspended: "negative",
  rejected: "negative",
  revoked: "negative",
};

export default function StatusBadge({ label, status }: StatusBadgeProps) {
  return <Badge tone={TONES[status] ?? "neutral"} dataStatus={status}>{label}</Badge>;
}

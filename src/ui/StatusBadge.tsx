import { Badge } from "@/ui/primitives/Badge";

interface StatusBadgeProps {
  label: string;
  tone?: "active" | "inactive" | "neutral";
}

const TONES = { active: "positive", inactive: "negative", neutral: "neutral" } as const;

export default function StatusBadge({ label, tone = "neutral" }: StatusBadgeProps) {
  return <Badge tone={TONES[tone]}>{label}</Badge>;
}

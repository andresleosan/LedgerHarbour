import type { OwnBusinessRequest } from "@/modules/tenancy/own-business-requests";
import { Badge, Row, Rows } from "@/ui/primitives";
import styles from "./entry.module.css";

interface OwnRequestListProps {
  requests: readonly OwnBusinessRequest[];
  labelledBy: string;
  copy: { waiting: string; notApproved: string; rejectedNote: string };
}

/** The visitor's own business requests that are waiting or were turned down: one line each. */
export default function OwnRequestList({ requests, labelledBy, copy }: OwnRequestListProps) {
  return (
    <Rows labelledBy={labelledBy}>
      {requests.map((request) => (
        <Row
          key={request.id}
          title={request.name}
          badge={<Badge tone={request.status === "pending" ? "warning" : "negative"}>{request.status === "pending" ? copy.waiting : copy.notApproved}</Badge>}
          below={request.status === "rejected" ? <p className={styles.note}>{copy.rejectedNote}</p> : undefined}
        />
      ))}
    </Rows>
  );
}

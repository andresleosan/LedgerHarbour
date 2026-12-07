import type { OwnBusinessRequest } from "@/modules/tenancy/own-business-requests";
import { Badge } from "@/ui/primitives";
import styles from "./entry.module.css";

interface OwnRequestListProps {
  requests: readonly OwnBusinessRequest[];
  copy: { waiting: string; notApproved: string; pendingNote: string; rejectedNote: string };
}

/** The visitor's own business requests that are waiting or were turned down: one card each. */
export default function OwnRequestList({ requests, copy }: OwnRequestListProps) {
  return (
    <ul className={styles.requestList}>
      {requests.map((request) => (
        <li className={`lh-card ${styles.request}`} key={request.id}>
          <div className={styles.requestHead}>
            <strong className={styles.requestName}>{request.name}</strong>
            <Badge tone={request.status === "pending" ? "warning" : "negative"}>
              {request.status === "pending" ? copy.waiting : copy.notApproved}
            </Badge>
          </div>
          <p className={styles.requestNote}>{request.status === "pending" ? copy.pendingNote : copy.rejectedNote}</p>
        </li>
      ))}
    </ul>
  );
}

import { ReviewClient } from "./ReviewClient";

export default async function ReviewPage({ params }: { params: Promise<{ businessId: string }> }) {
  return <ReviewClient businessId={(await params).businessId} />;
}

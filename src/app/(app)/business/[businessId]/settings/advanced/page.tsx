import AdvancedView from "./AdvancedView";

export default async function AdvancedPage({ params }: { params: Promise<{ businessId: string }> }) {
  return <AdvancedView businessId={(await params).businessId} />;
}

import EntryShell from "@/ui/entry/EntryShell";
import { RouteNotFound } from "@/ui/RouteStates";

/** Any address of the site that is no page, signed in or not. Inside a business, (app)/not-found.tsx answers with the menu around it. */
export default function NotFoundPage() {
  return <EntryShell layout="flow"><RouteNotFound /></EntryShell>;
}

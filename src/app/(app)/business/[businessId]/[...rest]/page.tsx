import { notFound } from "next/navigation";

/** An address of a business that is no page: answered inside the app, with its menu, by the not-found page of (app). */
export default function UnknownBusinessPage(): never {
  notFound();
}

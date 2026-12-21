"use client";

import { useEffect, useState } from "react";

import type { AccountHeading } from "@/modules/accounting/heading-service";
import { DOC_ZONES, type DocZone } from "@/modules/documents/field-guide";
import { messages } from "@/i18n/config";
import {
  AmountInput, Button, CategoryPicker, ChoiceCards, DateQuick, DocumentViewer, Field, GuidedStep, PaperSketch, ReaderStatus, StickyActions, WhereToFind, addDays, fillText,
  todayIso, useCaptureText,
} from "@/ui/primitives";

import { CheckAnswers } from "../business/[businessId]/invoices/[invoiceId]/CheckAnswers";
import { ReviewFieldCard } from "../business/[businessId]/invoices/[invoiceId]/ReviewFieldCard";

/** A sample page drawn in the browser: a grey sheet with lines, nothing from any real document. */
const SAMPLE_IMAGE = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800" viewBox="0 0 600 800"><rect width="600" height="800" fill="#ffffff"/><rect x="40" y="40" width="80" height="80" fill="#cbd9d5"/><rect x="140" y="50" width="200" height="20" fill="#49636b"/><rect x="380" y="50" width="180" height="16" fill="#cbd9d5"/><rect x="380" y="80" width="140" height="16" fill="#cbd9d5"/><rect x="40" y="200" width="520" height="16" fill="#49636b"/><rect x="40" y="240" width="320" height="14" fill="#cbd9d5"/><rect x="460" y="240" width="100" height="14" fill="#cbd9d5"/><rect x="40" y="280" width="320" height="14" fill="#cbd9d5"/><rect x="460" y="280" width="100" height="14" fill="#cbd9d5"/><rect x="340" y="600" width="220" height="24" fill="#49636b"/></svg>')}`;

const SAMPLE_HEADINGS: AccountHeading[] = [
  ["kit-office", "Office supplies", "expenses"], ["kit-rent", "Premises", "expenses"], ["kit-travel", "Travel", "expenses"], ["kit-stock", "Stock bought", "cost_of_sales"], ["kit-tools", "Tools and equipment", "assets"],
].map(([id, displayName, group]) => ({ id, displayName, group, isActive: true, blockedReason: null }) as unknown as AccountHeading);

/** LH-082: every capture component in its states, for review at 390 px and 1280 px. Sample data only. */
export function CaptureKit() {
  const { locale, capture } = useCaptureText();
  const k = capture.kit;
  const [choice, setChoice] = useState("account");
  const [date, setDate] = useState("");
  const [zone, setZone] = useState<DocZone>("top-right");
  const [category, setCategory] = useState("kit-rent");
  const [step, setStep] = useState(2);
  const [total, setTotal] = useState("84.00");
  const [status, setStatus] = useState<"check" | "ok">("check");
  const today = todayIso();
  const groupLabels = messages[locale].workbookSettings.groups;
  // Drawn in the browser only: the samples use today's date and the phone's own settings.
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  if (!mounted) return null;

  const section = (id: string, title: string, children: React.ReactNode) => (
    <section className="lh-card" aria-labelledby={id} style={{ marginTop: "var(--lh-space-6)", display: "grid", gap: "var(--lh-space-4)" }}>
      <h2 id={id}>{title}</h2>
      {children}
    </section>
  );

  return (
    <div data-testid="capture-kit">
      {section("kit-choice-cards", k.choiceCards, (
        <>
          <ChoiceCards legend={k.sampleChoice} name="kit-choice" value={choice} onChange={setChoice} options={[
            { value: "account", label: messages[locale].invoices.paidFromAccount, description: capture.paid.proposedHint },
            { value: "unpaid", label: messages[locale].invoices.notPaidYet },
            { value: "own", label: messages[locale].invoices.paidPrivately, badge: capture.bought.suggested },
          ]} />
          <ChoiceCards legend={capture.fields.invoice.currencyReference.question} name="kit-currency" columns={2} value="GBP" onChange={() => undefined} error={capture.errors.choose}
            options={["GBP", "EUR", "USD"].map((code) => ({ value: code, label: capture.currency[code as "GBP"] })).concat([{ value: "other", label: capture.currency.other }])} />
        </>
      ))}
      {section("kit-date-quick", k.dateQuick, (
        <Field label={k.sampleDate} hint={capture.fields.invoice.invoiceDate.hint}>
          {(control) => <DateQuick {...control} value={date} onChange={setDate} shortcuts={[{ label: capture.dates.today, value: today }, { label: capture.dates.yesterday, value: addDays(today, -1) }]} />}
        </Field>
      ))}
      {section("kit-where", k.whereToFind, (
        <>
          <WhereToFind text={capture.fields.invoice.total.where} zone="bottom-right" paper="invoice" subject={capture.fields.invoice.total.label} />
          <WhereToFind text={capture.fields.receipt.invoiceNumber.where} zone="footer" paper="receipt" subject={capture.fields.receipt.invoiceNumber.label} open />
        </>
      ))}
      {section("kit-sketch", k.paperSketch, (
        <>
          <ChoiceCards legend={k.paperSketch} legendHidden name="kit-zone" columns={2} value={zone} onChange={(value) => setZone(value as DocZone)} options={DOC_ZONES.map((value) => ({ value, label: capture.zones[value] }))} />
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: "var(--lh-space-3)" }}>
            {(["invoice", "receipt", "bank_statement"] as const).map((paper) => (
              <PaperSketch key={paper} paper={paper} zone={zone} label={fillText(capture.sketch, { paper: capture.papers.a[paper], zone: capture.zones[zone] })} />
            ))}
          </div>
        </>
      ))}
      {section("kit-reader", k.readerStatus, (
        <>
          <ReaderStatus state="off" actions={<Button variant="secondary">{capture.upload.fillByHand}</Button>} />
          <ReaderStatus state="off" fallback="tesseract" />
          <ReaderStatus state="queued" ahead={2} />
          <ReaderStatus state="reading" page={3} pages={12} />
          <ReaderStatus state="reading" />
          <ReaderStatus state="ready" toCheck={4} actions={<Button variant="primary">{capture.reader.review}</Button>} />
          <ReaderStatus state="failed" failure="unreadable" actions={<><Button variant="primary">{capture.upload.fillByHand}</Button><Button variant="secondary">{capture.upload.takeAnother}</Button></>} />
        </>
      ))}
      {section("kit-viewer", k.viewer, (
        <DocumentViewer src={SAMPLE_IMAGE} openHref={SAMPLE_IMAGE} mimeType="image/png" label={`${capture.viewer.label}: sample.png`} highlight={{ page: 1, box: [0.56, 0.74, 0.38, 0.05], field: capture.fields.invoice.total.label }} />
      ))}
      {section("kit-field-card", k.fieldCard, (
        <ReviewFieldCard
          field="total" label={capture.fields.invoice.total.label} display={`£${total}`} status={status} warning={status === "check" ? capture.warnings.sum_mismatch_total : undefined}
          guide={{ field: "total", control: "amount", required: true, zones: ["bottom-right"], helpKey: "invoice.total" }} paper="invoice" whereText={capture.fields.invoice.total.where}
          editor={(control) => <AmountInput id={control.id} aria-describedby={control["aria-describedby"]} aria-invalid={control["aria-invalid"]} value={total} onValueChange={setTotal} />}
          onSave={async () => { setStatus("ok"); return null; }} onConfirm={async () => { setStatus("ok"); return null; }} onStartEdit={() => undefined} onCancelEdit={() => undefined} disabled={false}
        />
      ))}
      {section("kit-category", k.categoryPicker, (
        <CategoryPicker name="kit-category" legend={capture.bought.title} headings={SAMPLE_HEADINGS} groupLabels={groupLabels} value={category} onChange={setCategory} suggestedId="kit-office" recentIds={["kit-rent", "kit-travel"]} />
      ))}
      {section("kit-check", k.checkAnswers, (
        <CheckAnswers groups={[{
          title: capture.check.groups.paper,
          rows: [
            { key: "supplier", label: capture.fields.invoice.supplier.label, value: k.sampleSupplier, missingText: capture.common.notGiven, changeText: capture.common.change, changeLabel: capture.fields.invoice.supplier.label, onChange: () => undefined },
            { key: "total", label: capture.fields.invoice.total.label, value: "£84.00", missingText: capture.common.notGiven, changeText: capture.common.change, changeLabel: capture.fields.invoice.total.label, onChange: () => undefined },
            { key: "dueDate", label: capture.fields.invoice.dueDate.label, value: "", missingText: capture.common.notGiven, changeText: capture.common.change, changeLabel: capture.fields.invoice.dueDate.label, onChange: () => undefined },
          ],
        }]} />
      ))}
      {section("kit-guided", k.guidedStep, (
        <div className="lh-inset">
          <GuidedStep
            step={step} steps={6} stepKey={`kit-${step}`} title={k.sampleQuestion} hint={k.sampleHint} headingLevel={2} focusOnMount={false}
            onBack={() => setStep((value) => Math.max(1, value - 1))} onContinue={() => setStep((value) => Math.min(6, value + 1))} onLater={() => undefined}
            optionalSkipLabel={capture.common.notOnPaper} onSkip={() => setStep((value) => Math.min(6, value + 1))}
          >
            {({ hintId }) => (
              <>
                <Field label={capture.fields.invoice.total.label}>
                  {(control) => <AmountInput id={control.id} aria-describedby={[hintId, control["aria-describedby"]].filter(Boolean).join(" ") || undefined} value={total} onValueChange={setTotal} />}
                </Field>
                <WhereToFind text={capture.fields.invoice.total.where} zone="bottom-right" paper="invoice" />
              </>
            )}
          </GuidedStep>
        </div>
      ))}
      {section("kit-sticky", k.stickyActions, (
        <StickyActions footer={<Button variant="quiet">{capture.common.later}</Button>}>
          <Button variant="primary" fullWidth>{capture.common.continue}</Button>
        </StickyActions>
      ))}
    </div>
  );
}

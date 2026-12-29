"use client";

import { useState } from "react";

import { formatDate, formatDateRange, formatDateTime, formatMoney, formatMonth } from "@/ui/format";
import { actorLabel, humanLabel } from "@/ui/labels/human-label";
import {
  AmountInput, Badge, Button, ButtonLink, Chips, ConfirmDialog, DataTable, EmptyState, ErrorState, Field, LoadingState,
  Notice, PageHeader, CopyButton, Row, RowMore, Rows, Select, Sheet, Tabs, Textarea, TextInput, focusFirstInvalid, useConfirm, useToast,
} from "@/ui/primitives";
import { useUiText } from "@/ui/primitives/use-ui-text";

import { CaptureKit } from "./CaptureKit";

interface SampleRow { id: string; supplier: string; reference: string; issued: string; due: string; net: number; gst: number; total: number; status: string }

const SAMPLE_ROWS: SampleRow[] = Array.from({ length: 12 }, (_, index) => {
  const net = 12000 + index * 4375;
  const gst = Math.round(net * 0.05);
  return {
    id: `row-${index + 1}`,
    supplier: ["Sample Mills Ltd", "Example Packaging", "Sample Garage", "Example Energy"][index % 4],
    reference: `SAMPLE-${String(index + 1).padStart(4, "0")}-REFERENCE-WITH-A-LONG-UNBROKEN-VALUE`,
    issued: `2026-${String((index % 12) + 1).padStart(2, "0")}-${String(3 + index).padStart(2, "0")}`,
    due: `2026-${String((index % 12) + 1).padStart(2, "0")}-${String(20).padStart(2, "0")}`,
    net,
    gst,
    total: net + gst,
    status: ["needs_review", "approved", "failed", "processing"][index % 4],
  };
});

export default function UiKitGallery() {
  const { locale, ui } = useUiText();
  const k = ui.kit;
  const toast = useToast();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [plain, setPlain] = useState("");
  const [signed, setSigned] = useState("");
  const [tab, setTab] = useState("invoices");
  const [chip, setChip] = useState("all");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [dialog, setDialog] = useState<"closed" | "danger" | "phrase">("closed");
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [answer, setAnswer] = useState("");
  const [showTable, setShowTable] = useState(true);

  return (
    <div className="ui-kit">
      <PageHeader
        title={k.title}
        description={k.sampleNote}
        status={<Badge tone="neutral">{ui.common.sample}</Badge>}
        actions={<Button variant="primary" onClick={() => toast.show({ message: k.toastMessage })}>{k.showToast}</Button>}
      />

      <section className="lh-card" aria-labelledby="kit-buttons">
        <h2 id="kit-buttons">{k.buttons}</h2>
        <div className="lh-actions">
          <Button variant="primary">{k.primary}</Button>
          <Button variant="secondary">{k.secondary}</Button>
          <Button variant="danger">{k.danger}</Button>
          <Button variant="quiet">{k.quiet}</Button>
          <Button variant="secondary" disabled>{k.disabled}</Button>
          <Button variant="primary" busy={busy} busyLabel={k.saving} onClick={() => { setBusy(true); setTimeout(() => setBusy(false), 1500); }}>{k.save}</Button>
          <Button iconOnly aria-label={k.iconOnly} icon={<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>} />
          <ButtonLink href="/portfolio" variant="secondary">{k.linkButton}</ButtonLink>
        </div>
      </section>

      <section className="lh-card" aria-labelledby="kit-fields">
        <h2 id="kit-fields">{k.fields}</h2>
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            setSubmitted(true);
            if (name.trim() === "") requestAnimationFrame(() => focusFirstInvalid(form));
          }}
          style={{ display: "grid", gap: "var(--lh-space-4)", maxWidth: "32rem" }}
        >
          <Field label={k.nameLabel} hint={k.nameHint} error={submitted && name.trim() === "" ? k.nameError : null}>
            {(control) => <TextInput {...control} value={name} onChange={(event) => setName(event.target.value)} />}
          </Field>
          <Field label={k.noteLabel} optional>
            {(control) => <Textarea {...control} rows={3} />}
          </Field>
          <Field label={k.kindLabel}>
            {(control) => (
              <Select {...control} defaultValue="one">
                <option value="one">{k.optionOne}</option>
                <option value="two">{k.optionTwo}</option>
              </Select>
            )}
          </Field>
          <label className="lh-choice"><input type="checkbox" /> {k.checkbox}</label>
          <div className="lh-actions"><Button type="submit" variant="primary">{k.submit}</Button></div>
        </form>
      </section>

      <section className="lh-card" aria-labelledby="kit-amount">
        <h2 id="kit-amount">{k.amounts}</h2>
        <div style={{ display: "grid", gap: "var(--lh-space-5)", maxWidth: "32rem" }}>
          <Field label={k.amountPlain}>
            {(control) => <AmountInput {...control} value={plain} onValueChange={setPlain} />}
          </Field>
          <p>{k.emitted}: <output data-testid="amount-plain-value">{plain || "∅"}</output></p>
          <Field label={k.amountSigned}>
            {(control) => <AmountInput {...control} signed signLabels={{ positive: k.signPositive, negative: k.signNegative }} value={signed} onValueChange={setSigned} />}
          </Field>
          <p>{k.emitted}: <output data-testid="amount-signed-value">{signed || "∅"}</output></p>
        </div>
      </section>

      <section className="lh-card" aria-labelledby="kit-notices" style={{ display: "grid", gap: "var(--lh-space-3)" }}>
        <h2 id="kit-notices">{k.notices}</h2>
        <Notice tone="error" title={k.errorTitle}>{k.errorText}</Notice>
        <Notice tone="success">{k.successText}</Notice>
        <Notice tone="warning">{k.warningText}</Notice>
        <Notice tone="info" action={<Button variant="secondary">{k.noticeAction}</Button>}>{k.infoText}</Notice>
      </section>

      <section className="lh-card" aria-labelledby="kit-dialogs">
        <h2 id="kit-dialogs">{k.dialogs}</h2>
        <div className="lh-actions">
          <Button onClick={async () => setAnswer((await confirm({ title: k.confirmTitle, body: k.confirmBody, confirmLabel: k.confirmRemove, cancelLabel: ui.common.cancel })) ? "confirmed" : "cancelled")}>{k.openConfirm}</Button>
          <Button variant="danger" onClick={() => { setDialogError(null); setDialog("phrase"); }}>{k.openPhrase}</Button>
          <Button onClick={() => setSheetOpen(true)}>{k.openSheet}</Button>
        </div>
        <p>{k.answer}: <output data-testid="confirm-answer">{answer || "∅"}</output></p>
        <ConfirmDialog
          open={dialog !== "closed"}
          title={k.phraseTitle}
          body={k.phraseBody}
          confirmLabel={k.confirmDelete}
          cancelLabel={ui.common.cancel}
          confirmPhrase="DELETE"
          error={dialogError}
          onCancel={() => setDialog("closed")}
          onConfirm={() => { setDialogError(k.serverError); }}
        />
        <Sheet open={sheetOpen} onClose={() => setSheetOpen(false)} title={k.sheetTitle}>
          <p>{k.sheetBody}</p>
          <div className="lh-actions"><Button variant="primary" onClick={() => setSheetOpen(false)}>{ui.common.close}</Button></div>
        </Sheet>
      </section>

      <section aria-labelledby="kit-table" style={{ display: "grid", gap: "var(--lh-space-3)", margin: "var(--lh-space-6) 0" }}>
        <h2 id="kit-table">{k.tables}</h2>
        <div className="lh-actions"><Button variant="secondary" onClick={() => setShowTable((current) => !current)}>{showTable ? k.hideRows : k.showRows}</Button></div>
        <DataTable<SampleRow>
          caption={k.tableCaption}
          rows={showTable ? SAMPLE_ROWS : []}
          rowKey={(row) => row.id}
          empty={<EmptyState title={k.emptyTitle} body={k.emptyBody} action={<Button variant="primary" onClick={() => setShowTable(true)}>{k.showRows}</Button>} />}
          columns={[
            { key: "supplier", header: k.colSupplier, cell: (row) => row.supplier, primary: true },
            { key: "reference", header: k.colReference, cell: (row) => row.reference },
            { key: "issued", header: k.colIssued, cell: (row) => formatDate(row.issued, locale) },
            { key: "due", header: k.colDue, cell: (row) => formatDate(row.due, locale) },
            { key: "net", header: k.colNet, cell: (row) => formatMoney(row.net), align: "end" },
            { key: "gst", header: k.colGst, cell: (row) => formatMoney(row.gst), align: "end" },
            { key: "total", header: k.colTotal, cell: (row) => formatMoney(row.total), align: "end" },
            { key: "status", header: k.colStatus, cell: (row) => <Badge tone={row.status === "approved" ? "positive" : row.status === "failed" ? "negative" : "warning"}>{humanLabel("documentStatus", row.status, locale)}</Badge> },
          ]}
          actions={(row) => (
            <div className="lh-row-actions">
              <ButtonLink href="/portfolio" variant="secondary">{k.open}</ButtonLink>
              <Button variant="secondary" aria-label={`${k.remove} ${row.supplier}`}>{k.remove}</Button>
            </div>
          )}
          footer={<>{k.footerTotal}: {formatMoney(SAMPLE_ROWS.reduce((sum, row) => sum + row.total, 0))}</>}
          actionsHeader={k.colActions}
        />
      </section>

      <section className="lh-card" aria-labelledby="kit-states" style={{ display: "grid", gap: "var(--lh-space-4)" }}>
        <h2 id="kit-states">{k.states}</h2>
        <EmptyState title={k.emptyTitle} body={k.emptyBody} action={<Button variant="primary">{k.emptyAction}</Button>} />
        <EmptyState tone="done" title={k.toastMessage} body={k.successText} />
        <LoadingState label={k.loadingLabel} rows={2} />
        <ErrorState title={k.stateErrorTitle} body={k.stateErrorBody} retry={{ label: ui.states.retry, onClick: () => toast.show({ message: k.toastMessage, tone: "info" }) }} />
      </section>

      <section className="lh-card" aria-labelledby="kit-patterns" style={{ display: "grid", gap: "var(--lh-space-4)" }}>
        <h2 id="kit-patterns">{k.patterns}</h2>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--lh-space-2)" }}>
          <Badge tone="positive">{k.badgePositive}</Badge>
          <Badge tone="negative">{k.badgeNegative}</Badge>
          <Badge tone="warning">{k.badgeWarning}</Badge>
          <Badge tone="neutral">{k.badgeNeutral}</Badge>
        </div>
        <Tabs label={k.tabsLabel} tabs={[{ id: "invoices", label: k.tabInvoices }, { id: "takings", label: k.tabTakings }, { id: "payouts", label: k.tabPayouts }]} value={tab} onChange={setTab} />
        <div role="tabpanel" aria-labelledby={`tab-${tab}`}><p>{k.tabPanel}: {tab}</p></div>
        <Chips label={k.chipsLabel} options={[{ value: "all", label: k.chipAll }, { value: "review", label: k.chipReview }, { value: "paid", label: k.chipPaid }]} value={chip} onChange={setChip} />
        <details className="lh-disclosure">
          <summary>{k.disclosure}</summary>
          <p>{k.disclosureBody}</p>
        </details>
        <div className="lh-inset">{k.inset}</div>
        <Rows label={k.tableCaption}>
          <Row title={SAMPLE_ROWS[0].supplier} detail={formatDate(SAMPLE_ROWS[0].due, locale)} amount={formatMoney(SAMPLE_ROWS[0].total)} href="/portfolio" />
          <Row title={SAMPLE_ROWS[1].supplier} detail={formatDate(SAMPLE_ROWS[1].due, locale)} badge={<Badge tone="warning">{k.badgeWarning}</Badge>} amount={formatMoney(SAMPLE_ROWS[1].total)} onSelect={() => setSheetOpen(true)} />
          <Row title={SAMPLE_ROWS[2].supplier} detail={formatDate(SAMPLE_ROWS[2].due, locale)} amount={formatMoney(SAMPLE_ROWS[2].total)} action={<RowMore name={SAMPLE_ROWS[2].supplier} actions={[{ label: k.edit, onSelect: () => toast.show({ message: k.toastMessage }) }, { label: k.open, href: "/portfolio" }]} />} />
          <Row title={SAMPLE_ROWS[3].supplier} detail={formatDate(SAMPLE_ROWS[3].due, locale)} amount={formatMoney(SAMPLE_ROWS[3].total)}><p>{k.disclosureBody}</p></Row>
        </Rows>
        <div className="lh-row-actions"><CopyButton text={formatMoney(SAMPLE_ROWS[0].total)} what={k.colTotal} /></div>
        <div className="lh-row-actions">
          <Button variant="secondary">{k.edit}</Button>
          <Button variant="quiet">{k.more}</Button>
        </div>
      </section>

      <section className="lh-card" aria-labelledby="kit-formats" style={{ marginTop: "var(--lh-space-6)" }}>
        <h2 id="kit-formats">{k.formats}</h2>
        <ul>
          <li>{formatMoney(619817)} · {formatMoney(-55219)}</li>
          <li>{formatDate("2026-12-07", locale)} · {formatDateTime("2026-07-01T12:00:00Z", locale)} · {formatMonth("2026-12", locale)}</li>
          <li>{formatDateRange("2026-04-01", "2026-06-30", locale)}</li>
          <li>{humanLabel("accountKey", "bank:00000000-0000-0000-0000-000000000000", locale)} · {humanLabel("closeCheck", "bank_reconciled", locale)} · {actorLabel("user-1", locale)}</li>
        </ul>
      </section>
      <CaptureKit />
    </div>
  );
}

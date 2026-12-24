-- Solo lectura. Probadas en PGlite: en un negocio sano no dan nada y encuentran cada caso fabricado.
-- Fallo 1: facturas con más dinero casado que su total
SELECT i.business_id, i.supplier, i.invoice_number, i.invoice_date, i.total, SUM(ABS(a.amount)) AS casado
FROM invoices i JOIN allocations a ON a.business_id = i.business_id AND a.item_id = i.id AND a.source = 'purchase_invoice'
GROUP BY i.business_id, i.id HAVING SUM(ABS(a.amount)) > i.total;
-- Fallo 3: reclamado más GST del que lleva el papel, o papel con más impuesto que el de Jersey
SELECT i.business_id, i.supplier, i.invoice_number, i.invoice_date, i.total, i.tax_amount AS papel, SUM(c.gst_amount) AS reclamado
FROM invoices i JOIN invoice_codings c ON c.business_id = i.business_id AND c.invoice_id = i.id AND c.gst_treatment = 'standard'
WHERE i.review_state = 'approved' AND i.voided_at IS NULL
GROUP BY i.business_id, i.id
HAVING SUM(c.gst_amount) > 0 AND (SUM(c.gst_amount) > COALESCE(i.tax_amount, 0) + 0.01 * COUNT(*) OR i.tax_amount > i.total * 5 / 105 + 0.10);
-- Fallo 8: pagada por el banco y además de otra manera
SELECT i.business_id, i.supplier, i.invoice_number, i.invoice_date, i.total, i.payment_status, SUM(ABS(a.amount)) AS casado
FROM invoices i JOIN allocations a ON a.business_id = i.business_id AND a.item_id = i.id AND a.source = 'purchase_invoice'
WHERE i.voided_at IS NULL
GROUP BY i.business_id, i.id
HAVING i.payment_status = 'paid_privately' OR (i.payment_status = 'unpaid' AND SUM(ABS(a.amount)) >= i.total)
  OR EXISTS (SELECT 1 FROM movements m WHERE m.business_id = i.business_id AND m.source_invoice_id = i.id AND m.origin = 'invoice' AND m.deleted_at IS NULL);
-- Fallo 9: anulada con una línea del banco todavía casada
SELECT DISTINCT i.business_id, i.supplier, i.invoice_number, i.invoice_date, i.total, m.movement_date AS linea_del, m.amount AS linea
FROM invoices i JOIN allocations a ON a.business_id = i.business_id AND a.item_id = i.id AND a.source = 'purchase_invoice'
JOIN movements m ON m.business_id = a.business_id AND m.id = a.movement_id AND m.deleted_at IS NULL
WHERE i.voided_at IS NOT NULL;
-- Fallo 10: pago que sigue en los libros sin existir ya
SELECT e.business_id, e.entry_date, e.narrative
FROM journal_entries e LEFT JOIN movements m ON m.business_id = e.business_id AND m.id = e.source_id
WHERE e.source_kind = 'movement' AND e.reverses_entry_id IS NULL AND (m.id IS NULL OR m.deleted_at IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM journal_entries r WHERE r.business_id = e.business_id AND r.reverses_entry_id = e.id);
-- Fallos 5 y 7: aprobadas que no están en los libros (esta no se probó con un caso fabricado, solo con el sano)
SELECT i.business_id, i.supplier, i.invoice_number, i.invoice_date, i.total
FROM invoices i WHERE i.review_state = 'approved' AND i.voided_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM journal_entries e WHERE e.business_id = i.business_id AND e.source_kind = 'purchase_invoice' AND e.source_id = i.id
    AND e.reverses_entry_id IS NULL AND NOT EXISTS (SELECT 1 FROM journal_entries r WHERE r.business_id = e.business_id AND r.reverses_entry_id = e.id));

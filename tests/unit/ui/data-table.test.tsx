import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { DataTable } from "@/ui/primitives/DataTable";

interface Row { id: string; name: string; amount: string }
const rows: Row[] = [{ id: "a", name: "Seaview Hotel", amount: "£10.00" }, { id: "b", name: "La Maison", amount: "£20.00" }];
const columns = [
  { key: "name", header: "Customer", cell: (row: Row) => row.name, primary: true },
  { key: "amount", header: "Amount", cell: (row: Row) => row.amount, align: "end" as const },
];

describe("DataTable", () => {
  it("renders one table with a caption, one th per column and one label per data cell", () => {
    const html = renderToStaticMarkup(<DataTable caption="Customers" columns={columns} rows={rows} rowKey={(row) => row.id} empty={<p>none</p>} />);
    expect(html.match(/<table/g)).toHaveLength(1);
    expect(html).toContain("<caption>Customers</caption>");
    expect(html.match(/<th /g)).toHaveLength(2);
    expect(html.match(/class="lh-table-label"/g)).toHaveLength(4);
    expect(html).toContain('role="table"');
    expect(html).toContain('role="columnheader"');
    expect(html).toContain('role="row"');
    expect(html).toContain('role="cell"');
    expect(html).toContain('role="region" aria-label="Customers"');
    expect(html).not.toContain("none");
  });

  it("renders the empty state instead of the table when there are no rows", () => {
    const html = renderToStaticMarkup(<DataTable caption="Customers" columns={columns} rows={[]} rowKey={(row) => row.id} empty={<p>none</p>} />);
    expect(html).toBe("<p>none</p>");
  });

  it("compact: marks the amount that goes beside the title and opens a row's detail under it, still as one table", () => {
    const html = renderToStaticMarkup(
      <DataTable compact caption="Customers" columns={[...columns, { key: "gst", header: "GST", cell: () => "£1.00", align: "end" as const }]} rows={rows} rowKey={(row) => row.id} empty={null} detail={(row) => row.id === "b" && <p>Editing {row.name}</p>} />,
    );
    // Without a column that says so, the last amount leads.
    expect(html.match(/lh-table-lead"><span class="lh-table-label" aria-hidden="true">GST/g)).toHaveLength(2);
    expect(html.match(/lh-table-detail/g)).toHaveLength(1);
    expect(html).toContain('<tr role="row" class="lh-table-detail"><td role="cell" colSpan="3"><p>Editing La Maison</p>');
    const chosen = renderToStaticMarkup(<DataTable compact caption="Customers" columns={[{ ...columns[1], lead: true }, { ...columns[1], key: "gst", header: "GST" }]} rows={rows} rowKey={(row) => row.id} empty={null} />);
    expect(chosen).toContain('lh-table-lead"><span class="lh-table-label" aria-hidden="true">Amount');
    expect(chosen).not.toContain('lh-table-lead"><span class="lh-table-label" aria-hidden="true">GST');
  });

  it("adds an actions column, a footer, a hidden caption and row test ids", () => {
    const html = renderToStaticMarkup(
      <DataTable caption="Customers" captionHidden columns={columns} rows={rows} rowKey={(row) => row.id} empty={null} actions={(row) => <button type="button">Open {row.name}</button>} footer="Total £30.00" rowTestId={(row) => `row-${row.id}`} actionsHeader="Actions" />,
    );
    expect(html).toContain('<caption class="sr-only">Customers</caption>');
    expect(html).toContain("Open Seaview Hotel");
    expect(html).toContain("<tfoot");
    expect(html).toContain("Total £30.00");
    expect(html).toContain('data-testid="row-a"');
    expect(html).toContain("Actions");
  });
});

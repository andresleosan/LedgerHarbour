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

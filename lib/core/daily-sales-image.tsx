import { ImageResponse } from "next/og";
import type { ReceiptRow } from "./daily-sales";

/*
 * The Daily Sales receipt as a PNG (2026-11-19), for Telegram. Drawn with
 * next/og (Satori): flexbox only, and no complex-script shaping — a Khmer
 * name would not render correctly.
 */

const WIDTH = 720;
const PAD = 36;

/** Each row kind's fixed height, so the image height is known up front. */
const HEIGHTS: Record<ReceiptRow["kind"], number> = {
  title: 52,
  text: 32,
  rule: 18,
  heading: 54,
  row: 36,
  total: 44,
};

export function receiptHeight(rows: ReceiptRow[]): number {
  return PAD * 2 + rows.reduce((sum, r) => sum + HEIGHTS[r.kind], 0);
}

function Row({ row }: { row: ReceiptRow }) {
  const height = HEIGHTS[row.kind];
  switch (row.kind) {
    case "title":
      return (
        <div style={{ display: "flex", height, justifyContent: "center", alignItems: "center", fontSize: 32, fontWeight: 700 }}>
          {row.text}
        </div>
      );
    case "rule":
      return (
        <div style={{ display: "flex", height, alignItems: "center" }}>
          <div style={{ display: "flex", width: "100%", borderTop: "2px solid #000" }} />
        </div>
      );
    case "text":
      return (
        <div style={{ display: "flex", height, alignItems: "center", fontSize: 22, color: "#333" }}>{row.text}</div>
      );
    case "heading":
      return (
        <div style={{ display: "flex", height, justifyContent: "center", alignItems: "flex-end", paddingBottom: 6, fontSize: 28, fontWeight: 700 }}>
          {row.text}
        </div>
      );
    case "row":
      return (
        <div style={{ display: "flex", height, alignItems: "center", fontSize: 24 }}>
          <div
            style={{
              display: "flex",
              flex: 1,
              paddingLeft: row.indent ? 24 : 0,
              overflow: "hidden",
              whiteSpace: "nowrap",
              textOverflow: "ellipsis",
            }}
          >
            {row.label}
          </div>
          {row.count != null ? (
            <div style={{ display: "flex", width: 90, justifyContent: "flex-end" }}>{row.count}</div>
          ) : null}
          <div style={{ display: "flex", width: 170, justifyContent: "flex-end" }}>{row.amount}</div>
        </div>
      );
    case "total":
      return (
        <div style={{ display: "flex", flexDirection: "column", height, justifyContent: "flex-end", fontSize: 24 }}>
          <div style={{ display: "flex", marginLeft: "45%", borderTop: "2px solid #000" }} />
          <div style={{ display: "flex", height: 36, alignItems: "center" }}>
            <div style={{ display: "flex", flex: 1, justifyContent: "flex-end", paddingRight: 24 }}>Total</div>
            <div style={{ display: "flex", width: 170, justifyContent: "flex-end" }}>{row.amount}</div>
          </div>
        </div>
      );
  }
}

/** The receipt as PNG bytes. */
export async function renderDailySalesPng(rows: ReceiptRow[]): Promise<ArrayBuffer> {
  const image = new ImageResponse(
    (
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          width: "100%",
          height: "100%",
          padding: PAD,
          backgroundColor: "#fff",
          color: "#000",
        }}
      >
        {rows.map((row, i) => (
          <Row key={i} row={row} />
        ))}
      </div>
    ),
    { width: WIDTH, height: receiptHeight(rows) },
  );
  return image.arrayBuffer();
}

import type { KmMessages } from "../../types";

export const payment: KmMessages["payment"] = {
  method: "វិធីបង់ប្រាក់",
  balance: "សមតុល្យ {amount}",
  bankAppHint: "ស្គែនដើម្បីទូទាត់តាមកម្មវិធីធនាគារសមាជិក",
  creditShort: "សមតុល្យក្រេឌីតមិនគ្រប់គ្រាន់",
  openFailed:
    "មិនអាចបើកទំព័របង់ប្រាក់ ABA បានទេ។ សូមពិនិត្យការតភ្ជាប់អ៊ីនធឺណិតរបស់អ្នក ហើយព្យាយាមម្តងទៀត។",
};

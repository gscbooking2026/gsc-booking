import type { KmMessages } from "../../types";

export const topup: KmMessages["topup"] = {
  heading: { before: "បញ្ចូល", accent: "ក្រេឌីត", after: "" },
  packageGroup: "កញ្ចប់បញ្ចូលក្រេឌីត",
  noPackages: "មិនមានកញ្ចប់បញ្ចូលក្រេឌីតនៅពេលនេះទេ។",
  startFailed: "មិនអាចចាប់ផ្តើមការបង់ប្រាក់បានទេ",
  packageLabel: "{name}{badge}៖ ទទួលបានក្រេឌីត {credits}{save}, ក្នុងតម្លៃ {price}",
  packageBadge: ", {badge}",
  packageSave: ", សន្សំ {bonus}",
  packageGet: "ទទួលបានក្រេឌីត {credits}",
  packageSaveShort: "សន្សំ {bonus}",
  cancelled: "បានបោះបង់ការបញ្ចូលក្រេឌីត។",
  ref: "លេខយោង៖ {tranId}",
  failedHeading: { before: "ការបញ្ចូលក្រេឌីត", accent: "បរាជ័យ", after: "" },
  failed: "ការបង់ប្រាក់របស់អ្នកមិនបានជោគជ័យទេ។",
  expired: "កូដ QR បានផុតកំណត់។",
  error: "មានបញ្ហាកើតឡើង។ សូមព្យាយាមម្តងទៀត។",
  successHeading: { before: "", accent: "អរគុណ!", after: "" },
  added: "បានបញ្ចូលក្រេឌីត {amount} ទៅសមតុល្យរបស់អ្នក។",
  paid: "បានបង់ប្រាក់",
  newBalance: "សមតុល្យថ្មី",
};

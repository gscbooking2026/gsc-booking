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
  confirmingHeading: { before: "កំពុងបញ្ជាក់", accent: "ការបង់ប្រាក់", after: "" },
  confirmingLabel: "កំពុងបញ្ជាក់ការបង់ប្រាក់",
  cancel: "បោះបង់ការបញ្ចូលក្រេឌីត",
  cancelled: "បានបោះបង់ការបញ្ចូលក្រេឌីត។",
  stillConfirming:
    "ដំណើរការនេះចំណាយពេលយូរជាងធម្មតា — យើងកំពុងរង់ចាំការបញ្ជាក់ពីធនាគារនៅឡើយ។ អ្នកមិនចាំបាច់ធ្វើអ្វីទេ ទំព័រនេះនឹងអាប់ដេតដោយស្វ័យប្រវត្តិ។",
  resumed:
    "យើងកំពុងរង់ចាំធនាគារបញ្ជាក់ការបង់ប្រាក់របស់អ្នកនៅឡើយ។ ទំព័រនេះនឹងអាប់ដេតដោយស្វ័យប្រវត្តិ ពេល ABA បញ្ជាក់រួច។",
  scanQr:
    "សូមស្កេនកូដ QR ដើម្បីបង់ {amount} តាម ABA Mobile ឬកម្មវិធីធនាគារណាមួយដែលស្កេន KHQR បាន។ ទំព័រនេះនឹងអាប់ដេតដោយស្វ័យប្រវត្តិ ពេល ABA បញ្ជាក់រួច។",
  finishInAba:
    "សូមបង់ {amount} ឲ្យចប់នៅទំព័របង់ប្រាក់ ABA រួចត្រឡប់មកទីនេះវិញ។ ទំព័រនេះនឹងអាប់ដេតដោយស្វ័យប្រវត្តិ ពេល ABA បញ្ជាក់រួច។",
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

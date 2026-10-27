import type { KmMessages } from "../../types";

export const cancel: KmMessages["cancel"] = {
  headingStart: { before: "បោះបង់", accent: "ការកក់?", after: "" },
  headingReason: { before: "ហេតុអ្វីបានជាចង់", accent: "បោះបង់", after: "?" },
  headingConfirm: { before: "តើអ្នក", accent: "ប្រាកដ", after: "ទេ?" },
  step: "ជំហានទី {step} នៃ 3",
  continue: "បន្ត",
  pickOne: "សូមជ្រើសរើសមូលហេតុមួយ ដើម្បីបន្ត។",
  reasonGroup: "មូលហេតុនៃការបោះបង់",
  tellUs: "សូមប្រាប់យើងពីមូលហេតុ",
  optional: "(ស្រេចចិត្ត)",
  placeholder: "សរសេរមូលហេតុរបស់អ្នក",
  refund: "អ្នកនឹងទទួលបាន {amount} វិញជាក្រេឌីត។",
  cancelling: "កំពុងបោះបង់…",
  confirm: "បោះបង់ការកក់",
  reasons: {
    plansChanged: "ប្តូរគម្រោង",
    wrongTime: "កក់ខុសម៉ោង",
    weatherOrHealth: "អាកាសធាតុ ឬបញ្ហាសុខភាព",
    otherReason: "ផ្សេងៗ",
  },
};

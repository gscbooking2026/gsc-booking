import type { KmMessages } from "../../types";

export const book: KmMessages["book"] = {
  durationHeading: { before: "រយៈពេល និង", accent: "ទីលាន", after: "" },
  addOnsHeading: { before: "ជ្រើស", accent: "សេវាបន្ថែម", after: "" },
  summaryHeading: { before: "", accent: "សង្ខេប", after: "ការកក់" },
  court: {
    step: "កក់ទីលាន",
    courtType: "ប្រភេទទីលាន",
    pickDate: "ជ្រើសរើសថ្ងៃ",
    chooseTime: "ជ្រើសរើសម៉ោង",
    startTime: "ម៉ោងចាប់ផ្តើម",
    continue: "បន្ត",
  },
  duration: {
    step: "ជំហានទី {n} នៃ {total}",
    select: "ជ្រើសរើសរយៈពេល",
    decrease: "បន្ថយរយៈពេល 30 នាទី",
    increase: "បង្កើនរយៈពេល 30 នាទី",
    endsAt: "ចប់នៅម៉ោង {time} — ទីលានខាងក្រោមបង្ហាញថាទំនេរ ឬអត់ ពេញរយៈពេលនេះ។",
    chooseCourt: "ជ្រើសរើសទីលាន",
    noneSelected: "មិនទាន់ជ្រើសរើស",
    noneFit: "គ្មានទីលានទំនេរពេញរយៈពេលនេះទេ — សូមជ្រើសរើសរយៈពេលខ្លីជាងនេះ។",
    notAvailable: "មិនទំនេរ",
    continueToPayment: "បន្តទៅបង់ប្រាក់",
  },
  summary: {
    enterCode: "បញ្ចូលកូដ (ស្រេចចិត្ត)",
    apply: "ប្រើ",
    remove: "ដកចេញ",
    branch: "សាខា",
    dateTime: "ថ្ងៃ និងម៉ោង",
    duration: "រយៈពេល",
    promoCodeWithCode: "កូដបញ្ចុះតម្លៃ ({code})",
    total: "សរុប",
    paymentReceived: "បានទទួលការបង់ប្រាក់ហើយ — ការកក់លេខ {no} បានបញ្ជាក់រួចរាល់។",
  },
  addOns: {
    title: "សេវាបន្ថែម",
    add: "បន្ថែម",
    done: "រួចរាល់ · {amount}",
    decrease: "ដក {name} មួយ",
    increase: "បន្ថែម {name} មួយទៀត",
    line: "{name} ×{qty}",
    summaryLine: "{name} (x{qty})",
    lineHours: "{name} ×{qty} · {hours} ម៉ោង",
    perHour: "{price} / ម៉ោង",
  },
  // Customer note on the summary step (2026-11-20).
  note: {
    label: "កំណត់សម្គាល់ (មិនបាច់ក៏បាន)",
    placeholder: "អ្វីដែលបុគ្គលិកគួរដឹង",
  },
  receipt: {
    lineItem: "1x ទីលាន · {duration}",
    promo: "បញ្ចុះតម្លៃ",
    promoWithCode: "បញ្ចុះតម្លៃ · {code}",
    total: "សរុប",
    home: "ទំព័រដើម",
  },
  credited: {
    heading: { before: "ប្រាក់បានចូលជា", accent: "ក្រេឌីត", after: "" },
    creditedToBalance: "បានបញ្ចូលទៅសមតុល្យរបស់អ្នក",
    bookAgain: "កក់ម្តងទៀត",
    holdExpiredBody:
      "ពេលរក្សាទីលានទុកឲ្យអ្នកបានផុតកំណត់ មុនពេលយើងទទួលបានការបញ្ជាក់ការបង់ប្រាក់ ដូច្នេះយើងបានបើកទីលាននោះឲ្យទំនេរវិញ ហើយបញ្ចូលប្រាក់ជាក្រេឌីតទៅសមតុល្យរបស់អ្នកជំនួស។",
    reasonLabel: "មូលហេតុ",
    holdExpiredReason: "ពេលរក្សាទីលានបានផុតកំណត់ មុនពេលបញ្ជាក់ការបង់ប្រាក់",
    balanceSpentBody:
      "ក្រេឌីតរបស់អ្នកត្រូវបានប្រើលើការកក់មួយទៀតដែលបង់ប្រាក់រួចមុន ដូច្នេះយើងមិនបានកាត់ក្រេឌីតសម្រាប់ការកក់នេះទេ ហើយប្រាក់ដែលអ្នកបានបង់ ក៏បានចូលសមតុល្យរបស់អ្នកវិញជាក្រេឌីតដែរ។ ទីលាននេះមិនបានកក់ឲ្យអ្នកទេ។",
    yourCreditsLabel: "ក្រេឌីតរបស់អ្នក",
    creditsNotTaken: "មិនបានកាត់ — នៅក្នុងសមតុល្យរបស់អ្នកដដែល",
    unknownBody:
      "យើងមិនអាចយកប្រាក់ដែលអ្នកបានបង់ ទៅប្រើសម្រាប់ការកក់នោះបានទេ ដូច្នេះយើងបានបញ្ចូលប្រាក់នោះជាក្រេឌីតទៅសមតុល្យរបស់អ្នកជំនួសវិញ។ ទីលាននេះមិនបានកក់ឲ្យអ្នកទេ។",
  },
  errors: {
    timedOut:
      "អស់ពេលបង់ប្រាក់ហើយ ទីលានត្រូវបានបើកឲ្យទំនេរវិញ។ បើអ្នកបានបង់រួចហើយ ប្រាក់នឹងចូលជាក្រេឌីតរបស់អ្នក។",
    paymentFailed: "ការបង់ប្រាក់មិនបានជោគជ័យទេ។ សូមព្យាយាមម្តងទៀត។",
    promoFailed: "មិនអាចប្រើកូដនេះបានទេ។",
    courtTaken: "ទីលាននេះទើបតែមានគេកក់ហើយ — សូមត្រឡប់ក្រោយ ហើយជ្រើសរើសទីលានផ្សេង។",
    createFailed: "ការកក់មិនបានជោគជ័យទេ។",
  },
};

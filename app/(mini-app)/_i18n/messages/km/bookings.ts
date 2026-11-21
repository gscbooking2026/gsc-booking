import type { KmMessages } from "../../types";

export const bookings: KmMessages["bookings"] = {
  title: { before: "", accent: "ការកក់", after: "របស់ខ្ញុំ" },
  detailTitle: { before: "", accent: "ការកក់", after: "របស់ខ្ញុំ" },
  tabs: { upcoming: "នឹងមកដល់", past: "កន្លងមក" },
  empty: "មិនទាន់មានការកក់នៅឡើយទេ។",
  loading: "កំពុងផ្ទុក…",
  showMore: "បង្ហាញបន្ថែម",
  showing: "បង្ហាញ {shown} ក្នុងចំណោម {total}",
  today: "ថ្ងៃនេះ",
  tomorrow: "ថ្ងៃស្អែក",
  hoursCount: { other: "{count} ម៉ោង" },
  timeLeft: "នៅសល់ពេល {left}",
  cancelled: "បានបោះបង់ការកក់។",
  cancelledRefund: "បានបោះបង់ការកក់។ យើងបានសង {amount} វិញជាក្រេឌីត។",
  errors: {
    loadFailed: "មិនអាចផ្ទុកការកក់បានទេ។",
    cancelFailed: "មិនអាចបោះបង់ការកក់នេះបានទេ។",
  },
  card: {
    viewTicket: "មើលសំបុត្រការកក់លេខ {no}",
    waiting: "កំពុងរង់ចាំការបញ្ជាក់ការបង់ប្រាក់",
    payAtCounter: "សូមបង់ប្រាក់នៅបញ្ជរ ពេលអ្នកមកដល់",
    locked: "ចាប់ផ្តើមក្នុងពេលតិចជាង 2 ម៉ោងទៀត — មិនអាចបោះបង់បានទេ",
  },
  ticket: {
    yourCourt: "ទីលានរបស់អ្នក",
    branch: "សាខា៖",
    court: "ទីលាន៖",
    date: "ថ្ងៃ៖",
    time: "ម៉ោង៖",
    duration: "រយៈពេល៖",
    bookingId: "លេខកូដការកក់",
  },
  detail: {
    // The customer's own note from booking (2026-11-20).
    note: "កំណត់សម្គាល់",
    notTicketable: "មានតែការកក់ដែលបានបញ្ជាក់ប៉ុណ្ណោះ ទើបមានសំបុត្រ។",
    notFound: "រកមិនឃើញការកក់នេះទេ។",
  },
};

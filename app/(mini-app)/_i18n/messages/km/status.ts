import type { KmMessages } from "../../types";

export const status: KmMessages["status"] = {
  pending: "កំពុងរង់ចាំ",
  unpaid: "មិនទាន់បង់ប្រាក់",
  paid: "បានបង់ប្រាក់",
  completed: "បានបញ្ចប់",
  cancelled: "បានបោះបង់",
  expired: "ផុតកំណត់",
  failed: "បរាជ័យ",
  refunded: "បានសងប្រាក់វិញ",
};

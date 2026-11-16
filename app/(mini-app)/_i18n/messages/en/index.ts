import { common } from "./common";
import { nav } from "./nav";
import { home } from "./home";
import { book } from "./book";
import { payment } from "./payment";
import { topup } from "./topup";
import { bookings } from "./bookings";
import { cancel } from "./cancel";
import { status } from "./status";
import { profile } from "./profile";
import { errors } from "./errors";
import { modify } from "./modify";

export const en = {
  common,
  nav,
  home,
  book,
  payment,
  topup,
  bookings,
  cancel,
  status,
  profile,
  errors,
  modify,
} as const;

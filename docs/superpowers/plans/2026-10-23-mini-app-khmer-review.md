# Mini App Khmer review

Every piece of Mini App text in English and Khmer, side by side, for your final sign-off: 166 rows in 11 groups. The three-pass Khmer expert review (AI reviewers) has already been applied. The findings that were not applied are listed at the end, each with its reason.

How to read it:

- **Key** is where the text lives in code: `book.summary.total` is in `messages/km/book.ts`, under `summary.total`. Search for a key to find the screen that uses it.
- `{amount}`, `{time}`, `{no}` and the like are filled in by the app, for example $12.00, 6:00 PM or GSC-0228.
- Plural rows show `one / other` in English. Khmer has a single form.
- Headings show `before · [accent] · after`. The part in [brackets] is the gradient-coloured word, and Khmer joins the parts without spaces.
- ␠ marks a space at the start or end of a text.
- Credit is **ក្រេឌីត** everywhere, never ឥណទាន. Grand Sports, ABA, KHQR, Telegram and branch and court names stay in English. Digits stay 1, 2, 3.

The agreed Khmer terms are in `app/(mini-app)/_i18n/glossary.md`.

## common

| Key | English | Khmer |
| --- | --- | --- |
| `common.done` | Done | រួចរាល់ |
| `common.back` | Back | ត្រឡប់ក្រោយ |
| `common.cancel` | Cancel | បោះបង់ |
| `common.tryAgain` | Try again | ព្យាយាមម្តងទៀត |
| `common.loading` | Loading | កំពុងផ្ទុក |
| `common.credit` | Credit | ក្រេឌីត |
| `common.cash` | Cash | សាច់ប្រាក់ |
| `common.promoCode` | Promo code | កូដបញ្ចុះតម្លៃ |
| `common.pay` | Pay | បង់ប្រាក់ |
| `common.processing` | Processing… | កំពុងដំណើរការ… |
| `common.close` | Close | បិទ |
| `common.paidBy` | Paid by {methods} | បានបង់តាម {methods} |
| `common.listAnd` | ␠&␠ | ␠និង␠ |

## nav

| Key | English | Khmer |
| --- | --- | --- |
| `nav.back` | Back | ត្រឡប់ក្រោយ |
| `nav.home` | Home | ទំព័រដើម |
| `nav.bookings` | Bookings | ការកក់ |

## home

| Key | English | Khmer |
| --- | --- | --- |
| `home.title` | BOOK A · [COURT] | កក់ · [ទីលាន] |
| `home.openUntil` | {branch} · Open until {time} | {branch} · បើកដល់ម៉ោង {time} |
| `home.chooseLanguage` | Choose language | ជ្រើសរើសភាសា |
| `home.myProfile` | My profile | ប្រវត្តិរូបរបស់ខ្ញុំ |
| `home.chooseBranch` | Choose a branch to book | ជ្រើសរើសសាខាដើម្បីកក់ |
| `home.bookCourtAt` | Book a court at {branch} | កក់ទីលាននៅ {branch} |
| `home.courts` | {count} court / {count} courts | {count} ទីលាន |
| `home.yourUpcoming` | Your Upcoming | ការកក់ដែលនឹងមកដល់ |
| `home.seeAll` | See all | មើលទាំងអស់ |
| `home.noUpcoming` | No upcoming sessions. Pick a branch above to grab a court. | មិនមានការកក់ដែលនឹងមកដល់ទេ។ សូមជ្រើសរើសសាខាខាងលើ ដើម្បីកក់ទីលាន។ |
| `home.welcomeBack` | Welcome back | សូមស្វាគមន៍ |
| `home.topUpCredit` | Top up credit | បញ្ចូលក្រេឌីត |
| `home.topUpCreditBalance` | Top up credit, balance {amount} | បញ្ចូលក្រេឌីត សមតុល្យ {amount} |
| `home.minus` | minus {value} | ដក {value} |

## book

| Key | English | Khmer |
| --- | --- | --- |
| `book.durationHeading` | DURATION & · [COURTS] | រយៈពេល និង · [ទីលាន] |
| `book.summaryHeading` | BOOKING · [SUMMARY] | [សង្ខេប] · ការកក់ |
| `book.court.step` | BOOK A COURT | កក់ទីលាន |
| `book.court.courtType` | Court type | ប្រភេទទីលាន |
| `book.court.pickDate` | Pick a date | ជ្រើសរើសថ្ងៃ |
| `book.court.chooseTime` | Choose a time | ជ្រើសរើសម៉ោង |
| `book.court.startTime` | Start time | ម៉ោងចាប់ផ្តើម |
| `book.court.continue` | Continue | បន្ត |
| `book.duration.step` | STEP {n} OF {total} | ជំហានទី {n} នៃ {total} |
| `book.duration.select` | Select duration | ជ្រើសរើសរយៈពេល |
| `book.duration.decrease` | Decrease duration by 30 minutes | បន្ថយរយៈពេល 30 នាទី |
| `book.duration.increase` | Increase duration by 30 minutes | បង្កើនរយៈពេល 30 នាទី |
| `book.duration.endsAt` | Ends at {time} — courts below show availability for the full block. | ចប់នៅម៉ោង {time} — ទីលានខាងក្រោមបង្ហាញថាទំនេរ ឬអត់ ពេញរយៈពេលនេះ។ |
| `book.duration.chooseCourt` | Choose a court | ជ្រើសរើសទីលាន |
| `book.duration.noneSelected` | None selected | មិនទាន់ជ្រើសរើស |
| `book.duration.noneFit` | No courts fit that duration — try a shorter block. | គ្មានទីលានទំនេរពេញរយៈពេលនេះទេ — សូមជ្រើសរើសរយៈពេលខ្លីជាងនេះ។ |
| `book.duration.notAvailable` | Not available | មិនទំនេរ |
| `book.duration.continueToPayment` | Continue to payment | បន្តទៅបង់ប្រាក់ |
| `book.summary.enterCode` | Enter code (optional) | បញ្ចូលកូដ (ស្រេចចិត្ត) |
| `book.summary.apply` | Apply | ប្រើ |
| `book.summary.remove` | Remove | ដកចេញ |
| `book.summary.branch` | Branch | សាខា |
| `book.summary.dateTime` | Date & time | ថ្ងៃ និងម៉ោង |
| `book.summary.promoCodeWithCode` | Promo code ({code}) | កូដបញ្ចុះតម្លៃ ({code}) |
| `book.summary.total` | Total | សរុប |
| `book.summary.paymentReceived` | Payment received — booking {no} is confirmed. | បានទទួលការបង់ប្រាក់ហើយ — ការកក់លេខ {no} បានបញ្ជាក់រួចរាល់។ |
| `book.receipt.lineItem` | 1x Court · {duration} | 1x ទីលាន · {duration} |
| `book.receipt.promo` | Promo | បញ្ចុះតម្លៃ |
| `book.receipt.promoWithCode` | Promo · {code} | បញ្ចុះតម្លៃ · {code} |
| `book.receipt.total` | Total | សរុប |
| `book.receipt.home` | Home | ទំព័រដើម |
| `book.credited.heading` | YOU'VE BEEN · [CREDITED] | ប្រាក់បានចូលជា · [ក្រេឌីត] |
| `book.credited.creditedToBalance` | Credited to your balance | បានបញ្ចូលទៅសមតុល្យរបស់អ្នក |
| `book.credited.bookAgain` | Book again | កក់ម្តងទៀត |
| `book.credited.holdExpiredBody` | That hold on the court lapsed before your payment was confirmed, so we released it and credited your account instead. | ពេលរក្សាទីលានទុកឲ្យអ្នកបានផុតកំណត់ មុនពេលយើងទទួលបានការបញ្ជាក់ការបង់ប្រាក់ ដូច្នេះយើងបានបើកទីលាននោះឲ្យទំនេរវិញ ហើយបញ្ចូលប្រាក់ជាក្រេឌីតទៅសមតុល្យរបស់អ្នកជំនួស។ |
| `book.credited.reasonLabel` | Reason | មូលហេតុ |
| `book.credited.holdExpiredReason` | Hold expired before payment confirmed | ពេលរក្សាទីលានបានផុតកំណត់ មុនពេលបញ្ជាក់ការបង់ប្រាក់ |
| `book.credited.balanceSpentBody` | Your credits went to another booking that finished paying first, so we didn't take them for this one — and the money you paid is back in your balance as credit. This court wasn't booked. | ក្រេឌីតរបស់អ្នកត្រូវបានប្រើលើការកក់មួយទៀតដែលបង់ប្រាក់រួចមុន ដូច្នេះយើងមិនបានកាត់ក្រេឌីតសម្រាប់ការកក់នេះទេ ហើយប្រាក់ដែលអ្នកបានបង់ ក៏បានចូលសមតុល្យរបស់អ្នកវិញជាក្រេឌីតដែរ។ ទីលាននេះមិនបានកក់ឲ្យអ្នកទេ។ |
| `book.credited.yourCreditsLabel` | Your credits | ក្រេឌីតរបស់អ្នក |
| `book.credited.creditsNotTaken` | Not taken — still in your balance | មិនបានកាត់ — នៅក្នុងសមតុល្យរបស់អ្នកដដែល |
| `book.credited.unknownBody` | We couldn't put this payment towards that booking, so we credited your account instead. This court wasn't booked. | យើងមិនអាចយកប្រាក់ដែលអ្នកបានបង់ ទៅប្រើសម្រាប់ការកក់នោះបានទេ ដូច្នេះយើងបានបញ្ចូលប្រាក់នោះជាក្រេឌីតទៅសមតុល្យរបស់អ្នកជំនួសវិញ។ ទីលាននេះមិនបានកក់ឲ្យអ្នកទេ។ |
| `book.errors.timedOut` | Payment time ran out and the court was released. If you already paid, it will arrive as credit. | អស់ពេលបង់ប្រាក់ហើយ ទីលានត្រូវបានបើកឲ្យទំនេរវិញ។ បើអ្នកបានបង់រួចហើយ ប្រាក់នឹងចូលជាក្រេឌីតរបស់អ្នក។ |
| `book.errors.paymentFailed` | That payment didn't go through. Try again? | ការបង់ប្រាក់មិនបានជោគជ័យទេ។ សូមព្យាយាមម្តងទៀត។ |
| `book.errors.promoFailed` | Couldn't apply that code. | មិនអាចប្រើកូដនេះបានទេ។ |
| `book.errors.courtTaken` | That court was just taken — go back and pick another. | ទីលាននេះទើបតែមានគេកក់ហើយ — សូមត្រឡប់ក្រោយ ហើយជ្រើសរើសទីលានផ្សេង។ |
| `book.errors.createFailed` | Failed to create booking. | ការកក់មិនបានជោគជ័យទេ។ |

## payment

| Key | English | Khmer |
| --- | --- | --- |
| `payment.method` | Payment Method | វិធីបង់ប្រាក់ |
| `payment.balance` | Balance {amount} | សមតុល្យ {amount} |
| `payment.bankAppHint` | ABA or any bank app | ABA ឬកម្មវិធីធនាគារណាមួយ |
| `payment.creditShort` | Not enough credits balance | សមតុល្យក្រេឌីតមិនគ្រប់គ្រាន់ |
| `payment.openFailed` | Couldn't open the ABA checkout. Check your connection and try again. | មិនអាចបើកទំព័របង់ប្រាក់ ABA បានទេ។ សូមពិនិត្យការតភ្ជាប់អ៊ីនធឺណិតរបស់អ្នក ហើយព្យាយាមម្តងទៀត។ |

## topup

| Key | English | Khmer |
| --- | --- | --- |
| `topup.heading` | Top up · [credits] | បញ្ចូល · [ក្រេឌីត] |
| `topup.packageGroup` | Top-up package | កញ្ចប់បញ្ចូលក្រេឌីត |
| `topup.noPackages` | No top-up packages are available right now. | មិនមានកញ្ចប់បញ្ចូលក្រេឌីតនៅពេលនេះទេ។ |
| `topup.startFailed` | Could not start the payment | មិនអាចចាប់ផ្តើមការបង់ប្រាក់បានទេ |
| `topup.packageLabel` | {name}{badge}: get {credits} credits{save}, for {price} | {name}{badge}៖ ទទួលបានក្រេឌីត {credits}{save}, ក្នុងតម្លៃ {price} |
| `topup.packageBadge` | , {badge} | , {badge} |
| `topup.packageSave` | , save {bonus} | , សន្សំ {bonus} |
| `topup.packageGet` | Get {credits} credits | ទទួលបានក្រេឌីត {credits} |
| `topup.packageSaveShort` | save {bonus} | សន្សំ {bonus} |
| `topup.confirmingHeading` | Confirming · [payment] | កំពុងបញ្ជាក់ · [ការបង់ប្រាក់] |
| `topup.confirmingLabel` | Confirming payment | កំពុងបញ្ជាក់ការបង់ប្រាក់ |
| `topup.cancel` | Cancel top-up | បោះបង់ការបញ្ចូលក្រេឌីត |
| `topup.cancelled` | Top-up cancelled. | បានបោះបង់ការបញ្ចូលក្រេឌីត។ |
| `topup.stillConfirming` | This is taking longer than usual — we're still confirming with the bank. No need to do anything; this updates by itself. | ដំណើរការនេះចំណាយពេលយូរជាងធម្មតា — យើងកំពុងរង់ចាំការបញ្ជាក់ពីធនាគារនៅឡើយ។ អ្នកមិនចាំបាច់ធ្វើអ្វីទេ ទំព័រនេះនឹងអាប់ដេតដោយស្វ័យប្រវត្តិ។ |
| `topup.resumed` | We're still confirming your payment with the bank. This updates by itself once ABA confirms. | យើងកំពុងរង់ចាំធនាគារបញ្ជាក់ការបង់ប្រាក់របស់អ្នកនៅឡើយ។ ទំព័រនេះនឹងអាប់ដេតដោយស្វ័យប្រវត្តិ ពេល ABA បញ្ជាក់រួច។ |
| `topup.scanQr` | Scan the QR code to pay {amount} with ABA Mobile or any KHQR banking app — this updates by itself once ABA confirms. | សូមស្កេនកូដ QR ដើម្បីបង់ {amount} តាម ABA Mobile ឬកម្មវិធីធនាគារណាមួយដែលស្កេន KHQR បាន។ ទំព័រនេះនឹងអាប់ដេតដោយស្វ័យប្រវត្តិ ពេល ABA បញ្ជាក់រួច។ |
| `topup.finishInAba` | Finish paying {amount} in the ABA checkout, then come back here — this updates by itself once ABA confirms. | សូមបង់ {amount} ឲ្យចប់នៅទំព័របង់ប្រាក់ ABA រួចត្រឡប់មកទីនេះវិញ។ ទំព័រនេះនឹងអាប់ដេតដោយស្វ័យប្រវត្តិ ពេល ABA បញ្ជាក់រួច។ |
| `topup.ref` | Ref: {tranId} | លេខយោង៖ {tranId} |
| `topup.failedHeading` | Top-up · [failed] | ការបញ្ចូលក្រេឌីត · [បរាជ័យ] |
| `topup.failed` | Your payment didn't go through. | ការបង់ប្រាក់របស់អ្នកមិនបានជោគជ័យទេ។ |
| `topup.expired` | The QR code has expired. | កូដ QR បានផុតកំណត់។ |
| `topup.error` | Something went wrong. Please try again. | មានបញ្ហាកើតឡើង។ សូមព្យាយាមម្តងទៀត។ |
| `topup.successHeading` | Thank · [you!] | [អរគុណ!] |
| `topup.added` | {amount} in credits added to your balance. | បានបញ្ចូលក្រេឌីត {amount} ទៅសមតុល្យរបស់អ្នក។ |
| `topup.paid` | Paid | បានបង់ប្រាក់ |
| `topup.newBalance` | New balance | សមតុល្យថ្មី |

## bookings

| Key | English | Khmer |
| --- | --- | --- |
| `bookings.title` | MY · [BOOKINGS] | [ការកក់] · របស់ខ្ញុំ |
| `bookings.detailTitle` | MY · [BOOKING] | [ការកក់] · របស់ខ្ញុំ |
| `bookings.tabs.upcoming` | Upcoming | នឹងមកដល់ |
| `bookings.tabs.past` | Past | កន្លងមក |
| `bookings.empty` | Nothing here yet. | មិនទាន់មានការកក់នៅឡើយទេ។ |
| `bookings.loading` | Loading… | កំពុងផ្ទុក… |
| `bookings.showMore` | Show more | បង្ហាញបន្ថែម |
| `bookings.showing` | Showing {shown} of {total} | បង្ហាញ {shown} ក្នុងចំណោម {total} |
| `bookings.today` | Today | ថ្ងៃនេះ |
| `bookings.tomorrow` | Tomorrow | ថ្ងៃស្អែក |
| `bookings.hoursCount` | {count} hour / {count} hours | {count} ម៉ោង |
| `bookings.timeLeft` | Time left {left} | នៅសល់ពេល {left} |
| `bookings.cancelled` | Booking cancelled. | បានបោះបង់ការកក់។ |
| `bookings.cancelledRefund` | Booking cancelled. {amount} returned to your credit. | បានបោះបង់ការកក់។ យើងបានសង {amount} វិញជាក្រេឌីត។ |
| `bookings.errors.loadFailed` | Failed to load bookings. | មិនអាចផ្ទុកការកក់បានទេ។ |
| `bookings.errors.cancelFailed` | Couldn't cancel that booking. | មិនអាចបោះបង់ការកក់នេះបានទេ។ |
| `bookings.card.viewTicket` | View ticket for {no} | មើលសំបុត្រការកក់លេខ {no} |
| `bookings.card.waiting` | Waiting for payment confirmation | កំពុងរង់ចាំការបញ្ជាក់ការបង់ប្រាក់ |
| `bookings.card.payAtCounter` | Pay at the counter when you arrive | សូមបង់ប្រាក់នៅបញ្ជរ ពេលអ្នកមកដល់ |
| `bookings.card.locked` | Starts in less than 2h — cancel locked | ចាប់ផ្តើមក្នុងពេលតិចជាង 2 ម៉ោងទៀត — មិនអាចបោះបង់បានទេ |
| `bookings.ticket.yourCourt` | Your court | ទីលានរបស់អ្នក |
| `bookings.ticket.branch` | Branch: | សាខា៖ |
| `bookings.ticket.court` | Court: | ទីលាន៖ |
| `bookings.ticket.date` | Date: | ថ្ងៃ៖ |
| `bookings.ticket.time` | Time: | ម៉ោង៖ |
| `bookings.ticket.bookingId` | Booking ID | លេខកូដការកក់ |
| `bookings.detail.notTicketable` | Only confirmed bookings have a ticket to show. | មានតែការកក់ដែលបានបញ្ជាក់ប៉ុណ្ណោះ ទើបមានសំបុត្រ។ |
| `bookings.detail.notFound` | This booking can't be found. | រកមិនឃើញការកក់នេះទេ។ |

## cancel

| Key | English | Khmer |
| --- | --- | --- |
| `cancel.headingStart` | Cancel · [booking?] | បោះបង់ · [ការកក់?] |
| `cancel.headingReason` | Why are you · [cancelling?] | ហេតុអ្វីបានជាចង់ · [បោះបង់] · ? |
| `cancel.headingConfirm` | Are you · [sure?] | តើអ្នក · [ប្រាកដ] · ទេ? |
| `cancel.step` | Step {step} of 3 | ជំហានទី {step} នៃ 3 |
| `cancel.continue` | Continue | បន្ត |
| `cancel.pickOne` | Pick one to continue. | សូមជ្រើសរើសមូលហេតុមួយ ដើម្បីបន្ត។ |
| `cancel.reasonGroup` | Reason for cancelling | មូលហេតុនៃការបោះបង់ |
| `cancel.tellUs` | Tell us why | សូមប្រាប់យើងពីមូលហេតុ |
| `cancel.optional` | (optional) | (ស្រេចចិត្ត) |
| `cancel.placeholder` | Type your reason | សរសេរមូលហេតុរបស់អ្នក |
| `cancel.refund` | Refund {amount} as credit. | អ្នកនឹងទទួលបាន {amount} វិញជាក្រេឌីត។ |
| `cancel.cancelling` | Cancelling… | កំពុងបោះបង់… |
| `cancel.confirm` | Cancel booking | បោះបង់ការកក់ |
| `cancel.reasons.plansChanged` | Plans changed | ប្តូរគម្រោង |
| `cancel.reasons.wrongTime` | Booked the wrong time | កក់ខុសម៉ោង |
| `cancel.reasons.weatherOrHealth` | Weather or health | អាកាសធាតុ ឬបញ្ហាសុខភាព |
| `cancel.reasons.otherReason` | Other | ផ្សេងៗ |

## status

| Key | English | Khmer |
| --- | --- | --- |
| `status.pending` | Pending | កំពុងរង់ចាំ |
| `status.unpaid` | Unpaid | មិនទាន់បង់ប្រាក់ |
| `status.paid` | Paid | បានបង់ប្រាក់ |
| `status.completed` | Completed | បានបញ្ចប់ |
| `status.cancelled` | Cancelled | បានបោះបង់ |
| `status.expired` | Expired | ផុតកំណត់ |
| `status.failed` | Failed | បរាជ័យ |
| `status.refunded` | Refunded | បានសងប្រាក់វិញ |

## profile

| Key | English | Khmer |
| --- | --- | --- |
| `profile.title` | MY · [PROFILE] | [ប្រវត្តិរូប] · របស់ខ្ញុំ |
| `profile.name` | Name | ឈ្មោះ |
| `profile.telegramId` | Telegram ID | Telegram ID |
| `profile.notLinked` | Not linked | មិនទាន់ភ្ជាប់ |

## errors

| Key | English | Khmer |
| --- | --- | --- |
| `errors.requestFailed` | Request to {url} failed ({status}) | សំណើទៅ {url} បរាជ័យ ({status}) |

## Findings not applied

Three independent AI review passes, each briefed as a native Khmer localization expert, checked every string: A for naturalness and tone, B for consistency and the glossary, C for meaning and UI fit. They made 94 findings, none of high severity, and the rows above already include the result. A key flagged by two or more reviewers was always changed, a single medium finding was applied, and a single low finding was applied only when it clearly helped.

Not applied (3, all single-reviewer, low):

- `book.summary.enterCode` (A): "(បើមាន)" for "(optional)". It conflicts with the glossary, where "optional" is ស្រេចចិត្ត everywhere (B), and `cancel.optional` now uses it too.
- `bookings.card.waiting` (A): "កំពុងរង់ចាំបញ្ជាក់ការបង់ប្រាក់". Not a clear gain: the verb form can read as the customer waiting to confirm, while the current noun form says plainly that the confirmation is pending.
- `topup.failedHeading` (C): drop ការ ("បញ្ចូលក្រេឌីតបរាជ័យ"). Not a clear gain: the heading already fits, and the ការ noun form matches the other top-up strings (`topup.cancel`, `topup.cancelled`).

Applied with a change:

- `topup.packageLabel` (A): the noun now comes before the amount, but the comma before ក្នុងតម្លៃ stays. Without it, "សន្សំ $2.00 ក្នុងតម្លៃ $10.00" reads as "save $2.00 for the price of $10.00".
- `book.errors.createFailed` (A): uses មិនបានជោគជ័យ, not មិនបានសម្រេច, because the glossary term for "didn't go through" is មិនបានជោគជ័យ.
- `bookings.card.viewTicket` (A): adds លេខ ("ការកក់លេខ {no}"), the same pattern as `book.summary.paymentReceived` (C).
- `topup.resumed` (A): keeps នៅឡើយ for the English "still".
- Glossary "court hold" (B): recorded as ពេលរក្សាទីលាន, not ការរក្សាទុកទីលាន. A and C showed that any form keeping រក្សាទុក together still reads as "Save".
- Glossary "time (a span)" (B): recorded as ពេល / ពេលវេលា, because the applied texts say អស់ពេល and នៅសល់ពេល.

Where reviewers disagreed on a key (key changed; these parts were not used):

- `book.duration.endsAt`: A's word order (ទំនេរ ឬអត់ ពេញរយៈពេលនេះ) used. C's ទាំងមូល wasn't needed, because ពេញរយៈពេលនេះ already removes the "full-time" reading. A's shorter ចប់ម៉ោង wasn't used, so ចប់នៅម៉ោង stays.
- `book.summary.paymentReceived`: A's ហើយ and បានបញ្ជាក់រួចរាល់ merged with C's លេខ. A's បានទទួលប្រាក់ wasn't used, so ការបង់ប្រាក់ (glossary "payment") stays.
- `book.credited.holdExpiredBody`: merged the ពេលរក្សាទីលាន hold term (A, C), A's ទុកឲ្យអ្នក and "មុនពេលយើងទទួលបានការបញ្ជាក់", B's សមតុល្យ and C's single វិញ. A's អស់ wasn't used: ផុតកំណត់ is the glossary's "expired", and a test pins it on this text. B's ការរក្សាទុកទីលាន wasn't used either (it still reads as "Save").
- `book.credited.holdExpiredReason`: C's wording used. A's អស់ពេល… wasn't used (the glossary's "expired" is ផុតកំណត់), and neither was B's ការរក្សាទុកទីលាន (it still reads as "Save").
- `book.errors.paymentFailed`: merged A's dropped នោះ, A and C's polite សូម… sentence, and B's មិនបានជោគជ័យ (glossary). Not used: មិនបានសម្រេច (A, C) and B's question form.
- `bookings.tabs.upcoming`: A's នឹងមកដល់ used, not C's នាពេលខាងមុខ. It pairs with កន្លងមក and reads naturally in the Home sentences too.
- `cancel.headingReason`: A's "ហេតុអ្វីបានជាចង់" used, not C's "ហេតុអ្វីបានជាអ្នក". Dropping អ្នក and asking about the wish is softer, and the heading is shorter.
- `payment.openFailed`: all three agreed on ទំព័របង់ប្រាក់ ABA. Merged with C's ការតភ្ជាប់អ៊ីនធឺណិត plus របស់អ្នក (A). Not used: A's bare អ៊ីនធឺណិត and B's bare ការតភ្ជាប់.
- `topup.stillConfirming`: C's subject ដំណើរការនេះ, then A's wording. A's added បន្តិច ("a bit") wasn't used because it isn't in the English. C's ដោយខ្លួនឯង wasn't kept: ដោយស្វ័យប្រវត្តិ is now the glossary term.
- `topup.added`: A's active wording used, with the noun before the amount. B's passive form wasn't used. ទៅក្នុង shortened to ទៅ to match `book.credited.creditedToBalance`.

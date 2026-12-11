# Pipeline HQ

An all-in-one lead and customer platform for a service business: contacts,
pipeline, two-way messaging, forms, booking, automation and reporting, on
accounts the business owns.

The plan, feature map and roadmap live in the project's spec document. This
repository holds the code.

## What is here

| Path | What it is |
| --- | --- |
| `src/` | The web app (Next.js, TypeScript). |
| `db/migrations/` | The database, as ordered SQL files. They run on any Postgres 16+ host (Neon, Supabase or a plain server). |
| `tests/` | Automatic checks. They run against a real Postgres database. |
| `reference/` | The public API specification the data model is measured against. |

## How correctness is checked

Four test files run on every change:

- `tests/conformance.test.ts` compares each table with the reference
  specification. Every field the specification defines must be a column or be
  listed with the place it lives instead.
- `tests/security.test.ts` signs in as different people and confirms nobody
  can read or change another business's records, that a user limited to
  "assigned data only" sees only their own, and that every table is protected.
- `tests/migrations.test.ts` checks that the database can be built from
  scratch, that building it twice changes nothing, and that it leaves a host's
  own login functions alone.
- `tests/records.test.ts` checks the rules on records themselves: phone
  format, re-import without duplicates, pipeline stage rules, and that every
  change is written to the event log.

## This repository is public

Only code, tests and the public reference specification belong here. Customer
records, exports from other systems, API keys and `.env` files are never
committed. `.gitignore` blocks the usual file types, and every change is
checked by `scripts/check-no-private-data.sh` and a secret scanner. Test data
is invented.

## Running it

```bash
npm install
npm run dev        # the app, at http://localhost:3000
npm test           # needs Postgres 16+; see below
npm run lint
DATABASE_URL=... npm run db:migrate   # bring a database up to date (production deploys do this on their own)
npm run typecheck
```

Tests create and drop their own throwaway databases. They connect with
`TEST_DATABASE_URL`, which defaults to
`postgres://postgres:postgres@localhost:5432/postgres`.

## Reference material

`reference/openapi` and `reference/webhook-events` are copied unchanged from
[GoHighLevel/highlevel-api-docs](https://github.com/GoHighLevel/highlevel-api-docs)
(commit `0af86a4`, 19 June 2026), which its publisher released under CC0 1.0;
the licence text is in `reference/LICENSE`. They are used as a data-model
reference only. This product is independent and is not affiliated with or
endorsed by HighLevel.

## Settings the app needs

Set these where the app is hosted, never in this repository:

- `DATABASE_URL`: the Postgres connection string.
- `BETTER_AUTH_SECRET` (optional): a long random value that signs sessions. Without it the app derives one from `DATABASE_URL`.
- `BETTER_AUTH_URL`: the app's own address, for example `https://app.example.com`.
- Google sign-in (optional): `GOOGLE_SIGNIN_CLIENT_ID` and `GOOGLE_SIGNIN_CLIENT_SECRET` from a Google Cloud "Web application" OAuth client (separate from the Gmail and Calendar client in `GOOGLE_CLIENT_ID`) whose redirect URI is `<BETTER_AUTH_URL>/api/auth/callback/google`, plus `GOOGLE_IOS_CLIENT_ID` from an "iOS" OAuth client (bundle ID `com.fineservicesllc.pipelinehq`) for the iPhone app. The same iOS client ID goes in the GitHub repository variable `GOOGLE_IOS_CLIENT_ID`, which the TestFlight build needs.
- Apple sign-in (optional): `APPLE_SERVICES_ID`, `APPLE_TEAM_ID`, `APPLE_KEY_ID` and `APPLE_PRIVATE_KEY` (the whole "Sign in with Apple" `.p8` key). The Services ID's return URL is `<BETTER_AUTH_URL>/api/auth/callback/apple`.
- Google and Apple only sign in people who already have an account with the same email; they never create one.

The first visit opens a one-time setup screen that creates the first account.
After that, public sign-up is off.

## Facebook lead forms

Settings, Facebook leads connects one Facebook Page. Meta calls
`/api/facebook/webhook` when a lead form is submitted; the app stores the
notice, reads the answers from the Graph API and adds a contact, its ad source,
a note with the answers and an opportunity on the chosen stage.

Connecting: an admin saves the Meta app's ID and secret once, then presses
Connect with Facebook. `/api/facebook/oauth/start` sends them to Facebook with
a one-time value held in a cookie; `/api/facebook/oauth/callback` checks that
value, trades the code for a long-lasting token, reads their Pages and connects
the Page (asking which one when there are several). The app secret and Page
tokens live only in the database, in tables signed-in users cannot read, and
are sent to Meta in a request body or header, never in an address.

In the Meta app: Webhooks, Page, `leadgen` takes the callback URL and verify
token shown on that screen; Facebook Login for Business, Settings takes the
redirect address; App settings takes the privacy policy address (`/privacy`,
a public page whose business details come from the database). The app needs
`leads_retrieval`, `pages_manage_metadata`, `pages_show_list`,
`pages_read_engagement` and `ads_management`, and must be published for real
leads to arrive.

## Conversations

One thread per contact holds every text, email and internal comment
(`src/lib/conversations.ts`, screen at `/conversations`).

- Internal comments work now. Texts and emails need a delivery service, and
  none is connected yet: `configuredSenders()` returns nothing, so sending is
  refused with a plain message and nothing is saved.
- A message is saved as `pending` before it leaves, then marked `sent` or
  `failed` with the reason.
- Nothing goes to a contact on do not disturb, or one who replied STOP to a
  text (START turns texts back on).
- `receiveMessage` files an incoming message under the matching contact,
  creates the contact when the sender is new, and files a repeat delivery once.
- The database, not the screen, stops a signed-in person from forging an
  incoming or already-sent message, and from editing or deleting any message.

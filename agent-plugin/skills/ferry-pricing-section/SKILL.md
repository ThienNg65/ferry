---
name: ferry-pricing-section
description: 'Build or change the #pricing section of the Ferry website (ferry-website repo, Nuxt 4 + Nuxt UI) with Paddle.js checkout, PPP price preview, seat stepper and the "Resend my key" form, hidden behind the NUXT_PUBLIC_PADDLE_* flag. Use for any work on Ferry pricing cards, Paddle checkout on ferryssh.com, or the website license resend form.'
---

# Ferry website pricing section

The full spec is §5.3 of `docs/superpowers/specs/2026-12-05-paddle-sandbox-pricing-design.md` in the `ferry` repo (sibling of `ferry-website`). Read it before you start. Strings and features come from `ferry/docs/superpowers/specs/pricing-feature-matrix.json`. For generic Paddle.js questions use Paddle's `paddle-checkout-web` and `paddle-pricing-pages` skills or the Paddle docs MCP if available.

## Where it goes

- `ferry-website/app/components/PricingSection.vue`, root element `id="pricing"` (Ferry's Upgrade dialog links to `https://www.ferryssh.com/pricing`).
- Placed in `ferry-website/app/pages/index.vue` after `CompareTable`, before `DownloadPanel`.
- Work on branch `pricing-sandbox` cut from ferry-website `main`, not from `feat/redesign-tasteskill`.
- Styling: `main`'s Nuxt UI plus `app/assets/css/main.css`, per `DESIGN.md`, `docs/STYLING_GUIDE.md` and `docs/COMPONENT_GUIDE.md`, in Ferry's own colours. `main` has no `public/assets/` design-system CSS. Light and dark. Read `DESIGN.md` before writing markup.
- The implementation plan is `ferry/docs/superpowers/plans/2026-12-05-paddle-sandbox-pricing.md` (Tasks 1 to 4).

## The flag (most important rule)

Config lives in `nuxt.config.ts` `runtimeConfig.public`, set per Vercel environment:
`NUXT_PUBLIC_PADDLE_ENV`, `NUXT_PUBLIC_PADDLE_CLIENT_TOKEN`, `NUXT_PUBLIC_PADDLE_PRICE_PERSONAL`, `NUXT_PUBLIC_PADDLE_PRICE_COMMERCIAL`, `NUXT_PUBLIC_LICENSE_API_URL`.

If any one is missing, render nothing: no section, no nav link to it, and Paddle.js is never requested. Production has none set today, so its output must stay the same. Keep this check in one small pure function and unit-test it.

## Behaviour

- **Cards:** the ChatGPT-style upgrade card layout and the exact copy are in spec §5.3 "Layout" and the "Copy" table; use them word for word from one file, `app/data/pricing-cards.ts`. A Personal | Business switch shows Free + Pro Personal or Free + Pro Commercial; the Pro card is highlighted with a "Recommended" badge; the Commercial seat stepper (1 to 50, default 1) sits in the badge slot. Ferry's own colours, no copied brand assets.
- **Paddle.js:** client-only, from `https://cdn.paddle.com/paddle/v2/paddle.js`, only when the flag is on. `Paddle.Environment.set('sandbox')` when `PADDLE_ENV=sandbox`, then `Paddle.Initialize({ token, eventCallback })`. Load late enough to protect Core Web Vitals (idle or near viewport).
- **Price preview:** show PPP prices from Paddle price preview (struck-through $29 when lower). If preview fails or is slow, show the static $29 / $59 and keep Buy working.
- **Checkout:** Personal `Paddle.Checkout.open({ items: [{ priceId, quantity: 1 }] })`; Commercial with the stepper quantity.
- **After `checkout.completed`:** inline message "Payment received. Your license key is on its way to <email>. Open Ferry → Settings → License to activate."
- **Sandbox banner:** when `PADDLE_ENV=sandbox`, a clear "Test mode, use a Paddle test card" banner.
- **Resend my key:** email form, `POST ${LICENSE_API_URL}/license/resend` with `{ email }`. Always show "If that address has a purchase, the key is on its way." On 429 show "Too many requests. Try again in an hour." Any other failure: "Something went wrong. Try again later." The Worker accepts only one origin (`RESEND_ORIGIN_ALLOW`), the stable Vercel branch alias for sandbox.
- **Compare every feature** link under the cards expands the matrix table, collapsed by default.
- **Accessibility:** keyboard-usable buttons, stepper and form, visible labels.

## Tests (no test calls Paddle)

- Flag: hidden when any one of the five values is missing; shown when all are set.
- Price fallback: preview error → static prices; Paddle.js load failure → Buy disabled with the "couldn't load" message.
- `cardsFor('personal')` → Free + Pro Personal; `cardsFor('business')` → Free + Pro Commercial.
- Resend form: 200 → generic message; 429 → rate-limit message; network error → generic message.

## Never

- Never put a client token, price id or Worker URL in source as a default: they come only from env.
- Never load Paddle.js or render the section when the flag is off.
- Never set Vercel Production env vars; the owner turns production on.
- Never enter real card data; sandbox uses Paddle's published test cards.

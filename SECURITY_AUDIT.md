# Cosmetic House LK Security Review

**Review date:** 2026-12-01  
**Scope:** Public storefront source, Node backend, WhatsApp/Meta webhook services, social automation runner, and AWS provisioning scripts in this repository.

## Executive summary

A source-level security review identified several high-impact authorization and input-handling weaknesses. Defensive changes have been committed to the repository. The live backend could not be reached from the available test network, so deployment and runtime verification remain outstanding. Do not treat this source review as a certification or as proof that the production service is already patched.

## Findings and source fixes

| Severity | Finding | Source remediation |
|---|---|---|
| High | Admin authorization previously allowed access when `ADMIN_PIN` was empty | Admin API now fails closed; PIN comparison is constant-time and has a basic attempt limit |
| High | Customer cart, wishlist, profile and order-history APIs relied on a supplied phone/email as identity | These routes now require a short-lived server-issued bearer session bound to the authenticated contact |
| High | Checkout accepted prices and totals supplied by the browser | Public checkout prices are resolved from the backend product catalog; totals and delivery are recalculated server-side |
| High | PayHere callback verification did not compare the merchant ID, stored order amount and currency | Callback now checks merchant ID, signature, LKR currency and the stored order total before marking an order paid |
| High | Meta webhook POST routes did not verify the Meta request signature | WhatsApp and Facebook/Instagram webhook POST routes now require a valid `X-Hub-Signature-256` using `META_APP_SECRET` |
| Medium | Customer-controlled text could be inserted into storefront HTML | Escaped customer messages, reviews, order references, cart labels and dynamic product content before HTML rendering; image paths are allowlisted |
| Medium | Public order and OTP endpoints could be abused for repeated submissions | Added basic per-IP rate limits and request body size limits |
| Medium | Manual order creation was publicly callable | Manual order submissions now require the admin PIN |
| Medium | Social automation queue mutation was unauthenticated | Queue writes now require `Authorization: Bearer <AUTOMATION_API_TOKEN>` |
| High | AWS provisioning script exposed SSH to the whole internet | Script now requires `SSH_CIDR`, revokes broad IPv4/IPv6 SSH rules, and restricts SSH to the supplied range |

## Required production configuration

Set these as private environment variables on the active backend host. Use unique randomly generated values; do not commit them to GitHub or put them in browser JavaScript.

- `ADMIN_PIN`
- `META_APP_SECRET`
- `WHATSAPP_VERIFY_TOKEN`
- `META_VERIFY_TOKEN`
- `AUTOMATION_API_TOKEN` (if the social automation runner is deployed)

The Render blueprint now declares the Meta app secret for both bot services. The AWS provisioning template intentionally leaves the security-critical values blank so it cannot deploy predictable example secrets.

After configuring the values, update the corresponding webhook verify tokens in Meta. A missing Meta app secret intentionally causes webhook POST requests to be rejected.

## Deployment and verification still required

1. The website source points its API configuration to the separate AWS backend host. Pull the latest `main` branch on that server and restart the WhatsApp and social services after reviewing the changes.
2. Configure the new environment variables in the active host before expecting customer sessions, admin access or Meta webhooks to work.
3. Test customer login, OTP verification, profile save, cart/wishlist sync, order creation, PayHere sandbox checkout and Meta webhook delivery after deployment.
4. Verify response headers on the actual storefront and backend. GitHub Pages does not provide the same arbitrary response-header controls as a configurable reverse proxy; deploy HSTS, CSP, frame restrictions, MIME sniffing protection and referrer policy at the hosting/CDN layer where supported.
5. Confirm the AWS security group allows SSH only from the operator's IP range and that no old broad SSH rule remains.

Read-only checks against the documented backend host could not be completed from the available network because the proxy could not establish a connection. No destructive tests, password guessing, payment transactions, customer-data extraction or denial-of-service tests were performed.

## Automated checks

A GitHub Actions workflow was added to run Node.js syntax checks across JavaScript files and Bash syntax checks across shell scripts on pushes and pull requests. Its first successful run must be confirmed in the repository's Actions tab.

# Move a storefront to shop.example.com

Keep `www.example.com` serving the live site. Rehearse the DinkusKit store on
`shop.example.com`, then move only the catalog URLs you have verified. The
home page, articles and other unmoved pages stay on `www`. This is a manual
runbook; DinkusGuide does not change DNS, routes or payments.

**Stop before live checkout.** The documented [Payments Authorize.net adapter](https://github.com/dinkuskit/payments/blob/b013514f8f8fb69ded86bbf9b0e9b8201ce1d5ae/docs/authorize-net.md)
is test-only. Keep taking real orders on the existing site. Rehearse sharing
in the sandbox; do not switch shoppers or publish permanent redirects until
the installed release explicitly supports live gateway sharing, both stores
pass the isolation checks below and the operator approves cutover.

## 1. Run the stores side by side

- [ ] Save the current DNS, routing, navigation, canonical, robots and sitemap
  settings. Record who can pause checkout and restore the old routes.
- [ ] Add only the `shop` DNS record specified by the new host. Check that
  HTTPS works with a valid certificate for `shop` and that the apex and `www`
  still reach the existing site. Set the new store's public origin to
  `https://shop.example.com`; check links and checkout return URLs in a browser.
- [ ] Restrict preview access to testers. Keep preview URLs out of sitemaps
  and public navigation. If a duplicate product must be publicly browsable,
  disable checkout there and point its canonical at the matching live page.
  A canonical is a search hint, not access control.
- [ ] In one browser, visit both stores. Confirm carts and sessions stay
  separate; check for parent-domain cookies. Match products and variants by
  stable IDs. Keep one stock authority and one live checkout per item. Leave
  existing orders, returns and in-flight carts with the original store.

## 2. Rehearse the redirect map

Combine the old sitemap, catalog export, landing pages and inbound links.
Include alternate paths and query strings that identify products. Map each
old URL to its closest equivalent, not the home page. For example:

```csv
old_url,status,target_url
https://www.example.com/item?id=blue,301,https://shop.example.com/products/blue-mug
https://www.example.com/mugs,301,https://shop.example.com/collections/mugs
https://www.example.com/retired-set,410,
```

Test the rules on a preview of the old host, then repeat on the public hosts
at cutover. For each row, inspect the first GET without following redirects
(replace the example URL):

```sh
curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' 'https://www.example.com/item?id=blue'
```

Expect `301` and the mapped target for a move. GET that destination
directly: expect `200`, the right item or collection and no further redirect.
Fail on loops, chains, generic error pages or a different variant. A retired
item with no replacement should return `404` or `410` without a redirect.
Exclude checkout, account, payment return and webhook routes from these rules.

For the first row, the final page's HTML `<head>` should contain one canonical:

```html
<link rel="canonical" href="https://shop.example.com/products/blue-mug">
```

## 3. Verify Authorize.net isolation in the sandbox

Connect a test copy of the old integration and the new store to the **same
sandbox account**. Leave the production account, its mode and webhooks alone.
Set DinkusKit Payments to **test**. The [Authorize.net testing guide](https://developer.authorize.net/hello_world/testing_guide.html)
calls for **Live Mode inside the sandbox account** so transactions are saved
for lookup. Gateway Test Mode returns a zero transaction ID and cannot prove
reconciliation. Confirm both test integrations use sandbox endpoints and test
data only; disable real fulfillment and customer messages.

- [ ] **Separate order IDs.** In reconciliation records, use store plus order
  ID (for example, `legacy:42` and `shop:42`). Keep the gateway transaction ID
  and checkout attempt with each record. Reserve a distinct legacy invoice
  prefix such as `LEG-`. Keep Payments' `refId` and `order.invoiceNumber` intact;
  do not replace them with the display order number.
- [ ] **Separate webhooks.** Keep the legacy receiver and use the Payments
  service's `POST /v1/webhooks/authorize-net/{siteId}` for the new site.
  Subscriptions can receive events for both stores. Verify each receiver
  checks `X-ANET-Signature` on the original body and matches the signed
  `merchantReferenceId` to its store and attempt before updating records. A valid
  signature alone does not identify the store. Check [delivery history](https://developer.authorize.net/api/reference/features/webhooks.html)
  for retries or disabled endpoints.
- [ ] **Prove both directions.** Place a synthetic order on each store with
  the same local order number. Confirm only the originating store records
  each payment. Replay a notification: the same `notificationId` must not
  create another order or fulfillment. A bad signature must be rejected.
- [ ] **Check outcomes.** For an approval, verify Payments' transaction lookup
  and exactly one paid TEST order in Commerce. A browser return or webhook
  alone is not proof. A decline must not create a paid order. Close the tab
  before returning from payment and check that lookup still resolves the
  attempt. Reconcile unknown outcomes before retrying or shipping. If either store
  processes the other's events, stop; do not share the live gateway.

## 4. Cut over only after the live checkout gate passes

- [ ] Pause catalog edits and new legacy checkouts for the moving items.
  Let open checkouts finish or expire, reconcile pending payments and sync stock.
  Keep the old order records and callback handlers reachable.
- [ ] Open the approved storefront. Remove preview access restrictions and
  `noindex` from public catalog pages, including `X-Robots-Tag` headers. Check
  each host's `/robots.txt`: crawlers must reach old redirects and new pages.
- [ ] Switch moved pages to absolute, self-referencing canonical tags. Update
  navigation and internal links to point directly to them. Enable the mapped
  301s and rerun every row. Check unmoved pages still return `200` on `www`.
- [ ] Regenerate each host's sitemap with its own indexable canonical URLs.
  Remove moved URLs from the old sitemap. Check each `Sitemap:` entry in
  `robots.txt` and submit the updated sitemaps in Search Console.
- [ ] Monitor checkout failures, unmatched payments, webhook retries, crawl
  errors and selected canonicals on both hosts. Keep working redirects for
  [at least a year](https://developers.google.com/search/docs/crawling-indexing/site-move-with-url-changes).

**Rollback:** On broken checkout, misrouted payments or failed URL checks,
pause new sales on `shop`. Reconcile orders and stock before reopening the
old checkout. Restore the saved routes, links, canonicals, robots and sitemaps.
Keep `shop` reachable for cached 301s and outstanding orders; do not add a
reverse redirect that could loop. Keep both receivers running for late events.

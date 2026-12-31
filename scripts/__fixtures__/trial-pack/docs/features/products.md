# Products contract

| | |
|---|---|
| Pack and version | `our-shop` `0.0.0` |
| Feature code | `PRODUCTS` (case ids `TC-PRODUCTS-NN`) |
| Routes | `/` |
| Sources | the application's source, `apps/our-shop/service/server.mjs` |
| Intake date | 2026-12-31 |

## Purpose

As a visitor, I see the products on sale and search them by name.

## Business rules

| ID | Rule | Source |
|---|---|---|
| REQ-PRODUCTS-01 | The page lists every product with its price and says how many there are. | the application's source |
| REQ-PRODUCTS-02 | A search shows only the products whose name holds the text, in any case, and says how many. | the application's source |
| REQ-PRODUCTS-03 | A search that no name holds says "No product matches your search." and shows no list. | the application's source |

## Quality dimensions

| Dimension | Applies? | Expected, or why not |
|---|---|---|
| responsive | n/a | one column at every width |
| perf | n/a | the page has no loading state |
| security | n/a | the headers sweep covers what the server sends |
| layout | n/a | the page has no design of its own |
| navigation | n/a | the application has one page |
| a11y | n/a | the accessibility sweep covers the page |
| content | n/a | the products are fixed |

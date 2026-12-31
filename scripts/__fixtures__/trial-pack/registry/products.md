---
feature: PRODUCTS
title: Products
routes: [/]
contract: docs/features/products.md
actors: [anonymous]
dimensions:
  responsive: 'n/a: one column at every width'
  perf: 'n/a: the page has no loading state'
  security: 'n/a: the headers sweep covers what the server sends'
  layout: 'n/a: the page has no design of its own'
  navigation: 'n/a: the application has one page'
  a11y: 'n/a: the accessibility sweep covers the page'
  content: 'n/a: the products are fixed'
---

# Products cases

## Cases

| ID | Title | Requirement | Technique | Priority | Tags | Devices | Status | Spec | Defect |
|---|---|---|---|---|---|---|---|---|---|
| TC-PRODUCTS-01 | the page lists the 3 products, each with its price, and says "3 products" | REQ-PRODUCTS-01 | use-case | high | @smoke | all | automated | specs/products/products.spec.ts |  |
| TC-PRODUCTS-02 | a search for "MUG" shows the 2 mugs only and says "2 products" | REQ-PRODUCTS-02 | equivalence-partition | medium | @regression | all | automated | specs/products/products.spec.ts |  |
| TC-PRODUCTS-03 | a search for "lamp" says "No product matches your search." and shows no list | REQ-PRODUCTS-03 | equivalence-partition | medium | @regression | all | automated | specs/products/products.spec.ts |  |

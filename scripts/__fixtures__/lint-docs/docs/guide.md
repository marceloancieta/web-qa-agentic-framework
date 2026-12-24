# Guide

## Usage

Back to the [readme](../README.md), on to [first steps](other.md#first-steps) and the
[second setup](other.md#setup-1), or [this section](#usage).

A [missing page](missing.md) is reported. <!-- expect-finding: broken-link -->
A [missing anchor](#install) is reported. <!-- expect-finding: broken-link -->
A [wrong anchor elsewhere](other.md#last-steps) is reported. <!-- expect-finding: broken-link -->
A [web page](https://playwright.dev/docs/locators) and [mail](mailto:team@example.test) are not read.
A link in code, `[x](nowhere.md)`, is not read.

```md
[inside a fence](also-nowhere.md)
```

## Wording

The locator advice is copied from the Playwright docs. <!-- expect-finding: public-wording -->
The contrast table was ported from the WCAG quick reference. <!-- expect-finding: public-wording -->
The rule reports phrases such as "copied from" and `carried over`: quoted, they are mentions.
Reporting from the field and supporting tools are fine words.

## Tables

| Dimension | Applies? | Why |
|---|:-:|---|
| perf | n/a | no loading state |
| a11y | n/a: no page of its own | <!-- expect-finding: table-cells -->
| content | applies | long texts | extra | <!-- expect-finding: table-cells -->
| layout | `a\|b` | an escaped pipe stays in its cell |
| security | applies | |

```md
| A | B |
|---|---|
| a row in a fence is not read |
```

| A line of its own that is no table |

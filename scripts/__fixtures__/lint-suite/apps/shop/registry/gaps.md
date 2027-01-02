---
feature: GAPS
title: Known gaps that exist on some devices
routes: [/#/menu]
dimensions:
  responsive: 'n/a: not in this example'
  perf: 'n/a: not in this example'
  security: 'n/a: not in this example'
  layout: 'n/a: not in this example'
  navigation: 'n/a: not in this example'
  a11y: 'n/a: not in this example'
  content: 'n/a: not in this example'
---

# Gaps by device

## Cases

| ID | Title | Requirement | Technique | Priority | Tags | Devices | Status | Spec | Defect |
|---|---|---|---|---|---|---|---|---|---|
| TC-GAPS-01 | the same list in both, in another order | | use-case | low | @regression @known-gap | all | automated | specs/gaps.spec.ts | BUG-1 (mobile, webkit) |
| TC-GAPS-02 | everywhere in both, beside another key | | use-case | low | @regression @known-gap | all | automated | specs/gaps.spec.ts | BUG-7, BUG-1 |
| TC-GAPS-03 | the cell gives no list | | use-case | low | @regression @known-gap | all | automated | specs/gaps.spec.ts | BUG-1 |
| TC-GAPS-04 | the cell gives another list | | use-case | low | @regression @known-gap | all | automated | specs/gaps.spec.ts | BUG-1 (webkit) |
| TC-GAPS-05 | the arm gives no list | | use-case | low | @regression @known-gap | all | automated | specs/gaps.spec.ts | BUG-1 (webkit) |
| TC-GAPS-06 | a name that is no device | | use-case | low | @regression @known-gap | all | automated | specs/gaps.spec.ts | BUG-1 (safari) | <!-- expect-finding: known-gap-devices -->
| TC-GAPS-07 | a device the case leaves out | | use-case | low | @regression @known-gap @mobile-only | mobile-only: the menu is a drawer | automated | specs/gaps.spec.ts | BUG-1 (desktop) | <!-- expect-finding: known-gap-devices -->
| TC-GAPS-08 | the list is a constant | | use-case | low | @regression @known-gap | all | automated | specs/gaps.spec.ts | BUG-1 (webkit) |
| TC-GAPS-09 | the test does not arm the gap | | use-case | low | @regression | all | automated | specs/gaps.spec.ts | BUG-1 (webkit) | <!-- expect-finding: known-gap-devices -->
| TC-GAPS-10 | the cell does not cite the key | | use-case | low | @regression @known-gap | all | automated | specs/gaps.spec.ts | |
| TC-GAPS-11 | two arms of one key are one list | | use-case | low | @regression @known-gap | all | automated | specs/gaps.spec.ts | BUG-1 (webkit, device:tablet) |
| TC-GAPS-13 | armed for a defect that comes and goes | | use-case | low | @regression @intermittent-gap | all | automated | specs/intermittent.spec.ts | BUG-1 |
| TC-GAPS-14 | the same on one engine | | use-case | low | @regression @intermittent-gap | all | automated | specs/intermittent.spec.ts | BUG-1 (webkit) |
| TC-GAPS-15 | the tag without the arm | | use-case | low | @regression @intermittent-gap | all | automated | specs/intermittent.spec.ts | BUG-1 |
| TC-GAPS-16 | the arm without the tag | | use-case | low | @regression | all | automated | specs/intermittent.spec.ts | BUG-1 |
| TC-GAPS-17 | a day that does not exist | | use-case | low | @regression @intermittent-gap | all | automated | specs/intermittent.spec.ts | BUG-1 |
| TC-GAPS-18 | no limit | | use-case | low | @regression @intermittent-gap | all | automated | specs/intermittent.spec.ts | BUG-1 |
| TC-GAPS-19 | terms from a constant | | use-case | low | @regression @intermittent-gap | all | automated | specs/intermittent.spec.ts | BUG-1 |
| TC-GAPS-20 | both arms in one case | | use-case | low | @regression @known-gap @intermittent-gap | all | automated | specs/intermittent.spec.ts | BUG-1 |
| TC-GAPS-21 | another list of devices than the cell | | use-case | low | @regression @intermittent-gap | all | automated | specs/intermittent.spec.ts | BUG-1 |
| TC-GAPS-12 | designed before its spec exists | | use-case | low | @regression @known-gap | all | approved | | BUG-1 (webkit) |

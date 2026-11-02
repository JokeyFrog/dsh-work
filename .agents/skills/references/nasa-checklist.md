# NASA SE Handbook Compliance Checklist

Based on NASA/SP-2016-6105 Rev2 — NASA Systems Engineering Handbook.

## Table of Contents
- [Key Principles](#key-principles)
- [Checklist Table](#checklist-table)
- [Usage Guide](#usage-guide)

---

## Key Principles

| Principle | Handbook Section | Summary |
|-----------|-----------------|---------|
| Requirements traceability | 4.2 | Every requirement traces to design, implementation, and verification |
| CI identification | 6.6 | New components must be identified in Configuration Item list |
| N-squared interface analysis | 4.4 | New interfaces between components must be documented |
| Verification & Validation | 6.3 | Every requirement has a measurable pass/fail criterion |
| Minimal change | 5.4 | Prefer smallest change set that satisfies requirements |
| Risk management | 6.4 | Identified risks with mitigation plans |
| Technical reviews | 6.5 | Formal review gates at key lifecycle points |

## Checklist Table

Use this table in every review. Fill Status column with: Pass / Fail / N/A / Partial.

| # | NASA Principle | Section | Check | Status | Notes |
|---|---------------|---------|-------|--------|-------|
| 1 | **Requirements traceability** | 4.2 | Each new feature/change traces to a PRD requirement | | |
| 2 | **Requirements traceability** | 4.2 | Each requirement has acceptance criteria | | |
| 3 | **CI identification** | 6.6 | New components listed in architecture document component registry | | |
| 4 | **CI identification** | 6.6 | Removed/deprecated components marked in registry | | |
| 5 | **Interface documentation** | 4.4 | New interfaces documented (API contracts, data formats) | | |
| 6 | **Interface documentation** | 4.4 | N-squared matrix updated if new module interactions exist | | |
| 7 | **Verification** | 6.3 | Each requirement has at least one test case | | |
| 8 | **Verification** | 6.3 | Test cases have quantifiable pass/fail criteria | | |
| 9 | **Verification** | 6.3 | Test coverage includes error/edge cases | | |
| 10 | **Minimal change** | 5.4 | No unnecessary files, abstractions, or dependencies added | | |
| 11 | **Minimal change** | 5.4 | Change surface area proportional to feature scope | | |
| 12 | **Risk management** | 6.4 | Technical risks identified with likelihood and impact | | |
| 13 | **Risk management** | 6.4 | Mitigation or contingency for each risk | | |
| 14 | **Configuration management** | 6.6 | Version controlled, change history documented | | |
| 15 | **Documentation** | 6.7 | Design rationale captured (why, not just what) | | |

## Usage Guide

### When reviewing a plan
Fill the checklist proactively. Flag any Fail or Partial items as blocking or advisory.

### When auditing implementation
Re-check the same items against actual code. Compare plan-checklist with implementation-checklist to catch drift.

### Scoring
- **All Pass/N/A**: Compliant
- **1-2 Partial**: Acceptable with documented follow-ups
- **Any Fail**: Requires resolution before proceeding

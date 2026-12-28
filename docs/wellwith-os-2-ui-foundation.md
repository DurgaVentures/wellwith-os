# WELLWITH OS 2.0 — opt-in design foundation

## Evidence and scope
Read-only static source audit at `4476af2113ec90f6be526b5240d788744d844592`: 48 internal route keys / 45 unique loaded feature modules, 88 reachable Svelte modules and children inspected by following relative imports, 14 module CSS assets and three global styles. In that source: about 1.04 million raw CSS characters (not network transfer size), 1,179 button tags, 793 input/select/textarea tags, 121 table tags, 35 dialog markers and 19 literal window.confirm calls. Counts are static source occurrences, not runtime elements or an accessibility failure count. Only 15 of the 78 components with inline CSS used custom-property references in their scoped CSS. The legacy stylesheet includes successive additive mobile, shell and module polish layers. Current business workflows, permission gates, source data, lazy route loading and responsive fixes must remain intact.

## One vocabulary, opt in only
The new `src/styles/ww2-foundation.css` adds only unique `--ww2-*` custom-property names and selectors on explicitly adopted `ww2-*` classes. Existing global and scoped CSS remains authoritative for unadopted modules. The first consumer, already imported by 18 feature modules, is the existing shared `RecordPager`: existing props, page math, callback, empty behavior, aria labels, live range and disabled semantics unchanged. Import from an adopting lazy component so initial/public-store loading is not deliberately increased. Future consumers reuse the same file rather than copying tokens.

| Family | Tokens / utility | Use |
|---|---|---|
| Surface and ink | canvas, surface, ink, muted, line | White task surfaces on existing green-neutral canvas, readable text, restrained separators. |
| Action | action, hover, soft, on-action, focus | Preserve WELLWITH green; primary action prominent, secondary quieter; 44px target and visible keyboard focus. |
| Feedback | success, warning, danger ink/background | Include text/status labels, not color alone. |
| Layout | space 1–5 (4/8/12/16/24px), radius sm/md/lg | Compact but consistent internal spacing and clear task hierarchy. |
| Typography | meta, body, heading, line-height | Secondary labels are secondary; content text and input controls stay readable. |
| Utilities | ww2-stack, toolbar, surface, heading, control, field, scroll-region, status | Adopt explicitly in a reviewed component; never redefine generic button, table, form or page selectors. |

## Interaction standards
- Keep actual native button, input, select and link semantics. Native disabled prevents actions. If a custom control uses aria-disabled, its own behavior must also suppress the action; the shared stylesheet does not provide that logic.
- Accessible named controls, associated labels, visible focus, meaningful status text, keyboard order and preserved focus after local updates. Avoid tiny icon-only interactions; use a 44px target.
- Existing confirmation prompts and recovery/idempotency gates remain until individually reviewed and regression tested. A future shared dialog must have a label, focus containment, Escape where appropriate, return focus, and no accidental destructive confirm.
- Loading needs meaningful status/empty/error/retry, with no false zero or stale private data. Keep route load cancellation, role-restricted navigation, auth transitions, printing, and payment/stock/cash semantics. Progressive disclosure rather than hiding required evidence.
- Tables/cards preserve values, filtering, sorting, pagination and export. Horizontal overflow belongs to the labelled table region, not the page. Mobile fixed actions respect safe area; no unnecessary duplicate navigation.
- Reduced motion must be honored; no compulsory shimmer or animation. Keep visual updates lightweight and measure cold/warm route loading rather than equating raw CSS size with runtime.

## Test and rollout gate
The initial actual pager fixture tests widths 320/390/768/1024/1280, keyboard Enter/Space, focus retention, disabled first/last, live range, zero records, 44px controls, reduced-motion transition and a 200% CSS-zoom reflow stress. It compares computed legacy-control styles with and without the added stylesheet. CSS zoom is not a claim about OS-level zoom; real-device zoom/screen-reader/keyboard/print need later module checks.

After the separately requested performance audit, migrate by small independently reviewed batches: common shell/header/loading primitives, catalogue/operations, CRM/WhatsApp, finance and staff/admin, then public store as a separate journey. Baseline and record actual changed route behavior at mobile/tablet/desktop widths, role visibility and denied actions, file/data scope, accessibility and load performance. No production financial/stock operations in test fixtures, no protected rule release or feature rebuild for a visual pass. Keep each module's existing validation/recovery path and use actual native checks before production release.

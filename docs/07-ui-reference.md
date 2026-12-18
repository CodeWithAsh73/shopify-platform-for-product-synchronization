# UI direction
Assets are original desktop design references on fictional data; not exact Shopify Admin reproductions. Working label “Catalog Relay” is a placeholder. Use a light neutral admin surface with dark navy text, restrained teal accent, readable tables, compact spacing and strong hierarchy. Design tokens: canvas #F5F7FA, surfaces #FFFFFF, sidebar #142636, accent #087F7B, text #162C3A, muted #617485, borders #E0E6EB; status colors paired with text; keyboard focus visible. Use system sans/Inter if available, 14px body, 24–30px headings, 8px spacing grid. Ensure responsive and accessible.
## Screens
- Dashboard: meaningful stats (stores, master products, listings, failed jobs); recent activity and store connection health; links to relevant lists, no fake metrics.
- Catalog: query/filter/pagination, selection and permission-aware actions, source/assignment status, edit. Empty state offers create/import; bulk operations preview.
- Product edit: central fields and variants/media; clear “save” vs “save + sync” policy (eligible listings auto-queue upon save by default); revision conflict message; regional listing table with modes, overrides, per-variant pricing, preview/approve.
- Stores: onboarding CTA, OAuth and existing credential choices, connection status, scopes and renewal health, settings tabs for locale/pricing/publish policy; never show stored secrets.
- Sync jobs: per-store status/revision, error summary, retry only when authorized, attempt history and reconciliation. No false green until confirmed.
- Settings/team: organization switcher, role capabilities and store access.
## Assets
dashboard.png, product-editor.png, connect-store.png, sync-jobs.png are static original visual mockups (PNG); the HTML contains equivalent screen references. ui-reference.html has all four screens; design source is editable. architecture.png, sync-flow.png, data-model.png are diagram references with DOT source. Implement real components, not embedded screenshots. No production content or real credentials included.

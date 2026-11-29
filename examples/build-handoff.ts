import { buildHandoff } from '../packages/orchestrator/src/handoff-builder';
import { writeFileSync } from 'fs';
import { join } from 'path';

// Run from the repository root: npx tsx examples/build-handoff.ts

const designMd = `# Design MD: SaaS Dashboard Website

## Tokens
- color.primary: #0F172A
- color.primary_foreground: #F8FAFC
- color.secondary: #64748B
- color.secondary_foreground: #F8FAFC
- color.accent: #F97316
- color.accent_foreground: #FFFFFF
- color.background: #FFFFFF
- color.foreground: #0F172A
- color.muted: #F1F5F9
- color.muted_foreground: #64748B
- color.border: #E2E8F0
- color.input: #E2E8F0
- color.ring: #0F172A
- color.destructive: #EF4444
- color.destructive_foreground: #FFFFFF
- radius.none: 0px
- radius.sm: 4px
- radius.md: 8px
- radius.lg: 12px
- radius.full: 9999px
- font.sans: Inter, system-ui, sans-serif
- font.mono: JetBrains Mono, monospace
- space.xs: 4px
- space.sm: 8px
- space.md: 16px
- space.lg: 24px
- space.xl: 32px
- space.2xl: 48px
- shadow.sm: 0 1px 2px 0 rgb(0 0 0 / 0.05)
- shadow.md: 0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)
- shadow.lg: 0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)
- shadow.xl: 0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)
- mode: light

## Preferences
- preferred_libraries: shadcn
- reuse_order: local, installed, new
- new_dependencies: allow
- on_conflict: ask

## Hard constraints
- forbid_pattern: gradient
- forbid_pattern: inline-style
- forbid_pattern: arbitrary-tailwind
- max_new_dependencies: 3

## Soft constraints
- preferred_library: shadcn
`;

const handoff = buildHandoff({
  design_md: designMd,
  intents: [
    { id: 'header-nav', intent_type: 'navigation', description: 'Main navigation menu in header', wireframe_node_id: 'header-nav', elements: ['nav-items'], target: '/dashboard', attributes: { interaction: 'navigation', content_size: 'medium' } },
    { id: 'header-user-menu', intent_type: 'overlay', description: 'User dropdown menu with profile, settings, logout', wireframe_node_id: 'header-user', elements: ['user-avatar', 'profile-link', 'settings-link', 'logout-btn'], attributes: { interaction: 'click', content_size: 'small' } },
    { id: 'sidebar-nav', intent_type: 'navigation', description: 'Sidebar navigation with collapsible sections', wireframe_node_id: 'sidebar-nav', elements: ['nav-sections', 'nav-items', 'collapsible-groups'], target: '#stat-cards', attributes: { interaction: 'navigation', content_size: 'large' } },
    { id: 'page-title', intent_type: 'content', description: 'Page title and description', wireframe_node_id: 'page-title', elements: ['title', 'description'], attributes: { content_size: 'small' } },
    { id: 'page-actions', intent_type: 'action', description: 'Primary action buttons for the page', wireframe_node_id: 'page-actions', elements: ['create-btn', 'export-btn'], attributes: { interaction: 'click', blocking: true } },
    { id: 'stat-cards', intent_type: 'data_display', description: 'Four statistic cards showing key metrics', wireframe_node_id: 'stats-grid', elements: ['revenue-card', 'users-card', 'conversions-card', 'growth-card'], attributes: { content_size: 'medium' } },
    { id: 'revenue-chart', intent_type: 'data_display', description: 'Revenue over time line chart', wireframe_node_id: 'revenue-chart', elements: ['chart-area', 'tooltip', 'legend'], attributes: { content_size: 'large' } },
    { id: 'users-chart', intent_type: 'data_display', description: 'User growth bar chart', wireframe_node_id: 'users-chart', elements: ['chart-bars', 'tooltip', 'x-axis', 'y-axis'], attributes: { content_size: 'large' } },
    { id: 'orders-table', intent_type: 'data_display', description: 'Recent orders data table with sorting and pagination', wireframe_node_id: 'recent-orders-table', elements: ['table-headers', 'table-rows', 'pagination', 'sort-controls'], attributes: { content_size: 'large', interaction: 'complex' } }
  ],
  project: { dir: join(process.cwd(), 'evals/fixtures/projects/greenfield-react') },
  acceptance_criteria: [
    { type: 'all_intents_mapped' },
    { type: 'scaffolds_compile' }
  ],
  metadata: {
    layers: [
      { type: 'group', nodeIds: ['header-logo', 'header-nav', 'header-user'], groupId: 'header-group', parentId: 'page-root' },
      { type: 'group', nodeIds: ['sidebar-brand', 'sidebar-nav', 'sidebar-footer'], groupId: 'sidebar-group', parentId: 'page-root' },
      { type: 'group', nodeIds: ['stat-card-1', 'stat-card-2', 'stat-card-3', 'stat-card-4'], groupId: 'stats-cards-group', parentId: 'stats-grid' },
      { type: 'group', nodeIds: ['revenue-chart', 'users-chart'], groupId: 'charts-group', parentId: 'charts-section' },
      { type: 'lock', nodeIds: ['header-group'], locked: true },
      { type: 'setComponentRef', nodeId: 'header-logo', componentRef: 'shadcn/avatar', instanceId: 'logo-avatar' },
      { type: 'setComponentRef', nodeId: 'header-nav', componentRef: 'shadcn/navigation-menu', instanceId: 'main-nav' },
      { type: 'setComponentRef', nodeId: 'header-user', componentRef: 'shadcn/dropdown-menu', instanceId: 'user-menu' },
      { type: 'setComponentRef', nodeId: 'sidebar-brand', componentRef: 'shadcn/avatar', instanceId: 'sidebar-brand-avatar' },
      { type: 'setComponentRef', nodeId: 'sidebar-nav', componentRef: 'shadcn/sidebar', instanceId: 'sidebar-nav' },
      { type: 'setComponentRef', nodeId: 'page-actions', componentRef: 'shadcn/button', instanceId: 'page-actions-btn' },
      { type: 'setComponentRef', nodeId: 'stat-card-1', componentRef: 'shadcn/card', instanceId: 'stat-card-1' },
      { type: 'setComponentRef', nodeId: 'stat-card-2', componentRef: 'shadcn/card', instanceId: 'stat-card-2' },
      { type: 'setComponentRef', nodeId: 'stat-card-3', componentRef: 'shadcn/card', instanceId: 'stat-card-3' },
      { type: 'setComponentRef', nodeId: 'stat-card-4', componentRef: 'shadcn/card', instanceId: 'stat-card-4' },
      { type: 'setComponentRef', nodeId: 'revenue-chart', componentRef: 'shadcn/chart', instanceId: 'revenue-chart' },
      { type: 'setComponentRef', nodeId: 'users-chart', componentRef: 'shadcn/chart', instanceId: 'users-chart' },
      { type: 'setComponentRef', nodeId: 'recent-orders-table', componentRef: 'shadcn/data-table', instanceId: 'orders-table' }
    ]
  }
});

writeFileSync('examples/website-demo-handoff.json', JSON.stringify(handoff, null, 2));
console.log('Written examples/website-demo-handoff.json');
console.log('handoff_id:', handoff.handoff_id);
console.log('design_md_hash:', handoff.design_md_hash);
console.log('profile_hash:', handoff.project_context.profile.hash);
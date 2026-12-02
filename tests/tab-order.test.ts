import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// The Tab order is the DOM order (no positive tabindex anywhere): it must follow the layout.
// The walk measured headlessly (scratch/n16/probe.mjs tab): from the send key, Tab goes to the side
// panel when it shows, then the window controls, then round to the sidebar, its resize handle and the stage.
describe('Tab order follows the layout', () => {
  const app = src('src/app/App.tsx');

  it('puts the sidebar resize handle right after the sidebar column, before the stage', () => {
    const side = app.indexOf('<aside className="app-side"');
    const handle = app.indexOf('<SideResize />');
    const stage = app.indexOf('<main className="stage"');
    expect(side).toBeGreaterThan(0);
    expect(handle).toBeGreaterThan(side);
    expect(stage).toBeGreaterThan(handle);
  });

  it('keeps the panel after the stage and the window controls last', () => {
    const stage = app.indexOf('<main className="stage"');
    const rail = app.indexOf('className="app-rail"');
    const wc = app.indexOf('<WindowControls />');
    expect(rail).toBeGreaterThan(stage);
    expect(wc).toBeGreaterThan(rail);
    // Outside .app, after its closing tag: the last stop of the walk.
    expect(app.lastIndexOf('<Toasts />', wc)).toBeGreaterThan(rail);
  });

  it('renders the handle in place, never portaled to the end of .app', () => {
    const resize = src('src/features/sidebar/Resize.tsx');
    expect(resize).not.toMatch(/createPortal/);
    expect(src('src/features/sidebar/Sidebar.tsx')).not.toMatch(/<SideResize/);
  });

  it('uses no positive tabindex in the window', () => {
    for (const f of ['src/app/App.tsx', 'src/app/WindowControls.tsx', 'src/features/sidebar/Resize.tsx', 'src/features/sidebar/Sidebar.tsx']) {
      expect(src(f)).not.toMatch(/tabIndex=\{[1-9]/);
    }
  });
});
